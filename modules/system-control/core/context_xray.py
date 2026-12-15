"""上下文透视解析引擎（Antigravity 基座）：上下文注入拆解、语义降噪、注意力拉扯诊断与路径 A 流式代码块渲染。"""
from __future__ import annotations

import argparse
import datetime
import json
import os
import re
import sys
from pathlib import Path
from typing import Any

import paths
from paths import HOME, DATA_DIR

BRAIN_DIR = HOME / ".gemini" / "antigravity" / "brain"
XRAY_REVIEWS_PATH = DATA_DIR / "xray_reviews.jsonl"


def editable_rule_files() -> set[Path]:
    return {
        (HOME / ".gemini" / "config" / "GEMINI.md").resolve(),
        (paths.workspace() / "AGENTS.md").resolve(),
    }

# 可选用户自定义典型样板文件（~/.system-control/pinned_sessions.json），公开仓不硬编码作者私有会话
PINNED_SAMPLES_PATH = DATA_DIR / "pinned_sessions.json"
PINNED_SAMPLES: list[dict[str, str]] = []
PINNED_BY_ID: dict[str, dict[str, str]] = {}
PINNED_BY_CODE: dict[str, dict[str, str]] = {}


def _load_pinned_samples() -> list[dict[str, str]]:
    if not PINNED_SAMPLES_PATH.exists():
        return []
    try:
        raw = json.loads(PINNED_SAMPLES_PATH.read_text(encoding="utf-8"))
        if isinstance(raw, list):
            return [x for x in raw if isinstance(x, dict) and x.get("session_id")]
    except Exception:
        pass
    return []

# 纯工程工具判定（用于一键屏蔽，只保留语义层面的上下文与偏向）
ENGINEERING_TOOLS = {
    "run_command",
    "update_focus",
    "update_steps",
    "manage_task",
    "manage_subagents",
    "edit_file",
    "write_file",
    "list_plugin_accounts",
    "schedule",
}

# 纠偏/语义冲突信号词
FRICTION_PATTERNS: list[tuple[str, str]] = [
    ("黑话", "表达出现工程或内部黑话，违背全局直白表达规则"),
    ("人话", "输出偏书面或术语堆砌，未贴合日常说话方式"),
    ("没人味", "事务处理模板压过了人格主体性，语气偏机械"),
    ("人味", "事务处理模板压过了人格主体性，语气偏机械"),
    ("不太真诚", "套话或模板味过重，缺少真实共鸣"),
    ("不真诚", "套话或模板味过重，缺少真实共鸣"),
    ("用力过猛", "程度副词过多，为了显得热情而失真"),
    ("不是这个意思", "模型对用户真实语境与意图理解发生偏差"),
    ("不是要", "执行方向与用户核心目标错位"),
    ("没懂", "结构或结论交代不清，用户需要二次确认"),
    ("太长", "篇幅失控，受长模板或历史散文风格惯性牵引"),
    ("阅读障碍", "信息密度与排版结构过重，增加了理解负担"),
    ("刻板", "受既有模板或规则条文束缚，缺少灵活适配"),
    ("看不懂", "表达抽象度或术语密度超出当下沟通需要"),
    ("不够", "产出精度或智能化程度未达到预期标准"),
    ("跑偏", "话题或目标被中段无关上下文带偏"),
]

# 正向方向锚定词（区分否定旧方向与主动锚定新方向，响应 OPT-012）
ANCHOR_PATTERNS: list[tuple[str, str]] = [
    ("主体性", "要求从角色自身视角出发思考与表达"),
    ("好好想一下", "要求放慢直觉惯性，重新推演判断"),
    ("第一性", "要求回到问题本质，抛开表面模板"),
    ("说人话", "要求使用口语直白表达，去掉书面套话"),
    ("按事实", "要求基于真实证据输出，不做空泛发挥"),
    ("自然一点", "要求收起用力过猛的语气，回归同事聊天分寸"),
    ("简洁", "要求压缩篇幅，只保留高密度有效信息"),
]


def _clean_arg_str(val: Any) -> str:
    s = str(val or "").strip()
    if len(s) >= 2 and s[0] == '"' and s[-1] == '"':
        try:
            return str(json.loads(s))
        except Exception:
            return s.strip('"')
    return s


def _estimate_tokens_from_bytes(num_bytes: int) -> int:
    # 中文与英文混合场景下，约 2.6 字节 ≈ 1 token
    return max(0, int(round(num_bytes / 2.6)))


def _estimate_tokens_from_text(text: str) -> int:
    if not text:
        return 0
    return _estimate_tokens_from_bytes(len(text.encode("utf-8", errors="ignore")))


def _extract_attachments(obj: dict[str, Any]) -> list[dict[str, Any]]:
    """提取 USER_INPUT 中用户上传的 PDF、图片等媒体附件信息。"""
    out: list[dict[str, Any]] = []
    media = obj.get("media") or []
    for m in media:
        if not isinstance(m, dict):
            continue
        uri = str(m.get("uri") or "").strip()
        mime = str(m.get("mime_type") or "").strip()
        p = Path(uri) if uri else None
        name = p.name if p else "未命名附件"
        size_kb = round(p.stat().st_size / 1024, 1) if (p and p.exists() and p.is_file()) else 0.0
        kind = "PDF 文档" if "pdf" in mime.lower() or name.lower().endswith(".pdf") else (
            "图片" if "image" in mime.lower() else "附件"
        )
        out.append({
            "name": name,
            "kind": kind,
            "mime_type": mime,
            "uri": uri,
            "size_kb": size_kb,
            "est_tokens": max(600, int(size_kb * 45)) if kind == "PDF 文档" else 800,
        })
    return out


def _extract_user_request(raw: str) -> str:
    if "<USER_REQUEST>" in raw and "</USER_REQUEST>" in raw:
        return raw.split("<USER_REQUEST>", 1)[1].split("</USER_REQUEST>", 1)[0].strip()
    return raw.strip()


def _shorten_path(path_str: str) -> str:
    """把冗长的本地绝对路径压缩成一眼能看懂的归属路径。"""
    if not path_str:
        return ""
    p = path_str.strip()
    icloud_ws = str(paths.workspace())
    if p.startswith(icloud_ws):
        return "当前工作区" + p[len(icloud_ws):]
    alt_ws = str(HOME / "当前工作区")
    if p.startswith(alt_ws):
        return "当前工作区" + p[len(alt_ws):]
    home_str = str(HOME)
    if p.startswith(home_str):
        return "~" + p[len(home_str):]
    return p


GENERIC_FILENAMES = {
    "README.md", "HANDOFF.md", "ARCHITECTURE.md", "CHANGELOG.md",
    "_总览.md", "_索引.md", "SOUL.md", "MEMORY.md", "RELATIONS.md",
    "identity.md", "user-profile.md", "harness-coupling.md",
}


def _display_name_with_context(path_str: str, base: str) -> str:
    """对 README.md / HANDOFF.md / _总览.md 等重名文件自动加上所属项目前缀。"""
    if base not in GENERIC_FILENAMES or not path_str:
        return base
    p = Path(path_str)
    parts = p.parts
    # 优先识别 ~/projects/<project>/...
    if "projects" in parts:
        idx = parts.index("projects")
        if idx + 1 < len(parts):
            proj = parts[idx + 1]
            rel = "/".join(parts[idx + 2:]) if idx + 2 < len(parts) else base
            return f"{proj} / {rel}"
    # 其他目录：跳过 docs / 03_过程 等通用子目录，取最近的有意义父目录
    skip = {"docs", "doc", "03_过程", "01_访谈", "runtime", "src", "core", "plugin"}
    parent_name = ""
    for parent in list(p.parents)[:4]:
        if parent.name and parent.name not in skip and not parent.name.startswith("."):
            parent_name = parent.name
            break
    if parent_name and parent_name != base:
        return f"{parent_name} / {base}"
    return base


# 统一维护的上下文注入来源 Tag 规范（前端多选筛选器与卡片标签共用）
INJECTION_TAG_DEFS: list[dict[str, Any]] = [
    {"key": "user_input", "label": "本轮输入", "desc": "你这一轮发的原话或上传的附件", "default_on": True},
    {"key": "sys_base", "label": "系统自动常驻", "desc": "每轮默认放最前段的全局规则、工作间入口与技能索引", "default_on": True},
    {"key": "workspace_skill", "label": "自装技能", "desc": "命中后加载的工作间技能或全局自装技能", "default_on": True},
    {"key": "role_memory", "label": "角色与记忆", "desc": "角色设定、人格（SOUL）、长期记忆与关系档案", "default_on": True},
    {"key": "model_doc", "label": "模型读取资料", "desc": "模型为回答本轮问题，从项目目录主动读入的文档与底稿", "default_on": True},
    {"key": "temp_dump", "label": "临时文件回读", "desc": "模型自行生成到 /tmp 等临时目录后再读回上下文的文件", "default_on": True},
    {"key": "history_roll", "label": "历史对话滚入", "desc": "前几轮问答与已读资料自动累积下来的上下文", "default_on": True},
    {"key": "platform_builtin", "label": "平台内置", "desc": "Antigravity 官方自带的内置技能与平台协议", "default_on": True},
    {"key": "engineering", "label": "纯工程调用", "desc": "终端命令、源码读写与状态工具（默认隐藏，即「只看语义」）", "default_on": False},
]


def _explain_injection(path_str: str, category: str) -> tuple[str, str, str]:
    """返回 (tag_key, 标准来源标签, 为什么会注入的一句大白话)。"""
    p = path_str.strip()
    low = p.lower()
    if p.startswith("/tmp/") or p.startswith("/private/tmp/") or "/var/folders/" in p or "/scratch/" in p:
        return (
            "temp_dump",
            "临时文件回读",
            "非系统自动注入：模型为完成本轮任务，先自己生成到临时目录，再主动读回上下文。",
        )
    if category == "技能说明":
        if "/antigravity/builtin/skills/" in low:
            return ("platform_builtin", "平台内置", "Antigravity 平台官方自带的内置技能（非你手动安装），本轮命中后由模型主动读取。")
        if "当前工作区" in p:
            return ("workspace_skill", "自装技能", "你放在 当前工作区里的专属技能，本轮命中后由模型主动加载。")
        return ("workspace_skill", "自装技能", "你安装在全局技能目录里的技能，本轮命中后由模型主动加载。")
    if category == "规则与入口":
        return ("sys_base", "系统自动常驻", "模型在本轮主动查阅了工作间或全局规则文档。")
    if category in ("人格与记忆", "角色设定"):
        return ("role_memory", "角色与记忆", "模型按需读取的角色设定、人格、长期记忆或关系档案。")
    if category == "任务底稿与文档":
        return ("model_doc", "模型读取资料", "模型在执行本轮指令时，从对应项目目录主动读入的参考资料或底稿。")
    return ("model_doc", "模型读取资料", "模型在执行本轮任务时主动拉入的外部参考文件。")


def _classify_path(path_str: str) -> tuple[str, str, bool]:
    """返回 (类别, 展示名, 是否纯工程噪音)。"""
    p = path_str.strip()
    base = Path(p).name if p else "未知文件"
    low = p.lower()

    if ".system_generated/steps/" in p or "/.system_generated/" in p:
        return ("工程输出回读", base, True)
    if any(low.endswith(ext) for ext in [".py", ".js", ".mjs", ".cjs", ".ts", ".css", ".json", ".sh", ".plist"]):
        return ("工程源码与配置", base, True)
    if any(k in p for k in ["GEMINI.md", "AGENTS.md", "CLAUDE.md", "工作间运行细则"]):
        return ("规则与入口", base, False)
    if any(k in p for k in ["SOUL.md", "MEMORY.md", "RELATIONS.md", "USER.md", "_本周.md", "09_主助手"]):
        return ("人格与记忆", base, False)
    if "SKILL.md" in p or "/skills/" in low:
        skill_name = Path(p).parent.name if base == "SKILL.md" else base
        return ("技能说明", f"Skill:{skill_name}", False)
    if "identity.md" in low or "/06_Agents/" in p or "harness-coupling" in low or "user-profile" in low:
        role_name = Path(p).parent.name if base in ("identity.md", "user-profile.md", "harness-coupling.md") else base
        return ("角色设定", f"角色:{role_name}/{base}", False)
    if any(low.endswith(ext) for ext in [".html", ".md", ".txt", ".csv", ".docx", ".pdf"]):
        return ("任务底稿与文档", _display_name_with_context(p, base), False)
    return ("外部参考", base, True)


def _extract_rule_sections_map(path: Path, max_items: int = 10) -> dict[str, str]:
    """提取规则文档里每个二级标题章节的原文内容，用于前端点击气泡预览与原地编辑。"""
    if not path.exists() or not path.is_file():
        return {}
    lines = path.read_text(encoding="utf-8", errors="ignore").splitlines()
    sections: dict[str, str] = {}
    cur_title = ""
    buf: list[str] = []
    for line in lines:
        s = line.strip()
        if s.startswith("## "):
            if cur_title:
                sections[cur_title] = "\n".join(buf).strip()
            cur_title = s[3:].strip()
            buf = [line]
        elif cur_title:
            buf.append(line)
    if cur_title:
        sections[cur_title] = "\n".join(buf).strip()
    if len(sections) > max_items:
        keys = list(sections.keys())[:max_items]
        sections = {k: sections[k] for k in keys}
    return sections


def _extract_rule_sections(path: Path, max_items: int = 8) -> list[str]:
    return list(_extract_rule_sections_map(path, max_items=max_items).keys())


def read_rule_section(path_str: str, section_title: str) -> dict[str, Any]:
    """读取指定规则文件中的某个二级标题章节原文（仅限白名单规则文件）。"""
    try:
        p = Path(path_str).expanduser().resolve()
    except Exception:
        return {"ok": False, "error": "文件路径无效"}
    if p not in editable_rule_files() or not p.exists():
        return {"ok": False, "error": "仅支持在线编辑 GEMINI.md 与 AGENTS.md"}
    sec_map = _extract_rule_sections_map(p, max_items=50)
    if section_title not in sec_map:
        return {"ok": False, "error": f"未找到章节：{section_title}"}
    content = sec_map[section_title]
    return {
        "ok": True,
        "path": str(p),
        "file_name": p.name,
        "section": section_title,
        "content": content,
        "size_kb": round(p.stat().st_size / 1024, 1),
        "est_tokens": _estimate_tokens_from_text(content),
    }


def save_rule_section(path_str: str, section_title: str, new_content: str) -> dict[str, Any]:
    """修改前自动备份原文件，再精准写回指定二级标题章节。"""
    try:
        p = Path(path_str).expanduser().resolve()
    except Exception:
        return {"ok": False, "error": "文件路径无效"}
    if p not in editable_rule_files() or not p.exists():
        return {"ok": False, "error": "仅支持在线编辑 GEMINI.md 与 AGENTS.md"}

    raw_text = p.read_text(encoding="utf-8", errors="ignore")
    lines = raw_text.splitlines()
    start_idx = -1
    end_idx = len(lines)
    for idx, line in enumerate(lines):
        s = line.strip()
        if s.startswith("## "):
            title = s[3:].strip()
            if start_idx == -1 and title == section_title:
                start_idx = idx
            elif start_idx != -1:
                end_idx = idx
                break
    if start_idx == -1:
        return {"ok": False, "error": f"未找到章节：{section_title}"}

    # 自动备份原文件
    today = datetime.datetime.now().strftime("%Y-%m-%d")
    stamp = datetime.datetime.now().strftime("%H%M%S")
    bdir = paths.backup_dir() / today
    bdir.mkdir(parents=True, exist_ok=True)
    backup_path = bdir / f"{p.stem}.{stamp}{p.suffix}"
    backup_path.write_text(raw_text, encoding="utf-8")

    cleaned = new_content.rstrip()
    if not cleaned.startswith("## "):
        cleaned = f"## {section_title}\n\n{cleaned}"
    replacement_lines = cleaned.splitlines() + [""]
    updated_lines = lines[:start_idx] + replacement_lines + lines[end_idx:]
    updated_text = "\n".join(updated_lines).rstrip() + "\n"
    p.write_text(updated_text, encoding="utf-8")

    return {
        "ok": True,
        "path": str(p),
        "file_name": p.name,
        "section": section_title,
        "backup_path": str(backup_path),
        "size_kb": round(p.stat().st_size / 1024, 1),
        "static_base": scan_static_base(),
    }


def scan_static_base() -> dict[str, Any]:
    """扫描 Antigravity 当前本机常驻的静态上下文底座。"""
    items: list[dict[str, Any]] = []

    def add_file(label: str, path: Path, category: str, note: str, timing: str) -> None:
        if path.exists() and path.is_file():
            sz = path.stat().st_size
            sec_map = _extract_rule_sections_map(path)
            items.append({
                "name": label,
                "category": category,
                "path": str(path),
                "size_kb": round(sz / 1024, 1),
                "est_tokens": _estimate_tokens_from_bytes(sz),
                "note": note,
                "timing": timing,
                "editable": path.resolve() in editable_rule_files(),
                "sections": list(sec_map.keys()),
                "section_contents": sec_map,
                "engineering": False,
            })

    add_file(
        "GEMINI.md（全局表达与协作规则）",
        HOME / ".gemini" / "config" / "GEMINI.md",
        "规则与入口",
        "所有会话默认常驻在系统提示词最前段，约束说话方式、命名、归档与预览规则",
        "每轮常驻（首段注入）",
    )
    add_file(
        "AGENTS.md（当前工作区主入口）",
        paths.workspace() / "AGENTS.md",
        "规则与入口",
        "打开 当前工作区时自动挂载，定义角色分工、文件命名、主助手启动序列与早晚盘机制",
        "命中工作区时常驻（首段注入）",
    )

    # 统计技能索引条目数量
    skill_roots = [
        HOME / ".agents" / "skills",
        HOME / ".gemini" / "config" / "skills",
    ]
    skill_count = 0
    for root in skill_roots:
        if root.exists():
            for d in root.iterdir():
                if d.is_dir() and not d.name.startswith(".") and (d / "SKILL.md").exists():
                    skill_count += 1
    items.append({
        "name": f"技能目录索引（{skill_count} 个可见技能）",
        "category": "技能说明",
        "path": str(HOME / ".agents" / "skills"),
        "size_kb": round(skill_count * 0.22, 1),
        "est_tokens": min(11500, skill_count * 85),
        "note": "首轮系统提示词自带的技能名称与触发说明，用于决定该调用哪套流程",
        "timing": "首轮常驻（路由索引，命中后再按需读 SKILL.md 全文）",
        "sections": ["按用户输入关键词匹配触发", "未命中时不读全文，但索引本身常驻占篇幅"],
        "engineering": False,
    })
    items.append({
        "name": "Antigravity 系统协议与工具声明",
        "category": "底座协议",
        "path": "",
        "size_kb": 28.0,
        "est_tokens": 11000,
        "note": "内置工具 Schema、行为准则与子代理路由说明",
        "timing": "每轮常驻（底层工程协议）",
        "sections": ["文件读写与终端工具定义", "子代理与权限边界"],
        "engineering": True,
    })

    total_est = sum(i["est_tokens"] for i in items)
    semantic_est = sum(i["est_tokens"] for i in items if not i["engineering"])
    return {
        "items": items,
        "total_est_tokens": total_est,
        "semantic_est_tokens": semantic_est,
        "skill_count": skill_count,
    }


def list_sessions(limit: int = 24) -> dict[str, Any]:
    """列出 6 个典型测试样板 + 最近 Antigravity 多轮会话。"""
    pinned_out: list[dict[str, Any]] = []
    recent_out: list[dict[str, Any]] = []

    def inspect_brief(sid: str) -> dict[str, Any] | None:
        t = BRAIN_DIR / sid / ".system_generated" / "logs" / "transcript.jsonl"
        if not t.exists():
            return None
        turns = 0
        max_tok = 0
        first_user = ""
        friction_count = 0
        try:
            with t.open("r", encoding="utf-8", errors="ignore") as f:
                for line in f:
                    try:
                        obj = json.loads(line)
                    except Exception:
                        continue
                    tp = obj.get("type")
                    if tp == "USER_INPUT":
                        turns += 1
                        txt = _extract_user_request(str(obj.get("content") or ""))
                        if not first_user and txt:
                            first_user = txt.replace("\n", " ")[:90]
                        if turns >= 2 and any(k in txt for k, _ in FRICTION_PATTERNS):
                            friction_count += 1
                    elif tp == "PLANNER_RESPONSE":
                        tok = int(obj.get("input_tokens") or 0) + int(obj.get("cache_read_tokens") or 0)
                        if tok > max_tok:
                            max_tok = tok
        except Exception:
            return None
        mtime = t.stat().st_mtime
        return {
            "session_id": sid,
            "turns": turns,
            "max_tokens": max_tok,
            "friction_turns": friction_count,
            "first_user": first_user,
            "updated_at": datetime.datetime.fromtimestamp(mtime).strftime("%m-%d %H:%M"),
            "mtime": mtime,
        }

    custom_pinned = _load_pinned_samples()
    for meta in custom_pinned:
        brief = inspect_brief(meta["session_id"])
        if brief:
            pinned_out.append({**meta, **brief, "recommended": True})

    if BRAIN_DIR.exists():
        dirs = sorted(
            [d for d in BRAIN_DIR.iterdir() if d.is_dir() and d.name != "tempmediaStorage"],
            key=lambda p: p.stat().st_mtime,
            reverse=True,
        )
        for d in dirs:
            if len(recent_out) >= limit:
                break
            brief = inspect_brief(d.name)
            if brief and brief["turns"] >= 1:
                recent_out.append({
                    "code": "",
                    "title": brief["first_user"][:26] or d.name[:8],
                    "group": "drift" if brief["friction_turns"] >= 2 else "normal",
                    "group_label": "含纠偏" if brief["friction_turns"] >= 2 else "常规会话",
                    "owner": "recent",
                    "owner_label": "近期会话",
                    "focus": "",
                    "recommended": False,
                    **brief,
                })

    # 系统自动推荐：优先挑出有纠偏、轮次较多或上下文体积较大的高价值会话（最多 4 个）
    recommended_out: list[dict[str, Any]] = list(pinned_out)
    seen_rec = {x["session_id"] for x in recommended_out}
    scored = sorted(
        recent_out,
        key=lambda x: (
            1 if x["friction_turns"] >= 1 else 0,
            x["friction_turns"],
            1 if x["turns"] >= 3 else 0,
            x["turns"],
            x["max_tokens"],
            x["mtime"],
        ),
        reverse=True,
    )
    for item in scored:
        if len(recommended_out) >= 4:
            break
        if item["session_id"] in seen_rec:
            continue
        if item["friction_turns"] >= 1:
            reason = f"含 {item['friction_turns']} 轮纠偏，适合排查规则跑偏"
        elif item["turns"] >= 3:
            reason = f"{item['turns']} 轮深度对话，适合观察上下文变化"
        else:
            reason = "近期活跃会话，适合快速透视"
        item["recommended"] = True
        item["recommend_reason"] = reason
        item["group_label"] = "系统推荐"
        item["focus"] = reason
        recommended_out.append({**item})
        seen_rec.add(item["session_id"])

    return {
        "ok": True,
        "pinned": recommended_out,
        "recommended": recommended_out,
        "recent": recent_out,
        "static_base": scan_static_base(),
    }


def _detect_prompt_intent_tags(user_text: str) -> list[str]:
    tags: list[str] = []
    if any(k in user_text for k in ["@@", "角色", "项目经理", "产品经理", "专家"]):
        tags.append("角色召唤")
    if any(k in user_text for k in ["飞书", "群", "回复", "发消息", "收件箱", "讨论组"]):
        tags.append("沟通表达")
    if any(k in user_text for k in ["课件", "HTML", "页面", "看板", "风格", "1205", "UI", "视觉"]):
        tags.append("视觉与排版")
    if any(k in user_text for k in ["黑话", "人话", "人味", "真诚", "太长", "语气", "风格"]):
        tags.append("表达调优")
    if any(k in user_text for k in ["插件", "代码", "脚本", "报错", "修复", "重构"]):
        tags.append("产品与构建")
    if not tags:
        tags.append("自由交流")
    return tags


def analyze_session(session_id: str, hide_engineering: bool = True) -> dict[str, Any]:
    """解析指定 Antigravity 会话，按 user input 逐轮还原「上下文注入」与「注意力拉扯」。"""
    if session_id in PINNED_BY_CODE:
        session_id = PINNED_BY_CODE[session_id]["session_id"]

    t_path = BRAIN_DIR / session_id / ".system_generated" / "logs" / "transcript.jsonl"
    if not t_path.exists():
        return {"ok": False, "error": f"找不到会话日志：{session_id}"}

    static_base = scan_static_base()
    pinned_meta = PINNED_BY_ID.get(session_id, {})

    raw_turns: list[dict[str, Any]] = []
    current: dict[str, Any] | None = None

    with t_path.open("r", encoding="utf-8", errors="ignore") as f:
        for line in f:
            try:
                obj = json.loads(line)
            except Exception:
                continue
            tp = obj.get("type")
            if tp == "USER_INPUT":
                if current is not None:
                    raw_turns.append(current)
                txt = _extract_user_request(str(obj.get("content") or ""))
                current = {
                    "turn": len(raw_turns) + 1,
                    "created_at": str(obj.get("created_at") or ""),
                    "user_text": txt,
                    "attachments": _extract_attachments(obj),
                    "steps": [],
                }
            elif current is not None:
                current["steps"].append(obj)

    if current is not None:
        raw_turns.append(current)

    turns_out: list[dict[str, Any]] = []
    cumulative_semantic_files: dict[str, dict[str, Any]] = {}
    prev_window_tokens = static_base["total_est_tokens"]
    session_suggestions: list[str] = []

    for rt in raw_turns:
        user_text = rt["user_text"]
        user_tokens = _estimate_tokens_from_text(user_text)

        turn_in_tokens = 0
        turn_cache_tokens = 0
        turn_out_tokens = 0
        turn_peak_window = 0
        model_name = ""
        final_reply = ""
        thinkings: list[str] = []

        semantic_injections: list[dict[str, Any]] = []
        engineering_events: list[dict[str, Any]] = []

        # 记录本轮触发的所有工具与文件读取
        steps = rt["steps"]
        for idx, st in enumerate(steps):
            tp = st.get("type")
            if tp == "PLANNER_RESPONSE":
                if st.get("model"):
                    model_name = str(st.get("model"))
                it = int(st.get("input_tokens") or 0)
                cr = int(st.get("cache_read_tokens") or 0)
                ot = int(st.get("output_tokens") or 0)
                turn_in_tokens += it
                turn_cache_tokens = max(turn_cache_tokens, cr)
                turn_out_tokens += ot
                if it + cr > turn_peak_window:
                    turn_peak_window = it + cr
                if st.get("thinking"):
                    thinkings.append(str(st.get("thinking")).strip())
                resp = st.get("response") or st.get("content") or ""
                if isinstance(resp, str) and resp.strip():
                    final_reply = resp.strip()

                step_thinking = str(st.get("thinking") or "").strip().replace("\n", " ")
                tcs = st.get("tool_calls") or []
                for tc in tcs:
                    if not isinstance(tc, dict):
                        continue
                    tname = str(tc.get("name") or "")
                    args = tc.get("args") or {}
                    if tname == "read_file":
                        fpath = _clean_arg_str(args.get("Path"))
                        cat, label, is_eng = _classify_path(fpath)
                        tag_key, trigger_type, why_text = _explain_injection(fpath, cat)
                        fsize_tok = 0
                        if fpath and Path(fpath).exists() and Path(fpath).is_file():
                            fsize_tok = _estimate_tokens_from_bytes(Path(fpath).stat().st_size)
                        ev = {
                            "source": label,
                            "category": cat,
                            "path": fpath,
                            "short_path": _shorten_path(fpath),
                            "tag_key": "engineering" if is_eng else tag_key,
                            "trigger_type": "纯工程调用" if is_eng else trigger_type,
                            "why": why_text,
                            "decision_reason": step_thinking[:180] if step_thinking else "",
                            "est_tokens": fsize_tok,
                            "engineering": is_eng,
                            "detail": f"本轮读取 {label}",
                        }
                        if is_eng:
                            engineering_events.append(ev)
                        else:
                            semantic_injections.append(ev)
                            cumulative_semantic_files[label] = ev
                    elif tname in ENGINEERING_TOOLS:
                        summary = _clean_arg_str(args.get("toolSummary") or args.get("CommandLine") or args.get("Path") or tname)
                        engineering_events.append({
                            "source": tname,
                            "category": "工程调用",
                            "path": "",
                            "est_tokens": 350,
                            "engineering": True,
                            "detail": summary[:80],
                        })
                    else:
                        # 其他工具（如 search_web、MCP、invoke_subagent）按语义参考记录
                        summary = _clean_arg_str(args.get("query") or args.get("Role") or args.get("ToolName") or args.get("Prompt") or "")
                        ev = {
                            "source": f"工具:{tname}",
                            "category": "任务底稿与文档",
                            "path": "",
                            "short_path": summary[:90] if summary else "",
                            "tag_key": "model_doc",
                            "trigger_type": "模型读取资料",
                            "why": "模型为回答本轮问题，调用联网搜索、子代理或外部工具获取语义参考。",
                            "decision_reason": step_thinking[:180] if step_thinking else "",
                            "est_tokens": 450,
                            "engineering": False,
                            "detail": summary[:80] or f"调用 {tname}",
                        }
                        semantic_injections.append(ev)

        # 计算各层上下文注入构成
        window_total = max(turn_peak_window, prev_window_tokens + user_tokens)
        base_rule_tok = static_base["semantic_est_tokens"]
        base_eng_tok = static_base["total_est_tokens"] - static_base["semantic_est_tokens"]
        new_sem_tok = sum(e["est_tokens"] for e in semantic_injections)
        eng_tok = sum(e["est_tokens"] for e in engineering_events)
        history_tok = max(0, window_total - base_rule_tok - base_eng_tok - new_sem_tok - user_tokens - eng_tok)

        # 构建本轮上下文注入清单
        attachments = rt.get("attachments") or []
        att_tokens = sum(a["est_tokens"] for a in attachments)
        att_desc = "、".join(f"{a['kind']}「{a['name']}」({a['size_kb']} KB)" for a in attachments)
        user_detail = user_text.replace("\n", " ")[:72] if user_text else (f"上传了 {att_desc}" if attachments else "（无文字输入）")

        injection_blocks: list[dict[str, Any]] = [
            {
                "name": "全局规则与技能索引",
                "category": "规则与入口",
                "zone": "放在最开头（系统常驻）",
                "tag_key": "sys_base",
                "trigger_type": "系统自动常驻",
                "short_path": "~/.gemini/config/GEMINI.md + 当前工作区/AGENTS.md + ~/.agents/skills",
                "why": "系统每轮自动放在最前段，无需你手动提及。",
                "tokens": base_rule_tok,
                "engineering": False,
                "detail": f"GEMINI.md + AGENTS.md + {static_base['skill_count']} 个技能目录摘要",
            },
            {
                "name": "本轮用户输入",
                "category": "用户意图",
                "zone": "紧挨着你的问题（影响最直接）",
                "tag_key": "user_input",
                "trigger_type": "本轮输入",
                "short_path": "",
                "why": "你这一轮直接发给模型的原话或指令。",
                "tokens": user_tokens + att_tokens,
                "engineering": False,
                "detail": user_detail,
            },
        ]
        if attachments:
            injection_blocks.append({
                "name": f"用户上传附件（{len(attachments)} 个）",
                "category": "任务底稿与文档",
                "zone": "紧挨着你的问题（影响最直接）",
                "tag_key": "user_input",
                "trigger_type": "本轮输入",
                "short_path": "、".join(a["name"] for a in attachments),
                "why": "你在这轮直接上传的文件，内容会随本轮输入一起交给模型。",
                "tokens": att_tokens,
                "engineering": False,
                "detail": att_desc,
            })
        if history_tok > 0:
            injection_blocks.append({
                "name": f"前 {rt['turn'] - 1} 轮历史对话与累积上下文" if rt["turn"] > 1 else "初始会话上下文",
                "category": "历史惯性",
                "zone": "夹在对话中间（易被淹没）",
                "tag_key": "history_roll",
                "trigger_type": "历史对话滚入",
                "short_path": "",
                "why": "前面几轮的问答、已读文件和中间回复会自动保留在上下文窗口里。",
                "tokens": history_tok,
                "engineering": False,
                "detail": "上一轮回复、已加载文档与前序语境滚雪球",
            })

        # 合并同类本轮新增语义文件（平台内置技能单独聚合成一条极简摘要，避免占满版面）
        seen_sem: dict[str, dict[str, Any]] = {}
        builtin_skills: list[dict[str, Any]] = []
        for ev in semantic_injections:
            if ev.get("tag_key") == "platform_builtin":
                if not any(b["source"] == ev["source"] for b in builtin_skills):
                    builtin_skills.append(ev)
                continue
            k = ev["source"]
            if k not in seen_sem:
                seen_sem[k] = {
                    "name": ev["source"],
                    "category": ev["category"],
                    "zone": "紧挨着你的问题（影响最直接）",
                    "tag_key": ev.get("tag_key", "model_doc"),
                    "trigger_type": ev.get("trigger_type", "模型读取资料"),
                    "short_path": ev.get("short_path", ""),
                    "why": ev.get("why", ""),
                    "decision_reason": ev.get("decision_reason", ""),
                    "tokens": ev["est_tokens"],
                    "engineering": False,
                    "path": ev.get("path", ""),
                    "detail": ev["detail"],
                }
        if builtin_skills:
            b_names = [b["source"].replace("Skill:", "") for b in builtin_skills]
            b_tokens = sum(b["est_tokens"] for b in builtin_skills)
            impact = (
                f"体积偏大（约 {round(b_tokens/1000, 1)}K），会挤占一部分当前轮上下文空间，但不改变你的个人表达规则。"
                if b_tokens >= 6000
                else "体量较小，仅补充平台操作规范，对语义风格基本无干扰。"
            )
            injection_blocks.append({
                "name": f"平台内置技能（{'、'.join(b_names)}）",
                "category": "技能说明",
                "zone": "紧挨着你的问题（影响最直接）",
                "tag_key": "platform_builtin",
                "trigger_type": "平台内置",
                "short_path": "",
                "why": impact,
                "decision_reason": "",
                "compact_builtin": True,
                "tokens": b_tokens,
                "engineering": False,
                "path": "",
                "detail": impact,
            })
        injection_blocks.extend(seen_sem.values())

        if not hide_engineering:
            injection_blocks.append({
                "name": "底座协议与内置工具声明",
                "category": "工程底座",
                "zone": "放在最开头（系统常驻）",
                "tag_key": "platform_builtin",
                "trigger_type": "平台内置",
                "short_path": "Antigravity 内置协议",
                "why": "平台默认附带的工具调用定义与安全规则。",
                "tokens": base_eng_tok,
                "engineering": True,
                "detail": "系统工具 Schema 与平台执行约定",
            })
            if engineering_events:
                injection_blocks.append({
                    "name": f"本轮工程调用（{len(engineering_events)} 次）",
                    "category": "工程调用",
                    "zone": "夹在对话中间（易被淹没）",
                    "tag_key": "engineering",
                    "trigger_type": "纯工程调用",
                    "short_path": "",
                    "why": "模型为完成任务执行的命令、文件写入等底层步骤。",
                    "tokens": eng_tok,
                    "engineering": True,
                    "detail": "、".join(dict.fromkeys(e["source"] for e in engineering_events[:5])),
                })

        visible_total = sum(b["tokens"] for b in injection_blocks) or 1
        for b in injection_blocks:
            b["pct"] = round(b["tokens"] * 100.0 / visible_total, 1)

        # 按四类归口汇总本轮注入构成（供右侧空间清晰展示）
        bd_user_ref: list[dict[str, Any]] = []
        bd_sys_auto: list[dict[str, Any]] = []
        bd_skills: list[dict[str, Any]] = []
        bd_other: list[dict[str, Any]] = []
        for b in injection_blocks:
            tk = b.get("tag_key", "")
            if tk in ("sys_base", "platform_builtin"):
                bd_sys_auto.append(b)
            elif tk == "workspace_skill":
                bd_skills.append(b)
            elif tk in ("user_input", "model_doc"):
                bd_user_ref.append(b)
            else:
                bd_other.append(b)

        def _pack_bd(title: str, key: str, items: list[dict[str, Any]], empty_text: str) -> dict[str, Any]:
            tok = sum(x["tokens"] for x in items)
            pct = round(tok * 100.0 / visible_total, 1) if visible_total else 0.0
            names = [x["name"] for x in items]
            return {
                "title": title,
                "key": key,
                "tokens": tok,
                "pct": pct,
                "count": len(items),
                "names": names,
                "desc": "、".join(names[:5]) + (" 等" if len(names) > 5 else "") if names else empty_text,
            }

        breakdown = {
            "total_visible_tokens": visible_total,
            "window_total_tokens": window_total,
            "groups": [
                _pack_bd("你引导或提供的参考资料", "user_ref", bd_user_ref, "本轮未额外引导读取参考资料"),
                _pack_bd("系统自动与平台必要性注入", "sys_auto", bd_sys_auto, "仅常规系统底座"),
                _pack_bd("命中的个人与工作间技能", "skills", bd_skills, "本轮未加载自定义 Skill"),
                _pack_bd("其他注入（历史累积、角色与临时文件）", "other", bd_other, "本轮无其他额外注入"),
            ],
        }

        # 检测本轮纠偏信号与正向方向锚定词
        frictions: list[dict[str, str]] = []
        for kw, reason in FRICTION_PATTERNS:
            if kw in user_text:
                frictions.append({"keyword": kw, "reason": reason})
        anchors: list[dict[str, str]] = []
        for kw, reason in ANCHOR_PATTERNS:
            if kw in user_text:
                anchors.append({"keyword": kw, "reason": reason})

        # 计算语义偏向（用于可视化注意力拉扯）
        rule_weight = base_rule_tok
        persona_weight = sum(e["est_tokens"] for e in semantic_injections if e["category"] in ("人格与记忆", "角色设定"))
        doc_weight = sum(e["est_tokens"] for e in semantic_injections if e["category"] in ("任务底稿与文档", "技能说明"))
        history_weight = history_tok
        user_weight = max(user_tokens * 6, 1200)  # 近因效应放大当前用户输入权重
        eng_weight = 0 if hide_engineering else (base_eng_tok + eng_tok)

        # 额外根据输入里的模板特征调整拉扯感知
        if "从收件箱转过来" in user_text or "给出处理方案或回复草稿" in user_text:
            doc_weight += 4500
        if "@@" in user_text:
            persona_weight += 3500

        w_sum = max(1, rule_weight + persona_weight + doc_weight + history_weight + user_weight + eng_weight)
        pull_forces = [
            {"label": "历史惯性与前序语境", "key": "history", "pct": round(history_weight * 100 / w_sum, 1)},
            {"label": "全局规则与技能索引", "key": "rules", "pct": round(rule_weight * 100 / w_sum, 1)},
            {"label": "任务底稿与模板指令", "key": "docs", "pct": round(doc_weight * 100 / w_sum, 1)},
            {"label": "人格与角色设定", "key": "persona", "pct": round(persona_weight * 100 / w_sum, 1)},
            {"label": "本轮用户直接意图", "key": "user", "pct": round(user_weight * 100 / w_sum, 1)},
        ]
        if not hide_engineering:
            pull_forces.append({"label": "纯工程调用与协议", "key": "engineering", "pct": round(eng_weight * 100 / w_sum, 1)})
        pull_forces.sort(key=lambda x: x["pct"], reverse=True)

        # 生成本轮注意力拉扯诊断结论
        tension_level = "高" if frictions else ("中" if history_tok > 100000 or len(semantic_injections) >= 3 else "低")
        dominant = pull_forces[0]
        diagnosis_lines: list[str] = []
        if frictions:
            kws = "、".join(f["keyword"] for f in frictions[:3])
            diagnosis_lines.append(f"用户在本轮发出明确纠偏（命中「{kws}」），说明上一轮语义输出偏离预期。")
            diagnosis_lines.append(frictions[0]["reason"] + "。")
        if history_tok > 90000:
            diagnosis_lines.append(f"中段历史累积约 {round(history_tok/1000, 1)}K tokens，容易稀释首段全局表达规则（如去黑话、控制篇幅）。")
        if "从收件箱转过来" in user_text or "回复草稿" in user_text:
            diagnosis_lines.append("收件箱事务模板的指令语气偏公事公办，容易把模型拉离「主助手主体性」的松弛人味。")
        if any(e["category"] == "任务底稿与文档" for e in semantic_injections):
            doc_names = "、".join(dict.fromkeys(e["source"] for e in semantic_injections if e["category"] == "任务底稿与文档"))
            diagnosis_lines.append(f"本轮新读入底稿（{doc_names}），底稿里的旧术语与结构会强烈牵引生成风格。")
        if not diagnosis_lines:
            diagnosis_lines.append(f"本轮注意力主导源为「{dominant['label']}」（{dominant['pct']}%），未检测到明显语义冲突，对话推进顺畅。")

        # 针对本轮给出一句可执行建议
        advice = ""
        if frictions and any(f["keyword"] in ("黑话", "人话", "刻板", "看不懂") for f in frictions):
            advice = "修改既有底稿前，先在任务入口加一条「只取事实、重写口语」硬约束，避免底稿旧词反向污染表达。"
        elif frictions and any(f["keyword"] in ("没人味", "不真诚", "用力过猛", "不是这个意思") for f in frictions):
            advice = "把收件箱转发提示里的「给出处理方案或回复草稿」改为「先站在主助手视角聊看法，再给口语短回复」，减少事务腔抢戏。"
        elif history_tok > 140000:
            advice = "长对话超过 140K tokens 后，首段规则已被明显稀释，建议在关键转向轮次显式重申核心口径或开新会话交接。"
        elif new_sem_tok > 15000:
            advice = "本轮一次性读入语义文件偏大，建议只截取当前要改的段落，避免整篇底稿挤占紧挨着问题的位置。"

        if advice and advice not in session_suggestions:
            session_suggestions.append(advice)

        # 提炼本轮一句话大白话摘要与强调色高亮项
        if frictions:
            kws = "、".join(f["keyword"] for f in frictions[:2])
            plain_summary = f"你在这轮明确纠偏（提到「{kws}」），说明模型上一轮被「{dominant['label']}」带偏了。"
        elif attachments and not user_text:
            plain_summary = f"这轮你上传了 {att_desc}，附件内容直接进入模型当前视野。"
        elif seen_sem:
            loaded_names = "、".join(list(seen_sem.keys())[:2])
            plain_summary = f"这轮新读入了「{loaded_names}」，主要受「{dominant['label']}」牵引，整体推进平稳。"
        elif history_tok > 90000:
            plain_summary = f"前序对话已累积约 {round(history_tok/1000, 1)}K 历史上下文，中间历史占比达 {dominant['pct']}%，放在最开头的规则权重相对减弱。"
        else:
            plain_summary = f"本轮由「{dominant['label']}」主导（{dominant['pct']}%），没有明显规则打架。"

        highlights: list[dict[str, str]] = []
        for f in frictions[:3]:
            highlights.append({"type": "conflict", "tag": f"触发纠偏：{f['keyword']}", "text": f["reason"]})
        if "从收件箱转过来" in user_text or "回复草稿" in user_text:
            highlights.append({"type": "pull", "tag": "事务模板牵引", "text": "输入自带收件箱转发模板语境，容易把语气拉向公事公办的草稿腔。"})
        if any(e["category"] == "任务底稿与文档" for e in semantic_injections):
            dn = "、".join(dict.fromkeys(e["source"] for e in semantic_injections if e["category"] == "任务底稿与文档"))
            highlights.append({"type": "pull", "tag": "底稿术语牵引", "text": f"读入 {dn} 后，原文里的旧术语和结构会强烈拉动模型复述同风格词句。"})
        if history_tok > 100000:
            highlights.append({"type": "dilute", "tag": "长上下文稀释", "text": f"前 {rt['turn']-1} 轮累积约 {round(history_tok/1000, 1)}K tokens，放在最前面的全局规则容易被中段历史淹没。"})

        delta_tokens = max(0, window_total - prev_window_tokens) if rt["turn"] > 1 else window_total
        prev_window_tokens = window_total
        turns_out.append({
            "turn": rt["turn"],
            "created_at": rt["created_at"],
            "user_text": user_text,
            "attachments": attachments,
            "plain_summary": plain_summary,
            "highlights": highlights,
            "intent_tags": _detect_prompt_intent_tags(user_text),
            "model": model_name,
            "tokens": {
                "input": turn_in_tokens,
                "cache_read": turn_cache_tokens,
                "output": turn_out_tokens,
                "window_total": window_total,
                "delta": delta_tokens,
                "user": user_tokens,
                "history": history_tok,
                "new_semantic": new_sem_tok,
                "engineering_hidden_count": len(engineering_events),
                "engineering_hidden_tokens": eng_tok + (base_eng_tok if hide_engineering else 0),
            },
            "injections": injection_blocks,
            "breakdown": breakdown,
            "pull_forces": pull_forces,
            "frictions": frictions,
            "anchors": anchors,
            "tension_level": tension_level,
            "diagnosis": diagnosis_lines,
            "advice": advice,
            "thinking_preview": (thinkings[-1][:260] if thinkings else ""),
            "reply_preview": final_reply[:240],
            "reply_text": final_reply[:4000],
        })

    if not session_suggestions:
        session_suggestions.append("整场会话语义走向清晰，上下文注入与用户意图保持同向，可作为正向基线保留。")

    peak_window = max((t["tokens"]["window_total"] for t in turns_out), default=0)
    friction_turns = [t["turn"] for t in turns_out if t["frictions"]]
    # 标注窗口膨胀拐点轮（首个跨过 140K 稀释线的轮次 + 单轮净增最高的轮次）
    inflection_turns: list[int] = []
    cross_140k = next((t["turn"] for t in turns_out if t["tokens"]["window_total"] >= 140000), None)
    if cross_140k:
        inflection_turns.append(cross_140k)
    later_turns = [t for t in turns_out if t["turn"] > 1]
    if later_turns:
        max_delta_t = max(later_turns, key=lambda x: x["tokens"].get("delta", 0))
        if max_delta_t["tokens"].get("delta", 0) >= 35000 and max_delta_t["turn"] not in inflection_turns:
            inflection_turns.append(max_delta_t["turn"])
    for t in turns_out:
        t["is_inflection"] = t["turn"] in inflection_turns

    return {
        "ok": True,
        "session_id": session_id,
        "title": pinned_meta.get("title") or (turns_out[0]["user_text"][:28] if turns_out else session_id[:8]),
        "code": pinned_meta.get("code", ""),
        "group_label": pinned_meta.get("group_label", "历史会话"),
        "owner_label": pinned_meta.get("owner_label", ""),
        "focus": pinned_meta.get("focus", ""),
        "hide_engineering": hide_engineering,
        "tag_defs": INJECTION_TAG_DEFS,
        "static_base": static_base,
        "summary": {
            "total_turns": len(turns_out),
            "peak_window_tokens": peak_window,
            "friction_turn_count": len(friction_turns),
            "friction_turns": friction_turns,
            "inflection_turns": inflection_turns,
            "hidden_engineering_calls": sum(t["tokens"]["engineering_hidden_count"] for t in turns_out),
            "suggestions": session_suggestions[:4],
        },
        "turns": turns_out,
    }


def _bar(pct: float, width: int = 16) -> str:
    filled = int(round(max(0.0, min(100.0, pct)) / 100.0 * width))
    return "█" * filled + "░" * (width - filled)


def render_stream_block(
    session_id: str,
    turn_index: int | None = None,
    hide_engineering: bool = True,
) -> str:
    """生成路径 A 专用、嵌入真实流式对话的特殊渲染样式 context-xray 代码块。"""
    data = analyze_session(session_id, hide_engineering=hide_engineering)
    if not data.get("ok"):
        return f"```context-xray\n[上下文透视] 读取失败：{data.get('error')}\n```"

    turns = data["turns"]
    if not turns:
        return "```context-xray\n[上下文透视] 当前会话尚无有效轮次\n```"

    filter_tag = "语义纯净模式（已屏蔽纯工程 tool_calls）" if hide_engineering else "全量模式（含工程调用）"
    lines: list[str] = [
        "```context-xray",
        f"╔══ 上下文透视 · {data['code'] + ' ' if data['code'] else ''}{data['title']} ══╗",
        f"模式：{filter_tag}",
        f"会话：{data['session_id'][:8]} | 共 {data['summary']['total_turns']} 轮 | 窗口峰值 {round(data['summary']['peak_window_tokens']/1000, 1)}K tokens | 语义纠偏轮次：{data['summary']['friction_turns'] or '无'}",
        "─" * 64,
    ]

    if turn_index is not None:
        target_turns = [t for t in turns if t["turn"] == turn_index] or [turns[-1]]
    else:
        # 优先挑出全部纠偏轮 + 首轮 + 末轮（最多展示 4 轮，避免刷屏）
        picked_idx: list[int] = [1]
        for t in turns:
            if t["frictions"] and t["turn"] not in picked_idx:
                picked_idx.append(t["turn"])
        if turns[-1]["turn"] not in picked_idx:
            picked_idx.append(turns[-1]["turn"])
        picked_idx = sorted(set(picked_idx))[:4]
        target_turns = [t for t in turns if t["turn"] in picked_idx]

    for t in target_turns:
        u_brief = t["user_text"].replace("\n", " ")[:48]
        tok_k = round(t["tokens"]["window_total"] / 1000, 1)
        lines.append(f"▶ Turn {t['turn']} | 窗口 {tok_k}K | 拉扯强度：{t['tension_level']} | 意图：{', '.join(t['intent_tags'])}")
        lines.append(f"  输入：「{u_brief}{'…' if len(t['user_text']) > 48 else ''}」")
        lines.append("  [上下文注入]")
        for b in t["injections"][:5]:
            b_k = round(b["tokens"] / 1000, 1)
            lines.append(f"    · {b['name']:<20} {_bar(b['pct'], 12)} {b['pct']:>5.1f}% ({b_k:>5.1f}K · {b['zone']})")
        if hide_engineering and t["tokens"]["engineering_hidden_count"] > 0:
            lines.append(f"    · （已一键屏蔽 {t['tokens']['engineering_hidden_count']} 次纯工程调用，聚焦语义层面）")
        lines.append("  [注意力拉扯]")
        for pf in t["pull_forces"][:4]:
            lines.append(f"    · {pf['label']:<14} {_bar(pf['pct'], 14)} {pf['pct']:>5.1f}%")
        for d in t["diagnosis"][:2]:
            lines.append(f"  ↳ 诊断：{d}")
        if t["advice"]:
            lines.append(f"  ✦ 建议：{t['advice']}")
        lines.append("─" * 64)

    lines.append("【整场优化建议】")
    for idx, sug in enumerate(data["summary"]["suggestions"][:3], 1):
        lines.append(f"  {idx}. {sug}")
    lines.append("```")
    return "\n".join(lines)


def build_path_a_prompt(
    mode: str = "sample",
    session_id: str = "",
    custom_prompt: str = "",
    hide_engineering: bool = True,
) -> dict[str, Any]:
    """构造路径 A 测试会话的标准初始 prompt（仅在该测试会话内生效，零侵入日常会话）。"""
    flag = "--hide-engineering" if hide_engineering else "--show-engineering"
    script = str(Path(__file__).resolve())

    if mode == "sample" and session_id:
        meta = PINNED_BY_ID.get(session_id) or PINNED_BY_CODE.get(session_id) or {}
        real_id = meta.get("session_id") or session_id
        code = meta.get("code", "")
        title = meta.get("title") or real_id[:8]
        focus = meta.get("focus", "")
        conv_title = f"[透视测试 {code}] {title}" if code else f"[透视测试] {title}"
        prompt = (
            f"这是一次由「系统中控 · 上下文透视（路径 A）」发起的隔离测试会话，不影响日常默认对话。\n\n"
            f"请按以下两步执行样本复盘（样本：{code} {title}，ID：`{real_id}`"
            f"{'，观察重点：' + focus if focus else ''}）：\n"
            f"1. 运行命令获取真实的上下文注入与注意力拉扯剖面（零估算、直接取真实日志）：\n"
            f"   `python3 {script} render --session {real_id} {flag}`\n"
            f"2. 在你的流式回复开头，**原样完整输出**上面命令返回的 `context-xray` 代码块（保留特殊样式，不要删改里面的数字和进度条），"
            f"然后用自然直白的中文补一段简短复盘：重点说明这个样本在语义层面上最明显的注意力拉扯点是什么、哪些规则或历史上下文抢了戏、以及如果优化 Harness 该先动哪一处。\n\n"
            f"后续我在这个测试会话里继续追问时，每轮也请先用 `python3 {script} render --session $ANTIGRAVITY_CONVERSATION_ID --turn latest {flag}` "
            f"在回复开头吐出本轮的 `context-xray` 透视块，再正常回答我的问题。"
        )
        return {"ok": True, "title": conv_title[:40], "prompt": prompt, "tags": ["context-xray", "system-control"]}

    # 自由输入实时测试模式
    user_q = (custom_prompt or "").strip() or "帮我复盘一下今天最容易让模型跑偏的表达习惯。"
    conv_title = f"[透视测试] {user_q[:18]}"
    prompt = (
        f"这是一次由「系统中控 · 上下文透视（路径 A）」发起的隔离实时测试会话，不影响日常默认对话。\n\n"
        f"【透视协议（仅本会话生效）】\n"
        f"1. 每收到我的一条输入，先运行：`python3 {script} render --session $ANTIGRAVITY_CONVERSATION_ID --turn latest {flag}`。\n"
        f"2. 在你回复的最前面，原样贴出该命令输出的 `context-xray` 特殊样式代码块（不要改写数字与排版）。\n"
        f"3. 代码块下方直接正常回答我的问题，回答完毕即止，不要过度解释工具过程。\n\n"
        f"现在开始第一轮测试，我的输入是：\n{user_q}"
    )
    return {"ok": True, "title": conv_title[:40], "prompt": prompt, "tags": ["context-xray", "system-control"]}


def list_reviews(session_id: str = "") -> list[dict[str, Any]]:
    """读取已沉淀的上下文透视复盘记录。"""
    if not XRAY_REVIEWS_PATH.exists():
        return []
    items: list[dict[str, Any]] = []
    for line in XRAY_REVIEWS_PATH.read_text(encoding="utf-8", errors="ignore").splitlines():
        if not line.strip():
            continue
        try:
            obj = json.loads(line)
        except Exception:
            continue
        if not session_id or obj.get("session_id") == session_id:
            items.append(obj)
    return list(reversed(items))


def save_review(payload: dict[str, Any]) -> dict[str, Any]:
    """沉淀一次上下文透视复盘记录（支持同步提交到 Harness 迭代看板）。"""
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    record = {
        "saved_at": datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "session_id": str(payload.get("session_id") or ""),
        "code": str(payload.get("code") or ""),
        "title": str(payload.get("title") or ""),
        "accepted_suggestions": list(payload.get("accepted_suggestions") or []),
        "annotations": list(payload.get("annotations") or []),
        "user_note": str(payload.get("user_note") or "").strip(),
        "agreed_all": bool(payload.get("agreed_all", False)),
        "auto_saved": bool(payload.get("auto_save", False)),
        "synced_issue_code": "",
    }
    if payload.get("sync_to_board"):
        try:
            from board_store import create_issue
            sugs = record["accepted_suggestions"]
            annos = record["annotations"]
            detail_parts = []
            if sugs:
                detail_parts.append("采纳建议：" + "；".join(sugs))
            if annos:
                detail_parts.append("卡片批注：" + "；".join(
                    f"[{a.get('kind','想法')}] {a.get('quote','')} -> {a.get('note','')}" for a in annos
                ))
            if record["user_note"]:
                detail_parts.append("用户补充体感：" + record["user_note"])
            issue_res = create_issue({
                "title": f"上下文优化：{record['code'] + ' ' if record['code'] else ''}{record['title']}"[:48],
                "category": "规则与表达边界",
                "severity": "P1 反复摩擦",
                "detail": "\n".join(detail_parts) or "来自上下文透视复盘沉淀",
                "target": "GEMINI.md / 09_主助手 / Skills",
            })
            if issue_res and issue_res.get("ok"):
                record["synced_issue_code"] = str(issue_res.get("code") or "")
        except Exception as e:
            record["sync_error"] = str(e)

    # 自动保存时覆盖同一会话的上一条未入单草稿，避免刷出重复行
    existing: list[dict[str, Any]] = []
    if XRAY_REVIEWS_PATH.exists():
        for line in XRAY_REVIEWS_PATH.read_text(encoding="utf-8", errors="ignore").splitlines():
            if not line.strip():
                continue
            try:
                existing.append(json.loads(line))
            except Exception:
                continue
    if record["auto_saved"] and existing and existing[-1].get("session_id") == record["session_id"] and existing[-1].get("auto_saved") and not existing[-1].get("synced_issue_code"):
        existing[-1] = record
        XRAY_REVIEWS_PATH.write_text("\n".join(json.dumps(x, ensure_ascii=False) for x in existing) + "\n", encoding="utf-8")
    else:
        with XRAY_REVIEWS_PATH.open("a", encoding="utf-8") as f:
            f.write(json.dumps(record, ensure_ascii=False) + "\n")

    return {"ok": True, "record": record, "reviews": list_reviews(record["session_id"])}


def main() -> None:
    parser = argparse.ArgumentParser(description="系统中控 · 上下文透视 CLI")
    sub = parser.add_subparsers(dest="cmd", required=True)

    sub.add_parser("list", help="列出典型样板与近期会话")

    p_ana = sub.add_parser("analyze", help="输出会话的 JSON 拆解结果")
    p_ana.add_argument("--session", required=True)
    p_ana.add_argument("--hide-engineering", dest="hide_eng", action="store_true", default=True)
    p_ana.add_argument("--show-engineering", dest="hide_eng", action="store_false")

    p_ren = sub.add_parser("render", help="输出路径 A 特殊样式 context-xray 代码块")
    p_ren.add_argument("--session", required=True)
    p_ren.add_argument("--turn", default="")
    p_ren.add_argument("--hide-engineering", dest="hide_eng", action="store_true", default=True)
    p_ren.add_argument("--show-engineering", dest="hide_eng", action="store_false")

    args = parser.parse_args()
    if args.cmd == "list":
        print(json.dumps(list_sessions(), ensure_ascii=False, indent=2))
    elif args.cmd == "analyze":
        print(json.dumps(analyze_session(args.session, hide_engineering=args.hide_eng), ensure_ascii=False, indent=2))
    elif args.cmd == "render":
        turn_idx: int | None = None
        if args.turn == "latest":
            d = analyze_session(args.session, hide_engineering=args.hide_eng)
            if d.get("ok") and d.get("turns"):
                turn_idx = d["turns"][-1]["turn"]
        elif args.turn.isdigit():
            turn_idx = int(args.turn)
        print(render_stream_block(args.session, turn_index=turn_idx, hide_engineering=args.hide_eng))


if __name__ == "__main__":
    main()
