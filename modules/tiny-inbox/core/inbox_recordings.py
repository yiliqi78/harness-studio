#!/usr/bin/env python3
"""团队通讯「录音」通道核心模块。

职责：
1. 通用标准录音接入接口（ingest_recordings），不绑定单一平台；
2. 基于原平台总结与待办的结构化清洗、个人相关任务识别、自动写入待办及 Markdown 分享导出；
3. 双源增量同步（得到大脑 Get笔记、飞书妙记）与飞书群聊妙记链接自动提取；
4. 「仅同步从现在开始的新录音」水位线与首次初始化扫码/OAuth 自动绑定会话管理。
"""

from __future__ import annotations

import base64
import contextlib
import hashlib
import json
import os
import re
import secrets
import shutil
import sqlite3
import subprocess
import tempfile
import threading
import time
from datetime import datetime
from pathlib import Path
from typing import Any

import inbox_profile
import inbox_sources
import inbox_store

TIMEZONE = inbox_store.TIMEZONE
INBOX_DIR = inbox_store.INBOX_DIR
RECORDINGS_STATE_PATH = INBOX_DIR / "recordings_state.json"

GETNOTE_AUDIO_TYPES = {
    "audio",
    "meeting",
    "local_audio",
    "internal_record",
    "class_audio",
    "recorder_audio",
    "recorder_flash_audio",
}

PROVIDER_LABELS = {
    "getnote": "得到大脑",
    "feishu_minutes": "飞书妙记",
    "feishu_group_link": "飞书群录音",
    "feishu_group_note": "群会议纪要",
    "feishu_group_getnote": "群笔记链接",
}

FEISHU_MINUTE_URL_RE = re.compile(
    r"https?://[a-zA-Z0-9._-]*(?:feishu\.cn|larkoffice\.com|larksuite\.com)/minutes/([a-zA-Z0-9_-]{8,64})(?:\?[^\s\"'<>）)]*)?",
    re.I,
)
GETNOTE_URL_RE = re.compile(
    r"https?://(?:www\.|d\.)?biji\.com/note/(?:share_note/)?([a-zA-Z0-9_-]{6,64})(?:\?[^\s\"'<>）)]*)?",
    re.I,
)
URL_RE = re.compile(r"https?://[^\s\"'<>）)\]]+", re.I)

_TODO_SECTION_RE = re.compile(
    r"(?:待办|行动项|下一步|后续安排|任务清单|跟进事项|action\s*items?|next\s*steps?|to-?dos?)",
    re.I,
)
_HEADING_RE = re.compile(r"^(#{1,6})\s+(.*)$")
_LIST_ITEM_RE = re.compile(r"^\s*(?:[-*+•]|\d+[.、)])\s*(?:\[(?P<done>[ xX✓✔])\]\s*)?(?P<body>.+)$")
_ASSIGNEE_EXPLICIT_RE = re.compile(
    r"(?:^|[\s(（【\[,，;；])(?:负责人|执行人|跟进人|责任人|owner|assignee)\s*[:：]\s*([A-Za-z][A-Za-z0-9_.-]{1,20}|[\u4e00-\u9fa5]{1,5})(?=$|[\s,，;；。()（）/|])",
    re.I,
)
_ASSIGNEE_LEADING_RE = re.compile(
    r"^(?:@|【|\[)?([A-Za-z][A-Za-z0-9_.-]{1,24}|[\u4e00-\u9fa5]{2,4}(?:负责人|同学|老师|总监|经理|等)?|[\u4e00-\u9fa5]{2,5})(?:】|\])?\s*(?:[:：]|负责|跟进|处理|确认|整理|输出|对接|联系|推动|提交|安排|补充|完成)"
)
_DUE_RE = re.compile(
    r"(?:截止|时间|deadline|due)\s*[:：]\s*([^\s,，;；。()（）]+)|(\d{4}[-/年]\d{1,2}[-/月]\d{1,2}日?|\d{1,2}月\d{1,2}日|本周[一二三四五六日末]?|下周[一二三四五六日末]?|明天|后天|今天|月底前)",
    re.I,
)
_HTML_TAG_RE = re.compile(r"</?(?:p|br|div|span|b|i|u|strong|em)\b[^>]*>", re.I)

_STATE_LOCK = threading.RLock()
_AUTH_LOCK = threading.RLock()
_AUTH_SESSIONS: dict[str, dict[str, Any]] = {}


def _build_exec_env() -> dict[str, str]:
    env = os.environ.copy()
    env["LARKSUITE_CLI_NO_UPDATE_NOTIFIER"] = "1"
    env["LARKSUITE_CLI_NO_SKILLS_NOTIFIER"] = "1"
    extra_paths = [
        str(Path.home() / ".local" / "bin"),
        "/opt/homebrew/bin",
        "/usr/local/bin",
        "/usr/bin",
        "/bin",
    ]
    parts = [p for p in env.get("PATH", "").split(":") if p]
    for p in reversed(extra_paths):
        if p not in parts:
            parts.insert(0, p)
    env["PATH"] = ":".join(parts)
    return env


def _find_bin(name: str) -> str:
    env = _build_exec_env()
    found = shutil.which(name, path=env.get("PATH", ""))
    if found:
        return found
    for cand in (
        Path.home() / ".local" / "bin" / name,
        Path("/opt/homebrew/bin") / name,
        Path("/usr/local/bin") / name,
        Path.home() / ".npm-global" / "bin" / name,
    ):
        if cand.is_file() and os.access(cand, os.X_OK):
            return str(cand)
    return ""


def _parse_ts(val: Any, fallback: float | None = None) -> float:
    if isinstance(val, (int, float)) and val > 0:
        f = float(val)
        return f / 1000.0 if f > 1e12 else f
    s = str(val or "").strip()
    if s.isdigit():
        f = float(s)
        return f / 1000.0 if f > 1e12 else f
    if s:
        s_norm = s.replace("Z", "+00:00").replace("/", "-")
        with contextlib.suppress(ValueError):
            dt = datetime.fromisoformat(s_norm)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=TIMEZONE)
            return dt.timestamp()
        for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d"):
            with contextlib.suppress(ValueError):
                return datetime.strptime(s_norm[:19], fmt).replace(tzinfo=TIMEZONE).timestamp()
    return float(fallback if fallback is not None else time.time())


def _fmt_ts(ts: float) -> str:
    if not ts or ts <= 0:
        return ""
    return datetime.fromtimestamp(ts, TIMEZONE).strftime("%Y-%m-%d %H:%M:%S")


def _fmt_duration(sec: int | float | None) -> str:
    if not sec or sec <= 0:
        return ""
    s = int(round(float(sec)))
    h, rem = divmod(s, 3600)
    m, sec_r = divmod(rem, 60)
    if h:
        return f"{h} 小时 {m} 分钟" if m else f"{h} 小时"
    if m:
        return f"{m} 分钟"
    return f"{sec_r} 秒"


def _default_state() -> dict[str, Any]:
    now = int(time.time())
    return {
        "initialized": False,
        "owner_aliases": [],
        "auto_extract_group_links": True,
        "poll_interval_sec": 120,
        "providers": {
            "getnote": {
                "enabled": False,
                "since_ts": now,
                "last_sync_ts": 0,
                "last_error": "",
                "synced_count": 0,
            },
            "feishu_minutes": {
                "enabled": False,
                "since_ts": now,
                "last_sync_ts": 0,
                "last_error": "",
                "synced_count": 0,
            },
        },
    }


def load_recordings_state() -> dict[str, Any]:
    with _STATE_LOCK:
        base = _default_state()
        if not RECORDINGS_STATE_PATH.is_file():
            return base
        try:
            raw = json.loads(RECORDINGS_STATE_PATH.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return base
        if not isinstance(raw, dict):
            return base
        merged = {**base, **raw}
        provs = dict(base["providers"])
        raw_provs = raw.get("providers") if isinstance(raw.get("providers"), dict) else {}
        for k, v in raw_provs.items():
            if isinstance(v, dict):
                provs[k] = {**provs.get(k, {"enabled": False, "since_ts": int(time.time()), "last_sync_ts": 0, "last_error": "", "synced_count": 0}), **v}
        merged["providers"] = provs
        return merged


def save_recordings_state(state: dict[str, Any]) -> dict[str, Any]:
    with _STATE_LOCK:
        RECORDINGS_STATE_PATH.parent.mkdir(parents=True, exist_ok=True)
        tmp = RECORDINGS_STATE_PATH.with_suffix(f".tmp.{os.getpid()}.{threading.get_ident()}")
        tmp.write_text(json.dumps(state, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        with contextlib.suppress(OSError):
            os.chmod(tmp, 0o600)
        tmp.replace(RECORDINGS_STATE_PATH)
        return state


def update_recordings_config(patch: dict[str, Any]) -> dict[str, Any]:
    """更新录音通道配置。首次启用某渠道时自动将水位线置为当前时刻（只同步从现在开始的新录音）。"""
    with _STATE_LOCK:
        state = load_recordings_state()
        now = int(time.time())
        if "auto_extract_group_links" in patch:
            state["auto_extract_group_links"] = bool(patch["auto_extract_group_links"])
        if "poll_interval_sec" in patch:
            with contextlib.suppress(ValueError, TypeError):
                state["poll_interval_sec"] = max(30, min(3600, int(patch["poll_interval_sec"])))
        if isinstance(patch.get("owner_aliases"), list):
            state["owner_aliases"] = [str(x).strip() for x in patch["owner_aliases"] if str(x).strip()][:20]
        if isinstance(patch.get("shared_roots"), list):
            state["shared_roots"] = [str(x).strip() for x in patch["shared_roots"] if str(x).strip()][:10]
        if isinstance(patch.get("providers"), dict):
            for pid, pcfg in patch["providers"].items():
                if pid not in state["providers"] or not isinstance(pcfg, dict):
                    continue
                cur = dict(state["providers"][pid])
                was_enabled = bool(cur.get("enabled"))
                if "enabled" in pcfg:
                    cur["enabled"] = bool(pcfg["enabled"])
                    if cur["enabled"] and not was_enabled and not pcfg.get("since_ts"):
                        cur["since_ts"] = now
                if pcfg.get("reset_since_now"):
                    cur["since_ts"] = now
                elif "since_ts" in pcfg and pcfg["since_ts"]:
                    cur["since_ts"] = int(_parse_ts(pcfg["since_ts"], now))
                state["providers"][pid] = cur
        if any(p.get("enabled") for p in state["providers"].values()) or state.get("auto_extract_group_links"):
            state["initialized"] = True
        return save_recordings_state(state)


# ───────── 身份识别与任务清洗 ─────────

def _owner_names(extra_aliases: list[str] | None = None) -> list[str]:
    p = inbox_profile.profile()
    state = load_recordings_state()
    cands: list[str] = []
    for n in [p.get("owner_name"), *(p.get("owner_mention_names") or []), *(state.get("owner_aliases") or []), *(extra_aliases or [])]:
        s = str(n or "").strip()
        if s and s != inbox_profile.DEFAULT_OWNER and s not in cands:
            cands.append(s)
    return cands


def _clean_md_text(text: str) -> str:
    t = str(text or "").replace("\r\n", "\n").replace("\r", "\n")
    t = _HTML_TAG_RE.sub("", t)
    t = re.sub(r"\n{3,}", "\n\n", t).strip()
    return t


def _strip_md_inline(text: str) -> str:
    s = str(text or "")
    s = re.sub(r"\*\*(.+?)\*\*", r"\1", s)
    s = re.sub(r"`([^`]+)`", r"\1", s)
    s = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", s)
    return re.sub(r"\s+", " ", s).strip()


def _extract_highlights(summary_md: str, limit: int = 5) -> list[str]:
    highlights: list[str] = []
    in_todo = False
    for raw_line in (summary_md or "").splitlines():
        line = raw_line.strip()
        if not line:
            continue
        hm = _HEADING_RE.match(line)
        if hm:
            in_todo = bool(_TODO_SECTION_RE.search(hm.group(2)))
            continue
        if in_todo:
            continue
        lm = _LIST_ITEM_RE.match(line)
        if not lm:
            continue
        txt = _strip_md_inline(lm.group("body"))
        if len(txt) < 6 or re.match(r"^(?:录音时间|时长|参与人数|来源|日期)\s*[:：]", txt):
            continue
        highlights.append(txt[:160])
        if len(highlights) >= limit:
            break
    if not highlights and summary_md:
        for para in re.split(r"\n\s*\n", summary_md):
            clean = _strip_md_inline(re.sub(r"^#+\s*", "", para.strip()))
            if len(clean) >= 12:
                highlights.append(clean[:180])
                if len(highlights) >= 2:
                    break
    return highlights


def _extract_todos_from_markdown(summary_md: str) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    in_todo_sec = False
    todo_heading_level = 0
    for raw_line in (summary_md or "").splitlines():
        line = raw_line.strip()
        if not line:
            continue
        hm = _HEADING_RE.match(line)
        if hm:
            lvl = len(hm.group(1))
            htext = hm.group(2)
            if _TODO_SECTION_RE.search(htext):
                in_todo_sec = True
                todo_heading_level = lvl
            elif in_todo_sec and lvl <= todo_heading_level:
                in_todo_sec = False
            continue
        if re.match(r"^\*\*[^*]{2,20}\*\*\s*[:：]?$", line) and _TODO_SECTION_RE.search(line):
            in_todo_sec = True
            todo_heading_level = 6
            continue
        # 支持纯文本小标题行（如「本次会议 TODO：」「会议待办：」）
        if len(line) <= 28 and re.search(r"[:：]\s*$", line) and _TODO_SECTION_RE.search(line) and not _LIST_ITEM_RE.match(line):
            in_todo_sec = True
            todo_heading_level = 6
            continue
        lm = _LIST_ITEM_RE.match(line)
        if lm:
            body = _strip_md_inline(lm.group("body"))
            # 支持「- 下一步分工：Tiny 探索...；看门重构...」按分号拆出独立待办
            m_split = re.match(r"^(?:下一步分工|后续分工|任务分工|行动项|下一步|待办)\s*[:：]\s*(.+)$", body)
            if m_split:
                for seg in re.split(r"[;；]\s*", m_split.group(1)):
                    seg_clean = seg.strip(" 。；;")
                    if len(seg_clean) >= 4:
                        items.append({"title": seg_clean, "done": False})
                continue
            if in_todo_sec or lm.group("done") is not None:
                if len(body) >= 3:
                    items.append({"title": body, "done": (lm.group("done") or "").strip() not in ("",)})
            continue
        # 离开纯文本待办小节（遇到非列表的普通长段结尾提示）
        if in_todo_sec and todo_heading_level == 6 and len(line) >= 8 and not re.match(r"^\s", raw_line):
            in_todo_sec = False
    return items


_NON_PERSON_PREFIXES = {
    "需要", "尽快", "后续", "本周", "下周", "明天", "今天", "会议", "项目", "产品", "开发",
    "大家", "全员", "团队", "同步", "统一", "一起", "共同", "优先", "继续", "持续", "及时",
    "定期", "定时", "自动", "手动", "全面", "重点", "重新", "直接", "建议", "计划", "安排",
    "支持", "新增", "优化", "调整", "修复", "排查", "检查", "补充", "明确", "落实", "推进",
    "讨论", "沟通", "评估", "梳理", "核对", "汇总", "整理", "准备", "对接", "跟进", "完成",
}


def _parse_task_fields(raw_item: Any) -> dict[str, Any] | None:
    if isinstance(raw_item, str):
        title = _strip_md_inline(raw_item)
        assignee = ""
        due = ""
        done = False
    elif isinstance(raw_item, dict):
        title = _strip_md_inline(
            str(raw_item.get("title") or raw_item.get("content") or raw_item.get("text") or raw_item.get("desc") or "")
        )
        assignee = str(
            raw_item.get("assignee")
            or raw_item.get("owner")
            or raw_item.get("owner_name")
            or raw_item.get("responsible")
            or ""
        ).strip()
        due = str(raw_item.get("due") or raw_item.get("deadline") or raw_item.get("due_time") or "").strip()
        done = bool(raw_item.get("done") or raw_item.get("completed"))
    else:
        return None
    if not title or len(title) < 2:
        return None
    if not assignee:
        m = _ASSIGNEE_EXPLICIT_RE.search(title)
        if m:
            assignee = m.group(1).strip()
        else:
            m2 = _ASSIGNEE_LEADING_RE.match(title)
            if m2:
                cand = m2.group(1).strip()
                if cand not in _NON_PERSON_PREFIXES:
                    assignee = cand
    if not due:
        dm = _DUE_RE.search(title)
        if dm:
            due = (dm.group(1) or dm.group(2) or "").strip()
    return {"title": title[:260], "assignee": assignee[:40], "due": due[:40], "done": done}


def _edit_distance_le1(a: str, b: str) -> bool:
    """判断两个等长英文词是否仅相差 1 个字符（用于 ASR 听写错字如 Tany vs Tiny）。"""
    if len(a) != len(b) or len(a) < 3:
        return False
    if a[0] != b[0] or a[-1] != b[-1]:
        return False
    diff = sum(1 for x, y in zip(a, b) if x != y)
    return diff == 1


def _extract_meta_from_summary(summary_md: str) -> tuple[int, int]:
    """当原平台未返回结构化时长/人数时，从总结里的「录音信息」兜底提取。"""
    dur_sec = 0
    p_count = 0
    head = (summary_md or "")[:1200]
    m_hm = re.search(r"时长\s*\*?\*?\s*[:：]\s*约?\s*(\d+)\s*(?:小时|h)\s*(\d+)?\s*(?:分钟|分|min)?", head, re.I)
    if m_hm:
        dur_sec = int(m_hm.group(1)) * 3600 + int(m_hm.group(2) or 0) * 60
    else:
        m_m = re.search(r"时长\s*\*?\*?\s*[:：]\s*约?\s*(\d+)\s*(?:分钟|分|min)", head, re.I)
        if m_m:
            dur_sec = int(m_m.group(1)) * 60
    m_p = re.search(r"参与人数\s*\*?\*?\s*[:：]\s*约?\s*(\d+)\s*人", head)
    if m_p:
        p_count = int(m_p.group(1))
    return dur_sec, p_count


def clean_summary_for_display(summary_md: str) -> str:
    """去掉原平台总结头部重复的「录音信息」元数据块与装饰性 emoji 标题，只保留实质纪要。"""
    text = _clean_md_text(summary_md)
    if not text:
        return ""
    lines = text.splitlines()
    out: list[str] = []
    skip_meta_block = False
    meta_level = 0
    for idx, line in enumerate(lines):
        s = line.strip()
        hm = _HEADING_RE.match(s)
        if hm:
            lvl = len(hm.group(1))
            htext = re.sub(r"^[\U0001F300-\U0001FAFF\u2600-\u27BF\s]+", "", hm.group(2)).strip()
            if re.match(r"^(?:录音信息|会议信息|基本信息)$", htext):
                skip_meta_block = True
                meta_level = lvl
                continue
            if skip_meta_block and lvl <= meta_level:
                skip_meta_block = False
            if idx < 4 and re.match(r"^(?:智能总结|录音总结|会议总结)$", htext):
                # 顶部自带的总标题与外层区块标题重复，跳过
                continue
            out.append(f"{hm.group(1)} {htext}")
            continue
        if skip_meta_block:
            if not s or _LIST_ITEM_RE.match(s) or re.match(r"^!\[.*\]\(.*\)$", s):
                continue
            skip_meta_block = False
        # 跳过头部零散的纯元数据列表行
        if len(out) < 3 and _LIST_ITEM_RE.match(s):
            body = _strip_md_inline(_LIST_ITEM_RE.match(s).group("body"))
            if re.match(r"^(?:录音时间|时长|参与人数|内容类型|会议时间)\s*[:：]", body):
                continue
        out.append(line)
    cleaned = "\n".join(out).strip()
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned)
    return cleaned or text


def _classify_task_relevance(
    task: dict[str, Any],
    *,
    owner_names: list[str],
    is_solo_recording: bool,
) -> tuple[str, str]:
    """返回 (relevance, reason): direct / review / other。"""
    title = task.get("title") or ""
    assignee = task.get("assignee") or ""
    title_low = title.lower()
    assignee_low = assignee.lower()

    def _matches_owner(text_low: str) -> str:
        if not text_low:
            return ""
        for name in owner_names:
            nl = name.lower()
            if len(nl) >= 2 and nl in text_low:
                return name
        return ""

    def _fuzzy_owner(text: str) -> tuple[str, str]:
        if not text:
            return "", ""
        latin_owners = [n for n in owner_names if re.fullmatch(r"[A-Za-z]{3,20}", n)]
        if not latin_owners:
            return "", ""
        for token in re.findall(r"[A-Za-z]{3,20}", text):
            tl = token.lower()
            for owner in latin_owners:
                if _edit_distance_le1(tl, owner.lower()):
                    return owner, token
        return "", ""

    if _matches_owner(assignee_low) or assignee in {"我", "本人", "自己"}:
        return "direct", f"指派给 {assignee or (owner_names[0] if owner_names else '你')}"
    fuzzy_owner, raw_tok = _fuzzy_owner(assignee)
    if fuzzy_owner:
        return "direct", f"语音识别疑似「{fuzzy_owner}」（原文 {raw_tok}）"
    if _matches_owner(title_low):
        return "direct", "任务内容直接提到你"
    fuzzy_owner2, raw_tok2 = _fuzzy_owner(title)
    if fuzzy_owner2:
        return "direct", f"语音识别疑似提到「{fuzzy_owner2}」（原文 {raw_tok2}）"
    if re.search(r"(?:^|[\s，,])(?:我来|我负责|我这边|我自己|需要我)", title):
        return "direct", "任务涉及你本人跟进"
    if assignee and assignee not in {"大家", "全员", "团队", "所有人", "待定", "未定"}:
        return "other", f"指派给 {assignee}"
    if is_solo_recording:
        return "direct", "个人录音待办"
    return "review", "未明确负责人，待你确认"


def clean_recording_payload(
    item: dict[str, Any],
    *,
    owner_aliases: list[str] | None = None,
) -> dict[str, Any]:
    """把原平台录音对象结构化清洗为统一文档结构。"""
    provider = re.sub(r"[^a-z0-9_-]+", "_", str(item.get("provider") or "recording").strip().lower()).strip("_") or "recording"
    provider_label = str(item.get("provider_label") or PROVIDER_LABELS.get(provider) or provider).strip()
    raw_id = str(item.get("id") or item.get("minute_token") or item.get("note_id") or item.get("url") or "").strip()
    if not raw_id:
        raw_id = hashlib.sha1(f"{provider}:{item.get('title','')}:{item.get('ts','')}".encode("utf-8")).hexdigest()[:16]

    ts = _parse_ts(item.get("ts") or item.get("recorded_at") or item.get("created_at"))
    recorded_at = str(item.get("recorded_at") or _fmt_ts(ts))
    title = _strip_md_inline(str(item.get("title") or "")) or f"{provider_label}录音 {recorded_at[:16]}"
    summary_md = _clean_md_text(str(item.get("summary") or item.get("summary_md") or item.get("content") or ""))
    transcript = _clean_md_text(str(item.get("transcript") or item.get("audio_original") or ""))
    url = str(item.get("url") or item.get("note_url") or "").strip()
    pending_auth = bool(item.get("pending_auth"))

    duration_sec = 0
    with contextlib.suppress(ValueError, TypeError):
        duration_sec = max(0, int(float(item.get("duration_sec") or 0)))

    participants: list[str] = []
    for p in item.get("participants") or []:
        s = str(p.get("name") if isinstance(p, dict) else p).strip()
        if s and s not in participants:
            participants.append(s)

    fb_dur, fb_pcount = _extract_meta_from_summary(summary_md)
    if duration_sec <= 0 and fb_dur > 0:
        duration_sec = fb_dur
    participant_count = len(participants) or int(item.get("participant_count") or 0) or fb_pcount

    note_type = str(item.get("note_type") or item.get("recording_type") or "").strip()
    is_solo = note_type in {"audio", "local_audio", "recorder_audio", "recorder_flash_audio"} and participant_count <= 1
    owner_names = _owner_names(owner_aliases)

    # 合并原平台待办与总结 Markdown 里出现的待办段落并去重
    raw_todos: list[Any] = []
    if isinstance(item.get("platform_todos"), list):
        raw_todos.extend(item["platform_todos"])
    if isinstance(item.get("todos"), list):
        raw_todos.extend(item["todos"])
    raw_todos.extend(_extract_todos_from_markdown(summary_md))

    seen_norm: set[str] = set()
    tasks: list[dict[str, Any]] = []
    for rt in raw_todos:
        parsed = _parse_task_fields(rt)
        if not parsed:
            continue
        norm = re.sub(r"[\s，。、；;,.!！?？:：\-—]+", "", parsed["title"].lower())
        if not norm or norm in seen_norm:
            continue
        seen_norm.add(norm)
        rel, reason = _classify_task_relevance(parsed, owner_names=owner_names, is_solo_recording=is_solo)
        tid = hashlib.sha1(f"{raw_id}:{norm}".encode("utf-8")).hexdigest()[:10]
        tasks.append(
            {
                "id": tid,
                "title": parsed["title"],
                "assignee": parsed["assignee"],
                "due": parsed["due"],
                "done": bool(parsed["done"]),
                "relevance": rel,
                "reason": reason,
                "added_to_todo": rel == "direct",
            }
        )

    highlights = _extract_highlights(summary_md)
    chapters: list[dict[str, str]] = []
    for ch in item.get("chapters") or []:
        if isinstance(ch, dict):
            ct = _strip_md_inline(str(ch.get("title") or ch.get("headline") or ch.get("summary") or ""))
            if ct:
                chapters.append({"time": str(ch.get("time") or ch.get("start") or ""), "title": ct[:140]})

    return {
        "schema": "recording_v1",
        "id": raw_id,
        "provider": provider,
        "provider_label": provider_label,
        "note_type": note_type,
        "title": title[:200],
        "ts": ts,
        "recorded_at": recorded_at[:32],
        "duration_sec": duration_sec,
        "duration_label": _fmt_duration(duration_sec),
        "participants": participants[:30],
        "participant_count": participant_count,
        "summary_md": summary_md[:30000],
        "summary_display_md": clean_summary_for_display(summary_md)[:30000],
        "highlights": highlights,
        "tasks": tasks[:60],
        "chapters": chapters[:40],
        "transcript": transcript[:120000],
        "has_transcript": bool(transcript),
        "source_url": url[:1000],
        "origin_channel": str(item.get("origin_channel") or "")[:120],
        "origin_sender": str(item.get("origin_sender") or "")[:80],
        "origin_uid": str(item.get("origin_uid") or "")[:240],
        "pending_auth": pending_auth,
    }


def render_recording_markdown(rec: dict[str, Any], *, include_transcript: bool = False) -> str:
    """将结构化录音渲染成清晰、可直接分享的 Markdown 文档。"""
    title = rec.get("title") or "未命名录音"
    lines = [f"# {title}", ""]
    meta = [f"- 来源：{rec.get('provider_label') or rec.get('provider') or '录音'}"]
    if rec.get("recorded_at"):
        meta.append(f"- 时间：{rec['recorded_at']}")
    if rec.get("duration_label"):
        meta.append(f"- 时长：{rec['duration_label']}")
    if rec.get("participants"):
        meta.append(f"- 参与人：{'、'.join(rec['participants'][:12])}")
    if rec.get("origin_channel"):
        origin = rec["origin_channel"]
        if rec.get("origin_sender"):
            origin += f"（由 {rec['origin_sender']} 分享）"
        meta.append(f"- 群聊来源：{origin}")
    if rec.get("source_url"):
        meta.append(f"- 原始链接：{rec['source_url']}")
    lines.extend(meta)
    lines.append("")

    if rec.get("pending_auth"):
        lines.extend(
            [
                "## 待同步全文",
                "",
                "已从群聊中提取到该录音链接。完成飞书妙记扫码授权后，系统将自动补拉会议总结、待办与转写原文。",
                "",
            ]
        )

    summary_md = (rec.get("summary_md") or "").strip()
    if summary_md:
        lines.extend(["## 录音总结", "", summary_md, ""])

    tasks = rec.get("tasks") or []
    if tasks:
        lines.extend(["## 识别出的待办任务", ""])
        direct = [t for t in tasks if t.get("relevance") == "direct"]
        review = [t for t in tasks if t.get("relevance") == "review"]
        others = [t for t in tasks if t.get("relevance") not in {"direct", "review"}]

        def _fmt_task(t: dict[str, Any]) -> str:
            box = "x" if t.get("done") else " "
            parts = [t.get("title") or ""]
            tags = []
            if t.get("assignee"):
                tags.append(f"负责人：{t['assignee']}")
            if t.get("due"):
                tags.append(f"时间：{t['due']}")
            if tags:
                parts.append(f"（{'，'.join(tags)}）")
            return f"- [{box}] {''.join(parts)}"

        if direct:
            lines.append("### 与你直接相关")
            lines.extend(_fmt_task(t) for t in direct)
            lines.append("")
        if review:
            lines.append("### 待你确认")
            lines.extend(_fmt_task(t) for t in review)
            lines.append("")
        if others:
            lines.append("### 其他参会人任务")
            lines.extend(_fmt_task(t) for t in others)
            lines.append("")

    if include_transcript and rec.get("transcript"):
        lines.extend(["## 转写原文", "", rec["transcript"], ""])

    return "\n".join(lines).rstrip() + "\n"


def _append_recording_todos_to_file(uid: str, title: str, direct_tasks: list[dict[str, Any]], ts_str: str) -> None:
    if not direct_tasks:
        return
    todo_path = inbox_profile.todo_file()
    todo_path.parent.mkdir(parents=True, exist_ok=True)
    today = datetime.now(TIMEZONE).strftime("%Y-%m-%d")
    if not todo_path.is_file():
        todo_path.write_text(
            f"---\ntitle: 飞书待办暂存清单\ntype: inbox-staging\nupdated: {today}\n---\n\n"
            "# 飞书待办暂存清单\n\n## 待确认事项\n\n## 已合并 / 已处理\n",
            encoding="utf-8",
        )
    content = todo_path.read_text(encoding="utf-8")
    new_lines: list[str] = []
    for t in direct_tasks:
        marker = f"{uid}#{t['id']}"
        if marker in content:
            continue
        new_lines.append(f"- [ ] [{ts_str[5:16]}] 录音 · {title}：{t['title']}（`{marker}`）")
    if not new_lines:
        return
    anchor = "## 待确认事项"
    block = "\n".join(new_lines)
    if anchor in content:
        head, tail = content.split(anchor, 1)
        content = f"{head}{anchor}\n\n{block}{tail}"
    else:
        content = content.rstrip() + "\n\n" + block + "\n"
    todo_path.write_text(content, encoding="utf-8")


def ingest_recordings(
    items: list[dict[str, Any]],
    *,
    owner_aliases: list[str] | None = None,
    write_todo_file: bool = True,
) -> dict[str, Any]:
    """统一录音入库接口：结构化清洗、识别相关待办、写入 SQLite 并记录经手日志。"""
    inbox_store.init_db()
    added = 0
    updated = 0
    auto_todos = 0
    uids: list[str] = []

    conn = inbox_store.connect_db()
    try:
        for raw_item in items[:200]:
            if not isinstance(raw_item, dict):
                continue
            rec = clean_recording_payload(raw_item, owner_aliases=owner_aliases)
            uid = f"rec:{rec['provider']}:{rec['id']}"[:240]
            uids.append(uid)

            existing = conn.execute(
                "SELECT uid, raw_json, todo_added, todo_done, todo_note, acked, archived, task_title, task_summary FROM messages WHERE uid = ?",
                (uid,),
            ).fetchone()

            # 如果已有记录且之前用户手动加过某个任务到待办，保留该勾选状态
            prev_added_ids: set[str] = set()
            prev_pending = False
            if existing:
                try:
                    prev_raw = json.loads(existing["raw_json"] or "{}")
                    prev_pending = bool(prev_raw.get("pending_auth"))
                    for pt in prev_raw.get("tasks") or []:
                        if pt.get("added_to_todo") and pt.get("id"):
                            prev_added_ids.add(str(pt["id"]))
                except json.JSONDecodeError:
                    pass
                for t in rec["tasks"]:
                    if t["id"] in prev_added_ids:
                        t["added_to_todo"] = True

            direct_tasks = [t for t in rec["tasks"] if t.get("relevance") == "direct"]
            review_tasks = [t for t in rec["tasks"] if t.get("relevance") == "review"]
            has_direct = bool(direct_tasks)

            summary_preview = render_recording_markdown(rec, include_transcript=False)[:18000]
            task_title = ""
            task_summary = ""
            triage = ""
            maybe_note = ""
            todo_added = 0

            if has_direct:
                todo_added = 1
                triage = "task_logged"
                first_t = direct_tasks[0]["title"]
                task_title = first_t[:60] if len(direct_tasks) == 1 else f"{rec['title'][:28]}：{first_t[:26]}等 {len(direct_tasks)} 项"
                task_summary = "；".join(t["title"] for t in direct_tasks[:5])[:400]
            elif review_tasks:
                triage = "maybe_related"
                maybe_note = f"录音「{rec['title'][:36]}」中识别出 {len(review_tasks)} 条待确认任务"

            raw_json_str = json.dumps(rec, ensure_ascii=False)
            sender_label = rec["origin_sender"] or rec["provider_label"]

            if existing is None:
                row_data = {
                    "uid": uid,
                    "source": "recording",
                    "account": rec["provider"],
                    "channel": rec["provider_label"],
                    "chat_id": rec["id"],
                    "message_id": rec["id"],
                    "sender_name": sender_label,
                    "sender_id": rec["provider"],
                    "sender_type": "recording",
                    "sender_email": "",
                    "subject": rec["title"],
                    "content": summary_preview,
                    "msg_type": "recording",
                    "attachments": [],
                    "link": rec["source_url"],
                    "sent_at": rec["recorded_at"],
                    "received_ts": rec["ts"],
                    "acked": False,
                    "archived": False,
                    "watcher_done": True,
                    "triage": triage,
                    "watcher_note": f"已整理{rec['provider_label']}录音" + (f"，自动记入 {len(direct_tasks)} 条待办" if has_direct else ""),
                    "task_summary": task_summary,
                    "todo_added": bool(todo_added),
                    "via": rec["provider"],
                    "raw": rec,
                }
                if inbox_store.upsert_messages([row_data]):
                    added += 1
                    conn.execute(
                        "UPDATE messages SET raw_json = ?, task_title = ?, maybe_note = ? WHERE uid = ?",
                        (raw_json_str, task_title, maybe_note, uid),
                    )
                    if has_direct:
                        auto_todos += len(direct_tasks)
                        if write_todo_file:
                            with contextlib.suppress(OSError):
                                _append_recording_todos_to_file(uid, rec["title"], direct_tasks, rec["recorded_at"])
                    detail_bits = [f"共 {len(rec['tasks'])} 条任务"] if rec["tasks"] else ["已生成结构化录音文档"]
                    if has_direct:
                        detail_bits.append(f"直接相关 {len(direct_tasks)} 条已入待办")
                    elif review_tasks:
                        detail_bits.append(f"{len(review_tasks)} 条待你确认")
                    inbox_store.add_action(
                        kind="collect",
                        title=f"整理了{rec['provider_label']}录音：{rec['title'][:40]}",
                        detail="，".join(detail_bits),
                        source=rec["provider_label"],
                        ref_uid=uid,
                        link=rec["source_url"],
                        ts=time.time(),
                    )
            else:
                # 已有记录：若是占位记录补全正文，或外部显式重新入库刷新内容，不覆盖用户已读/已完成状态
                should_refresh = prev_pending or (not rec["pending_auth"] and bool(rec["summary_md"] or rec["transcript"]))
                if should_refresh:
                    new_todo_added = 1 if (existing["todo_added"] or todo_added) else 0
                    new_task_title = existing["task_title"] or task_title
                    new_task_summary = existing["task_summary"] or task_summary
                    conn.execute(
                        """
                        UPDATE messages
                        SET subject = ?, content = ?, link = ?, raw_json = ?,
                            todo_added = ?, task_title = ?, task_summary = ?,
                            triage = CASE WHEN triage = '' THEN ? ELSE triage END,
                            maybe_note = CASE WHEN maybe_note = '' THEN ? ELSE maybe_note END
                        WHERE uid = ?
                        """,
                        (
                            rec["title"],
                            summary_preview,
                            rec["source_url"],
                            raw_json_str,
                            new_todo_added,
                            new_task_title,
                            new_task_summary,
                            triage,
                            maybe_note,
                            uid,
                        ),
                    )
                    updated += 1
                    if has_direct and not existing["todo_added"]:
                        auto_todos += len(direct_tasks)
                        if write_todo_file:
                            with contextlib.suppress(OSError):
                                _append_recording_todos_to_file(uid, rec["title"], direct_tasks, rec["recorded_at"])
        conn.commit()
    finally:
        conn.close()

    return {
        "ok": True,
        "received": len(items),
        "added": added,
        "updated": updated,
        "auto_todos": auto_todos,
        "uids": uids,
    }


def promote_recording_task_to_todo(uid: str, task_id: str) -> dict[str, Any]:
    """将某条录音里的单条任务（待确认或他人任务）一键加入收件箱待办列表。"""
    inbox_store.init_db()
    conn = inbox_store.connect_db()
    try:
        row = conn.execute(
            "SELECT uid, subject, sent_at, raw_json, task_title, task_summary, todo_added FROM messages WHERE uid = ? AND source = 'recording'",
            (uid,),
        ).fetchone()
        if not row:
            return {"ok": False, "error": "找不到这条录音记录"}
        try:
            rec = json.loads(row["raw_json"] or "{}")
        except json.JSONDecodeError:
            rec = {}
        tasks = rec.get("tasks") if isinstance(rec.get("tasks"), list) else []
        target = next((t for t in tasks if str(t.get("id")) == str(task_id)), None)
        if not target:
            return {"ok": False, "error": "找不到对应任务项"}
        target["added_to_todo"] = True
        if target.get("relevance") != "direct":
            target["relevance"] = "direct"
            target["reason"] = "你已确认加入待办"

        added_titles = [t["title"] for t in tasks if t.get("added_to_todo")]
        rec_title = rec.get("title") or row["subject"] or "录音"
        task_title = added_titles[0][:60] if len(added_titles) == 1 else f"{rec_title[:28]}：{added_titles[0][:26]}等 {len(added_titles)} 项"
        task_summary = "；".join(added_titles[:5])[:400]

        conn.execute(
            """
            UPDATE messages
            SET raw_json = ?, todo_added = 1, todo_done = 0, triage = 'task_logged',
                task_title = ?, task_summary = ?
            WHERE uid = ?
            """,
            (json.dumps(rec, ensure_ascii=False), task_title, task_summary, uid),
        )
        conn.commit()
    finally:
        conn.close()

    with contextlib.suppress(OSError):
        _append_recording_todos_to_file(uid, rec_title, [target], row["sent_at"] or _fmt_ts(time.time()))
    return {"ok": True, "uid": uid, "task": target, "recording": rec}


def parse_recording_task_uid(composite_uid: str) -> tuple[str, str]:
    """拆分合成待办 uid（rec:provider:id#task_id）为 (rec_uid, task_id)；非录音任务返回 ('', '')。"""
    s = str(composite_uid or "").strip()
    if s.startswith("rec:") and "#" in s:
        rec_uid, task_id = s.rsplit("#", 1)
        if rec_uid and task_id:
            return rec_uid, task_id
    return "", ""


def _sync_recording_row_todo_fields(conn: sqlite3.Connection, uid: str, rec: dict[str, Any], rec_title: str) -> None:
    tasks = rec.get("tasks") if isinstance(rec.get("tasks"), list) else []
    added_tasks = [t for t in tasks if t.get("added_to_todo")]
    review_tasks = [t for t in tasks if t.get("relevance") == "review" and not t.get("added_to_todo") and not t.get("dismissed")]
    todo_added = 1 if added_tasks else 0
    todo_done = 1 if (added_tasks and all(bool(t.get("done")) for t in added_tasks)) else 0
    todo_done_ts = time.time() if todo_done else 0
    if added_tasks:
        open_titles = [t["title"] for t in added_tasks if not t.get("done")] or [t["title"] for t in added_tasks]
        task_title = open_titles[0][:60] if len(added_tasks) == 1 else f"{rec_title[:28]}：{open_titles[0][:26]}等 {len(added_tasks)} 项"
        task_summary = "；".join(t["title"] for t in added_tasks[:5])[:400]
        triage = "task_logged"
        maybe_note = ""
    elif review_tasks:
        task_title = ""
        task_summary = ""
        triage = "maybe_related"
        maybe_note = f"录音「{rec_title[:36]}」中识别出 {len(review_tasks)} 条待确认任务"
    else:
        task_title = ""
        task_summary = ""
        triage = ""
        maybe_note = ""
    conn.execute(
        """
        UPDATE messages
        SET raw_json = ?, todo_added = ?, todo_done = ?, todo_done_ts = ?,
            triage = ?, task_title = ?, task_summary = ?, maybe_note = ?
        WHERE uid = ?
        """,
        (
            json.dumps(rec, ensure_ascii=False),
            todo_added,
            todo_done,
            todo_done_ts,
            triage,
            task_title,
            task_summary,
            maybe_note,
            uid,
        ),
    )


def toggle_recording_task_done(uid: str, task_id: str, done: bool = True) -> dict[str, Any]:
    """将录音内单条待办标记完成或改回未完成，同步回写行级状态。"""
    inbox_store.init_db()
    conn = inbox_store.connect_db()
    try:
        row = conn.execute(
            "SELECT uid, subject, raw_json FROM messages WHERE uid = ? AND source = 'recording'",
            (uid,),
        ).fetchone()
        if not row:
            return {"ok": False, "error": "找不到这条录音记录"}
        try:
            rec = json.loads(row["raw_json"] or "{}")
        except json.JSONDecodeError:
            rec = {}
        tasks = rec.get("tasks") if isinstance(rec.get("tasks"), list) else []
        target = next((t for t in tasks if str(t.get("id")) == str(task_id)), None)
        if not target:
            return {"ok": False, "error": "找不到对应任务项"}
        target["done"] = bool(done)
        target["done_ts"] = time.time() if done else 0
        if not target.get("added_to_todo"):
            target["added_to_todo"] = True
        rec_title = rec.get("title") or row["subject"] or "录音"
        _sync_recording_row_todo_fields(conn, uid, rec, rec_title)
        conn.commit()
        return {"ok": True, "uid": uid, "task_id": task_id, "done": bool(done), "recording": rec}
    finally:
        conn.close()


def dismiss_recording_task(uid: str, task_id: str) -> dict[str, Any]:
    """将录音内待确认任务标为「不用管」，不再出现在小念待办「可能与你有关」里。"""
    inbox_store.init_db()
    conn = inbox_store.connect_db()
    try:
        row = conn.execute(
            "SELECT uid, subject, raw_json FROM messages WHERE uid = ? AND source = 'recording'",
            (uid,),
        ).fetchone()
        if not row:
            return {"ok": False, "error": "找不到这条录音记录"}
        try:
            rec = json.loads(row["raw_json"] or "{}")
        except json.JSONDecodeError:
            rec = {}
        tasks = rec.get("tasks") if isinstance(rec.get("tasks"), list) else []
        target = next((t for t in tasks if str(t.get("id")) == str(task_id)), None)
        if not target:
            return {"ok": False, "error": "找不到对应任务项"}
        target["dismissed"] = True
        rec_title = rec.get("title") or row["subject"] or "录音"
        _sync_recording_row_todo_fields(conn, uid, rec, rec_title)
        conn.commit()
        return {"ok": True, "uid": uid, "task_id": task_id, "recording": rec}
    finally:
        conn.close()


def reanalyze_recordings(uid: str = "", *, write_todo_file: bool = True) -> dict[str, Any]:
    """按最新清洗规则与称呼别名，重新整理已有录音的时长/人数、展示摘要与待办归属（保留已勾选与忽略状态）。"""
    inbox_store.init_db()
    conn = inbox_store.connect_db()
    updated = 0
    new_todos = 0
    try:
        if uid:
            rows = conn.execute(
                "SELECT uid, subject, sent_at, raw_json FROM messages WHERE uid = ? AND source = 'recording'",
                (uid,),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT uid, subject, sent_at, raw_json FROM messages WHERE source = 'recording' AND archived = 0"
            ).fetchall()
        for row in rows:
            try:
                old_rec = json.loads(row["raw_json"] or "{}")
            except json.JSONDecodeError:
                continue
            if not isinstance(old_rec, dict) or old_rec.get("pending_auth"):
                continue
            old_tasks = {str(t.get("id") or ""): t for t in (old_rec.get("tasks") or []) if isinstance(t, dict)}
            rebuilt = clean_recording_payload(
                {
                    "id": old_rec.get("id"),
                    "provider": old_rec.get("provider"),
                    "provider_label": old_rec.get("provider_label"),
                    "note_type": old_rec.get("note_type"),
                    "title": old_rec.get("title") or row["subject"],
                    "ts": old_rec.get("ts"),
                    "recorded_at": old_rec.get("recorded_at") or row["sent_at"],
                    "duration_sec": old_rec.get("duration_sec") or 0,
                    "participants": old_rec.get("participants") or [],
                    "participant_count": old_rec.get("participant_count") or 0,
                    "summary_md": old_rec.get("summary_md") or "",
                    "transcript": old_rec.get("transcript") or "",
                    "chapters": old_rec.get("chapters") or [],
                    "url": old_rec.get("source_url") or "",
                    "origin_channel": old_rec.get("origin_channel") or "",
                    "origin_sender": old_rec.get("origin_sender") or "",
                    "origin_uid": old_rec.get("origin_uid") or "",
                    "todos": [t.get("title") for t in (old_rec.get("tasks") or []) if isinstance(t, dict) and t.get("title")],
                }
            )
            newly_direct: list[dict[str, Any]] = []
            for tk in rebuilt.get("tasks") or []:
                prev = old_tasks.get(str(tk["id"]))
                if prev:
                    if prev.get("done"):
                        tk["done"] = True
                        tk["done_ts"] = prev.get("done_ts") or 0
                    if prev.get("dismissed"):
                        tk["dismissed"] = True
                    if prev.get("added_to_todo"):
                        tk["added_to_todo"] = True
                        if tk.get("relevance") != "direct":
                            tk["relevance"] = "direct"
                            tk["reason"] = prev.get("reason") or "已加入待办"
                    elif tk.get("added_to_todo"):
                        newly_direct.append(tk)
                elif tk.get("added_to_todo"):
                    newly_direct.append(tk)

            rec_title = rebuilt.get("title") or row["subject"] or "录音"
            _sync_recording_row_todo_fields(conn, row["uid"], rebuilt, rec_title)
            updated += 1
            if newly_direct:
                new_todos += len(newly_direct)
                if write_todo_file:
                    with contextlib.suppress(OSError):
                        _append_recording_todos_to_file(
                            row["uid"], rec_title, newly_direct, rebuilt.get("recorded_at") or row["sent_at"] or _fmt_ts(time.time())
                        )
        conn.commit()
    finally:
        conn.close()
    return {"ok": True, "updated": updated, "new_todos": new_todos}


def get_recording_markdown(uid: str, *, include_transcript: bool = False) -> dict[str, Any]:
    inbox_store.init_db()
    conn = inbox_store.connect_db()
    try:
        row = conn.execute(
            "SELECT uid, subject, content, link, sent_at, raw_json FROM messages WHERE uid = ? AND source = 'recording'",
            (uid,),
        ).fetchone()
    finally:
        conn.close()
    if not row:
        return {"ok": False, "error": "找不到这条录音记录"}
    try:
        rec = json.loads(row["raw_json"] or "{}")
    except json.JSONDecodeError:
        rec = {}
    if not rec.get("title"):
        rec["title"] = row["subject"] or "录音整理"
    if not rec.get("summary_md"):
        rec["summary_md"] = row["content"] or ""
    md_text = render_recording_markdown(rec, include_transcript=include_transcript)
    safe_title = re.sub(r'[\\/:*?"<>|\s]+', "-", str(rec.get("title") or "recording")).strip("-")[:60] or "recording"
    date_part = str(rec.get("recorded_at") or "")[:10]
    filename = f"{date_part}-{safe_title}.md" if date_part else f"{safe_title}.md"
    return {"ok": True, "uid": uid, "filename": filename, "markdown": md_text}


# ───────── CLI 探测与双源增量采集 ─────────

def probe_getnote() -> dict[str, Any]:
    bin_path = _find_bin("getnote")
    if not bin_path:
        return {
            "provider": "getnote",
            "label": "得到大脑（Get笔记）",
            "installed": False,
            "logged_in": False,
            "status": "not_installed",
            "summary": "未安装 getnote",
            "hint": "本机未找到 getnote CLI，请先安装后再绑定得到大脑账号。",
        }
    env = _build_exec_env()
    try:
        proc = subprocess.run([bin_path, "auth", "status"], capture_output=True, text=True, timeout=6, env=env)
        out = ((proc.stdout or "") + "\n" + (proc.stderr or "")).strip()
        low = out.lower()
        ok = proc.returncode == 0 and ("authenticated" in low or "已登录" in low) and "not authenticated" not in low
        if ok:
            return {
                "provider": "getnote",
                "label": "得到大脑（Get笔记）",
                "installed": True,
                "logged_in": True,
                "status": "ready",
                "summary": "已绑定",
                "hint": "得到大脑已授权就绪，新录音会自动同步并整理成文档与待办。",
            }
        return {
            "provider": "getnote",
            "label": "得到大脑（Get笔记）",
            "installed": True,
            "logged_in": False,
            "status": "need_login",
            "summary": "待绑定账号",
            "hint": "点击下方「扫码 / 授权绑定」即可连接你的得到大脑账号。",
        }
    except Exception as exc:
        return {
            "provider": "getnote",
            "label": "得到大脑（Get笔记）",
            "installed": True,
            "logged_in": False,
            "status": "error",
            "summary": "探测失败",
            "hint": str(exc)[:160],
        }


def probe_feishu_minutes() -> dict[str, Any]:
    bin_path = _find_bin("lark-cli")
    if not bin_path:
        return {
            "provider": "feishu_minutes",
            "label": "飞书妙记",
            "installed": False,
            "logged_in": False,
            "has_minutes_scope": False,
            "status": "not_installed",
            "summary": "未安装 lark-cli",
            "hint": "先安装 lark-cli 并完成飞书授权，即可同步飞书妙记与提取群录音。",
        }
    env = _build_exec_env()
    try:
        proc = subprocess.run([bin_path, "auth", "status", "--json"], capture_output=True, text=True, timeout=6, env=env)
        raw = (proc.stdout or "").strip()
        idx = raw.find("{")
        if proc.returncode != 0 or idx < 0:
            return {
                "provider": "feishu_minutes",
                "label": "飞书妙记",
                "installed": True,
                "logged_in": False,
                "has_minutes_scope": False,
                "status": "need_login",
                "summary": "待飞书扫码绑定",
                "hint": "点击「扫码绑定」打开飞书扫一扫，自动授权妙记与会议读取权限。",
            }
        data = json.loads(raw[idx:])
        user = (data.get("identities") or {}).get("user") or {}
        avail = bool(user.get("available"))
        scopes = set(str(user.get("scope") or "").split())
        has_minutes = any(s.startswith("minutes:") for s in scopes) and (
            "minutes:minutes.search:read" in scopes or "minutes:minutes:readonly" in scopes
        )
        if avail and has_minutes:
            return {
                "provider": "feishu_minutes",
                "label": "飞书妙记",
                "installed": True,
                "logged_in": True,
                "has_minutes_scope": True,
                "user_name": str(user.get("userName") or ""),
                "status": "ready",
                "summary": "已授权妙记与会议",
                "hint": "支持自动同步新妙记，同时自动提取群聊里分享的飞书录音链接。",
            }
        if avail:
            return {
                "provider": "feishu_minutes",
                "label": "飞书妙记",
                "installed": True,
                "logged_in": True,
                "has_minutes_scope": False,
                "user_name": str(user.get("userName") or ""),
                "status": "need_scope",
                "summary": "待扫码补妙记权限",
                "hint": "飞书已登录但还没开妙记权限，点下方「扫码补授权」用飞书扫一下即可自动打通。",
            }
        return {
            "provider": "feishu_minutes",
            "label": "飞书妙记",
            "installed": True,
            "logged_in": False,
            "has_minutes_scope": False,
            "status": "need_login",
            "summary": "待飞书扫码绑定",
            "hint": "点击「扫码绑定」用飞书扫一扫即可完成绑定。",
        }
    except Exception as exc:
        return {
            "provider": "feishu_minutes",
            "label": "飞书妙记",
            "installed": True,
            "logged_in": False,
            "has_minutes_scope": False,
            "status": "error",
            "summary": "探测失败",
            "hint": str(exc)[:160],
        }


def get_recordings_status() -> dict[str, Any]:
    state = load_recordings_state()
    gn = probe_getnote()
    fm = probe_feishu_minutes()
    inbox_store.init_db()
    conn = inbox_store.connect_db()
    try:
        total_rec = int(conn.execute("SELECT COUNT(*) FROM messages WHERE source = 'recording' AND archived = 0").fetchone()[0])
    finally:
        conn.close()
    return {
        "ok": True,
        "initialized": bool(state.get("initialized")),
        "auto_extract_group_links": bool(state.get("auto_extract_group_links", True)),
        "poll_interval_sec": int(state.get("poll_interval_sec") or 120),
        "owner_aliases": list(state.get("owner_aliases") or []),
        "total_recordings": total_rec,
        "providers": {
            "getnote": {**gn, **state["providers"].get("getnote", {})},
            "feishu_minutes": {**fm, **state["providers"].get("feishu_minutes", {})},
        },
    }


def _fetch_getnote_detail(bin_path: str, note_id: str, env: dict[str, str]) -> dict[str, Any] | None:
    p = subprocess.run([bin_path, "note", str(note_id), "-o", "json"], capture_output=True, text=True, timeout=20, env=env)
    if p.returncode != 0:
        return None
    try:
        d = json.loads(p.stdout)
    except json.JSONDecodeError:
        return None
    note = (d.get("data") or {}).get("note") or d.get("data") or {}
    if not isinstance(note, dict) or not note:
        return None

    todos: list[Any] = []
    mt = note.get("meeting_todos")
    if isinstance(mt, dict) and isinstance(mt.get("items"), list):
        todos.extend(mt["items"])
    if not todos:
        with contextlib.suppress(Exception):
            pt = subprocess.run([bin_path, "note", "todos", str(note_id), "-o", "json"], capture_output=True, text=True, timeout=12, env=env)
            if pt.returncode == 0:
                td = json.loads(pt.stdout)
                mt2 = (td.get("data") or {}).get("meeting_todos") or {}
                if isinstance(mt2, dict) and isinstance(mt2.get("items"), list):
                    todos.extend(mt2["items"])

    audio = note.get("audio") if isinstance(note.get("audio"), dict) else {}
    transcript = str(audio.get("original") or note.get("audio_original") or "")
    chapters_raw = (note.get("chapter_timeline") or {}).get("items") if isinstance(note.get("chapter_timeline"), dict) else []
    return {
        "id": str(note.get("id") or note.get("note_id") or note_id),
        "provider": "getnote",
        "provider_label": "得到大脑",
        "note_type": str(note.get("note_type") or note.get("type") or "audio"),
        "title": str(note.get("display_title") or note.get("title") or ""),
        "recorded_at": str(note.get("created_at") or ""),
        "ts": _parse_ts(note.get("created_at")),
        "summary": str(note.get("content") or ""),
        "transcript": transcript,
        "platform_todos": todos,
        "chapters": chapters_raw if isinstance(chapters_raw, list) else [],
        "url": str(note.get("note_url") or f"https://www.biji.com/note/{note_id}"),
    }


def sync_getnote(*, force: bool = False, include_latest: int = 0) -> dict[str, Any]:
    state = load_recordings_state()
    pcfg = state["providers"]["getnote"]
    if not force and not include_latest and not pcfg.get("enabled"):
        return {"ok": True, "skipped": True, "added": 0, "updated": 0}
    bin_path = _find_bin("getnote")
    if not bin_path:
        return {"ok": False, "error": "本机未安装 getnote CLI", "added": 0}
    env = _build_exec_env()
    p = subprocess.run([bin_path, "notes", "-o", "json"], capture_output=True, text=True, timeout=20, env=env)
    if p.returncode != 0:
        err = (p.stderr or p.stdout or "getnote 拉取失败").strip()[:200]
        pcfg["last_error"] = err
        save_recordings_state(state)
        return {"ok": False, "error": err, "added": 0}
    try:
        data = json.loads(p.stdout)
    except json.JSONDecodeError as exc:
        return {"ok": False, "error": f"getnote 返回解析失败：{exc}", "added": 0}

    notes = (data.get("data") or {}).get("notes") or []
    since_ts = float(pcfg.get("since_ts") or 0)
    audio_notes = [n for n in notes if isinstance(n, dict) and str(n.get("note_type") or n.get("type") or "") in GETNOTE_AUDIO_TYPES]

    selected: list[dict[str, Any]] = []
    if include_latest > 0:
        selected = audio_notes[:include_latest]
    else:
        for n in audio_notes:
            nts = _parse_ts(n.get("created_at"), 0)
            if nts >= since_ts:
                selected.append(n)

    items: list[dict[str, Any]] = []
    for n in selected[:20]:
        nid = str(n.get("id") or n.get("note_id") or "").strip()
        if not nid:
            continue
        detail = _fetch_getnote_detail(bin_path, nid, env)
        if detail:
            items.append(detail)

    res = ingest_recordings(items) if items else {"ok": True, "received": 0, "added": 0, "updated": 0, "auto_todos": 0}
    pcfg["last_sync_ts"] = int(time.time())
    pcfg["last_error"] = ""
    pcfg["synced_count"] = int(pcfg.get("synced_count") or 0) + int(res.get("added") or 0)
    save_recordings_state(state)
    return {**res, "provider": "getnote", "checked": len(selected)}


def _fetch_feishu_minute_detail(
    bin_path: str,
    minute_token: str,
    env: dict[str, str],
    *,
    meta: dict[str, Any] | None = None,
    origin: dict[str, Any] | None = None,
) -> dict[str, Any] | None:
    with tempfile.TemporaryDirectory(prefix="inbox_min_") as tmpdir:
        cmd = [
            bin_path,
            "minutes",
            "+detail",
            "--as",
            "user",
            "--minute-tokens",
            minute_token,
            "--summary",
            "--todo",
            "--chapter",
            "--transcript",
            "--output-dir",
            tmpdir,
            "--overwrite",
            "--json",
        ]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=30, env=env)
        if proc.returncode != 0:
            return None
        raw = (proc.stdout or "").strip()
        idx = raw.find("{")
        if idx < 0:
            return None
        try:
            payload = json.loads(raw[idx:])
        except json.JSONDecodeError:
            return None

        # 兼容不同版本的 lark-cli minutes +detail JSON 结构
        detail = payload
        for k in ("data", "result", "minute"):
            if isinstance(detail, dict) and isinstance(detail.get(k), dict):
                detail = detail[k]
        if isinstance(detail, dict) and isinstance(detail.get("minutes"), list) and detail["minutes"]:
            detail = detail["minutes"][0]
        elif isinstance(detail, dict) and isinstance(detail.get("items"), list) and detail["items"]:
            detail = detail["items"][0]
        if not isinstance(detail, dict):
            detail = {}

        meta = meta or {}
        title = str(detail.get("title") or meta.get("title") or f"飞书妙记 {minute_token[:8]}")
        url = str(detail.get("url") or meta.get("url") or (origin or {}).get("url") or f"https://feishu.cn/minutes/{minute_token}")
        create_time = detail.get("create_time") or detail.get("created_at") or meta.get("create_time") or meta.get("start_time")
        duration = detail.get("duration") or meta.get("duration") or 0
        if isinstance(duration, (int, float)) and duration > 86400:
            duration = duration / 1000.0

        summary_obj = detail.get("summary")
        if isinstance(summary_obj, dict):
            summary = str(summary_obj.get("content") or summary_obj.get("summary") or summary_obj.get("text") or "")
        else:
            summary = str(summary_obj or detail.get("ai_summary") or "")

        todos_raw = detail.get("todos") or detail.get("todo") or detail.get("action_items") or []
        if isinstance(todos_raw, dict):
            todos_raw = todos_raw.get("items") or todos_raw.get("todos") or []

        chapters_raw = detail.get("chapters") or detail.get("chapter") or []
        if isinstance(chapters_raw, dict):
            chapters_raw = chapters_raw.get("items") or chapters_raw.get("chapters") or []

        transcript = ""
        if isinstance(detail.get("transcript"), str):
            transcript = detail["transcript"]
        for cand_file in Path(tmpdir).rglob("*"):
            if cand_file.is_file() and cand_file.suffix.lower() in {".txt", ".md", ".srt", ".vtt"}:
                with contextlib.suppress(OSError):
                    txt = cand_file.read_text(encoding="utf-8", errors="ignore").strip()
                    if len(txt) > len(transcript):
                        transcript = txt

        participants = detail.get("participants") or meta.get("participants") or []
        return {
            "id": minute_token,
            "provider": "feishu_minutes",
            "provider_label": "飞书妙记",
            "note_type": "meeting",
            "title": title,
            "ts": _parse_ts(create_time),
            "duration_sec": duration,
            "participants": participants if isinstance(participants, list) else [],
            "summary": summary,
            "platform_todos": todos_raw if isinstance(todos_raw, list) else [],
            "chapters": chapters_raw if isinstance(chapters_raw, list) else [],
            "transcript": transcript,
            "url": url,
            "origin_channel": str((origin or {}).get("channel") or ""),
            "origin_sender": str((origin or {}).get("sender") or ""),
            "origin_uid": str((origin or {}).get("uid") or ""),
        }


def sync_feishu_minutes(*, force: bool = False, include_latest: int = 0) -> dict[str, Any]:
    state = load_recordings_state()
    pcfg = state["providers"]["feishu_minutes"]
    if not force and not include_latest and not pcfg.get("enabled"):
        return {"ok": True, "skipped": True, "added": 0, "updated": 0}
    probe = probe_feishu_minutes()
    if probe.get("status") != "ready":
        err = str(probe.get("hint") or "飞书妙记尚未完成授权")
        pcfg["last_error"] = err
        save_recordings_state(state)
        return {"ok": False, "error": err, "need_auth": True, "added": 0}

    bin_path = _find_bin("lark-cli")
    env = _build_exec_env()
    since_ts = float(pcfg.get("since_ts") or 0)
    start_iso = datetime.fromtimestamp(since_ts, TIMEZONE).strftime("%Y-%m-%dT%H:%M:%S+08:00") if (since_ts > 0 and not include_latest) else ""

    found_by_token: dict[str, dict[str, Any]] = {}
    for flag in ("--owner-ids", "--participant-ids"):
        cmd = [bin_path, "minutes", "+search", "--as", "user", flag, "me", "--page-size", "15", "--json"]
        if start_iso:
            cmd.extend(["--start", start_iso])
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=20, env=env)
        if proc.returncode != 0:
            continue
        raw = (proc.stdout or "").strip()
        idx = raw.find("{")
        if idx < 0:
            continue
        with contextlib.suppress(json.JSONDecodeError):
            payload = json.loads(raw[idx:])
            data = payload.get("data") if isinstance(payload, dict) else payload
            rows = []
            if isinstance(data, dict):
                rows = data.get("minutes") or data.get("items") or data.get("list") or []
            elif isinstance(data, list):
                rows = data
            for r in rows:
                if not isinstance(r, dict):
                    continue
                tok = str(r.get("token") or r.get("minute_token") or "").strip()
                if not tok and r.get("url"):
                    m = FEISHU_MINUTE_URL_RE.search(str(r["url"]))
                    if m:
                        tok = m.group(1)
                if tok:
                    found_by_token.setdefault(tok, r)

    candidates = list(found_by_token.items())
    candidates.sort(key=lambda kv: _parse_ts(kv[1].get("create_time") or kv[1].get("start_time"), 0), reverse=True)
    if include_latest > 0:
        candidates = candidates[:include_latest]
    else:
        candidates = [
            (tok, meta)
            for tok, meta in candidates
            if _parse_ts(meta.get("create_time") or meta.get("start_time"), time.time()) >= since_ts
        ][:20]

    items: list[dict[str, Any]] = []
    for tok, meta in candidates:
        detail = _fetch_feishu_minute_detail(bin_path, tok, env, meta=meta)
        if detail:
            items.append(detail)

    # 同时检查库里有没有从群聊提取但之前 pending_auth=True 的飞书妙记占位记录，顺手补拉
    inbox_store.init_db()
    conn = inbox_store.connect_db()
    try:
        pending_rows = conn.execute(
            "SELECT uid, message_id, raw_json FROM messages WHERE source = 'recording' AND account = 'feishu_minutes' AND raw_json LIKE '%\"pending_auth\": true%'"
        ).fetchall()
    finally:
        conn.close()
    for pr in pending_rows[:10]:
        tok = str(pr["message_id"] or "").strip()
        if tok and tok not in found_by_token:
            try:
                old_raw = json.loads(pr["raw_json"] or "{}")
            except json.JSONDecodeError:
                old_raw = {}
            detail = _fetch_feishu_minute_detail(
                bin_path,
                tok,
                env,
                origin={
                    "channel": old_raw.get("origin_channel") or "",
                    "sender": old_raw.get("origin_sender") or "",
                    "uid": old_raw.get("origin_uid") or "",
                    "url": old_raw.get("source_url") or "",
                },
            )
            if detail:
                items.append(detail)

    res = ingest_recordings(items) if items else {"ok": True, "received": 0, "added": 0, "updated": 0, "auto_todos": 0}
    pcfg["last_sync_ts"] = int(time.time())
    pcfg["last_error"] = ""
    pcfg["synced_count"] = int(pcfg.get("synced_count") or 0) + int(res.get("added") or 0)
    save_recordings_state(state)
    return {**res, "provider": "feishu_minutes", "checked": len(candidates)}


def sync_all_recordings(*, provider: str = "all", force: bool = False, include_latest: int = 0) -> dict[str, Any]:
    results: dict[str, Any] = {}
    total_added = 0
    total_updated = 0
    errors: list[str] = []

    targets = ["getnote", "feishu_minutes"] if provider in ("", "all") else [provider]
    for p in targets:
        if p == "getnote":
            r = sync_getnote(force=force, include_latest=include_latest)
        elif p == "feishu_minutes":
            r = sync_feishu_minutes(force=force, include_latest=include_latest)
        else:
            continue
        results[p] = r
        total_added += int(r.get("added") or 0)
        total_updated += int(r.get("updated") or 0)
        if not r.get("ok") and r.get("error"):
            errors.append(f"{PROVIDER_LABELS.get(p, p)}：{r['error']}")

    return {
        "ok": len(errors) == 0 or total_added > 0 or total_updated > 0,
        "added": total_added,
        "updated": total_updated,
        "results": results,
        "errors": errors,
    }


# ───────── 飞书群聊链接、文字会议纪要捕获 & 近 N 天回扫 & 手动收入 ─────────

_GROUP_NOTE_HEAD_RE = re.compile(
    r"(?:会议纪要|会议记录|录音纪要|会议总结|复盘纪要|录音总结|会后纪要|会议备忘)",
    re.I,
)
_GROUP_NOTE_SIGNAL_RE = re.compile(
    r"(?:已整理|已上传|已同步|核心要点|本次会议\s*(?:TODO|待办)|会议\s*TODO|下一步分工|行动项|清洗后录音|坚果云|《[^》]{3,50}》)",
    re.I,
)
_REL_PATH_RE = re.compile(
    r"(?:^|[\s：:（(])([A-Za-z0-9_\u4e00-\u9fa5.-]+(?:/[A-Za-z0-9_\u4e00-\u9fa5 .()（）《》、·+-]+)+(?:\.md|/)?)",
    re.M,
)


def extract_feishu_minute_links(text: str) -> list[tuple[str, str]]:
    """返回 [(minute_token, url), ...] 去重列表。"""
    out: list[tuple[str, str]] = []
    seen: set[str] = set()
    for m in FEISHU_MINUTE_URL_RE.finditer(text or ""):
        tok = m.group(1)
        if tok not in seen:
            seen.add(tok)
            out.append((tok, m.group(0)))
    return out


def extract_getnote_links(text: str) -> list[tuple[str, str]]:
    """返回 [(note_id, url), ...] 去重列表（含 share_note 公开链接）。"""
    out: list[tuple[str, str]] = []
    seen: set[str] = set()
    for m in GETNOTE_URL_RE.finditer(text or ""):
        nid = m.group(1)
        if nid not in seen:
            seen.add(nid)
            out.append((nid, m.group(0)))
    return out


def _strip_leading_mentions(text: str) -> str:
    s = str(text or "").strip()
    while True:
        nxt = re.sub(r"^(?:@[^\s]+\s*)+", "", s).strip()
        if nxt == s:
            break
        s = nxt
    return s


def is_group_meeting_note(text: str) -> bool:
    """高置信度判断一条群消息是否为文字会议纪要（避免误杀普通群聊）。"""
    body = _strip_leading_mentions(text)
    if len(body) < 70:
        return False
    head = body[:260]
    if _GROUP_NOTE_HEAD_RE.search(head) and _GROUP_NOTE_SIGNAL_RE.search(body[:500]):
        # 至少具备一定结构（标题书名号、列表项或 TODO/要点/路径之一）
        list_lines = sum(1 for ln in body.splitlines() if _LIST_ITEM_RE.match(ln.strip()))
        if list_lines >= 2 or "本次会议" in body or "核心要点" in body or "已上传" in head or "已整理" in head or "已同步" in head:
            return True
    return False


def has_group_recording_candidate(text: str) -> bool:
    """快速判断是否包含飞书妙记链接、Get笔记链接或群文字会议纪要。"""
    if not text:
        return False
    return bool(
        extract_feishu_minute_links(text)
        or extract_getnote_links(text)
        or is_group_meeting_note(text)
    )


def _discover_shared_roots() -> list[Path]:
    """动态发现本机共享目录根（不硬编码个人绝对路径），供自动补充本地完整会议纪要 Markdown。"""
    roots: list[Path] = []
    seen: set[str] = set()

    def _add(p: Path) -> None:
        try:
            rp = p.expanduser().resolve()
        except OSError:
            return
        key = str(rp)
        if key not in seen and rp.is_dir():
            seen.add(key)
            roots.append(rp)

    state = load_recordings_state()
    for custom in state.get("shared_roots") or []:
        if custom:
            _add(Path(str(custom)))

    ws_env = os.environ.get("HARNESS_WORKSPACE_DIR", "").strip()
    if ws_env:
        _add(Path(ws_env))
    hs_cfg = Path.home() / ".harness-studio" / "config.json"
    if hs_cfg.is_file():
        with contextlib.suppress(OSError, json.JSONDecodeError):
            d = json.loads(hs_cfg.read_text(encoding="utf-8"))
            if isinstance(d, dict) and d.get("workspaceDir"):
                _add(Path(str(d["workspaceDir"])))

    nutstore = Path.home() / "Nutstore Files"
    if nutstore.is_dir():
        _add(nutstore)
        with contextlib.suppress(OSError):
            for child in sorted(nutstore.iterdir()):
                if child.is_dir() and not child.name.startswith("."):
                    _add(child)

    for extra in (
        Path.home() / "Documents",
        Path.home() / "Library" / "Mobile Documents" / "com~apple~CloudDocs",
        Path.home() / "Dropbox",
        Path.home() / "OneDrive",
    ):
        _add(extra)
    return roots


def _load_local_shared_meeting_docs(text: str) -> tuple[str, str]:
    """若群消息正文带有共享盘相对路径且本机已同步对应文件，安全读取 (summary_md, transcript)。"""
    if not text:
        return "", ""
    cands: list[str] = []
    for m in _REL_PATH_RE.finditer(text):
        rel = m.group(1).strip().strip(".,;，。；）)】]")
        if not rel or "://" in rel or rel.startswith(("http", "www.", "biji.com", "feishu.cn")):
            continue
        if rel not in cands:
            cands.append(rel)
    if not cands:
        return "", ""

    roots = _discover_shared_roots()
    summary_md = ""
    transcript = ""
    for rel in cands[:6]:
        clean_rel = rel.lstrip("/")
        for root in roots:
            try:
                target = (root / clean_rel).resolve()
                if not target.is_relative_to(root):
                    continue
            except OSError:
                continue
            if target.is_file() and target.suffix.lower() == ".md":
                with contextlib.suppress(OSError):
                    content = target.read_text(encoding="utf-8", errors="ignore").strip()
                    if content and len(content) > len(summary_md):
                        summary_md = content
                # 同目录下尝试找清洗后录音
                if not transcript:
                    with contextlib.suppress(OSError):
                        for sib in target.parent.iterdir():
                            if sib.is_file() and sib.suffix.lower() == ".md" and sib != target and any(
                                kw in sib.name for kw in ("录音", "原文", "转写", "transcript")
                            ):
                                tr = sib.read_text(encoding="utf-8", errors="ignore").strip()
                                if tr:
                                    transcript = tr
                                    break
                if summary_md:
                    return summary_md, transcript
            elif target.is_dir():
                with contextlib.suppress(OSError):
                    md_files = sorted(f for f in target.iterdir() if f.is_file() and f.suffix.lower() == ".md")
                    for mf in md_files:
                        name = mf.name
                        if any(kw in name for kw in ("录音", "原文", "转写", "transcript")):
                            if not transcript:
                                transcript = mf.read_text(encoding="utf-8", errors="ignore").strip()
                        elif any(kw in name for kw in ("纪要", "总结", "summary", "minutes")) or not summary_md:
                            txt = mf.read_text(encoding="utf-8", errors="ignore").strip()
                            if txt and len(txt) > len(summary_md):
                                summary_md = txt
                if summary_md or transcript:
                    return summary_md, transcript
    return summary_md, transcript


def _extract_meeting_title(text: str, *, fallback_channel: str = "", fallback_date: str = "") -> str:
    body = _strip_leading_mentions(text)
    m_book = re.search(r"《([^》]{3,50})》", body[:320])
    if m_book:
        return m_book.group(1).strip()
    for line in body.splitlines():
        s = _strip_md_inline(re.sub(r"^#+\s*", "", line.strip()))
        if len(s) >= 4 and not s.startswith(("http", "📂")):
            return s[:56]
    ch = re.sub(r"^(?:群聊|私聊)[:：]", "", fallback_channel or "").strip()
    return f"{ch} 会议纪要 {fallback_date[:10]}".strip() or "群聊会议纪要"


def build_recording_item_from_lark_msg(
    msg: dict[str, Any],
    *,
    force: bool = False,
    custom_title: str = "",
) -> dict[str, Any] | None:
    """将单条飞书群/私聊文字会议纪要（或手动收入的消息）转换为标准录音入库结构。"""
    raw_content = str(msg.get("content") or "").strip()
    if not raw_content:
        return None
    if not force and not is_group_meeting_note(raw_content):
        return None

    uid = str(msg.get("uid") or "").strip()
    msg_id = str(msg.get("message_id") or "").strip() or hashlib.sha1(uid.encode("utf-8")).hexdigest()[:16]
    channel = str(msg.get("channel") or "").strip()
    sender = str(msg.get("sender_name") or "").strip()
    ts = _parse_ts(msg.get("received_ts") or msg.get("sent_at"))
    recorded_at = str(msg.get("sent_at") or _fmt_ts(ts))

    gn_links = extract_getnote_links(raw_content)
    fm_links = extract_feishu_minute_links(raw_content)
    source_url = (gn_links[0][1] if gn_links else "") or (fm_links[0][1] if fm_links else "") or str(msg.get("link") or "")

    local_summary, local_transcript = _load_local_shared_meeting_docs(raw_content)
    clean_msg_body = _strip_leading_mentions(raw_content)

    # 群消息正文里的 TODO 和本地完整纪要里的 TODO 合并保留
    msg_todos = _extract_todos_from_markdown(clean_msg_body)
    summary_md = local_summary or clean_msg_body
    title = str(custom_title or "").strip() or _extract_meeting_title(
        local_summary or clean_msg_body,
        fallback_channel=channel,
        fallback_date=recorded_at,
    )

    return {
        "id": f"group_msg_{msg_id}",
        "provider": "feishu_group_note",
        "provider_label": "群会议纪要",
        "note_type": "meeting",
        "title": title,
        "ts": ts,
        "recorded_at": recorded_at,
        "summary_md": summary_md,
        "transcript": local_transcript,
        "todos": msg_todos,
        "url": source_url,
        "origin_channel": re.sub(r"^(?:群聊|私聊)[:：]", "", channel).strip() or channel,
        "origin_sender": sender,
        "origin_uid": uid,
    }


def extract_recording_from_url(
    url: str,
    *,
    origin_channel: str = "",
    origin_sender: str = "",
    origin_uid: str = "",
    context_text: str = "",
) -> dict[str, Any]:
    """根据粘贴或群聊提取到的飞书妙记 / Get笔记链接，自动拉取并结构化整理入库。"""
    clean_url = str(url or "").strip()
    if not clean_url:
        return {"ok": False, "error": "请粘贴飞书妙记或得到大脑（Get笔记）的链接"}

    fm_match = FEISHU_MINUTE_URL_RE.search(clean_url)
    if fm_match:
        token = fm_match.group(1)
        full_url = fm_match.group(0)
        probe = probe_feishu_minutes()
        if probe.get("status") == "ready":
            bin_path = _find_bin("lark-cli")
            detail = _fetch_feishu_minute_detail(
                bin_path,
                token,
                _build_exec_env(),
                origin={"channel": origin_channel, "sender": origin_sender, "uid": origin_uid, "url": full_url},
            )
            if detail:
                res = ingest_recordings([detail])
                return {**res, "provider": "feishu_minutes", "title": detail["title"]}
        # 尚未补妙记权限或拉取失败：先存一条结构化占位记录，保证群里的录音链接不丢
        placeholder = {
            "id": token,
            "provider": "feishu_minutes",
            "provider_label": "飞书妙记",
            "title": f"群聊分享的飞书录音（{token[:8]}）" if origin_channel else f"飞书妙记（{token[:8]}）",
            "ts": time.time(),
            "summary": "已识别到飞书妙记链接，待完成飞书妙记扫码授权后自动补拉总结、待办与原文。",
            "url": full_url,
            "origin_channel": origin_channel,
            "origin_sender": origin_sender,
            "origin_uid": origin_uid,
            "pending_auth": True,
        }
        res = ingest_recordings([placeholder])
        return {
            **res,
            "provider": "feishu_minutes",
            "pending_auth": True,
            "message": "已收录该飞书妙记链接；完成飞书妙记扫码授权后会自动补全总结与待办。",
        }

    gn_match = GETNOTE_URL_RE.search(clean_url)
    if gn_match:
        nid = gn_match.group(1)
        full_url = gn_match.group(0)
        bin_path = _find_bin("getnote")
        if bin_path and "share_note" not in clean_url:
            detail = _fetch_getnote_detail(bin_path, nid, _build_exec_env())
            if detail:
                detail["origin_channel"] = origin_channel
                detail["origin_sender"] = origin_sender
                detail["origin_uid"] = origin_uid
                res = ingest_recordings([detail])
                return {**res, "provider": "getnote", "title": detail["title"]}
        # Get笔记公开分享链接或非本人账号笔记：先结合上下文收录，保留原链接可一键打开
        clean_ctx = _strip_leading_mentions(context_text)
        title = _extract_meeting_title(clean_ctx, fallback_channel=origin_channel) if clean_ctx else f"Get笔记分享（{nid[:8]}）"
        summary = clean_ctx or f"已收录 Get笔记分享链接：{full_url}\n\n可点击上方「原链接」查看完整内容与原声。"
        item = {
            "id": f"gn_share_{nid}",
            "provider": "feishu_group_getnote",
            "provider_label": "群笔记链接",
            "note_type": "meeting",
            "title": title,
            "ts": time.time(),
            "summary_md": summary,
            "url": full_url,
            "origin_channel": re.sub(r"^(?:群聊|私聊)[:：]", "", origin_channel).strip() or origin_channel,
            "origin_sender": origin_sender,
            "origin_uid": origin_uid,
        }
        res = ingest_recordings([item])
        return {**res, "provider": "feishu_group_getnote", "title": title}

    return {"ok": False, "error": "暂未识别该链接，目前支持飞书妙记（feishu.cn/minutes/...）和得到大脑（biji.com/note/...）链接"}


def extract_recordings_from_lark_messages(
    messages: list[dict[str, Any]],
    *,
    respect_switch: bool = True,
) -> dict[str, Any]:
    """扫描飞书消息，自动捕获群聊/私聊中的笔记链接（飞书妙记、Get笔记）与文字会议纪要，单条消息合并去重入库。"""
    if respect_switch:
        state = load_recordings_state()
        if not state.get("auto_extract_group_links", True):
            return {"ok": True, "skipped": True, "extracted": 0, "added": 0, "updated": 0, "auto_todos": 0, "uids": []}

    extracted = 0
    added = 0
    updated = 0
    auto_todos = 0
    uids: list[str] = []
    seen_tokens: set[str] = set()
    note_items: list[dict[str, Any]] = []

    for msg in messages:
        if not isinstance(msg, dict) or msg.get("source") != "lark":
            continue
        content = str(msg.get("content") or "")
        blob = "\n".join(
            [
                content,
                str(msg.get("link") or ""),
                json.dumps(msg.get("raw") or {}, ensure_ascii=False) if isinstance(msg.get("raw"), dict) else str(msg.get("raw_json") or ""),
            ]
        )
        ch = str(msg.get("channel") or "")
        sender = str(msg.get("sender_name") or "")
        muid = str(msg.get("uid") or "")

        # 1) 如果整条消息本身就是结构化文字会议纪要（可能同时带 Get笔记链接/坚果云路径），聚合成一条完整记录
        if is_group_meeting_note(content):
            item = build_recording_item_from_lark_msg(msg, force=True)
            if item:
                note_items.append(item)
                for tok, _ in extract_feishu_minute_links(blob):
                    seen_tokens.add(f"fm:{tok}")
                for nid, _ in extract_getnote_links(blob):
                    seen_tokens.add(f"gn:{nid}")
                continue

        # 2) 纯链接消息：提取飞书妙记链接与 Get笔记链接
        for tok, url in extract_feishu_minute_links(blob):
            key = f"fm:{tok}"
            if key in seen_tokens:
                continue
            seen_tokens.add(key)
            res = extract_recording_from_url(url, origin_channel=ch, origin_sender=sender, origin_uid=muid, context_text=content)
            if res.get("added") or res.get("updated"):
                extracted += 1
                added += int(res.get("added") or 0)
                updated += int(res.get("updated") or 0)
                auto_todos += int(res.get("auto_todos") or 0)
                uids.extend(res.get("uids") or [])

        for nid, url in extract_getnote_links(blob):
            key = f"gn:{nid}"
            if key in seen_tokens:
                continue
            seen_tokens.add(key)
            res = extract_recording_from_url(url, origin_channel=ch, origin_sender=sender, origin_uid=muid, context_text=content)
            if res.get("added") or res.get("updated"):
                extracted += 1
                added += int(res.get("added") or 0)
                updated += int(res.get("updated") or 0)
                auto_todos += int(res.get("auto_todos") or 0)
                uids.extend(res.get("uids") or [])

    if note_items:
        res = ingest_recordings(note_items)
        added += int(res.get("added") or 0)
        updated += int(res.get("updated") or 0)
        auto_todos += int(res.get("auto_todos") or 0)
        uids.extend(res.get("uids") or [])
        extracted += len(note_items)

    return {
        "ok": True,
        "extracted": extracted,
        "added": added,
        "updated": updated,
        "auto_todos": auto_todos,
        "uids": uids,
    }


def backfill_group_recordings(days: int = 7) -> dict[str, Any]:
    """回扫本地收件箱最近 N 天（默认 7 天）的飞书消息，把群里已发的笔记链接与文字会议纪要批量并入「录音」。"""
    days_clamped = max(1, min(90, int(days or 7)))
    since_ts = time.time() - days_clamped * 86400
    inbox_store.init_db()
    conn = inbox_store.connect_db()
    try:
        rows = conn.execute(
            """
            SELECT uid, source, channel, message_id, sender_name, subject, content, link, sent_at, received_ts, raw_json
            FROM messages
            WHERE source = 'lark' AND archived = 0 AND received_ts >= ?
            ORDER BY received_ts DESC
            LIMIT 2000
            """,
            (since_ts,),
        ).fetchall()
    finally:
        conn.close()

    msgs = [dict(r) for r in rows]
    res = extract_recordings_from_lark_messages(msgs, respect_switch=False)
    return {
        **res,
        "days": days_clamped,
        "scanned": len(msgs),
    }


def collect_messages_as_recording(uids: list[str], title: str = "") -> dict[str, Any]:
    """将用户手动选中的 1 条或多条聊天消息整理并入「录音」列表，自动识别其中的链接、本地纪要与待办。"""
    clean_uids = [str(u).strip() for u in (uids or []) if str(u).strip()]
    if not clean_uids:
        return {"ok": False, "error": "请选择要收入录音纪要的消息"}
    msgs = inbox_store.get_messages_by_uids(clean_uids)
    if not msgs:
        return {"ok": False, "error": "找不到对应消息"}

    if len(msgs) == 1:
        msg = msgs[0]
        content = str(msg.get("content") or "")
        # 若整条消息只有纯飞书妙记/Get笔记链接（不含长正文），直接走链接提取
        stripped = _strip_leading_mentions(content)
        fm = extract_feishu_minute_links(stripped)
        gn = extract_getnote_links(stripped)
        if not is_group_meeting_note(stripped) and len(stripped) < 120 and (fm or gn):
            target_url = fm[0][1] if fm else gn[0][1]
            return extract_recording_from_url(
                target_url,
                origin_channel=str(msg.get("channel") or ""),
                origin_sender=str(msg.get("sender_name") or ""),
                origin_uid=str(msg.get("uid") or ""),
                context_text=content,
            )
        item = build_recording_item_from_lark_msg(msg, force=True, custom_title=title)
        if not item:
            return {"ok": False, "error": "这条消息没有可整理的文字内容"}
        res = ingest_recordings([item])
        return {**res, "title": item["title"]}

    # 多选合并为一条群讨论纪要
    msgs_sorted = sorted(msgs, key=lambda x: float(x.get("received_ts") or 0))
    first = msgs_sorted[0]
    last = msgs_sorted[-1]
    merged_lines = [
        f"**{m.get('sender_name') or '成员'}**（{str(m.get('sent_at') or '')[5:16]}）：\n{_strip_leading_mentions(str(m.get('content') or ''))}"
        for m in msgs_sorted
        if str(m.get("content") or "").strip()
    ]
    merged_text = "\n\n".join(merged_lines)
    if not merged_text:
        return {"ok": False, "error": "选中的消息没有可整理的文字内容"}
    synth_msg = {
        **last,
        "content": merged_text,
        "message_id": f"bundle_{hashlib.sha1(','.join(clean_uids).encode('utf-8')).hexdigest()[:12]}",
        "sender_name": first.get("sender_name") or last.get("sender_name") or "",
    }
    item = build_recording_item_from_lark_msg(synth_msg, force=True, custom_title=title)
    if not item:
        return {"ok": False, "error": "无法整理选中的消息"}
    res = ingest_recordings([item])
    return {**res, "title": item["title"]}


# ───────── 首次初始化：扫码 / OAuth 自动绑定会话 ─────────

def _make_qr_data_url(url: str) -> str:
    """利用本机 lark-cli auth qrcode 生成标准 PNG 二维码 Data URL（无外部依赖）。"""
    bin_path = _find_bin("lark-cli")
    if not bin_path or not url:
        return ""
    env = _build_exec_env()
    tmp_path = Path("/tmp") / f"tiny_inbox_qr_{secrets.token_hex(6)}.png"
    try:
        proc = subprocess.run(
            [bin_path, "auth", "qrcode", url, "-o", str(tmp_path), "--size", "240"],
            capture_output=True,
            text=True,
            timeout=10,
            env=env,
        )
        if proc.returncode == 0 and tmp_path.is_file():
            b64 = base64.b64encode(tmp_path.read_bytes()).decode("ascii")
            return f"data:image/png;base64,{b64}"
    except Exception:
        pass
    finally:
        with contextlib.suppress(OSError):
            tmp_path.unlink()
    return ""


def start_recording_auth(provider: str) -> dict[str, Any]:
    """启动飞书妙记或得到大脑的扫码/OAuth 自动绑定会话，立即返回二维码与授权链接。"""
    p = str(provider or "").strip()
    if p == "feishu_minutes":
        return _start_feishu_minutes_auth()
    if p == "getnote":
        return _start_getnote_auth()
    return {"ok": False, "error": f"不支持的录音来源：{p}"}


def _start_feishu_minutes_auth() -> dict[str, Any]:
    bin_path = _find_bin("lark-cli")
    if not bin_path:
        return {"ok": False, "error": "本机未安装 lark-cli"}
    env = _build_exec_env()
    proc = subprocess.run(
        [bin_path, "auth", "login", "--domain", "minutes,vc", "--no-wait", "--json"],
        capture_output=True,
        text=True,
        timeout=20,
        env=env,
    )
    raw = (proc.stdout or proc.stderr or "").strip()
    idx = raw.find("{")
    if proc.returncode != 0 or idx < 0:
        return {"ok": False, "error": f"发起飞书授权失败：{raw[:220]}"}
    try:
        payload = json.loads(raw[idx:])
    except json.JSONDecodeError:
        return {"ok": False, "error": "飞书授权返回格式无法解析"}

    data = payload.get("data") if isinstance(payload.get("data"), dict) else payload
    device_code = str(data.get("device_code") or "").strip()
    verify_url = str(
        data.get("verification_uri_complete") or data.get("verification_url") or data.get("verification_uri") or ""
    ).strip()
    user_code = str(data.get("user_code") or "").strip()
    if not device_code or not verify_url:
        return {"ok": False, "error": "未拿到飞书扫码授权链接，请检查网络连接"}

    qr_data_url = _make_qr_data_url(verify_url)
    sid = f"auth_{secrets.token_hex(8)}"
    sess = {
        "session_id": sid,
        "provider": "feishu_minutes",
        "status": "pending",
        "url": verify_url,
        "user_code": user_code,
        "qr_data_url": qr_data_url,
        "message": "请用飞书手机端扫描二维码，或在浏览器中打开授权链接完成授权。",
        "created_ts": time.time(),
    }
    with _AUTH_LOCK:
        _AUTH_SESSIONS[sid] = sess

    def _poll_worker() -> None:
        try:
            r = subprocess.run(
                [bin_path, "auth", "login", "--device-code", device_code, "--json"],
                capture_output=True,
                text=True,
                timeout=300,
                env=env,
            )
            with _AUTH_LOCK:
                cur = _AUTH_SESSIONS.get(sid)
                if not cur:
                    return
                if r.returncode == 0:
                    cur["status"] = "success"
                    cur["message"] = "飞书妙记已绑定成功，已开启「仅同步从现在开始的新录音」。"
                    update_recordings_config({"providers": {"feishu_minutes": {"enabled": True, "reset_since_now": True}}})
                else:
                    cur["status"] = "failed"
                    cur["message"] = (r.stderr or r.stdout or "授权超时或已取消").strip()[:200]
        except subprocess.TimeoutExpired:
            with _AUTH_LOCK:
                if sid in _AUTH_SESSIONS:
                    _AUTH_SESSIONS[sid]["status"] = "expired"
                    _AUTH_SESSIONS[sid]["message"] = "二维码已超时，请重新点击「扫码绑定」。"
        except Exception as exc:
            with _AUTH_LOCK:
                if sid in _AUTH_SESSIONS:
                    _AUTH_SESSIONS[sid]["status"] = "failed"
                    _AUTH_SESSIONS[sid]["message"] = str(exc)[:200]

    threading.Thread(target=_poll_worker, daemon=True).start()
    return {"ok": True, **sess}


def _start_getnote_auth() -> dict[str, Any]:
    bin_path = _find_bin("getnote")
    if not bin_path:
        return {"ok": False, "error": "本机未安装 getnote CLI"}
    env = _build_exec_env()
    # 避免自动弹窗阻塞，读取 stdout/stderr 提取 OAuth URL 并转成二维码
    env["BROWSER"] = "true"
    sid = f"auth_{secrets.token_hex(8)}"
    sess: dict[str, Any] = {
        "session_id": sid,
        "provider": "getnote",
        "status": "pending",
        "url": "",
        "user_code": "",
        "qr_data_url": "",
        "message": "正在向得到大脑申请授权链接…",
        "created_ts": time.time(),
    }
    with _AUTH_LOCK:
        _AUTH_SESSIONS[sid] = sess

    ready_evt = threading.Event()

    def _worker() -> None:
        try:
            proc = subprocess.Popen(
                [bin_path, "auth", "login"],
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                env=env,
            )
            lines: list[str] = []
            assert proc.stdout is not None
            for raw_line in proc.stdout:
                line = raw_line.strip()
                if not line:
                    continue
                lines.append(line)
                um = URL_RE.search(line)
                if um and not sess["url"]:
                    url = um.group(0).rstrip(".,;)")
                    qr = _make_qr_data_url(url)
                    with _AUTH_LOCK:
                        sess["url"] = url
                        sess["qr_data_url"] = qr
                        sess["message"] = "请用手机扫描二维码或点击链接在浏览器完成得到大脑授权。"
                    ready_evt.set()
                cm = re.search(r"(?:code|验证码|授权码)\s*[:：]\s*([A-Z0-9-]{4,16})", line, re.I)
                if cm and not sess["user_code"]:
                    with _AUTH_LOCK:
                        sess["user_code"] = cm.group(1)
            rc = proc.wait(timeout=300)
            with _AUTH_LOCK:
                if rc == 0:
                    sess["status"] = "success"
                    sess["message"] = "得到大脑已绑定成功，已开启「仅同步从现在开始的新录音」。"
                    update_recordings_config({"providers": {"getnote": {"enabled": True, "reset_since_now": True}}})
                else:
                    sess["status"] = "failed"
                    sess["message"] = (" ".join(lines[-2:]) or "授权未完成，也可以使用 API Key 绑定").strip()[:200]
            ready_evt.set()
        except Exception as exc:
            with _AUTH_LOCK:
                sess["status"] = "failed"
                sess["message"] = str(exc)[:200]
            ready_evt.set()

    threading.Thread(target=_worker, daemon=True).start()
    ready_evt.wait(timeout=4.0)
    with _AUTH_LOCK:
        return {"ok": True, **dict(_AUTH_SESSIONS[sid])}


def poll_recording_auth(session_id: str) -> dict[str, Any]:
    with _AUTH_LOCK:
        sess = _AUTH_SESSIONS.get(str(session_id or "").strip())
        if not sess:
            return {"ok": False, "error": "授权会话不存在或已过期"}
        return {"ok": True, **dict(sess)}


def save_getnote_apikey(api_key: str, client_id: str = "") -> dict[str, Any]:
    key = str(api_key or "").strip()
    if not key:
        return {"ok": False, "error": "请填写得到大脑（Get笔记）API Key"}
    bin_path = _find_bin("getnote")
    if not bin_path:
        return {"ok": False, "error": "本机未安装 getnote CLI"}
    cmd = [bin_path, "auth", "login", "--api-key", key]
    if str(client_id or "").strip():
        cmd.extend(["--client-id", str(client_id).strip()])
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=15, env=_build_exec_env())
    if proc.returncode != 0:
        return {"ok": False, "error": (proc.stderr or proc.stdout or "API Key 保存失败").strip()[:200]}
    update_recordings_config({"providers": {"getnote": {"enabled": True, "reset_since_now": True}}})
    return {"ok": True, "status": get_recordings_status()}


# ───────── 注册内置「录音」一级来源适配器 ─────────

def _recording_thread_key(row: Any) -> tuple[str, str, str]:
    title = (row["subject"] or "").strip() or "未命名录音"
    return f"rec:{row['uid']}", "recording", title


def _recording_thread_where(tid: str) -> tuple[str, list[Any], str | None]:
    uid = tid[4:] if tid.startswith("rec:") else tid
    return "source = 'recording' AND uid = ?", [uid], None


def _recording_body(row: Any, _kind: str) -> dict[str, Any]:
    rec: dict[str, Any] = {}
    raw_str = row["raw_json"] if "raw_json" in row.keys() else "{}"
    with contextlib.suppress(json.JSONDecodeError, TypeError):
        parsed = json.loads(raw_str or "{}")
        if isinstance(parsed, dict):
            if parsed.get("schema") == "recording_v1":
                rec = parsed
            elif isinstance(parsed.get("raw"), dict) and parsed["raw"].get("schema") == "recording_v1":
                rec = parsed["raw"]
    if rec and not rec.get("summary_display_md"):
        rec["summary_display_md"] = clean_summary_for_display(rec.get("summary_md") or "")
    return {
        "text": (rec.get("summary_display_md") or rec.get("summary_md") or row["content"] or ""),
        "images": [],
        "recording": rec,
    }


def register_recording_source() -> None:
    inbox_sources.register(
        inbox_sources.Source(
            id="recording",
            label="录音",
            kinds={"recording": "录音"},
            owns=lambda src: src == "recording",
            owns_thread=lambda tid: tid.startswith("rec:"),
            thread_key=_recording_thread_key,
            thread_where=_recording_thread_where,
            body=_recording_body,
            caps=frozenset(),
        )
    )
