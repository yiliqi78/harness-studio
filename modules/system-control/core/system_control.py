#!/usr/bin/env python3
"""系统中控命令行管理入口。"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import urllib.request
from pathlib import Path

CORE_DIR = Path(__file__).resolve().parent
if str(CORE_DIR) not in sys.path:
    sys.path.insert(0, str(CORE_DIR))

from health import run_health_check  # noqa: E402
from paths import API_INFO_PATH, DATA_DIR, DEFAULT_PORT, LAUNCHD_LABEL, LAUNCHD_PLIST  # noqa: E402
from server import HarnessControlServer  # noqa: E402
from test_loop import (  # noqa: E402
    load_loop_summary,
    promote_suggestion_to_issue,
    record_test_run,
    update_suggestion_status,
)

LOG_OUT = DATA_DIR / "server.log"
LOG_ERR = DATA_DIR / "server.err.log"


def cmd_serve(args: argparse.Namespace) -> None:
    srv = HarnessControlServer(host="127.0.0.1", port=args.port)
    srv.serve_forever()


def cmd_status(_args: argparse.Namespace) -> None:
    if not API_INFO_PATH.exists():
        print("系统中控后台服务未启动")
        sys.exit(1)
    info = json.loads(API_INFO_PATH.read_text(encoding="utf-8"))
    url = f"http://127.0.0.1:{info['port']}/api/health?token={info['token']}"
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open(url, timeout=4) as resp:
        print(resp.read().decode("utf-8"))


def cmd_health(_args: argparse.Namespace) -> None:
    res = run_health_check(save_snapshot=False)
    skip_n = res["counts"].get("skip", 0)
    skip_txt = f" / SKIP {skip_n}" if skip_n else ""
    print(f"综合健康分：{res['score']}/100（PASS {res['counts']['pass']} / WARN {res['counts']['warn']} / FAIL {res['counts']['fail']}{skip_txt}）")
    for item in res["items"]:
        print(f"[{item['status']:4}] {item['num']:02d}. {item['name']} — {item['reading']}")


def cmd_brief(_args: argparse.Namespace) -> None:
    res = run_health_check(save_snapshot=False)
    items_by_id = {x["id"]: x for x in res.get("items", [])}
    warns = [f"{x['name']}({x['reading']})" for x in res.get("items", []) if x["status"] in ("WARN", "FAIL")]
    skip_n = res["counts"].get("skip", 0)
    skip_txt = f" / SKIP {skip_n}" if skip_n else ""
    loop_c = load_loop_summary().get("counts", {})
    print(f"[系统中控简报] 健康分 {res['score']}/100（PASS {res['counts']['pass']} / WARN {res['counts']['warn']} / FAIL {res['counts']['fail']}{skip_txt}）")
    if "entry-size" in items_by_id:
        print(f"- 架构与入口：{items_by_id['entry-size']['reading']}；记忆：{items_by_id.get('memory-fresh', {}).get('reading', '-')}")
    if "backlog" in items_by_id:
        print(f"- 迭代看板：{items_by_id['backlog']['reading']}")
    print(f"- 透视观察池：{loop_c.get('suggestions', 0)} 条方向（高频共性 {loop_c.get('high_confidence', 0)} · 可集中优化 {loop_c.get('ready', 0)}）")
    print(f"- 待关注项：{'；'.join(warns) if warns else '全部正常'}")


def cmd_install_launchd(args: argparse.Namespace) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    py_bin = sys.executable
    script = str(Path(__file__).resolve())
    plist = f"""<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>{LAUNCHD_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>{py_bin}</string>
    <string>{script}</string>
    <string>serve</string>
    <string>--port</string>
    <string>{args.port}</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>{LOG_OUT}</string>
  <key>StandardErrorPath</key>
  <string>{LOG_ERR}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PYTHONUNBUFFERED</key>
    <string>1</string>
    <key>PATH</key>
    <string>{Path.home()}/.npm-global/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:{Path.home()}/.local/bin</string>
  </dict>
</dict>
</plist>
"""
    LAUNCHD_PLIST.parent.mkdir(parents=True, exist_ok=True)
    LAUNCHD_PLIST.write_text(plist, encoding="utf-8")
    uid = os.getuid()
    subprocess.run(["launchctl", "bootout", f"gui/{uid}/{LAUNCHD_LABEL}"], check=False, capture_output=True)
    subprocess.run(["launchctl", "bootstrap", f"gui/{uid}", str(LAUNCHD_PLIST)], check=True)
    print(f"已安装并启动后台服务：{LAUNCHD_LABEL}（端口 {args.port}）")


def cmd_uninstall_launchd(_args: argparse.Namespace) -> None:
    uid = os.getuid()
    subprocess.run(["launchctl", "bootout", f"gui/{uid}/{LAUNCHD_LABEL}"], check=False, capture_output=True)
    if LAUNCHD_PLIST.exists():
        LAUNCHD_PLIST.unlink()
    print(f"已停止并卸载后台服务：{LAUNCHD_LABEL}")


def cmd_open_ui(_args: argparse.Namespace) -> None:
    if not API_INFO_PATH.exists():
        print("请先运行 system-control install-launchd")
        sys.exit(1)
    info = json.loads(API_INFO_PATH.read_text(encoding="utf-8"))
    print(f"http://127.0.0.1:{info['port']}/?token={info['token']}")


def cmd_loop(args: argparse.Namespace) -> None:
    act = args.loop_cmd
    if act == "digest":
        res = load_loop_summary()
        print(res["digest"])
        return
    if act == "summary":
        res = load_loop_summary(status=args.status or "", min_count=args.min_count)
        if args.json:
            print(json.dumps(res, ensure_ascii=False, indent=2))
            return
        c = res["counts"]
        print(
            f"测试沉淀库：{c['runs']} 次测试 / {c['suggestions']} 条优化方向"
            f"（高频共性 {c['high_confidence']} · 重复出现 {c['medium_confidence']} · 可集中优化 {c['ready']} · 已转看板 {c['promoted']}）"
        )
        print(f"数据库：{res['db_path']}")
        print(f"浓缩摘要：{res['digest_path']}\n")
        for s in res["suggestions"]:
            print(f"[{s['id']}] [{s['confidence']} ×{s['evidence_count']}] [{s['target_layer']}] {s['title']} ({s['status']})")
            print(f"  改法：{s['action_brief']}")
        return
    if act == "record":
        if args.json_file:
            payload = json.loads(Path(args.json_file).read_text(encoding="utf-8"))
        elif args.json_data:
            payload = json.loads(args.json_data)
        else:
            sugs = []
            for raw_s in args.suggest or []:
                parts = [x.strip() for x in raw_s.split("|")]
                sugs.append(
                    {
                        "title": parts[0],
                        "action_brief": parts[1] if len(parts) > 1 else parts[0],
                        "target_layer": parts[2] if len(parts) > 2 else "",
                        "category": parts[3] if len(parts) > 3 else "",
                    }
                )
            payload = {
                "test_type": args.type,
                "session_id": args.session or "",
                "sample_name": args.sample or "",
                "scenario_tag": args.scenario or "",
                "core_finding": args.finding or "",
                "distractors": args.distractor or [],
                "suggestions": sugs,
                "raw_note": args.note or "",
            }
        res = record_test_run(payload)
        print(json.dumps({k: v for k, v in res.items() if k != "loop"}, ensure_ascii=False, indent=2))
        if not res.get("ok"):
            sys.exit(1)
        return
    if act == "status":
        res = update_suggestion_status(args.id, args.status)
        print(json.dumps({k: v for k, v in res.items() if k != "loop"}, ensure_ascii=False, indent=2))
        if not res.get("ok"):
            sys.exit(1)
        return
    if act == "promote":
        res = promote_suggestion_to_issue(args.id, args.severity)
        print(json.dumps({k: v for k, v in res.items() if k not in ("loop", "board")}, ensure_ascii=False, indent=2))
        if not res.get("ok"):
            sys.exit(1)
        return


def main() -> None:
    p = argparse.ArgumentParser(description="系统中控命令行工具")
    sub = p.add_subparsers(dest="cmd", required=True)

    s_serve = sub.add_parser("serve", aliases=["daemon"], help="前台启动本地 HTTP 服务")
    s_serve.add_argument("--port", type=int, default=DEFAULT_PORT)
    s_serve.set_defaults(func=cmd_serve)

    s_st = sub.add_parser("status", help="查看后台服务状态")
    s_st.set_defaults(func=cmd_status)

    s_h = sub.add_parser("health", help="立即运行 12 项体检")
    s_h.set_defaults(func=cmd_health)

    s_b = sub.add_parser("brief", help="输出 4-5 行与面板同源的极简开场简报")
    s_b.set_defaults(func=cmd_brief)

    s_il = sub.add_parser("install-launchd", help="安装并启动常驻守护进程")
    s_il.add_argument("--port", type=int, default=DEFAULT_PORT)
    s_il.set_defaults(func=cmd_install_launchd)

    s_ul = sub.add_parser("uninstall-launchd", help="卸载守护进程")
    s_ul.set_defaults(func=cmd_uninstall_launchd)

    s_ui = sub.add_parser("open-ui", help="输出独立网页版预览链接")
    s_ui.set_defaults(func=cmd_open_ui)

    s_loop = sub.add_parser("loop", help="测试沉淀与经验闭环管理")
    loop_sub = s_loop.add_subparsers(dest="loop_cmd", required=True)

    l_sum = loop_sub.add_parser("summary", help="查看聚合优化建议与计数")
    l_sum.add_argument("--status", default="", help="按状态筛选：observing / ready / promoted / dismissed")
    l_sum.add_argument("--min-count", type=int, default=0, help="最少印证次数")
    l_sum.add_argument("--json", action="store_true", help="输出 JSON")
    l_sum.set_defaults(func=cmd_loop)

    l_dig = loop_sub.add_parser("digest", help="输出极简浓缩 Markdown 摘要（低 token 供 Agent 读取）")
    l_dig.set_defaults(func=cmd_loop)

    l_rec = loop_sub.add_parser("record", help="写入一条提纯后的测试记录与建议")
    l_rec.add_argument("--json-file", default="", help="从 JSON 文件读取完整记录")
    l_rec.add_argument("--json-data", default="", help="直接传入 JSON 字符串")
    l_rec.add_argument("--type", default="context-xray", help="测试类型")
    l_rec.add_argument("--session", default="", help="关联会话 ID（自动抽取真实量化指标）")
    l_rec.add_argument("--sample", default="", help="样本名称")
    l_rec.add_argument("--scenario", default="", help="场景标签")
    l_rec.add_argument("--finding", default="", help="一句话核心发现")
    l_rec.add_argument("--distractor", action="append", default=[], help="抢戏源（可重复，最多 3 条）")
    l_rec.add_argument("--suggest", action="append", default=[], help="优化建议：标题|改法|改动层|分类")
    l_rec.add_argument("--note", default="", help="补充背景")
    l_rec.set_defaults(func=cmd_loop)

    l_st = loop_sub.add_parser("status", help="更新优化建议状态")
    l_st.add_argument("id", help="建议编号，如 OPT-001")
    l_st.add_argument("status", choices=["observing", "ready", "promoted", "dismissed"])
    l_st.set_defaults(func=cmd_loop)

    l_pro = loop_sub.add_parser("promote", help="把成熟建议一键转入飞书 Harness 改进看板")
    l_pro.add_argument("id", help="建议编号，如 OPT-001")
    l_pro.add_argument("--severity", default="P1 反复摩擦")
    l_pro.set_defaults(func=cmd_loop)

    args = p.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
