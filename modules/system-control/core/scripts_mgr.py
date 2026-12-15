"""本机 LaunchAgent 守护进程监控与运维脚本安全执行。"""
from __future__ import annotations

import os
import plistlib
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

import paths
from paths import HOME

# 白名单工具脚本：readonly=True 可一键直跑；readonly=False 必须传 confirmed=True
def managed_scripts() -> list[dict[str, Any]]:
    return [
        {
            "id": "bitable-pull",
            "name": "拉取飞书双轨四表到本地 CSV",
            "group": "同步",
            "readonly": True,
            "desc": "从飞书多维表同步项目总表、改进看板、改动记录与灵感池。",
            "cmd": ["python3", str(paths.sync_bitable()), "pull"],
            "path": str(paths.sync_bitable()),
            "deps": ["lark-cli", "python3"],
        },
        {
            "id": "harness-healthcheck",
            "name": "运行原版 8 项工作间体检脚本",
            "group": "体检",
            "readonly": True,
            "desc": "输出工作间静态文件与定时任务的体检报告。",
            "cmd": ["python3", str(paths.agents_dir() / "Harness产品经理" / "scripts" / "harness_healthcheck.py")],
            "path": str(paths.agents_dir() / "Harness产品经理" / "scripts" / "harness_healthcheck.py"),
            "deps": ["python3"],
        },
        {
            "id": "hook-healthcheck",
            "name": "检查 Hook 注册与脚本语法",
            "group": "体检",
            "readonly": True,
            "desc": "核查 Claude Hook 路径与脚本可执行状态。",
            "cmd": ["bash", str(paths.workspace() / ".claude" / "scripts" / "hook-healthcheck.sh")],
            "path": str(paths.workspace() / ".claude" / "scripts" / "hook-healthcheck.sh"),
            "deps": ["bash"],
        },
        {
            "id": "memory-maintenance",
            "name": "执行记忆衰减与维护脚本",
            "group": "记忆维护",
            "readonly": False,
            "desc": "检查并维护长期记忆衰减记录（会写入维护日志或修改记忆状态，需二次确认）。",
            "cmd": ["python3", str(paths.workspace() / ".claude" / "scripts" / "daily-maintenance.py")],
            "path": str(paths.workspace() / ".claude" / "scripts" / "daily-maintenance.py"),
            "deps": ["python3"],
        },
    ]


def _tail_file(path_str: str, max_lines: int = 3) -> tuple[str, str]:
    if not path_str:
        return "", ""
    p = Path(path_str).expanduser()
    if not p.exists() or not p.is_file():
        return "", ""
    try:
        mtime = time.strftime("%m-%d %H:%M", time.localtime(p.stat().st_mtime))
        lines = [ln.strip() for ln in p.read_text(encoding="utf-8", errors="ignore").splitlines() if ln.strip()]
        return mtime, "\n".join(lines[-max_lines:])
    except Exception:
        return "", ""


def _describe_schedule(pl: dict[str, Any]) -> str:
    if pl.get("KeepAlive"):
        return "常驻守护"
    cal = pl.get("StartCalendarInterval")
    if isinstance(cal, dict):
        h = cal.get("Hour", "*")
        m = cal.get("Minute", 0)
        return f"每日 {int(h):02d}:{int(m):02d}" if isinstance(h, int) else "定时调度"
    if isinstance(cal, list) and cal:
        parts = []
        for c in cal[:3]:
            if isinstance(c, dict) and isinstance(c.get("Hour"), int):
                parts.append(f"{c['Hour']:02d}:{int(c.get('Minute', 0)):02d}")
        return "定时 " + "/".join(parts) if parts else "多时段定时"
    iv = pl.get("StartInterval")
    if isinstance(iv, int):
        return f"每 {iv // 60} 分钟" if iv >= 60 else f"每 {iv} 秒"
    return "开机自启" if pl.get("RunAtLoad") else "手动触发"


def list_scripts_and_services() -> dict[str, Any]:
    la_dir = HOME / "Library" / "LaunchAgents"
    res = subprocess.run(["launchctl", "list"], capture_output=True, text=True)
    live: dict[str, tuple[str, int]] = {}
    for line in res.stdout.splitlines()[1:]:
        parts = line.split("\t")
        if len(parts) >= 3:
            try:
                code = int(parts[1])
            except ValueError:
                code = 0
            live[parts[2]] = (parts[0], code)

    services: list[dict[str, Any]] = []
    if la_dir.exists():
        for p in sorted(la_dir.glob("*.plist")):
            if not any(k in p.name for k in ("tiny-inbox", "system-control", "mind-pack", "praise-me", "harness", "role", "daily", "ceo")):
                continue
            try:
                with p.open("rb") as f:
                    pl = plistlib.load(f)
            except Exception:
                continue
            label = pl.get("Label") or p.stem
            pid, exit_code = live.get(label, ("-", -1))
            log_out = str(pl.get("StandardOutPath") or "")
            log_err = str(pl.get("StandardErrorPath") or "")
            log_mtime, last_out = _tail_file(log_err or log_out, 1)
            if not last_out and log_out:
                log_mtime, last_out = _tail_file(log_out, 1)
            status = "running" if pid != "-" else ("error" if exit_code not in (0, -1) else "idle")
            services.append({
                "label": label,
                "plist": str(p),
                "schedule": _describe_schedule(pl),
                "pid": pid,
                "exit_code": exit_code,
                "status": status,
                "log_out": log_out,
                "log_err": log_err,
                "log_mtime": log_mtime or "暂无日志",
                "log_preview": (last_out or "暂无输出")[:120],
            })

    scripts = []
    for item in managed_scripts():
        exists = Path(item["path"]).exists()
        scripts.append({**item, "exists": exists})

    return {
        "ok": True,
        "services": services,
        "scripts": scripts,
    }


def run_script(script_id: str, confirmed: bool = False) -> dict[str, Any]:
    target = next((s for s in managed_scripts() if s["id"] == script_id), None)
    if not target:
        return {"ok": False, "error": f"未找到脚本：{script_id}"}
    if not Path(target["path"]).exists():
        return {"ok": False, "error": f"脚本文件不存在：{target['path']}"}
    if not target["readonly"] and not confirmed:
        return {"ok": False, "need_confirm": True, "error": "该脚本可能修改状态，请确认后再执行"}
    try:
        t0 = time.time()
        cmd = [sys.executable if c == "python3" else c for c in target["cmd"]]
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
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=45, env=env)
        elapsed = round(time.time() - t0, 2)
        output = (res.stdout or "") + ("\n" + res.stderr if res.stderr else "")
        return {
            "ok": res.returncode == 0,
            "returncode": res.returncode,
            "elapsed": elapsed,
            "output": output.strip()[:6000] or "（无输出）",
        }
    except subprocess.TimeoutExpired:
        return {"ok": False, "error": "脚本执行超过 45 秒超时"}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


def restart_service(label: str, confirmed: bool = False) -> dict[str, Any]:
    if not confirmed:
        return {"ok": False, "need_confirm": True, "error": "重启后台服务需要二次确认"}
    la_dir = HOME / "Library" / "LaunchAgents"
    plist = la_dir / f"{label}.plist"
    if not plist.exists():
        return {"ok": False, "error": f"未找到服务配置：{label}"}
    uid = os.getuid()
    subprocess.run(["launchctl", "bootout", f"gui/{uid}/{label}"], capture_output=True)
    res = subprocess.run(["launchctl", "bootstrap", f"gui/{uid}", str(plist)], capture_output=True, text=True)
    if res.returncode != 0:
        return {"ok": False, "error": (res.stderr or res.stdout or "重启失败").strip()}
    return {"ok": True, "message": f"已重新加载服务 {label}"}


def read_service_logs(label: str, lines: int = 50) -> dict[str, Any]:
    la_dir = HOME / "Library" / "LaunchAgents"
    plist = la_dir / f"{label}.plist"
    if not plist.exists():
        return {"ok": False, "error": f"未找到服务：{label}"}
    with plist.open("rb") as f:
        pl = plistlib.load(f)
    chunks = []
    for key, title in (("StandardErrorPath", "错误日志"), ("StandardOutPath", "标准输出")):
        p = Path(str(pl.get(key) or "")).expanduser()
        if p.exists() and p.is_file():
            content = p.read_text(encoding="utf-8", errors="ignore").splitlines()[-lines:]
            if content:
                chunks.append(f"=== {title} ({p}) ===\n" + "\n".join(content))
    return {
        "ok": True,
        "label": label,
        "logs": "\n\n".join(chunks) if chunks else "该服务暂无日志输出。",
    }
