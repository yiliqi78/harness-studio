#!/usr/bin/env python3
"""Local HTTP API + SSE broadcaster for Mind Pack (思维行囊)."""

from __future__ import annotations

import json
import os
import queue
import secrets
import sys
import threading
import time
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any
from urllib.parse import parse_qs, unquote, urlparse

import pack_store

_SSE_LOCK = threading.Lock()
_SSE_SUBSCRIBERS: list[queue.Queue[str]] = []


def broadcast_event(event_type: str, extra: dict[str, Any] | None = None) -> None:
    payload: dict[str, Any] = {
        "type": event_type,
        "counts": pack_store.get_counts(),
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
    p = pack_store.api_info_path()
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
        "pid": os.getpid(),
    }
    p.write_text(json.dumps(info, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    try:
        p.chmod(0o600)
    except OSError:
        pass
    return info


def make_handler(token: str):
    class PackHandler(BaseHTTPRequestHandler):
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

        def _check_auth(self, parsed) -> bool:
            hdr = self.headers.get("X-Pack-Token", "").strip() or self.headers.get("X-Hub-Token", "").strip()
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

        def do_GET(self) -> None:
            parsed = urlparse(self.path)
            path = parsed.path
            qs = parse_qs(parsed.query)
            if not self._check_auth(parsed):
                self._send_json({"ok": False, "error": "unauthorized"}, 401)
                return

            if path == "/api/health":
                self._send_json({"ok": True, "service": "mind-pack", "counts": pack_store.get_counts()})
                return

            if path == "/api/notes":
                status = (qs.get("status") or ["active"])[0]
                q = (qs.get("q") or [""])[0]
                tag = (qs.get("tag") or [""])[0]
                today = (qs.get("today") or ["0"])[0] in ("1", "true", "yes")
                notes = pack_store.list_notes(status=status, q=q, tag=tag, today_only=today)
                self._send_json({"ok": True, "notes": notes, "counts": pack_store.get_counts()})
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
                    hello = json.dumps({"type": "hello", "counts": pack_store.get_counts()}, ensure_ascii=False)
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

            if path == "/api/notes":
                try:
                    note = pack_store.add_note(
                        content=str(body.get("content") or ""),
                        tag=str(body.get("tag") or ""),
                        pinned=bool(body.get("pinned", False)),
                        source=str(body.get("source") or "ui"),
                        linked_conversation_id=str(body.get("linked_conversation_id") or ""),
                        client=str(body.get("client") or "antigravity"),
                    )
                except ValueError as e:
                    self._send_json({"ok": False, "error": str(e)}, 400)
                    return
                broadcast_event("notes_changed")
                self._send_json({"ok": True, "note": note, "counts": pack_store.get_counts()}, 201)
                return

            if path == "/api/notes/archive-batch":
                ids = body.get("ids")
                if not isinstance(ids, list):
                    self._send_json({"ok": False, "error": "缺少 ids 列表"}, 400)
                    return
                archived = []
                for nid in ids:
                    if not nid:
                        continue
                    res = pack_store.update_note(str(nid), {"status": "archived"})
                    if res:
                        archived.append(str(nid))
                broadcast_event("notes_changed")
                self._send_json({"ok": True, "archived_ids": archived, "counts": pack_store.get_counts()})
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
                nid = unquote(path[len("/api/notes/") :])
                note = pack_store.update_note(nid, body)
                if not note:
                    self._send_json({"ok": False, "error": "便签不存在"}, 404)
                    return
                broadcast_event("notes_changed")
                self._send_json({"ok": True, "note": note, "counts": pack_store.get_counts()})
                return

            self._send_json({"ok": False, "error": "not found"}, 404)

        def do_DELETE(self) -> None:
            parsed = urlparse(self.path)
            path = parsed.path
            if not self._check_auth(parsed):
                self._send_json({"ok": False, "error": "unauthorized"}, 401)
                return

            if path.startswith("/api/notes/"):
                nid = unquote(path[len("/api/notes/") :])
                ok = pack_store.delete_note(nid)
                broadcast_event("notes_changed")
                self._send_json({"ok": ok, "counts": pack_store.get_counts()})
                return

            self._send_json({"ok": False, "error": "not found"}, 404)

    return PackHandler


class QuietThreadingHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True

    def handle_error(self, request: Any, client_address: Any) -> None:
        _, exc, _ = sys.exc_info()
        if isinstance(exc, (ConnectionResetError, BrokenPipeError, ConnectionAbortedError, TimeoutError)):
            return
        super().handle_error(request, client_address)


def serve(port: int = 18770, fixed_token: str = "") -> None:
    pack_store.init_config()
    pack_store.init_db()
    info = ensure_api_info(port=port, fixed_token=fixed_token)
    server = QuietThreadingHTTPServer(("127.0.0.1", int(info["port"])), make_handler(info["token"]))
    print(f"[mind-pack] listening on http://127.0.0.1:{info['port']}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
