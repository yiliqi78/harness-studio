"""6 层 Harness 模块拆解扫描、只读预览与技能检索。"""
from __future__ import annotations

import datetime
import json
import sys
import time
from pathlib import Path
from typing import Any

import paths
from paths import HOME

_SHARED_DIR = Path(__file__).resolve().parents[3] / "shared"
if str(_SHARED_DIR) not in sys.path:
    sys.path.insert(0, str(_SHARED_DIR))
import workflow_discovery

ALLOWED_PREVIEW_ROOTS = [
    HOME / ".gemini" / "config",
    HOME / ".agents",
    HOME / ".claude",
    HOME / ".codex",
]
MAX_EDIT_BYTES = 256 * 1024


def _fmt_mtime(p: Path) -> str:
    if not p.exists():
        return "不存在"
    return time.strftime("%m-%d %H:%M", time.localtime(p.stat().st_mtime))


def _file_entry(name: str, path: Path, limit_kb: float = 0.0, clients: list[str] | None = None, desc: str = "") -> dict[str, Any]:
    exists = path.exists()
    kb = round(path.stat().st_size / 1024, 1) if exists and path.is_file() else 0.0
    pct = round(min(100.0, kb * 100 / limit_kb), 1) if limit_kb > 0 else 0.0
    return {
        "name": name,
        "path": str(path),
        "exists": exists,
        "size_kb": kb,
        "limit_kb": limit_kb,
        "pct": pct,
        "updated_at": _fmt_mtime(path),
        "clients": clients or [],
        "desc": desc,
        "can_preview": exists and path.is_file(),
    }


def scan_modules() -> dict[str, Any]:
    # 1. 入口与规则层
    entry_items = [
        _file_entry("GEMINI.md（全局规则）", HOME / ".gemini" / "config" / "GEMINI.md", 15.0, ["AGY"], "所有工作区生效的全局规则与表达约束"),
        _file_entry("AGENTS.md（工作间入口）", paths.workspace() / "AGENTS.md", 15.0, ["AGY", "Codex"], "当前工作区主入口协议与启动约定"),
        _file_entry("CLAUDE.md（Claude 入口）", paths.workspace() / "CLAUDE.md", 15.0, ["Claude"], "Claude Code 工作区入口指引"),
        _file_entry("工作间运行细则.md", paths.workspace() / "06_Agents" / "_机制" / "工作间运行细则.md", 30.0, ["AGY", "Claude", "Codex"], "按需下沉的细节操作规范"),
    ]

    # 2. 人格与记忆层
    soul_dir = paths.workspace() / "09_主助手"
    memory_items = [
        _file_entry("SOUL.md", soul_dir / "SOUL.md", 15.0, ["全端"], "主助手人格设定与对话原则"),
        _file_entry("MEMORY.md", soul_dir / "MEMORY.md", 50.0, ["全端"], "长期记忆库与激活日期记录"),
        _file_entry("RELATIONS.md", soul_dir / "RELATIONS.md", 20.0, ["全端"], "人物关系、称呼与语音纠偏档案"),
        _file_entry("_本周.md", paths.workspace() / "00_专注区" / "_本周.md", 15.0, ["全端"], "本周主线推进与节奏锚点"),
    ]

    # 3. 角色层
    roles: list[dict[str, Any]] = []
    if paths.agents_dir().exists():
        for d in sorted(paths.agents_dir().iterdir()):
            if not d.is_dir() or d.name.startswith("_") or d.name.startswith("."):
                continue
            mem = d / "MEMORY.md"
            ident = d / "identity.md"
            roles.append({
                "name": d.name,
                "path": str(ident if ident.exists() else d),
                "exists": True,
                "size_kb": round(mem.stat().st_size / 1024, 1) if mem.exists() else 0.0,
                "limit_kb": 15.0,
                "pct": round(min(100.0, (mem.stat().st_size / 1024) * 100 / 15.0), 1) if mem.exists() else 0.0,
                "updated_at": _fmt_mtime(ident if ident.exists() else d),
                "clients": ["role-manager"],
                "desc": "原生/轻外壳角色（深度编辑请用角色管理插件）",
                "can_preview": ident.exists(),
            })

    # 4. 技能层（与 skills_mgr、role-manager 共用 shared/workflow_discovery.py）
    sk_inv = workflow_discovery.scan_installed_skills(workspace=paths.workspace(), include_plugins=True)
    skills: list[dict[str, Any]] = []
    for sk in sk_inv.get("skills") or []:
        is_dup = sk.get("deploy_status") == "duplicated"
        for e in sk.get("entries") or []:
            skills.append({
                "name": sk["name"],
                "source": e["source"],
                "path": e["path"],
                "updated_at": e["updated_at"],
                "duplicate": is_dup,
            })
    unique_skill_count = len(sk_inv.get("skills") or [])
    duplicate_skill_count = sum(1 for sk in (sk_inv.get("skills") or []) if sk.get("deploy_status") == "duplicated")

    # 5. 钩子层
    hook_items = [
        _file_entry("Antigravity hooks.json", HOME / ".gemini" / "config" / "hooks.json", 0, ["AGY"], "Antigravity 全局 Hook 注册表"),
        _file_entry("Claude settings.json", paths.workspace() / ".claude" / "settings.json", 0, ["Claude"], "Claude Code 钩子与权限配置"),
        _file_entry("Codex hooks.json", HOME / ".codex" / "hooks.json", 0, ["Codex"], "Codex 钩子配置"),
    ]

    # 6. 插件与扩展层
    plugins_dir = HOME / ".gemini" / "config" / "plugins"
    plugin_items: list[dict[str, Any]] = []
    if plugins_dir.exists():
        for d in sorted(plugins_dir.iterdir()):
            if d.name.startswith(".") or not d.is_dir():
                continue
            pj = d / "plugin.json"
            display = d.name
            desc = ""
            if pj.exists():
                try:
                    meta = json.loads(pj.read_text(encoding="utf-8"))
                    display = meta.get("displayName") or d.name
                    desc = (meta.get("description") or "")[:90]
                except Exception:
                    pass
            plugin_items.append({
                "name": f"{display}（{d.name}）",
                "path": str(pj if pj.exists() else d),
                "exists": True,
                "size_kb": 0.0,
                "limit_kb": 0.0,
                "pct": 0.0,
                "updated_at": _fmt_mtime(pj if pj.exists() else d),
                "clients": ["软链项目" if d.is_symlink() else "独立目录"],
                "desc": desc,
                "can_preview": pj.exists(),
            })

    return {
        "ok": True,
        "summary": {
            "entries": len(entry_items),
            "roles": len(roles),
            "skills": unique_skill_count,
            "skill_entries": len(skills),
            "skill_duplicates": duplicate_skill_count,
            "plugins": len(plugin_items),
        },
        "layers": [
            {"id": "entry", "num": "01", "title": "入口与规则层", "subtitle": "每次开窗常驻加载的核心规则，需严控体积", "items": entry_items},
            {"id": "memory", "num": "02", "title": "人格与记忆层", "subtitle": "主助手人格、长期记忆与本周节奏锚点", "items": memory_items},
            {"id": "roles", "num": "03", "title": "角色层", "subtitle": f"现役 {len(roles)} 个角色（深度编辑请用左侧「角色管理」）", "items": roles},
            {"id": "hooks", "num": "04", "title": "钩子层", "subtitle": "三端客户端事件触发器配置", "items": hook_items},
            {"id": "plugins", "num": "05", "title": "插件与扩展层", "subtitle": f"已挂载 {len(plugin_items)} 个本地插件", "items": plugin_items},
        ],
        "skills": skills,
    }


def _is_allowed_file(p: Path) -> bool:
    return any(p.is_relative_to(r.resolve()) for r in [paths.workspace(), *ALLOWED_PREVIEW_ROOTS] if r.exists())


def preview_file(path_str: str) -> dict[str, Any]:
    if not path_str:
        return {"ok": False, "error": "缺少文件路径"}
    try:
        p = Path(path_str).expanduser().resolve()
    except Exception:
        return {"ok": False, "error": "文件路径无效"}
    if not _is_allowed_file(p) or not p.exists() or not p.is_file():
        return {"ok": False, "error": "文件不存在或不在允许预览范围内"}
    raw_bytes = p.read_bytes()
    too_large = len(raw_bytes) > MAX_EDIT_BYTES
    raw = raw_bytes[:MAX_EDIT_BYTES].decode("utf-8", errors="ignore")
    return {
        "ok": True,
        "path": str(p),
        "name": p.name,
        "size_kb": round(len(raw_bytes) / 1024, 1),
        "truncated": too_large,
        "editable": not too_large,
        "content": raw,
    }


def save_file(path_str: str, content: str) -> dict[str, Any]:
    """写回前自动备份原文件到配置备份目录，仅限白名单根目录内已有文本文件。"""
    if not path_str:
        return {"ok": False, "error": "缺少文件路径"}
    try:
        p = Path(path_str).expanduser().resolve()
    except Exception:
        return {"ok": False, "error": "文件路径无效"}
    if not _is_allowed_file(p) or not p.exists() or not p.is_file():
        return {"ok": False, "error": "文件不存在或不在允许编辑范围内"}
    if len(content.encode("utf-8")) > MAX_EDIT_BYTES:
        return {"ok": False, "error": "文件内容超过 256 KB 上限，未写入"}

    old_raw = p.read_text(encoding="utf-8", errors="ignore")
    today = datetime.datetime.now().strftime("%Y-%m-%d")
    stamp = datetime.datetime.now().strftime("%H%M%S")
    bdir = paths.backup_dir() / today
    bdir.mkdir(parents=True, exist_ok=True)
    backup_path = bdir / f"{p.stem}.{stamp}{p.suffix}"
    backup_path.write_text(old_raw, encoding="utf-8")

    p.write_text(content, encoding="utf-8")
    return {
        "ok": True,
        "path": str(p),
        "name": p.name,
        "size_kb": round(p.stat().st_size / 1024, 1),
        "backup_path": str(backup_path),
        "content": content,
    }
