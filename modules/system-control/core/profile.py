"""系统中控声明式体检配置与工作区自动探测（零外部依赖）。

配置合并优先级（高覆盖低）：
1. 内置通用默认值（兼容标准工作区与常见约定，不强绑私有路径）
2. 全局用户配置：~/.system-control/profile.json
3. 工作区级配置：<工作区>/.harness-control.json
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import paths
from paths import HOME, DATA_DIR

GLOBAL_PROFILE_PATH = DATA_DIR / "profile.json"

DEFAULT_PROFILE: dict[str, Any] = {
    # 长期记忆候选路径（相对工作区或绝对路径，按顺序取第一个存在的文件）
    "memory_paths": [
        "09_主助手/MEMORY.md",
        "MEMORY.md",
        "memory.md",
    ],
    # 周节奏 / 周期计划候选路径
    "rhythm_paths": [
        "00_专注区/_本周.md",
        "WEEKLY.md",
        "weekly.md",
    ],
    # 客户端集合："auto" 表示始终检测 Antigravity，仅当工作区或本机存在 Claude 配置时才检测 Claude
    "clients": "auto",
    # 必选 / 可选外部 CLI（仅 required_clis 缺失会触发 FAIL）
    "required_clis": ["python3", "node"],
    "optional_clis": ["git", "gh", "lark-cli"],
    # 通用 LaunchAgent 关键字（不含私人标识）
    "launchagent_keywords": [
        "harness",
        "role-manager",
        "daily-session-hub",
        "system-control",
        "tiny-inbox",
        "mind-pack",
        "praise-me",
    ],
    # 通用后台日志源（自动跳过不存在的路径）
    "log_sources": [
        {"label": "收件箱后台", "path": "~/.agent-inbox/daemon.log"},
        {"label": "任务管理后台", "path": "~/.session-hub/daemon.log"},
        {"label": "角色管理后台", "path": "~/.role-manager/daemon.log"},
    ],
    # 用户主动静默的体检项 ID 列表（如 ["icloud-conflicts", "weekly-rhythm"]）
    "disabled_checks": [],
}


def _read_json_dict(path: Path) -> dict[str, Any]:
    if not path.exists() or not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def resolve_user_path(raw: str, base: Path | None = None) -> Path:
    base = base or paths.workspace()
    text = str(raw or "").strip()
    if not text:
        return base
    p = Path(text).expanduser()
    return p if p.is_absolute() else (base / p)


def load_health_profile() -> dict[str, Any]:
    merged: dict[str, Any] = dict(DEFAULT_PROFILE, backup_dir=str(paths.backup_dir()), board_dir=str(paths.board_dir()))
    sources: list[str] = []
    for cfg_path in (GLOBAL_PROFILE_PATH, paths.workspace() / ".harness-control.json"):
        override = _read_json_dict(cfg_path)
        if override:
            merged.update(override)
            sources.append(str(cfg_path))
    merged["_sources"] = sources
    return merged


def detect_active_clients(profile: dict[str, Any]) -> list[str]:
    declared = profile.get("clients", "auto")
    if isinstance(declared, list) and declared:
        return [str(c).strip().lower() for c in declared if str(c).strip()]
    clients = ["antigravity"]
    ws_claude = paths.workspace() / ".claude" / "settings.json"
    ws_claude_md = paths.workspace() / "CLAUDE.md"
    if ws_claude.exists() or ws_claude_md.exists():
        clients.append("claude")
    return clients


def find_first_existing(candidates: list[str], base: Path | None = None) -> Path | None:
    for item in candidates:
        p = resolve_user_path(item, base)
        if p.exists() and p.is_file():
            return p
    return None
