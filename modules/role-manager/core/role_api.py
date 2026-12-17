#!/usr/bin/env python3
"""Local HTTP API + SSE + static UI server for Role Manager (port 18767)."""

from __future__ import annotations

import json
import mimetypes
import os
import queue
import secrets
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, unquote, urlparse

import avatar_gen
import channel_store
import repo_analyzer
import role_insights
import role_store
import team_sync

_SHARED_RUNTIME_DIR = Path(__file__).resolve().parents[3] / "shared" / "runtime"
if str(_SHARED_RUNTIME_DIR) not in sys.path:
    sys.path.insert(0, str(_SHARED_RUNTIME_DIR))
import theme_store

UI_DIR = role_store.REPO_ROOT / "plugin" / "ui"


class EventHub:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._clients: list[queue.Queue[str]] = []

    def subscribe(self) -> queue.Queue[str]:
        q: queue.Queue[str] = queue.Queue(maxsize=32)
        with self._lock:
            self._clients.append(q)
        return q

    def unsubscribe(self, q: queue.Queue[str]) -> None:
        with self._lock:
            if q in self._clients:
                self._clients.remove(q)

    def broadcast(self, payload: dict[str, Any]) -> None:
        msg = f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"
        with self._lock:
            dead: list[queue.Queue[str]] = []
            for q in self._clients:
                try:
                    q.put_nowait(msg)
                except queue.Full:
                    dead.append(q)
            for q in dead:
                self._clients.remove(q)


EVENTS = EventHub()
SERVER_TOKEN = ""
SANDBOX_MODE = False


def _notify_counts() -> None:
    try:
        data = role_store.list_roles()
        EVENTS.broadcast({"type": "counts", "counts": data.get("counts", {})})
    except Exception:
        pass


class RoleHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt: str, *args: Any) -> None:  # noqa: A002
        return

    def _check_auth(self, parsed_query: dict[str, list[str]]) -> bool:
        if not SERVER_TOKEN:
            return True
        hdr = self.headers.get("X-Role-Token", "").strip()
        qs_tok = (parsed_query.get("token") or [""])[0].strip()
        return secrets.compare_digest(hdr, SERVER_TOKEN) or secrets.compare_digest(qs_tok, SERVER_TOKEN)

    def _send_json(self, code: int, data: dict[str, Any]) -> None:
        raw = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)

    def _read_json(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            return {}
        raw = self.rfile.read(min(length, 4 * 1024 * 1024))
        try:
            obj = json.loads(raw.decode("utf-8"))
            return obj if isinstance(obj, dict) else {}
        except Exception:
            return {}

    def _serve_static(self, rel: str) -> None:
        if rel.startswith("/shared/") or rel.startswith("/design/"):
            shared_fp, shared_ctype = theme_store.resolve_shared_asset(rel)
            if shared_fp is None:
                self.send_error(404)
                return
            data = shared_fp.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", shared_ctype)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)
            return
        clean = "index.html" if rel in ("", "/") else rel.lstrip("/")
        if ".." in Path(clean).parts:
            self.send_error(403)
            return
        fp = (UI_DIR / clean).resolve()
        try:
            fp.relative_to(UI_DIR.resolve())
        except ValueError:
            self.send_error(403)
            return
        if not fp.exists() or not fp.is_file():
            self.send_error(404)
            return
        ctype, _ = mimetypes.guess_type(str(fp))
        data = fp.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", f"{ctype or 'application/octet-stream'}; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def _handle_sse(self) -> None:
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "keep-alive")
        self.end_headers()
        q = EVENTS.subscribe()
        try:
            initial = role_store.list_roles().get("counts", {})
            self.wfile.write(f"data: {json.dumps({'type': 'hello', 'counts': initial}, ensure_ascii=False)}\n\n".encode("utf-8"))
            self.wfile.flush()
            while True:
                try:
                    msg = q.get(timeout=20)
                    self.wfile.write(msg.encode("utf-8"))
                    self.wfile.flush()
                except queue.Empty:
                    self.wfile.write(b": keepalive\n\n")
                    self.wfile.flush()
        except Exception:
            pass
        finally:
            EVENTS.unsubscribe(q)

    def do_GET(self) -> None:  # noqa: N802
        try:
            self._handle_get()
        except Exception as exc:
            self._send_json(500, {"ok": False, "error": str(exc) or type(exc).__name__})

    def _handle_get(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        qs = parse_qs(parsed.query)

        if not path.startswith("/api/"):
            self._serve_static(path)
            return

        if not self._check_auth(qs):
            self._send_json(401, {"ok": False, "error": "Unauthorized"})
            return

        if path == "/api/theme":
            self._send_json(200, {"ok": True, "theme": theme_store.read_theme_state()})
            return

        if path == "/api/health":
            data = role_store.list_roles()
            self._send_json(
                200,
                {
                    "ok": True,
                    "service": "role-manager",
                    "sandbox": SANDBOX_MODE,
                    "configured": data["configured"],
                    "counts": data["counts"],
                    "pid": os.getpid(),
                },
            )
            return

        if path == "/api/events":
            self._handle_sse()
            return

        if path == "/api/theme":
            self._send_json(200, {"ok": True, "theme": theme_store.apply_theme_patch(body, default_module_id="role-manager")})
            return

        if path == "/api/config":
            self._send_json(200, {"ok": True, "config": role_store.load_config()})
            return

        if path == "/api/templates":
            self._send_json(200, role_store.list_templates())
            return

        if path == "/api/roles":
            self._send_json(200, role_store.list_roles())
            return

        if path == "/api/channel":
            raw_limit = (qs.get("limit") or ["80"])[0]
            try:
                limit = int(raw_limit)
            except ValueError:
                limit = 80
            inc_av = (qs.get("avatars") or ["1"])[0] not in ("0", "false", "no")
            self._send_json(200, channel_store.get_channel_state(limit=limit, include_avatars=inc_av))
            return

        if path == "/api/channel/blackboard":
            refresh = (qs.get("refresh") or ["0"])[0] in ("1", "true", "yes")
            self._send_json(200, channel_store.get_blackboard(force=refresh))
            return

        if path == "/api/avatars/status":
            self._send_json(200, avatar_gen.get_job_status())
            return

        if path == "/api/projects/discover":
            self._send_json(200, role_store.discover_project_candidates())
            return

        if path == "/api/ideas":
            self._send_json(200, role_store.list_ideas())
            return

        if path == "/api/team/pool":
            self._send_json(200, team_sync.list_team_pool())
            return

        if path == "/api/insights":
            raw_days = (qs.get("days") or ["30"])[0]
            try:
                days = int(raw_days)
            except ValueError:
                days = 30
            if days not in (0, 7, 30, 90):
                days = 30
            refresh = (qs.get("refresh") or ["0"])[0] in ("1", "true", "yes")
            self._send_json(200, role_insights.compute_insights(days=days, force_refresh=refresh))
            return

        if path == "/api/discovery/scan":
            raw_days = (qs.get("days") or ["60"])[0]
            try:
                days = int(raw_days)
            except ValueError:
                days = 60
            if days not in (0, 30, 60, 90):
                days = 60
            refresh = (qs.get("refresh") or ["0"])[0] in ("1", "true", "yes")
            self._send_json(200, role_insights.scan_workflow_discovery(days=days, force_refresh=refresh))
            return

        if path.startswith("/api/roles/"):
            rest = path[len("/api/roles/"):]
            parts = [unquote(p) for p in rest.split("/") if p]
            if len(parts) == 1:
                res = role_store.get_role_detail(parts[0])
                self._send_json(200 if res.get("ok") else 404, res)
                return
            if len(parts) == 2 and parts[1] == "file":
                rel = (qs.get("path") or [""])[0]
                res = role_store.read_role_file(parts[0], rel)
                self._send_json(200 if res.get("ok") else 404, res)
                return
            if len(parts) == 2 and parts[1] == "team-preview":
                res = team_sync.preview_team_publish(parts[0])
                self._send_json(200 if res.get("ok") else 404, res)
                return
            if len(parts) == 2 and parts[1] == "context-prompt":
                res = role_store.build_role_context_prompt(parts[0])
                self._send_json(200 if res.get("ok") else 404, res)
                return
            if len(parts) == 2 and parts[1] == "memory-health":
                res = role_store.get_role_memory_health(parts[0])
                status_code = (
                    200 if res.get("ok")
                    else (404 if res.get("not_found") else (403 if res.get("readonly") else 400))
                )
                self._send_json(status_code, res)
                return

        self._send_json(404, {"ok": False, "error": f"Unknown endpoint: {path}"})

    def do_POST(self) -> None:  # noqa: N802
        try:
            self._handle_post()
        except Exception as exc:
            self._send_json(500, {"ok": False, "error": str(exc) or type(exc).__name__})

    def _handle_post(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        qs = parse_qs(parsed.query)
        if not self._check_auth(qs):
            self._send_json(401, {"ok": False, "error": "Unauthorized"})
            return

        body = self._read_json()

        if path == "/api/theme":
            self._send_json(200, {"ok": True, "theme": theme_store.apply_theme_patch(body, default_module_id="role-manager")})
            return

        if path == "/api/config":
            role_store.save_config(body)
            _notify_counts()
            self._send_json(200, {"ok": True, "config": role_store.load_config()})
            return

        if path == "/api/roles":
            res = role_store.create_role(body)
            if res.get("ok"):
                _notify_counts()
            self._send_json(200 if res.get("ok") else 400, res)
            return

        if path == "/api/repo/analyze":
            res = repo_analyzer.analyze_repo(str(body.get("url") or ""))
            self._send_json(200 if res.get("ok") else 400, res)
            return

        if path == "/api/repo/create":
            res = repo_analyzer.create_role_from_repo(body)
            if res.get("ok"):
                _notify_counts()
            self._send_json(200 if res.get("ok") else 400, res)
            return

        if path == "/api/projects/init-pm":
            res = role_store.init_project_manager(
                str(body.get("project_root") or ""),
                str(body.get("name") or ""),
            )
            if res.get("ok"):
                _notify_counts()
            self._send_json(200 if res.get("ok") else 400, res)
            return

        if path == "/api/ideas":
            res = role_store.add_idea(str(body.get("content") or ""), str(body.get("tag") or "交互"))
            self._send_json(200 if res.get("ok") else 400, res)
            return

        if path == "/api/channel/send":
            mode = str(body.get("mode") or "chat").strip().lower()
            if mode not in ("chat", "execute", "auto"):
                mode = "chat"
            res = channel_store.dispatch_message(
                str(body.get("text") or ""),
                mentions=body.get("mentions") if isinstance(body.get("mentions"), list) else None,
                run_brief=bool(body.get("run_brief", True)),
                auto_delegate=bool(body.get("auto_delegate", True)),
                mode=mode,
                on_update=lambda: EVENTS.broadcast({"type": "channel", "ts": time.time()}),
            )
            if res.get("ok"):
                EVENTS.broadcast({"type": "channel", "total_messages": len(res.get("messages") or [])})
            self._send_json(200 if res.get("ok") else 400, res)
            return

        if path == "/api/channel/post":
            res = channel_store.post_message(
                str(body.get("sender") or "系统"),
                str(body.get("text") or ""),
                sender_id=str(body.get("sender_id") or ""),
                msg_type=str(body.get("type") or "reply"),
                mentions=body.get("mentions") if isinstance(body.get("mentions"), list) else None,
                conv_id=str(body.get("conv_id") or ""),
                meta=body.get("meta") if isinstance(body.get("meta"), dict) else {},
            )
            if res.get("ok"):
                EVENTS.broadcast({"type": "channel", "message": res.get("message")})
            self._send_json(200 if res.get("ok") else 400, res)
            return

        if path == "/api/channel/handoff":
            res = channel_store.build_handoff_prompt(str(body.get("msg_id") or ""))
            self._send_json(200 if res.get("ok") else 400, res)
            return

        if path == "/api/channel/clear":
            res = channel_store.clear_messages()
            EVENTS.broadcast({"type": "channel", "cleared": True})
            self._send_json(200, res)
            return

        if path == "/api/discovery/synthesize":
            try:
                days = int(body.get("days") if body.get("days") is not None else 60)
            except (TypeError, ValueError):
                days = 60
            if days not in (0, 30, 60, 90):
                days = 60
            res = role_insights.synthesize_workflow_recommendations(
                days=days,
                force_refresh=bool(body.get("refresh")),
                raw_output=str(body.get("raw_output") or ""),
            )
            self._send_json(200 if res.get("ok") else 400, res)
            return

        if path == "/api/events":
            res = role_store.record_event(
                str(body.get("role_id") or ""),
                str(body.get("type") or ""),
                body.get("meta") if isinstance(body.get("meta"), dict) else {},
            )
            self._send_json(200 if res.get("ok") else 400, res)
            return

        if path.startswith("/api/ideas/"):
            rest = path[len("/api/ideas/"):]
            parts = [unquote(p) for p in rest.split("/") if p]
            if len(parts) == 2 and parts[1] == "update":
                res = role_store.update_idea(
                    parts[0],
                    status=body.get("status"),
                    content=body.get("content"),
                )
                self._send_json(200 if res.get("ok") else 400, res)
                return
            if len(parts) == 2 and parts[1] == "delete":
                res = role_store.delete_idea(parts[0])
                self._send_json(200 if res.get("ok") else 400, res)
                return

        if path == "/api/avatars/sync":
            only_missing = not bool(body.get("force"))
            res = avatar_gen.start_sync_job_async(
                only_missing=only_missing,
                on_progress=lambda st: (
                    EVENTS.broadcast({"type": "avatar_progress", "status": st}),
                    _notify_counts(),
                ),
            )
            self._send_json(200 if res.get("ok") else 400, res)
            return

        if path == "/api/avatars/generate":
            res = avatar_gen.generate_preview_avatar(
                name=str(body.get("name") or ""),
                summary=str(body.get("summary") or ""),
                scenarios=str(body.get("scenarios") or ""),
                values=str(body.get("values") or ""),
                extra_prompt=str(body.get("prompt") or ""),
            )
            if res.get("ok"):
                _notify_counts()
            self._send_json(200 if res.get("ok") else 400, res)
            return

        if path.startswith("/api/roles/"):
            rest = path[len("/api/roles/"):]
            parts = [unquote(p) for p in rest.split("/") if p]
            if len(parts) == 3 and parts[1] == "file" and parts[2] == "diff":
                res = role_store.preview_role_file_diff(
                    parts[0],
                    str(body.get("path") or ""),
                    body.get("content"),
                )
                status_code = 200 if res.get("ok") else (
                    403 if res.get("readonly") else (404 if res.get("not_found") else 400)
                )
                self._send_json(status_code, res)
                return
            if len(parts) == 2 and parts[1] == "init-module":
                res = role_store.init_role_module(parts[0], str(body.get("module") or ""))
                if res.get("ok"):
                    _notify_counts()
                self._send_json(200 if res.get("ok") else 400, res)
                return
            if len(parts) == 2 and parts[1] == "wish":
                res = role_store.append_wish(
                    parts[0],
                    str(body.get("content") or ""),
                    str(body.get("severity") or "normal"),
                )
                if res.get("ok"):
                    _notify_counts()
                self._send_json(200 if res.get("ok") else 400, res)
                return
            if len(parts) == 2 and parts[1] == "archive":
                res = role_store.archive_role(
                    parts[0],
                    remove_from_registry=bool(body.get("remove_from_registry", True)),
                )
                if res.get("ok"):
                    _notify_counts()
                self._send_json(200 if res.get("ok") else 400, res)
                return
            if len(parts) == 2 and parts[1] == "unarchive":
                res = role_store.unarchive_role(
                    parts[0],
                    register_to_index=bool(body.get("register_to_index", True)),
                )
                if res.get("ok"):
                    _notify_counts()
                self._send_json(200 if res.get("ok") else 400, res)
                return
            if len(parts) == 2 and parts[1] == "avatar":
                res = avatar_gen.generate_role_avatar(
                    parts[0],
                    extra_prompt=str(body.get("prompt") or ""),
                    force=True,
                )
                if res.get("ok"):
                    _notify_counts()
                self._send_json(200 if res.get("ok") else 400, res)
                return
            if len(parts) == 2 and parts[1] == "rename":
                res = role_store.rename_role(parts[0], str(body.get("new_name") or ""))
                if res.get("ok"):
                    _notify_counts()
                self._send_json(200 if res.get("ok") else 400, res)
                return
            if len(parts) == 2 and parts[1] == "publish-team":
                res = team_sync.publish_to_team(
                    parts[0],
                    summary=str(body.get("summary") or ""),
                    version=str(body.get("version") or ""),
                    notify=bool(body.get("notify", True)),
                    create_issue=bool(body.get("create_issue", False)),
                    notify_target=str(body.get("notify_target") or ""),
                    sanitize_compat=bool(body.get("sanitize_compat", True)),
                    generate_readme=bool(body.get("generate_readme", True)),
                )
                self._send_json(200 if res.get("ok") else 400, res)
                return

        self._send_json(404, {"ok": False, "error": f"Unknown endpoint: {path}"})

    def do_PUT(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        path = parsed.path
        qs = parse_qs(parsed.query)
        if not self._check_auth(qs):
            self._send_json(401, {"ok": False, "error": "Unauthorized"})
            return

        body = self._read_json()
        if path.startswith("/api/roles/"):
            rest = path[len("/api/roles/"):]
            parts = [unquote(p) for p in rest.split("/") if p]
            if len(parts) == 2 and parts[1] == "file":
                exp_mtime = body.get("expected_mtime_ns")
                res = role_store.write_role_file(
                    parts[0],
                    str(body.get("path") or ""),
                    str(body.get("content") or ""),
                    expected_mtime_ns=exp_mtime,
                    force=bool(body.get("force", False)),
                )
                if res.get("ok"):
                    _notify_counts()
                status_code = (
                    200 if res.get("ok")
                    else (404 if res.get("not_found")
                          else (403 if res.get("readonly")
                                else (409 if res.get("conflict") else 400)))
                )
                self._send_json(status_code, res)
                return

        self._send_json(404, {"ok": False, "error": f"Unknown endpoint: {path}"})


class QuietThreadingHTTPServer(ThreadingHTTPServer):
    def handle_error(self, request, client_address) -> None:
        _, exc, _ = sys.exc_info()
        if isinstance(exc, (BrokenPipeError, ConnectionResetError, ConnectionAbortedError)):
            return
        super().handle_error(request, client_address)


def serve(port: int = 18767, fixed_token: str = "", sandbox: bool = False) -> None:
    global SERVER_TOKEN, SANDBOX_MODE
    SANDBOX_MODE = sandbox
    SERVER_TOKEN = fixed_token or secrets.token_urlsafe(24)

    info = {
        "host": "127.0.0.1",
        "port": port,
        "token": SERVER_TOKEN,
        "pid": os.getpid(),
        "started_at": time.strftime("%Y-%m-%d %H:%M:%S"),
    }
    api_path = role_store.api_info_path()
    api_path.write_text(json.dumps(info, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.chmod(api_path, 0o600)

    server = QuietThreadingHTTPServer(("127.0.0.1", port), RoleHandler)
    print(f"Role Manager listening on http://127.0.0.1:{port} (pid={os.getpid()})", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
