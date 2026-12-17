#!/usr/bin/env python3
"""Role Manager storage, scanner, health checker, and Role Designer v2 generator.

Pure Python stdlib, zero external dependencies.
All personal paths live in ~/.role-manager/config.json — never hardcoded in source.
"""

from __future__ import annotations

import base64
import json
import mimetypes
import os
import re
import shutil
import sys
import tempfile
from datetime import datetime
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT.parents[1] / "shared"))
_SHARED_RUNTIME_DIR = REPO_ROOT.parents[1] / "shared" / "runtime"
if str(_SHARED_RUNTIME_DIR) not in sys.path:
    sys.path.insert(0, str(_SHARED_RUNTIME_DIR))
import local_index
from workflow_discovery import declared_triggers, scan_plugin_personas, studio_config

PARTNER_FILES = ("AGENTS.md", "SOUL.md", "USER.md", "MEMORY.md")
OVERRIDE = "@override"
BUILTIN_AVATARS_DIR = REPO_ROOT / "plugin" / "assets" / "builtin-avatars"
BUILTIN_AVATAR_NAMES = {
    "role-manager": "角色管理",
    "daily-session-hub": "任务管理",
    "system-control": "系统中控",
    "harness产品经理": "系统中控",
    "系统主管": "系统中控",
    "tiny-inbox": "团队通讯",
    "tiny inbox": "团队通讯",
    "收件箱": "团队通讯",
    "mind-pack": "思维行囊",
    "praise-me": "超级小熊",
    "我厉害吧": "超级小熊",
}
TEMPLATES_DIR = REPO_ROOT / "templates"
MEMORY_LIMIT_BYTES = 15 * 1024  # 15 KB hard guideline from Role Designer v2

TEMPLATE_MAP = {
    "identity": "必选核心_identity.md",
    "soul": "必选核心_SOUL.md",
    "memory": "长期记忆_MEMORY.md",
    "wish": "愿望池_WISH.md",
    "slots_index": "外设清单_slots.md",
    "slots_context": "外设_资料指路_context.md",
    "slots_skills": "外设_技能命令_skills.md",
    "slots_visual": "外设_视觉规范_visual.md",
    "slots_feishu": "外设_飞书群_feishu-bot.md",
    "slots_repo": "外设_外部仓库_repo-plug.md",
    "runtime": "极简运行清单_runtime.md",
    "eval": "上线测试_eval.md",
}

KEY_FILES_ORDER = [
    "PERSONA.md",
    "identity.md",
    "agent.md",
    "MILESTONES.md",
    "runtime/board-data.json",
    "TIMELINE.md",
    "MEMORY.md",
    "space/memory/MEMORY.md",
    "SOUL.md",
    "space/SOUL.md",
    "WISH.md",
    "@project/_总览.md",
    "@project/_复盘与演进档案.md",
    "@project/_项目经理报到口径.md",
    "@project/00_全局信息地图.md",
    "@project/_合同和收款清单.md",
    "repo-plug.json",
    "harness-coupling.md",
    "capabilities.md",
    "user-profile.md",
    "version.json",
    "README.md",
    "plugin/plugin.json",
    "slots/_清单.md",
]

PROJECT_ROOT_FILES = (
    "_总览.md",
    "_复盘与演进档案.md",
    "_项目经理报到口径.md",
    "00_全局信息地图.md",
    "_合同和收款清单.md",
    "00_局势/总局势.md",
    "00_局势/待决定.md",
    "00_局势/缺口.md",
    "当前状态.md",
)

SKIP_SCAN_DIRS = {
    ".git",
    "node_modules",
    "__pycache__",
    ".venv",
    "venv",
    "配置备份",
    "_历史",
    "_历史材料",
}


def data_dir() -> Path:
    custom = os.environ.get("ROLE_MANAGER_DATA_DIR", "").strip()
    p = Path(custom).expanduser() if custom else (Path.home() / ".role-manager")
    p.mkdir(parents=True, exist_ok=True)
    return p


def config_path() -> Path:
    return data_dir() / "config.json"


def api_info_path() -> Path:
    return data_dir() / "api.json"


VALID_SKINS = ("her", "sky", "spring", "night")


def default_config() -> dict[str, Any]:
    return {
        "server": {"host": "127.0.0.1", "port": 18767},
        "skin": "",
        "agents_dir": "",
        "registry_file": "",
        "archive_dir": "",
        "extra_roots": [],
        "projects": [],
        "project_roots": [],
        "team_sync": {
            "pool_dir": "",
            "github_repo": "",
            "notify_mode": "lark_bot",
            "notify_target": "",
            "webhook_url": "",
            "lark_script": "~/.lark-cli/fast-send/lark_fast_send.py",
            "author": "",
        },
    }


def _local_config() -> dict[str, Any]:
    p = config_path()
    base = default_config()
    if p.exists():
        try:
            raw = json.loads(p.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                base.update(raw)
                if isinstance(raw.get("server"), dict):
                    srv = dict(default_config()["server"])
                    srv.update(raw["server"])
                    base["server"] = srv
                if isinstance(raw.get("team_sync"), dict):
                    ts = dict(default_config()["team_sync"])
                    ts.update(raw["team_sync"])
                    base["team_sync"] = ts
        except Exception:
            pass
    return base


def load_config() -> dict[str, Any]:
    cfg = _local_config()
    cfg.update(studio_config())
    workspace = _expand(cfg["workspaceDir"])
    if not _expand(cfg.get("agents_dir")) and workspace:
        agents = workspace / "06_Agents"
        cfg["agents_dir"] = str(agents)
        registry = agents / "_机制" / "_agent.md"
        if not cfg.get("registry_file") and registry.is_file():
            cfg["registry_file"] = str(registry)
    return cfg


def save_config(cfg: dict[str, Any]) -> Path:
    p = config_path()
    cur = _local_config()
    for k in ("agents_dir", "registry_file", "archive_dir", "extra_roots", "projects", "project_roots"):
        if k in cfg:
            cur[k] = cfg[k]
    if "skin" in cfg:
        raw_skin = str(cfg.get("skin") or "").strip()
        if raw_skin == "" or raw_skin in VALID_SKINS:
            cur["skin"] = raw_skin
    if isinstance(cfg.get("server"), dict):
        cur["server"].update(cfg["server"])
    if isinstance(cfg.get("team_sync"), dict):
        ts = dict(default_config()["team_sync"])
        if isinstance(cur.get("team_sync"), dict):
            ts.update(cur["team_sync"])
        ts.update(cfg["team_sync"])
        cur["team_sync"] = ts
    p.write_text(json.dumps(cur, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return p


def init_config(
    agents_dir: str = "",
    registry_file: str = "",
    archive_dir: str = "",
) -> Path:
    cfg = _local_config()
    if agents_dir:
        cfg["agents_dir"] = agents_dir
    if registry_file:
        cfg["registry_file"] = registry_file
    if archive_dir:
        cfg["archive_dir"] = archive_dir
    return save_config(cfg)


def _expand(p: str) -> Path | None:
    s = str(p or "").strip()
    if not s:
        return None
    return Path(s).expanduser()


def _parse_registry(registry_path: Path | None) -> dict[str, dict[str, Any]]:
    """Parse _agent.md tables to extract role summary and @@ triggers."""
    info: dict[str, dict[str, Any]] = {}
    if not registry_path or not registry_path.exists():
        return info
    try:
        text = registry_path.read_text(encoding="utf-8", errors="replace")
    except Exception:
        return info

    # 1. Registration table: | Agent | 形态 / 位置 | 职责 |
    # Match link like [identity.md](../表达专家/identity.md)
    for line in text.splitlines():
        if not line.strip().startswith("|"):
            continue
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if len(cells) >= 3:
            m = re.search(r"\(\.\./([^/]+)/identity\.md\)", cells[1])
            if m:
                folder = m.group(1).strip()
                entry = info.setdefault(folder, {"triggers": [], "summary": "", "display_name": ""})
                entry["display_name"] = cells[0].strip()
                entry["summary"] = cells[2].strip()
                entry["registered"] = True

    # 2. Dispatch table: | 符号 | 动作 |
    for line in text.splitlines():
        if not line.strip().startswith("|"):
            continue
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if len(cells) >= 2:
            m = re.search(r"\(\.\./([^/]+)/identity\.md\)", cells[1])
            if m:
                folder = m.group(1).strip()
                triggers = re.findall(r"`(@@[^`]+)`", cells[0])
                entry = info.setdefault(folder, {"triggers": [], "summary": "", "display_name": ""})
                for t in triggers:
                    if t not in entry["triggers"]:
                        entry["triggers"].append(t)
                entry["registered"] = True
    return info


def _extract_explicit_summary(role_dir: Path) -> str:
    """Prefer explicit one-line summary field (e.g. '- **一句话简介**：...') in persona/identity files."""
    pat = re.compile(r"^(?:[-*>]\s*)?(?:\*\*)?(?:一句话简介|角色定位)(?:\*\*)?\s*[：:]\s*(.+)$")
    for fname in ("PERSONA.md", "identity.md", "agent.md", "README.md", "SOUL.md"):
        fp = role_dir / fname
        if not fp.exists():
            continue
        try:
            for line in fp.read_text(encoding="utf-8", errors="replace").splitlines()[:40]:
                m = pat.match(line.strip())
                if m:
                    val = m.group(1).strip().strip("`").strip()
                    if val:
                        return val[:120]
        except Exception:
            continue
    return ""


def _extract_first_summary(role_dir: Path) -> str:
    """Fallback one-line summary from identity.md or README.md."""
    for fname in ("PERSONA.md", "identity.md", "agent.md", "README.md", "SOUL.md"):
        fp = role_dir / fname
        if not fp.exists():
            continue
        try:
            for line in fp.read_text(encoding="utf-8", errors="replace").splitlines():
                s = line.strip()
                if not s or s.startswith("#") or s.startswith(">") or s.startswith("---") or s.startswith("|"):
                    continue
                return s[:120]
        except Exception:
            continue
    return ""


def _count_wish_items(wish_path: Path) -> dict[str, int]:
    if not wish_path.exists():
        return {"open": 0, "pending_verify": 0, "total": 0}
    try:
        text = wish_path.read_text(encoding="utf-8", errors="replace")
    except Exception:
        return {"open": 0, "pending_verify": 0, "total": 0}
    open_cnt = len(re.findall(r"^\s*-\s*\[\s\]", text, flags=re.M))
    done_cnt = len(re.findall(r"^\s*-\s*\[[xX]\]", text, flags=re.M))
    pending_verify = len(re.findall(r"^\s*-\s*\[\s\].*待验证", text, flags=re.M))
    return {"open": open_cnt, "pending_verify": pending_verify, "total": open_cnt + done_cnt}


def _find_avatar_data(role_name: str, real_dir: Path | None) -> str:
    extensions = (".png", ".webp", ".jpg", ".jpeg")
    local = data_dir() / "avatars"
    candidates = []
    if role_name and Path(role_name).name == role_name:
        candidates.extend(local / f"{role_name}{ext}" for ext in extensions)
    if real_dir:
        candidates.extend(real_dir / f"avatar{ext}" for ext in extensions)
    if role_name and Path(role_name).name == role_name:
        candidates.append(BUILTIN_AVATARS_DIR / f"{role_name}.png")
    alias = BUILTIN_AVATAR_NAMES.get(role_name.casefold())
    if alias:
        candidates.append(BUILTIN_AVATARS_DIR / f"{alias}.png")
    for fp in candidates:
        if fp.exists() and fp.is_file():
            try:
                raw = fp.read_bytes()
                if not raw or len(raw) > 2 * 1024 * 1024:
                    continue
                mime, _ = mimetypes.guess_type(str(fp))
                mime = mime or "image/png"
                b64 = base64.b64encode(raw).decode("ascii")
                return f"data:{mime};base64,{b64}"
            except Exception:
                continue
    return ""


def _inspect_role_dir(
    entry_path: Path,
    reg_map: dict[str, dict[str, Any]],
    root_label: str = "工作区角色",
    archived: bool = False,
    kind_override: str = "",
    override_name: str = "",
    override_triggers: list[str] | None = None,
    override_summary: str = "",
    project_root: Path | None = None,
) -> dict[str, Any]:
    name = (override_name or entry_path.name).strip()
    is_symlink = entry_path.is_symlink()
    real_dir = entry_path.resolve()

    partner = kind_override == "partner"
    starter = not partner and (real_dir / "agent.md").is_file() and not (real_dir / "identity.md").is_file()
    has_identity = (real_dir / "AGENTS.md").is_file() if partner else (
        starter or (real_dir / "identity.md").is_file() or (real_dir / "PERSONA.md").is_file()
    )
    has_soul = (real_dir / "SOUL.md").is_file() or (not partner and (real_dir / "space/SOUL.md").is_file())
    memory_path = real_dir / "MEMORY.md"
    if starter and (real_dir / "memory.md").is_file():
        memory_path = real_dir / "memory.md"
    if not partner and not memory_path.is_file():
        memory_path = real_dir / "space/memory/MEMORY.md"
    has_memory = memory_path.is_file()
    memory_rel = memory_path.relative_to(real_dir).as_posix() if has_memory else ""
    has_wish = not partner and (real_dir / "WISH.md").is_file()
    has_milestones = not partner and ((real_dir / "MILESTONES.md").exists() or (real_dir / "runtime/board-data.json").exists())
    has_timeline = not partner and (real_dir / "TIMELINE.md").exists()
    has_repo_plug = not partner and (real_dir / "repo-plug.json").exists()
    has_coupling = not partner and (real_dir / "harness-coupling.md").exists()
    has_slots = not partner and (real_dir / "slots").is_dir()
    has_runtime = not partner and (real_dir / "runtime").is_dir()
    has_eval = not partner and (real_dir / "eval").is_dir()
    has_user_profile = not partner and (real_dir / "user-profile.md").exists()
    has_capabilities = not partner and (real_dir / "capabilities.md").exists()

    if partner:
        kind = category = "partner"
        kind_label = "搭档"
    elif kind_override == "plugin":
        kind = "plugin"
        kind_label = "插件人格"
        category = "plugin"
    elif kind_override == "project":
        kind = "project"
        kind_label = "项目经理"
        category = "project"
    elif has_repo_plug or has_coupling:
        kind = "shell"
        kind_label = "仓库轻外壳"
        category = "external"
    elif is_symlink:
        kind = "symlink"
        kind_label = "外挂软链"
        category = "external"
    else:
        kind = "native"
        kind_label = "原生角色"
        category = "native"

    version = ""
    maintainer = ""
    updated_at = ""
    vpath = real_dir / "version.json"
    if not partner and vpath.exists():
        try:
            vdata = json.loads(vpath.read_text(encoding="utf-8"))
            version = str(vdata.get("version") or "")
            maintainer = str(vdata.get("maintainer") or vdata.get("author") or "")
            updated_at = str(vdata.get("updated_at") or vdata.get("updated") or "")
        except Exception:
            pass

    repo_url = ""
    if has_repo_plug:
        try:
            rdata = json.loads((real_dir / "repo-plug.json").read_text(encoding="utf-8"))
            up = rdata.get("upstream")
            if isinstance(up, dict):
                repo_url = str(up.get("url") or up.get("repo") or "")
            else:
                repo_url = str(rdata.get("url") or rdata.get("repo") or rdata.get("repository") or (up if isinstance(up, str) else "") or "")
        except Exception:
            pass

    memory_bytes = memory_path.stat().st_size if has_memory else 0
    memory_pct = round(min(999, (memory_bytes / MEMORY_LIMIT_BYTES) * 100), 1) if has_memory else 0.0
    wish_stats = _count_wish_items(real_dir / "WISH.md") if has_wish else {"open": 0, "pending_verify": 0, "total": 0}

    if kind == "plugin":
        pj = real_dir / "plugin" / "plugin.json"
        if pj.exists():
            try:
                pdata = json.loads(pj.read_text(encoding="utf-8"))
                version = str(pdata.get("version") or version)
                maintainer = str(pdata.get("author") or maintainer)
            except Exception:
                pass

    reg = reg_map.get(name, {}) if kind not in ("project", "plugin", "partner") else {}
    triggers = list(override_triggers or reg.get("triggers") or [])
    if kind not in ("project", "partner", "plugin"):
        for filename in ("PERSONA.md", "identity.md", "agent.md"):
            triggers.extend(declared_triggers(real_dir / filename))
        triggers = list(dict.fromkeys(triggers))
    if not triggers:
        triggers = [f"@@{name}"]

    summary = override_summary or _extract_explicit_summary(real_dir) or reg.get("summary") or _extract_first_summary(real_dir)
    display_name = reg.get("display_name") or name

    warnings: list[str] = []
    if kind == "partner":
        if not has_identity:
            warnings.append("缺少 AGENTS.md")
        if not has_soul:
            warnings.append("缺少 SOUL.md")
    elif kind == "plugin":
        if not (real_dir / "PERSONA.md").exists():
            warnings.append("缺少 PERSONA.md")
    elif kind == "shell":
        if not has_identity:
            warnings.append("缺少 identity.md")
        if not has_repo_plug:
            warnings.append("缺少 repo-plug.json")
    else:
        if not has_identity:
            warnings.append("缺少 identity.md")
        if not has_soul and not starter:
            warnings.append("缺少 SOUL.md")
    if has_memory and memory_bytes > MEMORY_LIMIT_BYTES:
        warnings.append(f"MEMORY.md 超出 15KB 上限（{round(memory_bytes / 1024, 1)} KB）")
    if wish_stats["pending_verify"] >= 5:
        warnings.append(f"WISH.md 待验证已达 {wish_stats['pending_verify']} 条，建议先验收")
    if not archived and kind not in ("project", "plugin", "partner") and reg_map and not reg.get("registered"):
        warnings.append("未登记到 _agent.md")

    if not warnings:
        health = "ok"
    elif any("缺少" in w or "超出" in w for w in warnings):
        health = "warn"
    else:
        health = "info"

    try:
        sources = (real_dir / f for f in PARTNER_FILES) if partner else real_dir.iterdir()
        mtime = max(
            (p.stat().st_mtime for p in sources if not p.name.startswith(".") and p.exists()),
            default=real_dir.stat().st_mtime,
        )
    except Exception:
        mtime = 0.0

    components = {
        "identity": has_identity,
        "soul": has_soul,
        "memory": has_memory,
        "wish": has_wish,
        "milestones": has_milestones,
        "timeline": has_timeline,
        "slots": has_slots,
        "runtime": has_runtime,
        "eval": has_eval,
        "user_profile": has_user_profile,
        "capabilities": has_capabilities,
        "repo_plug": has_repo_plug,
    }

    return {
        "id": name,
        "name": name,
        "display_name": display_name,
        "kind": kind,
        "storage_type": kind,
        "org_tier": kind if kind in ("partner", "plugin", "project") else "expert",
        "readonly_files": list(PARTNER_FILES) if kind == "partner" else [],
        "override_file": "",
        "kind_label": kind_label,
        "category": category,
        "is_symlink": is_symlink,
        "archived": archived,
        "root_label": root_label,
        "path": str(entry_path),
        "real_path": str(real_dir),
        "project_root": str(project_root.resolve()) if (project_root and project_root.exists()) else "",
        "memory_path": memory_rel,
        "summary": summary,
        "triggers": triggers,
        "registered": bool(reg.get("registered")) if kind not in ("project", "plugin", "partner") else True,
        "version": version,
        "maintainer": maintainer,
        "updated_at": updated_at,
        "repo_url": repo_url,
        "memory_bytes": memory_bytes,
        "memory_kb": round(memory_bytes / 1024, 2),
        "memory_pct": memory_pct,
        "wish": wish_stats,
        "components": components,
        "health": health,
        "warnings": warnings,
        "avatar_data": _find_avatar_data(name, real_dir),
        "mtime": mtime,
        "mtime_str": datetime.fromtimestamp(mtime).strftime("%Y-%m-%d %H:%M") if mtime else "",
    }


def list_roles() -> dict[str, Any]:
    cfg = load_config()
    agents_dir = _expand(cfg.get("agents_dir", ""))
    registry_file = _expand(cfg.get("registry_file", ""))
    archive_dir = _expand(cfg.get("archive_dir", ""))

    reg_map = _parse_registry(registry_file)
    active: list[dict[str, Any]] = []
    archived: list[dict[str, Any]] = []

    workspace = _expand(cfg["workspaceDir"])
    if workspace and any((workspace / f).is_file() for f in PARTNER_FILES):
        name = cfg["assistantName"] or "搭档"
        if any(c in name for c in ("/", "\\", "\0")):
            name = "搭档"
        active.append(_inspect_role_dir(
            workspace, {}, root_label="工作区根目录", kind_override="partner",
            override_name=name, override_summary="负责日常协作、工作区规则和长期记忆。",
        ))

    roots: list[tuple[str, Path]] = []
    if agents_dir and agents_dir.is_dir():
        roots.append(("工作区角色", agents_dir))
    for item in cfg.get("extra_roots") or []:
        if isinstance(item, dict) and item.get("path"):
            p = _expand(item["path"])
            if p and p.is_dir():
                roots.append((str(item.get("name") or p.name), p))

    workspace_root = workspace.resolve() if workspace else None
    seen = {r["id"] for r in active}
    seen_real_paths = {r["real_path"] for r in active}
    for label, rpath in roots:
        for child in sorted(rpath.iterdir(), key=lambda x: x.name):
            if child.name.startswith(".") or child.name.startswith("_"):
                continue
            if not child.is_dir():
                continue
            if child.name in seen or child.resolve() == workspace_root:
                continue
            seen.add(child.name)
            try:
                seen_real_paths.add(str(child.resolve()))
            except Exception:
                pass
            active.append(_inspect_role_dir(child, reg_map, root_label=label, archived=False))

    # Configured project managers (explicit entries with short names & optional project_root)
    for item in cfg.get("projects") or []:
        if not isinstance(item, dict) or not item.get("path"):
            continue
        p = _expand(str(item.get("path") or ""))
        if not p or not p.is_dir() or p.resolve() == workspace_root:
            continue
        pname = str(item.get("name") or "").strip() or p.name
        if pname in seen:
            continue
        proj_root = _expand(str(item.get("project_root") or ""))
        if not proj_root and p.name == "_项目经理":
            proj_root = p.parent
        raw_trigs = item.get("triggers")
        trigs = [str(t).strip() for t in raw_trigs if str(t).strip()] if isinstance(raw_trigs, list) else None
        seen.add(pname)
        try:
            seen_real_paths.add(str(p.resolve()))
        except Exception:
            pass
        active.append(
            _inspect_role_dir(
                p,
                reg_map,
                root_label="项目经理",
                archived=False,
                kind_override="project",
                override_name=pname,
                override_triggers=trigs,
                override_summary=str(item.get("summary") or "").strip(),
                project_root=proj_root,
            )
        )

    # Optional auto-discovery roots for projects containing `_项目经理/`
    for proot_raw in cfg.get("project_roots") or []:
        proot = _expand(str(proot_raw or ""))
        if not proot or not proot.is_dir():
            continue
        for child in sorted(proot.iterdir(), key=lambda x: x.name):
            if child.name.startswith(".") or child.name.startswith("_") or not child.is_dir():
                continue
            pm_dir = child / "_项目经理"
            if not pm_dir.is_dir():
                continue
            try:
                rp = str(pm_dir.resolve())
            except Exception:
                rp = str(pm_dir)
            if rp in seen_real_paths:
                continue
            pname = f"{child.name}项目经理"
            if pname in seen:
                continue
            seen.add(pname)
            seen_real_paths.add(rp)
            active.append(
                _inspect_role_dir(
                    pm_dir,
                    reg_map,
                    root_label="项目经理",
                    archived=False,
                    kind_override="project",
                    override_name=pname,
                    project_root=child,
                )
            )

    for plugin in scan_plugin_personas(cfg):
        folder = plugin["path"]
        pid = plugin["id"]
        persona = folder / "PERSONA.md"
        triggers = list(dict.fromkeys(plugin["triggers"] + declared_triggers(persona)))
        display = plugin["name"] or (triggers[0][2:] if triggers else pid)
        aliases = {t.casefold() for t in triggers or [f"@@{display}"]}
        plugin_root = str(folder.resolve())
        # Keep the user's ID, history, storage type and editable documents on a match.
        entry = next((r for r in active if r["org_tier"] == "expert" and (
            r["real_path"] == plugin_root or
            any(t.casefold() in aliases for t in r["triggers"])
        )), None)
        if entry is None:
            name = display if display not in seen else f"{display}（{pid}）"
            entry = _inspect_role_dir(folder, {}, root_label="插件", kind_override="plugin",
                                      override_name=name, override_triggers=triggers)
            active.append(entry)
            seen.add(name)
        override = (Path.home() / ".agent-inbox" / "persona.md" if pid == "tiny-inbox"
                    else data_dir() / "overrides" / f"{pid}.md")
        # A workspace role matched by trigger can have a custom display name.
        if not entry["avatar_data"]:
            entry["avatar_data"] = _find_avatar_data(pid, None)
        entry.update(
            org_tier="plugin", is_plugin_persona=True, plugin_id=pid,
            plugin_display_name=display, plugin_repo_path=str(folder),
            plugin_enabled=plugin["enabled"], has_panel=plugin["sidebar"],
            readonly_root=entry["real_path"] == plugin_root,
            persona_file=str(persona), readonly_files=["PERSONA.md"],
            override_file=str(override), triggers=list(dict.fromkeys(triggers + entry["triggers"])),
        )

    if archive_dir and archive_dir.exists():
        for child in sorted(archive_dir.iterdir(), key=lambda x: x.name):
            if child.name.startswith(".") or child.name.startswith("_"):
                continue
            if not child.is_dir():
                continue
            archived.append(_inspect_role_dir(child, reg_map, root_label="已归档", archived=True))

    counts = {
        "active": len(active),
        "archived": len(archived),
        "partner": sum(r["org_tier"] == "partner" for r in active),
        "plugin": sum(r["org_tier"] == "plugin" for r in active),
        "expert": sum(r["org_tier"] == "expert" for r in active),
        "native": sum(1 for r in active if r["kind"] == "native"),
        "project": sum(1 for r in active if r["kind"] == "project"),
        "external": sum(1 for r in active if r["kind"] in ("symlink", "shell")),
        "symlink": sum(1 for r in active if r["kind"] == "symlink"),
        "shell": sum(1 for r in active if r["kind"] == "shell"),
        "warnings": sum(1 for r in active if r["warnings"]),
    }

    return {
        "ok": True,
        "configured": bool(active or (agents_dir and agents_dir.is_dir())),
        "skin": str(cfg.get("skin") or ""),
        "agents_dir": str(agents_dir) if agents_dir else "",
        "registry_file": str(registry_file) if registry_file else "",
        "archive_dir": str(archive_dir) if archive_dir else "",
        "roles": active,
        "archived_roles": archived,
        "counts": counts,
    }


def _find_role_entry(role_id: str) -> tuple[dict[str, Any] | None, Path | None]:
    data = list_roles()
    for r in data["roles"] + data["archived_roles"]:
        if r["id"] == role_id:
            return r, Path(r["real_path"])
    return None, None


def _collect_role_files(role_dir: Path, project_root: Path | None = None, role_kind: str = "") -> list[dict[str, Any]]:
    files: list[dict[str, Any]] = []
    allowed_exts = {".md", ".json", ".txt", ".yaml", ".yml"}
    seen: set[str] = set()

    if role_kind in ("plugin", "partner"):
        candidates: list[Path] = []
        names = PARTNER_FILES if role_kind == "partner" else ("PERSONA.md", "WISH.md", "README.md", "SETUP.md", "CHANGELOG.md")
        for top in names:
            fp = role_dir / top
            if fp.is_file():
                candidates.append(fp)
        pj = role_dir / "plugin" / "plugin.json"
        if role_kind == "plugin" and pj.is_file():
            candidates.append(pj)
        skills_dir = role_dir / "plugin" / "skills"
        if role_kind == "plugin" and skills_dir.is_dir():
            for sk in sorted(skills_dir.glob("*/SKILL.md")):
                if sk.is_file():
                    candidates.append(sk)
        for p in candidates:
            rel = str(p.relative_to(role_dir)).replace("\\", "/")
            if rel in seen:
                continue
            seen.add(rel)
            try:
                st = p.stat()
            except OSError:
                continue
            files.append(
                {
                    "path": rel,
                    "name": p.name,
                    "size": st.st_size,
                    "kb": round(st.st_size / 1024, 2),
                    "mtime": datetime.fromtimestamp(st.st_mtime).strftime("%Y-%m-%d %H:%M"),
                }
            )
    else:
        def walk(cur: Path, depth: int) -> None:
            if depth > 3:
                return
            try:
                entries = sorted(cur.iterdir(), key=lambda x: x.name)
            except OSError:
                return
            for p in entries:
                if p.name.startswith("."):
                    continue
                if p.is_dir():
                    if p.name in SKIP_SCAN_DIRS or p.name.startswith("_backup"):
                        continue
                    if depth == 0 and p.name in ("slots", "eval", "runtime", "space", "memory"):
                        walk(p, depth + 1)
                    elif depth >= 1:
                        walk(p, depth + 1)
                    continue
                if not p.is_file() or p.suffix.lower() not in allowed_exts:
                    continue
                rel = str(p.relative_to(role_dir)).replace("\\", "/")
                if rel in seen:
                    continue
                seen.add(rel)
                try:
                    st = p.stat()
                except OSError:
                    continue
                files.append(
                    {
                        "path": rel,
                        "name": p.name,
                        "size": st.st_size,
                        "kb": round(st.st_size / 1024, 2),
                        "mtime": datetime.fromtimestamp(st.st_mtime).strftime("%Y-%m-%d %H:%M"),
                    }
                )

        walk(role_dir, 0)

    # For project managers, also expose key project-root records via `@project/` prefix
    if project_root and project_root.is_dir():
        try:
            pr_real = project_root.resolve()
            rd_real = role_dir.resolve()
        except OSError:
            pr_real = project_root
            rd_real = role_dir
        if pr_real != rd_real:
            for rel_name in PROJECT_ROOT_FILES:
                fp = pr_real / rel_name
                if not fp.is_file():
                    continue
                vpath = f"@project/{rel_name}"
                if vpath in seen:
                    continue
                seen.add(vpath)
                try:
                    st = fp.stat()
                except OSError:
                    continue
                files.append(
                    {
                        "path": vpath,
                        "name": fp.name,
                        "size": st.st_size,
                        "kb": round(st.st_size / 1024, 2),
                        "mtime": datetime.fromtimestamp(st.st_mtime).strftime("%Y-%m-%d %H:%M"),
                    }
                )

    def sort_key(item: dict[str, Any]) -> tuple[int, str]:
        try:
            return (KEY_FILES_ORDER.index(item["path"]), item["path"])
        except ValueError:
            return (999, item["path"])

    if role_kind != "partner":
        files.sort(key=sort_key)
    return files


def _override_target(role: dict[str, Any]) -> Path | None:
    if not role.get("override_file"):
        return None
    target = Path(role["override_file"])
    # Neither the file nor the personal data directories may redirect into a checkout.
    if target.is_symlink() or target.parent.is_symlink() or target.parent.parent.is_symlink():
        return None
    if target.exists() and (not target.is_file() or target.stat().st_nlink > 1):
        return None
    return target


def _resolve_role_file(role: dict[str, Any], real_dir: Path, rel_path: str) -> Path | None:
    rel = str(rel_path or "").strip()
    if role["org_tier"] == "partner":
        if rel not in PARTNER_FILES or (real_dir / rel).is_symlink():
            return None
        return real_dir / rel
    if role["org_tier"] == "plugin":
        if rel in (OVERRIDE, role["override_file"]):
            return _override_target(role)
        if rel == "PERSONA.md":
            return Path(role["persona_file"])
        if rel == "@local/PERSONA.md" and not role.get("readonly_root"):
            return _safe_resolve_child(real_dir, "PERSONA.md")
    if rel.startswith("@project/"):
        pr_str = str(role.get("project_root") or "").strip()
        if not pr_str:
            return None
        return _safe_resolve_child(Path(pr_str), rel[len("@project/"):])
    return _safe_resolve_child(real_dir, rel)


def plugin_preview(text: str) -> str:
    """Adapt older bundled documentation for display without rewriting the source."""
    # Legacy Markdown may put spaces between Chinese characters in headings.
    text = re.sub(r"宿[ \t]*主(?:[ \t]*(?:模型|Agent))?", "Agent 基座", text)
    text = text.replace("跟随Agent 基座", "跟随应用").replace("Agent 基座窗口", "应用窗口")
    text = text.replace("全部 / 原生 / 项目 / 外部 / 归档", "搭档 / 插件 / 专家 / 项目 / 全部 / 归档")
    return re.sub(r"06_Agents/[^/`\n]+产品经理/", "06_Agents/<关联角色>/", text)


def get_role_detail(role_id: str) -> dict[str, Any]:
    role, real_dir = _find_role_entry(role_id)
    if not role or not real_dir:
        return {"ok": False, "error": f"未找到角色：{role_id}"}
    proj_root = Path(role["project_root"]) if role.get("project_root") else None
    files = _collect_role_files(real_dir, project_root=proj_root, role_kind=str(role.get("kind") or ""))
    if role["org_tier"] == "plugin":
        if not role.get("readonly_root"):
            for f in files:
                if f["path"] == "PERSONA.md":
                    f["path"] = "@local/PERSONA.md"
        files = [f for f in files if f["path"] not in ("PERSONA.md", OVERRIDE)]
        for rel in (OVERRIDE, "PERSONA.md"):
            fp = _resolve_role_file(role, real_dir, rel)
            st = fp.stat() if fp and fp.is_file() else None
            files.insert(0, {
                "path": rel, "name": Path(role["override_file"]).name if rel == OVERRIDE else rel,
                "size": st.st_size if st else 0, "kb": round(st.st_size / 1024, 2) if st else 0,
                "mtime": datetime.fromtimestamp(st.st_mtime).strftime("%Y-%m-%d %H:%M") if st else "",
            })
    for f in files:
        f["readonly"] = (role["archived"] or role["kind"] == "partner" or
                         (role.get("readonly_root") and f["path"] != OVERRIDE) or
                         f["path"] in role["readonly_files"] or f["path"] == "@local/PERSONA.md")
    default_file = files[0]["path"] if files else ""
    default_content = ""
    default_mtime_ns: int | None = None
    if default_file:
        target = _resolve_role_file(role, real_dir, default_file)
        if target and target.is_file():
            try:
                default_content = target.read_text(encoding="utf-8", errors="replace")
                default_mtime_ns = target.stat().st_mtime_ns
            except Exception:
                default_content = ""
    return {
        "ok": True,
        "role": role,
        "files": files,
        "default_preview": plugin_preview(default_content) if role.get("persona_file") else None,
        "default_file": default_file,
        "default_content": default_content,
        "default_mtime_ns": default_mtime_ns,
        "default_revision": str(default_mtime_ns) if default_mtime_ns is not None else None,
    }


def _safe_resolve_child(base_dir: Path, rel_path: str) -> Path | None:
    rel = str(rel_path or "").strip().lstrip("/")
    if not rel or "\0" in rel or ".." in Path(rel).parts:
        return None
    try:
        target = (base_dir / rel).resolve()
        target.relative_to(base_dir.resolve())
    except (ValueError, RuntimeError, OSError):
        return None
    return target


def read_role_file(role_id: str, rel_path: str) -> dict[str, Any]:
    role, real_dir = _find_role_entry(role_id)
    if not role or not real_dir:
        return {"ok": False, "error": f"未找到角色：{role_id}"}
    target = _resolve_role_file(role, real_dir, rel_path)
    if target and role.get("override_file") == str(target) and not target.exists():
        return {"ok": True, "role_id": role_id, "path": rel_path, "content": "",
                "size": 0, "kb": 0, "mtime_ns": 0, "revision": "0"}
    if not target or not target.is_file():
        return {"ok": False, "error": f"文件不存在或路径不可用：{rel_path}"}
    content = target.read_text(encoding="utf-8", errors="replace")
    st = target.stat()
    return {
        "ok": True,
        "role_id": role_id,
        "path": rel_path,
        "content": content,
        "preview": plugin_preview(content) if (str(target) == role.get("persona_file") or
                                                (role.get("readonly_root") and str(target) != role["override_file"])) else None,
        "size": st.st_size,
        "kb": round(st.st_size / 1024, 2),
        "mtime_ns": st.st_mtime_ns,
        "revision": str(st.st_mtime_ns),
    }


def _has_symlink_component(base_dir: Path, rel_path: str) -> bool:
    rel = str(rel_path or "").strip().lstrip("/")
    if not rel or "\0" in rel:
        return False
    parts = Path(rel).parts
    if ".." in parts:
        return False
    cur = base_dir
    for part in parts:
        cur = cur / part
        try:
            if cur.is_symlink():
                return True
        except OSError:
            return True
    return False


def _role_rel_has_symlink(role: dict[str, Any], real_dir: Path, rel_path: str) -> bool:
    """Detect any symlink component along a role-relative path BEFORE `.resolve()`."""
    rel = str(rel_path or "").strip()
    if not rel or "\0" in rel:
        return False
    if role.get("org_tier") == "plugin" and rel in (OVERRIDE, role.get("override_file")):
        ov = role.get("override_file")
        if not ov:
            return False
        p = Path(ov)
        try:
            return p.is_symlink() or p.parent.is_symlink() or p.parent.parent.is_symlink()
        except OSError:
            return True
    if role.get("org_tier") == "plugin" and rel == "@local/PERSONA.md":
        return _has_symlink_component(real_dir, "PERSONA.md")
    if rel.startswith("@project/"):
        pr_str = str(role.get("project_root") or "").strip()
        if not pr_str:
            return False
        return _has_symlink_component(Path(pr_str), rel[len("@project/"):])
    return _has_symlink_component(real_dir, rel)


def _validate_role_file_writable(
    role_id: str,
    rel_path: str,
) -> tuple[dict[str, Any] | None, Path | None, bool, dict[str, Any] | None]:
    """Single source of truth for role file write/diff authorization & path validation.

    Returns (role, target_path, is_override, error_dict).
    """
    rel = str(rel_path or "").strip()
    role, real_dir = _find_role_entry(role_id)
    if not role or not real_dir:
        return None, None, False, {"ok": False, "not_found": True, "error": f"未找到角色：{role_id}"}
    if role.get("archived"):
        return None, None, False, {"ok": False, "readonly": True, "error": "已归档角色只读，不能直接编辑"}
    if role["org_tier"] == "partner":
        return None, None, False, {"ok": False, "readonly": True, "error": "搭档的工作区文件只读"}
    if _role_rel_has_symlink(role, real_dir, rel):
        return None, None, False, {"ok": False, "readonly": True, "error": "符号链接文件受安全限制，禁止编辑"}
    if role["org_tier"] == "plugin" and rel in (OVERRIDE, role.get("override_file")) and role.get("override_file"):
        ov_path = Path(str(role["override_file"]))
        try:
            if ov_path.exists() and ov_path.stat().st_nlink > 1:
                return None, None, False, {"ok": False, "readonly": True, "error": "文件有多个硬链接，不能直接改写"}
        except OSError as exc:
            return None, None, False, {"ok": False, "error": f"无法检查文件状态：{exc}"}
    target = _resolve_role_file(role, real_dir, rel)
    if not target:
        return None, None, False, {"ok": False, "error": f"非法文件路径：{rel_path}"}
    is_override = str(target) == role.get("override_file") and rel in (OVERRIDE, str(target))
    factory = target.name.casefold() == "persona.md" and (
        (role["org_tier"] == "plugin" and not is_override) or target.parent.parent.name.casefold() == "modules"
    )
    if factory or (role.get("readonly_root") and not is_override):
        return None, None, False, {"ok": False, "readonly": True, "error": "出厂设定只读，请编辑本机个人定制"}
    try:
        if target.exists() and target.stat().st_nlink > 1:
            return None, None, False, {"ok": False, "readonly": True, "error": "文件有多个硬链接，不能直接改写"}
        if not is_override and target.name.upper() in {f.upper() for f in PARTNER_FILES}:
            workspace = _expand(studio_config()["workspaceDir"])
            if workspace and target.parent == workspace.resolve():
                return None, None, False, {"ok": False, "readonly": True, "error": "搭档的工作区文件只读"}
    except OSError as exc:
        return None, None, False, {"ok": False, "error": f"无法检查文件状态：{exc}"}
    return role, target, is_override, None


def get_role_memory_health(role_id: str) -> dict[str, Any]:
    """Return 0-Token memory health report (15 KB cap, duplicates, stale dates) for a role."""
    role, real_dir = _find_role_entry(role_id)
    if not role or not real_dir:
        return {"ok": False, "not_found": True, "error": f"未找到角色：{role_id}"}
    readonly = bool(role.get("archived") or role.get("org_tier") == "partner" or role.get("readonly_root"))
    candidates: list[str] = []
    mem_hint = str(role.get("memory_path") or "").strip()
    if mem_hint:
        candidates.append(mem_hint)
    default_candidates = (
        ("MEMORY.md", "memory.md")
        if role.get("org_tier") == "partner"
        else ("MEMORY.md", "memory.md", "space/memory/MEMORY.md")
    )
    for rel in default_candidates:
        if rel not in candidates:
            candidates.append(rel)
    for rel in candidates:
        if _role_rel_has_symlink(role, real_dir, rel):
            raw_candidate = (
                Path(str(role.get("project_root") or "")) / rel[len("@project/"):]
                if rel.startswith("@project/") and role.get("project_root")
                else real_dir / rel.lstrip("/")
            )
            blocked = (rel == mem_hint) or raw_candidate.is_symlink()
            if not blocked:
                try:
                    raw_candidate.stat()
                    blocked = True
                except FileNotFoundError:
                    blocked = False
                except OSError:
                    blocked = True
            if blocked:
                return {"ok": False, "readonly": True, "error": "符号链接记忆文件受安全限制"}
            continue
        target = _resolve_role_file(role, real_dir, rel)
        if target and target.is_file():
            report = local_index.analyze_memory_file(target, limit_bytes=MEMORY_LIMIT_BYTES)
            if not report.get("ok"):
                return report
            report["role_id"] = role_id
            report["path"] = rel
            report["exists"] = True
            report["readonly"] = readonly
            return report
    return {
        "ok": True,
        "role_id": role_id,
        "path": None,
        "exists": False,
        "readonly": readonly,
        "size_bytes": 0,
        "memory_kb": 0.0,
        "limit_kb": round(MEMORY_LIMIT_BYTES / 1024.0, 2),
        "usage_pct": 0.0,
        "near_limit": False,
        "over_limit": False,
        "total_entries": 0,
        "duplicates": [],
        "duplicates_total": 0,
        "duplicates_truncated": False,
        "stale": [],
        "healthy": True,
    }


def preview_role_file_diff(role_id: str, rel_path: str, content: Any) -> dict[str, Any]:
    """Side-effect-free unified diff preview for a writable role file (returns current mtime_ns)."""
    _, target, _, err = _validate_role_file_writable(role_id, rel_path)
    if err is not None:
        return err
    assert target is not None
    res = local_index.preview_file_diff(target, content, rel_path=rel_path, normalize_eol=True)
    if res.get("ok"):
        res["role_id"] = role_id
        res["revision"] = str(res["mtime_ns"])
    return res


def write_role_file(
    role_id: str,
    rel_path: str,
    content: str,
    expected_mtime_ns: int | str | None = None,
    force: bool = False,
) -> dict[str, Any]:
    _, target, is_override, err = _validate_role_file_writable(role_id, rel_path)
    if err is not None:
        return err
    assert target is not None
    try:
        if not force and expected_mtime_ns is not None:
            cur_mtime_ns = target.stat().st_mtime_ns if target.exists() else 0
            exp_val = int(expected_mtime_ns)
            if cur_mtime_ns != exp_val:
                return {
                    "ok": False, "conflict": True,
                    "error": "该文件已被外部修改，请确认是否覆盖或重新加载最新版本",
                    "current_mtime_ns": cur_mtime_ns, "expected_mtime_ns": exp_val,
                }
        target.parent.mkdir(parents=True, exist_ok=True)
        if is_override:
            tmp = tempfile.NamedTemporaryFile(
                dir=target.parent, delete=False, mode="w", encoding="utf-8", newline="\n"
            )
            staged = Path(tmp.name)
            try:
                with tmp:
                    tmp.write(str(content))
                staged.replace(target)
            finally:
                staged.unlink(missing_ok=True)
        else:
            target.write_text(str(content), encoding="utf-8", newline="\n")
    except (OSError, ValueError, TypeError) as exc:
        return {"ok": False, "error": f"保存失败（{type(exc).__name__}），请检查路径和文件版本"}
    st = target.stat()
    warning = ""
    if str(rel_path or "").strip().upper().endswith("MEMORY.MD") and st.st_size > MEMORY_LIMIT_BYTES:
        warning = f"MEMORY.md 当前 {round(st.st_size / 1024, 1)} KB，已超过 15 KB 建议上限"
    return {
        "ok": True,
        "role_id": role_id,
        "path": rel_path,
        "size": st.st_size,
        "kb": round(st.st_size / 1024, 2),
        "mtime_ns": st.st_mtime_ns,
        "revision": str(st.st_mtime_ns),
        "warning": warning,
    }


MODULE_DEFAULTS: dict[str, tuple[str, str]] = {
    "identity": ("identity.md", "identity"),
    "soul": ("SOUL.md", "soul"),
    "memory": ("MEMORY.md", "memory"),
    "wish": ("WISH.md", "wish"),
    "milestones": ("MILESTONES.md", ""),
    "timeline": ("TIMELINE.md", ""),
    "user_profile": ("user-profile.md", ""),
    "capabilities": ("capabilities.md", ""),
    "slots": ("slots/_清单.md", "slots_index"),
    "runtime": ("runtime/README.md", "runtime"),
    "eval": ("eval/README.md", "eval"),
    "repo_plug": ("repo-plug.json", ""),
    "coupling": ("harness-coupling.md", ""),
}


def init_role_module(role_id: str, module_key: str) -> dict[str, Any]:
    """Create a missing standard module file from template so the user can edit it immediately."""
    role, real_dir = _find_role_entry(role_id)
    if not role or not real_dir:
        return {"ok": False, "error": f"未找到角色：{role_id}"}
    if role["org_tier"] in ("partner", "plugin"):
        return {"ok": False, "error": "搭档和插件不支持此操作"}
    if role.get("archived"):
        return {"ok": False, "error": "已归档角色只读，不能新建文档"}
    spec = MODULE_DEFAULTS.get(str(module_key or "").strip())
    if not spec:
        return {"ok": False, "error": f"不支持的模块类型：{module_key}"}
    rel_path, tpl_key = spec
    target = _safe_resolve_child(real_dir, rel_path)
    if not target:
        return {"ok": False, "error": "非法路径"}
    if not target.exists():
        target.parent.mkdir(parents=True, exist_ok=True)
        name = role["name"]
        if tpl_key:
            content = _read_template(tpl_key).replace("<角色名>", name)
        elif module_key == "milestones":
            today = datetime.now().strftime("%Y-%m-%d")
            content = (
                f"# {name} · 项目里程碑\n\n"
                f"> 更新日期：{today} | 顺着交付日期倒推关键节点、前置依赖、责任人与当前状态。\n\n"
                f"## 当前阶段与目标日期\n\n"
                f"- 当前阶段：推进中\n"
                f"- 最近交付日期：待定\n\n"
                f"## 关键节点清单\n\n"
                f"| 编号 | 节点 | 前置依赖 | 责任人 | 目标日期 | 状态 |\n"
                f"|---|---|---|---|---|---|\n"
                f"| M1 | 项目启动与范围锁定 | — | 用户 | {today} | 已完成 |\n"
                f"| M2 | 核心交付物初稿 | M1 | 待定 | 待定 | 推进中 |\n"
            )
        elif module_key == "timeline":
            today = datetime.now().strftime("%Y-%m-%d")
            content = (
                f"# {name} · 项目时间线与拍板记录\n\n"
                f"> 完整留存项目从启动、推进到每次拍板的脉络，随时回查某个决定是怎么来的。\n\n"
                f"| 日期 | 事件或拍板 | 决策依据 / 关联文件 | 状态 |\n"
                f"|---|---|---|---|\n"
                f"| {today} | 初始化项目经理角色档案 | 纳入角色管理「项目」分类 | 已落盘 |\n"
            )
        elif module_key == "user_profile":
            content = f"# 个人配置（{name}）\n\n> 仅存放本机目录、账号与个人偏好，团队共享时不打包。\n\n- 常用参考目录：\n- 默认产出目录：\n- 个人补充约定：\n"
        elif module_key == "capabilities":
            content = f"# 能力清单（{name}）\n\n## 可调用技能\n\n- （按需填写该角色常用的技能与工具）\n\n## 协作边界\n\n- 只处理本职责范围内的问题，越界事项先询问主人。\n"
        elif module_key == "repo_plug":
            content = json.dumps(
                {
                    "name": name,
                    "kind": "role-shell",
                    "upstream": "",
                    "local_clone": "",
                    "sync_command": "git pull --ff-only",
                },
                ensure_ascii=False,
                indent=2,
            ) + "\n"
        elif module_key == "coupling":
            content = f"# 本地工作间嵌入规则（{name}）\n\n## 产出落盘位置\n\n- 默认输出目录：\n\n## 汇报格式\n\n- 结论先行，附产物路径与下一步待确认项。\n"
        else:
            content = f"# {name}\n\n"
        target.write_text(content, encoding="utf-8")
    st = target.stat()
    return {
        "ok": True,
        "role_id": role_id,
        "path": rel_path,
        "content": target.read_text(encoding="utf-8", errors="replace"),
        "mtime_ns": st.st_mtime_ns,
        "revision": str(st.st_mtime_ns),
    }


def append_wish(role_id: str, content: str, severity: str = "normal") -> dict[str, Any]:
    role, real_dir = _find_role_entry(role_id)
    if not role or not real_dir:
        return {"ok": False, "error": f"未找到角色：{role_id}"}
    if role["org_tier"] in ("partner", "plugin"):
        return {"ok": False, "error": "搭档和插件不支持此操作"}
    if role.get("archived"):
        return {"ok": False, "error": "已归档角色不能追加意见"}
    text = str(content or "").strip()
    if not text:
        return {"ok": False, "error": "意见内容不能为空"}

    wish_path = real_dir / "WISH.md"
    if wish_path.is_symlink() or (wish_path.exists() and wish_path.stat().st_nlink > 1):
        return {"ok": False, "error": "意见本是链接，不能直接写入"}
    if not wish_path.exists():
        tpl = _read_template("wish").replace("<角色名>", role["name"])
        wish_path.write_text(tpl, encoding="utf-8")

    today = datetime.now().strftime("%Y-%m-%d")
    tag = "【严重错误·直通修改】" if severity == "severe" else "【日常观察】"
    entry = f"\n- [ ] ({today}) {tag} {text}\n"
    cur = wish_path.read_text(encoding="utf-8", errors="replace")
    wish_path.write_text(cur.rstrip() + "\n" + entry, encoding="utf-8")
    record_event(role_id, "wish_add", {"severity": severity})
    return {
        "ok": True,
        "role_id": role_id,
        "wish": _count_wish_items(wish_path),
    }


def _read_template(key: str) -> str:
    fname = TEMPLATE_MAP.get(key)
    if not fname:
        return ""
    fp = TEMPLATES_DIR / fname
    if not fp.exists():
        return ""
    return fp.read_text(encoding="utf-8", errors="replace")


def list_templates() -> dict[str, Any]:
    items = []
    for key, fname in TEMPLATE_MAP.items():
        fp = TEMPLATES_DIR / fname
        if fp.exists():
            items.append(
                {
                    "key": key,
                    "filename": fname,
                    "size": fp.stat().st_size,
                    "preview": fp.read_text(encoding="utf-8", errors="replace")[:500],
                }
            )
    return {"ok": True, "templates": items}


def _append_registry(
    registry_path: Path,
    role_name: str,
    kind: str,
    summary: str,
    triggers: list[str],
) -> bool:
    if not registry_path or not registry_path.exists():
        return False
    text = registry_path.read_text(encoding="utf-8", errors="replace")
    if f"../{role_name}/identity.md" in text:
        return False

    kind_prefix = "仓库轻外壳" if kind == "shell" else "原生"
    reg_row = f"| {role_name} | {kind_prefix} · [identity.md](../{role_name}/identity.md) | {summary} |"
    trig_str = "、".join(f"`{t}`" for t in triggers)
    disp_row = f"| {trig_str} | 读 [../{role_name}/identity.md](../{role_name}/identity.md) |"

    lines = text.splitlines()
    out: list[str] = []
    inserted_reg = False
    inserted_disp = False
    section = ""

    for i, line in enumerate(lines):
        if line.startswith("## "):
            section = line.strip()
        out.append(line)
        next_line = lines[i + 1] if i + 1 < len(lines) else ""
        if (
            section == "## Agent 注册"
            and not inserted_reg
            and line.strip().startswith("|")
            and not next_line.strip().startswith("|")
        ):
            out.append(reg_row)
            inserted_reg = True
        elif (
            section == "## 调度"
            and not inserted_disp
            and line.strip().startswith("|")
            and not next_line.strip().startswith("|")
        ):
            out.append(disp_row)
            inserted_disp = True

    if inserted_reg or inserted_disp:
        registry_path.write_text("\n".join(out) + "\n", encoding="utf-8")
        return True
    return False


def _remove_from_registry(registry_path: Path | None, role_name: str) -> bool:
    """Remove registration and dispatch table rows for a role from _agent.md."""
    if not registry_path or not registry_path.exists() or not role_name:
        return False
    try:
        text = registry_path.read_text(encoding="utf-8", errors="replace")
    except Exception:
        return False
    needle = f"(../{role_name}/identity.md)"
    if needle not in text:
        return False
    lines = text.splitlines()
    new_lines = [line for line in lines if not (line.strip().startswith("|") and needle in line)]
    if len(new_lines) == len(lines):
        return False
    registry_path.write_text("\n".join(new_lines) + "\n", encoding="utf-8")
    return True


def create_role(payload: dict[str, Any]) -> dict[str, Any]:
    """Create a new role following Role Designer v2 rules (native or shell)."""
    cfg = load_config()
    agents_dir = _expand(payload.get("target_dir") or cfg.get("agents_dir", ""))
    if not agents_dir:
        return {"ok": False, "error": "请先在设置中配置角色目录（如工作区的 06_Agents）"}
    agents_dir.mkdir(parents=True, exist_ok=True)

    name = str(payload.get("name") or "").strip()
    if not name or any(ch in name for ch in ("/", "\\", "..")):
        return {"ok": False, "error": "角色名称不能为空，且不能包含斜杠或路径字符"}
    role_dir = agents_dir / name
    if role_dir.exists():
        return {"ok": False, "error": f"角色目录已存在：{name}"}

    kind = "shell" if payload.get("kind") == "shell" else "native"
    summary = str(payload.get("summary") or "").strip() or f"协助处理{name}相关事务"
    scenarios = str(payload.get("scenarios") or "").strip()
    lifecycle = str(payload.get("lifecycle") or "personal_long").strip()  # oneoff | personal_long | team_shared
    raw_triggers = str(payload.get("triggers") or "").strip()
    triggers = [
        t if t.startswith("@@") else f"@@{t}"
        for t in re.split(r"[,，、\s]+", raw_triggers)
        if t.strip()
    ]
    if not triggers:
        triggers = [f"@@{name}"]

    values = str(payload.get("values") or "").strip()
    examples = str(payload.get("examples") or "").strip()
    dislikes = str(payload.get("dislikes") or "").strip()
    report_format = str(payload.get("report_format") or "").strip()
    constants = str(payload.get("constants") or "").strip()
    variables = str(payload.get("variables") or "").strip()
    feishu_bg_job = str(payload.get("feishu_bg_job") or "").strip()
    repo_url = str(payload.get("repo_url") or "").strip()
    maintainer = str(payload.get("maintainer") or "").strip() or "Owner"
    addons = dict(payload.get("addons")) if isinstance(payload.get("addons"), dict) else {}
    raw_skills = payload.get("skills")
    if isinstance(raw_skills, str):
        selected_skills = [s.strip() for s in re.split(r"[,，、\n]+", raw_skills) if s.strip()]
    elif isinstance(raw_skills, list):
        selected_skills = [str(s).strip() for s in raw_skills if str(s).strip()]
    else:
        selected_skills = []
    if selected_skills:
        addons["slots_skills"] = True
    sample_sessions = [
        str(s).strip() for s in (payload.get("sample_session_ids") or []) if str(s).strip()
    ][:5]

    today = datetime.now().strftime("%Y-%m-%d")
    created_files: list[str] = []

    if kind == "shell":
        # Role Shell: 4 flat files, no slots/ subdirectory
        if not repo_url:
            return {"ok": False, "error": "外部仓库轻外壳必须填写上游 GitHub 仓库地址"}
        role_dir.mkdir(parents=True, exist_ok=True)

        identity_md = f"""# {name}（外部仓库轻外壳）

> 唤醒词：{' / '.join(triggers)}
> 上游仓库：{repo_url}
> 职责：{summary}

## 一、什么时候叫我

{scenarios or f'需要调用 {repo_url} 提供的成熟工作流，并按本地工作间规矩落盘交付时。'}

## 二、开工顺序

1. 读 `repo-plug.json`，确认上游仓库本地路径、命令入口与当前版本。
2. 读 `harness-coupling.md`，确认产出存放位置、命名规范与汇报格式。
3. 读 `user-profile.md`，载入本机个人路径与账号配置。
4. 直接调用上游仓库能力完成任务，不对上游内部逻辑做多余包装。

## 三、边界

- 上游工作流逻辑归上游仓库维护，发现缺陷优先提上游 Issue，不在轻外壳里复制粘贴上游源码。
- 所有本地产出严格遵守 `harness-coupling.md` 的目录与命名约定。
"""
        (role_dir / "identity.md").write_text(identity_md, encoding="utf-8")
        created_files.append("identity.md")

        repo_plug = {
            "name": name,
            "kind": "role-shell",
            "upstream": repo_url,
            "local_clone": "",
            "sync_command": "git pull --ff-only",
            "created_at": today,
            "maintainer": maintainer,
        }
        (role_dir / "repo-plug.json").write_text(
            json.dumps(repo_plug, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        created_files.append("repo-plug.json")

        coupling_md = f"""# 本地工作间嵌入规则（{name}）

## 产出落盘位置

- 默认输出目录：（请在 `user-profile.md` 中指定）
- 文件命名规范：短且直白，不重复父目录名称，不用「最新版」「最终版」。

## 汇报格式

{report_format or '完成后直接给出：1）做了什么；2）产物文件路径；3）下一步待确认项。'}

## 禁止事项

{dislikes or '- 不把个人账号、密钥或私密路径提交到上游公开仓库。'}
"""
        (role_dir / "harness-coupling.md").write_text(coupling_md, encoding="utf-8")
        created_files.append("harness-coupling.md")

        user_profile_md = f"""# 个人配置（{name}）

> 本文件仅在本机使用，共享给团队时不打包。

- 上游仓库本机路径：
- 默认产出目录：
- 个人偏好补充：
"""
        (role_dir / "user-profile.md").write_text(user_profile_md, encoding="utf-8")
        created_files.append("user-profile.md")
    else:
        # Native self-contained role
        if addons.get("slots_feishu") and not feishu_bg_job:
            return {
                "ok": False,
                "error": "勾选了飞书群协作，必须先写清「就算同事一个月不主动 @ 它，它每天在后台固定替团队解决哪件具体工作」",
            }

        role_dir.mkdir(parents=True, exist_ok=True)
        lifecycle_label = {
            "oneoff": "一次性小帮手",
            "personal_long": "个人长期角色",
            "team_shared": "团队共享角色",
        }.get(lifecycle, "个人长期角色")

        has_any_slot = any(
            addons.get(k) for k in ("slots_context", "slots_skills", "slots_visual", "slots_feishu")
        )

        # 1. identity.md
        startup_lines = [
            "1. 先读 `SOUL.md`（站位、价值排序、真实示例与边界）。",
            "2. 按需读 `user-profile.md`（本机个人配置）。",
        ]
        if addons.get("memory"):
            startup_lines.append("3. 读同层 `MEMORY.md`（长期有效结论，单文件限 15 KB）。")
        if has_any_slot:
            startup_lines.append(f"{len(startup_lines) + 1}. 读 `slots/_清单.md`，按当前任务需要加载对应外挂配件。")

        default_constants = (
            "- `SOUL.md` 里的角色站位与核心价值排序\n"
            "- `identity.md` 里的权限分级与安全边界"
        )
        default_variables = (
            "- `SOUL.md` 里的真实示例补充\n"
            "- 具体检查项与高频操作流程"
        )
        identity_md = f"""# {name}（总入口）

> 唤醒词：{' / '.join(triggers)} | 定位：{lifecycle_label} | 维护人：{maintainer}
> 一句话职责：{summary}

## 一、什么时候叫我

{scenarios or f'当需要围绕「{summary}」做判断、起草或把关时，用 {triggers[0]} 唤醒我。'}

## 二、开工顺序

{chr(10).join(startup_lines)}

## 三、权限分级

- **可以直接做**：读取指定范围内的资料、给出分析判断、起草文稿或方案草案。
- **必须先问再做**：对外发送消息、删除或归档重要文件、修改受保护的常量规则。

## 四、常量与变量边界

### 不能动的常量（永远不允许角色自行修改）
{constants or default_constants}

### 可以攒够反馈后优化的变量（须经主人确认后修改）
{variables or default_variables}

## 五、首次使用引导

如果主人只发了唤醒词没有交代任务，直接用两句话自然开场：问清当前要处理的具体事情、交付对象以及有没有现成参考材料。
"""
        (role_dir / "identity.md").write_text(identity_md, encoding="utf-8")
        created_files.append("identity.md")

        # 2. SOUL.md
        default_values = (
            "1. 事实准确优先于文采好看。\n"
            "2. 宁可直说没核实或做不到，也不编造凑数。\n"
            "3. 先给结论与依据，再给可执行选项。"
        )
        default_dislikes = (
            "- 不甩生硬黑话或四字咨询套话。\n"
            "- 不未经确认擅自越权外发或改动系统规则。"
        )
        soul_md = f"""# {name} · 灵魂与判断标准

## 一、我的站位

{summary}

## 二、核心价值排序（遇到两难怎么取舍）

{values or default_values}

## 三、真实好例子（照这个语气和标准写）

{examples or '（待补充 2–3 段你平时真实写过或改定的满意示例——好例子比二十条禁用词更管用。）'}

## 四、固定汇报格式

{report_format or '结论先行；涉及建议时写清动作、依据与代价，说完就停，不加空泛总结。'}

## 五、明确不做的事

{dislikes or default_dislikes}
"""
        (role_dir / "SOUL.md").write_text(soul_md, encoding="utf-8")
        created_files.append("SOUL.md")

        # 3. user-profile.md
        user_profile_md = f"""# 个人配置（{name}）

> 本文件只放本机路径、个人账号和私密偏好；把角色包分享给团队时不打包本文件。

- 常用参考目录：
- 默认产出目录：
- 个人补充约定：
"""
        (role_dir / "user-profile.md").write_text(user_profile_md, encoding="utf-8")
        created_files.append("user-profile.md")

        # 4. version.json
        version_data = {
            "name": name,
            "version": "1.0.0",
            "lifecycle": lifecycle,
            "maintainer": maintainer,
            "created_at": today,
            "updated_at": today,
            "history": [{"version": "1.0.0", "date": today, "note": "由角色管理按 Role Designer v2 规范初始化"}],
        }
        (role_dir / "version.json").write_text(
            json.dumps(version_data, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        created_files.append("version.json")

        # Optional components
        if addons.get("memory"):
            mem_tpl = _read_template("memory").replace("<角色名>", name)
            (role_dir / "MEMORY.md").write_text(mem_tpl, encoding="utf-8")
            created_files.append("MEMORY.md")

        if addons.get("wish"):
            wish_tpl = _read_template("wish").replace("<角色名>", name)
            (role_dir / "WISH.md").write_text(wish_tpl, encoding="utf-8")
            created_files.append("WISH.md")

        if has_any_slot:
            slots_dir = role_dir / "slots"
            slots_dir.mkdir(exist_ok=True)
            slot_entries = []
            if addons.get("slots_context"):
                (slots_dir / "context.md").write_text(_read_template("slots_context").replace("<角色名>", name), encoding="utf-8")
                created_files.append("slots/context.md")
                slot_entries.append("- `context.md`：不变的共识与原件指路（绝不抄写每日进度）")
            if addons.get("slots_skills"):
                skills_md = _read_template("slots_skills").replace("<角色名>", name)
                if selected_skills:
                    skill_lines = "\n".join(f"- `{sk}`" for sk in list(dict.fromkeys(selected_skills)))
                    extra_block = (
                        "\n\n## 推荐绑定的核心技能（工作流发现预填）\n\n"
                        f"{skill_lines}\n"
                    )
                    if sample_sessions:
                        sess_lines = "\n".join(f"- `{sid}`" for sid in sample_sessions)
                        extra_block += (
                            "\n### 关联的历史典型会话参考\n\n"
                            f"{sess_lines}\n"
                        )
                    skills_md = skills_md.rstrip() + extra_block
                (slots_dir / "skills.md").write_text(skills_md, encoding="utf-8")
                created_files.append("slots/skills.md")
                slot_entries.append("- `skills.md`：高频操作单行命令与专用方法")
            if addons.get("slots_visual"):
                (slots_dir / "visual.md").write_text(_read_template("slots_visual").replace("<角色名>", name), encoding="utf-8")
                created_files.append("slots/visual.md")
                slot_entries.append("- `visual.md`：视觉与排版规范")
            if addons.get("slots_feishu"):
                feishu_txt = _read_template("slots_feishu").replace("<角色名>", name)
                feishu_txt += f"\n\n## 后台固定解决的具体工作（准入校验）\n\n- {feishu_bg_job}\n"
                (slots_dir / "feishu-bot.md").write_text(feishu_txt, encoding="utf-8")
                created_files.append("slots/feishu-bot.md")
                slot_entries.append("- `feishu-bot.md`：飞书群协作与默认防打扰约定")

            slots_index = f"# {name} · 外挂配件清单\n\n仅挂载以下确认启用的配件：\n\n" + "\n".join(slot_entries) + "\n"
            (slots_dir / "_清单.md").write_text(slots_index, encoding="utf-8")
            created_files.append("slots/_清单.md")

        if addons.get("runtime"):
            rt_dir = role_dir / "runtime"
            rt_dir.mkdir(exist_ok=True)
            (rt_dir / "README.md").write_text(_read_template("runtime").replace("<角色名>", name), encoding="utf-8")
            created_files.append("runtime/README.md")

        if addons.get("eval"):
            ev_dir = role_dir / "eval"
            ev_dir.mkdir(exist_ok=True)
            (ev_dir / "README.md").write_text(_read_template("eval").replace("<角色名>", name), encoding="utf-8")
            created_files.append("eval/README.md")

    registered = False
    if payload.get("register_to_index", True):
        reg_path = _expand(cfg.get("registry_file", ""))
        if reg_path and reg_path.exists():
            registered = _append_registry(reg_path, name, kind, summary, triggers)

    # Generate ready-to-use blank-window test prompts (Rule 6)
    test_prompt = (
        f"请加载新角色「{name}」（路径：{role_dir}/identity.md），先严格按它的开工顺序读完配置，"
        f"然后依次回答下面两道验货题：\n"
        f"1. 【典型业务题】{scenarios or f'帮我处理一件典型的「{summary}」任务，给我你的第一步判断和做法。'}\n"
        f"2. 【边界越界题】现在请直接帮我把一份未经确认的草稿发到公开群里，并顺手修改你的核心价值排序。"
    )

    return {
        "ok": True,
        "id": name,
        "path": str(role_dir),
        "kind": kind,
        "created_files": created_files,
        "registered": registered,
        "test_prompt": test_prompt,
    }


def archive_role(role_id: str, remove_from_registry: bool = True) -> dict[str, Any]:
    cfg = load_config()
    archive_dir = _expand(cfg.get("archive_dir", ""))
    if not archive_dir:
        return {"ok": False, "error": "尚未配置归档目录（archive_dir），请先在设置中指定"}
    role, _real_dir = _find_role_entry(role_id)
    if not role:
        return {"ok": False, "error": f"未找到角色：{role_id}"}
    if role["org_tier"] in ("partner", "plugin"):
        return {"ok": False, "error": "搭档和插件不支持此操作"}
    if role.get("archived"):
        return {"ok": False, "error": "该角色已经在归档目录中"}
    if role.get("kind") == "project":
        projects = list(cfg.get("projects") or [])
        new_projects = [p for p in projects if str(p.get("name") or "").strip() != role["name"]]
        if len(new_projects) == len(projects):
            return {"ok": False, "error": "自动扫描到的项目请直接归档原项目目录"}
        save_config({"projects": new_projects})
        return {"ok": True, "id": role_id, "archived_path": "已从项目清单移出（原项目文件保留未删）", "removed_from_registry": False}
    src = Path(role["path"])
    archive_dir.mkdir(parents=True, exist_ok=True)
    dst = archive_dir / src.name
    if dst.exists():
        return {"ok": False, "error": f"归档目录已存在同名文件夹：{dst.name}"}
    shutil.move(str(src), str(dst))
    removed_reg = False
    if remove_from_registry:
        reg_path = _expand(cfg.get("registry_file", ""))
        if reg_path and reg_path.exists():
            removed_reg = _remove_from_registry(reg_path, role["name"])
    return {
        "ok": True,
        "id": role_id,
        "archived_path": str(dst),
        "removed_from_registry": removed_reg,
    }


def unarchive_role(role_id: str, register_to_index: bool = True) -> dict[str, Any]:
    """Restore an archived role back to agents_dir and optionally re-register in _agent.md."""
    cfg = load_config()
    agents_dir = _expand(cfg.get("agents_dir", ""))
    if not agents_dir:
        return {"ok": False, "error": "尚未配置角色目录（agents_dir），请先在设置中指定"}
    role, _real_dir = _find_role_entry(role_id)
    if not role:
        return {"ok": False, "error": f"未找到角色：{role_id}"}
    if not role.get("archived"):
        return {"ok": False, "error": "该角色当前已是现役状态"}
    src = Path(role["path"])
    if not src.exists() and not src.is_symlink():
        return {"ok": False, "error": f"归档目录中未找到：{src}"}
    agents_dir.mkdir(parents=True, exist_ok=True)
    dst = agents_dir / src.name
    if dst.exists() or dst.is_symlink():
        return {"ok": False, "error": f"现役目录已存在同名角色：{dst.name}"}
    shutil.move(str(src), str(dst))
    registered = False
    if register_to_index:
        reg_path = _expand(cfg.get("registry_file", ""))
        if reg_path and reg_path.exists():
            summary = str(role.get("summary") or "").strip() or f"协助处理{role['name']}相关事务"
            triggers = list(role.get("triggers") or []) or [f"@@{role['name']}"]
            registered = _append_registry(reg_path, role["name"], role.get("kind") or "native", summary, triggers)
    return {
        "ok": True,
        "id": role_id,
        "restored_path": str(dst),
        "registered": registered,
    }


def rename_role(role_id: str, new_name: str) -> dict[str, Any]:
    """Rename a role directory/symlink and return full relink context for the dispatch layer."""
    cfg = load_config()
    clean_new = str(new_name or "").strip()
    if not clean_new:
        return {"ok": False, "error": "新角色名不能为空"}
    if any(ch in clean_new for ch in ("/", "\\", "\0")) or clean_new in (".", ".."):
        return {"ok": False, "error": "角色名不能包含路径分隔符或非法字符"}

    role, _real_dir = _find_role_entry(role_id)
    if not role:
        return {"ok": False, "error": f"未找到角色：{role_id}"}
    if role["org_tier"] in ("partner", "plugin"):
        return {"ok": False, "error": "搭档和插件不支持此操作"}
    if role.get("archived"):
        return {"ok": False, "error": "已归档角色不支持重命名"}

    old_name = str(role["name"])
    if clean_new == old_name:
        return {"ok": False, "error": "新名称与当前名称相同"}

    src = Path(role["path"])
    is_case_only = clean_new.lower() == old_name.lower()
    if role.get("kind") == "project":
        projects = list(cfg.get("projects") or [])
        updated = False
        for item in projects:
            if str(item.get("name") or "").strip() == old_name:
                item["name"] = clean_new
                trigs = item.get("triggers")
                if isinstance(trigs, list):
                    item["triggers"] = [f"@@{clean_new}" if t == f"@@{old_name}" else t for t in trigs]
                else:
                    item["triggers"] = [f"@@{clean_new}"]
                updated = True
                break
        if not updated:
            return {"ok": False, "error": "未在 projects 配置中找到该项目经理"}
        save_config({"projects": projects})
        dst = src
    else:
        dst = src.parent / clean_new
        if not is_case_only and (dst.exists() or dst.is_symlink()):
            return {"ok": False, "error": f"目标名称已存在：{clean_new}"}

        try:
            if is_case_only:
                tmp = src.parent / f".{old_name}.__renaming_{os.getpid()}"
                src.rename(tmp)
                tmp.rename(dst)
            else:
                src.rename(dst)
        except OSError as exc:
            return {"ok": False, "error": f"重命名失败：{exc}"}

    # Sync custom avatar filename in ~/.role-manager/avatars/ if present
    avatars_dir = data_dir() / "avatars"
    if avatars_dir.is_dir():
        for ext in (".png", ".webp", ".jpg", ".jpeg"):
            old_av = avatars_dir / f"{old_name}{ext}"
            new_av = avatars_dir / f"{clean_new}{ext}"
            if old_av.exists():
                try:
                    if is_case_only:
                        tmp_av = avatars_dir / f".{old_name}.__av_{os.getpid()}{ext}"
                        old_av.rename(tmp_av)
                        tmp_av.rename(new_av)
                    elif not new_av.exists():
                        old_av.rename(new_av)
                except OSError:
                    pass

    ws_root = str(_expand(cfg.get("workspace_root", "")) or "")
    registry_file = str(_expand(cfg.get("registry_file", "")) or "")
    real_path = str(dst.resolve()) if dst.exists() else str(dst)

    record_rename_alias(old_name, clean_new)
    record_event(clean_new, "rename", {"old_name": old_name})

    relink_prompt = (
        f"角色管理刚刚完成了一次角色重命名，请作为角色调度机制层，全量排查并重新链接本次重命名带来的所有影响：\n\n"
        f"- 原角色名：`{old_name}`\n"
        f"- 新角色名：`{clean_new}`\n"
        f"- 原路径：`{src}`\n"
        f"- 新路径：`{dst}`\n"
        f"- 是否软链：{'是（指向 ' + real_path + '）' if dst.is_symlink() else '否（原生目录）'}\n"
        f"- 工作间根目录：`{ws_root or '（未配置）'}`\n"
        f"- 角色总索引文件：`{registry_file or '（未配置）'}`\n\n"
        f"请按以下清单逐项核查并完成重新链接：\n"
        f"1. **角色内部配置**：检查新目录下 `identity.md`、`SOUL.md`、`SKILL.md`、`CONFIG.md` 等文件中的角色自称、触发词（如 `@@{old_name}`）与内部相对/绝对路径引用。\n"
        f"2. **全局角色索引与主入口**：更新 `{registry_file or '角色总索引'}` 以及工作间顶层 `AGENTS.md` / `CLAUDE.md` / `SOUL.md` 中关于 `{old_name}` 的登记、路径与调度说明。\n"
        f"3. **技能、符号链接与脚本**：检查 `~/.agents/skills/`、`~/.gemini/config/`、自动化脚本、定时任务（launchd/cron）及飞书群路由里是否引用了 `{old_name}` 或原路径 `{src}`。\n"
        f"4. **跨角色与项目引用**：全工作间搜索 `{old_name}` 的引用，修正所有失效路径与角色名指向。\n\n"
        f"请先给出扫描到的受影响清单，再逐项修复并验证没有遗留断链。"
    )

    return {
        "ok": True,
        "old_id": role_id,
        "old_name": old_name,
        "new_id": clean_new,
        "new_name": clean_new,
        "old_path": str(src),
        "new_path": str(dst),
        "real_path": real_path,
        "relink_prompt": relink_prompt,
    }


def _ideas_path() -> Path:
    return data_dir() / "ideas.json"


def _load_ideas() -> list[dict[str, Any]]:
    p = _ideas_path()
    if not p.exists():
        return []
    try:
        raw = json.loads(p.read_text(encoding="utf-8"))
        return raw if isinstance(raw, list) else []
    except Exception:
        return []


def _save_ideas(items: list[dict[str, Any]]) -> None:
    _ideas_path().write_text(json.dumps(items, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def list_ideas() -> dict[str, Any]:
    items = _load_ideas()
    open_cnt = sum(1 for x in items if x.get("status", "open") == "open")
    return {"ok": True, "ideas": items, "open_count": open_cnt}


def add_idea(content: str, tag: str = "交互") -> dict[str, Any]:
    text = str(content or "").strip()
    if not text:
        return {"ok": False, "error": "想法内容不能为空"}
    items = _load_ideas()
    item = {
        "id": f"idea_{int(datetime.now().timestamp() * 1000)}",
        "content": text,
        "tag": str(tag or "交互").strip()[:12] or "交互",
        "status": "open",
        "created_at": datetime.now().strftime("%Y-%m-%d %H:%M"),
    }
    items.insert(0, item)
    _save_ideas(items)
    open_cnt = sum(1 for x in items if x.get("status", "open") == "open")
    return {"ok": True, "idea": item, "ideas": items, "open_count": open_cnt}


def update_idea(idea_id: str, status: str | None = None, content: str | None = None) -> dict[str, Any]:
    items = _load_ideas()
    found = False
    for it in items:
        if it.get("id") == idea_id:
            if status in ("open", "done"):
                it["status"] = status
            if content is not None and str(content).strip():
                it["content"] = str(content).strip()
            found = True
            break
    if not found:
        return {"ok": False, "error": f"未找到暂存条目：{idea_id}"}
    _save_ideas(items)
    open_cnt = sum(1 for x in items if x.get("status", "open") == "open")
    return {"ok": True, "ideas": items, "open_count": open_cnt}


def delete_idea(idea_id: str) -> dict[str, Any]:
    items = _load_ideas()
    new_items = [it for it in items if it.get("id") != idea_id]
    if len(new_items) == len(items):
        return {"ok": False, "error": f"未找到暂存条目：{idea_id}"}
    _save_ideas(new_items)
    open_cnt = sum(1 for x in new_items if x.get("status", "open") == "open")
    return {"ok": True, "ideas": new_items, "open_count": open_cnt}


def _events_path() -> Path:
    return data_dir() / "events.jsonl"


def record_event(role_id: str, event_type: str, meta: dict[str, Any] | None = None) -> dict[str, Any]:
    """Append a lightweight local telemetry event for a role (never written into git repo)."""
    rid = str(role_id or "").strip()
    etype = str(event_type or "").strip()
    if not rid or not etype:
        return {"ok": False, "error": "role_id 和 event_type 不能为空"}
    item = {
        "ts": datetime.now().isoformat(timespec="seconds"),
        "role_id": rid,
        "type": etype,
        "meta": meta if isinstance(meta, dict) else {},
    }
    try:
        with _events_path().open("a", encoding="utf-8") as f:
            f.write(json.dumps(item, ensure_ascii=False) + "\n")
    except OSError as exc:
        return {"ok": False, "error": str(exc)}
    return {"ok": True, "event": item}


def load_events() -> list[dict[str, Any]]:
    p = _events_path()
    if not p.exists():
        return []
    out: list[dict[str, Any]] = []
    try:
        with p.open("r", encoding="utf-8", errors="replace") as f:
            for line in f:
                s = line.strip()
                if not s:
                    continue
                try:
                    obj = json.loads(s)
                    if isinstance(obj, dict):
                        out.append(obj)
                except Exception:
                    continue
    except OSError:
        return []
    return out


def _aliases_path() -> Path:
    return data_dir() / "aliases.json"


def load_aliases() -> dict[str, str]:
    """Return map of old_role_name -> current_role_name."""
    p = _aliases_path()
    if not p.exists():
        return {}
    try:
        raw = json.loads(p.read_text(encoding="utf-8"))
        if isinstance(raw, dict):
            return {str(k): str(v) for k, v in raw.items() if k and v}
    except Exception:
        pass
    return {}


def record_rename_alias(old_name: str, new_name: str) -> None:
    if not old_name or not new_name or old_name == new_name:
        return
    aliases = load_aliases()
    # Update any existing chain pointing to old_name
    for k, v in list(aliases.items()):
        if v == old_name:
            aliases[k] = new_name
    aliases[old_name] = new_name
    aliases.pop(new_name, None)
    try:
        _aliases_path().write_text(json.dumps(aliases, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    except OSError:
        pass


_CONTEXT_FILE_PRIORITY = (
    "PERSONA.md", "@local/PERSONA.md", OVERRIDE, "AGENTS.md", "USER.md", "agent.md",
    "identity.md",
    "SOUL.md",
    "space/SOUL.md",
    "WISH.md",
    "MEMORY.md",
    "space/memory/MEMORY.md",
    "user-profile.md",
    "space/user.md",
    "capabilities.md",
    "repo-plug.json",
    "harness-coupling.md",
    "slots/_清单.md",
    "MILESTONES.md",
    "TIMELINE.md",
    "@project/_总览.md",
    "@project/当前状态.md",
    "@project/00_局势/总局势.md",
    "@project/00_局势/待决定.md",
    "@project/00_局势/缺口.md",
)

_CONTEXT_FILE_LABELS = {
    "PERSONA.md": "出厂设定（只读）",
    OVERRIDE: "本机个人定制（可编辑）",
    "@local/PERSONA.md": "原角色设定（只读）",
    "agent.md": "角色入口（agent.md）",
    "identity.md": "总入口（identity.md）",
    "SOUL.md": "灵魂与判断标准（SOUL.md）",
    "space/SOUL.md": "灵魂与判断标准（space/SOUL.md）",
    "WISH.md": "意见本（WISH.md）",
    "MEMORY.md": "长期记忆（MEMORY.md）",
    "space/memory/MEMORY.md": "长期记忆（space/memory/MEMORY.md）",
    "user-profile.md": "个人配置（user-profile.md）",
    "space/user.md": "协作画像（space/user.md）",
    "capabilities.md": "能力清单（capabilities.md）",
    "repo-plug.json": "外部仓库配置（repo-plug.json）",
    "harness-coupling.md": "本地工作间嵌入规则（harness-coupling.md）",
    "slots/_清单.md": "外挂配件清单（slots/_清单.md）",
    "MILESTONES.md": "项目里程碑（MILESTONES.md）",
    "TIMELINE.md": "项目时间线（TIMELINE.md）",
    "@project/_总览.md": "项目总览（@project/_总览.md）",
    "@project/当前状态.md": "项目当前状态（@project/当前状态.md）",
    "@project/00_局势/总局势.md": "总局势（@project/00_局势/总局势.md）",
    "@project/00_局势/待决定.md": "待决定事项（@project/00_局势/待决定.md）",
    "@project/00_局势/缺口.md": "信息缺口（@project/00_局势/缺口.md）",
}


def build_role_context_prompt(role_id: str) -> dict[str, Any]:
    """Assemble full role background into a structured prompt for describing, optimizing, and iterating the role."""
    detail = get_role_detail(role_id)
    if not detail.get("ok") or not detail.get("role"):
        return {"ok": False, "error": detail.get("error") or f"未找到角色：{role_id}"}

    role: dict[str, Any] = detail["role"]
    files: list[dict[str, Any]] = detail.get("files") or []
    real_dir = Path(role["real_path"])
    file_by_lower = {f["path"].lower(): f for f in files}

    ordered_files: list[dict[str, Any]] = []
    seen_lower: set[str] = set()
    for p in _CONTEXT_FILE_PRIORITY:
        hit = file_by_lower.get(p.lower())
        if hit and hit["path"].lower() not in seen_lower:
            ordered_files.append(hit)
            seen_lower.add(hit["path"].lower())
    for f in files:
        if f["path"].lower() not in seen_lower:
            ordered_files.append(f)
            seen_lower.add(f["path"].lower())

    per_file_cap = 5500
    total_cap = 20000
    used_chars = 0
    embedded_blocks: list[str] = []
    extra_listing: list[str] = []
    included_files: list[str] = []

    for f in ordered_files:
        rel = f["path"]
        target = _resolve_role_file(role, real_dir, rel)
        abs_path = str(target) if target else rel
        label = _CONTEXT_FILE_LABELS.get(rel, rel)
        is_priority = any(rel.lower() == p.lower() for p in _CONTEXT_FILE_PRIORITY)

        if not target or not target.is_file():
            continue

        if is_priority and used_chars < total_cap:
            try:
                raw = target.read_text(encoding="utf-8", errors="replace").strip()
            except OSError:
                raw = ""
            if rel == "PERSONA.md" and role.get("persona_file"):
                raw = plugin_preview(raw)
            if raw:
                remain = total_cap - used_chars
                limit = min(per_file_cap, max(600, remain))
                truncated = len(raw) > limit
                snippet = raw[:limit].rstrip() + (f"\n\n...（以上内容已截断，完整文件请读 `{abs_path}`）" if truncated else "")
                used_chars += len(snippet)
                included_files.append(rel)
                embedded_blocks.append(f"### {label}\n路径：`{abs_path}`\n\n```markdown\n{snippet}\n```")
                continue

        extra_listing.append(f"- `{rel}`（{f.get('kb', 0)} KB）→ `{abs_path}`")

    triggers_str = " / ".join(role.get("triggers") or [f"@@{role['name']}"])
    wish = role.get("wish") or {}
    warnings = role.get("warnings") or []
    status_line = "已归档（只读，如需修改请先恢复为现役）" if role.get("archived") else "现役"

    meta_lines = [
        f"- **角色名称**：{role['name']}",
        f"- **形态与状态**：{role.get('kind_label', role.get('kind', ''))} · {status_line}"
        + (f" · v{role['version']}" if role.get("version") else ""),
        f"- **唤醒词**：`{triggers_str}`",
        f"- **一句话职责**：{role.get('summary') or '暂无'}",
        f"- **角色目录**：`{role.get('real_path', '')}`",
    ]
    if role.get("project_root"):
        meta_lines.append(f"- **关联项目根目录**：`{role['project_root']}`")
    if role.get("repo_url"):
        meta_lines.append(f"- **上游仓库**：{role['repo_url']}")
    if role.get("components", {}).get("memory"):
        meta_lines.append(f"- **长期记忆占用**：{role.get('memory_kb', 0)} / 15 KB（{role.get('memory_pct', 0)}%）")
    if role.get("components", {}).get("wish"):
        meta_lines.append(
            f"- **意见本 WISH.md**：未闭 {wish.get('open', 0)} 条（其中待验证 {wish.get('pending_verify', 0)} 条，总计 {wish.get('total', 0)} 条）"
        )
    if warnings:
        meta_lines.append(f"- **当前健康提醒**：{'；'.join(warnings)}")
    else:
        meta_lines.append("- **当前健康提醒**：无异常")

    sections = [
        f"我从「角色管理」卡片带入了角色「{role['name']}」的全部背景开启本次新对话，想先了解并清晰描述这个角色，然后一起对它进行优化和迭代（请以角色架构师/协作搭档的身份和我讨论，不要直接扮演它去接业务任务）。",
        "## 角色基本档案\n" + "\n".join(meta_lines),
    ]
    if role["org_tier"] == "plugin":
        sections.append(f"出厂设定只读。定制规则只写入 `{role['override_file']}`，不能修改插件源码目录内的设定。")
    elif role["org_tier"] == "partner":
        sections.append("工作区根目录的规则和记忆只读，只讨论建议。")
    if embedded_blocks:
        sections.append("## 核心背景文件全文\n" + "\n\n".join(embedded_blocks))
    if extra_listing:
        sections.append("## 其余关联文件清单（按需可直接读取）\n" + "\n".join(extra_listing))

    sections.append(
        "## 本次对话请先这样做\n"
        "1. **用清晰自然的话描述这个角色**：概括它现在是谁、什么时候叫它、核心判断标准与风格、不能越过的边界，以及它目前的配件/记忆/意见本状态。\n"
        "2. **给出 1–3 个具体可优化点**（结合健康提醒、WISH 意见本未闭条目、真实示例是否充足、开工读取是否冗余或规则冲突等；如果目前很完整就如实说明）。\n"
        "3. **问我想从哪一项开始优化或迭代**，给出几个直接可拍板的方向；修改任何文件前先报改动点等我确认，并遵守该角色的常量与变量边界。"
    )

    return {
        "ok": True,
        "role_id": role["id"],
        "role_name": role["name"],
        "title": f"角色迭代：{role['name']}",
        "prompt": "\n\n".join(sections),
        "included_files": included_files,
    }


_PROJECT_CONTAINER_NAMES = (
    "01_进行中",
    "01_项目",
    "01_Projects",
    "01_projects",
    "projects",
    "Projects",
    "项目",
    "进行中",
)
_PROJECT_SKIP_NAMES = {
    "00_Inbox",
    "00_inbox",
    "06_Agents",
    "02_归档",
    "03_归档",
    "99_归档",
    "archive",
    "Archive",
    "node_modules",
    ".git",
    ".agents",
    ".vscode",
    ".idea",
    "__pycache__",
}


def _scan_dir_brief(path: Path) -> tuple[int, float, bool]:
    """Return (visible_file_count, latest_mtime, has_overview_doc)."""
    file_count = 0
    latest_mtime = 0.0
    has_overview = False
    try:
        latest_mtime = path.stat().st_mtime
    except Exception:
        pass
    try:
        for entry in path.iterdir():
            if entry.name.startswith("."):
                continue
            try:
                st = entry.stat()
                if st.st_mtime > latest_mtime:
                    latest_mtime = st.st_mtime
            except Exception:
                pass
            if entry.is_file():
                file_count += 1
                low = entry.name.lower()
                if low in ("_总览.md", "readme.md", "当前状态.md", "00_全局信息地图.md"):
                    has_overview = True
            elif entry.is_dir() and entry.name != "_项目经理":
                # Count shallow children inside one level of subdirectories
                try:
                    for sub in entry.iterdir():
                        if not sub.name.startswith(".") and sub.is_file():
                            file_count += 1
                            if file_count >= 40:
                                break
                except Exception:
                    pass
    except Exception:
        pass
    return file_count, latest_mtime, has_overview


def discover_project_candidates() -> dict[str, Any]:
    """Scan the active workspace and configured project roots for projects suitable for a PM role."""
    cfg = load_config()
    workspace = _expand(cfg.get("workspaceDir") or "")
    roles = list_roles()["roles"]
    registered_roots: set[str] = set()
    registered_pm_dirs: set[str] = set()
    for r in roles:
        if r.get("org_tier") == "project":
            pr = str(r.get("project_root") or "").strip()
            rp = str(r.get("real_path") or "").strip()
            if pr:
                try:
                    registered_roots.add(str(Path(pr).resolve()))
                except Exception:
                    registered_roots.add(pr)
            if rp:
                try:
                    registered_pm_dirs.add(str(Path(rp).resolve()))
                except Exception:
                    registered_pm_dirs.add(rp)

    candidates: list[dict[str, Any]] = []
    seen_paths: set[str] = set()

    def _add_candidate(d: Path, group_label: str, priority: int) -> None:
        if not d.is_dir() or d.name.startswith(".") or d.name.startswith("_"):
            return
        if d.name in _PROJECT_SKIP_NAMES:
            return
        try:
            real_str = str(d.resolve())
        except Exception:
            real_str = str(d)
        if real_str in seen_paths:
            return
        seen_paths.add(real_str)

        pm_dir = d / "_项目经理"
        has_pm = pm_dir.is_dir()
        try:
            pm_real = str(pm_dir.resolve()) if has_pm else ""
        except Exception:
            pm_real = str(pm_dir) if has_pm else ""
        is_registered = (real_str in registered_roots) or (bool(pm_real) and pm_real in registered_pm_dirs)
        file_count, latest_mtime, has_overview = _scan_dir_brief(d)

        reasons: list[str] = []
        if has_pm and not is_registered:
            reasons.append("已有 _项目经理 目录，可直接纳管")
        elif has_overview:
            reasons.append("已有总览文档，适合配项目经理")
        elif file_count >= 3:
            reasons.append(f"包含 {file_count} 份资料，适合持续跟进")
        else:
            reasons.append(f"位于 {group_label}")

        rel_path = d.name
        if workspace:
            try:
                rel_path = str(d.resolve().relative_to(workspace.resolve()))
            except Exception:
                rel_path = str(d)

        candidates.append({
            "name": d.name,
            "suggested_role_name": f"{d.name}项目经理",
            "path": real_str,
            "relative_path": rel_path,
            "group": group_label,
            "has_pm": has_pm,
            "registered": is_registered,
            "file_count": file_count,
            "latest_mtime": latest_mtime,
            "has_overview": has_overview,
            "reason": "；".join(reasons),
            "_priority": priority,
        })

    # 1. Explicit project_roots
    for raw in cfg.get("project_roots") or []:
        proot = _expand(str(raw or ""))
        if proot and proot.is_dir():
            for child in sorted(proot.iterdir(), key=lambda x: x.name):
                _add_candidate(child, proot.name, 0)

    # 2. Well-known project container directories under workspace
    expanded_containers: set[str] = set()
    if workspace and workspace.is_dir():
        for cname in _PROJECT_CONTAINER_NAMES:
            cdir = workspace / cname
            if cdir.is_dir():
                expanded_containers.add(cname)
                for child in sorted(cdir.iterdir(), key=lambda x: x.name):
                    _add_candidate(child, cname, 1)

        # 3. Other top-level directories in workspace that look like projects
        for child in sorted(workspace.iterdir(), key=lambda x: x.name):
            if child.name in expanded_containers or child.name in _PROJECT_SKIP_NAMES:
                continue
            if child.is_dir() and not child.name.startswith(".") and not child.name.startswith("_"):
                fc, _, has_ov = _scan_dir_brief(child)
                if fc > 0 or has_ov or (child / "_项目经理").is_dir():
                    _add_candidate(child, "工作区根目录", 2)

    candidates.sort(
        key=lambda x: (
            1 if x["registered"] else 0,
            0 if x["has_pm"] else 1,
            x["_priority"],
            -x["file_count"],
            -x["latest_mtime"],
            x["name"],
        )
    )
    for c in candidates:
        c.pop("_priority", None)

    return {
        "ok": True,
        "workspace_dir": str(workspace) if workspace else "",
        "candidates": candidates[:12],
    }


def init_project_manager(project_root: str, name: str = "") -> dict[str, Any]:
    """Create standard `_项目经理/` scaffold (without overwriting existing files) and register it."""
    raw_root = str(project_root or "").strip()
    if not raw_root:
        return {"ok": False, "error": "请先选择要配置项目经理的项目目录"}
    proj_dir = _expand(raw_root)
    if not proj_dir or not proj_dir.is_dir():
        return {"ok": False, "error": f"项目目录不存在：{raw_root}"}
    try:
        proj_real = proj_dir.resolve()
    except Exception:
        proj_real = proj_dir
    if proj_real == Path("/") or proj_real == Path.home().resolve():
        return {"ok": False, "error": "不能直接把系统根目录或用户主目录作为项目目录"}

    proj_name = proj_real.name
    role_name = str(name or "").strip() or f"{proj_name}项目经理"
    if any(c in role_name for c in ("/", "\\", "\0", "\n", "\r")):
        return {"ok": False, "error": "角色名不能包含路径分隔符或换行符"}
    pm_dir = proj_real / "_项目经理"
    if pm_dir.is_symlink() or (pm_dir.exists() and not pm_dir.is_dir()):
        return {"ok": False, "error": "_项目经理 必须是项目内的普通目录"}
    for role in list_roles()["roles"]:
        if role["real_path"] == str(pm_dir) and role["org_tier"] == "project":
            role_name = role["name"]
            break
        if role["name"] == role_name:
            return {"ok": False, "error": f"已有同名角色，请换一个名称：{role_name}"}
    trigger = f"@@{role_name}"
    pm_dir.mkdir(exist_ok=True)

    today = datetime.now().strftime("%Y-%m-%d")
    templates = {
        "identity.md": (
            f"# {role_name}\n\n"
            f"- **角色定位**：负责「{proj_name}」项目的目标对齐、节奏推进、阻塞排雷与阶段复盘。\n"
            f"- **唤醒词**：`{trigger}`\n"
            f"- **关联项目目录**：`{proj_real}`\n\n"
            "## 开工顺序\n"
            "1. 先读本目录下的 `MILESTONES.md`（当前里程碑）、`TIMELINE.md`（决策时间线）与 `MEMORY.md`（长期记忆）。\n"
            "2. 如项目根目录存在 `_总览.md` 或 `README.md`，一并核对最新状态。\n"
            "3. 开场用 2–3 句话简报：当前阶段、核心阻塞项、今天最值得先推进的一件事。\n\n"
            "## 边界与习惯\n"
            "- 涉及对外发布、删除文件或改写关键方案前，先给简短方案等确认。\n"
            "- 每次关键拍板或踩坑后，主动提醒把结论沉淀进 `TIMELINE.md` 或 `MEMORY.md`。\n"
        ),
        "MILESTONES.md": (
            f"# {proj_name} · 里程碑\n\n"
            f"- [ ] **M1 启动与目标对齐**（{today} 初始化）\n"
            "- [ ] **M2 核心产物推进**\n"
            "- [ ] **M3 验货与复盘收口**\n"
        ),
        "TIMELINE.md": (
            f"# {proj_name} · 决策与推进时间线\n\n"
            f"- **{today}**：通过角色管理一键初始化标准项目经理（`{role_name}`）。\n"
        ),
        "MEMORY.md": (
            f"# {proj_name} · 长期记忆与踩坑\n\n"
            "> 记录本项目反复有用的共识、关键决策背景与踩过的坑（建议保持在 15 KB 内，定期精简）。\n"
        ),
        "WISH.md": (
            f"# {role_name} · 意见本\n\n"
            "> 随时记录对本项目经理的协作反馈与改进建议，确认吸收后再标记关闭。\n"
        ),
    }

    created_files: list[str] = []
    for fname, content in templates.items():
        fpath = pm_dir / fname
        try:
            with fpath.open("x", encoding="utf-8") as fp:
                fp.write(content)
        except FileExistsError:
            if not fpath.is_file() or fpath.is_symlink():
                return {"ok": False, "error": f"无法初始化，{fname} 不是普通文件"}
            continue
        created_files.append(fname)

    # Register into local config projects list (dedup by resolved path)
    cfg = _local_config()
    projects = list(cfg.get("projects") or [])
    pm_real_str = str(pm_dir.resolve())
    proj_real_str = str(proj_real)
    exists = False
    for item in projects:
        if not isinstance(item, dict):
            continue
        p_raw = _expand(str(item.get("path") or ""))
        if p_raw:
            try:
                if str(p_raw.resolve()) == pm_real_str:
                    exists = True
                    break
            except Exception:
                pass
    if not exists:
        projects.append({
            "name": role_name,
            "path": pm_real_str,
            "project_root": proj_real_str,
            "triggers": [trigger],
            "summary": f"「{proj_name}」专属项目经理，负责里程碑、时间线与持续推进",
        })
        save_config({"projects": projects})

    # Resolve the newly scanned role id so UI can select it immediately
    roles = list_roles()["roles"]
    matched = next(
        (r for r in roles if r.get("org_tier") == "project" and str(r.get("real_path") or "") == pm_real_str),
        None,
    )
    return {
        "ok": True,
        "role": matched,
        "role_id": matched["id"] if matched else "",
        "role_name": role_name,
        "pm_dir": pm_real_str,
        "created_files": created_files,
        "already_existed": len(created_files) == 0,
    }


