#!/usr/bin/env python3
"""Day Open/Close briefing consolidation, multi-period session insights, and Harness board issue pusher."""

from __future__ import annotations

import difflib
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import time
import urllib.request
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

_RUNTIME = str(Path(__file__).resolve().parents[3] / "shared" / "runtime")
if _RUNTIME not in sys.path:
    sys.path.insert(0, _RUNTIME)
import quiet_agy

import hub_store

BEIJING_TZ = timezone(timedelta(hours=8))

DAY_ROUTINE_KEYWORDS = (
    "day open",
    "day close",
    "晨间开工",
    "傍晚收工",
    "早盘",
    "晚盘",
    "每日交接",
    "今日工作意图",
    "今日意图",
    "每日自动接续",
    "daily brief",
)


def is_day_routine_session(conv: dict[str, Any]) -> bool:
    """Detect whether a conversation is an automated Day Open / Day Close routine session."""
    title = str(conv.get("title") or "").lower()
    summary = str(conv.get("summary") or "").lower()
    origin = str(conv.get("origin_topic") or "").lower()
    tags = [str(t).lower() for t in (conv.get("tags") or [])]
    hay = f"{title} {summary} {origin} {' '.join(tags)}"
    return any(kw in hay for kw in DAY_ROUTINE_KEYWORDS)


def _workspace_paths() -> tuple[Path, Path, Path]:
    cfg = hub_store.load_config()
    ws = Path(cfg["profile"].get("workspace_root", "")).expanduser()
    focus_dir = ws / cfg["profile"].get("focus_dir", "00_专注区")
    handover_dir = focus_dir / "每日交接"
    return ws, focus_dir, handover_dir


def _extract_bullets(text: str, limit: int = 8) -> list[str]:
    out: list[str] = []
    for line in text.splitlines():
        s = line.strip()
        if not s:
            continue
        m = re.match(r"^[-*]\s*(?:\[\s\]\s*)?(.+)$", s)
        if not m:
            continue
        item = re.sub(r"\*\*([^*]+)\*\*", r"\1", m.group(1)).strip()
        item = re.sub(r"`([^`]+)`", r"\1", item)
        if len(item) >= 4 and not item.startswith("---"):
            out.append(item[:110])
            if len(out) >= limit:
                break
    return out


def logical_date_str(dt: datetime | None = None) -> str:
    """Logical work day boundary at 06:00 Beijing time."""
    cur = dt or datetime.now(BEIJING_TZ)
    return (cur - timedelta(hours=6)).strftime("%Y-%m-%d")


def _no_proxy_opener():
    return urllib.request.build_opener(urllib.request.ProxyHandler({}))


def _read_tiny_inbox_api() -> dict[str, Any] | None:
    p = Path.home() / ".agent-inbox/api.json"
    if not p.exists():
        return None
    try:
        info = json.loads(p.read_text(encoding="utf-8"))
        if info.get("port") and info.get("token"):
            return info
    except Exception:
        pass
    return None


def _fetch_tiny_inbox_todos_with_status() -> tuple[list[dict[str, Any]], bool]:
    """Read live todos from local Tiny Inbox API (non-blocking, returns (todos, online))."""
    info = _read_tiny_inbox_api()
    if not info:
        return [], False
    try:
        req = urllib.request.Request(
            f"http://127.0.0.1:{info['port']}/api/today?period=week",
            headers={"X-Inbox-Token": str(info["token"])},
        )
        data = json.loads(_no_proxy_opener().open(req, timeout=4).read())
        out: list[dict[str, Any]] = []
        for t in data.get("todos") or []:
            uid = str(t.get("uid") or "")
            title = str(t.get("title") or t.get("task") or t.get("text") or "").strip()
            if not uid or not title:
                continue
            sender_raw = t.get("sender")
            if isinstance(sender_raw, dict):
                sender = str(sender_raw.get("name") or sender_raw.get("display_name") or "").strip()
            else:
                sender = str(sender_raw or "").strip()
            thread = str(t.get("thread_title") or "").strip()
            ctx_parts = [x for x in (thread, sender) if x]
            out.append(
                {
                    "uid": uid,
                    "title": title[:120],
                    "context": " · ".join(ctx_parts) if ctx_parts else "收件箱",
                    "done": bool(t.get("done")),
                    "source": "tiny-inbox",
                }
            )
        return out, True
    except Exception:
        return [], False


def fetch_tiny_inbox_todos() -> list[dict[str, Any]]:
    """Read live todos from local Tiny Inbox API (non-blocking, empty list if offline)."""
    todos, _ = _fetch_tiny_inbox_todos_with_status()
    return todos


def toggle_tiny_inbox_todo(uid: str, done: bool) -> dict[str, Any]:
    """Sync todo done state back to local Tiny Inbox API."""
    info = _read_tiny_inbox_api()
    if not info:
        return {"ok": False, "error": "未检测到运行中的 Tiny Inbox"}
    try:
        req = urllib.request.Request(
            f"http://127.0.0.1:{info['port']}/api/todos/done",
            data=json.dumps({"uids": [uid], "done": bool(done)}).encode("utf-8"),
            headers={"X-Inbox-Token": str(info["token"]), "Content-Type": "application/json"},
            method="POST",
        )
        res = json.loads(_no_proxy_opener().open(req, timeout=5).read())
        return {"ok": bool(res.get("ok", True)), "result": res}
    except Exception as e:
        return {"ok": False, "error": str(e)}


def _parse_handoff_entry(cleaned: str, source_name: str, section: str, today_iso: str) -> dict[str, Any]:
    """Parse raw markdown bullet into structured project/handoff item with urgency signal."""
    name = cleaned
    next_action = ""
    active_date = ""
    kind = "handoff"

    # Match project table style: 项目名（推进中｜最近活跃：2026-12-08）：下一步动作
    m_proj = re.match(
        r"^(.+?)[（(]([^）)]+)[）)]\s*[：:]\s*(.+)$",
        cleaned,
    )
    if m_proj:
        name = m_proj.group(1).strip()
        meta_part = m_proj.group(2).strip()
        next_action = m_proj.group(3).strip()
        kind = "project"
        m_dt = re.search(r"(\d{4}-\d{2}-\d{2}|\d{2}-\d{2})", meta_part)
        if m_dt:
            active_date = m_dt.group(1)
    else:
        m_colon = re.match(r"^([^：:]{2,26})[：:]\s*(.+)$", cleaned)
        if m_colon:
            name = m_colon.group(1).strip()
            next_action = m_colon.group(2).strip()

    today_md = today_iso[5:]  # MM-DD
    today_slash = today_md.replace("-", "/")
    hay = f"{name} {next_action}"
    has_today = any(tok in hay for tok in (today_iso, today_md, today_slash, "今天", "今日"))
    m_time = re.search(r"\b(\d{1,2}:\d{2})\b", hay)
    time_hint = ""
    if has_today and m_time:
        time_hint = f"今天 {m_time.group(1)}"
    elif has_today:
        time_hint = "今天"

    return {
        "title": cleaned[:100],
        "name": name[:48],
        "next_action": next_action[:110],
        "active_date": active_date,
        "kind": kind,
        "is_today_urgent": bool(has_today),
        "time_hint": time_hint,
        "section": section,
        "source": source_name,
    }


def _scan_handoffs() -> list[dict[str, Any]]:
    """Scan recent handoff / project files in 00_专注区, skipping chat/commit/file noise sections."""
    _, focus_dir, handover_dir = _workspace_paths()
    items: list[dict[str, Any]] = []
    seen: set[str] = set()
    cutoff = time.time() - 5 * 86400
    today_iso = logical_date_str()

    # Sections in daily brief files that are pure raw stream noise, not actionable handoffs
    NOISE_SECTION_KWS = (
        "飞书工作群",
        "微信",
        "代码仓库",
        "坚果云",
        "苹果日历",
        "其他近期会话",
        "重点关注微信群",
        "左侧栏",
    )

    candidates: list[Path] = []
    if focus_dir.exists():
        for p in focus_dir.glob("*.md"):
            if p.stat().st_mtime >= cutoff and any(
                k in p.name.lower() for k in ("handoff", "交接", "待讨论", "待办", "备忘")
            ):
                candidates.append(p)
    if handover_dir.exists():
        candidates.extend(
            sorted(handover_dir.glob("*.md"), key=lambda x: x.stat().st_mtime, reverse=True)[:2]
        )

    for fp in candidates:
        try:
            text = fp.read_text(encoding="utf-8", errors="ignore")
        except OSError:
            continue
        section = ""
        for line in text.splitlines():
            s = line.strip()
            if not s:
                continue
            if s.startswith("#"):
                section = s.lstrip("#").strip()
                continue
            if any(nk in section for nk in NOISE_SECTION_KWS):
                continue
            if not re.match(r"^[-*]\s+", s):
                continue
            # Skip already checked items
            if re.match(r"^[-*]\s*\[[xX]\]", s):
                continue
            cleaned = re.sub(r"^[-*]\s*(?:\[\s\]\s*)?", "", s)
            cleaned = re.sub(r"\*\*([^*]+)\*\*", r"\1", cleaned)
            cleaned = re.sub(r"`([^`]+)`", r"\1", cleaned).strip()
            if len(cleaned) < 5:
                continue
            # Skip raw chat log lines like "群名 [12-10 20:02] — ..."
            if re.search(r"\[\d{2}-\d{2}\s+\d{2}:\d{2}\]\s*[—–-]", cleaned):
                continue
            if not any(kw in cleaned.lower() for kw in ("handoff", "今天", "今日", "明天", "待", "确认", "交接", "推进", "跟进")):
                continue
            entry = _parse_handoff_entry(cleaned, fp.name, section, today_iso)
            dedup_key = entry["name"].lower()
            if dedup_key in seen:
                continue
            seen.add(dedup_key)
            items.append(entry)
            if len(items) >= 10:
                break

    # Sort: today urgent items first, then most recently active date
    items.sort(key=lambda x: (not x["is_today_urgent"], x["active_date"] == "", -(int(x["active_date"].replace("-", "")) if re.match(r"^\d{4}-\d{2}-\d{2}$", x["active_date"]) else 0)))
    return items[:6]


def _scan_yesterday_sessions() -> list[dict[str, Any]]:
    """Find non-routine sessions strictly from yesterday that likely still need follow-up."""
    yest_d = logical_date_str(datetime.now(BEIJING_TZ) - timedelta(days=1))
    scanned = _scan_local_transcripts(days=3)

    # Load saved titles from session_meta for cleaner display
    meta_map: dict[str, dict[str, str]] = {}
    try:
        hub_store.init_db()
        with hub_store.connect() as conn:
            for r in conn.execute("SELECT conversation_id, suggested_title, project_label FROM session_meta").fetchall():
                meta_map[r["conversation_id"]] = {
                    "suggested_title": r["suggested_title"] or "",
                    "project_label": r["project_label"] or "",
                }
    except Exception:
        pass

    SYSTEM_ROLE_PREFIXES = (
        "你是用户的 ai 伙伴",
        "你是用户的ai伙伴",
        "你是",
        "执行自动巡检",
        "定时巡检",
    )

    out: list[dict[str, Any]] = []
    for s in scanned:
        if s["is_routine"]:
            continue
        # Strictly yesterday only — never mix today's active chats into "yesterday's leftovers"
        if s["date"] != yest_d:
            continue
        if s["turns"] < 2:
            continue
        origin_low = str(s.get("origin") or "").strip().lower()
        latest_low = str(s.get("latest") or "").strip().lower()
        if any(origin_low.startswith(p) for p in SYSTEM_ROLE_PREFIXES):
            continue
        if "巡检机制" in latest_low or (s["turns"] >= 40 and "每 2 小时" in latest_low):
            continue

        meta = meta_map.get(s["id"], {})
        display_title = meta.get("suggested_title") or s["origin"]
        proj = meta.get("project_label") or s["project"]
        out.append(
            {
                "id": s["id"],
                "date": s["date"],
                "project": proj,
                "title": display_title,
                "origin": s["origin"],
                "latest": s["latest"],
                "turns": s["turns"],
            }
        )
        if len(out) >= 5:
            break
    return out


def _dedup_carryovers(carryovers: list[dict[str, Any]], inbox_todos: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Remove local carryovers that duplicate an existing Tiny Inbox todo."""
    inbox_titles = [re.sub(r"\s+", "", str(t.get("title") or "")).lower() for t in inbox_todos if t.get("title")]
    out: list[dict[str, Any]] = []
    for c in carryovers:
        ct = re.sub(r"\s+", "", str(c.get("title") or "")).lower()
        # Check if an inbox todo title is contained in the carryover or vice versa (for titles >= 6 chars)
        dup = False
        for it in inbox_titles:
            if len(it) >= 6 and (it in ct or ct in it):
                dup = True
                break
        if not dup:
            out.append(c)
    return out


def build_today_brief() -> dict[str, Any]:
    """Build a prioritized, scannable daily brief: focus -> actions -> yesterday context."""
    ws, focus_dir, handover_dir = _workspace_paths()
    latest_open: dict[str, Any] | None = None
    latest_close: dict[str, Any] | None = None

    if handover_dir.exists():
        files = sorted(handover_dir.glob("*.md"), key=lambda p: p.stat().st_mtime, reverse=True)
        for fp in files:
            name = fp.name
            content = fp.read_text(encoding="utf-8", errors="ignore")
            mtime = datetime.fromtimestamp(fp.stat().st_mtime, BEIJING_TZ).strftime("%m-%d %H:%M")
            entry = {
                "file": name,
                "path": str(fp),
                "updated_at": mtime,
                "highlights": _extract_bullets(content, 5),
                "preview": hub_store._clean_snippet(content, 200),
            }
            if ("open" in name.lower() or "早盘" in name or "晨间开工" in name) and latest_open is None:
                latest_open = entry
            elif ("close" in name.lower() or "晚盘" in name or "傍晚收工" in name) and latest_close is None:
                latest_close = entry
            if latest_open and latest_close:
                break

    sync_res = sync_carryovers_deep()
    raw_carryovers = hub_store.list_carryovers(include_done=True)
    inbox_todos, tiny_inbox_online = _fetch_tiny_inbox_todos_with_status()
    carryovers = _dedup_carryovers(raw_carryovers, inbox_todos)
    handoffs = _scan_handoffs()
    recent_sessions = _scan_yesterday_sessions()

    open_local = [c for c in carryovers if not c.get("done")]
    open_inbox = [t for t in inbox_todos if not t.get("done")]

    # Build Layer 1: Focus items (max 3 highest-priority items for today)
    focus_items: list[dict[str, Any]] = []
    for idx, h in enumerate(handoffs):
        if h.get("is_today_urgent"):
            focus_items.append(
                {
                    "type": "handoff",
                    "idx": idx,
                    "badge": h.get("time_hint") or "今日节点",
                    "title": h.get("name") or h.get("title"),
                    "detail": h.get("next_action") or "",
                    "source": h.get("source") or "",
                    "key": f"{h.get('source', '')}::{h.get('title', '')}",
                }
            )
            if len(focus_items) >= 2:
                break
    for t in open_inbox:
        if len(focus_items) >= 3:
            break
        focus_items.append(
            {
                "type": "inbox",
                "id": t["uid"],
                "badge": "收件箱待办",
                "title": t["title"],
                "detail": t.get("context") or "",
                "key": f"inbox::{t['uid']}",
            }
        )
    for c in open_local:
        if len(focus_items) >= 3:
            break
        focus_items.append(
            {
                "type": "carryover",
                "id": c["id"],
                "badge": "今日待办",
                "title": c["title"],
                "detail": c.get("context") or "",
                "key": f"carry::{c['id']}",
            }
        )

    # Keep concise summary_lines for backward compatibility
    summary_lines: list[str] = []
    if focus_items:
        summary_lines.append(f"今日焦点 {len(focus_items)} 项，首要关注「{focus_items[0]['title'][:24]}」。")
    if open_inbox or open_local:
        summary_lines.append(f"待办共 {len(open_inbox) + len(open_local)} 项未完成。")
    if recent_sessions:
        summary_lines.append(f"昨天有 {len(recent_sessions)} 个未收尾对话可接续。")

    return {
        "date": logical_date_str(),
        "focus_items": focus_items,
        "summary_lines": summary_lines,
        "inbox_todos": inbox_todos,
        "tiny_inbox_online": tiny_inbox_online,
        "handoffs": handoffs,
        "recent_sessions": recent_sessions,
        "latest_open": latest_open,
        "latest_close": latest_close,
        "carryovers": carryovers,
        "sync": sync_res,
        "counts": hub_store.get_counts(),
    }


def sync_carryovers_deep() -> dict[str, Any]:
    """Sync unchecked tasks from 00_专注区/每日交接/, _本周.md, and inbox-todos.md."""
    hub_store.init_db()
    _, focus_dir, handover_dir = _workspace_paths()
    candidates: list[Path] = []

    if handover_dir.exists():
        latest_handovers = sorted(
            handover_dir.glob("*.md"),
            key=lambda p: p.stat().st_mtime,
            reverse=True,
        )[:2]
        candidates.extend(latest_handovers)

    # inbox-todos.md 由 Tiny Inbox API 实时直连，不再重复导入本地待办表
    week_file = focus_dir / "_本周.md"
    if week_file.exists():
        candidates.append(week_file)

    existing_titles: set[str] = hub_store.list_dismissed_carryover_titles()
    with hub_store.connect() as conn:
        for r in conn.execute("SELECT title FROM carryovers").fetchall():
            existing_titles.add(r["title"].strip())

    imported = 0
    scanned: list[str] = []
    checkbox_re = re.compile(r"^\s*[-*]\s*\[\s\]\s+(.+?)\s*$")
    for fp in candidates:
        scanned.append(fp.name)
        try:
            lines = fp.read_text(encoding="utf-8", errors="ignore").splitlines()
        except OSError:
            continue
        section = ""
        for line in lines:
            if line.startswith("#"):
                section = line.lstrip("#").strip()
                continue
            m = checkbox_re.match(line)
            if not m:
                continue
            item = re.sub(r"\*\*([^*]+)\*\*", r"\1", m.group(1)).strip()
            item = re.sub(r"`([^`]+)`", r"\1", item)
            title = item[:120].strip()
            if len(title) < 3 or title in existing_titles:
                continue
            hub_store.add_carryover(
                title=title,
                context=f"来源：{fp.name}" + (f" · {section}" if section else ""),
                source_file=fp.name,
            )
            existing_titles.add(title)
            imported += 1
            if imported >= 12:
                break
        if imported >= 12:
            break
    return {"imported": imported, "scanned": scanned}


def trigger_collector(mode: str = "open") -> dict[str, Any]:
    """Run workspace daily_brief_collector.py to refresh Day Open / Day Close files."""
    ws, _, _ = _workspace_paths()
    script = ws / "06_Agents/Harness产品经理/scripts/daily_brief_collector.py"
    if not script.exists():
        return {"ok": False, "error": f"未找到采集脚本：{script}"}
    m = "close" if mode == "close" else "open"
    try:
        proc = subprocess.run(
            [sys.executable, str(script), "--mode", m],
            cwd=str(ws),
            capture_output=True,
            text=True,
            timeout=50,
        )
        return {
            "ok": proc.returncode == 0,
            "mode": m,
            "stdout": (proc.stdout or "")[-400:],
            "stderr": (proc.stderr or "")[-300:],
        }
    except Exception as e:
        return {"ok": False, "error": str(e)}


# ───────── Multi-period Session Insights (3d / 7d / 30d / all) ─────────


def _period_days(period: str) -> int | None:
    return {"3d": 3, "7d": 7, "30d": 30, "all": None}.get(period, 7)


def _period_label(period: str) -> str:
    return {"3d": "近 3 天", "7d": "近一周", "30d": "近一个月", "all": "全部历史"}.get(period, "近一周")


_SCAN_CACHE: dict[str, tuple[int, int, dict[str, Any]]] = {}
_SCAN_CACHE_MAX = 512


def _scan_local_transcripts(days: int | None) -> list[dict[str, Any]]:
    """Scan local Antigravity brain transcripts within the given lookback window (mtime+size cached)."""
    brain_root = Path.home() / ".gemini/antigravity/brain"
    if not brain_root.exists():
        return []
    cutoff = (time.time() - days * 86400) if days else 0.0
    sessions: list[dict[str, Any]] = []
    for tpath in brain_root.glob("*/.system_generated/logs/transcript.jsonl"):
        try:
            st = tpath.stat()
        except OSError:
            continue
        if cutoff and st.st_mtime < cutoff:
            continue
        cid = tpath.parent.parent.parent.name
        sig = (st.st_mtime_ns, st.st_size)
        cached = _SCAN_CACHE.get(cid)
        if cached and cached[0] == sig[0] and cached[1] == sig[1]:
            if cached[2]:
                sessions.append(dict(cached[2]))
            continue

        turns = hub_store._extract_user_turns(cid)
        if not turns:
            _SCAN_CACHE[cid] = (sig[0], sig[1], {})
            continue
        origin = hub_store._clean_snippet(turns[0]["text"], 48)
        latest = hub_store._clean_snippet(turns[-1]["text"], 48)
        proj = hub_store._guess_project(f"{origin} {latest}") or "未分类"
        dt = datetime.fromtimestamp(st.st_mtime, BEIJING_TZ)
        # Detect friction / correction keywords
        full_user_text = " ".join(t["text"] for t in turns)
        friction_hits = [
            kw
            for kw in ("报错", "bug", "太像AI", "说人话", "别放顶层", "不对", "失败", "没生效", "不见了", "看不到", "太长", "重来")
            if kw.lower() in full_user_text.lower()
        ]
        item = {
            "id": cid,
            "date": logical_date_str(dt),
            "hour": dt.hour,
            "turns": len(turns),
            "project": proj,
            "origin": origin,
            "latest": latest,
            "drifted": len(turns) >= 4 and origin[:10] != latest[:10],
            "is_routine": any(kw in origin.lower() for kw in DAY_ROUTINE_KEYWORDS),
            "friction_hits": friction_hits,
        }
        if len(_SCAN_CACHE) >= _SCAN_CACHE_MAX:
            for old_key in list(_SCAN_CACHE.keys())[: _SCAN_CACHE_MAX // 2]:
                _SCAN_CACHE.pop(old_key, None)
        _SCAN_CACHE[cid] = (sig[0], sig[1], item)
        sessions.append(dict(item))
    sessions.sort(key=lambda x: (x["date"], x["hour"]), reverse=True)
    return sessions


def _cache_file() -> Path:
    return hub_store.data_dir() / "insights_cache.json"


def _load_insights_cache() -> dict[str, Any]:
    p = _cache_file()
    if not p.exists():
        return {}
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except Exception:
        return {}


def _save_insights_cache(cache: dict[str, Any]) -> None:
    p = _cache_file()
    p.write_text(json.dumps(cache, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def generate_insights(period: str = "7d", force: bool = False) -> dict[str, Any]:
    """Compute stats + LLM-distilled personal session advice and Harness system iteration candidates."""
    period = period if period in ("3d", "7d", "30d", "all") else "7d"
    cache = _load_insights_cache()
    cached = cache.get(period)
    if cached and not force and (time.time() - float(cached.get("generated_ts", 0))) < 3600:
        out = dict(cached)
        return _annotate_insights_with_board_state(out, cache)

    days = _period_days(period)
    scanned = _scan_local_transcripts(days)
    total = len(scanned)
    routine_count = sum(1 for s in scanned if s["is_routine"])
    work_sessions = [s for s in scanned if not s["is_routine"]]
    active_days = len({s["date"] for s in scanned})
    avg_turns = round(sum(s["turns"] for s in work_sessions) / len(work_sessions), 1) if work_sessions else 0.0
    drifted_sessions = [s for s in work_sessions if s["drifted"]]
    friction_sessions = [s for s in work_sessions if s["friction_hits"]]
    proj_counter = Counter(s["project"] for s in work_sessions)
    hour_counter = Counter(s["hour"] for s in work_sessions)
    peak_hour = f"{hour_counter.most_common(1)[0][0]:02d}:00" if hour_counter else "—"

    stats = {
        "period": period,
        "period_label": _period_label(period),
        "total_sessions": total,
        "work_sessions": len(work_sessions),
        "routine_sessions": routine_count,
        "active_days": active_days,
        "avg_turns": avg_turns,
        "drifted_count": len(drifted_sessions),
        "friction_count": len(friction_sessions),
        "peak_hour": peak_hour,
        "top_projects": [{"name": k, "count": v} for k, v in proj_counter.most_common(5)],
    }

    # Prepare structured fallback insights
    session_tips: list[dict[str, str]] = []
    system_ideas: list[dict[str, str]] = []

    if routine_count >= 2:
        session_tips.append(
            {
                "title": "把开工与收工交接统一收束进「今日启动」",
                "detail": f"{_period_label(period)}共产生了 {routine_count} 个零散的 Day Open / Day Close 对话，建议在「今日启动」页一键收束并归档，保持左侧对话区只留主线任务。",
            }
        )
    if len(drifted_sessions) >= 2:
        sample = "、".join(f"「{s['origin'][:14]}」" for s in drifted_sessions[:2])
        session_tips.append(
            {
                "title": "长对话出现跨话题延展，适时拆窗更省上下文",
                "detail": f"检测到 {len(drifted_sessions)} 个多轮会话（如 {sample}）话题发生明显延展，遇到新分支时可直接先存一条进右侧思维行囊，再一键开新会话。",
            }
        )
    if not session_tips:
        session_tips.append(
            {
                "title": "会话节奏整体集中",
                "detail": f"{_period_label(period)}共有 {len(work_sessions)} 个业务会话、平均 {avg_turns} 轮，活跃高峰在 {peak_hour} 附近。",
            }
        )

    if friction_sessions:
        kw_counter = Counter(kw for s in friction_sessions for kw in s["friction_hits"])
        top_kws = " / ".join(k for k, _ in kw_counter.most_common(3))
        ev = "；".join(f"{s['date']} {s['origin'][:18]}" for s in friction_sessions[:3])
        system_ideas.append(
            {
                "title": f"排查高频摩擦点（{top_kws}）",
                "detail": f"{_period_label(period)}有 {len(friction_sessions)} 个会话出现纠偏或报错信号，建议针对反复踩坑的环节补齐自动化检查或默认规则。",
                "evidence": ev,
                "category": "定时与自动化断联" if "报错" in top_kws or "bug" in top_kws else "入口与规则膨胀",
            }
        )

    # Try lightweight LLM to enrich advice & system iteration ideas when there is enough data
    used_llm = False
    if work_sessions:
        agy_bin = shutil.which("agy") or str(Path.home() / ".local/bin/agy")
        if Path(agy_bin).exists():
            sample_lines = []
            for s in work_sessions[:18]:
                f_note = f" [摩擦:{','.join(s['friction_hits'])}]" if s["friction_hits"] else ""
                sample_lines.append(
                    f"- {s['date']} ({s['project']}, {s['turns']}轮){f_note}: 起点={s['origin']} -> 走向={s['latest']}"
                )
            notes = hub_store.list_notes(status="active")[:8]
            note_lines = [f"- {n['content'][:50]}" for n in notes]
            prompt = (
                f"你是个人 AI 工作系统的 Harness 产品经理。请根据用户在「{_period_label(period)}」的真实会话记录与便签，"
                "输出严格的 JSON（不要 Markdown 代码块，不要任何前后说明），格式如下：\n"
                '{"session_tips":[{"title":"12字内标题","detail":"2句话内的具体协作建议"}],'
                '"system_ideas":[{"title":"14字内标题","detail":"2句话内的系统迭代方向","evidence":"涉及的日期或话题","category":"外部新玩法引入"}]}\n'
                "要求：说人话、直接给具体事实和可执行建议，session_tips 给 2-3 条，system_ideas 给 1-3 条。\n\n"
                f"统计：业务会话 {len(work_sessions)} 个，开工与收工 {routine_count} 个，平均 {avg_turns} 轮，漂移 {len(drifted_sessions)} 个。\n"
                "近期会话：\n" + "\n".join(sample_lines) + "\n"
                + ("近期便签：\n" + "\n".join(note_lines) if note_lines else "")
            )
            try:
                proc = quiet_agy.run(
                    [
                        agy_bin,
                        "--model",
                        "gemini-4-hydrogen-low",
                        "--disable-slash-commands",
                        "--print-timeout",
                        "28s",
                        "--output-format",
                        "text",
                        "-p",
                        prompt,
                    ],
                    timeout=32,
                )
                if proc.returncode == 0 and proc.stdout:
                    raw = proc.stdout.strip()
                    i1, i2 = raw.find("{"), raw.rfind("}")
                    if i1 >= 0 and i2 > i1:
                        parsed = json.loads(raw[i1 : i2 + 1])
                        if isinstance(parsed.get("session_tips"), list) and parsed["session_tips"]:
                            session_tips = parsed["session_tips"][:3]
                            used_llm = True
                        if isinstance(parsed.get("system_ideas"), list) and parsed["system_ideas"]:
                            system_ideas = parsed["system_ideas"][:3]
                            used_llm = True
            except Exception:
                pass

    result = {
        "ok": True,
        "period": period,
        "generated_ts": int(time.time()),
        "generated_at": datetime.now(BEIJING_TZ).strftime("%m-%d %H:%M"),
        "used_llm": used_llm,
        "stats": stats,
        "session_tips": session_tips,
        "system_ideas": system_ideas,
    }
    cache[period] = result
    _save_insights_cache(cache)
    return _annotate_insights_with_board_state(dict(result), cache)


# ───────── Feishu Harness Board (Direct Bitable + On-Demand Fallback SQLite) ─────────


VALID_ISSUE_CATEGORIES = (
    "记忆冲突或失效",
    "入口与规则膨胀",
    "定时与自动化断联",
    "跨角色交接漏项",
    "目录与版本秩序",
    "客户端兼容",
    "外部新玩法引入",
    "规则太长导致忽略",
    "前端与交互体验",
)

_BOARD_CACHE_TTL_SEC = 60.0
_board_cache: dict[str, Any] = {
    "ts": 0.0,
    "available": False,
    "issues": [],
    "error": "",
}


def _bitable_target() -> tuple[str, str]:
    ws, _, _ = _workspace_paths()
    cfg_path = ws / "06_Agents/_机制/双轨看板/config.json"
    if cfg_path.exists():
        try:
            cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
            base_token = str(cfg.get("base_token") or "").strip()
            table_id = str((cfg.get("tables") or {}).get("issues", {}).get("table_id") or "").strip()
            if base_token and table_id:
                return base_token, table_id
        except Exception:
            pass
    return "", ""


def _build_cli_env() -> dict[str, str]:
    env = os.environ.copy()
    home = Path.home()
    extra = [
        str(home / ".npm-global" / "bin"),
        "/opt/homebrew/bin",
        "/usr/local/bin",
        str(home / ".local" / "bin"),
        "/usr/bin",
        "/bin",
    ]
    cur = env.get("PATH", "").split(":") if env.get("PATH") else []
    merged: list[str] = []
    for p in [*extra, *cur]:
        if p and p not in merged:
            merged.append(p)
    env["PATH"] = ":".join(merged)
    return env


def _find_lark_cli(env: dict[str, str]) -> str:
    found = shutil.which("lark-cli", path=env.get("PATH"))
    if found:
        return found
    for candidate in (
        Path.home() / ".npm-global" / "bin" / "lark-cli",
        Path("/opt/homebrew/bin/lark-cli"),
        Path("/usr/local/bin/lark-cli"),
        Path.home() / ".local" / "bin" / "lark-cli",
    ):
        if candidate.exists():
            return str(candidate)
    raise FileNotFoundError("未找到 lark-cli，请确认已安装且位于 ~/.npm-global/bin 或 PATH 中")


def _run_lark_base(args: list[str], timeout: int = 15) -> dict[str, Any]:
    env = _build_cli_env()
    lark_bin = _find_lark_cli(env)
    cmd = [lark_bin, "base", *args]
    res = subprocess.run(cmd, capture_output=True, text=True, env=env, timeout=timeout)
    if res.returncode != 0:
        err_msg = (res.stderr or res.stdout or "").strip()
        raise RuntimeError(f"lark-cli 执行失败: {err_msg[:260]}")
    data = json.loads(res.stdout)
    if not data.get("ok"):
        raise RuntimeError(f"飞书多维表接口异常: {json.dumps(data, ensure_ascii=False)[:260]}")
    return data.get("data") or {}


def _extract_cell_text(val: Any) -> str:
    if val is None:
        return ""
    if isinstance(val, list):
        return ", ".join(str(x.get("text", x)) if isinstance(x, dict) else str(x) for x in val).strip()
    if isinstance(val, dict):
        return str(val.get("text") or "").strip()
    return str(val).strip()


def _is_feishu_board_configured() -> bool:
    base_token, table_id = _bitable_target()
    return bool(base_token and table_id)


def _fetch_feishu_board_issues(force: bool = False) -> tuple[bool, list[dict[str, str]], str]:
    now = time.time()
    if not force and _board_cache["ts"] > 0 and (now - float(_board_cache["ts"])) < _BOARD_CACHE_TTL_SEC:
        return bool(_board_cache["available"]), list(_board_cache["issues"]), str(_board_cache["error"])

    base_token, table_id = _bitable_target()
    if not base_token or not table_id:
        return False, [], "未配置飞书看板"
    try:
        data = _run_lark_base(
            ["+record-list", "--base-token", base_token, "--table-id", table_id, "--format", "json"],
            timeout=15,
        )
        raw_fields = data.get("fields") or []
        raw_rows = data.get("data") or []
        record_ids = data.get("record_id_list") or []
        issues: list[dict[str, str]] = []
        for idx, rvals in enumerate(raw_rows):
            rec_map = dict(zip(raw_fields, rvals))
            issues.append(
                {
                    "record_id": str(record_ids[idx]) if idx < len(record_ids) else "",
                    "issue_code": _extract_cell_text(rec_map.get("Issue编号")),
                    "title": _extract_cell_text(rec_map.get("标题")),
                    "status": _extract_cell_text(rec_map.get("状态")),
                    "detail": _extract_cell_text(rec_map.get("复现语句与现象")),
                    "storage": "feishu",
                }
            )
        _board_cache.update({"ts": now, "available": True, "issues": issues, "error": ""})
        return True, issues, ""
    except Exception as e:
        err = str(e)
        _board_cache.update({"ts": now, "available": False, "issues": [], "error": err})
        return False, [], err


def _invalidate_board_cache() -> None:
    _board_cache["ts"] = 0.0


def _fallback_db_path() -> Path:
    return hub_store.data_dir() / "fallback_harness_board.db"


def _list_fallback_db_issues() -> list[dict[str, str]]:
    """Read unsynced fallback issues ONLY if the fallback database already exists (never create on read)."""
    db_path = _fallback_db_path()
    if not db_path.exists():
        return []
    try:
        conn = sqlite3.connect(str(db_path))
        conn.row_factory = sqlite3.Row
        rows = conn.execute(
            "SELECT issue_code, title, status, detail FROM fallback_issues WHERE synced_to_feishu = 0 ORDER BY id ASC"
        ).fetchall()
        conn.close()
        return [
            {
                "record_id": f"fallback_{r['issue_code']}",
                "issue_code": str(r["issue_code"] or ""),
                "title": str(r["title"] or ""),
                "status": str(r["status"] or "待处理"),
                "detail": str(r["detail"] or ""),
                "storage": "fallback_db",
            }
            for r in rows
        ]
    except Exception:
        return []


def _write_fallback_db_issue(
    issue_code: str,
    title: str,
    detail: str,
    evidence: str,
    category: str,
    feishu_err: str,
) -> Path:
    """Create the temporary fallback SQLite DB on demand and store the issue when Feishu Bitable is unavailable."""
    db_path = _fallback_db_path()
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path))
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS fallback_issues (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            issue_code TEXT NOT NULL,
            title TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT '待处理',
            severity TEXT NOT NULL DEFAULT 'P2 体验优化',
            category TEXT NOT NULL,
            source TEXT NOT NULL DEFAULT '系统体检发现',
            project TEXT NOT NULL DEFAULT '当前工作区全局 / 任务管理洞察',
            detail TEXT NOT NULL,
            evidence TEXT NOT NULL DEFAULT '',
            created_at INTEGER NOT NULL,
            synced_to_feishu INTEGER NOT NULL DEFAULT 0,
            feishu_record_id TEXT NOT NULL DEFAULT '',
            last_error TEXT NOT NULL DEFAULT ''
        )
        """
    )
    conn.execute(
        """
        INSERT INTO fallback_issues (
            issue_code, title, category, detail, evidence, created_at, last_error
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (issue_code, title[:40], category, detail, evidence, int(time.time()), feishu_err[:500]),
    )
    conn.commit()
    conn.close()
    return db_path


def _normalize_issue_category(category: str) -> str:
    cat = (category or "").strip()
    if cat in VALID_ISSUE_CATEGORIES:
        return cat
    low = cat.lower()
    if any(k in low for k in ("交互", "体验", "界面", "ui", "前端", "按钮", "卡片")):
        return "前端与交互体验"
    if any(k in low for k in ("记忆", "缓存", "遗忘", "衰减")):
        return "记忆冲突或失效"
    if any(k in low for k in ("定时", "自动", "同步", "断联", "脚本", "报错")):
        return "定时与自动化断联"
    if any(k in low for k in ("交接", "跨窗", "角色")):
        return "跨角色交接漏项"
    if any(k in low for k in ("目录", "版本", "归档", "秩序")):
        return "目录与版本秩序"
    if any(k in low for k in ("规则", "长", "膨胀", "入口")):
        return "入口与规则膨胀"
    return "外部新玩法引入"


def _normalize_idea_text(text: str) -> str:
    s = (text or "").strip().lower()
    replacements = (
        ("抓取", "收集"),
        ("采集", "收集"),
        ("拉取", "收集"),
        ("读取", "收集"),
        ("增加", "加"),
        ("新增", "加"),
        ("加入", "加"),
        ("添加", "加"),
        ("补充", "加"),
        ("卡片", "卡"),
        ("当前对话", "对话"),
        ("拉入规划", "拉入对话"),
        ("一键调用", "一键拉入"),
        ("交付评分", "完成反馈"),
        ("一键反馈", "完成反馈"),
        ("反馈入口", "反馈"),
        ("已完成会话", "会话"),
        ("心流表达", "表达"),
        ("口述表达", "表达"),
    )
    for src, dst in replacements:
        s = s.replace(src, dst)
    s = re.sub(r"[\s\-_—–·•,:;，。！？!?\(\)（）【】\[\]「」『』\"'‘’/\\]+", "", s)
    return s


def _char_bigrams(s: str) -> set[str]:
    if len(s) < 2:
        return {s} if s else set()
    return {s[i : i + 2] for i in range(len(s) - 1)}


def _extract_latin_tokens(text: str) -> set[str]:
    return {tok for tok in re.findall(r"[a-z][a-z0-9_-]{2,}", (text or "").lower()) if tok not in {"issue", "json", "api"}}


def _is_same_issue_title(title_a: str, title_b: str) -> bool:
    na = _normalize_idea_text(title_a)
    nb = _normalize_idea_text(title_b)
    if not na or not nb:
        return False
    if na == nb:
        return True
    if (len(na) >= 6 and na in nb) or (len(nb) >= 6 and nb in na):
        return True
    seq_ratio = difflib.SequenceMatcher(None, na, nb).ratio()
    if seq_ratio >= 0.62:
        return True
    ba, bb = _char_bigrams(na), _char_bigrams(nb)
    if ba and bb:
        jaccard = len(ba & bb) / len(ba | bb)
        if jaccard >= 0.45:
            return True
        shared_latin = _extract_latin_tokens(title_a) & _extract_latin_tokens(title_b)
        if shared_latin and seq_ratio >= 0.42:
            return True
    return False


def _match_existing_issue(title: str, existing_issues: list[dict[str, str]]) -> dict[str, str] | None:
    best: dict[str, str] | None = None
    best_score = 0.0
    na = _normalize_idea_text(title)
    for item in existing_issues:
        cand_title = str(item.get("title") or "")
        if not cand_title:
            continue
        if _is_same_issue_title(title, cand_title):
            score = difflib.SequenceMatcher(None, na, _normalize_idea_text(cand_title)).ratio()
            if score >= best_score:
                best = item
                best_score = score
    return best


def _annotate_insights_with_board_state(result: dict[str, Any], cache: dict[str, Any]) -> dict[str, Any]:
    """Attach authoritative board status (Feishu Bitable + local/fallback DB) onto system_ideas."""
    feishu_configured = _is_feishu_board_configured()
    feishu_ok, feishu_issues, feishu_err = _fetch_feishu_board_issues(force=False)
    fallback_issues = _list_fallback_db_issues()
    combined = [*feishu_issues, *fallback_issues]

    pushed_map: dict[str, str] = {}
    if not feishu_ok:
        # Only fall back to cached pushed map when Feishu is unreachable
        raw_pushed = cache.get("_pushed_ideas")
        if isinstance(raw_pushed, dict):
            pushed_map.update({str(k): str(v) for k, v in raw_pushed.items() if k and v})

    annotated_ideas: list[dict[str, Any]] = []
    for raw_it in result.get("system_ideas") or []:
        it = dict(raw_it)
        title = str(it.get("title") or "").strip()
        matched = _match_existing_issue(title, combined) if title else None
        if matched and matched.get("issue_code"):
            code = str(matched["issue_code"])
            matched_storage = str(matched.get("storage") or "feishu")
            if matched_storage == "fallback_db" and not feishu_configured:
                matched_storage = "local"
            it["pushed_code"] = code
            it["pushed_storage"] = matched_storage
            it["matched_title"] = str(matched.get("title") or "")
            pushed_map[title] = code
        elif not feishu_ok and title:
            # Fuzzy-match against offline cached pushed titles
            for cached_t, cached_code in list(pushed_map.items()):
                if _is_same_issue_title(title, cached_t):
                    it["pushed_code"] = cached_code
                    it["pushed_storage"] = "local" if not feishu_configured else "cached"
                    pushed_map[title] = cached_code
                    break
            else:
                it.pop("pushed_code", None)
                it.pop("pushed_storage", None)
        else:
            it.pop("pushed_code", None)
            it.pop("pushed_storage", None)
        annotated_ideas.append(it)

    result["system_ideas"] = annotated_ideas
    result["pushed_ideas"] = pushed_map
    result["feishu_configured"] = feishu_configured
    result["board_source"] = (
        "feishu"
        if feishu_ok
        else ("local" if not feishu_configured else ("fallback_db" if fallback_issues else "offline"))
    )
    if not feishu_ok and feishu_configured and feishu_err:
        result["board_error"] = feishu_err
    else:
        result.pop("board_error", None)
    return result


def push_idea_to_harness_board(title: str, detail: str, evidence: str = "", category: str = "外部新玩法引入") -> dict[str, Any]:
    """Create a new issue in Feishu 02_Harness改进看板 when configured, or store in local SQLite board."""
    t = (title or "").strip()
    if not t:
        return {"ok": False, "error": "标题不能为空"}

    norm_cat = _normalize_issue_category(category)
    feishu_configured = _is_feishu_board_configured()
    feishu_ok, feishu_issues, feishu_read_err = _fetch_feishu_board_issues(force=True)
    fallback_issues = _list_fallback_db_issues()
    all_existing = [*feishu_issues, *fallback_issues]

    # Deduplicate against live Feishu Bitable + any unsynced fallback DB records
    matched = _match_existing_issue(t, all_existing)
    if matched and matched.get("issue_code"):
        issue_code = str(matched["issue_code"])
        storage = str(matched.get("storage") or "feishu")
        if storage == "fallback_db" and not feishu_configured:
            storage = "local"
        try:
            cache = _load_insights_cache()
            pushed = cache.get("_pushed_ideas") if isinstance(cache.get("_pushed_ideas"), dict) else {}
            pushed[t] = issue_code
            cache["_pushed_ideas"] = pushed
            _save_insights_cache(cache)
        except Exception:
            pass
        return {
            "ok": True,
            "already_exists": True,
            "issue_code": issue_code,
            "matched_title": str(matched.get("title") or ""),
            "storage": storage,
            "feishu_configured": feishu_configured,
            "feishu_synced": storage == "feishu",
        }

    # Compute next H-xxx ID from Feishu Bitable (+ fallback DB if present)
    max_num = 23
    for row in all_existing:
        m = re.match(r"H-(\d+)", str(row.get("issue_code") or ""))
        if m:
            max_num = max(max_num, int(m.group(1)))
    issue_code = f"H-{max_num + 1:03d}"

    feishu_err = feishu_read_err if not feishu_ok else ""
    record_id = ""
    if feishu_ok:
        base_token, table_id = _bitable_target()
        fields = {
            "Issue编号": issue_code,
            "标题": t[:40],
            "状态": "待处理",
            "严重度": "P2 体验优化",
            "问题类型": norm_cat,
            "问题来源": "系统体检发现",
            "关联项目": "当前工作区全局 / 任务管理洞察",
            "复现语句与现象": f"{detail}" + (f"\n依据会话：{evidence}" if evidence else ""),
            "预计改动位置": "待 Harness 产品经理评估",
            "新开窗口实测结果": "由任务管理周期洞察一键转入，待排期。",
        }
        try:
            resp = _run_lark_base(
                [
                    "+record-upsert",
                    "--base-token",
                    base_token,
                    "--table-id",
                    table_id,
                    "--json",
                    json.dumps(fields, ensure_ascii=False),
                ],
                timeout=15,
            )
            record_id = str(
                resp.get("record_id")
                or (resp.get("record") or {}).get("record_id")
                or ""
            )
            if not record_id:
                # Some lark-cli versions return record_id inside nested fields or simply ok=True
                record_id = f"feishu_{int(time.time())}"
            _invalidate_board_cache()
        except Exception as e:
            feishu_err = str(e)
            record_id = ""

    if record_id:
        try:
            cache = _load_insights_cache()
            pushed = cache.get("_pushed_ideas") if isinstance(cache.get("_pushed_ideas"), dict) else {}
            pushed[t] = issue_code
            cache["_pushed_ideas"] = pushed
            _save_insights_cache(cache)
        except Exception:
            pass
        return {
            "ok": True,
            "already_exists": False,
            "issue_code": issue_code,
            "record_id": record_id,
            "storage": "feishu",
            "feishu_configured": True,
            "feishu_synced": True,
            "feishu_err": "",
        }

    # Feishu Bitable is not configured or unavailable -> store in local SQLite board
    try:
        db_path = _write_fallback_db_issue(
            issue_code=issue_code,
            title=t,
            detail=detail,
            evidence=evidence,
            category=norm_cat,
            feishu_err="" if not feishu_configured else (feishu_err or "飞书多维表不可用"),
        )
        try:
            cache = _load_insights_cache()
            pushed = cache.get("_pushed_ideas") if isinstance(cache.get("_pushed_ideas"), dict) else {}
            pushed[t] = issue_code
            cache["_pushed_ideas"] = pushed
            _save_insights_cache(cache)
        except Exception:
            pass
        return {
            "ok": True,
            "already_exists": False,
            "issue_code": issue_code,
            "record_id": f"fallback_{issue_code}",
            "storage": "local" if not feishu_configured else "fallback_db",
            "fallback_db_path": str(db_path),
            "feishu_configured": feishu_configured,
            "feishu_synced": False,
            "feishu_err": "" if not feishu_configured else feishu_err,
        }
    except Exception as e:
        err_msg = (
            f"本地系统看板写入失败：{e}"
            if not feishu_configured
            else f"飞书多维表不可用（{feishu_err or '未知错误'}），且本地备用库写入失败：{e}"
        )
        return {
            "ok": False,
            "feishu_configured": feishu_configured,
            "error": err_msg,
        }
