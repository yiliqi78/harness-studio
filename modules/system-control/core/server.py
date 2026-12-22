"""系统中控常驻本地 HTTP 服务（端口 18769，Token 鉴权 + 定时健康快照）。"""
from __future__ import annotations

import json
import secrets
import sys
import threading
import time
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

_SHARED_RUNTIME_DIR = Path(__file__).resolve().parents[3] / "shared" / "runtime"
if str(_SHARED_RUNTIME_DIR) not in sys.path:
    sys.path.insert(0, str(_SHARED_RUNTIME_DIR))
import local_index
import theme_store

from board_store import (
    create_idea,
    create_issue,
    delete_idea,
    load_board_data,
    promote_idea_to_issue,
    pull_bitable,
    update_issue_status,
)
from context_xray import (
    analyze_session as xray_analyze_session,
    build_path_a_prompt as xray_build_path_a_prompt,
    list_reviews as xray_list_reviews,
    list_sessions as xray_list_sessions,
    read_rule_section as xray_read_rule_section,
    render_stream_block as xray_render_stream_block,
    save_review as xray_save_review,
    save_rule_section as xray_save_rule_section,
)
from health import run_health_check
from inspector import preview_file, save_file, scan_modules
import paths
from paths import API_INFO_PATH, DATA_DIR, DEFAULT_PORT, UI_DIR
from scripts_mgr import (
    list_scripts_and_services,
    read_service_logs,
    restart_service,
    run_script,
)
from skills_mgr import cleanup_skill_entries, remove_skill_entry, scan_skills_inventory
from test_loop import (
    delete_test_run,
    load_loop_summary,
    promote_suggestion_to_issue,
    record_test_run,
    update_suggestion_status,
)


def _load_or_create_token() -> str:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    if API_INFO_PATH.exists():
        try:
            old = json.loads(API_INFO_PATH.read_text(encoding="utf-8"))
            if old.get("token"):
                return str(old["token"])
        except Exception:
            pass
    return secrets.token_urlsafe(24)


class HarnessControlServer:
    def __init__(self, host: str = "127.0.0.1", port: int = DEFAULT_PORT):
        self.host = host
        self.port = port
        self.token = _load_or_create_token()
        self._stop_evt = threading.Event()
        self._httpd: ThreadingHTTPServer | None = None

    def _write_api_info(self) -> None:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        API_INFO_PATH.write_text(
            json.dumps(
                {
                    "host": self.host,
                    "port": self.port,
                    "token": self.token,
                    "updated_at": time.strftime("%Y-%m-%d %H:%M:%S"),
                },
                ensure_ascii=False,
                indent=2,
            ),
            encoding="utf-8",
        )

    def _snapshot_loop(self) -> None:
        # 启动后立即记一次健康分，之后每 6 小时自动采样一次，避免频繁写盘
        try:
            run_health_check(save_snapshot=True)
        except Exception:
            pass
        while not self._stop_evt.wait(6 * 3600):
            try:
                run_health_check(save_snapshot=True)
            except Exception:
                pass

    def serve_forever(self) -> None:
        server_ref = self
        self._write_api_info()
        t = threading.Thread(target=self._snapshot_loop, daemon=True)
        t.start()

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, fmt: str, *args: Any) -> None:
                return

            def _cors_origin(self) -> str | None:
                origin = (self.headers.get("Origin") or "").strip()
                if not origin:
                    return None
                if origin == "null":
                    return "null"
                if origin.startswith((
                    "http://127.0.0.1:",
                    "http://127.0.0.1",
                    "http://localhost:",
                    "http://localhost",
                    "http://[::1]:",
                    "vscode-webview://",
                    "app://",
                    "file://",
                )):
                    return origin
                return None

            def _send_cors_headers(self) -> None:
                allowed = self._cors_origin()
                if allowed:
                    self.send_header("Access-Control-Allow-Origin", allowed)
                    self.send_header("Vary", "Origin")
                self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Harness-Token")
                self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")

            def _send_json(self, data: dict[str, Any], code: int = 200) -> None:
                raw = json.dumps(data, ensure_ascii=False).encode("utf-8")
                self.send_response(code)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(raw)))
                self.send_header("Cache-Control", "no-store")
                self._send_cors_headers()
                self.end_headers()
                self.wfile.write(raw)

            def do_OPTIONS(self) -> None:
                self.send_response(204)
                self._send_cors_headers()
                self.end_headers()

            def _send_file(self, path, content_type: str) -> None:
                if not path.exists():
                    self.send_error(HTTPStatus.NOT_FOUND)
                    return
                raw = path.read_bytes()
                self.send_response(200)
                self.send_header("Content-Type", content_type)
                self.send_header("Content-Length", str(len(raw)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(raw)

            def _authorized(self, qs: dict[str, list[str]]) -> bool:
                tok = self.headers.get("X-Harness-Token") or (qs.get("token", [""])[0])
                return tok == server_ref.token

            def _read_body(self) -> dict[str, Any]:
                length = int(self.headers.get("Content-Length", "0") or "0")
                if length <= 0:
                    return {}
                raw = self.rfile.read(length)
                try:
                    value = json.loads(raw.decode("utf-8"))
                    return value if isinstance(value, dict) else {}
                except Exception:
                    return {}

            def do_GET(self) -> None:
                try:
                    with paths.workspace_snapshot():
                        self._handle_get()
                except ValueError as exc:
                    self._send_json({"ok": False, "error": str(exc)}, 400)

            def _handle_get(self) -> None:
                parsed = urlparse(self.path)
                qs = parse_qs(parsed.query)
                path = parsed.path

                if path in ("/", "/index.html"):
                    return self._send_file(UI_DIR / "index.html", "text/html; charset=utf-8")
                if path in ("/xray", "/xray.html"):
                    return self._send_file(UI_DIR / "xray.html", "text/html; charset=utf-8")
                if path == "/core.css":
                    return self._send_file(UI_DIR / "core.css", "text/css; charset=utf-8")
                if path == "/core.js":
                    return self._send_file(UI_DIR / "core.js", "application/javascript; charset=utf-8")
                if path.startswith("/shared/") or path.startswith("/design/"):
                    shared_fp, shared_ctype = theme_store.resolve_shared_asset(path)
                    if shared_fp is not None:
                        return self._send_file(shared_fp, shared_ctype)
                    return self._send_json({"ok": False, "error": f"资源不存在：{path}"}, 404)

                if not self._authorized(qs):
                    return self._send_json({"ok": False, "error": "未授权访问"}, 401)

                if path == "/api/theme":
                    return self._send_json({"ok": True, "theme": theme_store.read_theme_state()})

                if path == "/api/health":
                    b = load_board_data()
                    return self._send_json({"ok": True, "service": "system-control", "port": server_ref.port, "counts": b["counts"]})
                if path == "/api/snapshot":
                    save = qs.get("save_health", ["0"])[0] == "1"
                    x_list = xray_list_sessions()
                    return self._send_json({
                        "ok": True,
                        "workspaceDir": str(paths.workspace()),
                        "board": load_board_data(),
                        "health": run_health_check(save_snapshot=save),
                        "modules": scan_modules(),
                        "ops": list_scripts_and_services(),
                        "xray": {
                            "sessions": x_list,
                        },
                        "loop": load_loop_summary(),
                    })
                if path == "/api/board":
                    return self._send_json(load_board_data())
                if path == "/api/health-report":
                    save = qs.get("save", ["0"])[0] == "1"
                    return self._send_json(run_health_check(save_snapshot=save))
                if path == "/api/modules":
                    return self._send_json(scan_modules())
                if path == "/api/skills":
                    days_raw = qs.get("days", ["30"])[0]
                    days = int(days_raw) if days_raw.isdigit() else 30
                    force = qs.get("force", ["0"])[0] == "1"
                    return self._send_json(scan_skills_inventory(days=days, force_refresh=force))
                if path == "/api/scripts":
                    return self._send_json(list_scripts_and_services())
                if path == "/api/preview":
                    target = qs.get("path", [""])[0]
                    return self._send_json(preview_file(target))
                if path == "/api/search":
                    q_str = qs.get("q", [""])[0]
                    scope = qs.get("scope", ["all"])[0]
                    limit_raw = qs.get("limit", ["20"])[0]
                    try:
                        res = local_index.LocalSearchIndex(paths.workspace()).search(
                            q_str, scope=scope, limit=limit_raw
                        )
                    except Exception as exc:
                        return self._send_json({"ok": False, "error": f"本地索引异常：{type(exc).__name__}"}, 500)
                    return self._send_json(res, 200 if res.get("ok") else 400)
                if path == "/api/service-logs":
                    label = qs.get("label", [""])[0]
                    return self._send_json(read_service_logs(label))
                if path == "/api/xray/sessions":
                    return self._send_json(xray_list_sessions())
                if path == "/api/xray/rule-section":
                    p = qs.get("path", [""])[0]
                    sec = qs.get("section", [""])[0]
                    return self._send_json(xray_read_rule_section(p, sec))
                if path == "/api/xray/analyze":
                    sid = qs.get("session_id", [""])[0]
                    hide_eng = qs.get("hide_engineering", ["1"])[0] != "0"
                    res = xray_analyze_session(sid, hide_engineering=hide_eng)
                    if res.get("ok"):
                        turn_raw = qs.get("turn", [""])[0]
                        t_idx = int(turn_raw) if turn_raw.isdigit() else None
                        res["stream_block"] = xray_render_stream_block(
                            res["session_id"], turn_index=t_idx, hide_engineering=hide_eng
                        )
                        res["reviews"] = xray_list_reviews(res["session_id"])
                    return self._send_json(res)
                if path == "/api/loop/summary":
                    st = qs.get("status", [""])[0]
                    cat = qs.get("category", [""])[0]
                    mc_raw = qs.get("min_count", ["0"])[0]
                    mc = int(mc_raw) if mc_raw.isdigit() else 0
                    return self._send_json(load_loop_summary(status=st, category=cat, min_count=mc))
                if path == "/api/loop/digest":
                    res = load_loop_summary()
                    return self._send_json({
                        "ok": True,
                        "digest_path": res["digest_path"],
                        "counts": res["counts"],
                        "digest": res["digest"],
                    })

                return self._send_json({"ok": False, "error": f"未知接口：{path}"}, 404)

            def do_POST(self) -> None:
                try:
                    with paths.workspace_snapshot():
                        self._handle_post()
                except ValueError as exc:
                    self._send_json({"ok": False, "error": str(exc)}, 400)

            def _handle_post(self) -> None:
                parsed = urlparse(self.path)
                qs = parse_qs(parsed.query)
                path = parsed.path
                if not self._authorized(qs):
                    return self._send_json({"ok": False, "error": "未授权访问"}, 401)

                body = self._read_body()
                if path == "/api/theme":
                    return self._send_json({"ok": True, "theme": theme_store.apply_theme_patch(body, default_module_id="system-control")})
                if path == "/api/workspace":
                    return self._send_json(paths.switch_workspace(body.get("workspaceDir")))
                if path == "/api/file/save":
                    return self._send_json(save_file(str(body.get("path") or ""), str(body.get("content") or "")))
                if path == "/api/search/reindex":
                    try:
                        res = local_index.LocalSearchIndex(paths.workspace()).sync(force=True)
                    except Exception as exc:
                        return self._send_json({"ok": False, "error": f"本地索引异常：{type(exc).__name__}"}, 500)
                    return self._send_json(res, 200 if res.get("ok") else 400)
                if path == "/api/skills/remove":
                    return self._send_json(
                        remove_skill_entry(
                            str(body.get("dir_path") or ""),
                            remove_all_entries=bool(body.get("remove_all")),
                            skill_name=str(body.get("name") or ""),
                        )
                    )
                if path == "/api/skills/cleanup":
                    return self._send_json(cleanup_skill_entries(list(body.get("paths") or [])))
                if path == "/api/board/pull":
                    return self._send_json(pull_bitable())
                if path == "/api/issues/create":
                    return self._send_json(create_issue(body))
                if path == "/api/issues/status":
                    return self._send_json(update_issue_status(body))
                if path == "/api/ideas/create":
                    return self._send_json(create_idea(body))
                if path == "/api/ideas/promote":
                    return self._send_json(promote_idea_to_issue(body))
                if path == "/api/ideas/delete":
                    return self._send_json(delete_idea(body))
                if path == "/api/health/run":
                    return self._send_json(run_health_check(save_snapshot=True, force_refresh=True))
                if path == "/api/scripts/run":
                    return self._send_json(run_script(str(body.get("id") or ""), bool(body.get("confirmed"))))
                if path == "/api/services/restart":
                    return self._send_json(restart_service(str(body.get("label") or ""), bool(body.get("confirmed"))))
                if path == "/api/xray/build-test-prompt":
                    return self._send_json(
                        xray_build_path_a_prompt(
                            mode=str(body.get("mode") or "sample"),
                            session_id=str(body.get("session_id") or ""),
                            custom_prompt=str(body.get("custom_prompt") or ""),
                            hide_engineering=bool(body.get("hide_engineering", True)),
                        )
                    )
                if path == "/api/xray/review":
                    return self._send_json(xray_save_review(body))
                if path == "/api/xray/rule-section":
                    return self._send_json(
                        xray_save_rule_section(
                            str(body.get("path") or ""),
                            str(body.get("section") or ""),
                            str(body.get("content") or ""),
                        )
                    )
                if path == "/api/loop/record":
                    return self._send_json(record_test_run(body))
                if path == "/api/loop/suggestion/status":
                    return self._send_json(
                        update_suggestion_status(str(body.get("id") or ""), str(body.get("status") or ""))
                    )
                if path == "/api/loop/suggestion/promote":
                    return self._send_json(
                        promote_suggestion_to_issue(
                            str(body.get("id") or ""),
                            str(body.get("severity") or "P1 反复摩擦"),
                        )
                    )
                if path == "/api/loop/run/delete":
                    return self._send_json(delete_test_run(str(body.get("id") or "")))

                return self._send_json({"ok": False, "error": f"未知接口：{path}"}, 404)

        self._httpd = ThreadingHTTPServer((self.host, self.port), Handler)
        try:
            self._httpd.serve_forever()
        finally:
            self._stop_evt.set()
