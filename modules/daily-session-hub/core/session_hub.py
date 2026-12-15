#!/usr/bin/env python3
"""CLI entrypoint for Daily Session Hub (daemon, launchd, notes, digest, UI)."""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import urllib.request
from pathlib import Path

CORE_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(CORE_DIR))

import hub_api
import hub_insights
import hub_store

PLIST_LABEL = "com.dailysessionhub.daemon"


def cmd_init_config(_args: argparse.Namespace) -> None:
    p = hub_store.init_config()
    hub_store.init_db()
    print(f"配置已就绪：{p}")


def cmd_daemon(args: argparse.Namespace) -> None:
    cfg = hub_store.load_config()
    port = int(args.port or cfg.get("server", {}).get("port") or 18766)
    hub_api.serve(port=port, fixed_token=args.token or "", sandbox=False)


def cmd_install_launchd(_args: argparse.Namespace) -> None:
    hub_store.init_config()
    hub_store.init_db()
    plist_dir = Path.home() / "Library/LaunchAgents"
    plist_dir.mkdir(parents=True, exist_ok=True)
    plist_path = plist_dir / f"{PLIST_LABEL}.plist"
    log_out = hub_store.data_dir() / "daemon.log"
    log_err = hub_store.data_dir() / "daemon.err.log"
    py = sys.executable
    script = str(CORE_DIR / "session_hub.py")
    plist_xml = f"""<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>{PLIST_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>{py}</string>
    <string>{script}</string>
    <string>daemon</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>{log_out}</string>
  <key>StandardErrorPath</key>
  <string>{log_err}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:{Path.home()}/.local/bin</string>
  </dict>
</dict>
</plist>
"""
    plist_path.write_text(plist_xml, encoding="utf-8")
    uid = os.getuid()
    subprocess.run(["launchctl", "bootout", f"gui/{uid}/{PLIST_LABEL}"], stderr=subprocess.DEVNULL)
    subprocess.run(["launchctl", "bootstrap", f"gui/{uid}", str(plist_path)], check=True)
    print(f"已安装并启动后台服务：{PLIST_LABEL}")
    print(f"plist：{plist_path}")
    print(f"日志：{log_out}")


def _probe_hub_api() -> tuple[bool, dict | None, str]:
    """Check whether local Daily Session Hub HTTP API is reachable."""
    api_p = hub_store.api_info_path()
    if not api_p.exists():
        return False, None, "未启动"
    try:
        info = json.loads(api_p.read_text(encoding="utf-8"))
        url = f"http://127.0.0.1:{info['port']}/api/health"
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        req = urllib.request.Request(url, headers={"X-Hub-Token": info["token"]})
        with opener.open(req, timeout=2) as r:
            json.loads(r.read().decode("utf-8"))
        return True, info, ""
    except Exception as e:
        return False, None, str(e)


def _get_synced_note_counts() -> tuple[dict[str, int], str]:
    """Read live note counts from standalone Mind Pack when online, falling back to hub.db."""
    if not os.environ.get("SESSION_HUB_DATA_DIR", "").strip():
        proxied = hub_api._proxy_mind_pack("GET", "/api/health")
        if isinstance(proxied, dict) and proxied.get("ok") and isinstance(proxied.get("counts"), dict):
            return proxied["counts"], "mind-pack"
    return hub_store.get_counts(), "local"


def _format_brief_doc(entry: dict | None) -> str:
    if not entry:
        return "暂无"
    name = str(entry.get("file") or "").strip()
    upd = str(entry.get("updated_at") or "").strip()
    return f"{name} ({upd})" if upd else name


def cmd_brief(args: argparse.Namespace) -> None:
    today_str = hub_insights.logical_date_str()
    brief = hub_insights.build_today_brief()
    scanned = hub_insights._scan_local_transcripts(days=2)
    today_sessions = [s for s in scanned if s.get("date") == today_str]
    work_today = sum(1 for s in today_sessions if not s.get("is_routine"))
    routine_today = sum(1 for s in today_sessions if s.get("is_routine"))
    drifted_today = sum(1 for s in today_sessions if not s.get("is_routine") and s.get("drifted"))

    focus_items = brief.get("focus_items") or []
    carryovers = brief.get("carryovers") or []
    inbox_todos = brief.get("inbox_todos") or []
    open_local = sum(1 for c in carryovers if not c.get("done"))
    open_inbox = sum(1 for t in inbox_todos if not t.get("done"))
    total_open_todos = open_local + open_inbox
    tiny_online = bool(brief.get("tiny_inbox_online"))
    handoffs = brief.get("handoffs") or []
    yesterday_cnt = len(brief.get("recent_sessions") or [])

    note_counts, note_source = _get_synced_note_counts()
    latest_open = brief.get("latest_open")
    latest_close = brief.get("latest_close")
    api_ok, api_info, _ = _probe_hub_api()

    if getattr(args, "json", False):
        payload = {
            "date": today_str,
            "api_online": api_ok,
            "api_port": api_info.get("port") if api_info else None,
            "sessions": {
                "today_total": len(today_sessions),
                "today_work": work_today,
                "today_routine": routine_today,
                "today_drifted": drifted_today,
                "yesterday_pending": yesterday_cnt,
            },
            "focus_count": len(focus_items),
            "focus_top": str(focus_items[0].get("title") or "") if focus_items else "",
            "todos": {
                "open_total": total_open_todos,
                "open_local": open_local,
                "open_inbox": open_inbox,
                "tiny_inbox_online": tiny_online,
            },
            "handoffs_count": len(handoffs),
            "notes": {**note_counts, "source": note_source},
            "latest_open": {"file": latest_open.get("file"), "updated_at": latest_open.get("updated_at")} if latest_open else None,
            "latest_close": {"file": latest_close.get("file"), "updated_at": latest_close.get("updated_at")} if latest_close else None,
        }
        print(json.dumps(payload, ensure_ascii=False, indent=2))
        return

    api_status = f"在线 ({api_info['port']})" if api_ok and api_info else "未启动"
    focus_hint = f"（首要「{str(focus_items[0].get('title') or '')[:18]}」）" if focus_items else ""
    inbox_part = f"收件箱 {open_inbox}" if tiny_online else "Tiny Inbox 未启动"
    source_label = "独立思维行囊" if note_source == "mind-pack" else "本地行囊"

    print(f"[任务管理简报] {today_str}（06:00 切日）｜本地服务 {api_status}")
    print(f"- 今日会话：{len(today_sessions)} 个活跃（业务 {work_today} / 开工与收工 {routine_today} / 延展 {drifted_today}）；昨日待接续 {yesterday_cnt} 个")
    print(f"- 焦点与待办：今日焦点 {len(focus_items)} 项{focus_hint}；未完成待办 {total_open_todos} 项（本地 {open_local} / {inbox_part}）；交接 {len(handoffs)} 项")
    print(f"- 思维行囊：活跃便签 {note_counts.get('active_notes', 0)} 条（置顶 {note_counts.get('pinned_notes', 0)} / 今日 {note_counts.get('today_notes', 0)}，数据源 {source_label}）")
    print(f"- 最新交接：晨间开工 {_format_brief_doc(latest_open)}；傍晚收工 {_format_brief_doc(latest_close)}")


def cmd_status(_args: argparse.Namespace) -> None:
    cfg_p = hub_store.config_path()
    print(f"配置文件：{cfg_p} ({'已存在' if cfg_p.exists() else '未初始化'})")
    print(f"数据库：{hub_store.db_path()}")
    counts = hub_store.get_counts()
    print(
        f"思维行囊：活跃便签 {counts['active_notes']} 条（置顶 {counts['pinned_notes']} / 今日 {counts['today_notes']}），待接续遗留 {counts['open_carryovers']} 条"
    )
    api_ok, info, err = _probe_hub_api()
    if api_ok and info:
        print(f"本地 API：正常 (http://127.0.0.1:{info['port']}, pid={info.get('pid')})")
    elif err == "未启动":
        print("本地 API：未启动")
    else:
        print(f"本地 API：未响应 ({err})")

    plugin_link = Path.home() / ".gemini/config/plugins/daily-session-hub"
    print(f"Antigravity 插件：{'已挂载 -> ' + str(plugin_link.resolve()) if plugin_link.exists() else '未挂载'}")
    cdp_port_file = Path.home() / "Library/Application Support/Antigravity/DevToolsActivePort"
    print(f"Antigravity CDP：{'已就绪' if cdp_port_file.exists() else '未检测到 DevToolsActivePort'}")
    err_log = hub_store.data_dir() / "daemon.err.log"
    if err_log.exists():
        sz_kb = err_log.stat().st_size / 1024
        print(f"错误日志：{err_log} ({sz_kb:.1f} KB)")


def cmd_open_ui(_args: argparse.Namespace) -> None:
    api_p = hub_store.api_info_path()
    if not api_p.exists():
        print("后台未启动，请先运行 session-hub install-launchd")
        sys.exit(1)
    info = json.loads(api_p.read_text(encoding="utf-8"))
    url = f"http://127.0.0.1:{info['port']}/?token={info['token']}"
    subprocess.run(["open", url], check=False)
    print(url)


def cmd_note_add(args: argparse.Namespace) -> None:
    note = hub_store.add_note(
        content=args.content,
        tag=args.tag or "",
        pinned=bool(args.pin),
        source=args.source or "cli",
    )
    print(json.dumps(note, ensure_ascii=False, indent=2))


def cmd_note_list(args: argparse.Namespace) -> None:
    notes = hub_store.list_notes(
        status=args.status,
        q=args.q or "",
        tag=args.tag or "",
        today_only=bool(args.today),
    )
    if args.json:
        print(json.dumps(notes, ensure_ascii=False, indent=2))
        return
    if not notes:
        print("暂无便签。")
        return
    for n in notes:
        pin = "📌 " if n["pinned"] else ""
        tag = f"[{n['tag']}] " if n["tag"] else ""
        print(f"- {pin}{tag}{n['content']}  (id={n['id']})")


def cmd_note_archive(args: argparse.Namespace) -> None:
    res = hub_store.update_note(args.id, {"status": "archived"})
    print("已归档" if res else "未找到该便签")


def cmd_sync_carryovers(_args: argparse.Namespace) -> None:
    res = hub_insights.sync_carryovers_deep()
    print(json.dumps(res, ensure_ascii=False, indent=2))


def main() -> None:
    p = argparse.ArgumentParser(prog="session-hub", description="Daily Session Hub CLI")
    sub = p.add_subparsers(dest="cmd", required=True)

    sub.add_parser("init-config").set_defaults(func=cmd_init_config)

    d = sub.add_parser("daemon")
    d.add_argument("--port", type=int, default=0)
    d.add_argument("--token", default="")
    d.set_defaults(func=cmd_daemon)

    sub.add_parser("install-launchd").set_defaults(func=cmd_install_launchd)
    sub.add_parser("status").set_defaults(func=cmd_status)
    sb = sub.add_parser("brief", help="输出 5 行与面板同源的实时开场简报")
    sb.add_argument("--json", action="store_true")
    sb.set_defaults(func=cmd_brief)
    sub.add_parser("open-ui").set_defaults(func=cmd_open_ui)
    sub.add_parser("sync-carryovers").set_defaults(func=cmd_sync_carryovers)

    na = sub.add_parser("note-add")
    na.add_argument("content")
    na.add_argument("--tag", default="")
    na.add_argument("--pin", action="store_true")
    na.add_argument("--source", default="cli")
    na.set_defaults(func=cmd_note_add)

    nl = sub.add_parser("note-list")
    nl.add_argument("--status", default="active", choices=["active", "archived", "all"])
    nl.add_argument("--tag", default="")
    nl.add_argument("--q", default="")
    nl.add_argument("--today", action="store_true")
    nl.add_argument("--json", action="store_true")
    nl.set_defaults(func=cmd_note_list)

    nar = sub.add_parser("note-archive")
    nar.add_argument("id")
    nar.set_defaults(func=cmd_note_archive)

    args = p.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
