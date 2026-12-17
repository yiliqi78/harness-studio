#!/usr/bin/env python3
"""Local HTTP API + static web UI server + SSE broadcaster for Daily Session Hub."""

from __future__ import annotations

import json
import mimetypes
import os
import queue
import secrets
import subprocess
import sys
import threading
import time
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, unquote, urlparse

import hub_insights
import hub_store

_SHARED_RUNTIME_DIR = Path(__file__).resolve().parents[3] / "shared" / "runtime"
if str(_SHARED_RUNTIME_DIR) not in sys.path:
    sys.path.insert(0, str(_SHARED_RUNTIME_DIR))
import local_index
import theme_store


def _proxy_mind_pack(method: str, req_path: str, query: str = "", body: dict[str, Any] | None = None) -> dict[str, Any] | None:
    """Forward /api/notes requests to standalone Mind Pack service when online."""
    api_p = Path.home() / ".mind-pack" / "api.json"
    if not api_p.exists():
        return None
    try:
        import urllib.request
        info = json.loads(api_p.read_text(encoding="utf-8"))
        if not info.get("port") or not info.get("token"):
            return None
        url = f"http://127.0.0.1:{info['port']}{req_path}" + (f"?{query}" if query else "")
        data = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
        headers = {"X-Pack-Token": str(info["token"])}
        if data is not None:
            headers["Content-Type"] = "application/json"
        req = urllib.request.Request(url, data=data, headers=headers, method=method)
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(req, timeout=4) as r:
            return json.loads(r.read().decode("utf-8"))
    except Exception:
        return None

REPO_ROOT = Path(__file__).resolve().parent.parent
UI_DIR = REPO_ROOT / "plugin" / "ui"

_SSE_LOCK = threading.Lock()
_SSE_SUBSCRIBERS: list[queue.Queue[str]] = []


def broadcast_event(event_type: str, extra: dict[str, Any] | None = None) -> None:
    payload: dict[str, Any] = {
        "type": event_type,
        "counts": hub_store.get_counts(),
        "ts": int(time.time()),
    }
    if extra:
        payload.update(extra)
    msg = f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"
    with _SSE_LOCK:
        dead: list[queue.Queue[str]] = []
        for q in _SSE_SUBSCRIBERS:
            try:
                q.put_nowait(msg)
            except queue.Full:
                dead.append(q)
        for q in dead:
            if q in _SSE_SUBSCRIBERS:
                _SSE_SUBSCRIBERS.remove(q)


def ensure_api_info(port: int, fixed_token: str = "") -> dict[str, Any]:
    p = hub_store.api_info_path()
    token = fixed_token
    if not token and p.exists():
        try:
            old = json.loads(p.read_text(encoding="utf-8"))
            if old.get("token"):
                token = str(old["token"])
        except Exception:
            pass
    if not token:
        token = secrets.token_urlsafe(24)
    info = {
        "host": "127.0.0.1",
        "port": int(port),
        "token": token,
        "pid": __import__("os").getpid(),
    }
    p.write_text(json.dumps(info, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    try:
        p.chmod(0o600)
    except OSError:
        pass
    return info


def make_handler(token: str, sandbox: bool = False):
    class HubHandler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args: Any) -> None:
            return

        def _send_json(self, obj: Any, status: int = 200) -> None:
            raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(raw)

        def _send_bytes(self, data: bytes, ctype: str, status: int = 200) -> None:
            self.send_response(status)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)

        def _check_auth(self, parsed) -> bool:
            hdr = self.headers.get("X-Hub-Token", "").strip()
            qs = parse_qs(parsed.query)
            qtok = (qs.get("token") or [""])[0].strip()
            return hdr == token or qtok == token

        def _read_json_body(self) -> dict[str, Any]:
            length = int(self.headers.get("Content-Length", "0") or "0")
            if length <= 0:
                return {}
            raw = self.rfile.read(min(length, 2 * 1024 * 1024))
            try:
                data = json.loads(raw.decode("utf-8"))
                return data if isinstance(data, dict) else {}
            except Exception:
                return {}

        def _serve_static(self, rel_path: str) -> None:
            if rel_path.startswith("/shared/") or rel_path.startswith("/design/"):
                shared_fp, shared_ctype = theme_store.resolve_shared_asset(rel_path)
                if shared_fp is not None:
                    self._send_bytes(shared_fp.read_bytes(), shared_ctype, 200)
                    return
                self._send_json({"ok": False, "error": "not found"}, 404)
                return
            name = "index.html" if rel_path in ("", "/") else rel_path.lstrip("/")
            if name == "_host.html":
                target = REPO_ROOT / "tools" / "host_sim.html"
            else:
                target = (UI_DIR / name).resolve()
                if UI_DIR.resolve() not in target.parents and target != UI_DIR.resolve():
                    self._send_json({"ok": False, "error": "forbidden"}, 403)
                    return
            if not target.exists() or not target.is_file():
                self._send_json({"ok": False, "error": "not found"}, 404)
                return
            ctype, _ = mimetypes.guess_type(str(target))
            if not ctype:
                ctype = "application/octet-stream"
            if ctype.startswith("text/") or ctype.endswith("javascript") or ctype.endswith("json"):
                ctype = f"{ctype}; charset=utf-8"
            self._send_bytes(target.read_bytes(), ctype, 200)

        def do_GET(self) -> None:
            parsed = urlparse(self.path)
            path = parsed.path
            qs = parse_qs(parsed.query)

            if not path.startswith("/api/"):
                self._serve_static(path)
                return

            if not self._check_auth(parsed):
                self._send_json({"ok": False, "error": "unauthorized"}, 401)
                return

            if path == "/api/theme":
                self._send_json({"ok": True, "theme": theme_store.read_theme_state()})
                return

            if path == "/api/health":
                cfg = hub_store.load_config()
                self._send_json(
                    {
                        "ok": True,
                        "service": "daily-session-hub",
                        "sandbox": sandbox,
                        "counts": hub_store.get_counts(),
                        "profile": cfg.get("profile", {}),
                    }
                )
                return

            if path == "/api/theme":
                self._send_json({"ok": True, "theme": theme_store.apply_theme_patch(body, default_module_id="daily-session-hub")})
                return

            if path == "/api/notes":
                proxied = _proxy_mind_pack("GET", "/api/notes", parsed.query)
                if proxied is not None:
                    self._send_json(proxied)
                    return
                status = (qs.get("status") or ["active"])[0]
                q = (qs.get("q") or [""])[0]
                tag = (qs.get("tag") or [""])[0]
                today = (qs.get("today") or ["0"])[0] in ("1", "true", "yes")
                notes = hub_store.list_notes(status=status, q=q, tag=tag, today_only=today)
                self._send_json({"ok": True, "notes": notes, "counts": hub_store.get_counts()})
                return

            if path == "/api/carryovers":
                inc = (qs.get("include_done") or ["1"])[0] in ("1", "true", "yes")
                items = hub_store.list_carryovers(include_done=inc)
                self._send_json({"ok": True, "carryovers": items, "counts": hub_store.get_counts()})
                return

            if path == "/api/today-brief":
                brief = hub_insights.build_today_brief()
                self._send_json({"ok": True, **brief})
                return

            if path == "/api/insights":
                period = (qs.get("period") or ["7d"])[0]
                force = (qs.get("force") or ["0"])[0] in ("1", "true", "yes")
                res = hub_insights.generate_insights(period=period, force=force)
                self._send_json(res)
                return

            if path == "/api/search":
                q_str = (qs.get("q") or [""])[0]
                scope = (qs.get("scope") or ["all"])[0]
                limit_raw = (qs.get("limit") or ["20"])[0]
                try:
                    ws_root = (hub_store.load_config().get("profile") or {}).get("workspace_root") or None
                    idx = local_index.LocalSearchIndex(ws_root, hub_db=hub_store.db_path())
                    res = idx.search(q_str, scope=scope, limit=limit_raw)
                except Exception as exc:
                    self._send_json({"ok": False, "error": f"本地索引异常：{type(exc).__name__}"}, 500)
                    return
                self._send_json(res, 200 if res.get("ok") else 400)
                return

            if path == "/api/events":
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                self.send_header("Cache-Control", "no-cache")
                self.send_header("Connection", "keep-alive")
                self.end_headers()
                q: queue.Queue[str] = queue.Queue(maxsize=32)
                with _SSE_LOCK:
                    _SSE_SUBSCRIBERS.append(q)
                try:
                    hello = json.dumps(
                        {"type": "hello", "counts": hub_store.get_counts()},
                        ensure_ascii=False,
                    )
                    self.wfile.write(f"data: {hello}\n\n".encode("utf-8"))
                    self.wfile.flush()
                    while True:
                        try:
                            msg = q.get(timeout=20)
                            self.wfile.write(msg.encode("utf-8"))
                            self.wfile.flush()
                        except queue.Empty:
                            self.wfile.write(b": keepalive\n\n")
                            self.wfile.flush()
                except (BrokenPipeError, ConnectionResetError, OSError):
                    pass
                finally:
                    with _SSE_LOCK:
                        if q in _SSE_SUBSCRIBERS:
                            _SSE_SUBSCRIBERS.remove(q)
                return

            self._send_json({"ok": False, "error": "not found"}, 404)

        def do_POST(self) -> None:
            parsed = urlparse(self.path)
            path = parsed.path
            if not self._check_auth(parsed):
                self._send_json({"ok": False, "error": "unauthorized"}, 401)
                return
            body = self._read_json_body()

            if path == "/api/theme":
                self._send_json({"ok": True, "theme": theme_store.apply_theme_patch(body, default_module_id="daily-session-hub")})
                return

            if path == "/api/notes":
                proxied = _proxy_mind_pack("POST", "/api/notes", "", body)
                if proxied is not None:
                    self._send_json(proxied, 201 if proxied.get("ok") else 400)
                    return
                try:
                    note = hub_store.add_note(
                        content=str(body.get("content") or ""),
                        tag=str(body.get("tag") or ""),
                        pinned=bool(body.get("pinned", False)),
                        source=str(body.get("source") or "ui"),
                        linked_conversation_id=str(body.get("linked_conversation_id") or ""),
                    )
                except ValueError as e:
                    self._send_json({"ok": False, "error": str(e)}, 400)
                    return
                broadcast_event("notes_changed")
                self._send_json({"ok": True, "note": note, "counts": hub_store.get_counts()}, 201)
                return

            if path == "/api/carryovers":
                try:
                    item = hub_store.add_carryover(
                        title=str(body.get("title") or ""),
                        context=str(body.get("context") or ""),
                        source_file=str(body.get("source_file") or ""),
                    )
                except ValueError as e:
                    self._send_json({"ok": False, "error": str(e)}, 400)
                    return
                broadcast_event("carryovers_changed")
                self._send_json({"ok": True, "carryover": item, "counts": hub_store.get_counts()}, 201)
                return

            if path == "/api/carryovers/refresh":
                res = hub_insights.sync_carryovers_deep()
                broadcast_event("carryovers_changed")
                self._send_json(
                    {
                        "ok": True,
                        "sync": res,
                        "carryovers": hub_store.list_carryovers(include_done=True),
                        "counts": hub_store.get_counts(),
                    }
                )
                return

            if path == "/api/today-brief/collect":
                mode = str(body.get("mode") or "open")
                res = hub_insights.trigger_collector(mode=mode)
                brief = hub_insights.build_today_brief()
                broadcast_event("carryovers_changed")
                self._send_json({"ok": bool(res.get("ok")), "collect": res, **brief})
                return

            if path == "/api/insights/to-issue":
                res = hub_insights.push_idea_to_harness_board(
                    title=str(body.get("title") or ""),
                    detail=str(body.get("detail") or ""),
                    evidence=str(body.get("evidence") or ""),
                    category=str(body.get("category") or "外部新玩法引入"),
                )
                self._send_json(res)
                return

            if path == "/api/inbox-todos/done":
                uid = str(body.get("uid") or "").strip()
                if not uid:
                    self._send_json({"ok": False, "error": "缺少 uid"}, 400)
                    return
                res = hub_insights.toggle_tiny_inbox_todo(uid=uid, done=bool(body.get("done", True)))
                self._send_json(res)
                return

            if path == "/api/sessions/enrich":
                convs = body.get("conversations")
                if not isinstance(convs, list):
                    convs = []
                enriched = hub_store.enrich_sessions(convs)
                self._send_json({"ok": True, "sessions": enriched})
                return

            if path == "/api/sessions/detail":
                conv = body.get("conversation")
                if not isinstance(conv, dict):
                    self._send_json({"ok": False, "error": "缺少 conversation 对象"}, 400)
                    return
                detail = hub_store.build_session_detail(conv)
                self._send_json({"ok": True, "detail": detail})
                return

            if path == "/api/sessions/auto-title":
                conv = body.get("conversation")
                if not isinstance(conv, dict):
                    self._send_json({"ok": False, "error": "缺少 conversation 对象"}, 400)
                    return
                res = hub_store.generate_chinese_title(conv)
                self._send_json({"ok": True, **res})
                return

            if path == "/api/sessions/batch-auto-title":
                convs = body.get("conversations")
                if not isinstance(convs, list) or not convs:
                    self._send_json({"ok": False, "error": "缺少 conversations 列表"}, 400)
                    return
                res = hub_store.generate_batch_chinese_titles(
                    convs, force=bool(body.get("force"))
                )
                broadcast_event("sessions_changed")
                self._send_json({"ok": True, **res})
                return

            if path == "/api/sessions/handoff-pack":
                convs = body.get("conversations")
                if not isinstance(convs, list) or not convs:
                    self._send_json({"ok": False, "error": "请至少选择一个会话"}, 400)
                    return
                res = hub_store.build_multi_handoff_prompt(
                    conversations=convs,
                    focus_note=str(body.get("focus_note") or ""),
                )
                self._send_json({"ok": True, **res})
                return

            if path == "/api/session-meta":
                cid = str(body.get("conversation_id") or "").strip()
                if not cid:
                    self._send_json({"ok": False, "error": "缺少 conversation_id"}, 400)
                    return
                meta = hub_store.upsert_session_meta(cid, body)
                broadcast_event("sessions_changed")
                self._send_json({"ok": True, "meta": meta})
                return

            if path == "/api/search/reindex":
                try:
                    ws_root = (hub_store.load_config().get("profile") or {}).get("workspace_root") or None
                    idx = local_index.LocalSearchIndex(ws_root, hub_db=hub_store.db_path())
                    res = idx.sync(force=True)
                except Exception as exc:
                    self._send_json({"ok": False, "error": f"本地索引异常：{type(exc).__name__}"}, 500)
                    return
                self._send_json(res, 200 if res.get("ok") else 400)
                return

            if path == "/api/reveal-file":
                raw_path = str(body.get("path") or "").strip()
                if not raw_path or "\x00" in raw_path or not os.path.isabs(raw_path):
                    self._send_json({"ok": False, "error": "路径必须是有效的绝对路径"}, 400)
                    return
                real_path = os.path.realpath(raw_path)
                if not os.path.exists(real_path):
                    self._send_json({"ok": False, "error": "文件不存在"}, 404)
                    return
                is_dir = os.path.isdir(real_path)
                if sys.platform == "darwin":
                    cmd = ["open", real_path] if is_dir else ["open", "-R", real_path]
                elif sys.platform == "win32":
                    cmd = ["explorer", real_path] if is_dir else ["explorer", f"/select,{real_path}"]
                else:
                    cmd = ["xdg-open", real_path if is_dir else os.path.dirname(real_path)]
                try:
                    subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                except OSError as e:
                    self._send_json({"ok": False, "error": f"打开文件管理器失败：{e}"}, 500)
                    return
                self._send_json({"ok": True, "path": real_path, "is_dir": is_dir})
                return

            self._send_json({"ok": False, "error": "not found"}, 404)

        def do_PATCH(self) -> None:
            parsed = urlparse(self.path)
            path = parsed.path
            if not self._check_auth(parsed):
                self._send_json({"ok": False, "error": "unauthorized"}, 401)
                return
            body = self._read_json_body()

            if path.startswith("/api/notes/"):
                proxied = _proxy_mind_pack("PATCH", path, "", body)
                if proxied is not None:
                    self._send_json(proxied, 200 if proxied.get("ok") else 404)
                    return
                nid = unquote(path[len("/api/notes/") :])
                note = hub_store.update_note(nid, body)
                if not note:
                    self._send_json({"ok": False, "error": "便签不存在"}, 404)
                    return
                broadcast_event("notes_changed")
                self._send_json({"ok": True, "note": note, "counts": hub_store.get_counts()})
                return

            if path.startswith("/api/carryovers/"):
                cid = unquote(path[len("/api/carryovers/") :])
                item = hub_store.update_carryover(cid, body)
                if not item:
                    self._send_json({"ok": False, "error": "遗留事项不存在"}, 404)
                    return
                broadcast_event("carryovers_changed")
                self._send_json({"ok": True, "carryover": item, "counts": hub_store.get_counts()})
                return

            self._send_json({"ok": False, "error": "not found"}, 404)

        def do_DELETE(self) -> None:
            parsed = urlparse(self.path)
            path = parsed.path
            if not self._check_auth(parsed):
                self._send_json({"ok": False, "error": "unauthorized"}, 401)
                return

            if path.startswith("/api/notes/"):
                proxied = _proxy_mind_pack("DELETE", path, "")
                if proxied is not None:
                    self._send_json(proxied)
                    return
                nid = unquote(path[len("/api/notes/") :])
                ok = hub_store.delete_note(nid)
                broadcast_event("notes_changed")
                self._send_json({"ok": ok, "counts": hub_store.get_counts()})
                return

            if path.startswith("/api/carryovers/"):
                cid = unquote(path[len("/api/carryovers/") :])
                ok = hub_store.delete_carryover(cid)
                broadcast_event("carryovers_changed")
                self._send_json({"ok": ok, "counts": hub_store.get_counts()})
                return

            self._send_json({"ok": False, "error": "not found"}, 404)

    return HubHandler


class QuietThreadingHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True

    def handle_error(self, request: Any, client_address: Any) -> None:
        _, exc, _ = __import__("sys").exc_info()
        if isinstance(exc, (ConnectionResetError, BrokenPipeError, ConnectionAbortedError, TimeoutError)):
            return
        super().handle_error(request, client_address)


def serve(port: int = 18766, fixed_token: str = "", sandbox: bool = False) -> None:
    hub_store.init_config()
    hub_store.init_db()
    info = ensure_api_info(port=port, fixed_token=fixed_token)
    server = QuietThreadingHTTPServer(("127.0.0.1", int(info["port"])), make_handler(info["token"], sandbox=sandbox))
    print(f"[daily-session-hub] listening on http://127.0.0.1:{info['port']} (sandbox={sandbox})", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
