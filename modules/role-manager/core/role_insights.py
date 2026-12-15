#!/usr/bin/env python3
"""Cross-client role invocation & performance insights engine (pure Python stdlib).

Scans read-only session logs from:
  1. Antigravity (~/.gemini/antigravity/brain/*/.system_generated/logs/transcript.jsonl + conversation_summaries.db)
  2. Claude Code (~/.claude/projects/*/*.jsonl)
  3. Codex (~/.codex/sessions/**/*.jsonl + ~/.codex/archived_sessions/**/*.jsonl)
  4. Role Manager local launch events (~/.role-manager/events.jsonl)

Caches only privacy-safe metadata (timestamps, token counts, matched triggers/role folders)
in ~/.role-manager/insights_cache.json keyed by file mtime & size for fast incremental updates.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

_RUNTIME = str(Path(__file__).resolve().parents[3] / "shared" / "runtime")
if _RUNTIME not in sys.path:
    sys.path.insert(0, _RUNTIME)
import quiet_agy

import role_store

_SHARED_DIR = Path(__file__).resolve().parents[3] / "shared"
if str(_SHARED_DIR) not in sys.path:
    sys.path.insert(0, str(_SHARED_DIR))
import workflow_discovery

CACHE_VERSION = workflow_discovery.CACHE_VERSION
BULK_ROLE_THRESHOLD = workflow_discovery.BULK_ROLE_THRESHOLD

# Extract explicit wake words.
RE_DOUBLE_AT = re.compile(r"@@([\w\-\u4e00-\u9fff]{1,24})")
# Extract core role file references like 06_Agents/<role>/identity.md or <role>/SOUL.md
RE_AGENTS_DIR_PATH = re.compile(
    r"(?:06_Agents|06_外置现役角色|05_归档角色)/([^/\\s\"'`<>|,:;]+)/(?:identity\.md|SOUL\.md|MEMORY\.md|WISH\.md|MILESTONES\.md|TIMELINE\.md|repo-plug\.json|harness-coupling\.md|capabilities\.md|user-profile\.md|slots/|eval/|runtime/|space/)",
    re.IGNORECASE,
)
RE_PROJECT_PM_PATH = re.compile(
    r"/([^/\\s\"'`<>|,:;]+)/_项目经理(?:/|\.md\b)",
    re.IGNORECASE,
)
RE_ROLE_CORE_FILE = re.compile(
    r"/([^/\\s\"'`<>|,:;]+)/(?:identity\.md|SOUL\.md|repo-plug\.json|harness-coupling\.md)\b"
)
RE_EXIT_NONZERO = re.compile(r"Command exited with code ([1-9]\d*)")


def _cache_path() -> Path:
    return role_store.data_dir() / "insights_cache.json"


def _load_cache() -> dict[str, Any]:
    p = _cache_path()
    if not p.exists():
        return {"version": CACHE_VERSION, "files": {}}
    try:
        raw = json.loads(p.read_text(encoding="utf-8"))
        if isinstance(raw, dict) and raw.get("version") == CACHE_VERSION and isinstance(raw.get("files"), dict):
            return raw
    except Exception:
        pass
    return {"version": CACHE_VERSION, "files": {}}


def _save_cache(cache: dict[str, Any]) -> None:
    try:
        _cache_path().write_text(json.dumps(cache, ensure_ascii=False), encoding="utf-8")
    except OSError:
        pass


def _parse_iso_ts(val: Any) -> float:
    if not val:
        return 0.0
    if isinstance(val, (int, float)):
        return float(val)
    s = str(val).strip()
    if not s:
        return 0.0
    try:
        if s.endswith("Z"):
            s = s[:-1] + "+00:00"
        dt = datetime.fromisoformat(s)
        if dt.tzinfo is None:
            return dt.timestamp()
        return dt.astimezone(timezone.utc).timestamp()
    except Exception:
        return 0.0


def _fmt_ts(ts: float) -> str:
    if not ts:
        return ""
    try:
        return datetime.fromtimestamp(ts).strftime("%Y-%m-%d %H:%M")
    except Exception:
        return ""


def _clean_title(text: str, limit: int = 56) -> str:
    s = re.sub(r"<USER_REQUEST>|</USER_REQUEST>|<[^>]+>", " ", str(text or ""))
    s = re.sub(r"\s+", " ", s).strip()
    if len(s) > limit:
        return s[: limit - 1] + "…"
    return s


def _extract_triggers_from_text(text: str) -> list[str]:
    if not text or "@@" not in text:
        return []
    hits = [f"@@{m.group(1)}" for m in RE_DOUBLE_AT.finditer(text)]
    # Deduplicate preserving order
    seen: set[str] = set()
    out: list[str] = []
    for h in hits:
        low = h.lower()
        if low not in seen:
            seen.add(low)
            out.append(h)
    # If a single message lists >= 5 distinct @@triggers, it is likely a registry dump or prompt template
    if len(out) >= 5:
        return []
    return out


def _extract_role_folders_from_text(text: str) -> list[str]:
    if not text:
        return []
    out: list[str] = []
    seen: set[str] = set()
    for rx in (RE_AGENTS_DIR_PATH, RE_PROJECT_PM_PATH, RE_ROLE_CORE_FILE):
        for m in rx.finditer(text):
            folder = m.group(1).strip()
            if not folder or folder.startswith(".") or folder.startswith("_"):
                continue
            if folder in ("templates", "core", "plugin", "docs", "tools", "skills", "role-manager"):
                continue
            if folder not in seen:
                seen.add(folder)
                out.append(folder)
    return out


def _read_ag_titles() -> dict[str, dict[str, Any]]:
    """Read conversation titles & metadata from Antigravity sqlite DB in read-only mode."""
    db_path = Path.home() / ".gemini/antigravity/conversation_summaries.db"
    if not db_path.exists():
        return {}
    meta: dict[str, dict[str, Any]] = {}
    conn = None
    try:
        conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=2.0)
        cur = conn.cursor()
        rows = cur.execute(
            "SELECT conversation_id, title, step_count, last_modified_time FROM conversation_summaries"
        ).fetchall()
        for cid, title, steps, lmt in rows:
            meta[str(cid)] = {
                "title": str(title or ""),
                "step_count": int(steps or 0),
                "ts": _parse_iso_ts(lmt),
            }
    except Exception:
        pass
    finally:
        if conn:
            try:
                conn.close()
            except Exception:
                pass
    return meta


def _parse_antigravity_transcript(fp: Path, conv_id: str, db_meta: dict[str, Any]) -> dict[str, Any]:
    turns = 0
    input_tokens = 0
    cache_read_tokens = 0
    output_tokens = 0
    tool_calls = 0
    tool_errors = 0
    first_ts = 0.0
    last_ts = 0.0
    first_user = ""
    models: dict[str, int] = {}
    triggers: set[str] = set()
    folders: set[str] = set()

    try:
        with fp.open("r", encoding="utf-8", errors="replace") as f:
            for line in f:
                if not line.strip():
                    continue
                try:
                    obj = json.loads(line)
                except Exception:
                    continue
                ts = _parse_iso_ts(obj.get("created_at"))
                if ts:
                    if not first_ts or ts < first_ts:
                        first_ts = ts
                    if ts > last_ts:
                        last_ts = ts

                etype = obj.get("type")
                if etype == "USER_INPUT":
                    turns += 1
                    content = str(obj.get("content") or "")
                    if not first_user and content:
                        first_user = _clean_title(content)
                    for t in _extract_triggers_from_text(content):
                        triggers.add(t)
                    for fld in _extract_role_folders_from_text(content):
                        folders.add(fld)
                elif etype == "PLANNER_RESPONSE":
                    input_tokens += int(obj.get("input_tokens") or 0)
                    cache_read_tokens += int(obj.get("cache_read_tokens") or 0)
                    output_tokens += int(obj.get("output_tokens") or 0)
                    m = str(obj.get("model") or "").strip()
                    if m:
                        models[m] = models.get(m, 0) + 1
                    tcs = obj.get("tool_calls")
                    if isinstance(tcs, list):
                        tool_calls += len(tcs)
                        for tc in tcs:
                            raw_tc = json.dumps(tc, ensure_ascii=False)
                            for fld in _extract_role_folders_from_text(raw_tc):
                                folders.add(fld)
                elif etype == "GENERIC":
                    content = str(obj.get("content") or "")
                    if RE_EXIT_NONZERO.search(content):
                        tool_errors += 1
                    elif '"ok": false' in content or '"error":' in content[:200]:
                        tool_errors += 1
    except OSError:
        pass

    top_model = max(models.items(), key=lambda x: x[1])[0] if models else ""
    final_ts = last_ts or db_meta.get("ts") or fp.stat().st_mtime
    title = db_meta.get("title") or first_user or conv_id[:8]
    return {
        "source": "antigravity",
        "session_id": conv_id,
        "ts": final_ts,
        "first_ts": first_ts or final_ts,
        "title": _clean_title(title),
        "turns": max(turns, 1) if (turns or input_tokens or output_tokens) else 0,
        "input_tokens": input_tokens,
        "cache_read_tokens": cache_read_tokens,
        "output_tokens": output_tokens,
        "tool_calls": tool_calls,
        "tool_errors": tool_errors,
        "model": top_model,
        "triggers": sorted(triggers),
        "folders": sorted(folders),
    }


def _extract_claude_text(content: Any) -> tuple[str, list[str], int, int]:
    """Return (plain_text, tool_arg_blobs, tool_uses, tool_errors)."""
    if isinstance(content, str):
        return content, [], 0, 0
    if not isinstance(content, list):
        return "", [], 0, 0
    texts: list[str] = []
    blobs: list[str] = []
    t_uses = 0
    t_errs = 0
    for block in content:
        if not isinstance(block, dict):
            continue
        btype = block.get("type")
        if btype == "text":
            texts.append(str(block.get("text") or ""))
        elif btype == "tool_use":
            t_uses += 1
            inp = block.get("input")
            if inp is not None:
                blobs.append(json.dumps(inp, ensure_ascii=False))
        elif btype == "tool_result":
            if block.get("is_error") is True:
                t_errs += 1
    return "\n".join(texts), blobs, t_uses, t_errs


def _parse_claude_jsonl(fp: Path) -> dict[str, Any]:
    turns = 0
    input_tokens = 0
    cache_read_tokens = 0
    output_tokens = 0
    tool_calls = 0
    tool_errors = 0
    first_ts = 0.0
    last_ts = 0.0
    first_user = ""
    models: dict[str, int] = {}
    triggers: set[str] = set()
    folders: set[str] = set()

    try:
        with fp.open("r", encoding="utf-8", errors="replace") as f:
            for line in f:
                if not line.strip():
                    continue
                try:
                    obj = json.loads(line)
                except Exception:
                    continue
                ts = _parse_iso_ts(obj.get("timestamp"))
                if ts:
                    if not first_ts or ts < first_ts:
                        first_ts = ts
                    if ts > last_ts:
                        last_ts = ts

                etype = obj.get("type")
                msg = obj.get("message") if isinstance(obj.get("message"), dict) else {}
                if etype == "user":
                    text, _, _, errs = _extract_claude_text(msg.get("content"))
                    tool_errors += errs
                    if text.strip():
                        turns += 1
                        if not first_user:
                            first_user = _clean_title(text)
                        for t in _extract_triggers_from_text(text):
                            triggers.add(t)
                        for fld in _extract_role_folders_from_text(text):
                            folders.add(fld)
                elif etype == "assistant":
                    _, blobs, uses, _ = _extract_claude_text(msg.get("content"))
                    tool_calls += uses
                    for b in blobs:
                        for fld in _extract_role_folders_from_text(b):
                            folders.add(fld)
                    usage = msg.get("usage")
                    if isinstance(usage, dict):
                        input_tokens += int(usage.get("input_tokens") or 0) + int(
                            usage.get("cache_creation_input_tokens") or 0
                        )
                        cache_read_tokens += int(usage.get("cache_read_input_tokens") or 0)
                        output_tokens += int(usage.get("output_tokens") or 0)
                    m = str(msg.get("model") or "").strip()
                    if m:
                        models[m] = models.get(m, 0) + 1
    except OSError:
        pass

    top_model = max(models.items(), key=lambda x: x[1])[0] if models else ""
    final_ts = last_ts or fp.stat().st_mtime
    return {
        "source": "claude",
        "session_id": fp.stem,
        "ts": final_ts,
        "first_ts": first_ts or final_ts,
        "title": first_user or fp.stem[:12],
        "turns": turns,
        "input_tokens": input_tokens,
        "cache_read_tokens": cache_read_tokens,
        "output_tokens": output_tokens,
        "tool_calls": tool_calls,
        "tool_errors": tool_errors,
        "model": top_model,
        "triggers": sorted(triggers),
        "folders": sorted(folders),
    }


def _parse_codex_jsonl(fp: Path) -> dict[str, Any]:
    turns = 0
    input_tokens = 0
    cache_read_tokens = 0
    output_tokens = 0
    tool_calls = 0
    tool_errors = 0
    first_ts = 0.0
    last_ts = 0.0
    first_user = ""
    model = ""
    triggers: set[str] = set()
    folders: set[str] = set()

    try:
        with fp.open("r", encoding="utf-8", errors="replace") as f:
            for line in f:
                if not line.strip():
                    continue
                try:
                    obj = json.loads(line)
                except Exception:
                    continue
                ts = _parse_iso_ts(obj.get("timestamp"))
                if ts:
                    if not first_ts or ts < first_ts:
                        first_ts = ts
                    if ts > last_ts:
                        last_ts = ts

                etype = obj.get("type")
                pl = obj.get("payload") if isinstance(obj.get("payload"), dict) else {}
                pt = pl.get("type")

                if etype == "turn_context" and not model:
                    model = str(pl.get("model") or "").strip()
                elif etype == "event_msg" and pt == "token_count":
                    info = pl.get("info") if isinstance(pl.get("info"), dict) else {}
                    tot = info.get("total_token_usage") if isinstance(info.get("total_token_usage"), dict) else {}
                    if tot:
                        # Codex total_token_usage is cumulative per session; keep latest
                        raw_in = int(tot.get("input_tokens") or 0)
                        cached = int(tot.get("cached_input_tokens") or 0)
                        input_tokens = max(0, raw_in - cached)
                        cache_read_tokens = cached
                        output_tokens = int(tot.get("output_tokens") or 0)
                elif etype == "response_item":
                    if pt == "message" and pl.get("role") == "user":
                        parts = pl.get("content") if isinstance(pl.get("content"), list) else []
                        txts = [
                            str(c.get("text") or "")
                            for c in parts
                            if isinstance(c, dict) and c.get("type") in ("input_text", "text")
                        ]
                        text = "\n".join(txts).strip()
                        if text and not text.startswith("<environment_context>") and not text.startswith("# AGENTS.md"):
                            turns += 1
                            if not first_user:
                                first_user = _clean_title(text)
                            for t in _extract_triggers_from_text(text):
                                triggers.add(t)
                            for fld in _extract_role_folders_from_text(text):
                                folders.add(fld)
                    elif pt in ("custom_tool_call", "function_call"):
                        tool_calls += 1
                        arg_blob = str(pl.get("input") or pl.get("arguments") or "")
                        for fld in _extract_role_folders_from_text(arg_blob):
                            folders.add(fld)
                    elif pt in ("custom_tool_call_output", "function_call_output"):
                        out_blob = str(pl.get("output") or "")
                        if '"exit_code":' in out_blob and '"exit_code":0' not in out_blob and '"exit_code": 0' not in out_blob:
                            tool_errors += 1
                        elif "Process exited with code " in out_blob and "code 0" not in out_blob:
                            tool_errors += 1
    except OSError:
        pass

    final_ts = last_ts or fp.stat().st_mtime
    return {
        "source": "codex",
        "session_id": fp.stem,
        "ts": final_ts,
        "first_ts": first_ts or final_ts,
        "title": first_user or fp.stem[:18],
        "turns": turns,
        "input_tokens": input_tokens,
        "cache_read_tokens": cache_read_tokens,
        "output_tokens": output_tokens,
        "tool_calls": tool_calls,
        "tool_errors": tool_errors,
        "model": model,
        "triggers": sorted(triggers),
        "folders": sorted(folders),
    }


def _scan_all_sessions(force_refresh: bool = False) -> tuple[list[dict[str, Any]], dict[str, int]]:
    """Delegate cross-client incremental scan to shared.workflow_discovery (v3 cache)."""
    return workflow_discovery.scan_all_sessions(force_refresh=force_refresh, cache_path=_cache_path())


def _build_role_matchers(roles: list[dict[str, Any]], aliases: dict[str, str]) -> tuple[dict[str, str], dict[str, str]]:
    """Return (trigger_lower -> role_id, folder_lower -> role_id)."""
    active_ids = {r["id"] for r in roles}
    trig_map: dict[str, str] = {}
    folder_map: dict[str, str] = {}

    for r in roles:
        rid = r["id"]
        folder_map[rid.lower()] = rid
        real_p = Path(r["real_path"])
        if real_p.name != "_项目经理":
            folder_map[real_p.name.lower()] = rid
        elif real_p.parent.name and real_p.parent.name not in ("01_进行中", "03_教学", "04_教学场次", "05_演讲分享"):
            folder_map[real_p.parent.name.lower()] = rid
        trig_map[f"@@{rid}".lower()] = rid
        for t in r.get("triggers") or []:
            tl = str(t).strip().lower()
            if tl:
                trig_map[tl] = rid
                if tl.startswith("@@"):
                    # Also match old folder names if someone used trigger as folder name
                    bare = tl[2:]
                    if len(bare) >= 2 and bare not in folder_map:
                        folder_map[bare] = rid

    # Map historical aliases (e.g. 项目管理专家 -> 项目经理)
    for old_name, new_name in aliases.items():
        if new_name in active_ids:
            folder_map[old_name.lower()] = new_name
            trig_map[f"@@{old_name}".lower()] = new_name

    return trig_map, folder_map


def _fmt_tokens(n: int) -> str:
    if n >= 1_000_000:
        return f"{n / 1_000_000:.1f}M"
    if n >= 1_000:
        return f"{n / 1_000:.1f}K"
    return str(n)


def build_global_review_prompt(report: dict[str, Any]) -> str:
    days = report.get("window_days", 30)
    win_label = f"近 {days} 天" if days else "全部历史"
    s = report.get("summary", {})
    roles = report.get("roles", [])

    top_lines = []
    for r in roles[:8]:
        top_lines.append(
            f"- {r['name']}：调用 {r['calls_window']} 次（AGY {r['by_source']['antigravity']} / Claude {r['by_source']['claude']} / Codex {r['by_source']['codex']}），"
            f"均值 {r['avg_turns']} 轮 · {_fmt_tokens(r['avg_tokens'])} tokens/次 · 缓存命中 {r['cache_hit_rate']}% · "
            f"意见本未闭 {r['wish_open']} 条（待验 {r['wish_pending_verify']}）"
        )
    idle_names = [r["name"] for r in roles if r["calls_window"] == 0]
    wish_hot = [f"{r['name']}（{r['wish_open']}条）" for r in roles if r["wish_open"] > 0]

    return (
        f"请帮我做一次角色体系的定期性能复盘与洞察（统计窗口：{win_label}，数据覆盖 Antigravity、Claude Code、Codex 与角色管理唤醒记录）。\n\n"
        f"## 当前全局统计\n"
        f"- 现役角色：{s.get('active_roles', 0)} 个（活跃 {s.get('used_roles', 0)} 个，{win_label}未调用 {s.get('idle_roles', 0)} 个）\n"
        f"- 窗口内有效调用：{s.get('total_calls', 0)} 次（已过滤 {report.get('sources', {}).get('filtered_bulk_sessions', 0)} 场批量管理会话）\n"
        f"- 总 Token 消耗：{_fmt_tokens(int(s.get('total_tokens', 0)))}\n"
        f"- 意见本未关闭：{s.get('open_wishes', 0)} 条"
        + (f"（集中在：{'、'.join(wish_hot)}）" if wish_hot else "（目前均未开启或为空）")
        + "\n\n## 高频与重点角色数据\n"
        + ("\n".join(top_lines) if top_lines else "- 暂无有效调用记录")
        + (f"\n\n## {win_label}零调用角色\n- {'、'.join(idle_names)}" if idle_names else "")
        + "\n\n## 本次复盘输出要求\n"
        "1. 指出高频主力角色是否存在单次开销偏高、轮数偏多、工具报错偏多或缺少 `eval/` 测试包的问题。\n"
        "2. 对长期零调用的专家和项目角色逐一给出建议：保留观察、合并触发词，还是移入归档。\n"
        "3. 结合各角色现有的 `WISH.md` 和 `identity.md`（按需只读），列出最多 3 条最值得马上改的「变量层」优化建议（改前 → 改后对比）。\n"
        "4. 严格遵守 Role Designer v2 边界：先给诊断和修改方案等我确认，绝不自行改动常量或静默改文件。"
    )


def build_role_review_prompt(role_item: dict[str, Any], days: int = 30) -> str:
    win_label = f"近 {days} 天" if days else "全部历史"
    recent = role_item.get("recent_sessions") or []
    sess_lines = [
        f"- [{s['source']}] {s['time']} · {s['title']}（{s['turns']} 轮，{_fmt_tokens(s['tokens'])} tokens）"
        for s in recent[:5]
    ]
    documents = "identity.md、SOUL.md 及可用的 WISH.md、MEMORY.md"
    if role_item.get("org_tier") == "partner":
        documents = "工作区根目录已有的 AGENTS.md、SOUL.md、USER.md、MEMORY.md（只读）"
    elif role_item.get("org_tier") == "plugin":
        documents = f"出厂设定（只读）`{role_item['persona_file']}` 和本机个人定制 `{role_item['override_file']}`（如有）"
    return (
        f"请对角色「{role_item['name']}」（路径：`{role_item['real_path']}`）做一次专项性能复盘（统计窗口：{win_label}）。\n\n"
        f"## 量化表现\n"
        f"- 调用频次：{win_label} {role_item['calls_window']} 次（近 7 天 {role_item['calls_7d']} 次，历史累计 {role_item['calls_total']} 次；"
        f"AGY {role_item['by_source']['antigravity']} / Claude {role_item['by_source']['claude']} / Codex {role_item['by_source']['codex']}）\n"
        f"- 效率与成本：平均 {role_item['avg_turns']} 轮/次，平均 {_fmt_tokens(role_item['avg_tokens'])} tokens/次，缓存命中率 {role_item['cache_hit_rate']}%，工具报错率 {role_item['tool_error_rate']}%\n"
        f"- 维护状态：意见本未闭 {role_item['wish_open']} 条 / 待验证 {role_item['wish_pending_verify']} 条；"
        f"MEMORY.md {role_item['memory_kb']} KB；eval 测试包：{'已建立' if role_item['has_eval'] else '未建立'}\n\n"
        f"## 最近关联会话\n"
        + ("\n".join(sess_lines) if sess_lines else "- 暂无关联会话")
        + "\n\n## 请按下面 3 步输出复盘建议\n"
        f"1. 读取{documents}，核对角色设定与实际消耗/报错是否匹配。\n"
        "2. 指出 1–3 个具体可改的变量项（例如开工读取过胖导致 Token 偏高、缺少高频单行命令、示例过时或意见本未收口），给出「改前 → 改后」对比。\n"
        "3. 附 2 道针对性新窗验货题。先输出方案等我拍板，不直接修改文件。"
    )


def compute_insights(days: int = 30, force_refresh: bool = False) -> dict[str, Any]:
    """Compute cross-client invocation frequency and performance metrics for all active roles."""
    t0 = time.monotonic()
    roles_data = role_store.list_roles()
    active_roles = roles_data.get("roles") or []
    aliases = role_store.load_aliases()
    trig_map, folder_map = _build_role_matchers(active_roles, aliases)

    now_ts = time.time()
    cutoff_window = (now_ts - days * 86400) if days and days > 0 else 0.0
    cutoff_7d = now_ts - 7 * 86400
    cutoff_30d = now_ts - 30 * 86400

    sessions, scanned_counts = _scan_all_sessions(force_refresh=force_refresh)
    events = role_store.load_events()

    # Per-role accumulators
    acc: dict[str, dict[str, Any]] = {}
    for r in active_roles:
        acc[r["id"]] = {
            "role": r,
            "calls_total": 0,
            "calls_window": 0,
            "calls_7d": 0,
            "calls_30d": 0,
            "by_source": {"antigravity": 0, "claude": 0, "codex": 0, "role_manager": 0},
            "last_ts": 0.0,
            "turns_sum": 0,
            "input_tokens": 0,
            "cache_read_tokens": 0,
            "output_tokens": 0,
            "tool_calls": 0,
            "tool_errors": 0,
            "sessions": [],
            "ag_timestamps": [],
        }

    filtered_bulk = 0
    matched_by_source = {"antigravity": 0, "claude": 0, "codex": 0, "role_manager": 0}

    for sess in sessions:
        matched_ids: set[str] = set()
        for t in sess.get("triggers") or []:
            rid = trig_map.get(str(t).lower())
            if rid:
                matched_ids.add(rid)
        for fld in sess.get("folders") or []:
            rid = folder_map.get(str(fld).lower())
            if rid:
                matched_ids.add(rid)

        if not matched_ids:
            continue
        if len(matched_ids) >= BULK_ROLE_THRESHOLD:
            filtered_bulk += 1
            continue

        ts = float(sess.get("ts") or 0.0)
        src = str(sess.get("source") or "antigravity")
        in_window = ts >= cutoff_window
        if in_window and src in matched_by_source:
            matched_by_source[src] += 1

        sess_tokens = (
            int(sess.get("input_tokens") or 0)
            + int(sess.get("cache_read_tokens") or 0)
            + int(sess.get("output_tokens") or 0)
        )

        for rid in matched_ids:
            slot = acc.get(rid)
            if not slot:
                continue
            slot["calls_total"] += 1
            if ts > slot["last_ts"]:
                slot["last_ts"] = ts
            if ts >= cutoff_7d:
                slot["calls_7d"] += 1
            if ts >= cutoff_30d:
                slot["calls_30d"] += 1
            if src == "antigravity":
                slot["ag_timestamps"].append(ts)

            if in_window:
                slot["calls_window"] += 1
                if src in slot["by_source"]:
                    slot["by_source"][src] += 1
                slot["turns_sum"] += int(sess.get("turns") or 0)
                slot["input_tokens"] += int(sess.get("input_tokens") or 0)
                slot["cache_read_tokens"] += int(sess.get("cache_read_tokens") or 0)
                slot["output_tokens"] += int(sess.get("output_tokens") or 0)
                slot["tool_calls"] += int(sess.get("tool_calls") or 0)
                slot["tool_errors"] += int(sess.get("tool_errors") or 0)
                slot["sessions"].append(
                    {
                        "source": src,
                        "session_id": sess.get("session_id", ""),
                        "ts": ts,
                        "time": _fmt_ts(ts),
                        "title": sess.get("title", ""),
                        "turns": int(sess.get("turns") or 0),
                        "tokens": sess_tokens,
                        "model": sess.get("model", ""),
                    }
                )

    # Merge explicit Role Manager launch events (dedupe if an Antigravity session exists within 180s)
    for ev in events:
        etype = str(ev.get("type") or "")
        if etype not in ("wake_role", "eval_role", "review_role"):
            continue
        raw_rid = str(ev.get("role_id") or "")
        rid = aliases.get(raw_rid, raw_rid)
        slot = acc.get(rid)
        if not slot:
            continue
        ts = _parse_iso_ts(ev.get("ts"))
        if any(abs(ts - ag_ts) <= 180 for ag_ts in slot["ag_timestamps"]):
            continue
        slot["calls_total"] += 1
        if ts > slot["last_ts"]:
            slot["last_ts"] = ts
        if ts >= cutoff_7d:
            slot["calls_7d"] += 1
        if ts >= cutoff_30d:
            slot["calls_30d"] += 1
        if ts >= cutoff_window:
            slot["calls_window"] += 1
            slot["by_source"]["role_manager"] += 1
            matched_by_source["role_manager"] += 1
            label_map = {"wake_role": "面板开始对话", "eval_role": "面板发起测试", "review_role": "面板发起复盘"}
            slot["sessions"].append(
                {
                    "source": "role_manager",
                    "session_id": "",
                    "ts": ts,
                    "time": _fmt_ts(ts),
                    "title": label_map.get(etype, etype),
                    "turns": 1,
                    "tokens": 0,
                    "model": "",
                }
            )

    role_items: list[dict[str, Any]] = []
    for rid, slot in acc.items():
        r = slot["role"]
        cw = slot["calls_window"]
        tot_tok = slot["input_tokens"] + slot["cache_read_tokens"] + slot["output_tokens"]
        in_all = slot["input_tokens"] + slot["cache_read_tokens"]
        cache_rate = round((slot["cache_read_tokens"] / in_all) * 100, 1) if in_all > 0 else 0.0
        err_rate = round((slot["tool_errors"] / slot["tool_calls"]) * 100, 1) if slot["tool_calls"] > 0 else 0.0
        avg_turns = round(slot["turns_sum"] / cw, 1) if cw > 0 else 0.0
        avg_tokens = round(tot_tok / cw) if cw > 0 else 0
        idle_days = int((now_ts - slot["last_ts"]) // 86400) if slot["last_ts"] > 0 else None

        wish = r.get("wish") or {"open": 0, "pending_verify": 0, "total": 0}
        has_eval = bool((r.get("components") or {}).get("eval"))
        mem_kb = float(r.get("memory_kb") or 0.0)
        mem_pct = float(r.get("memory_pct") or 0.0)

        tags: list[dict[str, str]] = []
        needs_attention = False
        if cw == 0:
            tags.append({"label": f"{days}天未用" if days else "暂无调用", "tone": "muted"})
            needs_attention = True
        elif cw >= 5:
            tags.append({"label": "高频主力", "tone": "blue"})
        if wish.get("open", 0) >= 2 or wish.get("pending_verify", 0) >= 5:
            tags.append({"label": f"意见待处理({wish.get('open', 0)})", "tone": "warn"})
            needs_attention = True
        if mem_pct > 100:
            tags.append({"label": "记忆超限", "tone": "warn"})
            needs_attention = True
        if cw >= 3 and err_rate >= 15.0:
            tags.append({"label": f"报错偏高({err_rate}%)", "tone": "warn"})
            needs_attention = True
        if cw >= 3 and not has_eval:
            tags.append({"label": "缺测试包", "tone": "info"})

        recent_sorted = sorted(slot["sessions"], key=lambda x: x["ts"], reverse=True)[:5]

        item = {
            "id": rid,
            "name": r["name"],
            "kind": r["kind"],
            "org_tier": r["org_tier"],
            "persona_file": r.get("persona_file", ""),
            "override_file": r["override_file"],
            "kind_label": r["kind_label"],
            "real_path": r["real_path"],
            "avatar_data": r.get("avatar_data", ""),
            "triggers": r.get("triggers") or [],
            "summary": r.get("summary") or "",
            "calls_total": slot["calls_total"],
            "calls_window": cw,
            "calls_7d": slot["calls_7d"],
            "calls_30d": slot["calls_30d"],
            "by_source": slot["by_source"],
            "last_used_at": _fmt_ts(slot["last_ts"]),
            "last_ts": slot["last_ts"],
            "idle_days": idle_days,
            "avg_turns": avg_turns,
            "avg_tokens": avg_tokens,
            "total_tokens": tot_tok,
            "cache_hit_rate": cache_rate,
            "tool_calls": slot["tool_calls"],
            "tool_errors": slot["tool_errors"],
            "tool_error_rate": err_rate,
            "wish_open": int(wish.get("open", 0)),
            "wish_pending_verify": int(wish.get("pending_verify", 0)),
            "wish_total": int(wish.get("total", 0)),
            "has_eval": has_eval,
            "memory_kb": mem_kb,
            "memory_pct": mem_pct,
            "status_tags": tags,
            "needs_attention": needs_attention,
            "recent_sessions": recent_sorted,
        }
        item["review_prompt"] = build_role_review_prompt(item, days=days)
        role_items.append(item)

    role_items.sort(key=lambda x: (-x["calls_window"], -x["calls_total"], -x["last_ts"], x["name"]))

    summary = {
        "active_roles": len(role_items),
        "used_roles": sum(1 for x in role_items if x["calls_window"] > 0),
        "idle_roles": sum(1 for x in role_items if x["calls_window"] == 0),
        "total_calls": sum(x["calls_window"] for x in role_items),
        "total_tokens": sum(x["total_tokens"] for x in role_items),
        "open_wishes": sum(x["wish_open"] for x in role_items),
        "attention_count": sum(1 for x in role_items if x["needs_attention"]),
    }

    report: dict[str, Any] = {
        "ok": True,
        "window_days": days,
        "generated_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "scan_ms": round((time.monotonic() - t0) * 1000, 1),
        "sources": {
            "scanned": scanned_counts,
            "matched": matched_by_source,
            "filtered_bulk_sessions": filtered_bulk,
        },
        "summary": summary,
        "roles": role_items,
    }
    report["review_prompt_global"] = build_global_review_prompt(report)
    return report


# ---------------------------------------------------------------------------
# Phase 2: Workflow Discovery (local-first stats) & on-demand Agent 基座 cards
# ---------------------------------------------------------------------------

def _discovery_cards_path() -> Path:
    return role_store.data_dir() / "discovery_cards.json"


def load_saved_recommendations() -> dict[str, Any] | None:
    p = _discovery_cards_path()
    if not p.is_file():
        return None
    try:
        raw = json.loads(p.read_text(encoding="utf-8"))
        if isinstance(raw, dict) and raw.get("ok") and isinstance(raw.get("recommended_roles"), list):
            return raw
    except Exception:
        pass
    return None


def _save_recommendations(data: dict[str, Any]) -> None:
    try:
        p = _discovery_cards_path()
        p.parent.mkdir(parents=True, exist_ok=True)
        tmp = p.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(p)
    except OSError:
        pass


def _find_agy_bin() -> str:
    for cand in (
        str(Path.home() / ".local" / "bin" / "agy"),
        "/usr/local/bin/agy",
        "/opt/homebrew/bin/agy",
        shutil.which("agy") or "",
    ):
        if cand and Path(cand).is_file():
            return cand
    return ""


def scan_workflow_discovery(days: int = 60, force_refresh: bool = False) -> dict[str, Any]:
    """Pure local deterministic scan: zero model calls, returns stats & clusters in milliseconds."""
    roles_data = role_store.list_roles()
    active_roles = roles_data.get("roles") or []
    aliases = role_store.load_aliases()
    analysis = workflow_discovery.analyze_workflows(
        days=days,
        roles=active_roles,
        aliases=aliases,
        force_refresh=force_refresh,
        cache_path=_cache_path(),
    )
    saved = load_saved_recommendations()
    # Strip verbose full installed_skills payload for lightweight UI transport
    out = {k: v for k, v in analysis.items() if k not in ("installed_skills", "skill_stats")}
    out["saved_recommendations"] = saved
    out["has_saved_recommendations"] = bool(saved and saved.get("recommended_roles"))
    out["agy_available"] = bool(_find_agy_bin())
    out["evidence_bytes"] = len(json.dumps(analysis.get("evidence_pack") or {}, ensure_ascii=False).encode("utf-8"))
    return out


def synthesize_workflow_recommendations(
    days: int = 60,
    force_refresh: bool = False,
    raw_output: str = "",
) -> dict[str, Any]:
    """On-demand synthesis via Agent 基座 (only invoked when user explicitly clicks the button)."""
    roles_data = role_store.list_roles()
    active_roles = roles_data.get("roles") or []
    aliases = role_store.load_aliases()
    analysis = workflow_discovery.analyze_workflows(
        days=days,
        roles=active_roles,
        aliases=aliases,
        force_refresh=force_refresh,
        cache_path=_cache_path(),
    )
    evidence_pack = analysis.get("evidence_pack") or {}
    prompt = workflow_discovery.build_recommendation_prompt(evidence_pack)

    model_text = str(raw_output or "").strip()
    if not model_text:
        agy_bin = _find_agy_bin()
        if not agy_bin:
            return {
                "ok": False,
                "error": "未检测到本机 Agent 基座 CLI（agy），可先参考左侧本地聚类直接创建角色，或复制提示词在对话中生成。",
                "fallback_prompt": prompt,
                "evidence_pack": evidence_pack,
            }
        try:
            proc = quiet_agy.run(
                [agy_bin, "--output-format", "json", "--print-timeout", "75s", "-p", prompt],
                timeout=90,
            )
            model_text = (proc.stdout or "").strip()
            if not model_text:
                err_msg = (proc.stderr or "").strip()[:240] or f"退出码 {proc.returncode}"
                return {
                    "ok": False,
                    "error": f"Agent 基座未返回内容（{err_msg}），可直接用本地聚类建角或重试。",
                    "fallback_prompt": prompt,
                }
        except subprocess.TimeoutExpired:
            return {
                "ok": False,
                "error": "调用 Agent 基座超时，请稍后重试或直接按本地工作流聚类建角。",
                "fallback_prompt": prompt,
            }
        except Exception as exc:
            return {
                "ok": False,
                "error": f"调用 Agent 基座失败：{exc}",
                "fallback_prompt": prompt,
            }

    parsed = workflow_discovery.parse_recommendation_response(model_text, analysis)
    if not parsed.get("ok"):
        parsed["fallback_prompt"] = prompt
        return parsed

    _save_recommendations(parsed)
    return parsed
