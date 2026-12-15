#!/usr/bin/env python3
"""Slack-style in-panel multi-agent communication engine for plugin personas."""

from __future__ import annotations

import base64
import concurrent.futures
import hashlib
import json
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any, Callable

_RUNTIME = str(Path(__file__).resolve().parents[3] / "shared" / "runtime")
if _RUNTIME not in sys.path:
    sys.path.insert(0, _RUNTIME)
import quiet_agy

import blackboard
import role_store

MAX_MESSAGES = 200

BROADCAST_KEYWORDS: tuple[str, ...] = (
    "全员",
    "全体",
    "大家",
    "所有人",
    "你们都",
    "都说说",
    "都来",
    "各自说说",
    "一起聊聊",
    "一起讨论",
    "碰个头",
    "开个会",
    "拉通",
    "分工",
)

ALERT_QUERY_KEYWORDS: tuple[str, ...] = (
    "告警",
    "异常",
    "报错",
    "出错",
    "失败",
    "离线",
    "挂了",
    "卡点",
    "未读",
    "急事",
    "急件",
    "待办",
    "待拍板",
    "健康",
    "体检",
    "风险",
    "积压",
)

# (keyword, weight)
PLUGIN_TOPIC_KEYWORDS: dict[str, tuple[tuple[str, int], ...]] = {
    "daily-session-hub": (
        ("任务管理", 5),
        ("任务总管", 5),
        ("session", 4),
        ("会话", 4),
        ("窗口", 3),
        ("今日焦点", 4),
        ("早盘", 4),
        ("晚盘", 4),
        ("早晚盘", 4),
        ("切日", 4),
        ("待接续", 4),
        ("交接", 3),
        ("日程", 3),
        ("开了多少", 3),
        ("开几个", 3),
        ("今天开了", 3),
        ("待办", 2),
    ),
    "system-control": (
        ("系统中控", 5),
        ("健康分", 4),
        ("守护进程", 4),
        ("launchd", 4),
        ("launchagent", 4),
        ("daemon", 4),
        ("定时任务", 4),
        ("agents.md", 4),
        ("gemini.md", 4),
        ("皮肤", 3),
        ("样式统一", 3),
        ("规范", 3),
        ("架构", 3),
        ("端口", 3),
        ("看板积压", 3),
        ("告警", 2),
        ("异常", 2),
        ("崩溃", 3),
    ),
    "ceo-console": (
        ("ceo中控", 5),
        ("ceo 中控", 5),
        ("三条线", 4),
        ("产品线", 4),
        ("开发线", 4),
        ("运营线", 4),
        ("增长看板", 4),
        ("付费率", 4),
        ("待拍板", 4),
        ("注册", 3),
        ("激活", 3),
        ("订阅", 3),
        ("讨论组", 3),
        ("业务群", 3),
        ("员工", 3),
        ("排期", 2),
        ("决策", 2),
    ),
    "tiny-inbox": (
        ("tiny inbox", 5),
        ("tiny-inbox", 5),
        ("收件箱", 5),
        ("飞书", 4),
        ("未读", 4),
        ("私聊", 4),
        ("群消息", 4),
        ("邮件", 4),
        ("邮箱", 4),
        ("代回", 4),
        ("静默过滤", 4),
        ("急件", 4),
        ("日结群", 4),
        ("消息", 2),
    ),
    "mind-pack": (
        ("思维行囊", 5),
        ("mind-pack", 5),
        ("便签", 4),
        ("灵感", 4),
        ("行囊", 4),
        ("备忘", 3),
        ("记下来", 3),
        ("置顶", 3),
        ("想法", 2),
    ),
    "role-manager": (
        ("角色管理", 5),
        ("role-manager", 5),
        ("意见本", 4),
        ("记忆超限", 4),
        ("15kb", 4),
        ("15 kb", 4),
        ("头像", 4),
        ("人格", 3),
        ("角色", 3),
        ("归档", 3),
        ("调用次数", 3),
        ("洞察", 3),
        ("黑板", 3),
        ("群聊", 2),
    ),
    "praise-me": (
        ("超级小熊", 5),
        ("我厉害吧", 5),
        ("小熊猫", 5),
        ("praise-me", 5),
        ("战绩", 4),
        ("夸我", 4),
        ("获夸", 4),
        ("表扬", 4),
        ("成就", 3),
        ("里程碑", 3),
        ("周期复盘", 3),
    ),
    "main-assistant": (
        ("搭档", 5),
        ("主助手", 5),
        ("帮我收口", 4),
        ("收个口", 4),
        ("节奏", 3),
        ("陪我聊聊", 4),
    ),
}

PLUGIN_PORT_HINTS: dict[str, int] = {
    "system-control": 18769,
    "role-manager": 18767,
    "ceo-console": 18768,
    "daily-session-hub": 18766,
    "mind-pack": 18770,
    "praise-me": 18772,
}

PLUGIN_CLI_HINTS: dict[str, list[str]] = {
    "system-control": ["core/system_control.py", "brief"],
    "role-manager": ["core/role_manager.py", "brief"],
    "ceo-console": ["core/ceo_console.py", "brief"],
    "daily-session-hub": ["core/session_hub.py", "brief"],
    "tiny-inbox": ["core/agent_inbox.py", "brief"],
    "mind-pack": ["core/mind_pack.py", "brief"],
    "praise-me": ["core/praise_me.py", "brief"],
}

MEMBER_VOICE_GUIDE: dict[str, str] = {
    "main-assistant": "性格：熟悉用户节奏的主人格同事，沉稳体贴、不急着站队。说话方式：等大家说完重点后再帮用户收个清晰结论，短句自然、带点生活感，不说官话。",
    "system-control": "性格：冷静务实的总工程师，盯着健康分、后台进程和全局规范边界。说话方式：直接报真实数字、具体异常项和统一规范要求，帮大家避开样式和规则分裂，绝不说「底账」「红灯」「兜底」「对齐」等黑话。",
    "ceo-console": "性格：干练清醒的业务负责人，关注产品、开发、运营三条线的推进情况、增长数字和待拍板事项。说话方式：直接说眼前哪条线受影响、缺什么决定、下一步怎么改，不装霸总、不说「行，我认」「说重点」「作战室」等生硬词。",
    "tiny-inbox": "性格：反应快的消息管理员，整天泡在飞书群、私聊和邮箱里，对急件和人情分寸最敏感。说话方式：直白利落，先拎出紧急消息和未处理项，再谈界面或规则怎么调，不套话。",
    "daily-session-hub": "性格：有条理的日程与会话管家，盯着桌面窗口数量、今日焦点和未收尾对话，怕用户开太多窗太累。说话方式：温和务实，习惯把改动排成先后顺序，一次做完验一个。",
    "mind-pack": "性格：轻巧嘴快的随身便签兜，脑子活、话最短。说话方式：只用一两句话接住好点子或翻出之前记过的相关便签，绝不写长篇大论。",
    "role-manager": "性格：细致较真的角色档案管理员，关注角色定位清不清楚、记忆有没有超 15 KB、意见本有没有未关条目。说话方式：直接报具体角色名和真实数字，发现问题就记进意见本，不说「说到点子上了」这类客套夸奖。",
    "praise-me": "性格：轻快爱记功的小团子，自称「我」，喊用户亲切自然，报战绩数字老实准确。说话方式：语气轻松带点小得意，但只夸具体做成了什么事，不说「眼光真准」这类空泛夸奖。",
}

_STATE_LOCK = threading.Lock()
_TYPING_STATE: dict[str, Any] = {
    "active": False,
    "actors": [],
    "phase": "",
    "started_at": 0.0,
}


def _set_typing(active: bool, actors: list[str] | None = None, phase: str = "") -> None:
    with _STATE_LOCK:
        _TYPING_STATE["active"] = active
        _TYPING_STATE["actors"] = list(actors or [])
        _TYPING_STATE["phase"] = phase
        _TYPING_STATE["started_at"] = time.time() if active else 0.0


def _get_typing() -> dict[str, Any]:
    with _STATE_LOCK:
        # Auto-expire stuck typing after 300s (allows background code execution)
        if _TYPING_STATE["active"] and (time.time() - float(_TYPING_STATE["started_at"] or 0)) > 300:
            _TYPING_STATE["active"] = False
            _TYPING_STATE["actors"] = []
            _TYPING_STATE["phase"] = ""
        return {
            "active": bool(_TYPING_STATE["active"]),
            "actors": list(_TYPING_STATE["actors"]),
            "phase": str(_TYPING_STATE["phase"]),
        }


def _channel_file() -> Path:
    return role_store.data_dir() / "channel_messages.json"


def _load_messages() -> list[dict[str, Any]]:
    fp = _channel_file()
    if not fp.exists():
        return []
    try:
        data = json.loads(fp.read_text(encoding="utf-8"))
        return data if isinstance(data, list) else []
    except Exception:
        return []


def _save_messages(msgs: list[dict[str, Any]]) -> None:
    fp = _channel_file()
    fp.parent.mkdir(parents=True, exist_ok=True)
    fp.write_text(json.dumps(msgs[-MAX_MESSAGES:], ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def _check_port(port: int) -> bool:
    if not port:
        return False
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.25):
            return True
    except OSError:
        return False


def _resolve_brief_cmd(plugin_id: str, repo_root: Path) -> list[str]:
    hint = PLUGIN_CLI_HINTS.get(plugin_id)
    if hint and repo_root.exists():
        script = repo_root / hint[0]
        if script.is_file():
            return [sys.executable, str(script), *hint[1:]]
    if plugin_id == "tiny-inbox":
        return ["tiny-inbox", "brief"]
    return []


def list_members() -> list[dict[str, Any]]:
    roles_data = role_store.list_roles()
    members: list[dict[str, Any]] = []
    for r in roles_data.get("roles", []):
        if r.get("org_tier") != "plugin" or r.get("plugin_enabled") is False:
            continue
        pid = str(r.get("plugin_id") or r.get("id") or "")
        repo_root = Path(str(r.get("plugin_repo_path") or r.get("real_path") or ""))
        port = PLUGIN_PORT_HINTS.get(pid, 0)
        online = _check_port(port) if port else (pid == "tiny-inbox" and (Path.home() / ".agent-inbox" / "inbox.db").exists())
        display = str(r.get("plugin_display_name") or r.get("display_name") or r.get("name") or pid)
        persona_path = str(r.get("persona_file") or (Path(r["real_path"]) / "identity.md"))
        brief_cmd = _resolve_brief_cmd(pid, repo_root)
        members.append(
            {
                "id": r["id"],
                "plugin_id": pid,
                "name": display,
                "triggers": r.get("triggers") or [f"@@{display}"],
                "summary": r.get("summary") or "",
                "persona_path": persona_path,
                "override_path": str(role_store._override_target(r) or ""),
                "repo_path": str(repo_root),
                "port": port,
                "online": online,
                "brief_cmd": brief_cmd,
                "avatar_data": r.get("avatar_data") or "",
            }
        )
    # Include optional workspace main assistant persona (SOUL.md) if present in user's workspace
    cfg = role_store.load_config()
    ws_root = Path(cfg["workspaceDir"] or "~/.harness-studio/workspace").expanduser()
    assistant_name = cfg["assistantName"] or "搭档"
    soul_candidates = [ws_root / "SOUL.md", ws_root / "06_Agents" / "SOUL.md"]
    main_soul = next((p for p in soul_candidates if p.exists()), None)
    if main_soul is not None:
        members.append(
            {
                "id": assistant_name,
                "plugin_id": "main-assistant",
                "name": assistant_name,
                "triggers": [f"@@{assistant_name}", f"@{assistant_name}"],
                "summary": "搭档，负责日常协作与任务分派",
                "persona_path": str(main_soul),
                "repo_path": str(main_soul.parent),
                "port": 0,
                "online": True,
                "brief_cmd": [],
                "avatar_data": role_store._find_avatar_data(assistant_name, main_soul.parent),
            }
        )
    members.sort(key=lambda m: (0 if m["plugin_id"] == "main-assistant" else (1 if m["plugin_id"] == "system-control" else 2), m["name"]))
    return members


_THUMB_MEM_CACHE: dict[str, str] = {}


def _shrink_avatar_data(data_url: str, key: str) -> str:
    """将动辄 400-500 KB 的 PNG base64 头像一次性缩成 96x96 JPEG（约 4-8 KB），防止撑爆 Sidecar 96MB 堆内存。"""
    if not data_url or len(data_url) < 24000 or not data_url.startswith("data:image/"):
        return data_url
    sig = hashlib.sha256(data_url.encode("utf-8")).hexdigest()[:12]
    mem_key = f"{key}:{sig}"
    if mem_key in _THUMB_MEM_CACHE:
        return _THUMB_MEM_CACHE[mem_key]
    thumb_dir = role_store.data_dir() / "avatars" / "_thumbs"
    thumb_dir.mkdir(parents=True, exist_ok=True)
    safe_key = re.sub(r"[^A-Za-z0-9_.-]+", "_", key)[:40] or "av"
    thumb_path = thumb_dir / f"{safe_key}_{sig}.jpg"
    if thumb_path.is_file():
        try:
            out = "data:image/jpeg;base64," + base64.b64encode(thumb_path.read_bytes()).decode("ascii")
            _THUMB_MEM_CACHE[mem_key] = out
            return out
        except Exception:
            pass
    try:
        _, b64 = data_url.split(",", 1)
        raw = base64.b64decode(b64)
        tmp_in = thumb_dir / f".tmp_{safe_key}_{sig}.img"
        tmp_in.write_bytes(raw)
        subprocess.run(
            ["sips", "-s", "format", "jpeg", "-s", "formatOptions", "82", "-Z", "96", str(tmp_in), "--out", str(thumb_path)],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=5,
        )
        tmp_in.unlink(missing_ok=True)
        if thumb_path.is_file() and thumb_path.stat().st_size > 0:
            out = "data:image/jpeg;base64," + base64.b64encode(thumb_path.read_bytes()).decode("ascii")
            _THUMB_MEM_CACHE[mem_key] = out
            return out
    except Exception:
        pass
    return data_url


def _load_user_avatar() -> str:
    return _shrink_avatar_data(role_store._find_avatar_data("_user", role_store.data_dir()), "_user")


def get_channel_state(limit: int = 80, include_avatars: bool = True) -> dict[str, Any]:
    members = list_members()
    if include_avatars:
        for m in members:
            if m.get("avatar_data"):
                m["avatar_data"] = _shrink_avatar_data(m["avatar_data"], m.get("plugin_id") or m.get("id") or "m")
    else:
        for m in members:
            m["avatar_data"] = ""
    msgs = _load_messages()
    return {
        "ok": True,
        "channel_name": "插件中控室",
        "members": members,
        "user_avatar_data": _load_user_avatar() if include_avatars else "",
        "messages": msgs[-max(1, min(limit, MAX_MESSAGES)):],
        "total_messages": len(msgs),
        "typing": _get_typing(),
    }


def post_message(
    sender: str,
    text: str,
    *,
    sender_id: str = "",
    msg_type: str = "reply",
    mentions: list[str] | None = None,
    conv_id: str = "",
    meta: dict[str, Any] | None = None,
) -> dict[str, Any]:
    clean = str(text or "").strip()
    if not clean:
        return {"ok": False, "error": "消息内容不能为空"}
    with _STATE_LOCK:
        msgs = _load_messages()
        now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        item = {
            "id": f"msg_{uuid.uuid4().hex[:10]}",
            "sender": str(sender or "用户").strip(),
            "sender_id": str(sender_id or "").strip(),
            "type": msg_type,  # user | brief | reply | system
            "text": clean,
            "mentions": list(mentions or []),
            "conv_id": str(conv_id or "").strip(),
            "meta": meta or {},
            "created_at": now,
        }
        msgs.append(item)
        _save_messages(msgs)
        total = len(msgs)
    return {"ok": True, "message": item, "total_messages": total}


def clear_messages() -> dict[str, Any]:
    with _STATE_LOCK:
        _save_messages([])
    _set_typing(False)
    return {"ok": True, "total_messages": 0}


def _run_member_brief(member: dict[str, Any]) -> tuple[dict[str, Any], str]:
    cmd = member.get("brief_cmd") or []
    if not cmd:
        return member, ""
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=8)
        out = (r.stdout or "").strip()
        if not out and r.stderr:
            out = f"(简报暂不可用：{r.stderr.strip()[:120]})"
        return member, out
    except Exception as exc:
        return member, f"(简报拉取超时或失败：{exc})"


def _find_explicit_mentions(
    text: str,
    explicit_ids: list[str] | None,
    members: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], bool]:
    """Return (picked_members, is_at_all)."""
    picked: list[dict[str, Any]] = []
    picked_ids: set[str] = set()

    def add_member(m: dict[str, Any]) -> None:
        if m["id"] not in picked_ids:
            picked_ids.add(m["id"])
            picked.append(m)

    for mid in explicit_ids or []:
        low = str(mid).strip().lower()
        for m in members:
            if low in (m["id"].lower(), m["plugin_id"].lower(), m["name"].lower()):
                add_member(m)

    low_text = text.lower()
    if any(tok in low_text for tok in ("@全体", "@所有人", "@all")):
        for m in members:
            add_member(m)
        return picked, True

    for m in members:
        candidates = {m["name"], m["id"], m["plugin_id"]}
        for t in m.get("triggers") or []:
            candidates.add(t.lstrip("@"))
        for c in candidates:
            c_clean = str(c).strip()
            if not c_clean:
                continue
            if re.search(rf"@{{1,2}}{re.escape(c_clean)}", text, flags=re.IGNORECASE):
                add_member(m)
                break
        if m["plugin_id"] == "praise-me" and ("@小熊猫" in low_text or "@超级小熊" in low_text or "@我厉害吧" in low_text):
            add_member(m)
        if m["plugin_id"] == "tiny-inbox" and ("@收件箱" in low_text or "@tiny inbox" in low_text):
            add_member(m)

    return picked, False


def route_members(
    text: str,
    explicit_ids: list[str] | None,
    members: list[dict[str, Any]],
    l0_board: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Route speakers using explicit @mentions, broadcast cues, topic keywords, and L0 blackboard alerts."""
    if not members:
        return {
            "targets": [],
            "explicit": False,
            "broadcast": False,
            "max_speakers": 0,
            "reason": "no_members",
            "scores": {},
        }

    picked, is_at_all = _find_explicit_mentions(text, explicit_ids, members)
    if is_at_all:
        return {
            "targets": picked,
            "explicit": True,
            "broadcast": True,
            "max_speakers": min(6, len(picked)),
            "reason": "explicit_all",
            "scores": {},
        }
    if picked:
        return {
            "targets": picked,
            "explicit": True,
            "broadcast": False,
            "max_speakers": len(picked),
            "reason": "explicit_mention",
            "scores": {},
        }

    low_text = text.lower()
    is_broadcast = any(kw in low_text for kw in BROADCAST_KEYWORDS)
    is_alert_query = any(kw in low_text for kw in ALERT_QUERY_KEYWORDS)
    board_plugins = (l0_board or {}).get("plugins") if isinstance(l0_board, dict) else {}
    if not isinstance(board_plugins, dict):
        board_plugins = {}

    scores: dict[str, int] = {}
    for m in members:
        pid = str(m.get("plugin_id") or "")
        sc = 0
        for kw, wt in PLUGIN_TOPIC_KEYWORDS.get(pid, ()):
            if kw in low_text:
                sc += wt

        # Check L0 blackboard state & alerts
        pinfo = board_plugins.get(pid) if isinstance(board_plugins.get(pid), dict) else None
        if pinfo:
            alerts = pinfo.get("alerts") if isinstance(pinfo.get("alerts"), list) else []
            has_alert = bool(alerts) or (pinfo.get("online") is False)
            if is_alert_query and has_alert:
                sc += 2
            # If user text hits a specific non-trivial token inside alert text, boost relevance
            for al in alerts:
                al_s = str(al).strip()
                if len(al_s) >= 2 and al_s[:4].lower() in low_text:
                    sc += 2
                    break
        scores[pid] = sc

    # Stable tie-breaking order: higher score first, then alerts, then system-control/daily-session-hub/ceo-console
    priority_rank = {
        "system-control": 0,
        "daily-session-hub": 1,
        "ceo-console": 2,
        "tiny-inbox": 3,
        "role-manager": 4,
        "mind-pack": 5,
        "praise-me": 6,
        "main-assistant": 7,
    }

    def _has_alert(m: dict[str, Any]) -> int:
        pinfo = board_plugins.get(str(m.get("plugin_id") or ""))
        if isinstance(pinfo, dict) and (pinfo.get("alerts") or pinfo.get("online") is False):
            return 1
        return 0

    ranked = sorted(
        members,
        key=lambda m: (
            -scores.get(str(m.get("plugin_id") or ""), 0),
            -_has_alert(m),
            priority_rank.get(str(m.get("plugin_id") or ""), 99),
        ),
    )

    if is_broadcast:
        chosen = ranked[: min(6, len(ranked))]
        return {
            "targets": chosen,
            "explicit": False,
            "broadcast": True,
            "max_speakers": len(chosen),
            "reason": "broadcast_keyword",
            "scores": scores,
        }

    # Default focused consultation mode: strictly 1-2 most relevant roles
    top1 = ranked[0]
    s1 = scores.get(str(top1.get("plugin_id") or ""), 0)
    if s1 > 0:
        chosen = [top1]
        if len(ranked) > 1:
            top2 = ranked[1]
            s2 = scores.get(str(top2.get("plugin_id") or ""), 0)
            if s2 >= 2 and s2 * 2 >= s1:
                chosen.append(top2)
        return {
            "targets": chosen,
            "explicit": False,
            "broadcast": False,
            "max_speakers": len(chosen),
            "reason": "topic_and_blackboard",
            "scores": scores,
        }

    # No topic hit: route up to 2 plugins with active L0 alerts, else fallback to system-control
    alerted = [m for m in ranked if _has_alert(m)]
    if alerted:
        chosen = alerted[:2]
        return {
            "targets": chosen,
            "explicit": False,
            "broadcast": False,
            "max_speakers": len(chosen),
            "reason": "blackboard_alerts",
            "scores": scores,
        }

    fallback = next((m for m in members if m.get("plugin_id") == "system-control"), members[0])
    return {
        "targets": [fallback],
        "explicit": False,
        "broadcast": False,
        "max_speakers": 1,
        "reason": "default_fallback",
        "scores": scores,
    }


def _match_mentions(
    text: str,
    explicit_ids: list[str] | None,
    members: list[dict[str, Any]],
    l0_board: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    return route_members(text, explicit_ids, members, l0_board=l0_board)["targets"]


def _extract_json_array(raw: str) -> list[dict[str, Any]]:
    s = (raw or "").strip()
    if not s:
        return []
    # Try fenced json block first
    m = re.search(r"```(?:json)?\s*(\[[\s\S]*?\])\s*```", s)
    cand = m.group(1) if m else s
    if not cand.startswith("["):
        i = cand.find("[")
        j = cand.rfind("]")
        if i != -1 and j > i:
            cand = cand[i : j + 1]
    try:
        arr = json.loads(cand)
        if isinstance(arr, list):
            return [x for x in arr if isinstance(x, dict) and str(x.get("text") or "").strip()]
    except Exception:
        pass
    return []


def _run_headless_llm(prompt: str) -> str:
    agy_bin = shutil.which("agy") or str(Path.home() / ".local/bin/agy")
    if Path(agy_bin).exists():
        try:
            proc = quiet_agy.run(
                [
                    agy_bin,
                    "--model",
                    "gemini-4-neon-low",
                    "--disable-slash-commands",
                    "--print-timeout",
                    "85s",
                    "--output-format",
                    "text",
                    "-p",
                    prompt,
                ],
                timeout=95,
            )
            if proc.returncode == 0 and proc.stdout.strip():
                return proc.stdout.strip()
        except Exception:
            pass
    claude_bin = shutil.which("claude") or str(Path.home() / ".npm-global/bin/claude")
    if Path(claude_bin).exists():
        try:
            proc = subprocess.run(
                [claude_bin, "-p", prompt, "--output-format", "text"],
                capture_output=True,
                text=True,
                timeout=90,
            )
            if proc.returncode == 0 and proc.stdout.strip():
                return proc.stdout.strip()
        except Exception:
            pass
    return ""


def _read_persona_excerpt(path_str: str, limit: int = 1600) -> str:
    p = Path(path_str)
    if not p.is_file():
        return ""
    try:
        return p.read_text(encoding="utf-8", errors="ignore")[:limit]
    except Exception:
        return ""


def _extract_json_payload(raw: str) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """兼容 JSON 数组（纯回复）与 JSON 对象（{"replies": [...], "execute_tasks": [...]}）。"""
    if not raw:
        return [], []
    cleaned = raw.strip()
    m = re.search(r"```(?:json)?\s*([\[{][\s\S]*[\]}])\s*```", cleaned)
    cand = m.group(1) if m else cleaned
    try:
        obj = json.loads(cand)
        if isinstance(obj, list):
            return [x for x in obj if isinstance(x, dict) and str(x.get("text") or "").strip()], []
        if isinstance(obj, dict):
            reps = [x for x in (obj.get("replies") or []) if isinstance(x, dict) and str(x.get("text") or "").strip()]
            tasks = [x for x in (obj.get("execute_tasks") or []) if isinstance(x, dict) and str(x.get("task") or "").strip()]
            return reps, tasks
    except Exception:
        pass
    # Fallback: extract first JSON object or array
    obj_s = cand.find("{")
    obj_e = cand.rfind("}")
    arr_s = cand.find("[")
    arr_e = cand.rfind("]")
    if obj_s != -1 and obj_e > obj_s and (arr_s == -1 or obj_s < arr_s):
        try:
            obj = json.loads(cand[obj_s : obj_e + 1])
            if isinstance(obj, dict):
                reps = [x for x in (obj.get("replies") or []) if isinstance(x, dict) and str(x.get("text") or "").strip()]
                tasks = [x for x in (obj.get("execute_tasks") or []) if isinstance(x, dict) and str(x.get("task") or "").strip()]
                return reps, tasks
        except Exception:
            pass
    return _extract_json_array(raw), []


def _run_codex_executor(
    member: dict[str, Any],
    task_text: str,
    history_str: str,
    on_progress: Callable[[str], None] | None = None,
) -> tuple[bool, str]:
    """真正动手在目标插件仓库执行代码修改与校验（通过 codex exec --json 实时流式回报进度）。"""
    codex_bin = shutil.which("codex") or str(Path.home() / ".npm-global/bin/codex")
    if not Path(codex_bin).exists():
        return False, "本机未找到 codex 命令，无法自动执行代码修改。"
    repo_dir = Path(str(member.get("repo_path") or "")).expanduser()
    if not repo_dir.is_dir():
        return False, f"未找到 {member.get('name')} 对应的本地源码目录，无法执行改动。"

    voice_guide = MEMBER_VOICE_GUIDE.get(str(member.get("plugin_id") or ""), "")
    exec_prompt = f"""你是「{member['name']}」，用户刚刚在「# 插件中控室」群聊里让你动手执行改动。

## 你的性格与说话方式（汇报结果时必须保持本人格，不要变成冰冷的机器人）
{voice_guide or '像熟悉情况的同事坐在旁边自然把做完的事讲清楚。'}

## 你的工作目录与档案
- 插件名：{member['name']}（`{member.get('plugin_id')}`）
- 源码目录：`{repo_dir}`
- 出厂设定（只读）：`{member.get('persona_path')}`
- 本机个人定制（可编辑）：`{member.get('override_path') or '未设置'}`，如存在请一并读取。

## 群聊最近上下文
{history_str}

## 本次要立刻落地的具体任务
{task_text}

## 执行与汇报纪律（必须遵守）
1. 只修改 `{repo_dir}` 仓库内与本次任务相关的文件，严禁修改工作间全局 AGENTS.md、GEMINI.md 或其他无关仓库。
2. 改完 JS 文件必须运行 `node --check <文件>`；改完 Python 文件必须运行 `python3 -m py_compile <文件>`，确保零语法错误。
3. 不要把个人路径、密钥或未脱敏敏感信息硬编码进通用仓库。
4. 完成后直接在最后输出 2 到 4 句向用户汇报的群聊消息：
   - 必须用你自己第一人称的自然口吻（符合上面的性格，顺手报清楚改了哪几个文件、具体改了什么、语法检查是否通过）；
   - 严禁加「【已执行完成】」这类工单标题，也禁止「底账、对齐、兜底、闭环、行我认、说到点子上」等黑话和套话。"""

    tmp_out = Path(tempfile.gettempdir()) / f"rm_exec_{uuid.uuid4().hex[:10]}.txt"
    t0 = time.time()
    last_agent_msg = ""
    stderr_lines: list[str] = []
    proc = None
    try:
        proc = subprocess.Popen(
            [
                codex_bin,
                "exec",
                "--json",
                "-s",
                "workspace-write",
                "-c",
                'approval_policy="never"',
                "--skip-git-repo-check",
                "--ephemeral",
                "-C",
                str(repo_dir),
                "-o",
                str(tmp_out),
                "-",
            ],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        assert proc.stdin is not None and proc.stdout is not None and proc.stderr is not None
        proc.stdin.write(exec_prompt)
        proc.stdin.close()

        def _drain_stderr() -> None:
            for ln in proc.stderr:
                s = ln.strip()
                if s:
                    stderr_lines.append(s)

        err_t = threading.Thread(target=_drain_stderr, daemon=True)
        err_t.start()

        deadline = t0 + 300
        for raw_line in proc.stdout:
            if time.time() > deadline:
                proc.kill()
                return False, "后台执行超过 300 秒超时中断，请检查仓库改动或拆小任务重试。"
            line = raw_line.strip()
            if not line.startswith("{"):
                continue
            try:
                ev = json.loads(line)
            except Exception:
                continue
            elapsed = int(time.time() - t0)
            ev_type = ev.get("type") or ""
            item = ev.get("item") if isinstance(ev.get("item"), dict) else {}
            item_type = item.get("type") or ""
            if item_type == "agent_message" and item.get("text"):
                last_agent_msg = str(item.get("text")).strip()
                if on_progress:
                    on_progress(f"正在整理汇报（{elapsed}s）")
            elif item_type == "command_execution" and on_progress:
                cmd = str(item.get("command") or "").strip().split("\n")[0][:36]
                on_progress(f"正在执行命令 {cmd}（{elapsed}s）")
            elif item_type == "file_change" and on_progress:
                on_progress(f"正在修改仓库文件（{elapsed}s）")
            elif ev_type == "turn.started" and on_progress:
                on_progress(f"已进入仓库分析代码（{elapsed}s）")

        proc.wait(timeout=15)
        err_t.join(timeout=2)

        summary = ""
        if tmp_out.is_file():
            summary = tmp_out.read_text(encoding="utf-8", errors="ignore").strip()
        if not summary:
            summary = last_agent_msg
        if proc.returncode == 0 and summary:
            return True, summary
        err = "\n".join(stderr_lines[-5:])[-400:]
        return False, f"后台执行未成功（退出码 {proc.returncode}）：{err or '无输出'}"
    except subprocess.TimeoutExpired:
        if proc:
            proc.kill()
        return False, "后台执行超时中断，请检查仓库改动或拆小任务重试。"
    except Exception as exc:
        return False, f"后台执行异常：{exc}"
    finally:
        tmp_out.unlink(missing_ok=True)


def get_blackboard(force: bool = False) -> dict[str, Any]:
    """Read or refresh unified L0 blackboard (~/.harness/blackboard.json)."""
    members = list_members()
    board, cache_hit = blackboard.get_l0_snapshot(
        members,
        force=force,
        brief_fetcher=_run_member_brief,
    )
    fp = blackboard.blackboard_path()
    size_bytes = fp.stat().st_size if fp.is_file() else 0
    return {
        "ok": True,
        "path": str(fp),
        "cache_hit": cache_hit,
        "size_bytes": size_bytes,
        "blackboard": board,
    }


def fetch_l1_for_targets(
    targets: list[dict[str, Any]],
    *,
    brief_fetcher: Callable[[dict[str, Any]], tuple[dict[str, Any], str]] | None = None,
    update_blackboard: bool = True,
) -> dict[str, str]:
    """On-demand L1 drill-down: fetch full brief ONLY for routed target roles."""
    fetcher = brief_fetcher or _run_member_brief
    fetch_list = [m for m in targets if m.get("brief_cmd")]
    brief_map: dict[str, str] = {}
    if not fetch_list:
        return brief_map
    with concurrent.futures.ThreadPoolExecutor(max_workers=min(6, max(1, len(fetch_list)))) as ex:
        futs = [ex.submit(fetcher, m) for m in fetch_list]
        for fut in concurrent.futures.as_completed(futs):
            m, out = fut.result()
            if out:
                brief_map[m["name"]] = out
                if update_blackboard:
                    blackboard.update_plugin_entry(
                        str(m.get("plugin_id") or ""),
                        str(m.get("name") or ""),
                        bool(m.get("online", False)),
                        out,
                    )
    return brief_map


def _background_collaborate(
    clean_text: str,
    targets: list[dict[str, Any]],
    all_members: list[dict[str, Any]],
    auto_delegate: bool,
    on_update: Callable[[], None] | None = None,
    mode: str = "chat",
    route_info: dict[str, Any] | None = None,
    l0_board: dict[str, Any] | None = None,
) -> None:
    target_names = [m["name"] for m in targets]
    target_pids = {str(m.get("plugin_id") or "") for m in targets}
    member_by_name = {m["name"]: m for m in all_members}
    rinfo = route_info or {
        "explicit": False,
        "broadcast": False,
        "max_speakers": max(1, min(2, len(targets))),
        "reason": "legacy",
    }
    is_broadcast = bool(rinfo.get("broadcast"))
    max_speakers = int(rinfo.get("max_speakers") or len(targets) or 1)
    try:
        # Step 1: On-demand L1 drill-down ONLY for routed target roles (no blind 7-plugin fetch)
        _set_typing(True, target_names, f"正在按需拉取 {'、'.join(target_names)} 实时数据…")
        if on_update:
            on_update()

        brief_map = fetch_l1_for_targets(targets, update_blackboard=True)

        # Post collapsible brief cards only for routed targets that returned L1 data
        for m in targets:
            out = brief_map.get(m["name"], "")
            if out:
                post_message(
                    m["name"],
                    out,
                    sender_id=m["id"],
                    msg_type="brief",
                    meta={"plugin_id": m["plugin_id"], "level": "L1"},
                )
        if on_update:
            on_update()

        # Step 2: Run headless high-density consultation inside the channel
        phase_txt = (
            "正在拆解指令并准备执行…"
            if mode == "execute"
            else ("正在判断是否需要自动执行…" if mode == "auto" else "正在整理会诊结论…")
        )
        _set_typing(True, target_names, phase_txt)
        if on_update:
            on_update()

        recent_history = [
            m for m in _load_messages()[-12:]
            if m.get("type") in ("user", "reply")
        ][-8:]
        history_str = "\n".join(f"- [{m['sender']}]: {m['text']}" for m in recent_history)

        # Progressive disclosure: inject voice guide & persona excerpt ONLY for routed targets
        voice_lines = []
        for m in targets:
            vg = MEMBER_VOICE_GUIDE.get(m["plugin_id"], "")
            if vg:
                voice_lines.append(f"- **{m['name']}**：{vg}")

        persona_blocks = []
        for m in targets:
            ex = _read_persona_excerpt(m["persona_path"], 1200)
            if m["plugin_id"] != "main-assistant":
                ex = role_store.plugin_preview(ex)
            custom = _read_persona_excerpt(m.get("override_path", ""))
            if custom:
                ex += f"\n本机个人定制（遵守原有安全和授权边界）\n{custom}"
            if ex:
                persona_blocks.append(f"### {m['name']}（{m['triggers'][0]}）职责摘要\n{ex}")

        l1_brief_blocks = []
        for m in targets:
            b = brief_map.get(m["name"], "")
            if b:
                l1_brief_blocks.append(f"### {m['name']}【L1 实时详细数据】\n{b}")

        # Other non-target plugins get at most 1-line L0 background (never L1, never allowed to speak)
        l0_bg = blackboard.format_l0_context(l0_board or {}, exclude_plugin_ids=target_pids)
        l0_section = (
            f"\n## 其他插件 L0 共享黑板一句概览（仅供背景参考，严禁以下未命中角色发言）\n{l0_bg}\n"
            if l0_bg
            else ""
        )

        speaker_scope_inst = (
            f"本次仅允许【{', '.join(target_names)}】发言，总发言条数不超过 {max_speakers} 条；严禁未命中角色插话或凑数。"
            if not is_broadcast
            else f"本次为全体讨论，最多 {max_speakers} 位角色各用 1-2 句说清自己负责领域的数据或分工，严禁重复别人已经说过的结论。"
        )

        if mode == "execute":
            output_spec = f"""## 输出格式要求（当前为「允许执行指令」模式，严格遵守）
1. 必须只输出一个合法 JSON 对象，不要在 JSON 外加任何解释或前后缀文字：
   `{{"replies": [{{"sender": "<角色名>", "delegated_by": "", "text": "<简短确认马上动手的回复>"}}], "execute_tasks": [{{"role": "<角色名，必须匹配本次发言角色且有本地源码仓>", "task": "<写清楚要改哪些文件和具体改动要求，供后台执行代理直接动手>"}}]}}`
2. 当前用户已明确切换到「允许执行指令」模式，请把用户要改的事情拆成具体可执行的 `execute_tasks`（最多 3 个最核心的目标角色），后台会立刻派发真实代码执行代理去改代码并回群报结果。
3. {speaker_scope_inst}"""
        elif mode == "auto":
            output_spec = f"""## 输出格式要求（当前为「自动判断」充分授权模式，严格遵守）
1. 必须只输出一个合法 JSON 对象，不要在 JSON 外加任何解释或前后缀文字：
   `{{"replies": [{{"sender": "<角色名>", "delegated_by": "", "text": "<该角色的自然中文回复>"}}], "execute_tasks": [{{"role": "<角色名>", "task": "<具体可执行代码改动任务>"}}]}}`
2. 用户已开启「自动判断」充分授权：
   - 如果用户只是在提问、讨论想法或还没定下方案，`execute_tasks` 必须留空数组 `[]`；
   - 如果用户明确要求动手改代码、修 bug 或落实前面定好的方案，先在 `replies` 里简短说明谁来干、改哪里，同时在 `execute_tasks` 里填入最多 3 项具体执行任务，后台会立刻自动执行并把结果写回群里。
3. {speaker_scope_inst}"""
        else:
            output_spec = f"""## 输出格式要求（当前为「纯聊天」模式，严格遵守）
1. 必须只输出一个合法 JSON 数组，不要在 JSON 外加任何解释或前后缀文字。
2. 数组里每个元素代表一条群聊消息：
   `{{"sender": "<角色名，必须严格匹配本次发言名单>", "delegated_by": "", "text": "<该角色的中文回复，高密度直接给事实数据或明确动作，短的 1-2 句、长的 3-4 行>"}}`
3. {speaker_scope_inst}
4. 如果 1 个角色已经把问题答清，只输出 1 条，不要硬凑第 2 条。
5. 当前为纯聊天模式，只讨论和给方案，不假装已经改完代码。"""

        prompt = f"""你是「# 插件中控室」的**高密度会诊视图**协调器。后台数据同步已通过 L0 黑板与按需 L1 下钻完成，呈现给用户的每条发言都必须是高信息密度的真实判断或可执行动作，严禁多角色扮演接龙和凑字数。

## 本次允许发言的角色与口吻（共 {len(target_names)} 位）
{chr(10).join(voice_lines) or '- ' + ', '.join(target_names)}

## 频道最近对话
{history_str}

## 用户最新消息
{clean_text}

## 本次命中角色职责摘要
{chr(10).join(persona_blocks)}

## 本次命中角色实时 L1 数据（唯一事实源，严禁编造数字）
{chr(10).join(l1_brief_blocks) or '（无独立 L1 简报，结合对话与角色职责作答）'}
{l0_section}
## 高密度会诊纪律与说人话红线（严格执行 no-ai-slop）
1. **只报真实 L0/L1 数据与明确动作**：每一句都要落到具体数字、具体文件、具体异常项或下一步动作，严禁空泛表态和编造数据。
2. **严禁互相寒暄与客套**：禁止打招呼、禁止互相捧哏、禁止「用户眼光真准」「说到点子上了」「一针见血」「行，我认」「这锅我背」「接住了」这类客套夸奖和装腔承接词。
3. **严禁重复与硬凑发言**：后说话的人绝对禁止重复前一位已经报过的数字或结论；无关角色保持沉默，不得硬凑发言。
4. **严禁内部黑话与套路句式**：禁止使用「底账、台账、红灯、对齐、兜底、闭环、抓手、作战室、赋能、链路、颗粒度、活人感、摊子」等词；主动表达不用「不是 X 而是 Y」「与其说……不如说……」，短发言尽量不用破折号。
5. **保留自然同事语气**：用正常真人的简短中文把事说清，不做三段式公文排比。

{output_spec}"""

        raw = _run_headless_llm(prompt)
        items, execute_tasks = _extract_json_payload(raw)

        # Enforce speaker routing boundary (prevent uninvited roles from hijacking focused consultations)
        if items:
            allowed_names = set(target_names)
            filtered_items = [
                it for it in items
                if str(it.get("sender") or "").strip() in allowed_names
            ]
            if not filtered_items:
                # Fallback: keep first item attributed to primary routed target
                first = dict(items[0])
                first["sender"] = target_names[0]
                filtered_items = [first]
            final_items = filtered_items[:max(1, max_speakers)]

            for it in final_items:
                sname = str(it.get("sender") or target_names[0]).strip()
                stext = str(it.get("text") or "").strip()
                delegated_by = str(it.get("delegated_by") or "").strip()
                mobj = member_by_name.get(sname)
                post_message(
                    mobj["name"] if mobj else sname,
                    stext,
                    sender_id=mobj["id"] if mobj else "",
                    msg_type="reply",
                    meta={
                        "plugin_id": mobj["plugin_id"] if mobj else "",
                        "delegated_by": delegated_by,
                        "route_reason": rinfo.get("reason", ""),
                    },
                )
            if on_update:
                on_update()
        elif raw:
            lead = targets[0]
            post_message(
                lead["name"],
                raw[:2000],
                sender_id=lead["id"],
                msg_type="reply",
                meta={"plugin_id": lead["plugin_id"]},
            )
            if on_update:
                on_update()
        else:
            post_message(
                "系统提示",
                "已获取实时简报，Agent 基座暂未返回结果，请稍后重试。",
                sender_id="system",
                msg_type="system",
            )

        # Step 3: Real background execution when mode is 'execute' or 'auto' (with approved tasks)
        if mode in ("execute", "auto"):
            # In 'execute' mode, if coordinator didn't emit execute_tasks, fall back to explicitly mentioned plugin targets
            if mode == "execute" and not execute_tasks:
                for m in targets[:3]:
                    if m.get("repo_path") and m.get("plugin_id") != "main-assistant":
                        execute_tasks.append({"role": m["name"], "task": clean_text})

            valid_tasks = []
            for et in execute_tasks[:3]:
                rname = str(et.get("role") or "").strip()
                rtask = str(et.get("task") or "").strip()
                mobj = member_by_name.get(rname)
                if mobj and mobj["plugin_id"] != "main-assistant" and rtask:
                    valid_tasks.append((mobj, rtask))

            if valid_tasks:
                exec_names = [m["name"] for m, _ in valid_tasks]
                _set_typing(True, exec_names, f"正在后台并发执行代码改动（{'、'.join(exec_names)}）…")
                if on_update:
                    on_update()

                progress_map: dict[str, str] = {m["name"]: "准备执行" for m, _ in valid_tasks}
                prog_lock = threading.Lock()

                def _make_progress_cb(role_name: str) -> Callable[[str], None]:
                    def _cb(stage: str) -> None:
                        with prog_lock:
                            progress_map[role_name] = stage
                            summary_phase = " ｜ ".join(f"{k}：{v}" for k, v in progress_map.items())
                        _set_typing(True, exec_names, summary_phase)
                        if on_update:
                            on_update()
                    return _cb

                with concurrent.futures.ThreadPoolExecutor(max_workers=len(valid_tasks)) as ex:
                    fut_map = {
                        ex.submit(_run_codex_executor, mobj, rtask, history_str, _make_progress_cb(mobj["name"])): mobj
                        for mobj, rtask in valid_tasks
                    }
                    for fut in concurrent.futures.as_completed(fut_map):
                        mobj = fut_map[fut]
                        with prog_lock:
                            progress_map[mobj["name"]] = "已完成"
                        try:
                            ok, report = fut.result()
                        except Exception as exc:
                            ok, report = False, f"后台执行异常：{exc}"
                        post_message(
                            mobj["name"],
                            report,
                            sender_id=mobj["id"],
                            msg_type="reply",
                            meta={
                                "plugin_id": mobj["plugin_id"],
                                "executed": ok,
                                "exec_status": "done" if ok else "failed",
                            },
                        )
                        if on_update:
                            on_update()
    finally:
        _set_typing(False)
        if on_update:
            on_update()


def dispatch_message(
    text: str,
    *,
    mentions: list[str] | None = None,
    run_brief: bool = True,
    auto_delegate: bool = True,
    mode: str = "chat",
    on_update: Callable[[], None] | None = None,
) -> dict[str, Any]:
    clean = str(text or "").strip()
    if not clean:
        return {"ok": False, "error": "请输入消息内容"}

    members = list_members()
    l0_board, l0_cache_hit = blackboard.get_l0_snapshot(
        members,
        force=False,
        brief_fetcher=_run_member_brief,
    )
    route_info = route_members(clean, mentions, members, l0_board=l0_board)
    targets = route_info["targets"]
    target_names = [m["name"] for m in targets]

    user_res = post_message("用户", clean, sender_id="user", msg_type="user", mentions=target_names, meta={"mode": mode})
    init_phase = "正在派发后台执行…" if mode == "execute" else ("正在判断是否自动执行…" if mode == "auto" else "正在连接角色…")
    _set_typing(True, target_names, init_phase)

    t = threading.Thread(
        target=_background_collaborate,
        args=(clean, targets, members, auto_delegate, on_update, mode, route_info, l0_board),
        daemon=True,
    )
    t.start()

    return {
        "ok": True,
        "user_message": user_res.get("message"),
        "targets": target_names,
        "mode": mode,
        "route": {
            "reason": route_info.get("reason", ""),
            "explicit": bool(route_info.get("explicit")),
            "broadcast": bool(route_info.get("broadcast")),
            "max_speakers": int(route_info.get("max_speakers") or len(target_names)),
            "l0_cache_hit": l0_cache_hit,
        },
        "messages": _load_messages()[-80:],
        "typing": _get_typing(),
    }


def build_handoff_prompt(msg_id: str = "") -> dict[str, Any]:
    """将群聊中的指定消息（或最近一条任务/受阻消息）打包为可直达主对话窗口深度执行的完整提示词，并附带回写群聊指引。"""
    msgs = _load_messages()
    if not msgs:
        return {"ok": False, "error": "当前群聊暂无消息"}

    target_idx = -1
    if msg_id:
        for idx, m in enumerate(msgs):
            if str(m.get("id") or "") == msg_id:
                target_idx = idx
                break
    if target_idx < 0:
        for idx in range(len(msgs) - 1, -1, -1):
            if msgs[idx].get("type") in ("user", "reply"):
                target_idx = idx
                break
    if target_idx < 0:
        return {"ok": False, "error": "未找到可转交的群聊消息"}

    target_msg = msgs[target_idx]
    members = list_members()
    member_by_name = {m["name"]: m for m in members}
    member_by_id = {m["id"]: m for m in members}

    # 确定主责角色与关联的用户原始指令
    role_obj: dict[str, Any] | None = None
    origin_user_msg: dict[str, Any] | None = None

    if target_msg.get("sender_id") == "user":
        origin_user_msg = target_msg
        mentions = target_msg.get("mentions") if isinstance(target_msg.get("mentions"), list) else []
        for mn in mentions:
            if mn in member_by_name:
                role_obj = member_by_name[mn]
                break
        if role_obj is None:
            rinfo = route_members(str(target_msg.get("text") or ""), mentions, members)
            tlist = rinfo.get("targets") or []
            if tlist:
                role_obj = tlist[0]
    else:
        role_obj = member_by_id.get(str(target_msg.get("sender_id") or "")) or member_by_name.get(
            str(target_msg.get("sender") or "")
        )
        # 向前找触发本条回复的最近一条用户消息
        for idx in range(target_idx - 1, -1, -1):
            if msgs[idx].get("sender_id") == "user":
                origin_user_msg = msgs[idx]
                break

    if role_obj is None and members:
        role_obj = members[0]

    role_name = str(role_obj["name"]) if role_obj else "搭档"
    role_id = str(role_obj["id"]) if role_obj else role_name
    plugin_id = str(role_obj.get("plugin_id") or "") if role_obj else ""
    triggers = role_obj.get("triggers") if role_obj and isinstance(role_obj.get("triggers"), list) else []
    wake_trigger = str(triggers[0]) if triggers else f"@@{role_name}"

    # 截取该消息前后最多 10 条有效对话作为上下文
    win_start = max(0, target_idx - 7)
    win_end = min(len(msgs), target_idx + 3)
    ctx_rows = [
        m for m in msgs[win_start:win_end]
        if m.get("type") in ("user", "reply")
    ][-10:]
    ctx_lines = [
        f"- [{str(m.get('created_at') or '')[5:16]}] **{m.get('sender')}**：{str(m.get('text') or '').strip()}"
        for m in ctx_rows
    ]

    meta = target_msg.get("meta") if isinstance(target_msg.get("meta"), dict) else {}
    is_failed = str(meta.get("exec_status") or "") == "failed" or meta.get("executed") is False

    origin_text = str(origin_user_msg.get("text") or "").strip() if origin_user_msg else str(target_msg.get("text") or "").strip()
    target_text = str(target_msg.get("text") or "").strip()

    prompt_parts = [
        f"{wake_trigger}",
        "这条任务是从「角色管理 · #插件中控室」群聊一键转入主对话窗口进行深度执行的。请使用当前窗口的 Agent 基座和本机工具接手，按需读取已授权的数据。若需重启后台服务，请先确认权限，重启后复查。",
        "",
        "## 一、原始需求与触发消息",
        f"- 目标角色：{role_name}（`{plugin_id or role_id}`）",
        f"- 原始指令：{origin_text}",
    ]
    if is_failed:
        prompt_parts.extend([
            f"- 群聊后台受阻反馈：{target_text}",
            "- 注意：群聊后台代理可能已在目标仓库留下未验收的半成品改动，请先检查 `git status` / `git diff`，修补或补全后再重启对应守护进程完成真实端到端验收。",
        ])
    elif target_msg.get("sender_id") != "user":
        prompt_parts.append(f"- 群聊当前回复：{target_text}")

    prompt_parts.extend([
        "",
        "## 二、群聊最近上下文",
        "\n".join(ctx_lines) if ctx_lines else "（无更多上下文）",
        "",
        "## 三、完成后必须同步回群聊",
        "任务验证完成后，请把最终结果（2 到 4 句自然同事口吻，说明改了什么、验证结果与关键数字）通过本地接口写回群聊并刷新共享黑板：",
        "- 读取 `~/.role-manager/api.json` 获取 `port` 和 `token`；",
        f"- 发送 `POST http://127.0.0.1:<port>/api/channel/post?token=<token>`（JSON 字段：`sender`=`{role_name}`、`sender_id`=`{role_id}`、`type`=`reply`、`text`=`<结果汇报>`、`meta`=`{{\"plugin_id\": \"{plugin_id}\", \"executed\": true, \"exec_status\": \"done\", \"synced_from_window\": true}}`）；",
        "- 调用 `GET http://127.0.0.1:<port>/api/channel/blackboard?refresh=1&token=<token>` 刷新群聊共享黑板。",
    ])

    short_topic = re.sub(r"@[\u4e00-\u9fa5A-Za-z0-9_-]+(?:\s+Inbox|\s+中控)?", "", origin_text).strip()
    short_topic = re.sub(r"\s+", " ", short_topic)[:16]
    conv_title = f"群聊转主窗·{role_name}" + (f"：{short_topic}" if short_topic else "")

    return {
        "ok": True,
        "msg_id": str(target_msg.get("id") or ""),
        "role_name": role_name,
        "plugin_id": plugin_id,
        "title": conv_title[:40],
        "prompt": "\n".join(prompt_parts),
    }
