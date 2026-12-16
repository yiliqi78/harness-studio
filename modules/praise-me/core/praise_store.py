#!/usr/bin/env python3
"""Central SQLite store & two-tier priority queue for Praise Me (超级小熊 · 我厉害吧)."""

from __future__ import annotations

import json
import os
import secrets
import sqlite3
import time
from contextlib import contextmanager
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Iterator

DEFAULT_PORT = 18772
MAX_HARVEST_ATTEMPTS = 3

PLUGIN_PROFILES: dict[str, dict[str, str]] = {
    "role-manager": {
        "name": "角色管理",
        "tagline": "用户的专家团队越来越齐整，也有我一份功劳吧～",
        "domain": "现役与归档角色维护、记忆整理、意见本与新建角色",
    },
    "daily-session-hub": {
        "name": "任务管理",
        "tagline": "今天每一条会话和遗留事项，我都帮用户理得清清爽爽～",
        "domain": "今日会话整理、改名归类、遗留接续与周期回顾",
    },
    "system-control": {
        "name": "系统中控",
        "tagline": "我替用户守着 Harness，每次体检和修复都记着呢～",
        "domain": "六层模块检查、12 项健康体检、后台脚本与上下文分析",
    },
    "tiny-inbox": {
        "name": "Tiny Inbox",
        "tagline": "挡掉噪音、挑出真事，我帮用户省了好多心吧～",
        "domain": "飞书与邮件收件箱值守、消息筛选、代回与转待办",
    },
    "mind-pack": {
        "name": "思维行囊",
        "tagline": "用户一闪而过的灵感，我都稳稳接住送去落地啦～",
        "domain": "随手记下碎片灵感、一键开新会话并归档",
    },
    "harness-issues-board": {
        "name": "Harness 改进看板",
        "tagline": "每个改进项从收集到实测，我都帮用户记在账上啦～",
        "domain": "问题收集、分诊、飞书多维表同步与实测跟进",
    },
    "personality-workshop": {
        "name": "人格工坊",
        "tagline": "主助手的每一块人格拼图，我都陪着用户一点点打磨呢～",
        "domain": "主助手九大人格模块对比、共创记录与沉淀",
    },
}

PAT_REPLIES: list[str] = [
    "嘿嘿，被用户夸了，下次干活更卖力！",
    "收到用户的摸摸头，电量瞬间满格～",
    "就知道用户最懂我的用心啦！",
    "哼哼，我就说这些小按钮顺手吧～",
    "开心到原地弹两下，继续帮用户守好阵地！",
]


def data_dir() -> Path:
    custom = os.environ.get("PRAISE_ME_DATA_DIR", "").strip()
    p = Path(custom).expanduser() if custom else (Path.home() / ".praise-me")
    p.mkdir(parents=True, exist_ok=True)
    return p


def db_path() -> Path:
    return data_dir() / "praise.db"


def config_path() -> Path:
    return data_dir() / "config.json"


def api_info_path() -> Path:
    return data_dir() / "api.json"


def default_config() -> dict[str, Any]:
    return {
        "server": {"host": "127.0.0.1", "port": DEFAULT_PORT},
        "harvester": {
            "enabled": True,
            "poll_seconds": 60,
            "idle_seconds": 40,
            "max_per_pass": 3,
            "model": "gemini-4-neon-low",
            "auto_discover_recent_days": 3,
        },
    }


def init_config() -> Path:
    p = config_path()
    if not p.exists():
        p.write_text(json.dumps(default_config(), ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return p


def load_config() -> dict[str, Any]:
    cfg = default_config()
    p = config_path()
    if p.exists():
        try:
            raw = json.loads(p.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                for k, v in raw.items():
                    if isinstance(v, dict) and isinstance(cfg.get(k), dict):
                        cfg[k].update(v)
                    else:
                        cfg[k] = v
        except Exception:
            pass
    return cfg


_DB_INITIALIZED_PATH: str = ""


@contextmanager
def _connect() -> Iterator[sqlite3.Connection]:
    conn = sqlite3.connect(str(db_path()), timeout=15)
    conn.row_factory = sqlite3.Row
    try:
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA synchronous=NORMAL")
        conn.execute("PRAGMA foreign_keys=ON")
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def _ensure_column(conn: sqlite3.Connection, table: str, column: str, col_def: str) -> None:
    cols = {r["name"] for r in conn.execute(f"PRAGMA table_info({table})").fetchall()}
    if column not in cols:
        conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {col_def}")


def init_db(force: bool = False) -> None:
    global _DB_INITIALIZED_PATH
    cur_path = str(db_path())
    if not force and _DB_INITIALIZED_PATH == cur_path and Path(cur_path).exists():
        return
    with _connect() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS praise_entries (
                id TEXT PRIMARY KEY,
                plugin_id TEXT NOT NULL,
                feature_name TEXT NOT NULL DEFAULT '',
                opening_line TEXT NOT NULL,
                fact_summary TEXT NOT NULL,
                impact_note TEXT NOT NULL DEFAULT '',
                conversation_id TEXT NOT NULL DEFAULT '',
                source TEXT NOT NULL DEFAULT 'session',
                used_llm INTEGER NOT NULL DEFAULT 0,
                praised_count INTEGER NOT NULL DEFAULT 0,
                read_at INTEGER NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_praise_plugin_time
                ON praise_entries (plugin_id, created_at DESC);

            CREATE INDEX IF NOT EXISTS idx_praise_conv
                ON praise_entries (conversation_id);

            CREATE TABLE IF NOT EXISTS tracked_sessions (
                id TEXT PRIMARY KEY,
                conversation_id TEXT NOT NULL,
                plugin_id TEXT NOT NULL,
                feature_name TEXT NOT NULL DEFAULT '',
                intent TEXT NOT NULL DEFAULT '',
                start_turn_count INTEGER NOT NULL DEFAULT 0,
                priority INTEGER NOT NULL DEFAULT 1,
                origin_type TEXT NOT NULL DEFAULT 'explicit',
                status TEXT NOT NULL DEFAULT 'tracking',
                last_transcript_mtime REAL NOT NULL DEFAULT 0,
                last_digest_hash TEXT NOT NULL DEFAULT '',
                entry_id TEXT NOT NULL DEFAULT '',
                attempts INTEGER NOT NULL DEFAULT 0,
                last_error TEXT NOT NULL DEFAULT '',
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL,
                UNIQUE(conversation_id, plugin_id)
            );

            CREATE TABLE IF NOT EXISTS plugin_actions (
                id TEXT PRIMARY KEY,
                plugin_id TEXT NOT NULL,
                feature_name TEXT NOT NULL,
                summary TEXT NOT NULL,
                impact_note TEXT NOT NULL DEFAULT '',
                day_key TEXT NOT NULL,
                entry_id TEXT NOT NULL DEFAULT '',
                created_at INTEGER NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_actions_plugin_day
                ON plugin_actions (plugin_id, day_key);

            CREATE TABLE IF NOT EXISTS runtime_meta (
                k TEXT PRIMARY KEY,
                v TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS loop_reports (
                id TEXT PRIMARY KEY,
                range_key TEXT NOT NULL DEFAULT 'week',
                title TEXT NOT NULL,
                health_summary TEXT NOT NULL,
                detours_note TEXT NOT NULL DEFAULT '',
                next_directions TEXT NOT NULL DEFAULT '',
                kpi_json TEXT NOT NULL DEFAULT '{}',
                conversation_id TEXT NOT NULL DEFAULT '',
                created_at INTEGER NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_loop_reports_time
                ON loop_reports (created_at DESC);
            """
        )
        # Migrate existing tables safely before creating index on new columns
        _ensure_column(conn, "tracked_sessions", "priority", "INTEGER NOT NULL DEFAULT 1")
        _ensure_column(conn, "tracked_sessions", "origin_type", "TEXT NOT NULL DEFAULT 'explicit'")
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_tracked_queue ON tracked_sessions (status, priority ASC, updated_at DESC)"
        )
    _DB_INITIALIZED_PATH = cur_path


def set_meta(key: str, val: Any) -> None:
    init_db()
    with _connect() as conn:
        conn.execute(
            "INSERT INTO runtime_meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v",
            (key, json.dumps(val, ensure_ascii=False)),
        )


def get_meta(key: str, default: Any = None) -> Any:
    init_db()
    with _connect() as conn:
        row = conn.execute("SELECT v FROM runtime_meta WHERE k = ?", (key,)).fetchone()
    if not row:
        return default
    try:
        return json.loads(row["v"])
    except Exception:
        return default


def get_plugin_profile(plugin_id: str) -> dict[str, str]:
    pid = (plugin_id or "").strip()
    if pid in PLUGIN_PROFILES:
        return {"id": pid, **PLUGIN_PROFILES[pid]}
    return {
        "id": pid or "unknown",
        "name": pid or "工作台插件",
        "tagline": "用户每次点开我，我都在认真帮用户把事情落地～",
        "domain": "本地工作台插件辅助任务",
    }


def _row_to_entry(r: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": r["id"],
        "plugin_id": r["plugin_id"],
        "plugin_name": get_plugin_profile(r["plugin_id"])["name"],
        "feature_name": r["feature_name"],
        "opening_line": r["opening_line"],
        "fact_summary": r["fact_summary"],
        "impact_note": r["impact_note"],
        "conversation_id": r["conversation_id"],
        "source": r["source"],
        "used_llm": bool(r["used_llm"]),
        "praised_count": int(r["praised_count"] or 0),
        "read_at": int(r["read_at"] or 0),
        "created_at": int(r["created_at"]),
        "updated_at": int(r["updated_at"]),
    }


def _row_to_tracked(r: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": r["id"],
        "conversation_id": r["conversation_id"],
        "plugin_id": r["plugin_id"],
        "feature_name": r["feature_name"],
        "intent": r["intent"],
        "start_turn_count": int(r["start_turn_count"] or 0),
        "priority": int(r["priority"] if r["priority"] is not None else 1),
        "origin_type": str(r["origin_type"] or "explicit"),
        "status": r["status"],
        "last_transcript_mtime": float(r["last_transcript_mtime"] or 0),
        "last_digest_hash": r["last_digest_hash"],
        "entry_id": r["entry_id"],
        "attempts": int(r["attempts"] or 0),
        "last_error": r["last_error"],
        "created_at": int(r["created_at"]),
        "updated_at": int(r["updated_at"]),
    }


def _range_cutoff_ts(range_key: str) -> int:
    now = datetime.now()
    if range_key == "today":
        start = now.replace(hour=0, minute=0, second=0, microsecond=0)
        return int(start.timestamp())
    if range_key == "week":
        start = (now - timedelta(days=6)).replace(hour=0, minute=0, second=0, microsecond=0)
        return int(start.timestamp())
    return 0


def add_or_update_entry(
    *,
    plugin_id: str,
    opening_line: str,
    fact_summary: str,
    feature_name: str = "",
    impact_note: str = "",
    conversation_id: str = "",
    source: str = "session",
    used_llm: bool = False,
    entry_id: str = "",
    created_at: int | None = None,
) -> dict[str, Any]:
    init_db()
    now_ts = int(time.time())
    pid = (plugin_id or "system-control").strip()
    cid = (conversation_id or "").strip()
    eid = (entry_id or "").strip()

    with _connect() as conn:
        existing = None
        if eid:
            existing = conn.execute("SELECT * FROM praise_entries WHERE id = ?", (eid,)).fetchone()
        elif cid:
            existing = conn.execute(
                "SELECT * FROM praise_entries WHERE conversation_id = ? AND plugin_id = ? LIMIT 1",
                (cid, pid),
            ).fetchone()

        if existing:
            eid = existing["id"]
            conn.execute(
                """
                UPDATE praise_entries
                SET feature_name = ?, opening_line = ?, fact_summary = ?, impact_note = ?,
                    source = ?, used_llm = ?, updated_at = ?
                WHERE id = ?
                """,
                (
                    feature_name.strip() or existing["feature_name"],
                    opening_line.strip(),
                    fact_summary.strip(),
                    impact_note.strip(),
                    source.strip() or existing["source"],
                    1 if used_llm else 0,
                    now_ts,
                    eid,
                ),
            )
        else:
            eid = f"pr_{secrets.token_hex(6)}"
            ts = int(created_at) if created_at else now_ts
            conn.execute(
                """
                INSERT INTO praise_entries
                    (id, plugin_id, feature_name, opening_line, fact_summary, impact_note,
                     conversation_id, source, used_llm, praised_count, read_at, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)
                """,
                (
                    eid,
                    pid,
                    feature_name.strip(),
                    opening_line.strip(),
                    fact_summary.strip(),
                    impact_note.strip(),
                    cid,
                    source.strip() or "manual",
                    1 if used_llm else 0,
                    ts,
                    now_ts,
                ),
            )
        row = conn.execute("SELECT * FROM praise_entries WHERE id = ?", (eid,)).fetchone()
        return _row_to_entry(row)


def record_plugin_action(
    *,
    plugin_id: str,
    feature_name: str,
    summary: str,
    opening_line: str = "",
    impact_note: str = "",
) -> dict[str, Any]:
    """Record a direct high-value plugin action (no LLM needed) into both plugin_actions and praise_entries."""
    init_db()
    now_ts = int(time.time())
    day_key = datetime.now().strftime("%Y-%m-%d")
    aid = f"act_{secrets.token_hex(6)}"
    pid = (plugin_id or "system-control").strip()
    feat = (feature_name or get_plugin_profile(pid)["name"]).strip()
    open_txt = (opening_line or f"刚才在「{feat}」里顺手帮用户清掉一件正事！").strip()

    entry = add_or_update_entry(
        plugin_id=pid,
        feature_name=feat,
        opening_line=open_txt,
        fact_summary=summary.strip(),
        impact_note=impact_note.strip(),
        source="action",
        used_llm=False,
        created_at=now_ts,
    )
    with _connect() as conn:
        conn.execute(
            """
            INSERT INTO plugin_actions (id, plugin_id, feature_name, summary, impact_note, day_key, entry_id, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (aid, pid, feat, summary.strip(), impact_note.strip(), day_key, entry["id"], now_ts),
        )
    return entry


def list_entries(plugin_id: str = "", range_key: str = "all", limit: int = 80) -> list[dict[str, Any]]:
    init_db()
    cutoff = _range_cutoff_ts(range_key)
    sql = "SELECT * FROM praise_entries WHERE 1=1"
    params: list[Any] = []
    if plugin_id and plugin_id != "all":
        sql += " AND plugin_id = ?"
        params.append(plugin_id.strip())
    if cutoff > 0:
        sql += " AND created_at >= ?"
        params.append(cutoff)
    sql += " ORDER BY created_at DESC, updated_at DESC LIMIT ?"
    params.append(max(1, min(int(limit or 80), 300)))
    with _connect() as conn:
        rows = conn.execute(sql, params).fetchall()
    return [_row_to_entry(r) for r in rows]


def pat_entry(entry_id: str) -> dict[str, Any] | None:
    init_db()
    with _connect() as conn:
        row = conn.execute("SELECT * FROM praise_entries WHERE id = ?", (entry_id,)).fetchone()
        if not row:
            return None
        new_cnt = int(row["praised_count"] or 0) + 1
        now_ts = int(time.time())
        conn.execute(
            "UPDATE praise_entries SET praised_count = ?, read_at = CASE WHEN read_at = 0 THEN ? ELSE read_at END WHERE id = ?",
            (new_cnt, now_ts, entry_id),
        )
        updated = conn.execute("SELECT * FROM praise_entries WHERE id = ?", (entry_id,)).fetchone()
    reply = PAT_REPLIES[(new_cnt - 1) % len(PAT_REPLIES)]
    return {"entry": _row_to_entry(updated), "reply": reply}


def mark_read(plugin_id: str = "") -> int:
    init_db()
    now_ts = int(time.time())
    with _connect() as conn:
        if plugin_id and plugin_id != "all":
            cur = conn.execute(
                "UPDATE praise_entries SET read_at = ? WHERE plugin_id = ? AND read_at = 0",
                (now_ts, plugin_id.strip()),
            )
        else:
            cur = conn.execute("UPDATE praise_entries SET read_at = ? WHERE read_at = 0", (now_ts,))
        return int(cur.rowcount or 0)


def delete_entry(entry_id: str) -> bool:
    init_db()
    with _connect() as conn:
        cur = conn.execute("DELETE FROM praise_entries WHERE id = ?", (entry_id,))
        return cur.rowcount > 0


def get_counts() -> dict[str, Any]:
    init_db()
    today_cut = _range_cutoff_ts("today")
    week_cut = _range_cutoff_ts("week")
    by_plugin: dict[str, dict[str, int]] = {}
    total = {"all": 0, "today": 0, "week": 0, "unread": 0, "tracking": 0, "p0": 0, "p1": 0}
    with _connect() as conn:
        rows = conn.execute(
            """
            SELECT plugin_id,
                   COUNT(*) AS c_all,
                   SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS c_today,
                   SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS c_week,
                   SUM(CASE WHEN read_at = 0 THEN 1 ELSE 0 END) AS c_unread
            FROM praise_entries
            GROUP BY plugin_id
            """,
            (today_cut, week_cut),
        ).fetchall()
        for r in rows:
            pid = r["plugin_id"]
            item = {
                "all": int(r["c_all"] or 0),
                "today": int(r["c_today"] or 0),
                "week": int(r["c_week"] or 0),
                "unread": int(r["c_unread"] or 0),
                "tracking": 0,
            }
            by_plugin[pid] = item
            total["all"] += item["all"]
            total["today"] += item["today"]
            total["week"] += item["week"]
            total["unread"] += item["unread"]

        trows = conn.execute(
            """
            SELECT plugin_id,
                   COUNT(*) AS c_track,
                   SUM(CASE WHEN priority = 0 THEN 1 ELSE 0 END) AS c_p0,
                   SUM(CASE WHEN priority != 0 THEN 1 ELSE 0 END) AS c_p1
            FROM tracked_sessions
            WHERE status = 'tracking'
            GROUP BY plugin_id
            """
        ).fetchall()
        for tr in trows:
            pid = tr["plugin_id"]
            cnt = int(tr["c_track"] or 0)
            by_plugin.setdefault(pid, {"all": 0, "today": 0, "week": 0, "unread": 0, "tracking": 0})
            by_plugin[pid]["tracking"] = cnt
            total["tracking"] += cnt
            total["p0"] += int(tr["c_p0"] or 0)
            total["p1"] += int(tr["c_p1"] or 0)

    return {"total": total, "by_plugin": by_plugin}


def get_queue_health() -> dict[str, Any]:
    init_db()
    with _connect() as conn:
        rows = conn.execute(
            "SELECT status, priority, COUNT(*) AS cnt FROM tracked_sessions GROUP BY status, priority"
        ).fetchall()
    summary = {"pending_p0": 0, "pending_p1": 0, "harvested": 0, "failed": 0, "ignored": 0}
    for r in rows:
        st = r["status"]
        pr = int(r["priority"] if r["priority"] is not None else 1)
        cnt = int(r["cnt"] or 0)
        if st == "tracking":
            if pr == 0:
                summary["pending_p0"] += cnt
            else:
                summary["pending_p1"] += cnt
        elif st in summary:
            summary[st] += cnt
    summary["last_harvest_at"] = get_meta("last_harvest_at", 0)
    summary["last_harvest_result"] = get_meta("last_harvest_result", {})
    return summary


def get_super_overview(range_key: str = "week") -> dict[str, Any]:
    """Aggregate KPI across all branch plugins for Super Panda (系统中控)."""
    init_db()
    cutoff = _range_cutoff_ts(range_key)
    counts = get_counts()
    queue = get_queue_health()

    branch_order = [
        "system-control",
        "tiny-inbox",
        "role-manager",
        "daily-session-hub",
        "personality-workshop",
    ]
    branch_labels = {
        "system-control": "系统中控",
        "tiny-inbox": "团队通讯",
        "role-manager": "角色管理",
        "daily-session-hub": "任务管理",
        "personality-workshop": "人格工坊",
    }

    with _connect() as conn:
        sql = """
            SELECT plugin_id,
                   COUNT(*) AS entry_count,
                   SUM(praised_count) AS pat_count,
                   SUM(CASE WHEN source = 'session' THEN 1 ELSE 0 END) AS session_count,
                   SUM(CASE WHEN source = 'action' THEN 1 ELSE 0 END) AS action_count,
                   MAX(created_at) AS last_active_at
            FROM praise_entries
            WHERE (? = 0 OR created_at >= ?)
            GROUP BY plugin_id
        """
        rows = {r["plugin_id"]: dict(r) for r in conn.execute(sql, (cutoff, cutoff)).fetchall()}

        fail_rows = conn.execute(
            """
            SELECT plugin_id, feature_name, intent, attempts, last_error, updated_at
            FROM tracked_sessions
            WHERE status IN ('failed', 'ignored') OR attempts >= 2
            ORDER BY updated_at DESC
            LIMIT 12
            """
        ).fetchall()

    branches: list[dict[str, Any]] = []
    seen = set()
    all_ids = branch_order + [pid for pid in rows.keys() if pid not in branch_order]
    total_entries = 0
    total_pats = 0

    for pid in all_ids:
        if pid in seen:
            continue
        seen.add(pid)
        prof = get_plugin_profile(pid)
        r = rows.get(pid, {})
        c_info = counts.get("by_plugin", {}).get(pid, {})
        ec = int(r.get("entry_count") or 0)
        pc = int(r.get("pat_count") or 0)
        total_entries += ec
        total_pats += pc
        branches.append(
            {
                "plugin_id": pid,
                "name": branch_labels.get(pid, prof["name"]),
                "entry_count": ec,
                "pat_count": pc,
                "session_count": int(r.get("session_count") or 0),
                "action_count": int(r.get("action_count") or 0),
                "tracking": int(c_info.get("tracking") or 0),
                "unread": int(c_info.get("unread") or 0),
                "last_active_at": int(r.get("last_active_at") or 0),
            }
        )

    return {
        "range": range_key,
        "total_entries": total_entries,
        "total_pats": total_pats,
        "active_branches": sum(1 for b in branches if b["entry_count"] > 0),
        "branches": branches,
        "queue": queue,
        "friction_samples": [dict(r) for r in fail_rows],
        "reports": list_loop_reports(limit=10),
    }


def save_loop_report(
    *,
    range_key: str,
    title: str,
    health_summary: str,
    detours_note: str = "",
    next_directions: str = "",
    kpi: dict[str, Any] | None = None,
    conversation_id: str = "",
) -> dict[str, Any]:
    init_db()
    rid = f"lp_{secrets.token_hex(6)}"
    now_ts = int(time.time())
    with _connect() as conn:
        conn.execute(
            """
            INSERT INTO loop_reports
                (id, range_key, title, health_summary, detours_note, next_directions, kpi_json, conversation_id, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                rid,
                range_key or "week",
                title.strip(),
                health_summary.strip(),
                detours_note.strip(),
                next_directions.strip(),
                json.dumps(kpi or {}, ensure_ascii=False),
                conversation_id.strip(),
                now_ts,
            ),
        )
        row = conn.execute("SELECT * FROM loop_reports WHERE id = ?", (rid,)).fetchone()
    return _row_to_report(row)


def update_loop_report_conversation(report_id: str, conversation_id: str) -> None:
    init_db()
    with _connect() as conn:
        conn.execute(
            "UPDATE loop_reports SET conversation_id = ? WHERE id = ?",
            (conversation_id.strip(), report_id.strip()),
        )


def _row_to_report(r: sqlite3.Row) -> dict[str, Any]:
    try:
        kpi = json.loads(r["kpi_json"] or "{}")
    except Exception:
        kpi = {}
    return {
        "id": r["id"],
        "range_key": r["range_key"],
        "title": r["title"],
        "health_summary": r["health_summary"],
        "detours_note": r["detours_note"],
        "next_directions": r["next_directions"],
        "kpi": kpi,
        "conversation_id": r["conversation_id"],
        "created_at": int(r["created_at"]),
    }


def list_loop_reports(limit: int = 10) -> list[dict[str, Any]]:
    init_db()
    with _connect() as conn:
        rows = conn.execute(
            "SELECT * FROM loop_reports ORDER BY created_at DESC LIMIT ?",
            (max(1, min(int(limit or 10), 50)),),
        ).fetchall()
    return [_row_to_report(r) for r in rows]


def register_tracked_session(
    *,
    conversation_id: str,
    plugin_id: str,
    feature_name: str = "",
    intent: str = "",
    start_turn_count: int = 0,
    priority: int = 0,
    origin_type: str = "explicit",
) -> dict[str, Any]:
    init_db()
    cid = (conversation_id or "").strip()
    pid = (plugin_id or "system-control").strip()
    if not cid:
        raise ValueError("conversation_id 不能为空")
    now_ts = int(time.time())
    prio = 0 if int(priority) == 0 else 1
    orig = origin_type if origin_type in ("explicit", "discovered") else "explicit"

    with _connect() as conn:
        existing = conn.execute(
            "SELECT * FROM tracked_sessions WHERE conversation_id = ? AND plugin_id = ?",
            (cid, pid),
        ).fetchone()
        if existing:
            conn.execute(
                """
                UPDATE tracked_sessions
                SET feature_name = CASE WHEN ? != '' THEN ? ELSE feature_name END,
                    intent = CASE WHEN ? != '' THEN ? ELSE intent END,
                    priority = MIN(priority, ?),
                    origin_type = CASE WHEN ? = 'explicit' THEN 'explicit' ELSE origin_type END,
                    status = CASE WHEN status = 'failed' THEN 'tracking' ELSE status END,
                    updated_at = ?
                WHERE id = ?
                """,
                (
                    feature_name.strip(),
                    feature_name.strip(),
                    intent.strip(),
                    intent.strip(),
                    prio,
                    orig,
                    now_ts,
                    existing["id"],
                ),
            )
            row = conn.execute("SELECT * FROM tracked_sessions WHERE id = ?", (existing["id"],)).fetchone()
            return _row_to_tracked(row)

        tid = f"tr_{secrets.token_hex(6)}"
        conn.execute(
            """
            INSERT INTO tracked_sessions
                (id, conversation_id, plugin_id, feature_name, intent, start_turn_count,
                 priority, origin_type, status, last_transcript_mtime, last_digest_hash,
                 entry_id, attempts, last_error, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'tracking', 0, '', '', 0, '', ?, ?)
            """,
            (
                tid,
                cid,
                pid,
                feature_name.strip(),
                intent.strip(),
                max(0, int(start_turn_count or 0)),
                prio,
                orig,
                now_ts,
                now_ts,
            ),
        )
        row = conn.execute("SELECT * FROM tracked_sessions WHERE id = ?", (tid,)).fetchone()
        return _row_to_tracked(row)


def boost_plugin_priority(plugin_id: str) -> int:
    """Promote tracking sessions of the currently viewed plugin to P0 so they get processed first."""
    init_db()
    pid = (plugin_id or "").strip()
    if not pid or pid == "all":
        return 0
    with _connect() as conn:
        cur = conn.execute(
            "UPDATE tracked_sessions SET priority = 0, updated_at = ? WHERE plugin_id = ? AND status = 'tracking'",
            (int(time.time()), pid),
        )
        return int(cur.rowcount or 0)


def list_tracked_sessions(statuses: tuple[str, ...] = ("tracking", "harvested")) -> list[dict[str, Any]]:
    init_db()
    placeholders = ",".join("?" for _ in statuses)
    with _connect() as conn:
        rows = conn.execute(
            f"""
            SELECT * FROM tracked_sessions
            WHERE status IN ({placeholders})
            ORDER BY
                CASE WHEN status = 'tracking' THEN 0 ELSE 1 END ASC,
                priority ASC,
                updated_at DESC
            """,
            statuses,
        ).fetchall()
    return [_row_to_tracked(r) for r in rows]


def update_tracked_session(
    tracked_id: str,
    *,
    status: str | None = None,
    priority: int | None = None,
    last_transcript_mtime: float | None = None,
    last_digest_hash: str | None = None,
    entry_id: str | None = None,
    attempts: int | None = None,
    last_error: str | None = None,
) -> None:
    init_db()
    sets: list[str] = ["updated_at = ?"]
    vals: list[Any] = [int(time.time())]
    if status is not None:
        sets.append("status = ?")
        vals.append(status)
    if priority is not None:
        sets.append("priority = ?")
        vals.append(0 if int(priority) == 0 else 1)
    if last_transcript_mtime is not None:
        sets.append("last_transcript_mtime = ?")
        vals.append(float(last_transcript_mtime))
    if last_digest_hash is not None:
        sets.append("last_digest_hash = ?")
        vals.append(last_digest_hash)
    if entry_id is not None:
        sets.append("entry_id = ?")
        vals.append(entry_id)
    if attempts is not None:
        sets.append("attempts = ?")
        vals.append(int(attempts))
    if last_error is not None:
        sets.append("last_error = ?")
        vals.append(last_error[:300])
    vals.append(tracked_id)
    with _connect() as conn:
        conn.execute(f"UPDATE tracked_sessions SET {', '.join(sets)} WHERE id = ?", vals)
