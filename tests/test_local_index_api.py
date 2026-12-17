#!/usr/bin/env python3
"""HTTP API integration tests for PR 2: local search & role memory health/diff endpoints."""
from __future__ import annotations

import importlib
import json
import os
import socket
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
_NO_PROXY_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _http_json(
    base_url: str,
    method: str,
    path: str,
    *,
    token_header: str,
    token: str,
    body: dict | None = None,
) -> tuple[int, dict]:
    data = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
    req = urllib.request.Request(
        f"{base_url}{path}",
        data=data,
        method=method,
        headers={
            token_header: token,
            "Content-Type": "application/json",
        },
    )
    try:
        with _NO_PROXY_OPENER.open(req, timeout=5) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        try:
            raw = exc.read().decode("utf-8", errors="replace")
            code = exc.code
        finally:
            exc.close()
        try:
            payload = json.loads(raw)
        except ValueError:
            payload = {"ok": False, "raw": raw}
        return code, payload


class TestLocalIndexHttpIntegration(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.studio_home = self.root / "studio-home"
        self.ws = self.root / "workspace"
        self.hub_dir = self.root / "session-hub"
        self.pack_dir = self.root / "mind-pack"
        self.rm_dir = self.root / "role-manager"
        for d in (self.studio_home, self.ws, self.hub_dir, self.pack_dir, self.rm_dir):
            d.mkdir(parents=True, exist_ok=True)

        (self.studio_home / "config.json").write_text(
            json.dumps({"workspaceDir": str(self.ws)}, ensure_ascii=False),
            encoding="utf-8",
        )

        # Workspace docs + partner readonly MEMORY.md + writable role MEMORY.md
        (self.ws / "MEMORY.md").write_text(
            "# 核心搭档长期记忆\n- 根目录规则保持只读。\n",
            encoding="utf-8",
        )
        (self.ws / "SOUL.md").write_text("# 核心搭档\n保持克制。\n", encoding="utf-8")
        docs = self.ws / "01_Docs"
        docs.mkdir()
        (docs / "guide.md").write_text(
            "# 团队审批指南\n- 涉及外发操作前先完成审批确认。\n",
            encoding="utf-8",
        )
        role_dir = self.ws / "06_Agents" / "reviewer"
        role_dir.mkdir(parents=True)
        (role_dir / "identity.md").write_text("# 研发评审员\n负责代码审查。\n", encoding="utf-8")
        (role_dir / "MEMORY.md").write_text(
            "\n".join([
                "# 长期记忆 · 研发评审员",
                "- 发现两份以上重复实现逻辑时，先抽取公共模块收口单一真相源，再统一修复与补测。",
                "- 发现两份以上重复实现逻辑时，先抽取公共模块收口单一真相源，再做修复与回归测试。",
                "## 历史备忘（2025-10-01）",
                "- 旧版检查脚本备忘。",
            ]) + "\n",
            encoding="utf-8",
        )

        self._orig_sys_path = list(sys.path)
        self._saved_env = {
            k: os.environ.get(k)
            for k in (
                "HARNESS_STUDIO_HOME",
                "HARNESS_WORKSPACE_DIR",
                "SESSION_HUB_DATA_DIR",
                "MIND_PACK_DATA_DIR",
                "ROLE_MANAGER_DATA_DIR",
                "SYSTEM_CONTROL_WORKSPACE",
            )
        }
        os.environ["HARNESS_STUDIO_HOME"] = str(self.studio_home)
        os.environ["HARNESS_WORKSPACE_DIR"] = str(self.ws)
        os.environ["SESSION_HUB_DATA_DIR"] = str(self.hub_dir)
        os.environ["MIND_PACK_DATA_DIR"] = str(self.pack_dir)
        os.environ["ROLE_MANAGER_DATA_DIR"] = str(self.rm_dir)
        os.environ["SYSTEM_CONTROL_WORKSPACE"] = str(self.ws)

    def tearDown(self) -> None:
        sys.path[:] = self._orig_sys_path
        for k, v in self._saved_env.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
        self._tmp.cleanup()

    def test_daily_session_hub_search_and_reindex_http(self) -> None:
        core_dir = str(REPO_ROOT / "modules" / "daily-session-hub" / "core")
        if core_dir not in sys.path:
            sys.path.insert(0, core_dir)
        import hub_api  # type: ignore[import-not-found]
        import hub_store  # type: ignore[import-not-found]

        importlib.reload(hub_store)
        importlib.reload(hub_api)
        hub_store.init_db()
        hub_store.upsert_session_meta("conv-test-1", {"suggested_title": "PR38 本地检索联调"})

        token = "test-hub-token"
        handler_cls = hub_api.make_handler(token)
        srv = hub_api.ThreadingHTTPServer(("127.0.0.1", 0), handler_cls)
        port = srv.server_address[1]
        th = threading.Thread(target=srv.serve_forever, daemon=True)
        th.start()
        try:
            base = f"http://127.0.0.1:{port}"
            st_re, re_res = _http_json(base, "POST", "/api/search/reindex", token_header="X-Hub-Token", token=token, body={})
            self.assertEqual(st_re, 200)
            self.assertTrue(re_res["ok"])
            self.assertGreaterEqual(re_res["stats"]["total_count"], 4)

            q = urllib.parse.quote("单一真相源")
            st_q, q_res = _http_json(base, "GET", f"/api/search?q={q}&scope=memory&limit=10", token_header="X-Hub-Token", token=token)
            self.assertEqual(st_q, 200)
            self.assertTrue(q_res["ok"])
            self.assertEqual(len(q_res["items"]), 1)

            q_s = urllib.parse.quote("本地检索联调")
            st_s, s_res = _http_json(base, "GET", f"/api/search?q={q_s}&scope=sessions", token_header="X-Hub-Token", token=token)
            self.assertEqual(st_s, 200)
            self.assertEqual(len(s_res["items"]), 1)

            st_bad, bad_res = _http_json(base, "GET", "/api/search?q=test&scope=bogus", token_header="X-Hub-Token", token=token)
            self.assertEqual(st_bad, 400)
            self.assertFalse(bad_res["ok"])

            st_unauth, _ = _http_json(base, "GET", "/api/search?q=test", token_header="X-Hub-Token", token="wrong-token")
            self.assertEqual(st_unauth, 401)
        finally:
            srv.shutdown()
            srv.server_close()
            th.join(timeout=2)

    def test_system_control_search_and_reindex_http(self) -> None:
        core_dir = str(REPO_ROOT / "modules" / "system-control" / "core")
        if core_dir not in sys.path:
            sys.path.insert(0, core_dir)
        import paths as sc_paths  # type: ignore[import-not-found]
        import server as sc_server  # type: ignore[import-not-found]

        importlib.reload(sc_paths)
        importlib.reload(sc_server)

        sc_data = self.root / "sc-data"
        sc_data.mkdir(parents=True, exist_ok=True)
        orig_data_dir = sc_server.DATA_DIR
        orig_api_info = sc_server.API_INFO_PATH
        sc_server.DATA_DIR = sc_data
        sc_server.API_INFO_PATH = sc_data / "api.json"
        self.addCleanup(setattr, sc_server, "DATA_DIR", orig_data_dir)
        self.addCleanup(setattr, sc_server, "API_INFO_PATH", orig_api_info)

        port = _free_port()
        ctrl = sc_server.HarnessControlServer("127.0.0.1", port)
        ctrl._snapshot_loop = lambda: None  # avoid background health scan during test
        th = threading.Thread(target=ctrl.serve_forever, daemon=True)
        th.start()
        deadline = time.time() + 5.0
        while ctrl._httpd is None and time.time() < deadline:
            time.sleep(0.02)
        self.assertIsNotNone(ctrl._httpd)
        try:
            base = f"http://127.0.0.1:{port}"
            st_re, re_res = _http_json(base, "POST", "/api/search/reindex", token_header="X-Harness-Token", token=ctrl.token, body={})
            self.assertEqual(st_re, 200)
            self.assertTrue(re_res["ok"])

            q = urllib.parse.quote("审批")
            st_q, q_res = _http_json(base, "GET", f"/api/search?q={q}&scope=docs", token_header="X-Harness-Token", token=ctrl.token)
            self.assertEqual(st_q, 200)
            self.assertTrue(q_res["ok"])
            self.assertEqual(len(q_res["items"]), 1)
            self.assertTrue(os.path.isabs(q_res["items"][0]["abs_path"]))
            st_unauth, _ = _http_json(base, "GET", "/api/search?q=test", token_header="X-Harness-Token", token="wrong")
            self.assertEqual(st_unauth, 401)
        finally:
            if ctrl._httpd is not None:
                ctrl._httpd.shutdown()
                ctrl._httpd.server_close()
            th.join(timeout=2)

    def test_role_manager_memory_health_diff_403_and_409_http(self) -> None:
        core_dir = str(REPO_ROOT / "modules" / "role-manager" / "core")
        if core_dir not in sys.path:
            sys.path.insert(0, core_dir)
        import role_api  # type: ignore[import-not-found]
        import role_store  # type: ignore[import-not-found]

        importlib.reload(role_store)
        importlib.reload(role_api)

        (self.rm_dir / "config.json").write_text(
            json.dumps({
                "agents_dir": str(self.ws / "06_Agents"),
            }, ensure_ascii=False),
            encoding="utf-8",
        )

        token = "test-rm-token"
        orig_rm_token = role_api.SERVER_TOKEN
        role_api.SERVER_TOKEN = token
        self.addCleanup(setattr, role_api, "SERVER_TOKEN", orig_rm_token)
        srv = role_api.ThreadingHTTPServer(("127.0.0.1", 0), role_api.RoleHandler)
        port = srv.server_address[1]
        th = threading.Thread(target=srv.serve_forever, daemon=True)
        th.start()
        try:
            base = f"http://127.0.0.1:{port}"
            st_list, list_res = _http_json(base, "GET", "/api/roles", token_header="X-Role-Token", token=token)
            self.assertEqual(st_list, 200)
            roles_all = list_res.get("roles") or []
            reviewer = next((r for r in roles_all if r.get("name") == "reviewer" or str(r.get("path", "")).endswith("reviewer")), None)
            partner = next((r for r in roles_all if r.get("org_tier") == "partner"), None)
            self.assertIsNotNone(reviewer, f"reviewer not found in {[r.get('id') for r in roles_all]}")
            self.assertIsNotNone(partner, f"partner not found in {[r.get('id') for r in roles_all]}")
            rid = urllib.parse.quote(reviewer["id"], safe="")
            pid = urllib.parse.quote(partner["id"], safe="")

            # 1. GET memory-health (0 Token duplicates + stale)
            st_mh, mh_res = _http_json(base, "GET", f"/api/roles/{rid}/memory-health", token_header="X-Role-Token", token=token)
            self.assertEqual(st_mh, 200)
            self.assertTrue(mh_res["ok"])
            self.assertTrue(mh_res["exists"])
            self.assertEqual(mh_res["duplicates_total"], 1)
            self.assertEqual(len(mh_res["stale"]), 1)

            st_nf, _ = _http_json(base, "GET", "/api/roles/no-such-role-xyz/memory-health", token_header="X-Role-Token", token=token)
            self.assertEqual(st_nf, 404)

            # 2. POST /file/diff on writable role (side-effect-free)
            mem_file = self.ws / "06_Agents" / "reviewer" / "MEMORY.md"
            before = mem_file.read_text(encoding="utf-8")
            updated = "# 长期记忆 · 研发评审员\n- 合并后保留单条红线规则。\n"
            st_df, df_res = _http_json(
                base,
                "POST",
                f"/api/roles/{rid}/file/diff",
                token_header="X-Role-Token",
                token=token,
                body={"path": "MEMORY.md", "content": updated},
            )
            self.assertEqual(st_df, 200)
            self.assertTrue(df_res["ok"])
            self.assertTrue(df_res["changed"])
            self.assertGreater(df_res["added"], 0)
            self.assertGreater(df_res["removed"], 0)
            self.assertEqual(mem_file.read_text(encoding="utf-8"), before)

            # 2b. POST /file/diff with non-str content -> 400; unauthorized -> 401
            st_bad_c, bad_c = _http_json(
                base,
                "POST",
                f"/api/roles/{rid}/file/diff",
                token_header="X-Role-Token",
                token=token,
                body={"path": "MEMORY.md", "content": 123},
            )
            self.assertEqual(st_bad_c, 400)
            self.assertFalse(bad_c["ok"])

            st_unauth, _ = _http_json(
                base,
                "GET",
                f"/api/roles/{rid}/memory-health",
                token_header="X-Role-Token",
                token="wrong",
            )
            self.assertEqual(st_unauth, 401)

            # 3. POST /file/diff on partner readonly role -> 403
            st_ro, ro_res = _http_json(
                base,
                "POST",
                f"/api/roles/{pid}/file/diff",
                token_header="X-Role-Token",
                token=token,
                body={"path": "MEMORY.md", "content": "hack\n"},
            )
            self.assertEqual(st_ro, 403)
            self.assertTrue(ro_res["readonly"])

            # 4. PUT /file with stale expected_mtime_ns -> 409; with diff's mtime_ns -> 200
            st_409, res_409 = _http_json(
                base,
                "PUT",
                f"/api/roles/{rid}/file",
                token_header="X-Role-Token",
                token=token,
                body={"path": "MEMORY.md", "content": updated, "expected_mtime_ns": 1},
            )
            self.assertEqual(st_409, 409)
            self.assertTrue(res_409["conflict"])

            st_ok, res_ok = _http_json(
                base,
                "PUT",
                f"/api/roles/{rid}/file",
                token_header="X-Role-Token",
                token=token,
                body={"path": "MEMORY.md", "content": updated, "expected_mtime_ns": df_res["mtime_ns"]},
            )
            self.assertEqual(st_ok, 200)
            self.assertTrue(res_ok["ok"])
            self.assertEqual(mem_file.read_text(encoding="utf-8"), updated)

            # 5. Re-check memory-health -> duplicates cleared to 0
            st_mh2, mh2 = _http_json(base, "GET", f"/api/roles/{rid}/memory-health", token_header="X-Role-Token", token=token)
            self.assertEqual(st_mh2, 200)
            self.assertEqual(mh2["duplicates_total"], 0)

            # 5b. CRLF disk file: zero-edit diff must report changed=False, 1-line add reports +1/-0, save writes LF
            mem_file.write_bytes(b"# CRLF\r\n- line 1\r\n- line 2\r\n")
            st_rd, rd_res = _http_json(base, "GET", f"/api/roles/{rid}/file?path=MEMORY.md", token_header="X-Role-Token", token=token)
            self.assertEqual(st_rd, 200)
            st_nc, nc_res = _http_json(
                base, "POST", f"/api/roles/{rid}/file/diff",
                token_header="X-Role-Token", token=token,
                body={"path": "MEMORY.md", "content": rd_res["content"]},
            )
            self.assertEqual(st_nc, 200)
            self.assertFalse(nc_res["changed"])
            st_1a, res_1a = _http_json(
                base, "POST", f"/api/roles/{rid}/file/diff",
                token_header="X-Role-Token", token=token,
                body={"path": "MEMORY.md", "content": rd_res["content"] + "- line 3\n"},
            )
            self.assertEqual(st_1a, 200)
            self.assertTrue(res_1a["changed"])
            self.assertEqual(res_1a["added"], 1)
            self.assertEqual(res_1a["removed"], 0)
            st_lf, lf_res = _http_json(
                base, "PUT", f"/api/roles/{rid}/file",
                token_header="X-Role-Token", token=token,
                body={"path": "MEMORY.md", "content": rd_res["content"] + "- line 3\n", "expected_mtime_ns": res_1a["mtime_ns"]},
            )
            self.assertEqual(st_lf, 200)
            self.assertNotIn(b"\r\n", mem_file.read_bytes())

            # 6. Security guards: intra-role symlink, intermediate dir symlink, and hardlink -> 403 readonly
            role_dir = self.ws / "06_Agents" / "reviewer"
            id_file = role_dir / "identity.md"
            id_before = id_file.read_text(encoding="utf-8")

            # 6a. Hardlink rejected on /file/diff with 403
            hl_src = self.ws / "hardlink_target.md"
            hl_src.write_text("# Shared\n", encoding="utf-8")
            hl_dst = role_dir / "hardlinked.md"
            os.link(hl_src, hl_dst)
            st_hl, hl_res = _http_json(
                base, "POST", f"/api/roles/{rid}/file/diff",
                token_header="X-Role-Token", token=token,
                body={"path": "hardlinked.md", "content": "# Changed\n"},
            )
            self.assertEqual(st_hl, 403)
            self.assertTrue(hl_res.get("readonly"))

            # 6b. Intra-role symlink MEMORY.md -> identity.md rejected with 403 on memory-health, diff, and write
            mem_file.unlink()
            os.symlink("identity.md", mem_file)
            st_sym_mh, sym_mh = _http_json(base, "GET", f"/api/roles/{rid}/memory-health", token_header="X-Role-Token", token=token)
            self.assertEqual(st_sym_mh, 403)
            self.assertTrue(sym_mh.get("readonly"))

            st_sym_df, sym_df = _http_json(
                base, "POST", f"/api/roles/{rid}/file/diff",
                token_header="X-Role-Token", token=token,
                body={"path": "MEMORY.md", "content": "# Overwrite\n"},
            )
            self.assertEqual(st_sym_df, 403)
            self.assertTrue(sym_df.get("readonly"))

            st_sym_put, sym_put = _http_json(
                base, "PUT", f"/api/roles/{rid}/file",
                token_header="X-Role-Token", token=token,
                body={"path": "MEMORY.md", "content": "# Overwrite\n"},
            )
            self.assertEqual(st_sym_put, 403)
            self.assertTrue(sym_put.get("readonly"))
            self.assertEqual(id_file.read_text(encoding="utf-8"), id_before)

            # 6c. Intermediate directory symlink space -> real_sub/memory/MEMORY.md rejected with 403
            mem_file.unlink()
            real_sub = role_dir / "real_sub" / "memory"
            real_sub.mkdir(parents=True, exist_ok=True)
            (real_sub / "MEMORY.md").write_text("# Nested\n", encoding="utf-8")
            os.symlink("real_sub", role_dir / "space")

            st_dir_mh, dir_mh = _http_json(base, "GET", f"/api/roles/{rid}/memory-health", token_header="X-Role-Token", token=token)
            self.assertEqual(st_dir_mh, 403)
            self.assertTrue(dir_mh.get("readonly"))

            st_dir_df, dir_df = _http_json(
                base, "POST", f"/api/roles/{rid}/file/diff",
                token_header="X-Role-Token", token=token,
                body={"path": "space/memory/MEMORY.md", "content": "# Overwrite\n"},
            )
            self.assertEqual(st_dir_df, 403)
            self.assertTrue(dir_df.get("readonly"))
        finally:
            srv.shutdown()
            srv.server_close()
            th.join(timeout=2)


if __name__ == "__main__":
    unittest.main()
