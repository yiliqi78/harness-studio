#!/usr/bin/env python3
"""Central session harvester & no-ai-slop LLM summarizer for Praise Me (超级小熊 · 我厉害吧)."""

from __future__ import annotations

import hashlib
import json
import re
import shutil
import sys
import time
from pathlib import Path
from typing import Any

_RUNTIME = str(Path(__file__).resolve().parents[3] / "shared" / "runtime")
if _RUNTIME not in sys.path:
    sys.path.insert(0, _RUNTIME)
import quiet_agy

import praise_store

BRAIN_DIR = Path.home() / ".gemini" / "antigravity" / "brain"

# Strong-anchor rules for P1 historical backfill (avoid loose keyword false positives)
STRICT_DISCOVER_RULES: list[tuple[str, str, list[str]]] = [
    ("mind-pack", "思维行囊新会话", ["从思维行囊带入以下便签内容", "来自思维行囊的新会话"]),
    ("tiny-inbox", "收件箱整理", ["下面是从本地收件箱汇总出来的", "处理消息：", "Tiny Inbox"]),
    ("ceo-console", "CEO 调度", ["CEO 全局专家", "从 CEO 中控", "PRJ-012（插件全局优化）的专属项目经理"]),
    ("system-control", "系统中控任务", ["从系统中控", "12 项健康体检", "系统健康分", "Harness 迭代需求"]),
    ("role-manager", "角色管理", ["4 步向导", "新角色验货", "现役角色和健康状态", "角色管理"]),
    ("daily-session-hub", "任务管理接续", ["今日灵感整理", "思维行囊」里记录的", "遗留接续"]),
]

# Deterministic no-ai-slop detectors (aligned with ~/.gemini/config/skills/no-ai-slop/scripts/check_slop.py)
SLOP_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    (
        "内部或大厂黑话",
        re.compile(
            r"(?:台账|红灯|假绿灯|真绿灯|摩擦税|耦合拓扑|产线|双源深访|新窗验真|验真|"
            r"颗粒度|信息穿透|心智穿透|价值锚点|底座|交叉透视|全量闭环|闭环|漏检|"
            r"盘家底|赋能|深耕|抓手|底层逻辑|反共识|护城河|全方位|多维度|颠覆性|"
            r"里程碑式|顶层设计|组合拳|新范式|降维打击|生态位|全链路|长效机制|提质增效|"
            r"语义透视|冒烟验证|产出诊断)"
        ),
    ),
    (
        "翻转对比套句",
        re.compile(r"(?:不是[^，。！？；\n]{1,16}[，,]?\s*(?:而是|却是)|与其说[^，。！？；\n]{1,16}不如说|恰恰是|反而是)"),
    ),
    (
        "段首铺垫预告",
        re.compile(r"^\s*(?:值得注意的是|不难发现|不可否认|总而言之|综上所述|换句话说|老实说|说实话)"),
    ),
    (
        "机械公文腔",
        re.compile(r"(?:完成了[^，。！？；]{2,18}的撰写|进行了[^，。！？；]{1,12}|实现了[^，。！？；]{1,12}的)"),
    ),
    (
        "禁用第二人称",
        re.compile(r"[你您]"),
    ),
]


def transcript_path(conversation_id: str) -> Path:
    return BRAIN_DIR / conversation_id / ".system_generated" / "logs" / "transcript.jsonl"


def _extract_text_from_parts(content: Any) -> str:
    if isinstance(content, str):
        return content.strip()
    if isinstance(content, list):
        chunks: list[str] = []
        for item in content:
            if isinstance(item, str):
                chunks.append(item)
            elif isinstance(item, dict):
                t = item.get("text") or item.get("content") or ""
                if isinstance(t, str) and t.strip():
                    chunks.append(t.strip())
        return "\n".join(chunks).strip()
    if isinstance(content, dict):
        t = content.get("text") or content.get("content") or ""
        return str(t).strip()
    return ""


def parse_transcript(conversation_id: str, start_turn_count: int = 0) -> dict[str, Any]:
    """Parse Antigravity transcript.jsonl (supports USER_INPUT / PLANNER_RESPONSE and role-based logs)."""
    tp = transcript_path(conversation_id)
    if not tp.exists():
        return {"exists": False}

    st = tp.stat()
    user_turns: list[str] = []
    assistant_turns: list[str] = []
    tool_events: list[str] = []
    raw_first_user = ""

    try:
        lines = tp.read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError:
        return {"exists": False}

    cur_user_idx = 0
    for line in lines:
        line = line.strip()
        if not line:
            continue
        try:
            obj = json.loads(line)
        except Exception:
            continue

        role = str(obj.get("role") or "").lower()
        ev_type = str(obj.get("type") or "").upper()
        source = str(obj.get("source") or "").upper()
        msg = obj.get("message") if isinstance(obj.get("message"), dict) else obj
        if not role and isinstance(msg, dict):
            role = str(msg.get("role") or "").lower()

        text = _extract_text_from_parts(msg.get("content") if isinstance(msg, dict) else obj.get("content"))
        if not text:
            text = _extract_text_from_parts(obj.get("text") or obj.get("user_request") or "")
        if text and "<USER_REQUEST>" in text:
            m_req = re.search(r"<USER_REQUEST>\s*([\s\S]*?)\s*</USER_REQUEST>", text)
            if m_req:
                text = m_req.group(1).strip()

        is_user = role in ("user", "human") or ev_type == "USER_INPUT" or source == "USER_EXPLICIT"
        is_assistant = role in ("assistant", "model") or ev_type == "PLANNER_RESPONSE"
        is_tool = (
            role in ("tool_call", "tool")
            or ev_type in ("TOOL_CALL", "TOOL_RESULT", "GENERIC")
            or (source == "MODEL" and not is_assistant and bool(ev_type))
        )

        if is_user:
            cur_user_idx += 1
            if cur_user_idx == 1 and text:
                raw_first_user = text[:600]
            if cur_user_idx > start_turn_count and text:
                user_turns.append(text[:800])
        elif is_assistant:
            if cur_user_idx >= start_turn_count and text:
                assistant_turns.append(text[:1200])
            tcalls = msg.get("tool_calls") if isinstance(msg, dict) else None
            if isinstance(tcalls, list) and cur_user_idx >= start_turn_count:
                for tc in tcalls:
                    if isinstance(tc, dict):
                        name = tc.get("name") or (tc.get("function") or {}).get("name") or ""
                        args = tc.get("arguments") or tc.get("args") or ""
                        if name:
                            tool_events.append(f"{name}: {str(args)[:140]}")
        elif is_tool:
            if cur_user_idx >= start_turn_count:
                name = str(obj.get("tool_name") or obj.get("name") or ev_type or "")
                summary = str(obj.get("path") or obj.get("command") or obj.get("summary") or text[:120] or "")[:140]
                if name and summary:
                    tool_events.append(f"{name}: {summary}".strip())

    digest_src = json.dumps(
        {
            "u": len(user_turns),
            "a": len(assistant_turns),
            "last_a": assistant_turns[-1][:300] if assistant_turns else "",
            "tools": len(tool_events),
        },
        ensure_ascii=False,
    )
    digest_hash = hashlib.sha256(digest_src.encode("utf-8")).hexdigest()[:16]

    return {
        "exists": True,
        "mtime": st.st_mtime,
        "size": st.st_size,
        "total_user_turns": cur_user_idx,
        "first_user": raw_first_user,
        "user_turns": user_turns,
        "assistant_turns": assistant_turns,
        "tool_events": tool_events[-18:],
        "digest_hash": digest_hash,
    }


def enforce_third_person(text: str) -> str:
    s = (text or "").strip()
    if not s:
        return s
    s = re.sub(r"你们", "用户团队", s)
    s = re.sub(r"[你您]的", "用户的", s)
    s = re.sub(r"[你您]", "用户", s)
    s = re.sub(r"用户\s*用户", "用户", s)
    return s


def detect_slop_issues(*texts: str) -> list[str]:
    """Return concrete no-ai-slop violations found in candidate copy."""
    hits: list[str] = []
    combined = "\n".join(t for t in texts if t)
    for label, pat in SLOP_PATTERNS:
        m = pat.search(combined)
        if m:
            hits.append(f"{label}（命中「{m.group(0)}」）")
    return hits


def clean_plain_chinese(text: str) -> str:
    """Light deterministic cleanup for residual mechanical wording."""
    s = enforce_third_person(text)
    replacements = [
        ("冒烟验证", "重启检查"),
        ("语义透视", "上下文检查"),
        ("产出诊断报告", "写完现状诊断报告"),
        ("完成了对", "做好了"),
        ("进行了", "做了"),
    ]
    for old, new in replacements:
        s = s.replace(old, new)
    return s.strip()


def _extract_json_block(raw: str) -> dict[str, Any] | None:
    s = (raw or "").strip()
    if not s:
        return None
    m = re.search(r"```(?:json)?\s*(\{[\s\S]*?\})\s*```", s)
    if m:
        s = m.group(1).strip()
    else:
        start = s.find("{")
        end = s.rfind("}")
        if start != -1 and end > start:
            s = s[start : end + 1]
    try:
        obj = json.loads(s)
        return obj if isinstance(obj, dict) else None
    except Exception:
        return None


def _run_agy_prompt(prompt: str, model: str = "gemini-4-neon-low") -> dict[str, Any] | None:
    agy_bin = shutil.which("agy") or str(Path.home() / ".local/bin/agy")
    if not Path(agy_bin).exists():
        return None
    try:
        proc = quiet_agy.run(
            [
                agy_bin,
                "--model",
                model,
                "--disable-slash-commands",
                "--print-timeout",
                "30s",
                "--output-format",
                "text",
                "-p",
                prompt,
            ],
            timeout=34,
        )
        if proc.returncode == 0 and proc.stdout:
            return _extract_json_block(proc.stdout)
    except Exception:
        pass
    return None


def summarize_with_llm(
    *,
    plugin_id: str,
    feature_name: str,
    intent: str,
    parsed: dict[str, Any],
    model: str = "gemini-4-neon-low",
) -> dict[str, Any]:
    """Extract structured praise entry with built-in no-ai-slop guard and 1-shot self-rewrite."""
    profile = praise_store.get_plugin_profile(plugin_id)
    user_excerpt = "\n---\n".join(parsed.get("user_turns", [])[:4])[:1800]
    assistant_tail = "\n---\n".join(parsed.get("assistant_turns", [])[-3:])[:2500]
    tools_excerpt = "\n".join(parsed.get("tool_events", [])[-12:])[:850]

    recent_openings = [
        e["opening_line"]
        for e in praise_store.list_entries(plugin_id=plugin_id, range_key="all", limit=6)
        if e.get("opening_line")
    ]
    avoid_block = "\n".join(f"- {o}" for o in recent_openings) if recent_openings else "（暂无）"

    prompt = (
        "你是「超级小熊（我厉害吧）」的战绩记录助手，要把一次由插件发起的会话，写成一条像人说话的成果气泡。\n\n"
        f"所属插件：{profile['name']}（{plugin_id}）\n"
        f"插件核心主题：{profile['domain']}\n"
        f"功能线索：{feature_name or '插件快捷入口'}\n"
        f"出发主题：{intent or '未提供'}\n\n"
        "【最近已用过的开场白（严禁撞句式或开头词）】\n"
        f"{avoid_block}\n\n"
        "【必须遵守的表达规范（含去 AI 味要求）】\n"
        "1. 没干出实质活就跳过：如果只是寒暄、纯测试、报错中断或没落地，把 has_value 设为 false。\n"
        "2. 严格人称：超级小熊自称「我」，提到用户一律写「用户」，全文严禁出现「你」「您」「你们」。\n"
        "3. 说人话、零黑话：像同事坐在旁边把刚干完的事讲清楚。严禁使用「台账、闭环、抓手、赋能、透视、冒烟验证、底座、产线、颗粒度、全链路、产出、进行了、实现了、完成了……的撰写」等机器腔或行政黑话，也不用「不是…而是…」句式。\n"
        "4. 两层分离：\n"
        "   - feature_name（4~12 字）：根据实际对话写具体功能或对象名（如「召唤 CEO」「技能归属评估」「12 项健康体检」）。\n"
        "   - opening_line（1 句，12~30 字）：俏皮、自然、带点小得意，紧扣这次真实干成的事，每次换不同角度开场，严禁套用「看来我…很顺手」模板。\n"
        "   - fact_summary（1~2 句，35~100 字）：直白、准确写清用户对什么具体文件/模块/事项做了什么改动以及明确结果，不拟人、不打比方。\n"
        "   - impact_note（6~20 字）：直白可核对的结果（如「健康分 82 回到 96」「发出 2 组飞书消息」「修好 3 处异常」）。\n"
        "5. 只输出一个合法 JSON 对象，不要附加任何解释或 Markdown 外层文字：\n"
        '{"has_value": true, "feature_name": "...", "opening_line": "...", "fact_summary": "...", "impact_note": "..."}\n\n'
        f"【用户发起内容】\n{user_excerpt or '(空)'}\n\n"
        f"【关键工具动作】\n{tools_excerpt or '(无)'}\n\n"
        f"【会话最终完成内容】\n{assistant_tail or '(空)'}\n"
    )

    obj = _run_agy_prompt(prompt, model=model)
    if obj is not None:
        if not bool(obj.get("has_value")):
            return {"has_value": False, "used_llm": True}

        opening = str(obj.get("opening_line") or "").strip()
        fact = str(obj.get("fact_summary") or "").strip()
        impact = str(obj.get("impact_note") or "").strip()
        feat = str(obj.get("feature_name") or feature_name or "").strip()

        # Run built-in no-ai-slop check; if violated, trigger 1 fast rewrite pass
        issues = detect_slop_issues(opening, fact, impact)
        if issues and opening and fact:
            rewrite_prompt = (
                "请帮我把下面这条战绩 JSON 改成更像人说话的直白中文，彻底删掉机械公文腔、黑话和第二人称。\n"
                f"需要改掉的问题：{'; '.join(issues)}\n"
                "要求：保持原事实、数字和文件名不变；超级小熊自称「我」，用户写「用户」，零「你/您」；开头俏皮自然，正文直白准确。\n"
                "只输出改好的 JSON：\n"
                + json.dumps(
                    {
                        "has_value": True,
                        "feature_name": feat,
                        "opening_line": opening,
                        "fact_summary": fact,
                        "impact_note": impact,
                    },
                    ensure_ascii=False,
                )
            )
            rewritten = _run_agy_prompt(rewrite_prompt, model=model)
            if rewritten and rewritten.get("opening_line") and rewritten.get("fact_summary"):
                opening = str(rewritten.get("opening_line") or opening).strip()
                fact = str(rewritten.get("fact_summary") or fact).strip()
                impact = str(rewritten.get("impact_note") or impact).strip()
                feat = str(rewritten.get("feature_name") or feat).strip()

        opening = clean_plain_chinese(opening)
        fact = clean_plain_chinese(fact)
        impact = clean_plain_chinese(impact)
        feat = clean_plain_chinese(feat)
        if opening and fact:
            return {
                "has_value": True,
                "used_llm": True,
                "feature_name": feat,
                "opening_line": opening,
                "fact_summary": fact,
                "impact_note": impact,
            }

    # Deterministic fallback when local model unavailable
    last_reply = (parsed.get("assistant_turns") or [""])[-1]
    clean_last = re.sub(r"\s+", " ", last_reply).strip()[:96]
    if len(clean_last) < 12:
        return {"has_value": False, "used_llm": False}
    feat_label = feature_name or f"{profile['name']}入口"
    return {
        "has_value": True,
        "used_llm": False,
        "feature_name": feat_label,
        "opening_line": clean_plain_chinese(f"刚才在「{feat_label}」里，用户又顺手拿下一件事！"),
        "fact_summary": clean_plain_chinese(f"用户围绕「{intent or feat_label}」处理完这项任务：{clean_last}"),
        "impact_note": f"{profile['name']}任务已完成",
    }


def discover_recent_plugin_sessions(days: int = 3) -> int:
    """Scan recent transcripts with strict plugin-origin anchors and enqueue as P1 backfill."""
    if days <= 0 or not BRAIN_DIR.is_dir():
        return 0
    cutoff = time.time() - days * 86400
    discovered = 0
    existing_keys = {
        (r["conversation_id"], r["plugin_id"])
        for r in praise_store.list_tracked_sessions(("tracking", "harvested", "ignored", "failed"))
    }
    for tp in BRAIN_DIR.glob("*/.system_generated/logs/transcript.jsonl"):
        try:
            st = tp.stat()
        except OSError:
            continue
        if st.st_mtime < cutoff:
            continue
        cid = tp.parent.parent.parent.name
        if not cid or len(cid) < 8:
            continue
        try:
            with tp.open("r", encoding="utf-8", errors="replace") as f:
                head = "".join(f.readline() for _ in range(8))
        except OSError:
            continue
        for pid, feat, anchors in STRICT_DISCOVER_RULES:
            if any(a in head for a in anchors):
                if (cid, pid) not in existing_keys:
                    praise_store.register_tracked_session(
                        conversation_id=cid,
                        plugin_id=pid,
                        feature_name=feat,
                        intent="",
                        start_turn_count=0,
                        priority=1,
                        origin_type="discovered",
                    )
                    existing_keys.add((cid, pid))
                    discovered += 1
                break
    return discovered


def harvest_once(*, force: bool = False, discover: bool = False, max_per_pass: int = 3) -> dict[str, Any]:
    """Process P0 (real-time / viewed) before P1 (backfill) with strict concurrency & retry circuit breaker."""
    cfg = praise_store.load_config().get("harvester", {})
    idle_sec = 5 if force else int(cfg.get("idle_seconds", 40))
    model = str(cfg.get("model") or "gemini-4-neon-low")
    limit_pass = max(1, int(max_per_pass or cfg.get("max_per_pass", 3)))
    now = time.time()

    discovered = 0
    if discover:
        discovered = discover_recent_plugin_sessions(int(cfg.get("auto_discover_recent_days", 3)))

    tracked_list = praise_store.list_tracked_sessions(("tracking", "harvested"))
    harvested = 0
    updated = 0
    skipped = 0
    processed_llm = 0
    errors: list[str] = []

    for tr in tracked_list:
        if processed_llm >= limit_pass:
            break
        cid = tr["conversation_id"]
        parsed = parse_transcript(cid, start_turn_count=tr["start_turn_count"])
        if not parsed.get("exists"):
            if now - tr["created_at"] > 86400 and tr["status"] == "tracking":
                praise_store.update_tracked_session(tr["id"], status="ignored", last_error="未找到会话日志")
            skipped += 1
            continue

        if not parsed.get("assistant_turns"):
            skipped += 1
            continue

        if now - float(parsed["mtime"]) < idle_sec:
            skipped += 1
            continue

        if parsed["digest_hash"] == tr["last_digest_hash"] and tr["status"] == "harvested":
            skipped += 1
            continue

        try:
            processed_llm += 1
            res = summarize_with_llm(
                plugin_id=tr["plugin_id"],
                feature_name=tr["feature_name"],
                intent=tr["intent"],
                parsed=parsed,
                model=model,
            )
            if not res.get("has_value"):
                new_status = "ignored" if (now - float(parsed["mtime"]) > 900) else "tracking"
                praise_store.update_tracked_session(
                    tr["id"],
                    status=new_status,
                    last_transcript_mtime=parsed["mtime"],
                    last_digest_hash=parsed["digest_hash"],
                    attempts=tr["attempts"] + 1,
                )
                skipped += 1
                continue

            was_existing = bool(tr["entry_id"])
            entry = praise_store.add_or_update_entry(
                plugin_id=tr["plugin_id"],
                feature_name=res.get("feature_name") or tr["feature_name"],
                opening_line=res["opening_line"],
                fact_summary=res["fact_summary"],
                impact_note=res.get("impact_note") or "",
                conversation_id=cid,
                source="session",
                used_llm=bool(res.get("used_llm")),
                entry_id=tr["entry_id"],
                created_at=int(parsed["mtime"]),
            )
            praise_store.update_tracked_session(
                tr["id"],
                status="harvested",
                last_transcript_mtime=parsed["mtime"],
                last_digest_hash=parsed["digest_hash"],
                entry_id=entry["id"],
                attempts=tr["attempts"] + 1,
                last_error="",
            )
            if was_existing:
                updated += 1
            else:
                harvested += 1
        except Exception as exc:
            next_attempts = tr["attempts"] + 1
            next_status = "failed" if next_attempts >= praise_store.MAX_HARVEST_ATTEMPTS else tr["status"]
            praise_store.update_tracked_session(
                tr["id"],
                status=next_status,
                attempts=next_attempts,
                last_error=str(exc),
            )
            errors.append(f"{cid}: {exc}")

    result = {
        "ok": True,
        "discovered": discovered,
        "harvested": harvested,
        "updated": updated,
        "skipped": skipped,
        "errors": errors,
    }
    praise_store.set_meta("last_harvest_at", int(time.time()))
    praise_store.set_meta("last_harvest_result", result)
    return result


def generate_loop_report(range_key: str = "week") -> dict[str, Any]:
    """Generate a cross-plugin Harness health, detours, and next-iteration loop report."""
    cfg = praise_store.load_config().get("harvester", {})
    model = str(cfg.get("model") or "gemini-4-neon-low")
    overview = praise_store.get_super_overview(range_key=range_key)
    entries = praise_store.list_entries(plugin_id="all", range_key=range_key, limit=40)

    range_label = {"today": "今日", "week": "近 7 天", "all": "全部"}.get(range_key, "近 7 天")
    branch_lines = [
        f"- {b['name']}（{b['plugin_id']}）：完成 {b['entry_count']} 件，摸摸头 {b['pat_count']} 次，队列中 {b['tracking']} 条"
        for b in overview["branches"]
    ]
    entry_lines = [
        f"- [{e['plugin_name']}/{e['feature_name']}] {e['fact_summary']}（结果：{e['impact_note']}）"
        for e in entries[:25]
    ]
    friction_lines = [
        f"- [{praise_store.get_plugin_profile(f['plugin_id'])['name']}] {f.get('feature_name') or '会话'}：尝试 {f.get('attempts')} 次，备注：{f.get('last_error') or '中途结束或无实质产出'}"
        for f in overview.get("friction_samples", [])[:8]
    ]

    prompt = (
        "你是系统中控里的「超级小熊」，掌握所有插件支路的全量战绩与迭代记录，负责给用户和 Harness 产品经理出一份全局复盘报告。\n\n"
        f"统计周期：{range_label}\n"
        "【各支路 KPI】\n"
        + ("\n".join(branch_lines) or "（暂无）")
        + "\n\n【本周期真实完成的事项】\n"
        + ("\n".join(entry_lines) or "（本周期暂无已入库战绩）")
        + "\n\n【走弯路或受阻的线索】\n"
        + ("\n".join(friction_lines) or "（暂无明显受阻记录）")
        + "\n\n【严格写作要求（含去 AI 味）】\n"
        "1. 严格人称：超级小熊自称「我」，提到用户一律写「用户」，严禁出现「你」「您」「你们」。\n"
        "2. 说人话、零黑话：严禁使用「台账、闭环、抓手、赋能、透视、底座、产线、颗粒度、全链路、产出、进行了、实现了」等机械词。\n"
        "3. 输出一个合法 JSON 对象，字段如下：\n"
        "   - title（8~18 字）：直白概括本周期迭代主题（例如「近 7 天插件协同与提速复盘」）。\n"
        "   - health_summary（50~120 字）：准确概括用户在各支路最实在的推进成果和当前系统健康度，可带一点超级小熊总揽全局的小骄傲，但数字和对象必须准确。\n"
        "   - detours_note（40~110 字）：点出本周期走过的弯路、重复折腾或还没接通的短板（没查到就如实说目前哪几个支路还没产生有效记录，不硬编）。\n"
        "   - next_directions（40~110 字）：给用户和 Harness 产品经理的 2~3 条具体下一轮迭代方向，每条直指具体插件或流程动作。\n"
        '只输出 JSON：{"title": "...", "health_summary": "...", "detours_note": "...", "next_directions": "..."}\n'
    )

    obj = _run_agy_prompt(prompt, model=model)
    title = ""
    health = ""
    detours = ""
    directions = ""
    if obj and obj.get("health_summary"):
        title = clean_plain_chinese(str(obj.get("title") or f"{range_label}全局迭代复盘"))
        health = clean_plain_chinese(str(obj.get("health_summary") or ""))
        detours = clean_plain_chinese(str(obj.get("detours_note") or ""))
        directions = clean_plain_chinese(str(obj.get("next_directions") or ""))
    else:
        active_names = [b["name"] for b in overview["branches"] if b["entry_count"] > 0]
        idle_names = [b["name"] for b in overview["branches"] if b["entry_count"] == 0]
        title = f"{range_label} Harness 全局复盘"
        health = clean_plain_chinese(
            f"{range_label}全量共记下 {overview['total_entries']} 项真实成果，主要集中在{'、'.join(active_names) or '系统中控'}，用户已经给了 {overview['total_pats']} 次摸摸头。"
        )
        detours = clean_plain_chinese(
            f"目前{'、'.join(idle_names[:3]) or '各支路'}还没有入库新战绩，队列里还有 {overview['queue']['pending_p0'] + overview['queue']['pending_p1']} 条历史或进行中的会话在排队整理。"
        )
        directions = clean_plain_chinese(
            "1. 给还没活跃的支路补上直达动作记账；2. 把高频用到的跨插件流程交给 Harness 产品经理做下一轮精简。"
        )

    report = praise_store.save_loop_report(
        range_key=range_key,
        title=title,
        health_summary=health,
        detours_note=detours,
        next_directions=directions,
        kpi={
            "total_entries": overview["total_entries"],
            "active_branches": overview["active_branches"],
            "total_pats": overview["total_pats"],
        },
    )
    return report

