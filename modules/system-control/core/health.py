"""4 维度 12 项通用 Harness 健康度检验模型与历史走势记录。"""
from __future__ import annotations

import hashlib
import json
import os
import plistlib
import re
import shutil
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path
from typing import Any

from board_store import load_board_data
import paths
from paths import HOME, DATA_DIR, HEALTH_HISTORY_PATH
from profile import (
    GLOBAL_PROFILE_PATH,
    detect_active_clients,
    find_first_existing,
    load_health_profile,
    resolve_user_path,
)

STATUS_SCORE = {"PASS": 100, "WARN": 60, "FAIL": 20}
_ICLOUD_CACHE: dict[str, Any] = {"ts": 0.0, "found": []}
_ICLOUD_CACHE_TTL = 60.0


def _skip_item(num: int, item_id: str, dim: str, name: str, reading: str, detail: str, target: str) -> dict[str, Any]:
    return {
        "id": item_id,
        "num": num,
        "dim": dim,
        "name": name,
        "status": "SKIP",
        "reading": reading,
        "detail": detail,
        "target": target,
    }


def _file_kb(p: Path) -> float:
    return round(p.stat().st_size / 1024, 1) if p.exists() else 0.0


def _check_entry_size(profile: dict[str, Any] | None = None) -> dict[str, Any]:
    prof = profile or {}
    ws_warn = float(prof.get("workspace_entry_warn_kb") or 12.0)
    ws_fail = float(prof.get("workspace_entry_fail_kb") or 18.0)
    gl_warn = float(prof.get("global_rule_warn_kb") or 8.0)
    gl_fail = float(prof.get("global_rule_fail_kb") or 12.0)

    ws_agents = paths.workspace() / "AGENTS.md"
    agents_kb = _file_kb(ws_agents)
    global_targets: list[tuple[str, Path]] = [
        ("GEMINI", HOME / ".gemini" / "config" / "GEMINI.md"),
        ("CLAUDE", HOME / ".claude" / "CLAUDE.md"),
        ("Codex", HOME / ".codex" / "AGENTS.md"),
    ]
    parts = [f"AGENTS {agents_kb} KB"]
    over_fail: list[str] = []
    over_warn: list[str] = []
    if agents_kb > ws_fail:
        over_fail.append(f"AGENTS.md({agents_kb}KB>{ws_fail:.0f}KB)")
    elif agents_kb > ws_warn:
        over_warn.append(f"AGENTS.md({agents_kb}KB>{ws_warn:.0f}KB)")

    for label, p in global_targets:
        if not p.exists():
            continue
        kb = _file_kb(p)
        parts.append(f"{label} {kb} KB")
        if kb > gl_fail:
            over_fail.append(f"{label}({kb}KB>{gl_fail:.0f}KB)")
        elif kb > gl_warn:
            over_warn.append(f"{label}({kb}KB>{gl_warn:.0f}KB)")

    if over_fail:
        st = "FAIL"
    elif over_warn:
        st = "WARN"
    else:
        st = "PASS"

    detail_parts = []
    if over_fail:
        detail_parts.append("超红线：" + "、".join(over_fail))
    if over_warn:
        detail_parts.append("超警戒：" + "、".join(over_warn))
    if not detail_parts:
        detail_parts.append(
            f"工作区入口 ≤ {ws_warn:.0f} KB、全局规则单文件 ≤ {gl_warn:.0f} KB，处于低熵健康区间"
        )
    else:
        detail_parts.append(
            f"阈值：全局规则 >{gl_fail:.0f} KB 红灯 / >{gl_warn:.0f} KB 警告，工作区入口 >{ws_fail:.0f} KB 红灯"
        )
    return {
        "id": "entry-size",
        "num": 1,
        "dim": "上下文负载",
        "name": "常驻入口与全局规则体积",
        "status": st,
        "reading": " / ".join(parts),
        "detail": "；".join(detail_parts) + "。",
        "target": "当前工作区/AGENTS.md & GEMINI/CLAUDE/Codex 全局规则",
    }


def _check_memory_freshness(profile: dict[str, Any]) -> dict[str, Any]:
    candidates = [str(p) for p in (profile.get("memory_paths") or []) if str(p).strip()]
    mem_path = find_first_existing(candidates, paths.workspace())
    if mem_path is None:
        return _skip_item(
            num=2,
            item_id="memory-fresh",
            dim="上下文负载",
            name="记忆新鲜度与容量",
            reading="未配置长期记忆文件",
            detail=f"未在工作区发现记忆文件，可在 {GLOBAL_PROFILE_PATH.name} 中通过 memory_paths 指定路径，或在工作区创建 MEMORY.md。",
            target=str(GLOBAL_PROFILE_PATH),
        )
    text = mem_path.read_text(encoding="utf-8", errors="ignore")
    kb = _file_kb(mem_path)
    dates = re.findall(r"last_activated\*{0,2}\s*[:：]\s*(\d{4}-\d{2}-\d{2})", text)
    total = len(dates)
    now = datetime.now()
    stale = 0
    recent7 = 0
    for d in dates:
        try:
            delta = (now - datetime.strptime(d, "%Y-%m-%d")).days
            if delta > 28:
                stale += 1
            if delta <= 7:
                recent7 += 1
        except ValueError:
            pass
    stale_pct = round(stale * 100 / total) if total else 0
    if (total > 0 and stale_pct >= 50) or kb > 50:
        st = "WARN" if kb <= 60 else "FAIL"
    else:
        st = "PASS"
    reading = (
        f"{kb} KB · {total} 条（{stale} 条超 28 天，近 7 天激活 {recent7} 条）"
        if total > 0
        else f"{kb} KB · 常规格式（≤ 50 KB 健康）"
    )
    return {
        "id": "memory-fresh",
        "num": 2,
        "dim": "上下文负载",
        "name": "记忆新鲜度与容量",
        "status": st,
        "reading": reading,
        "detail": "超 28 天未激活记忆占比偏高或体积超过 50 KB 时，建议做一次记忆归档瘦身。",
        "target": str(mem_path),
    }


def _file_sha256(p: Path) -> str:
    try:
        return hashlib.sha256(p.read_bytes()).hexdigest()
    except Exception:
        return ""


def _check_roles_and_skills() -> dict[str, Any]:
    skill_roots = [
        HOME / ".agents" / "skills",
        HOME / ".gemini" / "config" / "skills",
        paths.workspace() / ".agents" / "skills",
        paths.workspace() / ".claude" / "skills",
    ]
    seen_targets: dict[str, dict[str, str]] = {}
    broken_links: list[str] = []
    for root in skill_roots:
        if not root.exists():
            continue
        for item in root.iterdir():
            if item.name.startswith("."):
                continue
            if item.is_symlink() and not item.exists():
                broken_links.append(item.name)
                continue
            skill_md = item / "SKILL.md"
            if skill_md.exists():
                try:
                    real_target = str(item.resolve())
                except Exception:
                    real_target = str(item)
                seen_targets.setdefault(item.name, {})[real_target] = _file_sha256(skill_md)
    # 指向不同物理目录且 SKILL.md 内容不同才算真正冲突拷贝；内容完全一致的属于跨端同步副本（如工具多端安装）
    divergent_dups: list[str] = []
    identical_dups: list[str] = []
    for k, target_hashes in seen_targets.items():
        if len(target_hashes) <= 1:
            continue
        unique_hashes = {h for h in target_hashes.values() if h}
        if len(unique_hashes) > 1:
            divergent_dups.append(k)
        else:
            identical_dups.append(k)
    role_over = []
    if paths.agents_dir().exists():
        for d in paths.agents_dir().iterdir():
            if d.is_dir() and not d.name.startswith("_"):
                for fname in ("MEMORY.md", "memory.md"):
                    m = d / fname
                    if m.exists() and m.stat().st_size > 15 * 1024:
                        role_over.append(d.name)
                        break
    st = "FAIL" if len(broken_links) > 2 else ("WARN" if (broken_links or divergent_dups or role_over) else "PASS")
    detail_parts = []
    if divergent_dups:
        detail_parts.append(f"同名异容冲突拷贝：{', '.join(divergent_dups[:5])}")
    if identical_dups:
        detail_parts.append(f"跨端同内容物理副本 {len(identical_dups)} 处（{', '.join(identical_dups[:4])}，可按需改软链）")
    if broken_links:
        detail_parts.append(f"失效软链：{', '.join(broken_links[:5])}")
    if role_over:
        detail_parts.append(f"角色记忆超 15KB：{', '.join(role_over)}")
    return {
        "id": "roles-skills",
        "num": 3,
        "dim": "上下文负载",
        "name": "角色与技能冗余度",
        "status": st,
        "reading": f"{len(seen_targets)} 个技能 · {len(divergent_dups)} 处冲突拷贝 · {len(broken_links)} 处失效软链 · {len(role_over)} 角色记忆超限",
        "detail": "；".join(detail_parts) + "。" if detail_parts else "技能目录整洁，跨端共享正常，无角色记忆超限。",
        "target": "~/.agents/skills & 06_Agents/",
    }


def _check_hooks_effective(profile: dict[str, Any]) -> dict[str, Any]:
    active_clients = detect_active_clients(profile)
    claude_needed = "claude" in active_clients
    claude_cfg = paths.workspace() / ".claude" / "settings.json"
    gemini_cfg = HOME / ".gemini" / "config" / "hooks.json"
    plugins_dir = HOME / ".gemini" / "config" / "plugins"
    claude_ok = claude_cfg.exists() and len(claude_cfg.read_text(encoding="utf-8", errors="ignore")) > 20
    gemini_has = False
    if gemini_cfg.exists():
        try:
            gemini_has = bool(json.loads(gemini_cfg.read_text(encoding="utf-8")))
        except Exception:
            gemini_has = False
    plugin_cnt = 0
    if plugins_dir.exists():
        plugin_cnt = sum(1 for d in plugins_dir.iterdir() if d.is_dir() and not d.name.startswith("."))
    agy_ok = gemini_has or plugin_cnt > 0
    if claude_needed:
        st = "PASS" if (claude_ok and agy_ok) else "WARN"
    else:
        st = "PASS" if agy_ok else "WARN"
    agy_txt = "已挂 Hook" if gemini_has else (f"已挂 {plugin_cnt} 个插件" if plugin_cnt > 0 else "未配置")
    claude_txt = f"Claude {'已挂' if claude_ok else '未挂'}" if claude_needed else "Claude 未启用"
    return {
        "id": "hooks-effective",
        "num": 4,
        "dim": "运行与自动化",
        "name": "多端扩展与 Hook",
        "status": st,
        "reading": f"Antigravity {agy_txt} / {claude_txt}",
        "detail": "按当前已使用的客户端检测扩展状态；仅使用 Antigravity 时不强制要求配置 Claude Hook。",
        "target": "~/.gemini/config/plugins & hooks.json",
    }


def _inspect_codex_automations(profile: dict[str, Any]) -> tuple[int, list[str], list[str]]:
    """只读检查 ~/.codex/automations 中的活跃任务与关键任务状态。"""
    auto_root = HOME / ".codex" / "automations"
    if not auto_root.is_dir():
        return 0, [], []
    critical = {
        str(k).strip().lower()
        for k in (profile.get("critical_automations") or ["context"])
        if str(k).strip()
    }
    active_count = 0
    failed: list[str] = []
    warnings: list[str] = []
    found_ids: set[str] = set()
    for toml_path in sorted(auto_root.glob("*/automation.toml")):
        aid = toml_path.parent.name
        try:
            text = toml_path.read_text(encoding="utf-8", errors="ignore")
        except OSError:
            continue
        m_id = re.search(r'^id\s*=\s*"([^"]+)"', text, re.M)
        if m_id:
            aid = m_id.group(1).strip()
        m_st = re.search(r'^status\s*=\s*"([^"]+)"', text, re.M)
        status = (m_st.group(1).strip().upper() if m_st else "UNKNOWN")
        found_ids.add(aid.lower())
        if status == "ACTIVE":
            active_count += 1
        elif aid.lower() in critical:
            failed.append(f"Codex任务 {aid} 未激活({status})")

    # 若 context 心跳任务存在且配置了工作区运行审计目录，核查最近 48h 产出活性
    if "context" in found_ids and "context" in critical:
        audit_dir = paths.agents_dir() / "_机制" / "运行审计"
        if audit_dir.is_dir():
            checks = sorted(audit_dir.glob("*_来源检查.md"), key=lambda p: p.stat().st_mtime, reverse=True)
            if checks:
                age_h = round((time.time() - checks[0].stat().st_mtime) / 3600, 1)
                if age_h > 48:
                    failed.append(f"Codex任务 context 产出已停更 {age_h}h")
                elif age_h > 30:
                    warnings.append(f"Codex任务 context 产出距今 {age_h}h")
    return active_count, failed, warnings


def _check_launchagents(profile: dict[str, Any]) -> dict[str, Any]:
    if sys.platform != "darwin":
        return _skip_item(
            num=5,
            item_id="launchagents",
            dim="运行与自动化",
            name="守护进程与定时任务",
            reading="非 macOS 平台（由统一调度器托管）",
            detail="Harness Studio 跨平台由统一调度器托管模块进程，无需 macOS launchd。",
            target="Harness Studio Orchestrator",
        )
    base_kw = [str(k).lower() for k in (profile.get("launchagent_keywords") or []) if str(k).strip()]
    extra_kw = ["daily-brief", "dailysessionhub", "rolemanager", "mindpack", "praiseme", "tinyinbox", "aggregate"]
    keywords = tuple(dict.fromkeys(base_kw + extra_kw))
    la_dir = HOME / "Library" / "LaunchAgents"
    plists = sorted(
        p for p in la_dir.glob("*.plist")
        if keywords and any(k in p.name.lower() for k in keywords)
    ) if la_dir.exists() else []
    res = subprocess.run(["launchctl", "list"], capture_output=True, text=True)
    status_map: dict[str, tuple[str, int]] = {}
    for line in res.stdout.splitlines()[1:]:
        parts = line.split("\t")
        if len(parts) >= 3:
            pid, code, label = parts[0], parts[1], parts[2]
            try:
                exit_code = int(code)
            except ValueError:
                exit_code = 0
            status_map[label] = (pid, exit_code)
    failed: list[str] = []
    warnings: list[str] = []
    running = 0
    for p in plists:
        label = p.stem
        prog_args: list[str] = []
        try:
            with p.open("rb") as f:
                pl = plistlib.load(f)
                if pl.get("Label"):
                    label = str(pl["Label"])
                if isinstance(pl.get("ProgramArguments"), list):
                    prog_args = [str(x) for x in pl["ProgramArguments"]]
        except Exception:
            pass
        pid, code = status_map.get(label, ("-", -1))
        if pid != "-":
            running += 1
        elif code not in (0, -1):
            failed.append(f"{label}(退出码 {code})")
        # 核查脚本目标是否真实存在，捕获静默空转僵尸任务
        for arg in prog_args:
            if arg.startswith("/") and arg.endswith((".sh", ".py", ".mjs", ".js")) and not Path(arg).exists():
                failed.append(f"{label}(目标脚本缺失: {Path(arg).name})")
                break

    auto_active, auto_failed, auto_warn = _inspect_codex_automations(profile)
    failed.extend(auto_failed)
    warnings.extend(auto_warn)

    # 硬活性红灯：任一关键 LaunchAgent 非 0 退出、脚本缺失或关键自动化停摆即 FAIL
    st = "FAIL" if failed else ("WARN" if warnings else "PASS")
    auto_txt = f" · Codex自动化 {auto_active} 项活跃" if (HOME / ".codex" / "automations").is_dir() else ""
    reading = (
        f"LaunchAgent {len(plists)} 项（{running} 运行中 · {len(failed)} 异常）{auto_txt}"
        if plists
        else f"由统一调度器托管 · {len(failed)} 异常{auto_txt}"
    )
    detail_parts = []
    if failed:
        detail_parts.append("硬红灯异常：" + "、".join(failed))
    if warnings:
        detail_parts.append("预警：" + "、".join(warnings))
    return {
        "id": "launchagents",
        "num": 5,
        "dim": "运行与自动化",
        "name": "守护进程与自动化活性",
        "status": st,
        "reading": reading,
        "detail": "；".join(detail_parts) + "。" if detail_parts else "关键守护进程与自动化任务均健康活跃。",
        "target": "~/Library/LaunchAgents/ & ~/.codex/automations/",
    }


def _check_cli_smoke(profile: dict[str, Any]) -> dict[str, Any]:
    required = [str(c) for c in (profile.get("required_clis") or ["python3", "node"]) if str(c).strip()]
    optional = [str(c) for c in (profile.get("optional_clis") or []) if str(c).strip() and str(c) not in required]
    missing_req = [c for c in required if not shutil.which(c)]
    avail_opt = [c for c in optional if shutil.which(c)]
    st = "FAIL" if missing_req else "PASS"
    opt_txt = f" · 可选可用 {', '.join(avail_opt)}" if avail_opt else ""
    return {
        "id": "cli-smoke",
        "num": 6,
        "dim": "运行与自动化",
        "name": "外部 CLI 契约冒烟",
        "status": st,
        "reading": f"核心 CLI {len(required) - len(missing_req)}/{len(required)} 可用{opt_txt}",
        "detail": ("缺少核心依赖：" + ", ".join(missing_req)) if missing_req else "核心运行时均可用；未安装的可选集成 CLI 不扣分。",
        "target": " / ".join(required + optional),
    }


def _list_git_tracked_files(workspace: Path) -> set[str]:
    if not (workspace / ".git").exists():
        return set()
    try:
        res = subprocess.run(
            ["git", "-C", str(workspace), "ls-files", "-z"],
            capture_output=True,
            timeout=5,
        )
        if res.returncode != 0:
            return set()
        return {
            item.decode("utf-8", errors="ignore")
            for item in res.stdout.split(b"\x00")
            if item
        }
    except Exception:
        return set()


def _check_icloud_conflicts(force_refresh: bool = False) -> dict[str, Any]:
    now_ts = time.time()
    if not force_refresh and _ICLOUD_CACHE.get("workspace") == paths.workspace() and (now_ts - float(_ICLOUD_CACHE.get("ts") or 0.0)) < _ICLOUD_CACHE_TTL:
        found = list(_ICLOUD_CACHE.get("found") or [])
    else:
        found = []
        if paths.workspace().exists():
            tracked = _list_git_tracked_files(paths.workspace())
            for root, dirs, files in os.walk(paths.workspace()):
                dirs[:] = [
                    d for d in dirs
                    if d not in (".git", "node_modules", "__pycache__", ".venv", "worktrees")
                ]
                for fn in files:
                    if re.search(r" 2(\.[^.]+)?$", fn):
                        full = Path(root) / fn
                        try:
                            rel = full.relative_to(paths.workspace()).as_posix()
                        except ValueError:
                            rel = ""
                        if rel and rel in tracked:
                            continue
                        found.append(str(full))
                        if len(found) >= 10:
                            break
                if len(found) >= 10:
                    break
        _ICLOUD_CACHE["workspace"] = paths.workspace()
        _ICLOUD_CACHE["ts"] = now_ts
        _ICLOUD_CACHE["found"] = list(found)
    st = "FAIL" if len(found) >= 5 else ("WARN" if found else "PASS")
    return {
        "id": "icloud-conflicts",
        "num": 7,
        "dim": "数据与同步",
        "name": "iCloud 冲突副本",
        "status": st,
        "reading": f"发现 {len(found)} 处冲突副本",
        "detail": (Path(found[0]).name + (" 等" if len(found) > 1 else "")) if found else "工作区未发现 iCloud 冲突副本。",
        "target": "当前工作区/",
    }


def _check_bitable_sync(board: dict[str, Any], profile: dict[str, Any]) -> dict[str, Any]:
    board_dir = resolve_user_path(str(profile.get("board_dir") or paths.csv_files()["issues"].parent), paths.workspace())
    csv_p = board_dir / paths.csv_files()["issues"].name
    if not csv_p.exists():
        return _skip_item(
            num=8,
            item_id="bitable-sync",
            dim="数据与同步",
            name="飞书与本地同步新鲜度",
            reading="未接入飞书双轨看板",
            detail="未检测到本地双轨看板 CSV，如需启用请配置飞书多维表同步或在 profile.json 指定 board_dir。",
            target=str(csv_p),
        )
    age_hours = round((time.time() - csv_p.stat().st_mtime) / 3600, 1)
    bad_data = [c for c in board["conflicts"] if c["type"] in ("编号重复", "空壳记录")]
    if bad_data:
        st = "FAIL"
    elif age_hours > 48:
        st = "WARN"
    else:
        st = "PASS"
    return {
        "id": "bitable-sync",
        "num": 8,
        "dim": "数据与同步",
        "name": "飞书与本地同步新鲜度",
        "status": st,
        "reading": f"{age_hours} 小时前同步 · {len(bad_data)} 处脏数据",
        "detail": "检查本地双轨看板 CSV 是否新鲜、是否存在编号撞车或空壳行。",
        "target": str(csv_p),
    }


def _check_backup_coverage(profile: dict[str, Any]) -> dict[str, Any]:
    bdir = resolve_user_path(str(profile.get("backup_dir") or paths.backup_dir()), paths.workspace())
    cnt = len(list(bdir.iterdir())) if bdir.exists() else 0
    if cnt == 0:
        return _skip_item(
            num=9,
            item_id="backup-coverage",
            dim="数据与同步",
            name="关键备份覆盖度",
            reading="尚无规则变更备份（全新环境）",
            detail="首次通过系统中控修改规则配置时将自动生成回滚备份，空工作区不计入警告。",
            target=str(bdir),
        )
    return {
        "id": "backup-coverage",
        "num": 9,
        "dim": "数据与同步",
        "name": "关键备份覆盖度",
        "status": "PASS",
        "reading": f"已有 {cnt} 份规则配置备份",
        "detail": "每次正式修改系统规则前保留可回滚备份。",
        "target": str(bdir),
    }


def _check_weekly_rhythm(profile: dict[str, Any]) -> dict[str, Any]:
    now_ts = time.time()
    candidates = [str(p) for p in (profile.get("rhythm_paths") or []) if str(p).strip()]
    wk = find_first_existing(candidates, paths.workspace())

    brief_dir_raw = str(profile.get("daily_brief_dir") or "00_专注区/每日交接").strip()
    brief_dir = resolve_user_path(brief_dir_raw, paths.workspace())
    latest_brief: Path | None = None
    if brief_dir.is_dir():
        mds = [p for p in brief_dir.glob("*.md") if p.is_file() and not p.name.startswith(".")]
        if mds:
            latest_brief = max(mds, key=lambda p: p.stat().st_mtime)

    board_dir = resolve_user_path(str(profile.get("board_dir") or paths.csv_files()["projects"].parent), paths.workspace())
    proj_csv = board_dir / paths.csv_files()["projects"].name
    has_proj = proj_csv.exists()

    if wk is None and latest_brief is None and not has_proj:
        return _skip_item(
            num=10,
            item_id="weekly-rhythm",
            dim="节奏与迭代",
            name="早晚盘与周节奏新鲜度",
            reading="未配置早晚盘或周节奏文件",
            detail=f"未在工作区发现每日交接、项目总表或周节奏文件，可在 {GLOBAL_PROFILE_PATH.name} 配置路径。",
            target=str(GLOBAL_PROFILE_PATH),
        )

    level = 0  # 0=PASS, 1=WARN, 2=FAIL
    reading_parts: list[str] = []
    alerts: list[str] = []

    if latest_brief is not None:
        brief_h = round((now_ts - latest_brief.stat().st_mtime) / 3600, 1)
        reading_parts.append(f"早晚盘 {brief_h}h 前")
        if brief_h > 48:
            level = max(level, 2)
            alerts.append(f"每日交接({latest_brief.name})已 {brief_h}h 未更新(>48h 红灯)")
        elif brief_h > 24:
            level = max(level, 1)
            alerts.append(f"每日交接已 {brief_h}h 未更新")
    elif brief_dir.is_dir():
        level = max(level, 2)
        reading_parts.append("早晚盘空目录")
        alerts.append("每日交接目录存在但无交接记录")

    if has_proj:
        proj_h = round((now_ts - proj_csv.stat().st_mtime) / 3600, 1)
        reading_parts.append(f"项目总表 {proj_h}h 前")
        if proj_h > 48:
            level = max(level, 2)
            alerts.append(f"01_项目总表.csv 已 {proj_h}h 未更新(>48h 红灯)")
        elif proj_h > 36:
            level = max(level, 1)
            alerts.append(f"01_项目总表.csv 已 {proj_h}h 未更新")

    if wk is not None:
        days = round((now_ts - wk.stat().st_mtime) / 86400, 1)
        reading_parts.append(f"周文件 {days} 天前")
        if days > 7:
            level = max(level, 2)
            alerts.append(f"周节奏文件超 7 天未更新({days} 天)")
        elif days > 3:
            level = max(level, 1)

    st = "FAIL" if level >= 2 else ("WARN" if level == 1 else "PASS")
    return {
        "id": "weekly-rhythm",
        "num": 10,
        "dim": "节奏与迭代",
        "name": "早晚盘与周节奏新鲜度",
        "status": st,
        "reading": " · ".join(reading_parts),
        "detail": ("；".join(alerts) + "。") if alerts else "早晚盘、项目总表(≤48h)与周节奏(≤3天)均保持同步。",
        "target": str(brief_dir if brief_dir.is_dir() else (wk or proj_csv)),
    }


def _check_stalled_projects(profile: dict[str, Any]) -> dict[str, Any]:
    board_dir = resolve_user_path(str(profile.get("board_dir") or paths.csv_files()["projects"].parent), paths.workspace())
    proj_csv = board_dir / paths.csv_files()["projects"].name
    if not proj_csv.exists():
        return _skip_item(
            num=11,
            item_id="stalled-projects",
            dim="节奏与迭代",
            name="停滞项目检查",
            reading="未接入项目总表",
            detail="未检测到本地项目总表 CSV，接入看板后将自动追踪超 5 天未推进的项目。",
            target=str(proj_csv),
        )
    stalled = []
    import csv
    now = datetime.now()
    with proj_csv.open("r", encoding="utf-8-sig") as f:
        for row in csv.DictReader(f):
            if (row.get("状态") or "").strip() != "推进中":
                continue
            dt_str = (row.get("最后活跃日期") or "").strip()
            try:
                if (now - datetime.strptime(dt_str, "%Y-%m-%d")).days > 5:
                    stalled.append(row.get("项目名称") or row.get("项目编号"))
            except ValueError:
                pass
    st = "WARN" if stalled else "PASS"
    return {
        "id": "stalled-projects",
        "num": 11,
        "dim": "节奏与迭代",
        "name": "停滞项目检查",
        "status": st,
        "reading": f"{len(stalled)} 个推进中项目超 5 天未更新",
        "detail": ("停滞项目：" + "、".join(stalled[:4])) if stalled else "全部推进中项目均有近期更新。",
        "target": str(proj_csv),
    }


def _check_backlog(board: dict[str, Any], profile: dict[str, Any]) -> dict[str, Any]:
    board_dir = resolve_user_path(str(profile.get("board_dir") or paths.csv_files()["issues"].parent), paths.workspace())
    issues_csv = board_dir / paths.csv_files()["issues"].name
    if not issues_csv.exists():
        return _skip_item(
            num=12,
            item_id="backlog",
            dim="节奏与迭代",
            name="改进看板积压",
            reading="未接入改进看板",
            detail="未检测到改进看板数据源，接入后将自动统计待处理与待实测积压。",
            target=str(issues_csv),
        )
    pending = board["counts"]["pending"]
    testing = board["counts"]["testing"]
    total_open = pending + testing
    if total_open > 10 or testing > 3:
        st = "FAIL"
    elif total_open >= 7 or testing >= 2:
        st = "WARN"
    else:
        st = "PASS"
    gate_msg = (
        "已触发硬减法门禁（未闭环 > 10 条或待实测 > 3 条）：冻结新增一切 Harness 需求，先关单或裁剪。"
        if st == "FAIL"
        else "硬减法门禁：控制未闭环 ≤ 10 条、待新窗口实测 ≤ 3 条。"
    )
    return {
        "id": "backlog",
        "num": 12,
        "dim": "节奏与迭代",
        "name": "改进看板积压与门禁",
        "status": st,
        "reading": f"未闭环 {total_open} 条（待处理 {pending} · 待实测 {testing}）",
        "detail": gate_msg,
        "target": str(issues_csv),
    }


def _load_recent_insights(profile: dict[str, Any]) -> list[dict[str, str]]:
    insights: list[dict[str, str]] = []
    # 读取配置化的后台日志源（跳过不存在的路径）
    raw_sources = profile.get("log_sources") or []
    log_sources: list[tuple[str, Path]] = []
    for entry in raw_sources:
        if isinstance(entry, dict) and entry.get("label") and entry.get("path"):
            log_sources.append((str(entry["label"]), resolve_user_path(str(entry["path"]), paths.workspace())))
    for label, p in log_sources:
        if not p.exists():
            continue
        try:
            lines = p.read_text(encoding="utf-8", errors="ignore").splitlines()[-20:]
            err_lines = [ln for ln in lines if any(k in ln.lower() for k in ("error", "traceback", "fail", "exception"))]
            if err_lines:
                insights.append({
                    "source": label,
                    "level": "warn",
                    "text": err_lines[-1][:140],
                })
            elif lines:
                insights.append({
                    "source": label,
                    "level": "ok",
                    "text": f"近期运行平稳 · 最新记录：{lines[-1][:90]}",
                })
        except Exception:
            pass
    return insights


def load_health_history(limit: int = 14) -> list[dict[str, Any]]:
    if not HEALTH_HISTORY_PATH.exists():
        return []
    rows = []
    for line in HEALTH_HISTORY_PATH.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            rows.append(json.loads(line))
        except Exception:
            pass
    return rows[-limit:]


def run_health_check(save_snapshot: bool = False, force_refresh: bool = False) -> dict[str, Any]:
    profile = load_health_profile()
    disabled = {str(x).strip() for x in (profile.get("disabled_checks") or []) if str(x).strip()}
    board = load_board_data()
    items = [
        _check_entry_size(profile),
        _check_memory_freshness(profile),
        _check_roles_and_skills(),
        _check_hooks_effective(profile),
        _check_launchagents(profile),
        _check_cli_smoke(profile),
        _check_icloud_conflicts(force_refresh=force_refresh or save_snapshot),
        _check_bitable_sync(board, profile),
        _check_backup_coverage(profile),
        _check_weekly_rhythm(profile),
        _check_stalled_projects(profile),
        _check_backlog(board, profile),
    ]
    for it in items:
        if it["id"] in disabled and it["status"] != "SKIP":
            it["status"] = "SKIP"
            it["reading"] = "已在配置中静默"
            it["detail"] = f"已通过 disabled_checks 静默此项（{GLOBAL_PROFILE_PATH.name}）。"

    dim_names = ["上下文负载", "运行与自动化", "数据与同步", "节奏与迭代"]
    dims = []
    scored_dims = []
    for dn in dim_names:
        sub = [x for x in items if x["dim"] == dn]
        active = [x for x in sub if x["status"] in STATUS_SCORE]
        score = round(sum(STATUS_SCORE[x["status"]] for x in active) / len(active)) if active else 100
        if active:
            scored_dims.append(score)
        dims.append({
            "name": dn,
            "score": score,
            "active": len(active),
            "pass": sum(1 for x in sub if x["status"] == "PASS"),
            "warn": sum(1 for x in sub if x["status"] == "WARN"),
            "fail": sum(1 for x in sub if x["status"] == "FAIL"),
            "skip": sum(1 for x in sub if x["status"] == "SKIP"),
        })

    overall = round(sum(scored_dims) / len(scored_dims)) if scored_dims else 100
    now_str = time.strftime("%Y-%m-%d %H:%M")

    if save_snapshot:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        snap = {
            "ts": now_str,
            "score": overall,
            "dims": {d["name"]: d["score"] for d in dims},
            "pass": sum(1 for x in items if x["status"] == "PASS"),
            "warn": sum(1 for x in items if x["status"] == "WARN"),
            "fail": sum(1 for x in items if x["status"] == "FAIL"),
            "skip": sum(1 for x in items if x["status"] == "SKIP"),
        }
        with HEALTH_HISTORY_PATH.open("a", encoding="utf-8") as f:
            f.write(json.dumps(snap, ensure_ascii=False) + "\n")

    history = load_health_history()
    if not history:
        history = [{"ts": now_str, "score": overall}]

    return {
        "ok": True,
        "checked_at": now_str,
        "score": overall,
        "profile_sources": profile.get("_sources") or [],
        "counts": {
            "pass": sum(1 for x in items if x["status"] == "PASS"),
            "warn": sum(1 for x in items if x["status"] == "WARN"),
            "fail": sum(1 for x in items if x["status"] == "FAIL"),
            "skip": sum(1 for x in items if x["status"] == "SKIP"),
        },
        "dimensions": dims,
        "items": items,
        "history": history,
        "insights": _load_recent_insights(profile),
    }
