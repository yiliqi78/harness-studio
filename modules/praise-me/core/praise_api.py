#!/usr/bin/env python3
"""Local HTTP API + SSE broadcaster + background session harvester for Praise Me (我厉害吧)."""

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
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, unquote, urlparse

import praise_store
import session_harvester

_SSE_LOCK = threading.Lock()
_SSE_SUBSCRIBERS: list[queue.Queue[str]] = []
_HARVEST_LOCK = threading.Lock()


def broadcast_event(event_type: str, extra: dict[str, Any] | None = None) -> None:
    payload: dict[str, Any] = {
        "type": event_type,
        "counts": praise_store.get_counts(),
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
    p = praise_store.api_info_path()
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


def _run_harvest_safe(*, force: bool = False, discover: bool = False) -> dict[str, Any]:
    if not _HARVEST_LOCK.acquire(blocking=False):
        return {"ok": True, "busy": True, "harvested": 0, "updated": 0}
    try:
        res = session_harvester.harvest_once(force=force, discover=discover)
        if res.get("harvested", 0) > 0 or res.get("updated", 0) > 0:
            broadcast_event("harvested", {"harvested": res["harvested"], "updated": res["updated"]})
        return res
    finally:
        _HARVEST_LOCK.release()


def _harvester_loop(stop_event: threading.Event) -> None:
    # First pass after short delay (also discover recent plugin sessions once)
    if not stop_event.wait(4):
        try:
            _run_harvest_safe(force=False, discover=True)
        except Exception:
            pass
    while not stop_event.is_set():
        cfg = praise_store.load_config().get("harvester", {})
        poll_sec = max(15, int(cfg.get("poll_seconds", 45)))
        if stop_event.wait(poll_sec):
            break
        if cfg.get("enabled", True):
            try:
                _run_harvest_safe(force=False, discover=False)
            except Exception:
                pass


def make_handler(token: str):
    class PraiseHandler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args: Any) -> None:
            return

        def _send_json(self, obj: Any, status: int = 200) -> None:
            raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(raw)
            self.close_connection = True

        def _check_auth(self, parsed) -> bool:
            hdr = self.headers.get("X-Praise-Token", "").strip()
            qs = parse_qs(parsed.query)
            qtok = (qs.get("token") or [""])[0].strip()
            return secrets.compare_digest(hdr or qtok, token)

        def _read_body(self) -> dict[str, Any]:
            length = int(self.headers.get("Content-Length") or "0")
            if length <= 0:
                return {}
            raw = self.rfile.read(min(length, 2 * 1024 * 1024))
            try:
                obj = json.loads(raw.decode("utf-8"))
                return obj if isinstance(obj, dict) else {}
            except Exception:
                return {}

        def do_GET(self) -> None:
            parsed = urlparse(self.path)
            if not self._check_auth(parsed):
                self._send_json({"ok": False, "error": "Unauthorized"}, 401)
                return

            path = parsed.path
            qs = parse_qs(parsed.query)

            if path == "/api/health":
                self._send_json(
                    {
                        "ok": True,
                        "service": "praise-me",
                        "counts": praise_store.get_counts(),
                        "queue": praise_store.get_queue_health(),
                        "profiles": praise_store.PLUGIN_PROFILES,
                    }
                )
                return

            if path == "/api/counts":
                self._send_json({"ok": True, "counts": praise_store.get_counts()})
                return

            if path == "/api/entries":
                plugin_id = (qs.get("plugin_id") or ["all"])[0].strip()
                range_key = (qs.get("range") or ["all"])[0].strip()
                limit = int((qs.get("limit") or ["80"])[0] or 80)
                entries = praise_store.list_entries(plugin_id=plugin_id, range_key=range_key, limit=limit)
                self._send_json(
                    {
                        "ok": True,
                        "plugin": praise_store.get_plugin_profile(plugin_id) if plugin_id != "all" else {
                            "id": "all",
                            "name": "全部插件",
                            "tagline": "用户所有插件里攒下的高光时刻，我都收好啦～",
                            "domain": "全部自研插件汇总",
                        },
                        "entries": entries,
                        "counts": praise_store.get_counts(),
                        "profiles": praise_store.PLUGIN_PROFILES,
                    }
                )
                return

            if path == "/api/super/overview":
                range_key = (qs.get("range") or ["week"])[0].strip()
                self._send_json({"ok": True, "overview": praise_store.get_super_overview(range_key=range_key)})
                return

            if path == "/api/tracked":
                self._send_json(
                    {
                        "ok": True,
                        "tracked": praise_store.list_tracked_sessions(("tracking", "harvested", "ignored")),
                    }
                )
                return

            if path == "/api/events":
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                self.send_header("Cache-Control", "no-cache")
                self.send_header("Connection", "keep-alive")
                self.end_headers()
                q: queue.Queue[str] = queue.Queue(maxsize=64)
                with _SSE_LOCK:
                    _SSE_SUBSCRIBERS.append(q)
                try:
                    hello = json.dumps(
                        {"type": "hello", "counts": praise_store.get_counts(), "ts": int(time.time())},
                        ensure_ascii=False,
                    )
                    self.wfile.write(f"data: {hello}\n\n".encode("utf-8"))
                    self.wfile.flush()
                    while True:
                        try:
                            msg = q.get(timeout=25)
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

            self._send_json({"ok": False, "error": "Not found"}, 404)

        def do_POST(self) -> None:
            parsed = urlparse(self.path)
            if not self._check_auth(parsed):
                self._send_json({"ok": False, "error": "Unauthorized"}, 401)
                return

            path = parsed.path
            body = self._read_body()

            if path == "/api/entries":
                plugin_id = str(body.get("plugin_id") or "").strip()
                opening_line = session_harvester.clean_plain_chinese(str(body.get("opening_line") or ""))
                fact_summary = session_harvester.clean_plain_chinese(str(body.get("fact_summary") or ""))
                if not plugin_id or not fact_summary:
                    self._send_json({"ok": False, "error": "plugin_id 和 fact_summary 不能为空"}, 400)
                    return
                if not opening_line:
                    feat = str(body.get("feature_name") or praise_store.get_plugin_profile(plugin_id)["name"])
                    opening_line = session_harvester.clean_plain_chinese(
                        f"刚才在「{feat}」里，用户又顺手推进了一件正事！"
                    )
                entry = praise_store.add_or_update_entry(
                    plugin_id=plugin_id,
                    feature_name=str(body.get("feature_name") or ""),
                    opening_line=opening_line,
                    fact_summary=fact_summary,
                    impact_note=session_harvester.clean_plain_chinese(str(body.get("impact_note") or "")),
                    conversation_id=str(body.get("conversation_id") or ""),
                    source=str(body.get("source") or "direct"),
                    used_llm=bool(body.get("used_llm")),
                )
                broadcast_event("entry_added", {"plugin_id": plugin_id, "entry_id": entry["id"]})
                self._send_json({"ok": True, "entry": entry, "counts": praise_store.get_counts()}, 201)
                return

            if path == "/api/actions":
                plugin_id = str(body.get("plugin_id") or "").strip()
                summary = session_harvester.clean_plain_chinese(str(body.get("summary") or body.get("fact_summary") or ""))
                if not plugin_id or not summary:
                    self._send_json({"ok": False, "error": "plugin_id 和 summary 不能为空"}, 400)
                    return
                entry = praise_store.record_plugin_action(
                    plugin_id=plugin_id,
                    feature_name=session_harvester.clean_plain_chinese(str(body.get("feature_name") or "")),
                    summary=summary,
                    opening_line=session_harvester.clean_plain_chinese(str(body.get("opening_line") or "")),
                    impact_note=session_harvester.clean_plain_chinese(str(body.get("impact_note") or "")),
                )
                broadcast_event("action_recorded", {"plugin_id": plugin_id, "entry_id": entry["id"]})
                self._send_json({"ok": True, "entry": entry, "counts": praise_store.get_counts()}, 201)
                return

            if path == "/api/track-session":
                cid = str(body.get("conversation_id") or "").strip()
                pid = str(body.get("plugin_id") or "").strip()
                if not cid or not pid:
                    self._send_json({"ok": False, "error": "conversation_id 和 plugin_id 不能为空"}, 400)
                    return
                start_turn = body.get("start_turn_count")
                if start_turn is None:
                    # If tracking an existing session jump, optional auto-capture current turn count
                    if body.get("is_existing"):
                        parsed_t = session_harvester.parse_transcript(cid, start_turn_count=0)
                        start_turn = int(parsed_t.get("total_user_turns") or 0) if parsed_t.get("exists") else 0
                    else:
                        start_turn = 0
                rec = praise_store.register_tracked_session(
                    conversation_id=cid,
                    plugin_id=pid,
                    feature_name=str(body.get("feature_name") or ""),
                    intent=str(body.get("intent") or ""),
                    start_turn_count=int(start_turn or 0),
                )
                broadcast_event("session_tracked", {"plugin_id": pid, "conversation_id": cid})
                self._send_json({"ok": True, "tracked": rec, "counts": praise_store.get_counts()}, 201)
                return

            if path == "/api/super/generate-report":
                range_key = str(body.get("range") or "week").strip()
                try:
                    import subprocess
                    py = sys.executable
                    script = str(Path(__file__).resolve().parent / "praise_me.py")
                    subprocess.Popen(
                        [py, script, "loop-report", "--range", range_key],
                        stdin=subprocess.DEVNULL,
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                        start_new_session=True,
                        close_fds=True,
                    )
                except Exception as exc:
                    self._send_json({"ok": False, "error": str(exc)}, 500)
                    return
                self._send_json({"ok": True, "started": True})
                return

            if path == "/api/super/link-report":
                rid = str(body.get("report_id") or "").strip()
                cid = str(body.get("conversation_id") or "").strip()
                if rid and cid:
                    praise_store.update_loop_report_conversation(rid, cid)
                    broadcast_event("report_linked", {"report_id": rid, "conversation_id": cid})
                self._send_json({"ok": True})
                return

            if path == "/api/notify":
                ev = str(body.get("type") or "harvested")
                broadcast_event(ev, {"harvested": int(body.get("harvested") or 0), "updated": int(body.get("updated") or 0)})
                self._send_json({"ok": True, "counts": praise_store.get_counts()})
                return

            if path == "/api/harvest":
                boost_pid = str(body.get("plugin_id") or "").strip()
                boosted = praise_store.boost_plugin_priority(boost_pid) if boost_pid else 0
                try:
                    import subprocess
                    uid = os.getuid()
                    subprocess.Popen(
                        ["launchctl", "kickstart", f"gui/{uid}/com.praiseme.harvester"],
                        stdin=subprocess.DEVNULL,
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                        start_new_session=True,
                        close_fds=True,
                    )
                except Exception:
                    pass
                self._send_json(
                    {
                        "ok": True,
                        "started": True,
                        "boosted": boosted,
                        "counts": praise_store.get_counts(),
                    }
                )
                return

            if path == "/api/mark-read":
                pid = str(body.get("plugin_id") or "").strip()
                updated = praise_store.mark_read(pid)
                if updated > 0:
                    broadcast_event("marked_read", {"plugin_id": pid})
                self._send_json({"ok": True, "updated": updated, "counts": praise_store.get_counts()})
                return

            if path.startswith("/api/entries/") and path.endswith("/pat"):
                eid = unquote(path[len("/api/entries/") : -len("/pat")]).strip("/")
                res = praise_store.pat_entry(eid)
                if not res:
                    self._send_json({"ok": False, "error": "记录不存在"}, 404)
                    return
                broadcast_event("entry_patted", {"entry_id": eid})
                self._send_json({"ok": True, **res, "counts": praise_store.get_counts()})
                return

            self._send_json({"ok": False, "error": "Not found"}, 404)

        def do_DELETE(self) -> None:
            parsed = urlparse(self.path)
            if not self._check_auth(parsed):
                self._send_json({"ok": False, "error": "Unauthorized"}, 401)
                return
            if parsed.path.startswith("/api/entries/"):
                eid = unquote(parsed.path[len("/api/entries/") :]).strip("/")
                ok = praise_store.delete_entry(eid)
                if ok:
                    broadcast_event("entry_deleted", {"entry_id": eid})
                self._send_json({"ok": ok, "counts": praise_store.get_counts()}, 200 if ok else 404)
                return
            self._send_json({"ok": False, "error": "Not found"}, 404)

    return PraiseHandler


class QuietThreadingHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True

    def handle_error(self, request: Any, client_address: Any) -> None:
        _, exc, _ = sys.exc_info()
        if isinstance(exc, (ConnectionResetError, BrokenPipeError, ConnectionAbortedError, TimeoutError)):
            return
        super().handle_error(request, client_address)


def serve(port: int = praise_store.DEFAULT_PORT, fixed_token: str = "") -> None:
    praise_store.init_config()
    praise_store.init_db()
    info = ensure_api_info(port=port, fixed_token=fixed_token)

    server = QuietThreadingHTTPServer(("127.0.0.1", int(port)), make_handler(info["token"]))
    print(f"praise-me api listening on http://127.0.0.1:{port}", file=sys.stderr, flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
