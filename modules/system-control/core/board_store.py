"""飞书双轨四表读写、六类互斥分类、冲突检测与增益指标管理。"""
from __future__ import annotations

import csv
import json
import os
import re
import subprocess
import sys
import time
from collections import Counter
from pathlib import Path
from typing import Any

import paths
from paths import HOME

# 6 个互斥一级分类
CATEGORIES = [
    "规则与表达边界",
    "记忆与知识路由",
    "自动化与脚本链路",
    "插件与交互界面",
    "多角色协作机制",
    "可观测与体检",
]

# 兼容旧飞书标签到新 6 类的一级映射
LEGACY_TO_CATEGORY = {
    "入口与规则膨胀": "规则与表达边界",
    "规则太长导致忽略": "规则与表达边界",
    "记忆冲突或失效": "记忆与知识路由",
    "目录与版本秩序": "记忆与知识路由",
    "定时与自动化断联": "自动化与脚本链路",
    "客户端兼容": "自动化与脚本链路",
    "前端与交互体验": "插件与交互界面",
    "外部新玩法引入": "插件与交互界面",
    "跨角色交接漏项": "多角色协作机制",
}

# 新 6 类写回飞书时的兼容主标签（保证不触发飞书单选枚举报错）
CATEGORY_TO_FEISHU_TYPE = {
    "规则与表达边界": "入口与规则膨胀",
    "记忆与知识路由": "记忆冲突或失效",
    "自动化与脚本链路": "定时与自动化断联",
    "插件与交互界面": "外部新玩法引入",
    "多角色协作机制": "跨角色交接漏项",
    "可观测与体检": "定时与自动化断联",
}

# 改动后对 Harness 性能的 5 项增益维度映射
CATEGORY_TO_GAIN = {
    "规则与表达边界": {"label": "上下文瘦身 / 交付合规", "metric": "入口体积 & check_slop 一次通过率"},
    "记忆与知识路由": {"label": "首次命中率提升", "metric": "减少纠偏次数 & 记忆活跃占比"},
    "自动化与脚本链路": {"label": "自动化稳定率", "metric": "近 7 天后台任务成功率 & 零异常退出"},
    "插件与交互界面": {"label": "操作减步数", "metric": "高频动作点击/跳转步数缩短"},
    "多角色协作机制": {"label": "跨角色少返工", "metric": "交接一次对齐率 & 重复动作减少"},
    "可观测与体检": {"label": "异常早发现", "metric": "问题主动拦截率 & 体检覆盖面"},
}


def _read_csv(path: Path) -> list[dict[str, str]]:
    if not path.exists():
        return []
    with path.open("r", encoding="utf-8-sig", newline="") as f:
        return [dict(row) for row in csv.DictReader(f)]


def _normalize_status(raw: str) -> str:
    s = (raw or "").strip()
    if s in ("待新窗口实测", "待测试", "待新开窗口实测"):
        return "待新窗口实测"
    if s in ("已关闭", "已完成"):
        return "已关闭"
    if s in ("已排期",):
        return "已排期"
    if s in ("暂缓",):
        return "暂缓"
    return "待处理"


def _normalize_severity(raw: str) -> str:
    s = (raw or "").strip()
    if "最高" in s or "P0" in s.upper():
        return "P0 阻塞运行"
    if "P1" in s.upper() or "频繁" in s:
        return "P1 反复摩擦"
    return "P2 体验优化"


def _classify_issue(row: dict[str, str]) -> str:
    title = (row.get("标题") or "") + " " + (row.get("复现语句与现象") or "") + " " + (row.get("预计改动位置") or "")
    legacy = (row.get("问题类型") or "").strip()
    if any(k in title for k in ("体检", "健康度", "healthcheck", "监控")):
        return "可观测与体检"
    if any(k in title for k in ("看板", "Skill", "插件", "阅读卡", "柔光", "Session", "暗号", "界面")):
        if "飞书" in title and "cli" in title.lower():
            return "自动化与脚本链路"
        return "插件与交互界面"
    if any(k in title for k in ("说人话", "黑话", "短标题", "AGENTS.md", "GEMINI.md", "主体性", "表达")):
        return "规则与表达边界"
    if any(k in title for k in ("记忆", "认错人", "群与双人", "语音", "短文件名", "草稿", "归档")):
        return "记忆与知识路由"
    if any(k in title for k in ("跨角色", "双角色", "跨窗口", "交接")):
        return "多角色协作机制"
    if any(k in title for k in ("lark-cli", "定时", "日记", "早晚盘", "Git", "长连接", "tiny-inbox", "收件箱", "Markdown")):
        return "自动化与脚本链路"
    return LEGACY_TO_CATEGORY.get(legacy, "自动化与脚本链路")


def _parse_issue_num(code: str) -> int:
    m = re.search(r"H-(\d+)", code or "")
    return int(m.group(1)) if m else 0


def _parse_idea_num(code: str) -> int:
    m = re.search(r"IDEA-(\d+)", code or "")
    return int(m.group(1)) if m else 0


def detect_conflicts(issues: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """自动识别需求之间的真实冲突与数据异常。"""
    conflicts: list[dict[str, Any]] = []

    # 1. 编号重复检查
    code_counts = Counter(i["code"] for i in issues if i["code"])
    for code, cnt in code_counts.items():
        if cnt > 1:
            conflicts.append({
                "id": f"dup-{code}",
                "level": "high",
                "type": "编号重复",
                "title": f"发现 {cnt} 条记录共用编号 {code}",
                "related": [code],
                "advice": "使用页面内「新建需求」自动递增编号，并将重复单重编为新号。",
            })

    # 2. 空壳脏行检查
    empties = [i for i in issues if not i["title"].strip()]
    if empties:
        conflicts.append({
            "id": "empty-rows",
            "level": "high",
            "type": "空壳记录",
            "title": f"表内存在 {len(empties)} 条无标题空行",
            "related": [e["code"] or e["record_id"] for e in empties],
            "advice": "在飞书多维表删除误插空行，避免统计失真。",
        })

    # 仅对「待处理 / 已排期」需求做前瞻冲突检测；已进入待新窗口实测或暂缓/关闭的单不再重复告警
    pending_issues = [i for i in issues if i["status"] in ("待处理", "已排期")]

    # 3. 规则加法 vs 入口瘦身容量冲突
    rule_adds = [
        i for i in pending_issues
        if any(k in (i["target"] + " " + i["title"]) for k in ("AGENTS.md", "GEMINI.md", "全局规则"))
    ]
    agents_size = (paths.workspace() / "AGENTS.md").stat().st_size if (paths.workspace() / "AGENTS.md").exists() else 0
    gemini_size = (HOME / ".gemini" / "config" / "GEMINI.md").stat().st_size if (HOME / ".gemini" / "config" / "GEMINI.md").exists() else 0
    if len(rule_adds) >= 2:
        conflicts.append({
            "id": "entry-bloat",
            "level": "medium",
            "type": "入口容量冲突",
            "title": f"有 {len(rule_adds)} 条待处理需求拟修改常驻入口（当前 AGENTS {agents_size/1024:.1f}KB / GEMINI {gemini_size/1024:.1f}KB）",
            "related": [i["code"] for i in rule_adds],
            "advice": "坚持入口 10KB 上限与「一进一出」，格式与模板规则下沉到对应 Skill 或脚本默认值。",
        })

    # 4. 主动提醒/自动建窗 vs 侧边栏清静冲突（仅匹配真实打扰词，不误报后台静默任务与文本规则）
    noisy_adds = [
        i for i in pending_issues
        if any(k in (i["title"] + " " + i["detail"]) for k in ("主动提醒", "自动新建", "自动建窗", "弹窗", "复用提醒", "定时建窗"))
    ]
    if noisy_adds:
        conflicts.append({
            "id": "attention-noise",
            "level": "low",
            "type": "打扰与清静权衡",
            "title": f"有 {len(noisy_adds)} 条待处理需求涉及主动提醒或自动建窗（需防止左侧栏堆积零散对话）",
            "related": [i["code"] for i in noisy_adds],
            "advice": "默认改为按需触发或收拢进侧边栏提示，避免无条件自动新建会话。",
        })

    # 5. 多端 Hook 漂移提醒（Antigravity 若已挂载本地插件则不再误报）
    gemini_hooks = HOME / ".gemini" / "config" / "hooks.json"
    plugins_dir = HOME / ".gemini" / "config" / "plugins"
    has_plugins = plugins_dir.exists() and any(d.is_dir() and not d.name.startswith(".") for d in plugins_dir.iterdir())
    gemini_empty = True
    if gemini_hooks.exists():
        try:
            data = json.loads(gemini_hooks.read_text(encoding="utf-8"))
            gemini_empty = not bool(data)
        except Exception:
            gemini_empty = True
    if gemini_empty and not has_plugins:
        conflicts.append({
            "id": "hook-drift",
            "level": "medium",
            "type": "多端运行漂移",
            "title": "Antigravity 全局 hooks.json 为空且未挂载本地插件，记忆维护脚本可能未自动触发",
            "related": ["H-002"],
            "advice": "通过定时维护脚本或插件机制定期更新记忆活跃度。",
        })

    return conflicts


def load_board_data() -> dict[str, Any]:
    raw_issues = _read_csv(paths.csv_files()["issues"])
    issues: list[dict[str, Any]] = []
    for row in raw_issues:
        code = (row.get("Issue编号") or "").strip()
        title = (row.get("标题") or "").strip()
        cat = _classify_issue(row)
        gain = CATEGORY_TO_GAIN.get(cat, CATEGORY_TO_GAIN["自动化与脚本链路"])
        issues.append({
            "record_id": (row.get("record_id") or "").strip(),
            "code": code,
            "num": _parse_issue_num(code),
            "title": title,
            "status": _normalize_status(row.get("状态", "")),
            "severity": _normalize_severity(row.get("严重度", "")),
            "raw_severity": (row.get("严重度") or "").strip(),
            "category": cat,
            "legacy_type": (row.get("问题类型") or "").strip(),
            "source": (row.get("问题来源") or "").strip() or "用户反馈的问题",
            "project": (row.get("关联项目") or "").strip() or "工作间全局",
            "detail": (row.get("复现语句与现象") or "").strip(),
            "target": (row.get("预计改动位置") or "").strip(),
            "verify_result": (row.get("新开窗口实测结果") or "").strip(),
            "gain_label": gain["label"],
            "gain_metric": gain["metric"],
        })
    issues.sort(key=lambda x: x["num"], reverse=True)

    conflicts = detect_conflicts(issues)
    conflict_codes = {c for item in conflicts for c in item["related"]}
    for item in issues:
        item["has_conflict"] = item["code"] in conflict_codes

    raw_releases = _read_csv(paths.csv_files()["releases"])
    releases = [
        {
            "record_id": r.get("record_id", ""),
            "version": r.get("版本号", ""),
            "date": r.get("改动日期", ""),
            "entry_size": r.get("入口文件大小", ""),
            "memory_stats": r.get("记忆条数统计", ""),
            "issues": r.get("解决的Issue", ""),
            "summary": r.get("改动摘要", ""),
            "backup": r.get("备份路径", ""),
            "status": r.get("实测状态", ""),
        }
        for r in raw_releases
    ]
    releases.reverse()

    raw_ideas = _read_csv(paths.csv_files()["ideas"])
    ideas = [
        {
            "record_id": r.get("record_id", ""),
            "code": (r.get("灵感编号") or "").strip(),
            "num": _parse_idea_num(r.get("灵感编号", "")),
            "title": (r.get("主题") or "").strip(),
            "source": (r.get("来源与日期") or "").strip(),
            "mechanism": (r.get("核心机制要点") or "").strip(),
            "fit": (r.get("适配评估") or "").strip() or "中期观察",
            "status": (r.get("状态") or "").strip() or "待评估",
            "linked_issue": (r.get("关联Issue") or "").strip(),
        }
        for r in raw_ideas
    ]
    ideas.sort(key=lambda x: x["num"], reverse=True)

    # 统计
    status_counts = Counter(i["status"] for i in issues)
    cat_counts = Counter(i["category"] for i in issues)
    sev_counts = Counter(i["severity"] for i in issues)
    next_issue_num = max((i["num"] for i in issues), default=0) + 1
    next_idea_num = max((i["num"] for i in ideas), default=0) + 1

    csv_mtime = paths.csv_files()["issues"].stat().st_mtime if paths.csv_files()["issues"].exists() else 0

    return {
        "ok": True,
        "sync_configured": paths.sync_bitable().is_file(),
        "updated_at": time.strftime("%Y-%m-%d %H:%M", time.localtime(csv_mtime)) if csv_mtime else "",
        "categories": CATEGORIES,
        "next_issue_code": f"H-{next_issue_num:03d}",
        "next_idea_code": f"IDEA-{next_idea_num:03d}",
        "counts": {
            "total": len(issues),
            "pending": status_counts.get("待处理", 0) + status_counts.get("已排期", 0),
            "testing": status_counts.get("待新窗口实测", 0),
            "closed": status_counts.get("已关闭", 0),
            "conflicts": len(conflicts),
            "ideas": len(ideas),
            "releases": len(releases),
        },
        "category_counts": {c: cat_counts.get(c, 0) for c in CATEGORIES},
        "severity_counts": dict(sev_counts),
        "conflicts": conflicts,
        "issues": issues,
        "releases": releases,
        "ideas": ideas,
    }


def _child_env() -> dict[str, str]:
    env = os.environ.copy()
    extra = [
        str(HOME / ".npm-global" / "bin"),
        "/opt/homebrew/bin",
        "/usr/local/bin",
        str(HOME / ".local" / "bin"),
        "/usr/bin",
        "/bin",
    ]
    cur = env.get("PATH", "").split(":") if env.get("PATH") else []
    merged: list[str] = []
    for p in [*extra, *cur]:
        if p and p not in merged:
            merged.append(p)
    env["PATH"] = ":".join(merged)
    return env


def _clean_error(raw: str) -> str:
    text = (raw or "同步失败").strip()
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    if len(lines) > 1 and any("Traceback (most recent call last)" in ln for ln in lines):
        return lines[-1]
    return text[:260]


def _run_sync(args: list[str], timeout: int = 35) -> tuple[bool, str]:
    if not paths.sync_bitable().is_file():
        return (
            False,
            "尚未接入飞书双轨看板（可选高级功能，不影响本地使用其他模块；如需启用，请在工作区配置双轨看板同步脚本并登录 lark-cli）",
        )
    res = subprocess.run(
        [sys.executable, str(paths.sync_bitable()), *args],
        capture_output=True,
        text=True,
        timeout=timeout,
        env=_child_env(),
    )
    if res.returncode != 0:
        return False, _clean_error(res.stderr or res.stdout or "同步失败")
    return True, res.stdout.strip()


def pull_bitable() -> dict[str, Any]:
    ok, out = _run_sync(["pull"])
    if not ok:
        return {"ok": False, "error": out}
    return {"ok": True, "output": out, "board": load_board_data()}


def create_issue(payload: dict[str, Any]) -> dict[str, Any]:
    title = (payload.get("title") or "").strip()
    if not title:
        return {"ok": False, "error": "标题不能为空"}
    board = load_board_data()
    code = board["next_issue_code"]
    cat = payload.get("category") or "自动化与脚本链路"
    feishu_type = CATEGORY_TO_FEISHU_TYPE.get(cat, "定时与自动化断联")
    sev_in = payload.get("severity") or "P1 反复摩擦"
    if "P0" in sev_in or "最高" in sev_in:
        feishu_sev = "最高优先级"
    elif "P2" in sev_in or "体验" in sev_in:
        feishu_sev = "P2 体验优化"
    else:
        feishu_sev = "P1 频繁踩坑"

    rec = {
        "Issue编号": code,
        "标题": title,
        "状态": payload.get("status") or "待处理",
        "严重度": feishu_sev,
        "问题类型": feishu_type,
        "问题来源": payload.get("source") or "用户反馈的问题",
        "关联项目": payload.get("project") or "工作间全局",
        "复现语句与现象": (payload.get("detail") or "").strip(),
        "预计改动位置": (payload.get("target") or "").strip(),
    }
    ok, out = _run_sync(["upsert", "issues", json.dumps(rec, ensure_ascii=False)])
    if not ok:
        return {"ok": False, "error": out}
    return {"ok": True, "code": code, "board": load_board_data()}


def update_issue_status(payload: dict[str, Any]) -> dict[str, Any]:
    record_id = (payload.get("record_id") or "").strip()
    status = (payload.get("status") or "").strip()
    if not record_id or not status:
        return {"ok": False, "error": "缺少 record_id 或 status"}
    rec: dict[str, Any] = {"状态": status}
    if payload.get("verify_result"):
        rec["新开窗口实测结果"] = str(payload["verify_result"]).strip()
    ok, out = _run_sync(["upsert", "issues", json.dumps(rec, ensure_ascii=False), record_id])
    if not ok:
        return {"ok": False, "error": out}
    return {"ok": True, "board": load_board_data()}


def create_idea(payload: dict[str, Any]) -> dict[str, Any]:
    title = (payload.get("title") or "").strip()
    if not title:
        return {"ok": False, "error": "灵感主题不能为空"}
    board = load_board_data()
    code = board["next_idea_code"]
    today = time.strftime("%Y-%m-%d")
    rec = {
        "灵感编号": code,
        "主题": title,
        "来源与日期": (payload.get("source") or f"用户记录 {today}").strip(),
        "核心机制要点": (payload.get("mechanism") or "").strip(),
        "适配评估": payload.get("fit") or "高价值立即可用",
        "状态": "待评估",
        "关联Issue": "",
    }
    ok, out = _run_sync(["upsert", "ideas", json.dumps(rec, ensure_ascii=False)])
    if not ok:
        return {"ok": False, "error": out}
    return {"ok": True, "code": code, "board": load_board_data()}


def promote_idea_to_issue(payload: dict[str, Any]) -> dict[str, Any]:
    idea_record_id = (payload.get("record_id") or "").strip()
    title = (payload.get("title") or "").strip()
    if not idea_record_id or not title:
        return {"ok": False, "error": "缺少灵感记录 ID 或主题"}
    created = create_issue({
        "title": title,
        "category": payload.get("category") or "插件与交互界面",
        "severity": "P2 体验优化",
        "source": "用户反馈的问题",
        "detail": f"由灵感 {payload.get('code', '')} 转化：{payload.get('mechanism', '')}",
        "target": payload.get("target") or "待评估",
    })
    if not created.get("ok"):
        return created
    new_code = created["code"]
    ok, out = _run_sync([
        "upsert",
        "ideas",
        json.dumps({"状态": "已转Issue", "关联Issue": new_code}, ensure_ascii=False),
        idea_record_id,
    ])
    if not ok:
        return {"ok": False, "error": f"已建需求 {new_code}，但回填灵感状态失败：{out}"}
    return {"ok": True, "code": new_code, "board": load_board_data()}


def delete_idea(payload: dict[str, Any]) -> dict[str, Any]:
    record_id = (payload.get("record_id") or "").strip()
    if not record_id:
        return {"ok": False, "error": "缺少灵感记录 ID"}
    ok, out = _run_sync(["delete", "ideas", record_id])
    if not ok:
        return {"ok": False, "error": out}
    return {"ok": True, "board": load_board_data()}
