#!/usr/bin/env python3
"""Local Agent Inbox daemon & CLI for Tiny Inbox.

Monitors whitelisted Feishu (Lark) chats/DMs via 30s lightweight polling
and agent.qq.com email via `agently-cli message +watch`, storing incoming
messages locally under ~/.agent-inbox/ so cross-platform agent hooks can
inject unread originals directly into active conversations.
"""

from __future__ import annotations

import argparse
import collections
import contextlib
import fcntl
import html
import json
import os
import re
import signal
import subprocess
import sys
import threading
import time
from datetime import datetime, timedelta
from html.parser import HTMLParser
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

_SCRIPT_DIR = str(Path(__file__).resolve().parent)
if _SCRIPT_DIR not in sys.path:
    sys.path.insert(0, _SCRIPT_DIR)

import inbox_api
import inbox_imap
import inbox_profile
import inbox_recordings
import inbox_store

_IN_DAEMON_API = False


TIMEZONE = ZoneInfo("Asia/Shanghai")
INBOX_DIR = Path.home() / ".agent-inbox"
CONFIG_PATH = INBOX_DIR / "config.json"
INBOX_PATH = INBOX_DIR / "inbox.jsonl"
STATE_PATH = INBOX_DIR / "state.json"
LOCK_PATH = INBOX_DIR / ".lock"
SYNC_LOCK_PATH = INBOX_DIR / ".lark_sync.lock"
LOG_PATH = INBOX_DIR / "daemon.log"
ERR_LOG_PATH = INBOX_DIR / "daemon.err.log"
LAUNCHD_LABEL = "com.tinyinbox.daemon"
LAUNCHD_PLIST = Path.home() / "Library" / "LaunchAgents" / f"{LAUNCHD_LABEL}.plist"

MAX_SEEN_IDS_PER_BUCKET = 500
MAX_INBOX_RECORDS = 300
LARK_QUOTA_ERROR_CODE = 99991403
DEFAULT_CHANGE_POLL_INTERVAL_SEC = 180
DEFAULT_RECONCILE_INTERVAL_SEC = 3600
DEFAULT_OVERLAP_SEC = 120
DEFAULT_INITIAL_LOOKBACK_SEC = 3600
DEFAULT_PAGE_SIZE = 50
MIN_CHANGE_POLL_INTERVAL_SEC = 60
MIN_RECONCILE_INTERVAL_SEC = 300
P2P_BATCH_SIZE = 50
P2P_MISS_COOLDOWN_SEC = 3600
SEARCH_CHAT_BATCH_SIZE = 50
MAX_SEARCH_PAGES = 10
MAX_PAGES_PER_CHAT = 200
SCOPE_CACHE_TTL_SEC = 6 * 3600

_LARK_SYNC_THREAD_LOCK = threading.Lock()
_WS_DEDUP_LOCK = threading.Lock()
_WS_RECENT_MIDS: collections.OrderedDict[str, float] = collections.OrderedDict()
_WS_RECENT_LIMIT = 2000


class SyncLockBusy(RuntimeError):
    """已有同步任务正在占用飞书同步锁。"""


DEFAULT_CONFIG: dict[str, Any] = {
    "lark": {
        "enabled": False,
        "bin": "lark-cli",
        "event_ws_enabled": True,
        "watcher_enabled": True,
        # 已有外部机器人进程时的协同策略：auto（自动检测冲突并避让）| off（由 Tiny Inbox 独占）| coexist（仅收件箱入库，不抢回复）
        "external_bot_mode": "auto",
        # 轻量批量搜索变化间隔（默认 3 分钟）与每小时逐会话兜底核对间隔（默认 1 小时）
        "change_poll_interval_sec": DEFAULT_CHANGE_POLL_INTERVAL_SEC,
        "reconcile_interval_sec": DEFAULT_RECONCILE_INTERVAL_SEC,
        "overlap_sec": DEFAULT_OVERLAP_SEC,
        "initial_lookback_sec": DEFAULT_INITIAL_LOOKBACK_SEC,
        # 主人自己的 open_id、助手机器人的 app_id 和 open_id，装的时候填
        "self_open_id": "",
        "self_bot_ids": [],
        "page_size": DEFAULT_PAGE_SIZE,
        # 要收哪些人的私聊、哪些群：[{"name": "张三", "open_id": "ou_xxx"}]、[{"name": "项目群", "chat_id": "oc_xxx"}]
        "users": [],
        "chats": [],
    },
    "agently_mail": {
        "enabled": False,
        "bin": "agently-cli",
        "watch_restart_sec": 10,
    },
    # 这份收件箱是谁的，字段说明见 inbox_profile.py
    "profile": {
        "owner_name": "",
        "assistant_name": "",
        "owner_mention_names": [],
        "workspace_root": "",
        "todo_staging_file": "inbox-todos.md",
    },
    "hook": {
        "max_items": 5,
        "max_body_chars": 1200,
        "max_age_hours": 24,
        "notify_desktop": False,
    },
}


class _HTMLTextExtractor(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self._skip_depth = 0
        self._parts: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        lower = tag.lower()
        if lower in {"script", "style", "head"}:
            self._skip_depth += 1
        elif lower in {"br", "p", "div", "li", "tr", "h1", "h2", "h3", "h4"}:
            self._parts.append("\n")

    def handle_endtag(self, tag: str) -> None:
        lower = tag.lower()
        if lower in {"script", "style", "head"} and self._skip_depth > 0:
            self._skip_depth -= 1
        elif lower in {"p", "div", "li", "tr"}:
            self._parts.append("\n")

    def handle_data(self, data: str) -> None:
        if self._skip_depth == 0:
            self._parts.append(data)

    def text(self) -> str:
        raw = html.unescape("".join(self._parts))
        lines = [ln.strip() for ln in raw.splitlines()]
        compact: list[str] = []
        blank = False
        for ln in lines:
            if not ln:
                if not blank and compact:
                    compact.append("")
                blank = True
            else:
                compact.append(ln)
                blank = False
        return "\n".join(compact).strip()


def html_to_text(raw: str) -> str:
    parser = _HTMLTextExtractor()
    try:
        parser.feed(raw)
        parser.close()
        return parser.text()
    except Exception:
        return re.sub(r"<[^>]+>", " ", raw).strip()


def now_str() -> str:
    return datetime.now(TIMEZONE).strftime("%Y-%m-%d %H:%M:%S")


def log(msg: str) -> None:
    print(f"[{now_str()}] {msg}", flush=True)


def ensure_inbox_dir() -> None:
    INBOX_DIR.mkdir(parents=True, exist_ok=True)
    with contextlib.suppress(OSError):
        os.chmod(INBOX_DIR, 0o700)


@contextlib.contextmanager
def inbox_lock():
    ensure_inbox_dir()
    LOCK_PATH.touch(exist_ok=True)
    with LOCK_PATH.open("r+", encoding="utf-8") as handle:
        fcntl.flock(handle.fileno(), fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(handle.fileno(), fcntl.LOCK_UN)


@contextlib.contextmanager
def lark_sync_lock(blocking: bool = True, timeout: float = 0.0):
    """后台增量补查、每小时核对、手动同步与 poll-once 共用的跨进程/跨线程互斥锁。"""
    ensure_inbox_dir()
    deadline = (time.monotonic() + timeout) if (blocking and timeout > 0) else None

    if blocking:
        if deadline is not None:
            acquired_thread = _LARK_SYNC_THREAD_LOCK.acquire(timeout=max(0.0, deadline - time.monotonic()))
        else:
            acquired_thread = _LARK_SYNC_THREAD_LOCK.acquire(blocking=True)
    else:
        acquired_thread = _LARK_SYNC_THREAD_LOCK.acquire(blocking=False)

    if not acquired_thread:
        raise SyncLockBusy("飞书同步正在进行中")

    handle = None
    try:
        SYNC_LOCK_PATH.touch(exist_ok=True)
        handle = SYNC_LOCK_PATH.open("r+", encoding="utf-8")
        while True:
            try:
                flags = fcntl.LOCK_EX | (0 if (blocking and deadline is None) else fcntl.LOCK_NB)
                fcntl.flock(handle.fileno(), flags)
                break
            except BlockingIOError:
                if not blocking:
                    raise SyncLockBusy("飞书同步正在进行中")
                if deadline is not None and time.monotonic() >= deadline:
                    raise SyncLockBusy("等待飞书同步锁超时")
                time.sleep(0.05)
        try:
            yield
        finally:
            with contextlib.suppress(OSError):
                fcntl.flock(handle.fileno(), fcntl.LOCK_UN)
    finally:
        if handle is not None:
            with contextlib.suppress(OSError):
                handle.close()
        _LARK_SYNC_THREAD_LOCK.release()


def normalize_lark_config(cfg: dict[str, Any]) -> dict[str, Any]:
    """将配置归一化为新版飞书采集参数，兼容老用户 config.json（不再继承旧 12s poll_interval_sec）。"""
    raw = cfg.get("lark") if isinstance(cfg, dict) and isinstance(cfg.get("lark"), dict) else {}
    has_new_schedule = "change_poll_interval_sec" in raw or "reconcile_interval_sec" in raw

    ext_mode = str(raw.get("external_bot_mode") or "auto").strip().lower()
    if ext_mode not in {"auto", "off", "coexist"}:
        ext_mode = "auto"

    raw_change = raw.get("change_poll_interval_sec")
    try:
        change_sec = int(raw_change) if raw_change is not None else DEFAULT_CHANGE_POLL_INTERVAL_SEC
    except (TypeError, ValueError):
        change_sec = DEFAULT_CHANGE_POLL_INTERVAL_SEC
    change_sec = max(MIN_CHANGE_POLL_INTERVAL_SEC, change_sec)

    raw_reconcile = raw.get("reconcile_interval_sec")
    try:
        reconcile_sec = int(raw_reconcile) if raw_reconcile is not None else DEFAULT_RECONCILE_INTERVAL_SEC
    except (TypeError, ValueError):
        reconcile_sec = DEFAULT_RECONCILE_INTERVAL_SEC
    reconcile_sec = max(MIN_RECONCILE_INTERVAL_SEC, reconcile_sec)

    try:
        overlap_sec = int(raw.get("overlap_sec") if raw.get("overlap_sec") is not None else DEFAULT_OVERLAP_SEC)
    except (TypeError, ValueError):
        overlap_sec = DEFAULT_OVERLAP_SEC
    overlap_sec = max(10, min(overlap_sec, 1800))

    try:
        lookback_sec = int(
            raw.get("initial_lookback_sec") if raw.get("initial_lookback_sec") is not None else DEFAULT_INITIAL_LOOKBACK_SEC
        )
    except (TypeError, ValueError):
        lookback_sec = DEFAULT_INITIAL_LOOKBACK_SEC
    lookback_sec = max(60, min(lookback_sec, 7 * 86400))

    raw_page_size = raw.get("page_size")
    try:
        page_size = int(raw_page_size) if raw_page_size is not None else DEFAULT_PAGE_SIZE
    except (TypeError, ValueError):
        page_size = DEFAULT_PAGE_SIZE
    # 老用户配置默认 page_size=10；升级后自动提升到 50 减少翻页与 API 调用次数
    if not has_new_schedule and page_size <= 10:
        page_size = DEFAULT_PAGE_SIZE
    page_size = max(1, min(page_size, 50))

    self_open_id = str(raw.get("self_open_id") or "").strip()
    self_bot_ids = [str(x).strip() for x in (raw.get("self_bot_ids") or []) if str(x).strip()]
    users = [u for u in (raw.get("users") or []) if isinstance(u, dict) and u.get("open_id")]
    chats = [c for c in (raw.get("chats") or []) if isinstance(c, dict) and c.get("chat_id")]
    if "enabled" in raw:
        enabled = bool(raw.get("enabled"))
    else:
        enabled = bool(self_open_id or self_bot_ids or users or chats)

    return {
        "enabled": enabled,
        "bin": str(raw.get("bin") or "lark-cli"),
        "event_ws_enabled": bool(raw.get("event_ws_enabled", True)),
        "watcher_enabled": bool(raw.get("watcher_enabled", True)),
        "external_bot_mode": ext_mode,
        "change_poll_interval_sec": change_sec,
        "reconcile_interval_sec": reconcile_sec,
        "overlap_sec": overlap_sec,
        "initial_lookback_sec": lookback_sec,
        "page_size": page_size,
        "self_open_id": self_open_id,
        "self_bot_ids": self_bot_ids,
        "users": users,
        "chats": chats,
        "legacy_poll_interval_sec": raw.get("poll_interval_sec"),
    }


def atomic_write_text(path: Path, text: str, mode: int = 0o600) -> None:
    ensure_inbox_dir()
    tmp = path.with_suffix(path.suffix + f".tmp.{os.getpid()}.{threading.get_ident()}")
    tmp.write_text(text, encoding="utf-8")
    with contextlib.suppress(OSError):
        os.chmod(tmp, mode)
    tmp.replace(path)


def load_config() -> dict[str, Any]:
    ensure_inbox_dir()
    if not CONFIG_PATH.is_file():
        return json.loads(json.dumps(DEFAULT_CONFIG))
    try:
        data = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            return data
    except (OSError, json.JSONDecodeError):
        pass
    return json.loads(json.dumps(DEFAULT_CONFIG))


def init_config(force: bool = False) -> Path:
    ensure_inbox_dir()
    if CONFIG_PATH.is_file() and not force:
        return CONFIG_PATH
    atomic_write_text(
        CONFIG_PATH,
        json.dumps(DEFAULT_CONFIG, ensure_ascii=False, indent=2) + "\n",
    )
    return CONFIG_PATH


def _default_state() -> dict[str, Any]:
    return {
        "lark_seen": {},
        "lark_p2p_cache": {},
        "lark_cursors": {},
        "lark_quota": {},
        "lark_last_search_ts": 0,
        "lark_last_reconcile_ts": 0,
        "lark_scope_cache": {},
        "mail_seen": [],
        "mail_seeded": False,
        "health": {},
    }


def _load_state_unlocked() -> dict[str, Any]:
    if not STATE_PATH.is_file():
        return _default_state()
    try:
        data = json.loads(STATE_PATH.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            for k, v in _default_state().items():
                data.setdefault(k, v)
            return data
    except (OSError, json.JSONDecodeError):
        pass
    return _default_state()


def _save_state_unlocked(state: dict[str, Any]) -> None:
    atomic_write_text(STATE_PATH, json.dumps(state, ensure_ascii=False, indent=2) + "\n")


def _load_inbox_unlocked() -> list[dict[str, Any]]:
    if not INBOX_PATH.is_file():
        return []
    items: list[dict[str, Any]] = []
    try:
        with INBOX_PATH.open("r", encoding="utf-8", errors="ignore") as handle:
            for line in handle:
                stripped = line.strip()
                if not stripped:
                    continue
                try:
                    obj = json.loads(stripped)
                except json.JSONDecodeError:
                    continue
                if isinstance(obj, dict) and obj.get("uid"):
                    items.append(obj)
    except OSError:
        return []
    return items


def _save_inbox_unlocked(items: list[dict[str, Any]]) -> None:
    # Keep newest records bounded while preserving unacked recent items.
    if len(items) > MAX_INBOX_RECORDS:
        now_ts = time.time()
        keep: list[dict[str, Any]] = []
        older: list[dict[str, Any]] = []
        for item in items:
            age = now_ts - float(item.get("received_ts") or 0)
            if not item.get("acked") and age < 7 * 86400:
                keep.append(item)
            else:
                older.append(item)
        budget = max(0, MAX_INBOX_RECORDS - len(keep))
        items = older[-budget:] + keep if budget > 0 else keep[-MAX_INBOX_RECORDS:]
        items.sort(key=lambda x: float(x.get("received_ts") or 0))

    lines = [json.dumps(item, ensure_ascii=False) for item in items]
    atomic_write_text(INBOX_PATH, ("\n".join(lines) + "\n") if lines else "")


def append_messages(new_items: list[dict[str, Any]], strict_db: bool = False) -> int:
    if not new_items:
        return 0
    # Dual-write: SQLite is the primary structured store; inbox.jsonl remains
    # updated for Claude Code hook compatibility.
    sql_added = 0
    try:
        sql_added = inbox_store.upsert_messages(new_items)
    except Exception as exc:
        if strict_db:
            raise
        log(f"[store] sqlite upsert warning: {exc}")

    with inbox_lock():
        existing = _load_inbox_unlocked()
        seen_uids = {str(it.get("uid")) for it in existing}
        added = 0
        for item in new_items:
            uid = str(item.get("uid") or "")
            if not uid or uid in seen_uids:
                continue
            existing.append(item)
            seen_uids.add(uid)
            added += 1
        if added > 0:
            _save_inbox_unlocked(existing)

    effective_added = sql_added if strict_db else max(added, sql_added)
    if effective_added > 0:
        # 检测新飞书消息中的笔记链接（飞书妙记、Get笔记）与群文字会议纪要，后台自动整理并入录音通道
        lark_with_minutes = [
            it
            for it in new_items
            if isinstance(it, dict)
            and it.get("source") == "lark"
            and inbox_recordings.has_group_recording_candidate(
                f"{it.get('content') or ''}\n{it.get('link') or ''}"
            )
        ]
        if lark_with_minutes:
            def _bg_extract_minutes(batch: list[dict[str, Any]]) -> None:
                try:
                    res = inbox_recordings.extract_recordings_from_lark_messages(batch)
                    if res.get("extracted"):
                        if _IN_DAEMON_API:
                            inbox_api.publish_update("recordings_group_extract")
                        else:
                            inbox_api.ping_running_api("recordings_group_extract")
                except Exception as exc:
                    log(f"[recordings] group link extract error: {exc}")

            threading.Thread(target=_bg_extract_minutes, args=(lark_with_minutes,), daemon=True).start()

        if _IN_DAEMON_API:
            inbox_api.publish_update("new_messages")
        else:
            inbox_api.ping_running_api("new_messages")
    return effective_added


def update_health(channel: str, ok: bool, detail: str = "") -> None:
    with inbox_lock():
        state = _load_state_unlocked()
        health = state.setdefault("health", {})
        health[channel] = {
            "ok": ok,
            "updated_at": now_str(),
            "updated_ts": int(time.time()),
            "detail": detail[:240],
        }
        health["daemon_pid"] = os.getpid()
        _save_state_unlocked(state)


def parse_first_json_object(raw: str) -> dict[str, Any] | None:
    start = raw.find("{")
    if start == -1:
        return None
    decoder = json.JSONDecoder()
    try:
        obj, _ = decoder.raw_decode(raw[start:])
        return obj if isinstance(obj, dict) else None
    except json.JSONDecodeError:
        return None


def build_exec_env() -> dict[str, str]:
    env = os.environ.copy()
    extra_paths = [
        str(Path.home() / ".local" / "bin"),
        "/opt/homebrew/bin",
        "/usr/local/bin",
        "/usr/bin",
        "/bin",
    ]
    current = env.get("PATH", "")
    parts = [p for p in current.split(":") if p]
    for p in reversed(extra_paths):
        if p not in parts:
            parts.insert(0, p)
    env["PATH"] = ":".join(parts)
    return env


def _trim_seen(ids: list[str]) -> list[str]:
    if len(ids) <= MAX_SEEN_IDS_PER_BUCKET:
        return ids
    return ids[-MAX_SEEN_IDS_PER_BUCKET:]


def _fmt_iso_ts(ts: int | float) -> str:
    return datetime.fromtimestamp(int(ts), tz=TIMEZONE).isoformat(timespec="seconds")


def _parse_lark_timestamp_sec(val: Any) -> int:
    """将飞书 create_time / timestamp（毫秒数字、秒数字、ISO8601 或本地时间字符串）解析为秒级 Unix 时间戳。"""
    if val is None or val == "":
        return 0
    if isinstance(val, (int, float)):
        num = float(val)
        return int(num / 1000.0) if num >= 1e12 else int(num)
    s = str(val).strip()
    if not s:
        return 0
    if re.fullmatch(r"\d+(?:\.\d+)?", s):
        num = float(s)
        return int(num / 1000.0) if num >= 1e12 else int(num)
    iso = s[:-1] + "+00:00" if s.endswith("Z") else s
    with contextlib.suppress(ValueError):
        dt = datetime.fromisoformat(iso)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=TIMEZONE)
        return int(dt.timestamp())
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y/%m/%d %H:%M:%S", "%Y/%m/%d %H:%M"):
        with contextlib.suppress(ValueError):
            dt = datetime.strptime(s, fmt).replace(tzinfo=TIMEZONE)
            return int(dt.timestamp())
    return 0


def _format_sent_at(raw_time: Any, fallback_ts: int) -> str:
    ts = _parse_lark_timestamp_sec(raw_time)
    if ts > 0:
        return datetime.fromtimestamp(ts, tz=TIMEZONE).strftime("%Y-%m-%d %H:%M:%S")
    if isinstance(raw_time, str) and raw_time.strip():
        return raw_time.strip()
    return datetime.fromtimestamp(fallback_ts, tz=TIMEZONE).strftime("%Y-%m-%d %H:%M:%S")


def _next_month_reset_ts(now_ts: float | None = None) -> int:
    """飞书企业自建应用月额度在每月 1 日 00:00 刷新，默认冷却至下月 1 日 00:05。"""
    dt = datetime.fromtimestamp(now_ts if now_ts is not None else time.time(), tz=TIMEZONE)
    if dt.month == 12:
        nxt = dt.replace(year=dt.year + 1, month=1, day=1, hour=0, minute=5, second=0, microsecond=0)
    else:
        nxt = dt.replace(month=dt.month + 1, day=1, hour=0, minute=5, second=0, microsecond=0)
    return int(nxt.timestamp())


def _extract_error_code(obj: dict[str, Any] | None, text: str) -> int | None:
    if isinstance(obj, dict):
        for candidate in (
            obj.get("code"),
            (obj.get("error") or {}).get("code") if isinstance(obj.get("error"), dict) else None,
            (obj.get("response") or {}).get("code") if isinstance(obj.get("response"), dict) else None,
            ((obj.get("response") or {}).get("error") or {}).get("code")
            if isinstance(obj.get("response"), dict) and isinstance((obj.get("response") or {}).get("error"), dict)
            else None,
        ):
            if candidate is not None:
                with contextlib.suppress(ValueError, TypeError):
                    ival = int(candidate)
                    if ival != 0:
                        return ival
    if str(LARK_QUOTA_ERROR_CODE) in text:
        return LARK_QUOTA_ERROR_CODE
    m = re.search(r'"code"\s*:\s*(\d{5,10})', text)
    if m:
        with contextlib.suppress(ValueError):
            ival = int(m.group(1))
            if ival != 0:
                return ival
    return None


def _extract_error_message(obj: dict[str, Any] | None, stderr: str, stdout: str, returncode: int) -> str:
    if isinstance(obj, dict):
        err = obj.get("error")
        if isinstance(err, dict):
            msg = str(err.get("message") or err.get("msg") or "").strip()
            code = err.get("code")
            if msg:
                return f"{msg} (code={code})" if code is not None else msg
        elif isinstance(err, str) and err.strip():
            return err.strip()
        msg = str(obj.get("msg") or obj.get("message") or "").strip()
        code = obj.get("code")
        if msg and msg.lower() != "success":
            return f"{msg} (code={code})" if code not in (None, 0) else msg
    combined = (stderr or "").strip() or (stdout or "").strip()
    meaningful = [ln.strip() for ln in combined.splitlines() if ln.strip() and ln.strip() not in {"{", "}", "[", "]"}]
    if meaningful:
        return " ".join(meaningful[-2:])[:240]
    return f"exit={returncode}"


def _run_lark_cli(
    lark_bin: str,
    args: list[str],
    timeout: int = 25,
    env: dict[str, str] | None = None,
) -> dict[str, Any]:
    """统一执行 lark-cli 并结构化解析返回值、错误码、月额度耗尽(99991403)与分页游标失效。"""
    exec_env = env or build_exec_env()
    exec_env.setdefault("LARKSUITE_CLI_NO_UPDATE_NOTIFIER", "1")
    exec_env.setdefault("LARKSUITE_CLI_NO_SKILLS_NOTIFIER", "1")
    cmd = [lark_bin, *args]
    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=timeout,
            env=exec_env,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        msg = str(exc)
        return {
            "ok": False,
            "data": {},
            "raw": {},
            "error_code": None,
            "error_message": msg,
            "is_quota_exceeded": str(LARK_QUOTA_ERROR_CODE) in msg,
            "is_invalid_page_token": False,
        }

    stdout = proc.stdout or ""
    stderr = proc.stderr or ""
    payload = parse_first_json_object(stdout) or parse_first_json_object(stderr)
    combined_text = f"{stderr}\n{stdout}"

    # raw `lark-cli api ...` 返回 {"code": 0, "data": ...}；快捷命令返回 {"ok": true, "data": ...}
    # 必须先判断结构化成功信封，避免聊天正文里提到 "99991403" 触发误熔断
    api_ok = False
    if proc.returncode == 0 and isinstance(payload, dict):
        if "ok" in payload:
            api_ok = bool(payload.get("ok"))
        elif "code" in payload:
            api_ok = int(payload.get("code") or 0) == 0
        else:
            api_ok = True

    if api_ok:
        data = payload.get("data") if isinstance(payload, dict) else {}
        if data is None:
            data = {}
        return {
            "ok": True,
            "data": data,
            "raw": payload or {},
            "error_code": None,
            "error_message": "",
            "is_quota_exceeded": False,
            "is_invalid_page_token": False,
        }

    err_code = _extract_error_code(payload, combined_text)
    is_quota = (err_code == LARK_QUOTA_ERROR_CODE) or (str(LARK_QUOTA_ERROR_CODE) in combined_text)
    err_msg = _extract_error_message(payload, stderr, stdout, proc.returncode)
    low = f"{err_msg} {combined_text}".lower()
    is_invalid_pt = ("page_token" in low) and any(k in low for k in ("invalid", "expired", "illegal", "not found", "无效", "过期"))
    return {
        "ok": False,
        "data": (payload.get("data") if isinstance(payload, dict) else {}) or {},
        "raw": payload or {},
        "error_code": err_code,
        "error_message": err_msg,
        "is_quota_exceeded": is_quota,
        "is_invalid_page_token": is_invalid_pt,
    }


def _is_quota_blocked(state: dict[str, Any], now_ts: float | None = None) -> tuple[bool, dict[str, Any]]:
    q = state.get("lark_quota")
    if not isinstance(q, dict) or not q.get("blocked"):
        return False, {}
    ts = now_ts if now_ts is not None else time.time()
    retry_after = float(q.get("retry_after_ts") or 0)
    if retry_after > 0 and ts >= retry_after:
        return False, q
    return True, q


def mark_lark_quota_blocked(detail: str = "", now_ts: float | None = None) -> dict[str, Any]:
    ts = now_ts if now_ts is not None else time.time()
    retry_after = _next_month_reset_ts(ts)
    reset_str = datetime.fromtimestamp(retry_after, tz=TIMEZONE).strftime("%Y-%m-%d %H:%M")
    msg = (
        f"飞书月度 API 额度已耗尽({LARK_QUOTA_ERROR_CODE})，已停止自动空重试，待 {reset_str} 刷新或手动同步后再探测"
        + (f"：{detail[:120]}" if detail else "")
    )
    quota_obj = {
        "blocked": True,
        "code": LARK_QUOTA_ERROR_CODE,
        "blocked_at": now_str(),
        "blocked_ts": int(ts),
        "retry_after_ts": retry_after,
        "detail": detail[:240],
    }
    with inbox_lock():
        state = _load_state_unlocked()
        state["lark_quota"] = quota_obj
        health = state.setdefault("health", {})
        health["lark"] = {
            "ok": False,
            "updated_at": now_str(),
            "updated_ts": int(ts),
            "detail": msg[:240],
            "quota_blocked": True,
            "error_code": LARK_QUOTA_ERROR_CODE,
        }
        health["daemon_pid"] = os.getpid()
        _save_state_unlocked(state)
    return quota_obj


def clear_lark_quota_blocked() -> None:
    with inbox_lock():
        state = _load_state_unlocked()
        if state.get("lark_quota"):
            state["lark_quota"] = {}
            _save_state_unlocked(state)


def _load_contacts_user_names() -> dict[str, str]:
    cpath = inbox_profile.CONTACTS_PATH
    if not cpath.is_file():
        return {}
    try:
        data = json.loads(cpath.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}
    out: dict[str, str] = {}
    users = data.get("users") if isinstance(data, dict) else None
    if isinstance(users, dict):
        for name, info in users.items():
            if isinstance(info, dict) and info.get("id"):
                out[str(info["id"]).strip()] = str(name).strip()
    return out


def _is_placeholder_sender_name(name: str, sender_id: str) -> bool:
    s = name.strip()
    if not s or s == sender_id or s.startswith("ou_"):
        return True
    if re.fullmatch(r"用户\d{4,}", s):
        return True
    return False


def _resolve_local_sender_name(
    sender_id: str,
    raw_name: str,
    user_map: dict[str, str],
    contacts_map: dict[str, str],
    db_name_map: dict[str, str],
    dm_label_name: str = "",
) -> str:
    # 若是与白名单联系人的私聊且发件人正是对方，优先用白名单名字（避免出现「用户898770」占位名）
    if dm_label_name and sender_id in user_map:
        return user_map[sender_id]
    cleaned = str(raw_name or "").strip()
    if not _is_placeholder_sender_name(cleaned, sender_id):
        return cleaned
    if sender_id in user_map and user_map[sender_id]:
        return user_map[sender_id]
    if sender_id in contacts_map and contacts_map[sender_id]:
        return contacts_map[sender_id]
    if sender_id in db_name_map and db_name_map[sender_id]:
        return db_name_map[sender_id]
    return cleaned or sender_id or "未知发件人"


def _parse_p2p_batch_response(data: Any) -> dict[str, str]:
    """兼容解析 POST /open-apis/im/v1/chat_p2p/batch_query 的返回结构。"""
    out: dict[str, str] = {}
    if not isinstance(data, dict):
        return out
    items = data.get("p2p_chats") or data.get("items") or data.get("chats") or []
    if isinstance(items, dict):
        for k, v in items.items():
            if isinstance(v, str) and v.startswith("oc_"):
                out[str(k)] = v
            elif isinstance(v, dict):
                cid = str(v.get("chat_id") or v.get("p2p_chat_id") or "").strip()
                if cid.startswith("oc_"):
                    out[str(k)] = cid
        return out
    if isinstance(items, list):
        for it in items:
            if not isinstance(it, dict):
                continue
            oid = str(
                it.get("chatter_id")
                or it.get("p2p_target_id")
                or it.get("open_id")
                or it.get("user_id")
                or ""
            ).strip()
            cid = str(it.get("chat_id") or it.get("p2p_chat_id") or "").strip()
            if oid and cid.startswith("oc_"):
                out[oid] = cid
    return out


def ensure_p2p_chat_ids(
    cfg: dict[str, Any],
    now_ts: float | None = None,
    force_refresh_missing: bool = False,
) -> tuple[dict[str, str], list[str], bool]:
    """批量解析白名单私聊用户的 p2p chat_id 并持久化缓存。返回 (open_id->chat_id, errors, quota_exceeded)。"""
    lark_cfg = normalize_lark_config(cfg)
    users = lark_cfg["users"]
    if not users:
        return {}, [], False

    ts = int(now_ts if now_ts is not None else time.time())
    self_open_id = lark_cfg["self_open_id"]
    lark_bin = lark_cfg["bin"]

    # 1. 先从本地 SQLite 零成本预热老用户已知私聊 chat_id
    db_seed = inbox_store.seed_lark_metadata_from_db(self_open_id=self_open_id)
    db_p2p = db_seed.get("p2p_by_open_id") or {}

    resolved: dict[str, str] = {}
    missing_oids: list[str] = []
    cache_dirty = False

    with inbox_lock():
        state = _load_state_unlocked()
        cache: dict[str, Any] = state.setdefault("lark_p2p_cache", {})
        for oid, cid in db_p2p.items():
            ent = cache.get(oid)
            if not (isinstance(ent, dict) and str(ent.get("chat_id") or "").startswith("oc_")):
                cache[oid] = {"chat_id": cid, "updated_ts": ts, "source": "db_seed"}
                cache_dirty = True

        for u in users:
            oid = str(u.get("open_id") or "").strip()
            if not oid:
                continue
            explicit_cid = str(u.get("chat_id") or "").strip()
            if explicit_cid.startswith("oc_"):
                resolved[oid] = explicit_cid
                if not isinstance(cache.get(oid), dict) or cache[oid].get("chat_id") != explicit_cid:
                    cache[oid] = {"chat_id": explicit_cid, "updated_ts": ts, "source": "config"}
                    cache_dirty = True
                continue
            ent = cache.get(oid)
            if isinstance(ent, dict) and str(ent.get("chat_id") or "").startswith("oc_"):
                resolved[oid] = str(ent["chat_id"])
                continue
            miss_ts = int(ent.get("miss_ts") or 0) if isinstance(ent, dict) else 0
            if not force_refresh_missing and miss_ts > 0 and (ts - miss_ts) < P2P_MISS_COOLDOWN_SEC:
                continue
            if oid not in missing_oids:
                missing_oids.append(oid)

        if cache_dirty:
            _save_state_unlocked(state)

    if not missing_oids:
        return resolved, [], False

    errors: list[str] = []
    newly_found: dict[str, str] = {}
    confirmed_miss: set[str] = set()
    batch_api_failed = False

    # 2. 按批次调用 POST /open-apis/im/v1/chat_p2p/batch_query
    for i in range(0, len(missing_oids), P2P_BATCH_SIZE):
        chunk = missing_oids[i : i + P2P_BATCH_SIZE]
        res = _run_lark_cli(
            lark_bin,
            [
                "api",
                "POST",
                "/open-apis/im/v1/chat_p2p/batch_query",
                "--as",
                "user",
                "--data",
                json.dumps({"chatter_ids": chunk}, ensure_ascii=False),
            ],
            timeout=20,
        )
        if res["is_quota_exceeded"]:
            mark_lark_quota_blocked(res["error_message"], now_ts=ts)
            errors.append(f"p2p 批查触发月额度限制({LARK_QUOTA_ERROR_CODE})")
            return resolved, errors, True
        if not res["ok"]:
            batch_api_failed = True
            errors.append(f"p2p 批查失败: {res['error_message']}")
            break
        parsed = _parse_p2p_batch_response(res["data"])
        for oid in chunk:
            cid = parsed.get(oid, "")
            if cid.startswith("oc_"):
                newly_found[oid] = cid
            else:
                confirmed_miss.add(oid)

    # 3. 若 batch_query 因非额度原因不可用，做一次低成本 +chat-list --types p2p 批量兜底
    if batch_api_failed:
        fb = _run_lark_cli(
            lark_bin,
            ["im", "+chat-list", "--as", "user", "--types", "p2p", "--page-size", "100", "--format", "json"],
            timeout=20,
        )
        if fb["is_quota_exceeded"]:
            mark_lark_quota_blocked(fb["error_message"], now_ts=ts)
            errors.append(f"p2p 列表兜底触发月额度限制({LARK_QUOTA_ERROR_CODE})")
            return resolved, errors, True
        if fb["ok"]:
            chats = (fb["data"].get("chats") or fb["data"].get("items") or []) if isinstance(fb["data"], dict) else []
            by_target: dict[str, str] = {}
            for ch in chats:
                if not isinstance(ch, dict):
                    continue
                tid = str(ch.get("p2p_target_id") or "").strip()
                cid = str(ch.get("chat_id") or "").strip()
                if tid and cid.startswith("oc_"):
                    by_target[tid] = cid
            for oid in missing_oids:
                if oid in by_target:
                    newly_found[oid] = by_target[oid]
                else:
                    confirmed_miss.add(oid)
            # 兜底成功则清掉前面 batch_query 的报错
            errors = []

    if newly_found or confirmed_miss:
        with inbox_lock():
            state = _load_state_unlocked()
            cache = state.setdefault("lark_p2p_cache", {})
            for oid, cid in newly_found.items():
                cache[oid] = {"chat_id": cid, "updated_ts": ts, "source": "batch_query"}
                resolved[oid] = cid
            for oid in confirmed_miss:
                if oid not in newly_found:
                    cache[oid] = {"chat_id": "", "miss_ts": ts, "source": "batch_query_miss"}
            _save_state_unlocked(state)

    return resolved, errors, False


def _build_lark_targets(cfg: dict[str, Any], p2p_map: dict[str, str]) -> list[dict[str, Any]]:
    lark_cfg = normalize_lark_config(cfg)
    targets: list[dict[str, Any]] = []
    seen_cids: set[str] = set()

    for u in lark_cfg["users"]:
        oid = str(u.get("open_id") or "").strip()
        if not oid:
            continue
        cid = p2p_map.get(oid) or str(u.get("chat_id") or "").strip()
        if not cid.startswith("oc_") or cid in seen_cids:
            continue
        seen_cids.add(cid)
        name = str(u.get("name") or oid).strip()
        targets.append(
            {
                "bucket": f"user:{oid}",
                "chat_id": cid,
                "channel": f"私聊:{name}",
                "is_dm": True,
                "dm_open_id": oid,
                "dm_name": name,
            }
        )

    for c in lark_cfg["chats"]:
        cid = str(c.get("chat_id") or "").strip()
        if not cid.startswith("oc_") or cid in seen_cids:
            continue
        seen_cids.add(cid)
        name = str(c.get("name") or cid).strip()
        targets.append(
            {
                "bucket": f"chat:{cid}",
                "chat_id": cid,
                "channel": f"群聊:{name}",
                "is_dm": False,
                "dm_open_id": "",
                "dm_name": "",
            }
        )

    return targets


def _normalize_history_messages(
    messages: list[dict[str, Any]],
    target: dict[str, Any],
    lark_cfg: dict[str, Any],
    user_map: dict[str, str],
    contacts_map: dict[str, str],
    prev_sender_id: str,
    fallback_ts: int,
) -> tuple[list[dict[str, Any]], list[str], int, str]:
    """将按时间升序返回的飞书历史消息页转为待入库记录，同时返回 (records, all_mids, page_max_ts, last_sender_id)。"""
    self_open_id = lark_cfg["self_open_id"]
    self_bot_ids = set(lark_cfg["self_bot_ids"])
    prof = inbox_profile.profile()
    owner_name = prof["owner_name"]
    assistant_name = prof["assistant_name"]

    channel_label = target["channel"]
    chat_id = target["chat_id"]
    dm_name = target.get("dm_name") or ""

    # 一次性查出本页需要补全名字的发件人
    unknown_sids: list[str] = []
    for m in messages:
        if not isinstance(m, dict):
            continue
        snd = m.get("sender") if isinstance(m.get("sender"), dict) else {}
        sid = str(snd.get("id") or "").strip()
        sname = str(snd.get("name") or "").strip()
        if sid and _is_placeholder_sender_name(sname, sid) and sid not in user_map and sid not in contacts_map:
            unknown_sids.append(sid)
    db_name_map = inbox_store.get_known_sender_names(list(dict.fromkeys(unknown_sids))) if unknown_sids else {}

    records: list[dict[str, Any]] = []
    all_mids: list[str] = []
    page_max_ts = 0
    cur_prev_sender = prev_sender_id

    for msg in messages:
        if not isinstance(msg, dict):
            continue
        mid = str(msg.get("message_id") or "").strip()
        msg_ts = _parse_lark_timestamp_sec(msg.get("create_time"))
        if msg_ts > page_max_ts:
            page_max_ts = msg_ts

        sender = msg.get("sender") if isinstance(msg.get("sender"), dict) else {}
        sender_id = str(sender.get("id") or "").strip()
        follows_assistant = bool(cur_prev_sender and cur_prev_sender in self_bot_ids)
        if sender_id:
            cur_prev_sender = sender_id

        if not mid:
            continue
        all_mids.append(mid)

        if msg.get("deleted"):
            continue
        msg_type = str(msg.get("msg_type") or "text")
        if msg_type == "system":
            continue

        sender_type = str(sender.get("sender_type") or "")
        is_owner_msg = bool(self_open_id and sender_id == self_open_id)
        if is_owner_msg:
            owner_followup = channel_label.startswith("群聊:") and follows_assistant
            if not (owner_followup or owner_calls_assistant(channel_label, str(msg.get("content") or ""))):
                continue
            sender_name = owner_name
        else:
            owner_followup = False
            sender_name = _resolve_local_sender_name(
                sender_id=sender_id,
                raw_name=str(sender.get("name") or ""),
                user_map=user_map,
                contacts_map=contacts_map,
                db_name_map=db_name_map,
                dm_label_name=dm_name if target.get("is_dm") else "",
            )

        if sender_id in self_bot_ids or sender_name == assistant_name:
            continue

        content = str(msg.get("content") or "").strip() or f"[{msg_type} 消息]"
        effective_ts = msg_ts if msg_ts > 0 else fallback_ts
        records.append(
            {
                "uid": f"lark:{mid}",
                "source": "lark",
                "channel": channel_label,
                "chat_id": str(msg.get("chat_id") or chat_id),
                "message_id": mid,
                "sender_name": sender_name,
                "sender_id": sender_id,
                "sender_type": sender_type,
                "subject": "",
                "content": content,
                "msg_type": msg_type,
                "attachments": [],
                "link": str(msg.get("message_app_link") or ""),
                "sent_at": _format_sent_at(msg.get("create_time"), effective_ts),
                "received_ts": effective_ts,
                "acked": is_owner_msg,
                "owner_pending": is_owner_msg,
                "delivered_sessions": [],
                "owner_followup": owner_followup,
                "via": "history_sync",
            }
        )

    return records, all_mids, page_max_ts, cur_prev_sender


def sync_single_lark_chat(
    target: dict[str, Any],
    cfg: dict[str, Any],
    fixed_end_ts: int,
    seed_only: bool = False,
    db_latest_ts: dict[str, int] | None = None,
) -> dict[str, Any]:
    """对单个飞书会话执行固定结束时间、重叠回读、按时间升序逐页翻页同步。

    强约束：
    - 每页先写 SQLite 成功，再持久化断点/游标；
    - 仅在翻到最后一页（has_more=False，含空群）且写库成功后，才将 cursor_ts 推进至固定结束时间；
    - 遇到断网、翻页失败、休眠、写库失败或月额度错误 99991403 时，保留已完成页与断点进度。
    """
    lark_cfg = normalize_lark_config(cfg)
    lark_bin = lark_cfg["bin"]
    overlap_sec = lark_cfg["overlap_sec"]
    lookback_sec = lark_cfg["initial_lookback_sec"]
    page_size = lark_cfg["page_size"]

    chat_id = target["chat_id"]
    bucket = target["bucket"]
    channel_label = target["channel"]

    user_map = {str(u["open_id"]): str(u.get("name") or u["open_id"]) for u in lark_cfg["users"]}
    contacts_map = _load_contacts_user_names()

    with inbox_lock():
        state = _load_state_unlocked()
        cursors: dict[str, Any] = state.setdefault("lark_cursors", {})
        cur = dict(cursors.get(chat_id) or {})

    cursor_ts = int(cur.get("cursor_ts") or 0)
    in_progress = cur.get("in_progress") if isinstance(cur.get("in_progress"), dict) else None

    if seed_only:
        with inbox_lock():
            state = _load_state_unlocked()
            cursors = state.setdefault("lark_cursors", {})
            c = dict(cursors.get(chat_id) or {})
            c["cursor_ts"] = max(int(c.get("cursor_ts") or 0), int(fixed_end_ts))
            c.pop("in_progress", None)
            c["last_ok_at"] = now_str()
            c["last_error"] = ""
            cursors[chat_id] = c
            _save_state_unlocked(state)
        return {"ok": True, "added": 0, "pages": 0, "error": "", "quota_exceeded": False}

    # 老用户升级或全新会话冷启动：无 cursor_ts 时从数据库历史时间或 initial_lookback_sec 初始化
    if cursor_ts <= 0 and not in_progress:
        hist_ts = int((db_latest_ts or {}).get(chat_id) or 0)
        if hist_ts > 0:
            cursor_ts = min(fixed_end_ts, max(hist_ts, fixed_end_ts - 7 * 86400))
        else:
            cursor_ts = max(0, fixed_end_ts - lookback_sec)

    # 构造拉取阶段：若存在未完断点，先续翻原固定窗口，再补拉 [old_end - overlap, fixed_end_ts]
    phases: list[dict[str, Any]] = []
    if in_progress and int(in_progress.get("end_ts") or 0) > 0:
        ip_end = int(in_progress["end_ts"])
        ip_start = int(in_progress.get("start_ts") or max(0, cursor_ts - overlap_sec))
        phases.append(
            {
                "start_ts": ip_start,
                "end_ts": ip_end,
                "page_token": str(in_progress.get("page_token") or ""),
                "last_page_msg_ts": int(in_progress.get("last_page_msg_ts") or 0),
                "prev_sender_id": str(in_progress.get("prev_sender_id") or ""),
                "resumed": True,
            }
        )
        if fixed_end_ts > ip_end:
            phases.append(
                {
                    "start_ts": max(0, ip_end - overlap_sec),
                    "end_ts": fixed_end_ts,
                    "page_token": "",
                    "last_page_msg_ts": 0,
                    "prev_sender_id": "",
                    "resumed": False,
                }
            )
    else:
        win_start = max(0, cursor_ts - overlap_sec)
        if win_start >= fixed_end_ts:
            win_start = max(0, fixed_end_ts - overlap_sec)
        phases.append(
            {
                "start_ts": win_start,
                "end_ts": fixed_end_ts,
                "page_token": "",
                "last_page_msg_ts": 0,
                "prev_sender_id": "",
                "resumed": False,
            }
        )

    total_added = 0
    total_pages = 0

    idx = 0
    while idx < len(phases):
        ph = phases[idx]
        win_start = int(ph["start_ts"])
        win_end = int(ph["end_ts"])
        if win_start >= win_end:
            win_start = max(0, win_end - max(10, overlap_sec))
        page_token = str(ph["page_token"] or "")
        last_page_msg_ts = int(ph["last_page_msg_ts"] or 0)
        prev_sender_id = str(ph["prev_sender_id"] or "")
        resumed = bool(ph["resumed"])
        fallback_retried = False
        seen_tokens: set[str] = set()
        pages_in_phase = 0

        while pages_in_phase < MAX_PAGES_PER_CHAT:
            args = [
                "im",
                "+chat-messages-list",
                "--as",
                "user",
                "--chat-id",
                chat_id,
                "--start",
                _fmt_iso_ts(win_start),
                "--end",
                _fmt_iso_ts(win_end),
                "--order",
                "asc",
                "--page-size",
                str(page_size),
                "--no-reactions",
                "--format",
                "json",
            ]
            if page_token:
                args.extend(["--page-token", page_token])

            res = _run_lark_cli(lark_bin, args, timeout=25)
            if res["is_quota_exceeded"]:
                mark_lark_quota_blocked(res["error_message"], now_ts=fixed_end_ts)
                with inbox_lock():
                    state = _load_state_unlocked()
                    c = dict(state.setdefault("lark_cursors", {}).get(chat_id) or {})
                    c["last_error"] = f"月额度耗尽({LARK_QUOTA_ERROR_CODE}): {res['error_message'][:120]}"
                    state["lark_cursors"][chat_id] = c
                    _save_state_unlocked(state)
                return {
                    "ok": False,
                    "added": total_added,
                    "pages": total_pages,
                    "error": f"{channel_label}: 月额度耗尽({LARK_QUOTA_ERROR_CODE})",
                    "quota_exceeded": True,
                }

            if not res["ok"]:
                # 续翻旧断点若遇到 page_token 过期，按已写入进度重开新窗口回退重试一次
                if resumed and page_token and res["is_invalid_page_token"] and not fallback_retried:
                    fallback_retried = True
                    base_ts = max(cursor_ts, last_page_msg_ts)
                    win_start = max(0, base_ts - overlap_sec) if base_ts > 0 else max(0, fixed_end_ts - lookback_sec)
                    win_end = fixed_end_ts
                    page_token = ""
                    seen_tokens.clear()
                    # 若已直接重开到 fixed_end_ts，去掉后续冗余阶段
                    phases = phases[: idx + 1]
                    continue

                with inbox_lock():
                    state = _load_state_unlocked()
                    c = dict(state.setdefault("lark_cursors", {}).get(chat_id) or {})
                    c["last_error"] = res["error_message"][:200]
                    state["lark_cursors"][chat_id] = c
                    _save_state_unlocked(state)
                return {
                    "ok": False,
                    "added": total_added,
                    "pages": total_pages,
                    "error": f"{channel_label}: {res['error_message']}",
                    "quota_exceeded": False,
                }

            pages_in_phase += 1
            total_pages += 1
            data = res["data"] if isinstance(res["data"], dict) else {}
            messages = data.get("messages") or data.get("items") or []
            if not isinstance(messages, list):
                messages = []
            has_more = bool(data.get("has_more"))
            next_token = str(data.get("page_token") or "").strip()

            page_records, all_mids, page_max_ts, prev_sender_id = _normalize_history_messages(
                messages=messages,
                target=target,
                lark_cfg=lark_cfg,
                user_map=user_map,
                contacts_map=contacts_map,
                prev_sender_id=prev_sender_id,
                fallback_ts=win_end,
            )

            # 必须先写库成功，才允许推进断点或游标
            try:
                page_added = append_messages(page_records, strict_db=True) if page_records else 0
            except Exception as exc:
                err_txt = f"数据库写入失败，进度已保留: {exc}"
                log(f"[lark] {channel_label}: {err_txt}")
                with inbox_lock():
                    state = _load_state_unlocked()
                    c = dict(state.setdefault("lark_cursors", {}).get(chat_id) or {})
                    c["last_error"] = err_txt[:200]
                    state["lark_cursors"][chat_id] = c
                    _save_state_unlocked(state)
                return {
                    "ok": False,
                    "added": total_added,
                    "pages": total_pages,
                    "error": f"{channel_label}: {err_txt}",
                    "quota_exceeded": False,
                }

            total_added += page_added
            if page_max_ts > last_page_msg_ts:
                last_page_msg_ts = page_max_ts

            should_continue = has_more and bool(next_token) and next_token != page_token and next_token not in seen_tokens
            with inbox_lock():
                state = _load_state_unlocked()
                if all_mids:
                    lark_seen = state.setdefault("lark_seen", {})
                    seen_list = list(lark_seen.get(bucket) or [])
                    seen_set = set(seen_list)
                    for m in all_mids:
                        if m not in seen_set:
                            seen_set.add(m)
                            seen_list.append(m)
                    lark_seen[bucket] = _trim_seen(seen_list)

                c = dict(state.setdefault("lark_cursors", {}).get(chat_id) or {})
                if last_page_msg_ts > int(c.get("last_msg_ts") or 0):
                    c["last_msg_ts"] = last_page_msg_ts
                if all_mids:
                    c["last_msg_id"] = all_mids[-1]

                if should_continue:
                    c["in_progress"] = {
                        "start_ts": win_start,
                        "end_ts": win_end,
                        "page_token": next_token,
                        "last_page_msg_ts": last_page_msg_ts,
                        "prev_sender_id": prev_sender_id,
                    }
                    c["last_error"] = ""
                    state["lark_cursors"][chat_id] = c
                    _save_state_unlocked(state)
                else:
                    # 翻到最后一页（含空群）且写库成功，才将游标推进到固定结束时间
                    c.pop("in_progress", None)
                    c["cursor_ts"] = max(int(c.get("cursor_ts") or 0), win_end)
                    cursor_ts = c["cursor_ts"]
                    c["last_ok_at"] = now_str()
                    c["last_error"] = ""
                    state["lark_cursors"][chat_id] = c
                    _save_state_unlocked(state)

            if not should_continue:
                break
            seen_tokens.add(next_token)
            page_token = next_token

        idx += 1

    return {
        "ok": True,
        "added": total_added,
        "pages": total_pages,
        "error": "",
        "quota_exceeded": False,
    }


def _search_changed_chat_ids(
    chat_ids: list[str],
    lark_bin: str,
    start_ts: int,
    end_ts: int,
) -> tuple[set[str], list[str], bool]:
    """按白名单批量搜索近期变化，仅返回存在未入库新消息的 chat_id 集合（不作为已同步依据）。"""
    if not chat_ids:
        return set(), [], False

    valid_chat_set = set(chat_ids)
    found_mids: list[str] = []
    direct_chat_by_mid: dict[str, str] = {}
    errors: list[str] = []

    for i in range(0, len(chat_ids), SEARCH_CHAT_BATCH_SIZE):
        batch = chat_ids[i : i + SEARCH_CHAT_BATCH_SIZE]
        page_token = ""
        seen_tokens: set[str] = set()
        for _ in range(MAX_SEARCH_PAGES):
            params: dict[str, Any] = {"page_size": 50}
            if page_token:
                params["page_token"] = page_token
            body = {
                "filter": {
                    "chat_ids": batch,
                    "time_range": {
                        "start_time": _fmt_iso_ts(start_ts),
                        "end_time": _fmt_iso_ts(end_ts),
                    },
                },
                "query": "",
            }
            res = _run_lark_cli(
                lark_bin,
                [
                    "api",
                    "POST",
                    "/open-apis/im/v1/messages/search",
                    "--as",
                    "user",
                    "--params",
                    json.dumps(params, ensure_ascii=False),
                    "--data",
                    json.dumps(body, ensure_ascii=False),
                ],
                timeout=20,
            )
            if res["is_quota_exceeded"]:
                mark_lark_quota_blocked(res["error_message"], now_ts=end_ts)
                errors.append(f"批量变化搜索触发月额度限制({LARK_QUOTA_ERROR_CODE})")
                return set(), errors, True
            if not res["ok"]:
                errors.append(f"批量变化搜索失败: {res['error_message']}")
                break

            data = res["data"] if isinstance(res["data"], dict) else {}
            items = data.get("items") or data.get("messages") or []
            if isinstance(items, list):
                for it in items:
                    if isinstance(it, str) and it.strip():
                        found_mids.append(it.strip())
                    elif isinstance(it, dict):
                        mid = str(it.get("message_id") or it.get("id") or "").strip()
                        if mid:
                            found_mids.append(mid)
                            cid = str(it.get("chat_id") or "").strip()
                            if cid in valid_chat_set:
                                direct_chat_by_mid[mid] = cid

            has_more = bool(data.get("has_more"))
            next_tok = str(data.get("page_token") or "").strip()
            if not (has_more and next_tok and next_tok != page_token and next_tok not in seen_tokens):
                break
            seen_tokens.add(next_tok)
            page_token = next_tok

    if not found_mids:
        return set(), errors, False

    unique_mids = list(dict.fromkeys(found_mids))
    existing = inbox_store.existing_uids([f"lark:{m}" for m in unique_mids])
    unseen_mids = [m for m in unique_mids if f"lark:{m}" not in existing]
    if not unseen_mids:
        return set(), errors, False

    changed_cids: set[str] = set()
    need_mget: list[str] = []
    for m in unseen_mids:
        if m in direct_chat_by_mid:
            changed_cids.add(direct_chat_by_mid[m])
        else:
            need_mget.append(m)

    for i in range(0, len(need_mget), 50):
        chunk = need_mget[i : i + 50]
        mres = _run_lark_cli(
            lark_bin,
            [
                "im",
                "+messages-mget",
                "--as",
                "user",
                "--message-ids",
                ",".join(chunk),
                "--no-reactions",
                "--format",
                "json",
            ],
            timeout=20,
        )
        if mres["is_quota_exceeded"]:
            mark_lark_quota_blocked(mres["error_message"], now_ts=end_ts)
            errors.append(f"mget 定位会话触发月额度限制({LARK_QUOTA_ERROR_CODE})")
            return changed_cids, errors, True
        if not mres["ok"]:
            errors.append(f"mget 定位会话失败: {mres['error_message']}")
            break
        mdata = mres["data"] if isinstance(mres["data"], dict) else {}
        msgs = mdata.get("messages") or mdata.get("items") or []
        if isinstance(msgs, list):
            for msg in msgs:
                if isinstance(msg, dict):
                    cid = str(msg.get("chat_id") or "").strip()
                    if cid in valid_chat_set:
                        changed_cids.add(cid)

    return changed_cids, errors, False


def _sync_lark_changes_unlocked(
    cfg: dict[str, Any],
    now_ts: float | None = None,
    ignore_quota_block: bool = False,
) -> dict[str, Any]:
    lark_cfg = normalize_lark_config(cfg)
    if not lark_cfg["enabled"]:
        return {"ok": True, "added": 0, "errors": [], "changed_chats": 0, "quota_blocked": False}

    ts = int(now_ts if now_ts is not None else time.time())
    with inbox_lock():
        state = _load_state_unlocked()
    blocked, qinfo = _is_quota_blocked(state, now_ts=ts)
    if blocked and not ignore_quota_block:
        return {"ok": False, "added": 0, "errors": [], "changed_chats": 0, "quota_blocked": True, "detail": qinfo.get("detail", "")}

    p2p_map, p2p_errs, quota_hit = ensure_p2p_chat_ids(cfg, now_ts=ts, force_refresh_missing=ignore_quota_block)
    if quota_hit:
        return {"ok": False, "added": 0, "errors": p2p_errs, "changed_chats": 0, "quota_blocked": True}

    targets = _build_lark_targets(cfg, p2p_map)
    if not targets:
        return {"ok": True, "added": 0, "errors": p2p_errs, "changed_chats": 0, "quota_blocked": False}

    target_by_cid = {t["chat_id"]: t for t in targets}
    last_search_ts = int(state.get("lark_last_search_ts") or 0)
    search_overlap = min(lark_cfg["overlap_sec"], 120)
    if last_search_ts > 0:
        search_start = max(0, last_search_ts - search_overlap)
    else:
        search_start = max(0, ts - max(lark_cfg["change_poll_interval_sec"] * 2, 600))
    if search_start >= ts:
        search_start = max(0, ts - search_overlap)

    changed_cids, search_errs, quota_hit = _search_changed_chat_ids(
        chat_ids=list(target_by_cid.keys()),
        lark_bin=lark_cfg["bin"],
        start_ts=search_start,
        end_ts=ts,
    )
    errors = [*p2p_errs, *search_errs]
    if quota_hit:
        return {"ok": False, "added": 0, "errors": errors, "changed_chats": 0, "quota_blocked": True}

    # 若有上次中断遗留的断点会话，优先纳入本轮恢复，无需苦等整小时
    cursors = state.get("lark_cursors") or {}
    for cid in target_by_cid:
        c = cursors.get(cid)
        if isinstance(c, dict) and isinstance(c.get("in_progress"), dict):
            changed_cids.add(cid)

    db_seed = inbox_store.seed_lark_metadata_from_db(self_open_id=lark_cfg["self_open_id"]) if changed_cids else {}
    db_latest_ts = db_seed.get("latest_ts_by_chat") or {}

    total_added = 0
    synced_chats = 0
    for cid in sorted(changed_cids):
        res = sync_single_lark_chat(
            target=target_by_cid[cid],
            cfg=cfg,
            fixed_end_ts=ts,
            seed_only=False,
            db_latest_ts=db_latest_ts,
        )
        total_added += int(res.get("added") or 0)
        if res.get("quota_exceeded"):
            errors.append(str(res.get("error") or f"月额度耗尽({LARK_QUOTA_ERROR_CODE})"))
            return {"ok": False, "added": total_added, "errors": errors, "changed_chats": synced_chats, "quota_blocked": True}
        if res.get("ok"):
            synced_chats += 1
        elif res.get("error"):
            errors.append(str(res["error"]))

    if not errors:
        if blocked:
            clear_lark_quota_blocked()
        with inbox_lock():
            st2 = _load_state_unlocked()
            st2["lark_last_search_ts"] = ts
            _save_state_unlocked(st2)
        update_health("lark", True, f"变化检测 {len(targets)} 会话（命中 {len(changed_cids)}），+{total_added}")
    else:
        update_health("lark", False, "; ".join(errors[:2]))

    return {
        "ok": len(errors) == 0,
        "added": total_added,
        "errors": errors,
        "changed_chats": len(changed_cids),
        "quota_blocked": False,
    }


def _reconcile_lark_all_unlocked(
    cfg: dict[str, Any],
    now_ts: float | None = None,
    seed_only: bool = False,
    ignore_quota_block: bool = False,
) -> dict[str, Any]:
    lark_cfg = normalize_lark_config(cfg)
    if not lark_cfg["enabled"]:
        return {"ok": True, "added": 0, "errors": [], "targets": 0, "quota_blocked": False}

    ts = int(now_ts if now_ts is not None else time.time())
    with inbox_lock():
        state = _load_state_unlocked()
    blocked, qinfo = _is_quota_blocked(state, now_ts=ts)
    if blocked and not ignore_quota_block:
        return {"ok": False, "added": 0, "errors": [], "targets": 0, "quota_blocked": True, "detail": qinfo.get("detail", "")}

    p2p_map, p2p_errs, quota_hit = ensure_p2p_chat_ids(cfg, now_ts=ts, force_refresh_missing=True)
    if quota_hit:
        return {"ok": False, "added": 0, "errors": p2p_errs, "targets": 0, "quota_blocked": True}

    targets = _build_lark_targets(cfg, p2p_map)
    if not targets:
        return {"ok": True, "added": 0, "errors": p2p_errs, "targets": 0, "quota_blocked": False}

    db_seed = inbox_store.seed_lark_metadata_from_db(self_open_id=lark_cfg["self_open_id"])
    db_latest_ts = db_seed.get("latest_ts_by_chat") or {}

    total_added = 0
    errors = list(p2p_errs)
    succeeded = 0
    for target in targets:
        res = sync_single_lark_chat(
            target=target,
            cfg=cfg,
            fixed_end_ts=ts,
            seed_only=seed_only,
            db_latest_ts=db_latest_ts,
        )
        total_added += int(res.get("added") or 0)
        if res.get("quota_exceeded"):
            errors.append(str(res.get("error") or f"月额度耗尽({LARK_QUOTA_ERROR_CODE})"))
            return {
                "ok": False,
                "added": total_added,
                "errors": errors,
                "targets": len(targets),
                "succeeded": succeeded,
                "quota_blocked": True,
            }
        if res.get("ok"):
            succeeded += 1
        elif res.get("error"):
            errors.append(str(res["error"]))

    if succeeded > 0 and blocked:
        clear_lark_quota_blocked()

    if not errors:
        with inbox_lock():
            st2 = _load_state_unlocked()
            st2["lark_last_reconcile_ts"] = ts
            st2["lark_last_search_ts"] = max(int(st2.get("lark_last_search_ts") or 0), ts)
            _save_state_unlocked(st2)
        update_health("lark", True, f"逐会话核对 {len(targets)} 会话，+{total_added}")
    else:
        # 哪怕部分会话临时失败，也记录核对尝试时间但保留失败会话原游标待下次核对补齐
        if succeeded > 0:
            with inbox_lock():
                st2 = _load_state_unlocked()
                st2["lark_last_reconcile_ts"] = ts
                _save_state_unlocked(st2)
        update_health("lark", succeeded > 0, "; ".join(errors[:3]))

    return {
        "ok": len(errors) == 0,
        "added": total_added,
        "errors": errors,
        "targets": len(targets),
        "succeeded": succeeded,
        "quota_blocked": False,
    }


def poll_lark_changes(
    cfg: dict[str, Any],
    now_ts: float | None = None,
    blocking: bool = False,
    timeout: float = 0.0,
    ignore_quota_block: bool = False,
) -> dict[str, Any]:
    """带全局同步锁的轻量变化检测同步。"""
    try:
        with lark_sync_lock(blocking=blocking, timeout=timeout):
            return _sync_lark_changes_unlocked(cfg, now_ts=now_ts, ignore_quota_block=ignore_quota_block)
    except SyncLockBusy as exc:
        return {"ok": True, "added": 0, "errors": [], "skipped": "sync_busy", "detail": str(exc)}


def reconcile_lark_all(
    cfg: dict[str, Any],
    now_ts: float | None = None,
    seed_only: bool = False,
    blocking: bool = False,
    timeout: float = 0.0,
    ignore_quota_block: bool = False,
) -> dict[str, Any]:
    """带全局同步锁的逐会话全量核对同步。"""
    try:
        with lark_sync_lock(blocking=blocking, timeout=timeout):
            return _reconcile_lark_all_unlocked(
                cfg,
                now_ts=now_ts,
                seed_only=seed_only,
                ignore_quota_block=ignore_quota_block,
            )
    except SyncLockBusy as exc:
        return {"ok": True, "added": 0, "errors": [], "skipped": "sync_busy", "detail": str(exc)}


def poll_lark_once(
    cfg: dict[str, Any],
    seed_only: bool = False,
    manual: bool = True,
    now_ts: float | None = None,
) -> tuple[int, list[str]]:
    """兼容旧入口：加全局锁执行一次逐会话安全增量同步（使用 P2P 缓存与固定窗升序翻页）。"""
    res = reconcile_lark_all(
        cfg,
        now_ts=now_ts,
        seed_only=seed_only,
        blocking=True,
        timeout=30.0 if manual else 5.0,
        ignore_quota_block=manual,
    )
    if res.get("skipped") == "sync_busy":
        return 0, ["后台正在同步飞书消息，请稍候再试"]
    return int(res.get("added") or 0), list(res.get("errors") or [])


def _format_mail_record(msg: dict[str, Any]) -> dict[str, Any] | None:
    mid = str(msg.get("message_id") or "")
    if not mid:
        return None

    dir_field = msg.get("dir")
    dir_name = ""
    if isinstance(dir_field, dict):
        dir_name = str(dir_field.get("dir_name") or "").lower()
    elif isinstance(dir_field, str):
        dir_name = dir_field.lower()
    if dir_name in {"sent", "trash", "spam"}:
        return None

    sender_obj = msg.get("from") if isinstance(msg.get("from"), dict) else {}
    sender_name = str(sender_obj.get("name") or sender_obj.get("email") or "未知发件人")
    sender_email = str(sender_obj.get("email") or "")
    subject = str(msg.get("subject") or "(无主题)").strip()

    body = str(msg.get("body") or "").strip()
    body_fmt = str(msg.get("body_format") or "").upper()
    if body and body_fmt == "HTML":
        body = html_to_text(body)
    if not body:
        body = str(msg.get("snippet") or "").strip()
    if not body:
        body = "(无正文内容)"

    atts_raw = msg.get("attachments") if isinstance(msg.get("attachments"), list) else []
    attachments: list[str] = []
    for att in atts_raw:
        if isinstance(att, dict):
            fname = att.get("filename") or att.get("name") or att.get("attachment_id")
            if fname:
                attachments.append(str(fname))

    return {
        "uid": f"mail:{mid}",
        "source": "agently_mail",
        "channel": "agent.qq.com",
        "chat_id": "",
        "sender_name": sender_name if not sender_email or sender_name == sender_email else f"{sender_name} <{sender_email}>",
        "sender_id": sender_email or sender_name,
        "subject": subject,
        "content": body,
        "msg_type": "email",
        "attachments": attachments,
        "link": "",
        "sent_at": str(msg.get("created_at") or now_str()),
        "received_ts": int(time.time()),
        "acked": False,
        "delivered_sessions": [],
    }


def poll_mail_list_once(cfg: dict[str, Any], seed_only: bool = False) -> tuple[int, str]:
    mail_cfg = cfg.get("agently_mail") or {}
    if not mail_cfg.get("enabled", True):
        return 0, ""

    mail_bin = str(mail_cfg.get("bin") or "agently-cli")
    env = build_exec_env()
    cmd = [mail_bin, "message", "+list", "--dir", "inbox", "--limit", "10"]
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=20, env=env, check=False)
    except (OSError, subprocess.TimeoutExpired) as exc:
        update_health("agently_mail", False, str(exc))
        return 0, str(exc)

    if proc.returncode != 0:
        err = (proc.stderr or proc.stdout).strip()[:200]
        update_health("agently_mail", False, err)
        return 0, err

    payload = parse_first_json_object(proc.stdout)
    if not payload or not payload.get("ok"):
        err = "invalid response from agently-cli +list"
        update_health("agently_mail", False, err)
        return 0, err

    rows = ((payload.get("data") or {}).get("data")) or []
    if not isinstance(rows, list):
        return 0, ""

    to_fetch_ids: list[str] = []
    with inbox_lock():
        state = _load_state_unlocked()
        already_seeded = bool(state.get("mail_seeded"))
        seen_list: list[str] = list(state.get("mail_seen") or [])
        seen_set = set(seen_list)

        for row in reversed(rows):
            if not isinstance(row, dict):
                continue
            mid = str(row.get("message_id") or "")
            if not mid or mid in seen_set:
                continue
            seen_set.add(mid)
            seen_list.append(mid)
            if not seed_only and already_seeded:
                to_fetch_ids.append(mid)

        state["mail_seen"] = _trim_seen(seen_list)
        state["mail_seeded"] = True
        _save_state_unlocked(state)

    to_append: list[dict[str, Any]] = []
    for mid in to_fetch_ids:
        try:
            rproc = subprocess.run(
                [mail_bin, "message", "+read", "--id", mid],
                capture_output=True,
                text=True,
                timeout=20,
                env=env,
                check=False,
            )
            rpayload = parse_first_json_object(rproc.stdout) if rproc.returncode == 0 else None
            msg_obj = (rpayload or {}).get("data") if isinstance(rpayload, dict) else None
            if isinstance(msg_obj, dict):
                rec = _format_mail_record(msg_obj)
                if rec:
                    to_append.append(rec)
        except (OSError, subprocess.TimeoutExpired):
            continue

    added = append_messages(to_append)
    update_health("agently_mail", True, f"list sync ok, +{added}")
    return added, ""


def ingest_mail_watch_event(obj: dict[str, Any]) -> int:
    msg_obj = obj.get("message") if isinstance(obj.get("message"), dict) else None
    if not msg_obj:
        return 0
    mid = str(msg_obj.get("message_id") or "")
    if not mid:
        return 0

    with inbox_lock():
        state = _load_state_unlocked()
        seen_list: list[str] = list(state.get("mail_seen") or [])
        if mid in seen_list:
            return 0
        seen_list.append(mid)
        state["mail_seen"] = _trim_seen(seen_list)
        state["mail_seeded"] = True
        _save_state_unlocked(state)

    rec = _format_mail_record(msg_obj)
    if not rec:
        return 0
    added = append_messages([rec])
    update_health("agently_mail", True, f"watch received {mid}")
    return added


def mail_watch_loop(stop_event: threading.Event, cfg_loader) -> None:
    env = build_exec_env()
    while not stop_event.is_set():
        cfg = cfg_loader()
        mail_cfg = cfg.get("agently_mail") or {}
        if not mail_cfg.get("enabled", True):
            stop_event.wait(10)
            continue

        # Ensure baseline seeded or catch up emails missed during disconnect
        added, err = poll_mail_list_once(cfg, seed_only=False)
        if added:
            log(f"[mail] catch-up added {added} message(s)")
        if err:
            log(f"[mail] list sync warning: {err}")

        mail_bin = str(mail_cfg.get("bin") or "agently-cli")
        restart_sec = max(3, int(mail_cfg.get("watch_restart_sec") or 10))
        cmd = [mail_bin, "message", "+watch", "--msg-format", "full"]
        proc: subprocess.Popen[str] | None = None
        try:
            proc = subprocess.Popen(
                cmd,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                bufsize=1,
                env=env,
            )
            update_health("agently_mail", True, f"watch active (pid={proc.pid})")
            log(f"[mail] started agently-cli +watch (pid={proc.pid})")

            def _watch_killer() -> None:
                stop_event.wait()
                if proc and proc.poll() is None:
                    with contextlib.suppress(OSError):
                        proc.terminate()

            killer = threading.Thread(target=_watch_killer, daemon=True)
            killer.start()

            assert proc.stdout is not None
            for raw_line in proc.stdout:
                if stop_event.is_set():
                    break
                line = raw_line.strip()
                if not line:
                    continue
                obj = parse_first_json_object(line)
                if not obj:
                    continue
                if obj.get("fetch_error"):
                    log(f"[mail] watch fetch_error: {obj.get('fetch_error')}")
                    continue
                got = ingest_mail_watch_event(obj)
                if got:
                    log(f"[mail] new email ingested (+{got})")

            ret = proc.wait(timeout=5)
            stderr_tail = ""
            if proc.stderr:
                stderr_tail = proc.stderr.read().strip()[-200:]
            if not stop_event.is_set():
                detail = f"+watch exited code={ret}" + (f": {stderr_tail}" if stderr_tail else "")
                log(f"[mail] {detail}, retrying in {restart_sec}s")
                update_health("agently_mail", False, detail)
        except Exception as exc:
            log(f"[mail] watch error: {exc}, retrying in {restart_sec}s")
            update_health("agently_mail", False, str(exc))
        finally:
            if proc and proc.poll() is None:
                with contextlib.suppress(OSError):
                    proc.terminate()
                    proc.wait(timeout=3)

        if not stop_event.is_set():
            stop_event.wait(restart_sec)


def should_trigger_local_watcher(cfg: dict[str, Any], state: dict[str, Any] | None = None) -> bool:
    """判断本机 Tiny Inbox 是否应触发本地值守回复（兼容已有外部机器人进程，避免双回复）。"""
    lark_cfg = normalize_lark_config(cfg)
    if not lark_cfg["watcher_enabled"]:
        return False
    mode = lark_cfg["external_bot_mode"]
    if mode == "coexist":
        return False
    if mode == "auto":
        st = state
        if st is None:
            with inbox_lock():
                st = _load_state_unlocked()
        ws = (st.get("health") or {}).get("lark_ws")
        if isinstance(ws, dict) and ws.get("external_conflict"):
            return False
    return True


def trigger_watcher_async(cfg: dict[str, Any]) -> None:
    if not should_trigger_local_watcher(cfg):
        return
    watcher_script = Path(__file__).resolve().parent / "feishu_watcher.py"
    if not watcher_script.is_file():
        return
    env = build_exec_env()
    try:
        subprocess.Popen(
            [sys.executable, str(watcher_script), "run"],
            env=env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            start_new_session=True,
        )
    except OSError as exc:
        log(f"[watcher] spawn failed: {exc}")


def owner_calls_assistant(channel_label: str, content: str) -> bool:
    """主人在群里的这句话有没有点到助手的名字（@ 或直接叫名字都算）。"""
    name = inbox_profile.profile()["assistant_name"]
    return channel_label.startswith("群聊:") and bool(name) and name.lower() in content.lower()


def _ws_mid_seen_recently(mid: str) -> bool:
    with _WS_DEDUP_LOCK:
        return mid in _WS_RECENT_MIDS


def _ws_mark_mid_seen(mid: str) -> None:
    with _WS_DEDUP_LOCK:
        _WS_RECENT_MIDS[mid] = time.time()
        _WS_RECENT_MIDS.move_to_end(mid)
        while len(_WS_RECENT_MIDS) > _WS_RECENT_LIMIT:
            _WS_RECENT_MIDS.popitem(last=False)


def ingest_lark_ws_event(obj: dict[str, Any], cfg: dict[str, Any]) -> int:
    mid = str(obj.get("message_id") or obj.get("id") or "").strip()
    if not mid:
        return 0
    if _ws_mid_seen_recently(mid):
        return 0

    uid = f"lark:{mid}"
    if uid in inbox_store.existing_uids([uid]):
        _ws_mark_mid_seen(mid)
        return 0

    lark_cfg = normalize_lark_config(cfg)
    self_open_id = lark_cfg["self_open_id"]
    self_bot_ids = set(lark_cfg["self_bot_ids"])

    msg_type = str(obj.get("message_type") or "text")
    if msg_type == "system":
        return 0
    sender_id = str(obj.get("sender_id") or "").strip()
    sender_type = str(obj.get("sender_type") or "")
    if not sender_id or sender_id in self_bot_ids:
        return 0

    chat_type = str(obj.get("chat_type") or "")
    chat_id = str(obj.get("chat_id") or "").strip()

    # 仅接收私聊助手的消息，或白名单群里的消息（跳过未列入白名单的外部群）
    chat_map = {str(c.get("chat_id")): str(c.get("name") or c.get("chat_id")) for c in lark_cfg["chats"]}
    user_map = {str(u.get("open_id")): str(u.get("name") or u.get("open_id")) for u in lark_cfg["users"]}

    # 主人自己发给助手的私聊不触发自动回复循环；群里的发言只留点名叫助手的那几句
    is_owner = bool(self_open_id and sender_id == self_open_id)
    if is_owner and not (chat_type == "group" and owner_calls_assistant("群聊:", str(obj.get("content") or ""))):
        return 0

    if is_owner:
        sender_name = inbox_profile.profile()["owner_name"]
    else:
        contacts_map = _load_contacts_user_names()
        db_names = inbox_store.get_known_sender_names([sender_id]) if (sender_id not in user_map and sender_id not in contacts_map) else {}
        sender_name = _resolve_local_sender_name(
            sender_id=sender_id,
            raw_name=str(obj.get("sender_name") or ""),
            user_map=user_map,
            contacts_map=contacts_map,
            db_name_map=db_names,
        )

    if chat_type == "p2p":
        channel_label = f"私聊助手:{sender_name}"
        bucket = f"bot_p2p:{chat_id or sender_id}"
    elif chat_type == "group":
        if chat_id not in chat_map:
            return 0
        channel_label = f"群聊:{chat_map[chat_id]}"
        bucket = f"chat:{chat_id}"
    else:
        return 0

    content = str(obj.get("content") or "").strip() or f"[{msg_type} 消息]"
    now_sec = int(time.time())
    ts_raw = obj.get("create_time") or obj.get("timestamp")
    msg_ts = _parse_lark_timestamp_sec(ts_raw) or now_sec
    sent_at = _format_sent_at(ts_raw, msg_ts)

    rec = {
        "uid": uid,
        "source": "lark",
        "channel": channel_label,
        "chat_id": chat_id,
        "message_id": mid,
        "sender_name": sender_name,
        "sender_id": sender_id,
        "sender_type": sender_type,
        "subject": "",
        "content": content,
        "msg_type": msg_type,
        "attachments": [],
        "link": "",
        "sent_at": sent_at,
        "received_ts": msg_ts,
        "acked": is_owner,
        "owner_pending": is_owner,
        "delivered_sessions": [],
        "via": "ws_event",
    }
    added = append_messages([rec], strict_db=True)
    _ws_mark_mid_seen(mid)

    with inbox_lock():
        state = _load_state_unlocked()
        lark_seen: dict[str, list[str]] = state.setdefault("lark_seen", {})
        seen_list: list[str] = list(lark_seen.get(bucket) or [])
        if mid not in seen_list:
            seen_list.append(mid)
            lark_seen[bucket] = _trim_seen(seen_list)
        health = state.setdefault("health", {})
        health["lark_ws"] = {
            "ok": True,
            "updated_at": now_str(),
            "updated_ts": now_sec,
            "detail": f"event received {mid} ({channel_label})",
            "external_conflict": False,
        }
        health["daemon_pid"] = os.getpid()
        _save_state_unlocked(state)

    return added


def _is_valid_pid(pid: Any) -> bool:
    return isinstance(pid, int) and not isinstance(pid, bool) and pid > 0


def _pgid_alive(pgid: int | None) -> bool:
    if os.name != "posix" or not _is_valid_pid(pgid):
        return False
    try:
        os.killpg(pgid, 0)
        return True
    except OSError:
        # ProcessLookupError: group exited; PermissionError: foreign/reused group we cannot signal
        return False


def _signal_process_tree(
    proc: subprocess.Popen[Any],
    sig: int,
    fallback_method: str,
    pgid: int | None = None,
) -> None:
    if os.name == "posix" and _is_valid_pid(pgid):
        try:
            os.killpg(pgid, sig)
            return
        except OSError:
            pass
    with contextlib.suppress(OSError):
        getattr(proc, fallback_method)()


class _ManagedProcess:
    """Single-owner lifecycle wrapper for a spawned child process and its POSIX process group."""

    def __init__(self, proc: subprocess.Popen[Any], owned_pgid: int | None = None) -> None:
        self.proc = proc
        self.owned_pgid = owned_pgid if (os.name == "posix" and _is_valid_pid(owned_pgid)) else None
        self._lock = threading.Lock()
        self._cleaned = False

    def is_alive(self) -> bool:
        with self._lock:
            if self._cleaned:
                return False
            return self.proc.poll() is None or _pgid_alive(self.owned_pgid)

    def terminate(self, timeout: float = 3.0) -> None:
        """Idempotently terminate the child and its owned POSIX process group at most once."""
        with self._lock:
            if self._cleaned:
                return
            try:
                proc_alive = self.proc.poll() is None
                group_alive = _pgid_alive(self.owned_pgid)
                if not proc_alive and not group_alive:
                    return

                _signal_process_tree(self.proc, signal.SIGTERM, "terminate", pgid=self.owned_pgid)
                deadline = time.monotonic() + max(0.05, float(timeout))
                if self.proc.poll() is None:
                    with contextlib.suppress(subprocess.TimeoutExpired):
                        self.proc.wait(timeout=max(0.0, deadline - time.monotonic()))
                while _pgid_alive(self.owned_pgid) and time.monotonic() < deadline:
                    time.sleep(0.05)

                if self.proc.poll() is not None and not _pgid_alive(self.owned_pgid):
                    return

                sigkill = getattr(signal, "SIGKILL", signal.SIGTERM)
                _signal_process_tree(self.proc, sigkill, "kill", pgid=self.owned_pgid)
                if self.proc.poll() is None:
                    with contextlib.suppress(OSError, subprocess.SubprocessError):
                        self.proc.wait(timeout=2)
                kill_deadline = time.monotonic() + 1.0
                while _pgid_alive(self.owned_pgid) and time.monotonic() < kill_deadline:
                    time.sleep(0.05)
            finally:
                self._cleaned = True


def lark_event_watch_loop(
    stop_event: threading.Event,
    cfg_loader,
    config_poll_interval: float = 2.0,
) -> None:
    env = build_exec_env()
    env["LARKSUITE_CLI_NO_UPDATE_NOTIFIER"] = "1"
    env["LARKSUITE_CLI_NO_SKILLS_NOTIFIER"] = "1"
    conflict_backoff = 300
    poll_interval = max(0.05, float(config_poll_interval))
    idle_wait = min(10.0, poll_interval * 5.0)

    state_lock = threading.Lock()
    active_state: dict[str, Any] = {"managed": None, "ws_done": None}

    def _stop_watcher() -> None:
        fired = stop_event.wait()
        if not fired or not stop_event.is_set():
            return
        with state_lock:
            ws_done_ref = active_state["ws_done"]
            managed_ref = active_state["managed"]
        if ws_done_ref is not None:
            ws_done_ref.set()
        if managed_ref is not None:
            managed_ref.terminate()

    stop_watcher = threading.Thread(target=_stop_watcher, daemon=True)
    stop_watcher.start()

    try:
        while not stop_event.is_set():
            try:
                cfg = cfg_loader()
                lark_cfg = normalize_lark_config(cfg)
            except Exception as exc:
                log(f"[lark-ws] config load error: {exc}, retrying in {idle_wait}s")
                stop_event.wait(idle_wait)
                continue

            if not lark_cfg["enabled"] or not lark_cfg["event_ws_enabled"]:
                stop_event.wait(idle_wait)
                continue

            lark_bin = lark_cfg["bin"]
            cmd = [lark_bin, "event", "consume", "im.message.receive_v1", "--as", "bot"]
            proc: subprocess.Popen[str] | None = None
            managed: _ManagedProcess | None = None
            retry_wait = 10
            ws_done = threading.Event()
            disabled_by_config = threading.Event()
            config_watcher: threading.Thread | None = None
            try:
                # stdin=PIPE 保持永不 EOF，避免 event consume 提前退出；
                # start_new_session 隔离进程组，关闭配置或退出时可整组清理 wrapper + 子进程。
                proc = subprocess.Popen(
                    cmd,
                    stdin=subprocess.PIPE,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    text=True,
                    bufsize=1,
                    env=env,
                    start_new_session=(os.name == "posix"),
                )
                owned_pgid = (
                    proc.pid
                    if (
                        os.name == "posix"
                        and isinstance(subprocess.Popen, type)
                        and isinstance(proc, subprocess.Popen)
                        and _is_valid_pid(proc.pid)
                    )
                    else None
                )
                managed = _ManagedProcess(proc, owned_pgid=owned_pgid)
                with state_lock:
                    active_state["managed"] = managed
                    active_state["ws_done"] = ws_done
                if stop_event.is_set():
                    managed.terminate()
                    break

                with inbox_lock():
                    st = _load_state_unlocked()
                    st.setdefault("health", {})["lark_ws"] = {
                        "ok": True,
                        "updated_at": now_str(),
                        "updated_ts": int(time.time()),
                        "detail": f"ws connecting (pid={proc.pid})",
                        "external_conflict": False,
                    }
                    st["health"]["daemon_pid"] = os.getpid()
                    _save_state_unlocked(st)
                log(f"[lark-ws] started event consume im.message.receive_v1 (pid={proc.pid})")

                def _ws_config_watcher(watched: _ManagedProcess) -> None:
                    while not ws_done.wait(timeout=poll_interval):
                        if stop_event.is_set() or not watched.is_alive():
                            return
                        try:
                            cur_lark = normalize_lark_config(cfg_loader())
                        except Exception:
                            continue
                        if not cur_lark["enabled"] or not cur_lark["event_ws_enabled"]:
                            disabled_by_config.set()
                            log(f"[lark-ws] config disabled lark ws, stopping event consume (pid={watched.proc.pid})")
                            watched.terminate()
                            return

                config_watcher = threading.Thread(target=_ws_config_watcher, args=(managed,), daemon=True)
                config_watcher.start()

                assert proc.stdout is not None
                for raw_line in proc.stdout:
                    if stop_event.is_set() or disabled_by_config.is_set():
                        break
                    line = raw_line.strip()
                    if not line:
                        continue
                    obj = parse_first_json_object(line)
                    if not obj:
                        continue
                    conflict_backoff = 300
                    cur_cfg = cfg_loader()
                    try:
                        got = ingest_lark_ws_event(obj, cur_cfg)
                    except Exception as exc:
                        log(f"[lark-ws] ingest error: {exc}")
                        continue
                    if got:
                        if should_trigger_local_watcher(cur_cfg):
                            log(f"[lark-ws] realtime message ingested (+{got}), triggering watcher")
                            trigger_watcher_async(cur_cfg)
                        else:
                            log(f"[lark-ws] realtime message ingested (+{got}), local watcher skipped (external bot / disabled)")

                ws_done.set()
                try:
                    ret = proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    managed.terminate()
                    ret = proc.returncode if proc.returncode is not None else -15
                # Clean up any surviving process-group descendants immediately before
                # reading stderr or doing disk I/O (prevents stderr EOF hang and PGID reuse).
                managed.terminate()
                if disabled_by_config.is_set():
                    update_health("lark_ws", True, "disabled by config")
                    retry_wait = 0
                elif not stop_event.is_set():
                    stderr_tail = ""
                    if proc.stderr:
                        stderr_tail = proc.stderr.read().strip()[-360:]
                    low = stderr_tail.lower()
                    is_external_conflict = ("remote event connection" in low) or ("already connected to this app" in low)
                    is_quota = str(LARK_QUOTA_ERROR_CODE) in stderr_tail
                    if is_external_conflict:
                        retry_wait = conflict_backoff
                        conflict_backoff = min(600, conflict_backoff * 2)
                        detail = f"检测到已有机器人进程占用同一应用长连接，已退避 {retry_wait}s 并改由增量补查兜底（不重复回复）"
                        log(f"[lark-ws] {detail}")
                        with inbox_lock():
                            st = _load_state_unlocked()
                            st.setdefault("health", {})["lark_ws"] = {
                                "ok": False,
                                "updated_at": now_str(),
                                "updated_ts": int(time.time()),
                                "detail": detail,
                                "external_conflict": True,
                            }
                            st["health"]["daemon_pid"] = os.getpid()
                            _save_state_unlocked(st)
                    elif is_quota:
                        retry_wait = 3600
                        detail = f"长连接建连触发月额度限制({LARK_QUOTA_ERROR_CODE})，暂停重连 {retry_wait}s"
                        log(f"[lark-ws] {detail}")
                        update_health("lark_ws", False, detail)
                    else:
                        detail = f"event consume exited code={ret}" + (f": {stderr_tail}" if stderr_tail else "")
                        log(f"[lark-ws] {detail}, retrying in {retry_wait}s")
                        update_health("lark_ws", False, detail)
            except Exception as exc:
                log(f"[lark-ws] error: {exc}, retrying in {retry_wait}s")
                update_health("lark_ws", False, str(exc))
            finally:
                ws_done.set()
                if managed is not None:
                    managed.terminate()
                with state_lock:
                    if active_state["managed"] is managed:
                        active_state["managed"] = None
                    if active_state["ws_done"] is ws_done:
                        active_state["ws_done"] = None
                if config_watcher is not None:
                    config_watcher.join(timeout=2)
                if proc is not None:
                    for pipe in (proc.stdin, proc.stdout, proc.stderr):
                        if pipe is not None:
                            with contextlib.suppress(OSError):
                                pipe.close()

            if not stop_event.is_set() and retry_wait > 0:
                stop_event.wait(retry_wait)
    finally:
        if stop_event.is_set():
            stop_watcher.join(timeout=2)


def imap_poll_loop(stop_event: threading.Event) -> None:
    while not stop_event.is_set():
        try:
            accounts = inbox_imap.load_accounts(ensure_default=True)
            enabled = [a for a in accounts if a.get("enabled")]
            if enabled:
                recs, errors = inbox_imap.poll_all_imap_accounts()
                added = append_messages(recs) if recs else 0
                if added:
                    log(f"[imap] new emails ingested (+{added})")
                if errors:
                    update_health("imap_mail", False, "; ".join(errors[:2]))
                else:
                    update_health("imap_mail", True, f"{len(enabled)} account(s) synced, +{added}")
            else:
                update_health("imap_mail", True, "no enabled IMAP account configured")
        except Exception as exc:
            log(f"[imap] poll exception: {exc}")
            update_health("imap_mail", False, str(exc))
        stop_event.wait(60)


def daemon_lark_tick(cfg: dict[str, Any], now_ts: float | None = None) -> dict[str, Any]:
    """主循环单次调度检查：按变化搜索周期与每小时核对周期触发，不再高频全量轮询。"""
    lark_cfg = normalize_lark_config(cfg)
    if not lark_cfg["enabled"]:
        return {"action": "disabled", "added": 0, "errors": []}

    ts = now_ts if now_ts is not None else time.time()
    with inbox_lock():
        state = _load_state_unlocked()

    blocked, _ = _is_quota_blocked(state, now_ts=ts)
    if blocked:
        return {"action": "quota_blocked", "added": 0, "errors": []}

    last_reconcile = int(state.get("lark_last_reconcile_ts") or 0)
    last_search = int(state.get("lark_last_search_ts") or 0)
    change_interval = lark_cfg["change_poll_interval_sec"]
    reconcile_interval = lark_cfg["reconcile_interval_sec"]

    # 1. 每小时逐会话兜底核对（首次启动若未记录上次核对，则先走轻量变化检测避免重启风暴）
    if last_reconcile > 0 and (ts - last_reconcile) >= reconcile_interval:
        res = reconcile_lark_all(cfg, now_ts=ts, seed_only=False, blocking=False, ignore_quota_block=False)
        res["action"] = "reconcile"
        return res

    # 2. 轻量批量变化搜索（默认每 3 分钟；若刚初始化还没记录 last_reconcile，也记录起始锚点待满 1 小时后核对）
    if last_search == 0 or (ts - last_search) >= change_interval:
        res = poll_lark_changes(cfg, now_ts=ts, blocking=False, ignore_quota_block=False)
        if last_reconcile == 0 and not res.get("quota_blocked") and res.get("skipped") != "sync_busy":
            with inbox_lock():
                st2 = _load_state_unlocked()
                if int(st2.get("lark_last_reconcile_ts") or 0) == 0:
                    st2["lark_last_reconcile_ts"] = int(ts)
                    _save_state_unlocked(st2)
        res["action"] = "change_poll"
        return res

    return {"action": "idle", "added": 0, "errors": []}


def _resolve_daemon_port(port: int | None = None) -> int:
    if port is not None:
        if not isinstance(port, int) or isinstance(port, bool) or not (0 <= port <= 65535):
            raise ValueError(f"port must be between 0 and 65535, got {port!r}")
        return port
    raw_env = (os.environ.get("INBOX_API_PORT") or "").strip()
    if not raw_env:
        return inbox_api.DEFAULT_PORT
    try:
        parsed = int(raw_env)
    except ValueError:
        log(f"[daemon] invalid INBOX_API_PORT={raw_env!r}, falling back to {inbox_api.DEFAULT_PORT}")
        return inbox_api.DEFAULT_PORT
    if not (0 <= parsed <= 65535):
        log(f"[daemon] out-of-range INBOX_API_PORT={parsed}, falling back to {inbox_api.DEFAULT_PORT}")
        return inbox_api.DEFAULT_PORT
    return parsed


def recordings_poll_loop(stop_event: threading.Event) -> None:
    """后台增量同步已启用的录音渠道（得到大脑、飞书妙记），仅拉取水位线之后的新录音。"""
    stop_event.wait(15)
    while not stop_event.is_set():
        interval = 120
        try:
            st = inbox_recordings.load_recordings_state()
            interval = max(30, int(st.get("poll_interval_sec") or 120))
            if any((p or {}).get("enabled") for p in (st.get("providers") or {}).values()):
                res = inbox_recordings.sync_all_recordings(force=False)
                if res.get("added") or res.get("updated"):
                    log(f"[recordings] synced (+{res.get('added', 0)} added, {res.get('updated', 0)} updated)")
                    if _IN_DAEMON_API:
                        inbox_api.publish_update("recordings_sync")
                    else:
                        inbox_api.ping_running_api("recordings_sync")
                if res.get("errors"):
                    update_health("recordings", False, "; ".join(res["errors"])[:200])
                else:
                    update_health("recordings", True, "正常")
        except Exception as exc:
            log(f"[recordings] poll exception: {exc}")
            update_health("recordings", False, str(exc)[:200])
        stop_event.wait(interval)


def run_daemon(port: int | None = None) -> int:
    global _IN_DAEMON_API
    init_config(force=False)
    inbox_store.init_db()
    stop_event = threading.Event()

    def _handle_sig(signum: int, _frame: Any) -> None:
        log(f"[daemon] received signal {signum}, shutting down...")
        stop_event.set()

    signal.signal(signal.SIGTERM, _handle_sig)
    signal.signal(signal.SIGINT, _handle_sig)

    def _manual_sync() -> dict[str, Any]:
        cfg = load_config()
        la, lerrs = poll_lark_once(cfg, seed_only=False, manual=True)
        ma, merr = poll_mail_list_once(cfg, seed_only=False)
        imap_recs, ierrs = inbox_imap.poll_all_imap_accounts()
        ia = append_messages(imap_recs) if imap_recs else 0
        rec_res = inbox_recordings.sync_all_recordings(force=False)
        ra = int(rec_res.get("added") or 0)
        if la and should_trigger_local_watcher(cfg):
            trigger_watcher_async(cfg)
        all_errs = [*lerrs, *([merr] if merr else []), *ierrs, *(rec_res.get("errors") or [])]
        return {"ok": True, "lark_added": la, "agently_mail_added": ma, "imap_added": ia, "recordings_added": ra, "errors": all_errs}

    api_port = _resolve_daemon_port(port)
    api_server, _, actual_port, _ = inbox_api.start_api_server(port=api_port, sync_callback=_manual_sync)
    _IN_DAEMON_API = True

    lark_cfg0 = normalize_lark_config(load_config())
    log(
        f"[daemon] starting agent-inbox (pid={os.getpid()}, api=http://127.0.0.1:{actual_port}, "
        f"lark_ws={lark_cfg0['event_ws_enabled']}, change={lark_cfg0['change_poll_interval_sec']}s, "
        f"reconcile={lark_cfg0['reconcile_interval_sec']}s)"
    )
    mail_thread = threading.Thread(target=mail_watch_loop, args=(stop_event, load_config), daemon=True)
    mail_thread.start()
    lark_ws_thread = threading.Thread(target=lark_event_watch_loop, args=(stop_event, load_config), daemon=True)
    lark_ws_thread.start()
    imap_thread = threading.Thread(target=imap_poll_loop, args=(stop_event,), daemon=True)
    imap_thread.start()
    recordings_thread = threading.Thread(target=recordings_poll_loop, args=(stop_event,), daemon=True)
    recordings_thread.start()

    while not stop_event.is_set():
        cfg = load_config()
        try:
            res = daemon_lark_tick(cfg)
            action = res.get("action")
            added = int(res.get("added") or 0)
            errors = list(res.get("errors") or [])
            if added:
                if should_trigger_local_watcher(cfg):
                    log(f"[lark:{action}] new messages ingested (+{added}), triggering watcher")
                    trigger_watcher_async(cfg)
                else:
                    log(f"[lark:{action}] new messages ingested (+{added}), local watcher skipped")
            if errors:
                log(f"[lark:{action}] partial errors: {'; '.join(errors[:2])}")
        except Exception as exc:
            log(f"[lark] scheduler exception: {exc}")
            update_health("lark", False, str(exc))
        stop_event.wait(5)

    with contextlib.suppress(Exception):
        api_server.shutdown()
    with contextlib.suppress(Exception):
        api_server.server_close()
    mail_thread.join(timeout=5)
    lark_ws_thread.join(timeout=5)
    imap_thread.join(timeout=5)
    recordings_thread.join(timeout=5)
    log("[daemon] stopped cleanly")
    return 0


def _check_lark_reply_scope(force: bool = False) -> str | None:
    now_ts = int(time.time())
    if not force:
        with inbox_lock():
            state = _load_state_unlocked()
            cached = state.get("lark_scope_cache")
        if isinstance(cached, dict) and cached.get("ok") and (now_ts - int(cached.get("checked_ts") or 0)) < SCOPE_CACHE_TTL_SEC:
            return str(cached.get("status") or "")

    try:
        proc = subprocess.run(
            ["lark-cli", "auth", "status", "--json"],
            capture_output=True,
            text=True,
            timeout=5,
            env=build_exec_env(),
            check=False,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    raw = (proc.stdout or "").strip()
    start = raw.find("{")
    if proc.returncode != 0 or start < 0:
        return None
    try:
        data = json.loads(raw[start:])
    except json.JSONDecodeError:
        return None
    user_info = (data.get("identities") or {}).get("user") or {}
    if not user_info.get("available"):
        status_text = '未登录用户身份（界面直接回复飞书消息会失败，请运行：lark-cli auth login --scope "im:message.send_as_user"）'
        ok_flag = False
    else:
        scopes = set(str(user_info.get("scope") or "").split())
        if "im:message.send_as_user" not in scopes:
            status_text = '缺少 im:message.send_as_user（界面直接回复飞书消息会失败，请运行：lark-cli auth login --scope "im:message.send_as_user"）'
            ok_flag = False
        else:
            status_text = "正常（已授权 im:message.send_as_user）"
            ok_flag = True

    with inbox_lock():
        state = _load_state_unlocked()
        state["lark_scope_cache"] = {"ok": ok_flag, "status": status_text, "checked_ts": now_ts}
        _save_state_unlocked(state)
    return status_text


def _check_node_version() -> str:
    try:
        proc = subprocess.run(["node", "-v"], capture_output=True, text=True, timeout=4, env=build_exec_env(), check=False)
    except (OSError, subprocess.SubprocessError):
        return "未安装（Antigravity 侧边栏插件需要 Node 22+，独立网页端不受影响）"
    raw = (proc.stdout or "").strip()
    m = re.match(r"^v?(\d+)", raw)
    major = int(m.group(1)) if m else 0
    if proc.returncode != 0 or major < 22:
        return f"版本过低（当前 {raw or '未知'}，Antigravity 侧边栏插件需要 Node 22+）"
    return f"正常（{raw}）"


def _check_plugin_mount() -> str:
    target = Path.home() / ".gemini" / "config" / "plugins" / "tiny-inbox"
    if target.is_symlink():
        return f"已软链 -> {target.resolve()}"
    if target.exists():
        return f"已存在目录（非软链）：{target}"
    return "未挂载（如使用 Antigravity 请重新运行 ./install.sh）"


def cmd_discover() -> int:
    """只读探测当前已登录的飞书用户、助手机器人与最近群聊 ID，帮助快速填写配置。"""
    env = build_exec_env()
    try:
        proc = subprocess.run(
            ["lark-cli", "auth", "status", "--json"],
            capture_output=True,
            text=True,
            timeout=8,
            env=env,
            check=False,
        )
    except OSError:
        print("未检测到 lark-cli。如果只使用邮箱或订阅条目流，把 ~/.agent-inbox/config.json 里的 lark.enabled 设为 false 即可。")
        return 1

    auth_obj = parse_first_json_object(proc.stdout or "") or {}
    identities = auth_obj.get("identities") if isinstance(auth_obj.get("identities"), dict) else {}
    user_info = identities.get("user") if isinstance(identities.get("user"), dict) else {}
    bot_info = identities.get("bot") if isinstance(identities.get("bot"), dict) else {}

    owner_oid = str(user_info.get("open_id") or user_info.get("id") or "").strip()
    bot_app_id = str(bot_info.get("app_id") or "").strip()
    bot_oid = str(bot_info.get("open_id") or "").strip()
    bot_name = ""

    if bot_info.get("available"):
        bp = subprocess.run(
            ["lark-cli", "api", "GET", "/open-apis/bot/v3/info", "--as", "bot"],
            capture_output=True,
            text=True,
            timeout=10,
            env=env,
            check=False,
        )
        bobj = parse_first_json_object(bp.stdout or "") or {}
        bdata = bobj.get("data") if isinstance(bobj.get("data"), dict) else {}
        bot_oid = bot_oid or str(bdata.get("open_id") or "").strip()
        bot_name = str(bdata.get("app_name") or "").strip()

    chats: list[dict[str, str]] = []
    for ident in ("user", "bot"):
        if not (identities.get(ident) or {}).get("available"):
            continue
        cp = subprocess.run(
            ["lark-cli", "api", "GET", "/open-apis/im/v1/chats", "--as", ident, "--params", json.dumps({"page_size": 20})],
            capture_output=True,
            text=True,
            timeout=12,
            env=env,
            check=False,
        )
        cobj = parse_first_json_object(cp.stdout or "") or {}
        items = ((cobj.get("data") or {}).get("items")) or []
        for it in items:
            if not isinstance(it, dict):
                continue
            cid = str(it.get("chat_id") or "").strip()
            cname = str(it.get("name") or cid).strip()
            if cid and not any(c["chat_id"] == cid for c in chats):
                chats.append({"name": cname, "chat_id": cid})
        if chats:
            break

    self_bot_ids = [x for x in (bot_app_id, bot_oid) if x]
    print("飞书账号探测结果（只读，不含密钥）：")
    print(f"- 用户身份：{'已登录' if user_info.get('available') else '未登录（运行 lark-cli auth login）'}" + (f" | open_id: {owner_oid}" if owner_oid else ""))
    print(f"- 机器人身份：{'已配置' if bot_info.get('available') else '未配置（可先用免机器人模式）'}" + (f" | {bot_name} {self_bot_ids}" if (bot_name or self_bot_ids) else ""))
    if chats:
        print(f"- 最近群聊（共 {len(chats)} 个，可按需挑入 config.json 的 lark.chats）：")
        for c in chats[:15]:
            print(f"    {c['chat_id']}  {c['name']}")
    else:
        print("- 最近群聊：未拉取到群列表（确认 lark-cli 已登录且有读取群列表权限）")

    snippet = {
        "lark": {
            "enabled": True,
            "self_open_id": owner_oid or "ou_请替换为你的open_id",
            "self_bot_ids": self_bot_ids,
            "chats": chats[:3],
        }
    }
    print("\n可参考粘贴到 ~/.agent-inbox/config.json 的片段：")
    print(json.dumps(snippet, ensure_ascii=False, indent=2))
    return 0


def _is_pid_alive(pid: Any) -> bool:
    if not isinstance(pid, int) or pid <= 0:
        return False
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


def _format_channel_brief(cfg: dict[str, Any], health: dict[str, Any], mail_accounts: list[dict[str, Any]]) -> str:
    parts: list[str] = []
    lark_cfg = normalize_lark_config(cfg)
    if not lark_cfg["enabled"]:
        parts.append("飞书 已停用")
    else:
        lk = health.get("lark")
        ws = health.get("lark_ws")
        if isinstance(lk, dict) and lk.get("quota_blocked"):
            lk_str = f"月额度暂停({LARK_QUOTA_ERROR_CODE})"
        else:
            lk_str = "正常" if isinstance(lk, dict) and lk.get("ok") else ("异常" if isinstance(lk, dict) else "未记录")
        if not lark_cfg["event_ws_enabled"]:
            ws_str = "未启用"
        elif isinstance(ws, dict) and ws.get("ok"):
            ws_str = "正常"
        elif isinstance(ws, dict):
            detail = str(ws.get("detail") or "").lower()
            ws_str = (
                "外部机器人占用(退避)"
                if (ws.get("external_conflict") or "remote event connection" in detail or "降级" in detail or "退避" in detail)
                else "异常"
            )
        else:
            ws_str = "未记录"
        parts.append(f"飞书补查 {lk_str} · 长连接 {ws_str}")

    enabled_imap = [a for a in mail_accounts if a.get("enabled") and a.get("has_password")]
    ag_enabled = bool((cfg.get("agently_mail") or {}).get("enabled", False))
    mail_bits: list[str] = []
    if enabled_imap:
        im = health.get("imap_mail")
        im_ok = isinstance(im, dict) and im.get("ok")
        mail_bits.append(f"通用邮箱({len(enabled_imap)}个) {'正常' if im_ok else '异常'}")
    if ag_enabled:
        ag = health.get("agently_mail")
        ag_ok = isinstance(ag, dict) and ag.get("ok")
        mail_bits.append(f"agent.qq {'正常' if ag_ok else '异常'}")
    parts.append(" · ".join(mail_bits) if mail_bits else "邮箱 未配置启用账号")
    return "｜".join(parts)


def _collect_brief_snapshot() -> dict[str, Any]:
    import feishu_watcher
    import inbox_sources
    import inbox_threads

    cfg = load_config()
    with inbox_lock():
        state = _load_state_unlocked()
    health = state.get("health") or {}
    pid = health.get("daemon_pid")
    alive = _is_pid_alive(pid)
    api_info = inbox_api._load_json_file(inbox_api.API_INFO_PATH, {})

    threads_res = inbox_threads.query_threads()
    counts = threads_res.get("counts") or {}
    threads = threads_res.get("threads") or []
    today = inbox_threads.build_today("today")
    t_stats = today.get("stats") or {}
    since_ts = float(today.get("since_ts") or 0)

    feed_labels = inbox_sources.feed_labels(force=True)
    src_totals: dict[str, dict[str, int]] = {
        "lark": {"total": 0, "unread": 0, "today": 0},
        "mail": {"total": 0, "unread": 0, "today": 0},
        "feed": {"total": 0, "unread": 0, "today": 0},
    }
    feed_detail: dict[str, dict[str, Any]] = {}

    conn = inbox_store.connect_db()
    try:
        rows = conn.execute(
            """
            SELECT source, channel,
                   COUNT(*) AS total,
                   SUM(CASE WHEN acked = 0 THEN 1 ELSE 0 END) AS unread,
                   SUM(CASE WHEN received_ts >= ? THEN 1 ELSE 0 END) AS today_cnt
            FROM messages
            WHERE archived = 0
            GROUP BY source, channel
            """,
            (since_ts,),
        ).fetchall()
        maybe_total_row = conn.execute(
            f"SELECT COUNT(*) AS cnt FROM messages WHERE archived = 0 "
            f"AND triage = 'maybe_related' AND NOT {inbox_threads.TASK_SQL}"
        ).fetchone()
    finally:
        conn.close()

    for r in rows:
        src_obj = inbox_sources.for_row({"source": r["source"], "channel": r["channel"]})
        bucket = src_obj.id if src_obj.id in src_totals else "mail"
        t_cnt = int(r["total"] or 0)
        u_cnt = int(r["unread"] or 0)
        td_cnt = int(r["today_cnt"] or 0)
        src_totals[bucket]["total"] += t_cnt
        src_totals[bucket]["unread"] += u_cnt
        src_totals[bucket]["today"] += td_cnt
        if bucket == "feed":
            sid = str(r["source"] or "")
            label = feed_labels.get(sid, sid)
            cur_f = feed_detail.setdefault(sid, {"label": label, "total": 0, "unread": 0, "today": 0})
            cur_f["total"] += t_cnt
            cur_f["unread"] += u_cnt
            cur_f["today"] += td_cnt

    thread_kinds: dict[str, int] = {"group": 0, "dm": 0, "mail": 0, "feed": 0}
    for th in threads:
        k = str(th.get("kind") or "")
        if k in thread_kinds:
            thread_kinds[k] += 1

    todos_open = int(counts.get("todos_open") or 0)
    carry_total = int(today.get("carry_total") or 0)
    today_open_todos = sum(1 for td in (today.get("todos") or []) if not td.get("done"))
    today_maybe = len(today.get("maybe") or [])
    total_maybe = int(maybe_total_row["cnt"] or 0) if maybe_total_row else today_maybe
    open_feedback = len(inbox_store.list_feedback("open"))

    rules = feishu_watcher.load_rules_config()
    pf_all = [r for r in (rules.get("prefilter_rules") or []) if isinstance(r, dict)]
    pf_enabled = [r for r in pf_all if r.get("enabled", True)]
    pf_ignore = sum(1 for r in pf_enabled if (r.get("action") or "auto_ignore") == "auto_ignore")
    pf_todo = sum(1 for r in pf_enabled if r.get("action") == "auto_todo")
    pf_keywords = sum(
        len([k for k in (r.get("match_keywords") or []) if str(k).strip()])
        for r in pf_enabled
        if isinstance(r.get("match_keywords"), list)
    )
    guard = rules.get("guardrails") or {}
    chans = rules.get("channels") or {}
    judge_unmentioned = bool(guard.get("judge_unmentioned_group", False))
    auto_reply_chats = len(chans.get("auto_reply_chat_ids") or {})
    task_only_chats = len(chans.get("task_only_chat_ids") or {})
    known_other_bots = len(chans.get("known_other_bot_names") or [])

    skipped_map = {str(s.get("key") or ""): int(s.get("count") or 0) for s in (today.get("skipped") or [])}
    mail_accounts = inbox_imap.list_accounts_safe()

    return {
        "ok": True,
        "counts": {
            "total_active": int(counts.get("total_active") or 0),
            "unread": int(counts.get("unread") or 0),
            "todos_open": todos_open,
            "todos_today_open": today_open_todos,
            "todos_carry_open": carry_total,
            "maybe_today": today_maybe,
            "maybe_total": total_maybe,
            "open_feedback": open_feedback,
        },
        "sources": {
            **src_totals,
            "feeds": list(feed_detail.values()),
            "thread_kinds": thread_kinds,
        },
        "today": {
            "total": sum(v["today"] for v in src_totals.values()),
            "lark": src_totals["lark"]["today"],
            "mail": src_totals["mail"]["today"],
            "feed": src_totals["feed"]["today"],
            "bot_replied": int(t_stats.get("bot_replied") or 0),
            "tasks": int(t_stats.get("tasks") or 0),
            "unjudged": int(today.get("unjudged_total") or 0),
            "prefilter_ignored": skipped_map.get("prefilter_ignored", 0),
        },
        "filtering": {
            "prefilter_enabled": len(pf_enabled),
            "prefilter_total": len(pf_all),
            "prefilter_ignore": pf_ignore,
            "prefilter_todo": pf_todo,
            "prefilter_keywords": pf_keywords,
            "judge_unmentioned_group": judge_unmentioned,
            "auto_reply_chats": auto_reply_chats,
            "task_only_chats": task_only_chats,
            "known_other_bots": known_other_bots,
        },
        "runtime": {
            "daemon_alive": alive,
            "daemon_pid": pid if alive else None,
            "api_port": api_info.get("port") if isinstance(api_info, dict) else None,
            "channel_summary": _format_channel_brief(cfg, health, mail_accounts),
        },
    }


def cmd_brief(as_json: bool = False) -> int:
    snap = _collect_brief_snapshot()
    if as_json:
        print(json.dumps(snap, ensure_ascii=False, indent=2))
        return 0

    c = snap["counts"]
    src = snap["sources"]
    td = snap["today"]
    flt = snap["filtering"]
    rt = snap["runtime"]

    maybe_txt = f"{c['maybe_today']}" if c["maybe_total"] <= c["maybe_today"] else f"{c['maybe_today']}(共{c['maybe_total']})"
    line1 = (
        f"[Tiny Inbox 简报] 未读 {c['unread']} 条｜待办 {c['todos_open']} 件"
        f"（今日 {c['todos_today_open']} · 结转 {c['todos_carry_open']}）"
        f"｜可能有关 {maybe_txt} 条｜待纠偏 {c['open_feedback']} 条"
    )

    tk = src["thread_kinds"]
    src_bits = [
        f"飞书 {src['lark']['total']} 条(未读 {src['lark']['unread']}：{tk['group']} 群/{tk['dm']} 私聊)",
        f"邮箱 {src['mail']['total']} 条(未读 {src['mail']['unread']})",
    ]
    if src["feed"]["total"] > 0 or src["feeds"]:
        feed_names = "、".join(f"{f['label']} {f['total']}" for f in src["feeds"]) or "无"
        src_bits.append(f"订阅 {src['feed']['total']} 条(未读 {src['feed']['unread']}：{feed_names})")
    line2 = "- 来源分布：" + "｜".join(src_bits)

    td_bits = [f"飞书 {td['lark']}", f"邮箱 {td['mail']}"]
    if td["feed"] > 0 or src["feeds"]:
        td_bits.append(f"订阅 {td['feed']}")
    extra_td = f" · 规则略过 {td['prefilter_ignored']} 条" if td["prefilter_ignored"] else ""
    line3 = (
        f"- 今日动态：新收 {td['total']} 条（{' · '.join(td_bits)}）"
        f"｜助手代回 {td['bot_replied']} 条 · 记待办 {td['tasks']} 件"
        f"｜待日结群消息 {td['unjudged']} 条{extra_td}"
    )

    unmentioned_mode = "未点名群消息逐条送审" if flt["judge_unmentioned_group"] else "未点名群消息静默归日结"
    line4 = (
        f"- 静默过滤：前置规则 {flt['prefilter_enabled']}/{flt['prefilter_total']} 条启用"
        f"（直接略过 {flt['prefilter_ignore']} · 直通待办 {flt['prefilter_todo']}，含 {flt['prefilter_keywords']} 词）"
        f"｜{unmentioned_mode}｜只记不回群 {flt['task_only_chats']} 个 · 可回复群 {flt['auto_reply_chats']} 个"
    )

    daemon_txt = f"运行中(pid={rt['daemon_pid']})" if rt["daemon_alive"] else "未运行"
    line5 = f"- 后台与通道：守护进程 {daemon_txt}｜{rt['channel_summary']}"

    print("\n".join([line1, line2, line3, line4, line5]))
    return 0


def cmd_status() -> int:
    cfg = load_config()
    with inbox_lock():
        state = _load_state_unlocked()
        items = _load_inbox_unlocked()

    unread = [it for it in items if not it.get("acked")]
    health = state.get("health") or {}
    pid = health.get("daemon_pid")
    alive = _is_pid_alive(pid)

    lark_cfg = normalize_lark_config(cfg)
    p2p_cache = state.get("lark_p2p_cache") or {}
    p2p_cached_cnt = sum(1 for v in p2p_cache.values() if isinstance(v, dict) and str(v.get("chat_id") or "").startswith("oc_"))
    print(f"配置文件：{CONFIG_PATH} ({'已存在' if CONFIG_PATH.is_file() else '未初始化'})")
    print(f"收件箱文件：{INBOX_PATH}（总计 {len(items)} 条，未读 {len(unread)} 条）")
    print(f"守护进程：{'运行中 (pid=' + str(pid) + ')' if alive else '未运行'}")
    print(
        f"飞书白名单：{len(lark_cfg['users'])} 个私聊（已缓存 P2P {p2p_cached_cnt} 个） + {len(lark_cfg['chats'])} 个群"
        f"（变化检测 {lark_cfg['change_poll_interval_sec']}s / 逐会话核对 {lark_cfg['reconcile_interval_sec']}s / 重叠 {lark_cfg['overlap_sec']}s）"
    )
    q_blocked, q_info = _is_quota_blocked(state)
    if q_blocked:
        reset_str = datetime.fromtimestamp(int(q_info.get("retry_after_ts") or 0), tz=TIMEZONE).strftime("%Y-%m-%d %H:%M")
        print(f"飞书额度熔断：已触发 {LARK_QUOTA_ERROR_CODE}，自动补查已暂停至 {reset_str}（手动同步可尝试解除）")
    if lark_cfg["enabled"]:
        scope_status = _check_lark_reply_scope()
        if scope_status:
            print(f"飞书回复权限：{scope_status}")
    for key in ("lark", "lark_ws", "agently_mail", "imap_mail"):
        info = health.get(key)
        if isinstance(info, dict):
            flag = "正常" if info.get("ok") else "异常"
            print(f"通道 {key}：{flag} | {info.get('updated_at')} | {info.get('detail')}")
        else:
            print(f"通道 {key}：尚无运行记录")
    counts = inbox_store.get_counts()
    api_info = inbox_api._load_json_file(inbox_api.API_INFO_PATH, {})
    print(f"SQLite 收件箱：{inbox_store.DB_PATH}（活跃 {counts.get('total_active', 0)} 条，未读 {counts.get('unread', 0)} 条）")
    if isinstance(api_info, dict) and api_info.get("port"):
        print(f"本地 API：http://127.0.0.1:{api_info['port']} (pid={api_info.get('pid')})")
    print(f"Node.js：{_check_node_version()}")
    print(f"Antigravity 插件：{_check_plugin_mount()}")
    print(f"LaunchAgent：{'已安装' if LAUNCHD_PLIST.is_file() else '未安装'} ({LAUNCHD_PLIST})")
    return 0


def cmd_list(show_all: bool, limit: int) -> int:
    with inbox_lock():
        items = _load_inbox_unlocked()
    filtered = items if show_all else [it for it in items if not it.get("acked")]
    filtered = filtered[-limit:]
    if not filtered:
        print("暂无未读消息。" if not show_all else "收件箱为空。")
        return 0
    for idx, it in enumerate(filtered, 1):
        status = "已读" if it.get("acked") else "未读"
        subj = f" | 主题：{it['subject']}" if it.get("subject") else ""
        preview = str(it.get("content") or "").replace("\n", " ")[:120]
        print(f"{idx}. [{status}][{it.get('channel')}] {it.get('sender_name')}{subj} ({it.get('sent_at')})")
        print(f"   uid: {it.get('uid')}")
        print(f"   内容: {preview}")
    return 0


def cmd_show(uid: str) -> int:
    with inbox_lock():
        items = _load_inbox_unlocked()
    for it in items:
        if it.get("uid") == uid:
            print(json.dumps(it, ensure_ascii=False, indent=2))
            return 0
    print(f"未找到 uid: {uid}", file=sys.stderr)
    return 1


def cmd_ack(uids: list[str], ack_all: bool) -> int:
    sql_changed = inbox_store.set_acked(uids=uids, ack_all=ack_all, acked=True)
    with inbox_lock():
        items = _load_inbox_unlocked()
        changed = 0
        uid_set = set(uids)
        for it in items:
            if it.get("acked"):
                continue
            if ack_all or it.get("uid") in uid_set:
                it["acked"] = True
                changed += 1
        if changed:
            _save_inbox_unlocked(items)
    if max(changed, sql_changed) > 0:
        inbox_api.ping_running_api("cli_ack")
    print(f"已标记 {max(changed, sql_changed)} 条消息为已读。")
    return 0


def cmd_unjudged(period: str, limit: int) -> int:
    """列出值守没有逐条判定的群消息（群里没提到主人的那些），按会话分组，给做日结的助手读。"""
    import inbox_digest
    import inbox_threads

    since_ts = inbox_digest._period_bounds("week" if period == "week" else "today")[0]
    conn = inbox_store.connect_db()
    try:
        rows = conn.execute(
            "SELECT uid, channel, sender_name, sent_at, content FROM messages "
            "WHERE received_ts >= ? AND triage = 'unjudged' AND archived = 0 ORDER BY channel, received_ts ASC",
            (since_ts,),
        ).fetchall()
    finally:
        conn.close()
    if not rows:
        print("这段时间没有未判定的群消息。")
        return 0
    print(f"未判定的群消息共 {len(rows)} 条（群里没有提到主人，值守没有逐条看）。每行：uid｜时间｜谁｜内容")
    last = None
    shown = 0
    for r in rows:
        if r["channel"] != last:
            last = r["channel"]
            print(f"\n## {last}")
        if shown >= limit:
            continue
        shown += 1
        text = inbox_threads._snip(r["content"] or "", 160)
        print(f"{r['uid']}｜{str(r['sent_at'])[11:16]}｜{r['sender_name']}｜{text}")
    if len(rows) > shown:
        print(f"\n（只显示了前 {shown} 条，用 --limit 调大）")
    print("\n看完后，值得主人留意的用 `agent_inbox.py flag <uid> --note 一句理由` 标成「可能与你有关」。")
    return 0


def cmd_flag(uids: list[str], note: str) -> int:
    changed = inbox_store.set_triage(uids, "maybe_related", maybe_note=note[:200])
    if changed:
        inbox_api.ping_running_api("cli_flag")
    print(f"已把 {changed} 条标成「可能与你有关」。")
    return 0


def cmd_log_action(kind: str, title: str, detail: str, source: str, link: str) -> int:
    action_id = inbox_store.add_action(kind=kind, title=title, detail=detail, source=source, link=link)
    inbox_api.ping_running_api("cli_action")
    print(f"已登记到经手记录（id {action_id}）。")
    return 0


def cmd_ingest(source: str, label: str, file: str) -> int:
    """从 JSON 文件或标准输入读一个条目数组，投进一个只读的条目流来源。"""
    import inbox_sources

    raw = sys.stdin.read() if file == "-" else Path(file).read_text(encoding="utf-8")
    items = json.loads(raw)
    if isinstance(items, dict):
        items = items.get("items") or []
    try:
        res = inbox_sources.ingest(source, items, label=label)
    except ValueError as exc:
        print(str(exc), file=sys.stderr)
        return 2
    if res["added"]:
        inbox_api.ping_running_api("cli_ingest")
    print(f"来源 {source}：收到 {res['received']} 条，新入库 {res['added']} 条。")
    return 0


def cmd_inject_test(source: str, channel: str, sender: str, subject: str, text: str) -> int:
    uid = f"test:{int(time.time() * 1000)}"
    rec = {
        "uid": uid,
        "source": source,
        "channel": channel,
        "chat_id": "",
        "sender_name": sender,
        "sender_id": "test_sender",
        "subject": subject,
        "content": text,
        "msg_type": "email" if source == "agently_mail" else "text",
        "attachments": [],
        "link": "",
        "sent_at": now_str(),
        "received_ts": int(time.time()),
        "acked": False,
        "delivered_sessions": [],
    }
    append_messages([rec])
    print(f"已写入测试消息：{uid}")
    return 0


def cmd_install_launchd() -> int:
    init_config(force=False)
    script_path = str(Path(__file__).resolve())
    python_path = sys.executable
    path_env = build_exec_env()["PATH"]
    plist_content = f"""<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>{LAUNCHD_LABEL}</string>
    <key>ProgramArguments</key>
    <array>
        <string>{python_path}</string>
        <string>{script_path}</string>
        <string>daemon</string>
    </array>
    <key>EnvironmentVariables</key>
    <dict>
        <key>PATH</key>
        <string>{path_env}</string>
        <key>HOME</key>
        <string>{Path.home()}</string>
        <key>PYTHONUNBUFFERED</key>
        <string>1</string>
    </dict>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>
    <key>ThrottleInterval</key>
    <integer>10</integer>
    <key>StandardOutPath</key>
    <string>{LOG_PATH}</string>
    <key>StandardErrorPath</key>
    <string>{ERR_LOG_PATH}</string>
</dict>
</plist>
"""
    LAUNCHD_PLIST.parent.mkdir(parents=True, exist_ok=True)
    LAUNCHD_PLIST.write_text(plist_content, encoding="utf-8")

    uid = os.getuid()
    subprocess.run(
        ["launchctl", "bootout", f"gui/{uid}/{LAUNCHD_LABEL}"],
        capture_output=True,
        check=False,
    )
    time.sleep(1.5)
    res = subprocess.run(
        ["launchctl", "bootstrap", f"gui/{uid}", str(LAUNCHD_PLIST)],
        capture_output=True,
        text=True,
        check=False,
    )
    if res.returncode != 0:
        print(f"launchctl bootstrap 失败：{res.stderr.strip() or res.stdout.strip()}", file=sys.stderr)
        return 1
    print(f"已安装并启动后台服务：{LAUNCHD_LABEL}")
    print(f"plist：{LAUNCHD_PLIST}")
    print(f"日志：{LOG_PATH}")
    return 0


def cmd_uninstall_launchd() -> int:
    uid = os.getuid()
    subprocess.run(
        ["launchctl", "bootout", f"gui/{uid}/{LAUNCHD_LABEL}"],
        capture_output=True,
        check=False,
    )
    if LAUNCHD_PLIST.is_file():
        LAUNCHD_PLIST.unlink()
    print(f"已停止并移除后台服务：{LAUNCHD_LABEL}")
    return 0


def _parse_port(value: str) -> int:
    try:
        port = int(value)
    except ValueError as exc:
        raise argparse.ArgumentTypeError(f"invalid port: {value!r}") from exc
    if not (0 <= port <= 65535):
        raise argparse.ArgumentTypeError(f"port must be between 0 and 65535, got {port}")
    return port


def main() -> int:
    parser = argparse.ArgumentParser(description="Local Agent Inbox daemon & CLI")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_init = sub.add_parser("init-config", help="Initialize ~/.agent-inbox/config.json")
    p_init.add_argument("--force", action="store_true")

    p_poll = sub.add_parser("poll-once", help="Run one sync pass for Lark and agently-mail")
    p_poll.add_argument("--seed", action="store_true", help="Seed baselines without emitting unread")

    p_daemon = sub.add_parser("daemon", help="Run persistent background daemon in foreground")
    p_daemon.add_argument("--port", type=_parse_port, default=None, help="HTTP API port (0 = ephemeral, overrides INBOX_API_PORT)")
    p_brief = sub.add_parser("brief", help="输出 5 行与面板同源的实时收件箱简报")
    p_brief.add_argument("--json", action="store_true", help="以 JSON 格式输出简报数据")
    sub.add_parser("status", help="Show daemon, channels, and unread status")
    sub.add_parser("discover", help="只读探测当前已登录飞书账号与群 ID，辅助填写配置")

    p_list = sub.add_parser("list", help="List unread (or all) inbox messages")
    p_list.add_argument("--all", action="store_true")
    p_list.add_argument("--limit", type=int, default=20)

    p_show = sub.add_parser("show", help="Show full message JSON by uid")
    p_show.add_argument("uid")

    p_ack = sub.add_parser("ack", help="Mark messages as read")
    p_ack.add_argument("uids", nargs="*")
    p_ack.add_argument("--all", action="store_true")

    p_test = sub.add_parser("inject-test", help="Insert a synthetic unread message for verification")
    p_test.add_argument("--source", default="lark", choices=["lark", "agently_mail"])
    p_test.add_argument("--channel", default="私聊:张三")
    p_test.add_argument("--sender", default="张三")
    p_test.add_argument("--subject", default="")
    p_test.add_argument("--text", required=True)

    sub.add_parser("install-launchd", help="Install and start macOS LaunchAgent")
    sub.add_parser("uninstall-launchd", help="Stop and remove macOS LaunchAgent")
    sub.add_parser("open-ui", help="Open standalone Inbox Web UI in default browser")

    p_unj = sub.add_parser("unjudged", help="列出值守没有逐条判定的群消息，给做日结的助手读")
    p_unj.add_argument("--period", choices=["today", "week"], default="today")
    p_unj.add_argument("--limit", type=int, default=400)

    p_flag = sub.add_parser("flag", help="把消息标成「可能与你有关」")
    p_flag.add_argument("uids", nargs="+")
    p_flag.add_argument("--note", default="")

    p_ing = sub.add_parser("ingest", help="往一个只读的条目流来源里投条目（RSS、X、定时采集的结果等）")
    p_ing.add_argument("--source", required=True, help="来源 id，小写英文短名，如 rss、x")
    p_ing.add_argument("--label", default="", help="界面上显示的名字，第一次投时给")
    p_ing.add_argument("--file", default="-", help="条目数组的 JSON 文件，默认读标准输入")

    p_rec = sub.add_parser("recording", help="录音通道管理：查看状态、增量同步、通用录音 JSON 投递或按链接提取")
    p_rec.add_argument("action", choices=["status", "sync", "ingest", "extract-url"])
    p_rec.add_argument("--provider", default="all", help="sync 时指定渠道：all / getnote / feishu_minutes")
    p_rec.add_argument("--include-latest", type=int, default=0, help="试拉最近 N 条录音")
    p_rec.add_argument("--file", default="-", help="ingest 时指定录音 JSON 文件路径，默认标准输入")
    p_rec.add_argument("--url", default="", help="extract-url 时指定飞书妙记或 Get笔记链接")

    p_act = sub.add_parser("log-action", help="登记一件助手经手的事，显示在收件箱的经手记录里")
    p_act.add_argument("--kind", default="other", help="digest / collect / other 等")
    p_act.add_argument("--title", required=True)
    p_act.add_argument("--detail", default="")
    p_act.add_argument("--source", default="")
    p_act.add_argument("--link", default="")

    args = parser.parse_args()
    if args.cmd == "init-config":
        path = init_config(force=args.force)
        print(f"配置文件就绪：{path}")
        return 0
    if args.cmd == "poll-once":
        cfg = load_config()
        la, lerr = poll_lark_once(cfg, seed_only=args.seed)
        ma, merr = poll_mail_list_once(cfg, seed_only=args.seed)
        print(f"飞书新增：{la}，邮件新增：{ma}")
        if lerr:
            print("飞书告警：" + "; ".join(lerr))
        if merr:
            print("邮件告警：" + merr)
        return 0
    if args.cmd == "daemon":
        return run_daemon(port=args.port)
    if args.cmd == "brief":
        return cmd_brief(as_json=args.json)
    if args.cmd == "status":
        return cmd_status()
    if args.cmd == "discover":
        return cmd_discover()
    if args.cmd == "list":
        return cmd_list(show_all=args.all, limit=args.limit)
    if args.cmd == "show":
        return cmd_show(args.uid)
    if args.cmd == "ack":
        if not args.all and not args.uids:
            print("请指定至少一个 uid，或传 --all。", file=sys.stderr)
            return 2
        return cmd_ack(args.uids, ack_all=args.all)
    if args.cmd == "ingest":
        return cmd_ingest(args.source, args.label, args.file)
    if args.cmd == "recording":
        if args.action == "status":
            print(json.dumps(inbox_recordings.get_recordings_status(), ensure_ascii=False, indent=2))
            return 0
        if args.action == "sync":
            res = inbox_recordings.sync_all_recordings(provider=args.provider, force=True, include_latest=args.include_latest)
            if res.get("added") or res.get("updated"):
                inbox_api.ping_running_api("cli_recordings_sync")
            print(json.dumps(res, ensure_ascii=False, indent=2))
            return 0 if res.get("ok") else 1
        if args.action == "extract-url":
            res = inbox_recordings.extract_recording_from_url(args.url)
            if res.get("added") or res.get("updated"):
                inbox_api.ping_running_api("cli_recordings_extract")
            print(json.dumps(res, ensure_ascii=False, indent=2))
            return 0 if res.get("ok") else 1
        raw = sys.stdin.read() if args.file == "-" else Path(args.file).read_text(encoding="utf-8")
        payload = json.loads(raw)
        items = payload if isinstance(payload, list) else (payload.get("items") if isinstance(payload, dict) and isinstance(payload.get("items"), list) else [payload])
        res = inbox_recordings.ingest_recordings(items)
        if res.get("added") or res.get("updated"):
            inbox_api.ping_running_api("cli_recordings_ingest")
        print(json.dumps(res, ensure_ascii=False, indent=2))
        return 0
    if args.cmd == "unjudged":
        return cmd_unjudged(args.period, args.limit)
    if args.cmd == "flag":
        return cmd_flag(args.uids, args.note)
    if args.cmd == "log-action":
        return cmd_log_action(args.kind, args.title, args.detail, args.source, args.link)
    if args.cmd == "inject-test":
        return cmd_inject_test(args.source, args.channel, args.sender, args.subject, args.text)
    if args.cmd == "install-launchd":
        return cmd_install_launchd()
    if args.cmd == "uninstall-launchd":
        return cmd_uninstall_launchd()
    if args.cmd == "open-ui":
        info = inbox_api._load_json_file(inbox_api.API_INFO_PATH, {})
        if not isinstance(info, dict) or not info.get("port") or not info.get("token"):
            print("本地 API 尚未启动，请先运行 `agent_inbox.py install-launchd`。", file=sys.stderr)
            return 1
        url = f"http://127.0.0.1:{info['port']}/?token={info['token']}"
        subprocess.run(["open", url], check=False)
        print(f"已在默认浏览器打开独立收件箱（127.0.0.1:{info['port']}）")
        return 0
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
