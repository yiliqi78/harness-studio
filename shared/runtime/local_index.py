"""Harness Studio 公共本地全文检索、记忆健康分析与 Diff 预演底座（Python 3.10+ stdlib）。

设计原则（机制下沉 · 零第三方依赖 · 0 Token）：
1. 本地增量索引：基于 Python 标准库 sqlite3（优先 FTS5 trigram 支持中文子串，1–2 字短词或老版
   SQLite 自动退化为同库 ESCAPE LIKE 兜底），统一存放在 ~/.harness-studio/cache/local-index.db，
   按工作区隔离命名空间，绝不向用户工作区写入任何缓存或临时文件。
2. 统一安全文件读取基座（_read_regular_file_readonly）：全模块统一采用 lstat + O_NOFOLLOW|O_NONBLOCK
   + fstat S_ISREG + 有界读取，消除符号链接/FIFO/硬链接 TOCTOU，绝不把权限错误误判为文件不存在。
3. 严格只读聚合三类数据源：
   - memory：工作区根目录搭档只读文件（AGENTS.md / SOUL.md / USER.md / MEMORY.md）与角色记忆文件；
   - docs：工作区内的 Markdown / 文本笔记（跳过 .git / node_modules / 隐藏目录 / 符号链接 / 二进制 / >512KB）；
   - sessions：只读聚合 ~/.session-hub/hub.db（session_meta / carryovers / notes）与
     ~/.mind-pack/pack.db（notes，按 ID 去重优先 pack.db）。
4. 0 Token 记忆健康检查（analyze_memory_health）：结合 15 KB 容量上限，输出字符 2-gram Jaccard
   疑似重复条目与超 45 天久未触达条目（仅提示，绝不自动删改；跳过围栏代码块与分隔线）。
5. 无副作用逐行 Diff 预演（preview_unified_diff / preview_file_diff）：标准库 difflib 计算逐行增删
   并返回磁盘当前 mtime_ns，供上游走既有乐观锁写盘，只读/符号链接/硬链接文件直接拒绝。
"""
from __future__ import annotations

import difflib
import errno
import hashlib
import json
import os
import re
import sqlite3
import stat as stat_mod
import threading
import time
from contextlib import contextmanager
from datetime import date
from pathlib import Path
from typing import Any, Iterator

try:
    import fcntl  # type: ignore[import-not-found]
except ImportError:
    fcntl = None  # type: ignore[assignment]

try:
    import msvcrt  # type: ignore[import-not-found]
except ImportError:
    msvcrt = None  # type: ignore[assignment]

_SYNC_THREAD_LOCKS_GUARD = threading.Lock()
_SYNC_THREAD_LOCKS: dict[str, threading.Lock] = {}


def _get_sync_thread_lock(lock_key: str) -> threading.Lock:
    with _SYNC_THREAD_LOCKS_GUARD:
        lock = _SYNC_THREAD_LOCKS.get(lock_key)
        if lock is None:
            lock = threading.Lock()
            _SYNC_THREAD_LOCKS[lock_key] = lock
        return lock

SCHEMA_VERSION = 1
MAX_FILE_BYTES = 512 * 1024  # 512 KiB per indexed / diffed text file
MEMORY_LIMIT_BYTES = 15 * 1024  # Aligns with role-manager Role Designer v2 15 KB guideline
DEFAULT_FRESH_SECONDS = 30.0
DEFAULT_SIMILARITY_THRESHOLD = 0.72
DEFAULT_STALE_DAYS = 45
MIN_DUPLICATE_NORM_LEN = 8
MAX_DUPLICATE_CHECK_ENTRIES = 500
MAX_DUPLICATE_PAIRS = 50
MAX_QUERY_CHARS = 512
MAX_QUERY_TERMS = 16
MAX_SQLITE_INT64 = (1 << 63) - 1
VALID_SCOPES = ("all", "sessions", "docs", "memory")
VALID_FTS_MODES = ("trigram", "none")

PARTNER_FILES_UPPER = frozenset({"AGENTS.MD", "SOUL.MD", "USER.MD", "MEMORY.MD"})
ROLE_MEMORY_FILENAMES = frozenset({
    "memory.md",
    "soul.md",
    "wish.md",
    "feedback.md",
    "identity.md",
    "agent.md",
    "persona.md",
})
ROLE_ROOT_DIRS = frozenset({"06_Agents", "agents"})
ALLOWED_TEXT_EXTS = frozenset({".md", ".markdown", ".txt"})
SKIP_SCAN_DIRS = frozenset({
    ".git",
    "node_modules",
    "__pycache__",
    ".venv",
    "venv",
    "dist",
    "build",
    "配置备份",
    "_历史",
    "_历史材料",
})

_DATE_RE = re.compile(
    r"(?<!\d)(?:"
    r"(20\d{2})-(\d{1,2})-(\d{1,2})"
    r"|(20\d{2})/(\d{1,2})/(\d{1,2})"
    r"|(20\d{2})年(\d{1,2})月(\d{1,2})日?"
    r")(?!\d)"
)
_BULLET_RE = re.compile(r"^\s*(?:[-*+]|\d+[.)])\s+(.+)$")
_HEADING_RE = re.compile(r"^\s{0,3}(#{1,6})\s+(.+?)\s*$")
_FENCE_RE = re.compile(r"^\s{0,3}(`{3,}|~{3,})")
_DIVIDER_RE = re.compile(r"^\s*(?:[-*_]{3,}|\|[\s:|-]+\|)\s*$")
_NORM_STRIP_RE = re.compile(r"[\s\-•·，。、：；（）()【】\[\]{}.,:;!！?？`#*\"'“”‘’/\\|_~]+")


def studio_home() -> Path:
    custom = os.environ.get("HARNESS_STUDIO_HOME", "").strip()
    return Path(custom).expanduser() if custom else (Path.home() / ".harness-studio")


def resolve_workspace(workspace_dir: str | Path | None = None) -> Path:
    """Resolve active workspace directory without creating or mutating it."""
    if workspace_dir is not None and str(workspace_dir).strip():
        return Path(workspace_dir).expanduser().resolve()
    cfg_path = studio_home() / "config.json"
    if cfg_path.is_file():
        try:
            raw = json.loads(cfg_path.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                val = raw.get("workspaceDir")
                if isinstance(val, str) and val.strip():
                    return Path(val.strip()).expanduser().resolve()
        except (OSError, ValueError):
            pass
    for env_key in (
        "HARNESS_WORKSPACE_DIR",
        "SYSTEM_CONTROL_WORKSPACE",
        "SESSION_HUB_WORKSPACE",
        "ROLE_MANAGER_WORKSPACE",
    ):
        raw_env = os.environ.get(env_key, "").strip()
        if raw_env:
            return Path(raw_env).expanduser().resolve()
    return (studio_home() / "workspace").resolve()


def default_hub_db() -> Path:
    env = os.environ.get("SESSION_HUB_DATA_DIR", "").strip()
    base = Path(env).expanduser() if env else (Path.home() / ".session-hub")
    return base / "hub.db"


def default_pack_db() -> Path:
    env = os.environ.get("MIND_PACK_DATA_DIR", "").strip()
    base = Path(env).expanduser() if env else (Path.home() / ".mind-pack")
    return base / "pack.db"


def cache_db_path(cache_dir: str | Path | None = None) -> Path:
    if cache_dir is not None and str(cache_dir).strip():
        base = Path(cache_dir).expanduser()
    else:
        base = studio_home() / "cache"
    base.mkdir(parents=True, exist_ok=True)
    try:
        base.chmod(0o700)
    except OSError:
        pass
    return base / "local-index.db"


def workspace_namespace(workspace: Path) -> str:
    return hashlib.sha256(str(workspace.resolve()).encode("utf-8")).hexdigest()[:24]


def _sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _utf8_byte_len(text: str) -> int | None:
    try:
        return len(text.encode("utf-8"))
    except UnicodeEncodeError:
        return None


def _safe_int(val: Any, default: int = 0) -> int:
    if isinstance(val, bool) or val is None:
        return default
    try:
        return int(val)
    except (TypeError, ValueError, OverflowError):
        return default


def _to_mtime_ns(val: Any) -> int:
    """Normalize seconds/ms/us/ns timestamp to a signed 64-bit SQLite INTEGER nanosecond value."""
    ts = _safe_int(val, 0)
    if ts <= 0:
        return 0
    if ts >= 10**17:
        ns = ts
    elif ts >= 10**14:
        ns = ts * 1_000
    elif ts >= 10**11:
        ns = ts * 1_000_000
    else:
        ns = ts * 1_000_000_000
    return min(ns, MAX_SQLITE_INT64)


def _escape_like(term: str) -> str:
    return term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _escape_fts_phrase(term: str) -> str:
    return '"' + term.replace('"', '""') + '"'


def _read_regular_file_readonly(
    path: Path,
    *,
    max_bytes: int = MAX_FILE_BYTES,
    reject_hardlinks: bool = False,
    strip_bom: bool = True,
) -> dict[str, Any]:
    """Single source of truth for safe, bounded, TOCTOU-resistant regular-file reads.

    Returns a dict with `status` in:
    - "ok" (with text, raw_size_bytes, mtime_ns)
    - "not_found" (strictly ENOENT only)
    - "symlink" | "hardlink" | "not_regular" | "too_large" | "binary" | "decode_error" | "io_error"
    """
    try:
        st_pre = os.lstat(path)
    except FileNotFoundError:
        return {"status": "not_found", "error": "文件不存在"}
    except OSError as exc:
        return {"status": "io_error", "error": f"无法访问文件：{exc}"}

    if stat_mod.S_ISLNK(st_pre.st_mode):
        return {"status": "symlink", "error": "符号链接文件受安全限制，禁止读取或写盘"}
    if not stat_mod.S_ISREG(st_pre.st_mode):
        return {"status": "not_regular", "error": "目标路径不是普通文件"}
    if reject_hardlinks and st_pre.st_nlink > 1:
        return {"status": "hardlink", "error": "硬链接文件禁止通过预演写盘"}
    if st_pre.st_size > max_bytes:
        return {
            "status": "too_large",
            "size_bytes": st_pre.st_size,
            "error": f"文件超过最大限制（{max_bytes // 1024} KB）",
        }

    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    try:
        fd = os.open(os.fspath(path), flags)
    except FileNotFoundError:
        return {"status": "not_found", "error": "文件不存在"}
    except OSError as exc:
        if exc.errno == errno.ELOOP:
            return {"status": "symlink", "error": "符号链接文件受安全限制，禁止读取或写盘"}
        return {"status": "io_error", "error": f"无法打开文件：{exc}"}

    try:
        with os.fdopen(fd, "rb") as fh:
            st = os.fstat(fh.fileno())
            if not stat_mod.S_ISREG(st.st_mode):
                return {"status": "not_regular", "error": "目标路径不是普通文件"}
            if reject_hardlinks and st.st_nlink > 1:
                return {"status": "hardlink", "error": "硬链接文件禁止通过预演写盘"}
            if st.st_size > max_bytes:
                return {
                    "status": "too_large",
                    "size_bytes": st.st_size,
                    "error": f"文件超过最大限制（{max_bytes // 1024} KB）",
                }
            raw = fh.read(max_bytes + 1)
    except OSError as exc:
        return {"status": "io_error", "error": f"无法读取文件：{exc}"}

    if len(raw) > max_bytes:
        return {
            "status": "too_large",
            "size_bytes": len(raw),
            "error": f"文件超过最大限制（{max_bytes // 1024} KB）",
        }
    if b"\x00" in raw:
        return {"status": "binary", "error": "文件包含二进制数据"}

    encoding = "utf-8-sig" if strip_bom else "utf-8"
    try:
        text = raw.decode(encoding)
    except UnicodeDecodeError as exc:
        return {"status": "decode_error", "error": f"文件不是有效 UTF-8：{exc}"}

    return {
        "status": "ok",
        "text": text,
        "raw_size_bytes": len(raw),
        "mtime_ns": st.st_mtime_ns,
    }


def _safe_read_text(path: Path, max_bytes: int = MAX_FILE_BYTES) -> tuple[str, int, int] | None:
    """Read a UTF-8 regular text file safely; return (text, mtime_ns, size) or None if skipped."""
    res = _read_regular_file_readonly(path, max_bytes=max_bytes, strip_bom=True)
    if res["status"] != "ok":
        return None
    return res["text"], res["mtime_ns"], res["raw_size_bytes"]


def _first_title(text: str, fallback: str) -> str:
    for line in text.splitlines():
        stripped = line.strip()
        if not stripped:
            continue
        m = _HEADING_RE.match(stripped)
        if m:
            return m.group(2).strip()[:80]
        return stripped[:80]
    return fallback


def _classify_workspace_file(ws_root: Path, file_path: Path) -> tuple[str, str | None, bool, str]:
    """Classify file inside ws_root into (scope, role_id, readonly, rel_path)."""
    rel = file_path.relative_to(ws_root)
    rel_posix = rel.as_posix()
    parts = rel.parts

    if len(parts) == 1 and parts[0].upper() in PARTNER_FILES_UPPER:
        return "memory", "partner", True, rel_posix

    if len(parts) >= 3 and parts[0] in ROLE_ROOT_DIRS and not parts[1].startswith("_"):
        role_id = parts[1]
        if file_path.name.lower() in ROLE_MEMORY_FILENAMES:
            return "memory", role_id, False, rel_posix

    return "docs", None, False, rel_posix


def _is_corrupt_sqlite_error(exc: BaseException) -> bool:
    if not isinstance(exc, sqlite3.DatabaseError):
        return False
    msg = str(exc).lower()
    return any(tok in msg for tok in ("file is not a database", "malformed", "not a database", "corrupt"))


def _iter_workspace_files(ws_root: Path) -> Iterator[Path]:
    """Yield regular text files strictly inside ws_root without following any symlinks."""
    if not ws_root.is_dir():
        return
    resolved_root = ws_root.resolve()
    for dirpath, dirnames, filenames in os.walk(ws_root, topdown=True, followlinks=False):
        if _utf8_byte_len(dirpath) is None:
            dirnames[:] = []
            continue
        dirnames[:] = sorted(
            d for d in dirnames
            if d not in SKIP_SCAN_DIRS and not d.startswith(".") and _utf8_byte_len(d) is not None
        )
        base = Path(dirpath)
        for fname in sorted(filenames):
            if fname.startswith(".") or _utf8_byte_len(fname) is None:
                continue
            fpath = base / fname
            if fpath.suffix.lower() not in ALLOWED_TEXT_EXTS:
                continue
            try:
                st = os.lstat(fpath)
                if not stat_mod.S_ISREG(st.st_mode):
                    continue
                resolved = fpath.resolve(strict=True)
            except (OSError, RuntimeError):
                continue
            if _utf8_byte_len(os.fspath(fpath)) is None or _utf8_byte_len(os.fspath(resolved)) is None:
                continue
            if not resolved.is_relative_to(resolved_root):
                continue
            yield fpath


def _connect_readonly_sqlite(db_file: Path) -> tuple[sqlite3.Connection | None, bool]:
    """Open an external SQLite DB strictly read-only without ever creating it.

    Returns (conn, ok):
    - Strictly absent (ENOENT on lstat) -> (None, True)
    - Present and opened cleanly -> (conn, True)
    - Permission error, ENOTDIR, broken symlink, non-regular file, or SQLite error -> (None, False)
    """
    try:
        st_l = os.lstat(db_file)
    except FileNotFoundError:
        return None, True
    except OSError:
        return None, False

    if stat_mod.S_ISLNK(st_l.st_mode):
        try:
            st_target = os.stat(db_file)
        except OSError:
            return None, False
        if not stat_mod.S_ISREG(st_target.st_mode):
            return None, False
    elif not stat_mod.S_ISREG(st_l.st_mode):
        return None, False

    conn: sqlite3.Connection | None = None
    try:
        resolved = db_file.resolve(strict=True)
        uri = f"{resolved.as_uri()}?mode=ro"
        conn = sqlite3.connect(uri, uri=True, timeout=2.0)
        conn.execute("PRAGMA query_only=ON")
        conn.execute("PRAGMA busy_timeout=2000")
        conn.row_factory = sqlite3.Row
        return conn, True
    except (OSError, RuntimeError, sqlite3.Error):
        if conn is not None:
            try:
                conn.close()
            except sqlite3.Error:
                pass
        return None, False


def _table_columns(conn: sqlite3.Connection, table_name: str) -> set[str]:
    rows = conn.execute(f"PRAGMA table_info({table_name})").fetchall()
    return {str(r["name"]) for r in rows}


def _collect_session_records(hub_db: Path, pack_db: Path) -> tuple[list[dict[str, Any]], bool, bool]:
    """Read-only collect session_meta, carryovers, and deduplicated notes from hub.db & pack.db.

    Returns (records, hub_ok, pack_ok). If a DB exists on disk but errors transiently,
    its *_ok flag is False so sync() preserves previously indexed rows instead of wiping them.
    """
    records: list[dict[str, Any]] = []
    pack_authoritative = False

    # 1. Mind Pack notes (authoritative notes store once pack.db with notes table exists)
    pconn, pack_ok = _connect_readonly_sqlite(pack_db)
    if pconn is not None:
        try:
            cols = _table_columns(pconn, "notes")
            if {"id", "content"}.issubset(cols):
                pack_authoritative = True
                tag_col = "tag" if "tag" in cols else "'' AS tag"
                upd_col = "updated_at" if "updated_at" in cols else "0 AS updated_at"
                rows = pconn.execute(f"SELECT id, content, {tag_col}, {upd_col} FROM notes").fetchall()
                for r in rows:
                    nid = str(r["id"] or "").strip()
                    content = str(r["content"] or "").strip()
                    if not nid or not content:
                        continue
                    tag = str(r["tag"] or "").strip()
                    first_line = _first_title(content, f"便签 {nid[:8]}")
                    title = f"[{tag}] {first_line}" if tag else first_line
                    body = f"{content}\n标签: {tag}" if tag else content
                    updated_ns = _to_mtime_ns(r["updated_at"])
                    records.append({
                        "doc_key": f"pack:note:{nid}",
                        "scope": "sessions",
                        "title": title[:100],
                        "body": body,
                        "rel_path": f"pack.db · notes #{nid[:12]}",
                        "abs_path": None,
                        "role_id": None,
                        "record_kind": "note",
                        "record_id": nid,
                        "mtime_ns": updated_ns,
                        "size": len(body.encode("utf-8")),
                        "content_hash": _sha256_text(title + "\n" + body),
                        "readonly": 1,
                    })
        except sqlite3.Error:
            pack_ok = False
        finally:
            pconn.close()

    # 2. Daily Session Hub (isolated per table so schema drift in one table never breaks others)
    hconn, hub_ok = _connect_readonly_sqlite(hub_db)
    if hconn is not None:
        try:
            # 2a. session_meta
            try:
                cols = _table_columns(hconn, "session_meta")
                if "conversation_id" in cols:
                    opt_cols = [
                        c if c in cols else f"'' AS {c}"
                        for c in (
                            "project_label",
                            "origin_topic",
                            "current_direction",
                            "suggested_title",
                            "note",
                            "last_renamed_title",
                        )
                    ]
                    upd_col = "updated_at" if "updated_at" in cols else "0 AS updated_at"
                    rows = hconn.execute(
                        f"SELECT conversation_id, {', '.join(opt_cols)}, {upd_col} FROM session_meta"
                    ).fetchall()
                    for r in rows:
                        cid = str(r["conversation_id"] or "").strip()
                        if not cid:
                            continue
                        suggested = str(r["suggested_title"] or "").strip()
                        renamed = str(r["last_renamed_title"] or "").strip()
                        origin = str(r["origin_topic"] or "").strip()
                        title = suggested or renamed or origin or f"会话 {cid[:12]}"
                        parts = [
                            ("项目", str(r["project_label"] or "").strip()),
                            ("主题", origin),
                            ("进展", str(r["current_direction"] or "").strip()),
                            ("标题", suggested),
                            ("重命名", renamed if renamed != suggested else ""),
                            ("备注", str(r["note"] or "").strip()),
                        ]
                        body_lines = [f"{k}：{v}" for k, v in parts if v] or [title]
                        body = "\n".join(body_lines)
                        updated_ns = _to_mtime_ns(r["updated_at"])
                        records.append({
                            "doc_key": f"hub:session:{cid}",
                            "scope": "sessions",
                            "title": title[:100],
                            "body": body,
                            "rel_path": f"hub.db · session_meta #{cid[:12]}",
                            "abs_path": None,
                            "role_id": None,
                            "record_kind": "session",
                            "record_id": cid,
                            "mtime_ns": updated_ns,
                            "size": len(body.encode("utf-8")),
                            "content_hash": _sha256_text(title + "\n" + body),
                            "readonly": 1,
                        })
            except sqlite3.Error:
                hub_ok = False

            # 2b. carryovers
            try:
                cols = _table_columns(hconn, "carryovers")
                if {"id", "title"}.issubset(cols):
                    ctx_col = "context" if "context" in cols else "'' AS context"
                    src_col = "source_file" if "source_file" in cols else "'' AS source_file"
                    upd_col = "updated_at" if "updated_at" in cols else "0 AS updated_at"
                    rows = hconn.execute(
                        f"SELECT id, title, {ctx_col}, {src_col}, {upd_col} FROM carryovers"
                    ).fetchall()
                    for r in rows:
                        cid = str(r["id"] or "").strip()
                        title = str(r["title"] or "").strip()
                        if not cid or not title:
                            continue
                        context = str(r["context"] or "").strip()
                        source_file = str(r["source_file"] or "").strip()
                        body_lines = [title]
                        if context:
                            body_lines.append(context)
                        if source_file:
                            body_lines.append(f"来源：{source_file}")
                        body = "\n".join(body_lines)
                        updated_ns = _to_mtime_ns(r["updated_at"])
                        records.append({
                            "doc_key": f"hub:carryover:{cid}",
                            "scope": "sessions",
                            "title": title[:100],
                            "body": body,
                            "rel_path": f"hub.db · carryovers #{cid[:12]}",
                            "abs_path": None,
                            "role_id": None,
                            "record_kind": "carryover",
                            "record_id": cid,
                            "mtime_ns": updated_ns,
                            "size": len(body.encode("utf-8")),
                            "content_hash": _sha256_text(title + "\n" + body),
                            "readonly": 1,
                        })
            except sqlite3.Error:
                hub_ok = False

            # 2c. legacy hub.db notes (only when pack.db is absent/uninitialized; once pack.db
            # has migrated notes, pack.db is the sole authoritative notes store so deletions never resurrect)
            if pack_ok and not pack_authoritative:
                try:
                    cols = _table_columns(hconn, "notes")
                    if {"id", "content"}.issubset(cols):
                        tag_col = "tag" if "tag" in cols else "'' AS tag"
                        upd_col = "updated_at" if "updated_at" in cols else "0 AS updated_at"
                        rows = hconn.execute(
                            f"SELECT id, content, {tag_col}, {upd_col} FROM notes"
                        ).fetchall()
                        for r in rows:
                            nid = str(r["id"] or "").strip()
                            content = str(r["content"] or "").strip()
                            if not nid or not content:
                                continue
                            tag = str(r["tag"] or "").strip()
                            first_line = _first_title(content, f"便签 {nid[:8]}")
                            title = f"[{tag}] {first_line}" if tag else first_line
                            body = f"{content}\n标签: {tag}" if tag else content
                            updated_ns = _to_mtime_ns(r["updated_at"])
                            records.append({
                                "doc_key": f"hub:note:{nid}",
                                "scope": "sessions",
                                "title": title[:100],
                                "body": body,
                                "rel_path": f"hub.db · notes #{nid[:12]}",
                                "abs_path": None,
                                "role_id": None,
                                "record_kind": "note",
                                "record_id": nid,
                                "mtime_ns": updated_ns,
                                "size": len(body.encode("utf-8")),
                                "content_hash": _sha256_text(title + "\n" + body),
                                "readonly": 1,
                            })
                except sqlite3.Error:
                    hub_ok = False
        finally:
            hconn.close()

    return records, hub_ok, pack_ok


def _extract_snippet(body: str, terms: list[str], max_len: int = 180) -> tuple[int, str, list[list[int]]]:
    """Return (1-based line_no, plain_snippet, merged [[start, end], ...] highlights).

    Uses regex IGNORECASE directly on original text so Unicode case-folding length changes
    (e.g. 'İ' U+0130) never shift or exceed snippet character boundaries.
    """
    lines = body.splitlines() or [body]
    term_patterns = [re.compile(re.escape(t), re.IGNORECASE) for t in terms if t]

    best_idx = 0
    best_hits = -1
    for idx, line in enumerate(lines):
        hits = sum(1 for pat in term_patterns if pat.search(line))
        if hits > best_hits:
            best_hits = hits
            best_idx = idx
            if hits == len(term_patterns):
                break

    raw_line = lines[best_idx].strip() if lines[best_idx].strip() else body.strip()
    if len(raw_line) <= max_len:
        snippet = raw_line
    else:
        first_pos = len(raw_line)
        for pat in term_patterns:
            m = pat.search(raw_line)
            if m and m.start() < first_pos:
                first_pos = m.start()
        if first_pos == len(raw_line):
            first_pos = 0
        start = max(0, first_pos - 40)
        end = min(len(raw_line), start + max_len)
        prefix = "…" if start > 0 else ""
        suffix = "…" if end < len(raw_line) else ""
        snippet = prefix + raw_line[start:end] + suffix

    spans: list[tuple[int, int]] = []
    for pat in term_patterns:
        for m in pat.finditer(snippet):
            spans.append((m.start(), m.end()))

    spans.sort()
    merged: list[list[int]] = []
    for s, e in spans:
        if merged and s <= merged[-1][1]:
            merged[-1][1] = max(merged[-1][1], e)
        else:
            merged.append([s, e])

    return best_idx + 1, snippet, merged


class LocalSearchIndex:
    """SQLite FTS5 local incremental search index isolated in ~/.harness-studio/cache/."""

    def __init__(
        self,
        workspace_dir: str | Path | None = None,
        *,
        cache_dir: str | Path | None = None,
        hub_db: str | Path | None = None,
        pack_db: str | Path | None = None,
        force_fts_mode: str | None = None,
    ) -> None:
        if force_fts_mode is not None and force_fts_mode not in VALID_FTS_MODES:
            raise ValueError(f"不支持的 force_fts_mode: {force_fts_mode!r}（可选：{VALID_FTS_MODES}）")
        self.workspace = resolve_workspace(workspace_dir)
        self.workspace_key = workspace_namespace(self.workspace)
        self.db_file = cache_db_path(cache_dir)
        self.db_lock_file = self.db_file.parent / f"{self.db_file.name}.lock"
        self.hub_db = Path(hub_db).expanduser() if hub_db is not None else default_hub_db()
        self.pack_db = Path(pack_db).expanduser() if pack_db is not None else default_pack_db()
        self._force_fts_mode = force_fts_mode
        self.fts_mode = self._init_schema()

    @contextmanager
    def _db_write_lock(self, *, timeout_sec: float = 120.0) -> Iterator[None]:
        """DB-file-scoped single-writer lock across all workspaces, threads, and processes.

        Covers schema initialization/recovery and sync snapshot -> commit so concurrent
        syncs or corrupt-cache self-healing across multiple workspaces sharing local-index.db
        never race or unlink an active writer's database.
        """
        self.db_lock_file.parent.mkdir(parents=True, exist_ok=True)
        lock_key = os.path.normcase(str(self.db_lock_file.resolve()))
        tlock = _get_sync_thread_lock(lock_key)
        tlock.acquire()
        fd: int | None = None
        locked_posix = False
        locked_win = False
        try:
            open_flags = os.O_CREAT | os.O_RDWR | getattr(os, "O_NOFOLLOW", 0)
            fd = os.open(str(self.db_lock_file), open_flags, 0o600)
            if fcntl is not None:
                fcntl.flock(fd, fcntl.LOCK_EX)
                locked_posix = True
            elif msvcrt is not None:
                # Lock byte 0 BEFORE any I/O (Windows allows locking beyond EOF) and retry
                # finite LK_LOCK contention windows synchronously up to timeout_sec.
                deadline = time.monotonic() + max(1.0, float(timeout_sec))
                while True:
                    os.lseek(fd, 0, os.SEEK_SET)
                    try:
                        msvcrt.locking(fd, msvcrt.LK_LOCK, 1)
                        locked_win = True
                        break
                    except OSError as exc:
                        if exc.errno in (errno.EACCES, errno.EDEADLK) and time.monotonic() < deadline:
                            time.sleep(0.05)
                            continue
                        raise
            yield
        finally:
            if fd is not None:
                try:
                    if locked_posix and fcntl is not None:
                        fcntl.flock(fd, fcntl.LOCK_UN)
                    elif locked_win and msvcrt is not None:
                        os.lseek(fd, 0, os.SEEK_SET)
                        msvcrt.locking(fd, msvcrt.LK_UNLCK, 1)
                except OSError:
                    pass
                try:
                    os.close(fd)
                except OSError:
                    pass
            tlock.release()

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(str(self.db_file), timeout=5.0, isolation_level=None)
        conn.row_factory = sqlite3.Row
        try:
            conn.execute("PRAGMA busy_timeout=5000")
            conn.execute("PRAGMA synchronous=NORMAL")
            yield conn
        finally:
            conn.close()

    def _unlink_cache_files(self) -> None:
        for suffix in ("", "-wal", "-shm"):
            p = Path(f"{self.db_file}{suffix}")
            try:
                p.unlink(missing_ok=True)
            except OSError:
                pass

    def _fast_schema_mode(self) -> str | None:
        try:
            if self.db_file.stat().st_size > 0:
                with self._connect() as conn:
                    rows = {
                        str(r["key"]): str(r["value"])
                        for r in conn.execute(
                            "SELECT key, value FROM index_meta WHERE key IN ('schema_version', 'fts_mode')"
                        ).fetchall()
                    }
                    cur_mode = rows.get("fts_mode")
                    if (
                        rows.get("schema_version") == str(SCHEMA_VERSION)
                        and cur_mode in VALID_FTS_MODES
                        and (self._force_fts_mode is None or cur_mode == self._force_fts_mode)
                    ):
                        return cur_mode
        except (OSError, sqlite3.Error):
            pass
        return None

    def _intact_schema_mode(self) -> str | None:
        """Verify physical DB integrity, schema metadata, and FTS5 shadow-table integrity."""
        try:
            if self.db_file.stat().st_size == 0:
                return None
            with self._connect() as conn:
                qc = conn.execute("PRAGMA quick_check(1)").fetchone()
                if not qc or str(qc[0]).lower() != "ok":
                    return None
                rows = {
                    str(r["key"]): str(r["value"])
                    for r in conn.execute(
                        "SELECT key, value FROM index_meta WHERE key IN ('schema_version', 'fts_mode')"
                    ).fetchall()
                }
                cur_mode = rows.get("fts_mode")
                if not (
                    rows.get("schema_version") == str(SCHEMA_VERSION)
                    and cur_mode in VALID_FTS_MODES
                    and (self._force_fts_mode is None or cur_mode == self._force_fts_mode)
                ):
                    return None
                if cur_mode == "trigram":
                    conn.execute("INSERT INTO docs_fts(docs_fts, rank) VALUES('integrity-check', 1)")
                return cur_mode
        except (OSError, sqlite3.Error):
            return None

    def _reset_corrupt_cache(self, *, check_intact_first: bool = False) -> None:
        """Unlink and rebuild corrupt cache DB; caller MUST hold _db_write_lock()."""
        if check_intact_first:
            cur_mode = self._intact_schema_mode()
            if cur_mode is not None:
                self.fts_mode = cur_mode
                return
        self._unlink_cache_files()
        self.fts_mode = self._init_schema(_allow_reset=False, _holding_lock=True)

    def _init_schema(self, *, _allow_reset: bool = True, _holding_lock: bool = False) -> str:
        # Fast lock-free read check when DB already matches current schema & FTS mode
        fast_mode = self._fast_schema_mode()
        if fast_mode is not None:
            return fast_mode

        if not _holding_lock:
            with self._db_write_lock():
                return self._init_schema(_allow_reset=_allow_reset, _holding_lock=True)

        try:
            with self._connect() as conn:
                try:
                    conn.execute("PRAGMA journal_mode=WAL")
                except sqlite3.OperationalError:
                    pass
                conn.execute("BEGIN IMMEDIATE")
                try:
                    conn.execute(
                        """CREATE TABLE IF NOT EXISTS index_meta (
                            key TEXT PRIMARY KEY,
                            value TEXT NOT NULL
                        )"""
                    )
                    row_ver = conn.execute(
                        "SELECT value FROM index_meta WHERE key='schema_version'"
                    ).fetchone()
                    row_mode = conn.execute(
                        "SELECT value FROM index_meta WHERE key='fts_mode'"
                    ).fetchone()

                    need_rebuild = (
                        row_ver is None
                        or row_ver["value"] != str(SCHEMA_VERSION)
                        or row_mode is None
                        or row_mode["value"] not in VALID_FTS_MODES
                        or (self._force_fts_mode is not None and row_mode["value"] != self._force_fts_mode)
                    )
                    if need_rebuild:
                        conn.execute("DROP TRIGGER IF EXISTS docs_ai")
                        conn.execute("DROP TRIGGER IF EXISTS docs_ad")
                        conn.execute("DROP TRIGGER IF EXISTS docs_au")
                        conn.execute("DROP TABLE IF EXISTS docs_fts")
                        conn.execute("DROP TABLE IF EXISTS docs")
                        conn.execute("DELETE FROM index_meta WHERE key LIKE 'last_sync:%'")

                    conn.execute(
                        """CREATE TABLE IF NOT EXISTS docs (
                            rowid INTEGER PRIMARY KEY AUTOINCREMENT,
                            workspace_key TEXT NOT NULL,
                            doc_key TEXT NOT NULL,
                            scope TEXT NOT NULL,
                            title TEXT NOT NULL,
                            body TEXT NOT NULL,
                            rel_path TEXT NOT NULL,
                            abs_path TEXT,
                            role_id TEXT,
                            record_kind TEXT NOT NULL,
                            record_id TEXT NOT NULL,
                            mtime_ns INTEGER NOT NULL DEFAULT 0,
                            size INTEGER NOT NULL DEFAULT 0,
                            content_hash TEXT NOT NULL DEFAULT '',
                            readonly INTEGER NOT NULL DEFAULT 0,
                            UNIQUE(workspace_key, doc_key)
                        )"""
                    )
                    conn.execute(
                        "CREATE INDEX IF NOT EXISTS idx_docs_ws_scope ON docs(workspace_key, scope)"
                    )

                    fts_mode = row_mode["value"] if (row_mode and not need_rebuild) else self._setup_fts(conn)
                    conn.execute(
                        "INSERT OR REPLACE INTO index_meta(key, value) VALUES('schema_version', ?)",
                        (str(SCHEMA_VERSION),),
                    )
                    conn.execute(
                        "INSERT OR REPLACE INTO index_meta(key, value) VALUES('fts_mode', ?)",
                        (fts_mode,),
                    )
                    conn.execute("COMMIT")
                except Exception:
                    if conn.in_transaction:
                        conn.execute("ROLLBACK")
                    raise
        except sqlite3.DatabaseError as exc:
            if _allow_reset and _is_corrupt_sqlite_error(exc):
                self._unlink_cache_files()
                return self._init_schema(_allow_reset=False, _holding_lock=True)
            raise
        try:
            self.db_file.chmod(0o600)
        except OSError:
            pass
        return fts_mode

    def _setup_fts(self, conn: sqlite3.Connection) -> str:
        candidates = [self._force_fts_mode] if self._force_fts_mode else ["trigram", "none"]
        for mode in candidates:
            if mode == "none":
                return "none"
            try:
                conn.execute(
                    """CREATE VIRTUAL TABLE IF NOT EXISTS docs_fts USING fts5(
                        title,
                        body,
                        content='docs',
                        content_rowid='rowid',
                        tokenize='trigram'
                    )"""
                )
                conn.execute(
                    """CREATE TRIGGER IF NOT EXISTS docs_ai AFTER INSERT ON docs BEGIN
                        INSERT INTO docs_fts(rowid, title, body) VALUES (new.rowid, new.title, new.body);
                    END"""
                )
                conn.execute(
                    """CREATE TRIGGER IF NOT EXISTS docs_ad AFTER DELETE ON docs BEGIN
                        INSERT INTO docs_fts(docs_fts, rowid, title, body) VALUES('delete', old.rowid, old.title, old.body);
                    END"""
                )
                conn.execute(
                    """CREATE TRIGGER IF NOT EXISTS docs_au AFTER UPDATE ON docs BEGIN
                        INSERT INTO docs_fts(docs_fts, rowid, title, body) VALUES('delete', old.rowid, old.title, old.body);
                        INSERT INTO docs_fts(rowid, title, body) VALUES (new.rowid, new.title, new.body);
                    END"""
                )
                return "trigram"
            except sqlite3.OperationalError:
                conn.execute("DROP TRIGGER IF EXISTS docs_ai")
                conn.execute("DROP TRIGGER IF EXISTS docs_ad")
                conn.execute("DROP TRIGGER IF EXISTS docs_au")
                conn.execute("DROP TABLE IF EXISTS docs_fts")
        return "none"

    def _last_sync_ts(self, conn: sqlite3.Connection) -> float:
        row = conn.execute(
            "SELECT value FROM index_meta WHERE key=?",
            (f"last_sync:{self.workspace_key}",),
        ).fetchone()
        if not row:
            return 0.0
        try:
            return float(row["value"])
        except ValueError:
            return 0.0

    def sync(
        self,
        *,
        force: bool = False,
        max_age_sec: float = DEFAULT_FRESH_SECONDS,
        _allow_reset: bool = True,
    ) -> dict[str, Any]:
        """Incrementally sync workspace files and hub.db/pack.db records into local-index.db."""
        with self._db_write_lock():
            cur_force = force
            cur_age = max_age_sec
            attempts = 2 if _allow_reset else 1
            for attempt in range(attempts):
                try:
                    return self._sync_once(force=cur_force, max_age_sec=cur_age)
                except sqlite3.DatabaseError as exc:
                    if attempt == 0 and _allow_reset and _is_corrupt_sqlite_error(exc):
                        self._reset_corrupt_cache()
                        cur_force = True
                        cur_age = 0.0
                        continue
                    raise
            raise RuntimeError("unreachable")

    def _sync_once(self, *, force: bool = False, max_age_sec: float = DEFAULT_FRESH_SECONDS) -> dict[str, Any]:
        t0 = time.perf_counter()

        with self._connect() as conn:
            last_ts = self._last_sync_ts(conn)
            now = time.time()
            if not force and last_ts > 0 and 0 <= (now - last_ts) < max_age_sec:
                return {
                    "ok": True,
                    "skipped": True,
                    "partial": False,
                    "elapsed_ms": round((time.perf_counter() - t0) * 1000, 2),
                    "stats": self._collect_stats(conn),
                }

            existing_rows = conn.execute(
                "SELECT doc_key, mtime_ns, size, content_hash FROM docs WHERE workspace_key=?",
                (self.workspace_key,),
            ).fetchall()
            existing = {
                r["doc_key"]: (int(r["mtime_ns"]), int(r["size"]), str(r["content_hash"]))
                for r in existing_rows
            }

        # Collect candidates outside write lock to keep lock hold minimal
        seen_keys: set[str] = set()
        upserts: list[dict[str, Any]] = []
        unchanged = 0

        for fpath in _iter_workspace_files(self.workspace):
            try:
                st = os.lstat(fpath)
            except OSError:
                continue
            if not stat_mod.S_ISREG(st.st_mode) or st.st_size > MAX_FILE_BYTES:
                continue
            abs_str = str(fpath.resolve())
            doc_key = f"file:{abs_str}"

            prev = existing.get(doc_key)
            if not force and prev is not None and prev[0] == st.st_mtime_ns and prev[1] == st.st_size:
                seen_keys.add(doc_key)
                unchanged += 1
                continue

            read_res = _safe_read_text(fpath)
            if read_res is None:
                continue
            text, mtime_ns, size = read_res
            seen_keys.add(doc_key)
            scope, role_id, readonly, rel_posix = _classify_workspace_file(self.workspace, fpath)
            title = _first_title(text, fpath.name)
            upserts.append({
                "doc_key": doc_key,
                "scope": scope,
                "title": title,
                "body": text,
                "rel_path": rel_posix,
                "abs_path": abs_str,
                "role_id": role_id,
                "record_kind": "file",
                "record_id": rel_posix,
                "mtime_ns": mtime_ns,
                "size": size,
                "content_hash": _sha256_text(text),
                "readonly": 1 if readonly else 0,
            })

        session_records, hub_ok, pack_ok = _collect_session_records(self.hub_db, self.pack_db)
        for rec in session_records:
            dk = rec["doc_key"]
            seen_keys.add(dk)
            prev = existing.get(dk)
            if not force and prev is not None and prev[2] == rec["content_hash"] and prev[0] == rec["mtime_ns"]:
                unchanged += 1
                continue
            upserts.append(rec)

        # Preserve previously indexed rows for any external DB that failed transiently
        stale_keys: list[str] = []
        for k in existing:
            if k in seen_keys:
                continue
            if not hub_ok and k.startswith("hub:"):
                continue
            if not pack_ok and (k.startswith("pack:") or k.startswith("hub:note:")):
                continue
            stale_keys.append(k)

        partial = not (hub_ok and pack_ok)

        with self._connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            try:
                if stale_keys:
                    conn.executemany(
                        "DELETE FROM docs WHERE workspace_key=? AND doc_key=?",
                        [(self.workspace_key, k) for k in stale_keys],
                    )
                for item in upserts:
                    conn.execute(
                        """INSERT INTO docs(
                            workspace_key, doc_key, scope, title, body, rel_path,
                            abs_path, role_id, record_kind, record_id,
                            mtime_ns, size, content_hash, readonly
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        ON CONFLICT(workspace_key, doc_key) DO UPDATE SET
                            scope=excluded.scope,
                            title=excluded.title,
                            body=excluded.body,
                            rel_path=excluded.rel_path,
                            abs_path=excluded.abs_path,
                            role_id=excluded.role_id,
                            record_kind=excluded.record_kind,
                            record_id=excluded.record_id,
                            mtime_ns=excluded.mtime_ns,
                            size=excluded.size,
                            content_hash=excluded.content_hash,
                            readonly=excluded.readonly
                        """,
                        (
                            self.workspace_key,
                            item["doc_key"],
                            item["scope"],
                            item["title"],
                            item["body"],
                            item["rel_path"],
                            item["abs_path"],
                            item["role_id"],
                            item["record_kind"],
                            item["record_id"],
                            item["mtime_ns"],
                            item["size"],
                            item["content_hash"],
                            item["readonly"],
                        ),
                    )
                if not partial:
                    conn.execute(
                        "INSERT OR REPLACE INTO index_meta(key, value) VALUES(?, ?)",
                        (f"last_sync:{self.workspace_key}", str(time.time())),
                    )
                conn.execute("COMMIT")
                stats = self._collect_stats(conn)
            except Exception:
                if conn.in_transaction:
                    conn.execute("ROLLBACK")
                raise

        return {
            "ok": True,
            "skipped": False,
            "partial": partial,
            "upserted": len(upserts),
            "deleted": len(stale_keys),
            "unchanged": unchanged,
            "elapsed_ms": round((time.perf_counter() - t0) * 1000, 2),
            "stats": stats,
        }

    def _collect_stats(self, conn: sqlite3.Connection) -> dict[str, Any]:
        counts = {"docs": 0, "memory": 0, "sessions": 0}
        rows = conn.execute(
            "SELECT scope, COUNT(*) AS cnt FROM docs WHERE workspace_key=? GROUP BY scope",
            (self.workspace_key,),
        ).fetchall()
        for r in rows:
            sc = str(r["scope"])
            if sc in counts:
                counts[sc] = int(r["cnt"])
        return {
            "docs_count": counts["docs"],
            "memory_count": counts["memory"],
            "sessions_count": counts["sessions"],
            "total_count": sum(counts.values()),
            "fts_mode": self.fts_mode,
            "last_sync_ts": self._last_sync_ts(conn),
        }

    def stats(self, *, _allow_reset: bool = True) -> dict[str, Any]:
        try:
            with self._connect() as conn:
                return self._collect_stats(conn)
        except sqlite3.DatabaseError as exc:
            if _allow_reset and _is_corrupt_sqlite_error(exc):
                with self._db_write_lock():
                    self._reset_corrupt_cache(check_intact_first=True)
                return self.stats(_allow_reset=False)
            raise

    def search(
        self,
        query: Any,
        *,
        scope: str = "all",
        limit: Any = 20,
        auto_sync: bool = True,
        max_age_sec: float = DEFAULT_FRESH_SECONDS,
        _allow_reset: bool = True,
    ) -> dict[str, Any]:
        """Execute 0-Token local full-text search across workspace docs, role memory, and sessions."""
        if scope not in VALID_SCOPES:
            return {"ok": False, "error": f"不支持的 scope: {scope}（可选：{', '.join(VALID_SCOPES)}）"}
        if isinstance(limit, bool):
            return {"ok": False, "error": "limit 必须为整数"}
        try:
            clamped_limit = max(1, min(int(limit), 100))
        except (TypeError, ValueError, OverflowError):
            return {"ok": False, "error": f"无效的 limit 参数: {limit!r}"}

        if query is None:
            q = ""
        elif isinstance(query, str):
            if "\x00" in query:
                return {"ok": False, "error": "query 不能包含空字符"}
            if _utf8_byte_len(query) is None:
                return {"ok": False, "error": "query 包含非法 Unicode 字符"}
            q = query.strip()[:MAX_QUERY_CHARS]
        else:
            return {"ok": False, "error": "query 必须为字符串"}

        if auto_sync:
            self.sync(force=False, max_age_sec=max_age_sec)

        t0 = time.perf_counter()
        if not q:
            return {
                "ok": True,
                "query": "",
                "scope": scope,
                "engine": "empty",
                "elapsed_ms": round((time.perf_counter() - t0) * 1000, 2),
                "index_stats": self.stats(),
                "items": [],
            }

        # Deduplicate whitespace terms and cap term count to bound SQL expression depth
        terms: list[str] = []
        seen_lower: set[str] = set()
        for raw_term in q.split():
            low = raw_term.lower()
            if low in seen_lower:
                continue
            seen_lower.add(low)
            terms.append(raw_term)
            if len(terms) >= MAX_QUERY_TERMS:
                break

        use_trigram_fts = self.fts_mode == "trigram" and all(len(t) >= 3 for t in terms)

        try:
            with self._connect() as conn:
                index_stats = self._collect_stats(conn)
                rows: list[sqlite3.Row] = []
                engine = "like_fallback"

                if use_trigram_fts:
                    fts_query = " AND ".join(_escape_fts_phrase(t) for t in terms)
                    sql = """
                        SELECT d.scope, d.title, d.body, d.rel_path, d.abs_path,
                               d.role_id, d.record_kind, d.record_id, d.mtime_ns, d.readonly
                        FROM docs_fts
                        JOIN docs d ON d.rowid = docs_fts.rowid
                        WHERE docs_fts MATCH ? AND d.workspace_key = ?
                    """
                    params: list[Any] = [fts_query, self.workspace_key]
                    if scope != "all":
                        sql += " AND d.scope = ?"
                        params.append(scope)
                    sql += " ORDER BY bm25(docs_fts, 4.0, 1.0), d.mtime_ns DESC LIMIT ?"
                    params.append(clamped_limit)
                    try:
                        rows = conn.execute(sql, params).fetchall()
                        engine = "fts5_trigram"
                    except sqlite3.OperationalError as exc:
                        if _is_corrupt_sqlite_error(exc):
                            raise
                        rows = []
                        engine = "like_fallback"

                if engine == "like_fallback":
                    conn.create_function(
                        "uni_lower",
                        1,
                        lambda s: s.lower() if isinstance(s, str) else "",
                        deterministic=True,
                    )
                    clauses = ["workspace_key = ?"]
                    params = [self.workspace_key]
                    if scope != "all":
                        clauses.append("scope = ?")
                        params.append(scope)
                    for term in terms:
                        clauses.append("(uni_lower(title) LIKE ? ESCAPE '\\' OR uni_lower(body) LIKE ? ESCAPE '\\')")
                        pat = f"%{_escape_like(term.lower())}%"
                        params.extend([pat, pat])
                    first_pat = f"%{_escape_like(terms[0].lower())}%"
                    candidate_limit = max(clamped_limit * 5, 100)
                    sql = (
                        "SELECT scope, title, body, rel_path, abs_path, role_id, "
                        "record_kind, record_id, mtime_ns, readonly "
                        f"FROM docs WHERE {' AND '.join(clauses)} "
                        "ORDER BY (CASE WHEN uni_lower(title) LIKE ? ESCAPE '\\' THEN 0 ELSE 1 END), "
                        "mtime_ns DESC LIMIT ?"
                    )
                    params.extend([first_pat, candidate_limit])
                    candidates = conn.execute(sql, params).fetchall()

                    def _rank(r: sqlite3.Row) -> tuple[int, int, int]:
                        t_low = str(r["title"]).lower()
                        b_low = str(r["body"]).lower()
                        title_hits = sum(1 for term in terms if term.lower() in t_low)
                        body_hits = sum(b_low.count(term.lower()) for term in terms)
                        return (title_hits, min(body_hits, 20), int(r["mtime_ns"] or 0))

                    rows = sorted(candidates, key=_rank, reverse=True)[:clamped_limit]
        except sqlite3.DatabaseError as exc:
            if _allow_reset and _is_corrupt_sqlite_error(exc):
                with self._db_write_lock():
                    self._reset_corrupt_cache(check_intact_first=True)
                if auto_sync:
                    self.sync(force=True, max_age_sec=0.0, _allow_reset=False)
                return self.search(
                    query,
                    scope=scope,
                    limit=limit,
                    auto_sync=False,
                    max_age_sec=max_age_sec,
                    _allow_reset=False,
                )
            raise

        items: list[dict[str, Any]] = []
        for r in rows:
            line_no, snippet, highlights = _extract_snippet(str(r["body"]), terms)
            items.append({
                "scope": str(r["scope"]),
                "title": str(r["title"]),
                "rel_path": str(r["rel_path"]),
                "abs_path": r["abs_path"],
                "role_id": r["role_id"],
                "record_kind": str(r["record_kind"]),
                "record_id": str(r["record_id"]),
                "line_no": line_no,
                "snippet": snippet,
                "highlights": highlights,
                "mtime_ns": int(r["mtime_ns"] or 0),
                "readonly": bool(r["readonly"]),
            })

        return {
            "ok": True,
            "query": q,
            "scope": scope,
            "engine": engine,
            "elapsed_ms": round((time.perf_counter() - t0) * 1000, 2),
            "index_stats": index_stats,
            "items": items,
        }


# ==================== 0-TOKEN MEMORY HEALTH ANALYZER ====================


def _normalize_for_similarity(text: str) -> str:
    return _NORM_STRIP_RE.sub("", text).lower()


def _char_bigrams(norm_text: str) -> frozenset[str]:
    if len(norm_text) < 2:
        return frozenset({norm_text}) if norm_text else frozenset()
    return frozenset(norm_text[i:i + 2] for i in range(len(norm_text) - 1))


def _parse_latest_date(text: str) -> date | None:
    """Return the latest valid calendar date on a line (ignoring malformed dates like 2026-02-30)."""
    latest: date | None = None
    for m in _DATE_RE.finditer(text):
        groups = m.groups()
        if groups[0] is not None:
            y, mo, d = int(groups[0]), int(groups[1]), int(groups[2])
        elif groups[3] is not None:
            y, mo, d = int(groups[3]), int(groups[4]), int(groups[5])
        else:
            y, mo, d = int(groups[6]), int(groups[7]), int(groups[8])
        try:
            parsed = date(y, mo, d)
        except ValueError:
            continue
        if latest is None or parsed > latest:
            latest = parsed
    return latest


def analyze_memory_health(
    text: Any,
    *,
    limit_bytes: int = MEMORY_LIMIT_BYTES,
    similarity_threshold: float = DEFAULT_SIMILARITY_THRESHOLD,
    stale_days: int = DEFAULT_STALE_DAYS,
    today: date | None = None,
    raw_size_bytes: int | None = None,
) -> dict[str, Any]:
    """0-Token static health check for MEMORY.md: size cap, duplicate entries, and stale dates.

    Note: stale entries are advisory-only (never auto-deleted and do not fail `healthy`).
    """
    if not isinstance(text, str):
        return {"ok": False, "error": "记忆文本必须为字符串"}
    if isinstance(limit_bytes, bool) or limit_bytes <= 0:
        return {"ok": False, "error": "limit_bytes 必须为正整数"}

    computed_bytes = _utf8_byte_len(text)
    if computed_bytes is None:
        return {"ok": False, "error": "记忆文本包含非法 Unicode 字符"}
    size_bytes = raw_size_bytes if raw_size_bytes is not None else computed_bytes

    ref_today = today or date.today()
    memory_kb = round(size_bytes / 1024.0, 2)
    limit_kb = round(limit_bytes / 1024.0, 2)
    usage_pct = round((size_bytes / limit_bytes) * 100.0, 1)

    clean_text = text[1:] if text.startswith("\ufeff") else text
    entries: list[dict[str, Any]] = []
    stale: list[dict[str, Any]] = []
    in_fence = False
    fence_char = ""
    fence_len = 0

    for idx, raw_line in enumerate(clean_text.splitlines(), start=1):
        stripped = raw_line.strip()
        fm = _FENCE_RE.match(stripped)
        if fm:
            marker = fm.group(1)
            rest = stripped[fm.end():]
            if not in_fence:
                if not (marker[0] == "`" and "`" in rest):
                    in_fence = True
                    fence_char = marker[0]
                    fence_len = len(marker)
                    continue
            elif marker[0] == fence_char and len(marker) >= fence_len and not rest.strip():
                in_fence = False
                continue
        if in_fence or not stripped or _DIVIDER_RE.match(stripped):
            continue

        hm = _HEADING_RE.match(stripped)
        if hm:
            dt = _parse_latest_date(hm.group(2).strip())
            if dt is not None:
                age = (ref_today - dt).days
                if age > stale_days:
                    stale.append({
                        "line_no": idx,
                        "date": dt.isoformat(),
                        "days_old": age,
                        "text": stripped[:120],
                    })
            continue

        bm = _BULLET_RE.match(stripped)
        entry_text = bm.group(1).strip() if bm else stripped
        entries.append({"line_no": idx, "text": entry_text})
        dt = _parse_latest_date(entry_text)
        if dt is not None:
            age = (ref_today - dt).days
            if age > stale_days:
                stale.append({
                    "line_no": idx,
                    "date": dt.isoformat(),
                    "days_old": age,
                    "text": stripped[:120],
                })

    # Precompute bigram sets once in O(N), cap comparisons & output to prevent O(N^2) blowup
    prepared: list[tuple[dict[str, Any], frozenset[str], int]] = []
    for ent in entries[:MAX_DUPLICATE_CHECK_ENTRIES]:
        norm = _normalize_for_similarity(ent["text"])
        if len(norm) < MIN_DUPLICATE_NORM_LEN:
            continue
        bg = _char_bigrams(norm)
        if bg:
            prepared.append((ent, bg, len(bg)))

    all_duplicates: list[dict[str, Any]] = []
    for i in range(len(prepared)):
        ent_a, bg_a, len_a = prepared[i]
        for j in range(i + 1, len(prepared)):
            ent_b, bg_b, len_b = prepared[j]
            max_len = len_a if len_a >= len_b else len_b
            min_len = len_b if len_a >= len_b else len_a
            if (min_len / max_len) < similarity_threshold:
                continue
            inter = len(bg_a & bg_b)
            union = len_a + len_b - inter
            score = inter / union if union else 0.0
            if score >= similarity_threshold:
                all_duplicates.append({
                    "line_a": ent_a["line_no"],
                    "line_b": ent_b["line_no"],
                    "text_a": ent_a["text"][:120],
                    "text_b": ent_b["text"][:120],
                    "similarity": round(score, 3),
                })

    all_duplicates.sort(key=lambda d: (-d["similarity"], d["line_a"], d["line_b"]))
    duplicates_total = len(all_duplicates)
    duplicates = all_duplicates[:MAX_DUPLICATE_PAIRS]
    duplicates_truncated = duplicates_total > MAX_DUPLICATE_PAIRS or len(entries) > MAX_DUPLICATE_CHECK_ENTRIES

    over_limit = size_bytes > limit_bytes
    near_limit = usage_pct >= 80.0

    return {
        "ok": True,
        "size_bytes": size_bytes,
        "memory_kb": memory_kb,
        "limit_kb": limit_kb,
        "usage_pct": usage_pct,
        "near_limit": near_limit,
        "over_limit": over_limit,
        "total_entries": len(entries),
        "duplicates": duplicates,
        "duplicates_total": duplicates_total,
        "duplicates_truncated": duplicates_truncated,
        "stale": stale,
        "healthy": (duplicates_total == 0 and not over_limit),
    }


def analyze_memory_file(
    file_path: str | Path,
    *,
    limit_bytes: int = MEMORY_LIMIT_BYTES,
    max_read_bytes: int = MAX_FILE_BYTES,
    similarity_threshold: float = DEFAULT_SIMILARITY_THRESHOLD,
    stale_days: int = DEFAULT_STALE_DAYS,
    today: date | None = None,
) -> dict[str, Any]:
    """Read a regular memory file strictly read-only (no symlinks, size-bounded) and analyze health."""
    path = Path(file_path).expanduser()
    read_res = _read_regular_file_readonly(path, max_bytes=max_read_bytes, strip_bom=True)
    status = read_res["status"]
    if status != "ok":
        out: dict[str, Any] = {
            "ok": False,
            "error": read_res["error"],
            "exists": status not in ("not_found", "io_error"),
        }
        if status == "symlink":
            out["readonly"] = True
        if status == "too_large":
            out["over_limit"] = True
            if "size_bytes" in read_res:
                out["size_bytes"] = read_res["size_bytes"]
        return out

    report = analyze_memory_health(
        read_res["text"],
        limit_bytes=limit_bytes,
        similarity_threshold=similarity_threshold,
        stale_days=stale_days,
        today=today,
        raw_size_bytes=read_res["raw_size_bytes"],
    )
    if report.get("ok"):
        report["path"] = str(path)
    return report


# ==================== SIDE-EFFECT-FREE UNIFIED DIFF PREVIEW ====================


def preview_unified_diff(
    old_text: Any,
    new_text: Any,
    *,
    rel_path: str = "MEMORY.md",
    context_lines: Any = 3,
) -> dict[str, Any]:
    """Compute line-level unified diff without touching disk (preserving newline/CRLF sensitivity)."""
    if not isinstance(old_text, str) or not isinstance(new_text, str):
        return {"ok": False, "error": "Diff 输入必须为字符串"}
    if _utf8_byte_len(old_text) is None or _utf8_byte_len(new_text) is None:
        return {"ok": False, "error": "Diff 输入包含非法 Unicode 字符"}
    if isinstance(context_lines, bool):
        return {"ok": False, "error": "context_lines 必须为整数"}
    try:
        ctx = max(0, min(int(context_lines), 20))
    except (TypeError, ValueError, OverflowError):
        return {"ok": False, "error": f"无效的 context_lines: {context_lines!r}"}

    old_lines = old_text.splitlines(keepends=True)
    new_lines = new_text.splitlines(keepends=True)
    diff_iter = list(
        difflib.unified_diff(
            old_lines,
            new_lines,
            fromfile=f"a/{rel_path}",
            tofile=f"b/{rel_path}",
            n=ctx,
        )
    )

    structured: list[dict[str, str]] = []
    added = 0
    removed = 0
    for idx, raw_line in enumerate(diff_iter):
        line = raw_line.rstrip("\r\n")
        if idx < 2 and line.startswith(("--- ", "+++ ")):
            continue
        if line.startswith("@@ "):
            structured.append({"type": "hunk", "text": line})
        elif line.startswith("+"):
            added += 1
            structured.append({"type": "add", "text": line[1:]})
        elif line.startswith("-"):
            removed += 1
            structured.append({"type": "del", "text": line[1:]})
        elif line.startswith(" "):
            structured.append({"type": "ctx", "text": line[1:]})
        else:
            structured.append({"type": "ctx", "text": line})

    return {
        "ok": True,
        "path": rel_path,
        "changed": old_text != new_text,
        "added": added,
        "removed": removed,
        "lines": structured,
        "unified_diff": "\n".join(raw.rstrip("\r\n") for raw in diff_iter),
    }


def preview_file_diff(
    file_path: str | Path,
    new_content: Any,
    *,
    rel_path: str | None = None,
    readonly: bool = False,
    context_lines: Any = 3,
    max_bytes: int = MAX_FILE_BYTES,
    normalize_eol: bool = False,
) -> dict[str, Any]:
    """Preview unified diff against a disk file and return current mtime_ns (strictly read-only)."""
    if readonly:
        return {
            "ok": False,
            "readonly": True,
            "error": "该文件受只读保护，禁止写入",
        }
    if not isinstance(new_content, str):
        return {"ok": False, "error": "new_content 必须为字符串"}
    new_size = _utf8_byte_len(new_content)
    if new_size is None:
        return {"ok": False, "error": "new_content 包含非法 Unicode 字符"}
    if new_size > max_bytes:
        return {"ok": False, "error": f"待写入内容超过上限（{max_bytes // 1024} KB）"}

    path = Path(file_path).expanduser()
    label = rel_path or path.name

    read_res = _read_regular_file_readonly(
        path,
        max_bytes=max_bytes,
        reject_hardlinks=True,
        strip_bom=False,
    )
    status = read_res["status"]
    if status == "not_found":
        old_text = ""
        mtime_ns = 0
        is_new_file = True
    elif status == "ok":
        old_text = read_res["text"]
        mtime_ns = read_res["mtime_ns"]
        is_new_file = False
    else:
        out: dict[str, Any] = {"ok": False, "error": read_res["error"]}
        if status in ("symlink", "hardlink"):
            out["readonly"] = True
        return out

    cmp_old = old_text
    cmp_new = new_content
    if normalize_eol:
        cmp_old = cmp_old.replace("\r\n", "\n").replace("\r", "\n")
        cmp_new = cmp_new.replace("\r\n", "\n").replace("\r", "\n")

    res = preview_unified_diff(
        cmp_old,
        cmp_new,
        rel_path=label,
        context_lines=context_lines,
    )
    if not res.get("ok"):
        return res
    res["mtime_ns"] = mtime_ns
    res["is_new_file"] = is_new_file
    return res
