"""Skill 资产盘点、多端部署识别、真实调用统计与健康洞察引擎。

Phase 2 起统一复用 shared/workflow_discovery.py：
1. 7 源技能盘点：覆盖全局 ~/.agents、Gemini/Claude/Codex 全局、工作区与插件目录，按 realpath 去重。
2. 跨三端真实调用统计：汇总 Antigravity、Claude Code、Codex 工具调用记录，防系统提示污染。
3. 动态工作流聚类与角色归口：彻底移除硬编码白名单，与角色管理共用同一套聚类规则。
"""
from __future__ import annotations

import datetime
import json
import shutil
import sys
import time
from pathlib import Path
from typing import Any

import paths
from paths import HOME, DATA_DIR

_SHARED_DIR = Path(__file__).resolve().parents[3] / "shared"
if str(_SHARED_DIR) not in sys.path:
    sys.path.insert(0, str(_SHARED_DIR))
import workflow_discovery

BRAIN_DIR = HOME / ".gemini" / "antigravity" / "brain"
TRASH_SKILLS_DIR = DATA_DIR / "trash" / "skills"

_CACHE: dict[str, Any] = {}
_CACHE_TTL = 30.0


def _clear_cache() -> None:
    _CACHE.clear()


def _fmt_mtime(ts: float) -> str:
    if not ts:
        return ""
    return time.strftime("%m-%d %H:%M", time.localtime(ts))


def _fmt_date(ts: float) -> str:
    if not ts:
        return ""
    return time.strftime("%Y-%m-%d", time.localtime(ts))


def _collect_roles_for_discovery() -> list[dict[str, Any]]:
    """Build lightweight active-role inventory (partner + plugins + workspace experts) for shared discovery."""
    cfg = workflow_discovery.studio_config()
    roles: list[dict[str, Any]] = []

    # 1. Partner (workspace root AGENTS.md / SOUL.md)
    if paths.workspace().exists() and any((paths.workspace() / f).is_file() for f in ("AGENTS.md", "SOUL.md", "USER.md", "MEMORY.md")):
        pname = str(cfg.get("assistantName") or "").strip() or "主搭档"
        roles.append({
            "id": "__partner__",
            "name": pname,
            "org_tier": "partner",
            "real_path": str(paths.workspace()),
            "triggers": [f"@@{pname}"],
            "summary": "工作区总控主搭档，负责日常对话与全局协同",
        })

    # 2. Suite & installed plugins with PERSONA.md
    seen_plugin_ids: set[str] = set()
    for pinfo in workflow_discovery.scan_plugin_personas(cfg):
        pid = str(pinfo.get("id") or "")
        if not pid or pid in seen_plugin_ids:
            continue
        seen_plugin_ids.add(pid)
        pdir = Path(pinfo["path"])
        trigs = list(pinfo.get("triggers") or []) or workflow_discovery.declared_triggers(pdir / "PERSONA.md")
        roles.append({
            "id": pid,
            "plugin_id": pid,
            "name": str(pinfo.get("name") or pid),
            "org_tier": "plugin",
            "real_path": str(pdir),
            "triggers": trigs,
            "summary": f"套件内置插件角色（{pinfo.get('name') or pid}）",
        })

    # 3. User-created workspace experts in 06_Agents/
    if paths.agents_dir().exists():
        for d in sorted(paths.agents_dir().iterdir()):
            if not d.is_dir() or d.name.startswith(".") or d.name.startswith("_"):
                continue
            ident = d / "identity.md"
            summary = ""
            if ident.is_file():
                try:
                    raw = ident.read_text(encoding="utf-8", errors="ignore")[:1200]
                    for ln in raw.splitlines():
                        s = ln.strip()
                        if s.startswith(">") and ("职责" in s or "定位" in s):
                            summary = s.lstrip("> ").strip()
                            break
                except OSError:
                    pass
            roles.append({
                "id": d.name,
                "name": d.name,
                "org_tier": "expert",
                "real_path": str(d.resolve()),
                "triggers": [f"@@{d.name}"],
                "summary": summary or d.name,
            })

    return roles


def scan_skills_inventory(days: int = 30, force_refresh: bool = False) -> dict[str, Any]:
    cache_key = f"{paths.workspace()}:days:{days}"
    now_ts = time.time()
    cached = _CACHE.get(cache_key)
    if not force_refresh and cached and (now_ts - cached["ts"]) < _CACHE_TTL:
        return cached["data"]

    cfg = workflow_discovery.studio_config()
    roles = _collect_roles_for_discovery()
    # Use shared engine (single source of truth with role-manager)
    analysis = workflow_discovery.analyze_workflows(
        days=days,
        roles=roles,
        force_refresh=force_refresh,
        config=cfg,
        workspace=paths.workspace(),
    )

    installed_skills: list[dict[str, Any]] = analysis.get("installed_skills") or []
    broken_links: list[dict[str, Any]] = analysis.get("broken_links") or []
    inv_stats: dict[str, dict[str, Any]] = analysis.get("skill_stats") or {}
    ana_summary: dict[str, Any] = analysis.get("summary") or {}

    now_ts_for_age = time.time()
    skills: list[dict[str, Any]] = []

    for rec in installed_skills:
        name = rec["name"]
        st = inv_stats.get(name) or inv_stats.get(rec["display_name"]) or {}
        calls = int(st.get("calls") or 0)
        is_heavy = float(rec["size_kb"]) >= 12.0
        age_days = int((now_ts_for_age - float(rec["updated_ts"])) / 86400) if rec.get("updated_ts") else 0
        is_stale_old = age_days >= 90 and calls == 0 and bool(rec.get("writable", True))
        is_heavy_low = is_heavy and calls <= 1 and bool(rec.get("writable", True))

        advices: list[str] = []
        if rec["deploy_status"] == "duplicated":
            srcs = "、".join(e["source"] for e in rec["entries"] if e.get("writable", True))
            advices.append(f"在 {srcs} 各存了一份独立文件，容易改一处漏另一处，建议保留一份源文件、其余改为快捷方式指向同一份。")
        if is_heavy_low:
            advices.append(f"正文体积 {rec['size_kb']} KB（约 {round(rec['est_tokens'] / 1000, 1)}K tokens）但近期仅调用 {calls} 次，占上下文高、使用少，建议精简或移出。")
        elif is_heavy:
            advices.append(f"正文体积 {rec['size_kb']} KB（约 {round(rec['est_tokens'] / 1000, 1)}K tokens），触发时占上下文较多，建议把长案例拆进子文件按需读取。")
        if is_stale_old:
            advices.append(f"最后更新于 {_fmt_date(rec['updated_ts'])}（距今 {age_days} 天）且近期无调用记录，若已不再使用可直接移出当前系统。")

        skills.append({
            **rec,
            "updated_date": _fmt_date(rec["updated_ts"]),
            "age_days": age_days,
            "calls": calls,
            "session_count": int(st.get("session_count") or 0),
            "by_source": dict(st.get("by_source") or {"antigravity": 0, "claude": 0, "codex": 0}),
            "last_called_at": str(st.get("last_called_at") or ""),
            "last_called_ts": float(st.get("last_called_ts") or 0.0),
            "recent_sessions": list(st.get("recent_sessions") or []),
            "is_heavy": is_heavy,
            "is_heavy_low": is_heavy_low,
            "is_stale_old": is_stale_old,
            "needs_optimize": bool(advices),
            "advice": " ".join(advices),
        })

    skills.sort(key=lambda x: (-x["calls"], -x["last_called_ts"], x["name"].lower()))

    active_skills = [s for s in skills if s["calls"] > 0]
    duplicated_skills = [s for s in skills if s["deploy_status"] == "duplicated"]
    shared_skills = [s for s in skills if s["deploy_status"] == "shared"]
    heavy_skills = [s for s in skills if s["is_heavy"]]
    heavy_low_skills = sorted([s for s in skills if s["is_heavy_low"]], key=lambda x: (-x["size_kb"], x["calls"]))
    stale_old_skills = sorted([s for s in skills if s["is_stale_old"]], key=lambda x: (-x["age_days"], -x["size_kb"]))
    optimize_skills = [s for s in skills if s["needs_optimize"]]
    top_called = active_skills[:6]

    # 聚类 1：可直接清理（仅限用户可写目录中的失效快捷方式与重复实体副本，不动插件内置技能）
    cleanable_items: list[dict[str, Any]] = []
    for b in broken_links:
        cleanable_items.append({
            "kind": "broken",
            "name": b["name"],
            "source": b["source"],
            "dir_path": b["path"],
            "reason": "失效快捷方式（指向的目标目录已不存在），可直接一键清理。",
            "safe_auto": True,
        })
    for s in duplicated_skills:
        writable_entries = [e for e in s["entries"] if e.get("writable", True)]
        if len(writable_entries) < 2:
            continue
        entries = sorted(writable_entries, key=lambda e: (0 if "全局" in e["source"] else 1, e["dir_path"]))
        keep = entries[0]
        seen_real = {keep.get("real_dir")}
        for dup in entries[1:]:
            if dup.get("real_dir") in seen_real:
                continue
            seen_real.add(dup.get("real_dir"))
            cleanable_items.append({
                "kind": "duplicate_copy",
                "name": s["name"],
                "source": dup["source"],
                "dir_path": dup["dir_path"],
                "keep_source": keep["source"],
                "reason": f"与「{keep['source']}」重复安装，建议移出此冗余副本（会安全移入回收站）。",
                "safe_auto": False,
            })

    # 聚类 2：可收归到已有角色（动态来自 shared/workflow_discovery.py）
    role_assign_groups: list[dict[str, Any]] = []
    for g in analysis.get("assign_to_existing") or []:
        role_assign_groups.append({
            "role": g["role"],
            "role_id": g.get("role_id", ""),
            "org_tier": g.get("org_tier", ""),
            "count": g["count"],
            "skills": g["skills"],
            "advice": g["advice"],
        })

    # 聚类 3：工作流聚类 / 可聚成专属角色（动态来自 shared/workflow_discovery.py，取代旧版硬编码白名单）
    scene_merge_groups: list[dict[str, Any]] = []
    for cl in analysis.get("workflow_clusters") or []:
        cl_skills = cl.get("skills") or []
        if len(cl_skills) < 2:
            continue
        scene_merge_groups.append({
            "id": cl["id"],
            "title": cl["title"],
            "kind": cl["kind"],
            "score": cl["score"],
            "sessions_count": cl["sessions_count"],
            "active_weeks": cl["active_weeks"],
            "advice": cl["evidence"],
            "count": len(cl_skills),
            "total_kb": cl["total_kb"],
            "skills": [
                {
                    "name": x["name"],
                    "size_kb": x["size_kb"],
                    "calls": x["calls"],
                    "session_count": x["session_count"],
                    "primary_path": x["primary_path"],
                    "primary_dir": x["primary_dir"],
                }
                for x in cl_skills[:12]
            ],
        })

    optimize_clusters = {
        "cleanable": cleanable_items,
        "role_assign": role_assign_groups,
        "scene_merge": scene_merge_groups,
        "shared_skills": analysis.get("keep_as_shared") or [],
        "heavy_low": [
            {
                "name": x["name"], "size_kb": x["size_kb"], "calls": x["calls"],
                "description": x["description"], "deploy_label": x["deploy_label"],
                "primary_path": x["primary_path"], "primary_dir": x["primary_dir"],
            }
            for x in heavy_low_skills
        ],
        "stale_old": [
            {
                "name": x["name"], "size_kb": x["size_kb"], "calls": x["calls"],
                "updated_date": x["updated_date"], "age_days": x["age_days"],
                "description": x["description"], "deploy_label": x["deploy_label"],
                "primary_path": x["primary_path"], "primary_dir": x["primary_dir"],
            }
            for x in stale_old_skills
        ],
    }

    insights: list[dict[str, Any]] = []
    range_txt = f"近 {days} 天" if days > 0 else "全部历史"
    by_src = ana_summary.get("by_source") or {}
    if active_skills:
        top3 = "、".join(f"{s['name']}({s['calls']}次)" for s in active_skills[:3])
        active_pct = round(len(active_skills) * 100 / max(1, len(skills)))
        insights.append({
            "id": "active-top",
            "tone": "ok",
            "filter": "called",
            "title": f"{range_txt}跨三端共 {len(active_skills)} 个技能留下真实调用记录（占 {active_pct}%）",
            "detail": (
                f"覆盖 Antigravity {by_src.get('antigravity', 0)} / Claude {by_src.get('claude', 0)} / Codex {by_src.get('codex', 0)} 场会话；"
                f"最常触发：{top3}。"
            ),
        })
    else:
        insights.append({
            "id": "active-none",
            "tone": "muted",
            "filter": "all",
            "title": f"{range_txt}内未检测到跨端 SKILL.md 真实调用记录",
            "detail": "可切换为「近 30 天」或「全部」查看更长周期的调用证据。",
        })

    if scene_merge_groups:
        cl_names = "、".join(g["title"] for g in scene_merge_groups[:4])
        insights.append({
            "id": "workflow-clusters",
            "tone": "blue",
            "filter": "optimize",
            "title": f"发现 {len(scene_merge_groups)} 组可角色化或协同收口的技能工作流",
            "detail": f"包括 {cl_names}；与角色管理「工作流发现」同源，可直接去优化建议查看或建角。",
        })

    if duplicated_skills:
        names = "、".join(s["name"] for s in duplicated_skills[:5])
        insights.append({
            "id": "duplicated",
            "tone": "warn",
            "filter": "duplicated",
            "title": f"发现 {len(duplicated_skills)} 个技能重复安装了多份",
            "detail": f"涉及 {names}。各目录互不同步、改一处易漏另一处，建议合并为同一份源文件。",
        })

    if heavy_skills:
        names = "、".join(f"{s['name']}({s['size_kb']}KB)" for s in heavy_skills[:4])
        insights.append({
            "id": "heavy",
            "tone": "blue",
            "filter": "heavy",
            "title": f"{len(heavy_skills)} 个技能正文偏大（≥12 KB）",
            "detail": f"如 {names}，触发加载时会占较多上下文，可将长案例下沉到独立参考文件。",
        })

    if broken_links:
        names = "、".join(b["name"] for b in broken_links[:4])
        insights.append({
            "id": "broken",
            "tone": "fail",
            "filter": "optimize",
            "title": f"存在 {len(broken_links)} 处失效技能快捷方式",
            "detail": f"失效项：{names}（原目标目录已不存在，点开「优化建议」可直接清理）。",
        })

    result = {
        "ok": True,
        "days": days,
        "scanned_at": datetime.datetime.now().strftime("%H:%M:%S"),
        "summary": {
            "total": len(skills),
            "active": len(active_skills),
            "total_calls": int(ana_summary.get("total_skill_calls") or 0),
            "scanned_sessions": int(ana_summary.get("scanned_sessions") or 0),
            "by_source": by_src,
            "workflow_clusters": len(scene_merge_groups),
            "duplicated": len(duplicated_skills),
            "shared": len(shared_skills),
            "heavy": len(heavy_skills),
            "heavy_low": len(heavy_low_skills),
            "stale_old": len(stale_old_skills),
            "broken": len(broken_links),
            "cleanable": len(cleanable_items),
            "optimize": len(optimize_skills) + len(broken_links),
        },
        "top_called": [
            {"name": s["name"], "calls": s["calls"], "session_count": s["session_count"], "last_called_at": s["last_called_at"]}
            for s in top_called
        ],
        "insights": insights,
        "broken_links": broken_links,
        "optimize_clusters": optimize_clusters,
        "skills": skills,
    }
    _CACHE[cache_key] = {"ts": now_ts, "data": result}
    return result


def _writable_skill_roots() -> list[Path]:
    """Only user-writable skill roots can be removed; plugin-bundled skills stay protected."""
    cfg = workflow_discovery.studio_config()
    return [
        Path(r["path"])
        for r in workflow_discovery.skill_roots(config=cfg, workspace=paths.workspace(), include_plugins=False)
        if r.get("writable")
    ]


def _is_direct_skill_child(target: Path) -> bool:
    """安全校验：只允许移除白名单可写技能根目录下的直接子目录或软链，禁止越界或删插件内置技能。"""
    for root in _writable_skill_roots():
        if not root.exists():
            continue
        try:
            if target.parent.resolve() == root.resolve() and not target.name.startswith("."):
                return True
        except Exception:
            continue
    return False


def remove_skill_entry(dir_path_str: str, remove_all_entries: bool = False, skill_name: str = "") -> dict[str, Any]:
    """将指定技能安全移出当前系统：软链直接解除，实体目录移入 ~/.system-control/trash/skills/ 可随时恢复。"""
    targets: list[Path] = []
    if remove_all_entries and skill_name:
        for root in _writable_skill_roots():
            cand = root / skill_name
            if cand.exists() or cand.is_symlink():
                targets.append(cand)
    elif dir_path_str:
        targets.append(Path(dir_path_str).expanduser())

    if not targets:
        return {"ok": False, "error": "未找到可移出的用户技能入口（插件自带技能受保护不可移除）"}

    removed: list[dict[str, str]] = []
    errors: list[str] = []
    stamp = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")

    for target in targets:
        if not _is_direct_skill_child(target):
            errors.append(f"路径不在允许的用户技能目录内：{target}")
            continue
        if not target.exists() and not target.is_symlink():
            errors.append(f"入口已不存在：{target}")
            continue
        try:
            if target.is_symlink():
                target.unlink()
                removed.append({"path": str(target), "mode": "unlink", "backup": ""})
            else:
                TRASH_SKILLS_DIR.mkdir(parents=True, exist_ok=True)
                dest = TRASH_SKILLS_DIR / f"{stamp}_{target.name}"
                idx = 1
                while dest.exists():
                    dest = TRASH_SKILLS_DIR / f"{stamp}_{target.name}_{idx}"
                    idx += 1
                shutil.move(str(target), str(dest))
                (dest / ".removed_meta.json").write_text(
                    json.dumps({"original_path": str(target), "removed_at": stamp}, ensure_ascii=False, indent=2),
                    encoding="utf-8",
                )
                removed.append({"path": str(target), "mode": "trash", "backup": str(dest)})
        except Exception as exc:
            errors.append(f"移出 {target.name} 失败：{exc}")

    _clear_cache()
    if not removed and errors:
        return {"ok": False, "error": "；".join(errors)}
    return {
        "ok": True,
        "removed": removed,
        "errors": errors,
        "trash_dir": str(TRASH_SKILLS_DIR),
    }


def cleanup_skill_entries(paths: list[str]) -> dict[str, Any]:
    """批量安全移出多个指定技能入口（用于「可直接清理」聚类一键清理）。"""
    all_removed: list[dict[str, str]] = []
    all_errors: list[str] = []
    for p in paths or []:
        res = remove_skill_entry(str(p))
        if res.get("ok"):
            all_removed.extend(res.get("removed") or [])
            all_errors.extend(res.get("errors") or [])
        else:
            all_errors.append(str(res.get("error") or f"清理失败：{p}"))
    _clear_cache()
    return {
        "ok": bool(all_removed) or not all_errors,
        "removed": all_removed,
        "errors": all_errors,
        "trash_dir": str(TRASH_SKILLS_DIR),
    }
