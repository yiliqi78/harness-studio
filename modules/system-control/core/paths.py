"""系统中控统一路径与常量配置（支持 Harness Studio 动态工作区适配）。"""
from __future__ import annotations

import json
import os
import tempfile
from contextlib import contextmanager
from contextvars import ContextVar
from datetime import datetime, timezone
from pathlib import Path

HOME = Path.home()
STUDIO_HOME = Path(os.environ.get("HARNESS_STUDIO_HOME") or HOME / ".harness-studio").expanduser()
CONFIG = STUDIO_HOME / "config.json"
_request_workspace: ContextVar[Path | None] = ContextVar("workspace", default=None)


def workspace() -> Path:
    bound = _request_workspace.get()
    if bound is not None:
        return bound
    if CONFIG.exists():
        try:
            data = json.loads(CONFIG.read_text(encoding="utf-8"))
        except (ValueError, OSError) as exc:
            raise ValueError("无法读取主工作区配置") from exc
        if not isinstance(data, dict):
            raise ValueError("主工作区配置格式无效")
        value = data.get("workspaceDir")
        if isinstance(value, str) and value.strip():
            return Path(value.strip()).expanduser()
    for key in ("SYSTEM_CONTROL_WORKSPACE", "HARNESS_WORKSPACE_DIR"):
        raw = os.environ.get(key, "").strip()
        if raw:
            return Path(raw).expanduser()
    return STUDIO_HOME / "workspace"


@contextmanager
def workspace_snapshot():
    """A concurrent switch must not move a running read or backup to a different folder."""
    token = _request_workspace.set(workspace())
    try:
        yield
    finally:
        _request_workspace.reset(token)


def switch_workspace(raw: object) -> dict:
    if not isinstance(raw, str) or not raw.strip():
        return {"ok": False, "error": "请输入已有文件夹的绝对路径"}
    try:
        target = Path(raw.strip()).expanduser()
        if not target.is_absolute() or not target.is_dir() or not os.access(target, os.R_OK | os.X_OK):
            return {"ok": False, "error": "请选择可访问的已有文件夹"}
        STUDIO_HOME.mkdir(parents=True, exist_ok=True)
        data = json.loads(CONFIG.read_text(encoding="utf-8")) if CONFIG.exists() else {}
        if not isinstance(data, dict):
            raise ValueError("config")
        data["workspaceDir"] = str(target.resolve())
        data["updatedAt"] = datetime.now(timezone.utc).isoformat()
        tmp = tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=STUDIO_HOME, delete=False)
        try:
            with tmp:
                json.dump(data, tmp, ensure_ascii=False, indent=2)
            os.replace(tmp.name, CONFIG)
        finally:
            Path(tmp.name).unlink(missing_ok=True)
        return {"ok": True, "workspaceDir": data["workspaceDir"]}
    except (OSError, ValueError, RuntimeError):
        return {"ok": False, "error": "无法切换，请检查目录和配置文件"}


def agents_dir() -> Path:
    return workspace() / "06_Agents"


def board_dir() -> Path:
    return agents_dir() / "_机制" / "双轨看板"


def backup_dir() -> Path:
    return agents_dir() / "_机制" / "配置备份"


def sync_bitable() -> Path:
    return board_dir() / "sync_bitable.py"


DATA_DIR = HOME / ".system-control"
API_INFO_PATH = DATA_DIR / "api.json"
HEALTH_HISTORY_PATH = DATA_DIR / "health_history.jsonl"
LOOP_DIR = DATA_DIR / "lab"
LOOP_DB_PATH = LOOP_DIR / "test_loop.db"
LOOP_DIGEST_PATH = LOOP_DIR / "digest.md"

DEFAULT_PORT = 18769
LAUNCHD_LABEL = "com.harness-studio.system-control"
LAUNCHD_PLIST = HOME / "Library" / "LaunchAgents" / f"{LAUNCHD_LABEL}.plist"

REPO_ROOT = Path(__file__).resolve().parent.parent
UI_DIR = REPO_ROOT / "plugin" / "ui"


def csv_files() -> dict[str, Path]:
    base = board_dir()
    return {
        "projects": base / "01_项目总表.csv",
        "issues": base / "02_Harness改进看板.csv",
        "releases": base / "03_体检与改动记录.csv",
        "ideas": base / "04_外部研究与灵感池.csv",
    }
