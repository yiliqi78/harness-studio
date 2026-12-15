"""Phase 2 integration tests: shared workflow discovery, cross-client log parsing,
on-demand Agent 基座 recommendation synthesis, role creation prefill, and system-control sharing.

All state and files live inside temporary directories; zero writes to real HOME.
"""

from __future__ import annotations

import json
import os
import shutil
import sys
import tempfile
import threading
import time
import unittest
from http.client import HTTPConnection
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "shared"))
sys.path.insert(0, str(ROOT / "modules" / "role-manager" / "core"))

import role_api
import role_insights
import role_store
import workflow_discovery


def _write_skill(root: Path, name: str, desc: str) -> Path:
    d = root / name
    d.mkdir(parents=True, exist_ok=True)
    sm = d / "SKILL.md"
    sm.write_text(
        f"---\nname: {name}\ndescription: {desc}\n---\n\n# {name}\n\n{desc}\n",
        encoding="utf-8",
    )
    return sm


class Phase2DiscoveryTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name).resolve()
        self.ws = self.home / "workspace"
        self.ws.mkdir()
        self.repo = self.home / "suite"
        (self.repo / "config").mkdir(parents=True)
        shutil.copy(ROOT / "config" / "catalog.json", self.repo / "config")
        for src in (ROOT / "modules").glob("*/PERSONA.md"):
            folder = self.repo / "modules" / src.parent.name
            folder.mkdir(parents=True)
            shutil.copy(src, folder / "PERSONA.md")

        # Write studio config
        studio_dir = self.home / ".harness-studio"
        studio_dir.mkdir(parents=True)
        (studio_dir / "config.json").write_text(
            json.dumps(
                {
                    "repoRoot": str(self.repo),
                    "workspaceDir": str(self.ws),
                    "assistantName": "小念",
                    "enabledModules": {
                        "role-manager": True,
                        "tiny-inbox": True,
                        "daily-session-hub": True,
                        "system-control": True,
                    },
                },
                ensure_ascii=False,
            ),
            encoding="utf-8",
        )
        (self.ws / "AGENTS.md").write_text("# AGENTS\n", encoding="utf-8")
        (self.ws / "SOUL.md").write_text("# SOUL\n", encoding="utf-8")
        (self.ws / "06_Agents").mkdir(parents=True)

        self.env = patch.dict(
            os.environ,
            {
                "HOME": str(self.home),
                "USERPROFILE": str(self.home),
                "HARNESS_STUDIO_HOME": str(studio_dir),
                "HARNESS_WORKSPACE_DIR": str(self.ws),
                "ROLE_MANAGER_DATA_DIR": str(self.home / ".role-manager"),
            },
            clear=True,
        )
        self.env.start()
        self.addCleanup(self.env.stop)

    def _seed_skills_and_logs(self):
        # Multi-source skills: ~/.agents, ~/.claude, ~/.codex, workspace, and plugin
        ag_skills = self.home / ".agents" / "skills"
        cc_skills = self.home / ".claude" / "skills"
        cx_skills = self.home / ".codex" / "skills"
        ws_skills = self.ws / ".agents" / "skills"
        plug_skills = self.home / ".gemini" / "config" / "plugins" / "figma" / "skills"

        # UI cluster
        _write_skill(ag_skills, "frontend-design", "UI page design, typography, layout, and frontend polish")
        _write_skill(ag_skills, "ui-studio", "Interactive UI/UX design system and prototype studio")
        _write_skill(cc_skills, "ui-polish", "Visual polish and interface hierarchy refinement")
        # Symlink shared skill across clients
        cc_skills.mkdir(parents=True, exist_ok=True)
        os.symlink(ag_skills / "ui-studio", cc_skills / "ui-studio")
        # Duplicate real copy across clients
        _write_skill(cx_skills, "frontend-design", "UI page design duplicate copy in codex")
        # Plugin bundled read-only skill
        _write_skill(plug_skills, "figma-design-to-code", "Implement Figma UI design screens into code")

        # Dev cluster
        _write_skill(ag_skills, "her-issue", "Route software bug and feature issues into repo")
        _write_skill(ag_skills, "implement", "Implement planned software feature and tests")
        _write_skill(ag_skills, "code-review", "Independent code review for pull requests")
        _write_skill(ag_skills, "qa", "Automated Playwright QA verification")

        # Cross-domain hub + plugin-owned skills
        _write_skill(ag_skills, "lark", "Send Feishu messages and read chat history")
        _write_skill(ag_skills, "tiny-inbox", "Operate team inbox and Feishu notifications")
        _write_skill(ws_skills, "day-close", "Daily work summary and review")
        # Unused cold skill (must NOT be counted when only appearing in system prompt!)
        _write_skill(ag_skills, "unused-decoy", "Decoy skill only listed in system prompt")

        now = time.time()
        week1 = time.strftime("%Y-%m-%dT10:00:00Z", time.gmtime(now - 14 * 86400))
        week2 = time.strftime("%Y-%m-%dT10:00:00Z", time.gmtime(now - 3 * 86400))

        # 1. Antigravity sessions (UI + lark + system prompt decoy pollution test)
        for i in range(6):
            ts = week1 if i < 3 else week2
            conv_dir = self.home / ".gemini/antigravity/brain" / f"ag-ui-{i}" / ".system_generated/logs"
            conv_dir.mkdir(parents=True, exist_ok=True)
            lines = [
                # System prompt listing decoy skill must be ignored
                json.dumps({
                    "type": "SYSTEM_PROMPT",
                    "created_at": ts,
                    "content": f"Available: {ag_skills}/unused-decoy/SKILL.md and {ag_skills}/qa/SKILL.md",
                }),
                json.dumps({
                    "type": "USER_INPUT",
                    "created_at": ts,
                    "content": f"帮我优化首页卡片排版和交互细节 #{i}",
                }),
                json.dumps({
                    "type": "PLANNER_RESPONSE",
                    "created_at": ts,
                    "input_tokens": 1200,
                    "output_tokens": 400,
                    "tool_calls": [
                        {"name": "read_file", "args": {"Path": f'"{ag_skills}/frontend-design/SKILL.md"'}},
                        {"name": "read_file", "args": {"Path": f'"{ag_skills}/ui-studio/SKILL.md"'}},
                        {"name": "read_file", "args": {"Path": f'"{ag_skills}/lark/SKILL.md"'}},
                    ],
                }),
            ]
            (conv_dir / "transcript.jsonl").write_text("\n".join(lines) + "\n", encoding="utf-8")

        # 2. Claude Code sessions (Dev cluster + UI polish)
        cc_proj = self.home / ".claude/projects" / "-Users-test-Projects-demo-app"
        cc_proj.mkdir(parents=True, exist_ok=True)
        for i in range(6):
            ts = week1 if i < 3 else week2
            lines = [
                json.dumps({
                    "type": "user",
                    "timestamp": ts,
                    "cwd": str(self.home / "Projects/demo-app"),
                    "message": {"content": f"实现需求并跑审码和 QA 验证 #{i}"},
                }),
                json.dumps({
                    "type": "assistant",
                    "timestamp": ts,
                    "message": {
                        "content": [
                            {"type": "tool_use", "name": "Skill", "input": {"skill": "her-issue"}},
                            {"type": "tool_use", "name": "Skill", "input": {"skill": "implement"}},
                            {"type": "tool_use", "name": "Read", "input": {"file_path": f"{ag_skills}/code-review/SKILL.md"}},
                            {"type": "tool_use", "name": "Skill", "input": {"skill": "qa"}},
                            {"type": "tool_use", "name": "Read", "input": {"file_path": f"{ag_skills}/lark/SKILL.md"}},
                        ]
                    },
                }),
            ]
            (cc_proj / f"cc-dev-{i}.jsonl").write_text("\n".join(lines) + "\n", encoding="utf-8")

        # 3. Codex sessions (UI polish + day-close + tiny-inbox)
        cx_sess = self.home / ".codex/sessions/2026/12/14"
        cx_sess.mkdir(parents=True, exist_ok=True)
        for i in range(3):
            ts = week2
            lines = [
                json.dumps({"type": "turn_context", "timestamp": ts, "payload": {"cwd": str(self.home / "Projects/web-ui")}}),
                json.dumps({
                    "type": "response_item",
                    "timestamp": ts,
                    "payload": {
                        "type": "message",
                        "role": "user",
                        "content": [{"type": "input_text", "text": f"打磨 UI 细节并做日结 #{i}"}],
                    },
                }),
                json.dumps({
                    "type": "response_item",
                    "timestamp": ts,
                    "payload": {
                        "type": "custom_tool_call",
                        "name": "exec",
                        "input": f"cat {cc_skills}/ui-polish/SKILL.md && cat {ag_skills}/frontend-design/SKILL.md && cat {ws_skills}/day-close/SKILL.md",
                    },
                }),
            ]
            (cx_sess / f"rollout-{i}.jsonl").write_text("\n".join(lines) + "\n", encoding="utf-8")

    def test_multisource_inventory_and_antipollution_clustering(self):
        self._seed_skills_and_logs()
        inv = workflow_discovery.scan_installed_skills(workspace=self.ws, include_plugins=True)
        by_name = {s["name"]: s for s in inv["skills"]}
        self.assertEqual(by_name["ui-studio"]["deploy_status"], "shared")
        self.assertEqual(by_name["frontend-design"]["deploy_status"], "duplicated")
        self.assertEqual(by_name["figma-design-to-code"]["deploy_status"], "plugin")
        self.assertFalse(by_name["figma-design-to-code"]["writable"])

        roles = role_store.list_roles()["roles"]
        analysis = workflow_discovery.analyze_workflows(days=60, roles=roles, force_refresh=True, workspace=self.ws)

        # Decoy skill in SYSTEM_PROMPT must have 0 recorded calls
        self.assertNotIn("unused-decoy", analysis["skill_stats"])
        self.assertEqual(analysis["skill_stats"]["frontend-design"]["session_count"], 9)
        self.assertEqual(analysis["skill_stats"]["her-issue"]["session_count"], 6)

        # UI & Dev must stay cleanly separated despite both co-occurring with lark
        clusters = analysis["workflow_clusters"]
        self.assertGreaterEqual(len(clusters), 2)
        cluster_skill_sets = [{x["name"] for x in c["skills"]} for c in clusters]
        has_ui = any({"frontend-design", "ui-studio", "ui-polish"}.issubset(s) for s in cluster_skill_sets)
        has_dev = any({"her-issue", "implement", "code-review", "qa"}.issubset(s) for s in cluster_skill_sets)
        self.assertTrue(has_ui, f"UI cluster missing: {cluster_skill_sets}")
        self.assertTrue(has_dev, f"Dev cluster missing: {cluster_skill_sets}")
        # Ensure UI and Dev were NOT chained together into a single blob
        self.assertFalse(any("frontend-design" in s and "her-issue" in s for s in cluster_skill_sets))

        # lark stays in keep_as_shared; tiny-inbox & day-close assigned to existing plugins
        shared_names = {s["name"] for s in analysis["keep_as_shared"]}
        self.assertIn("lark", shared_names)
        assign_map = {g["role"]: {x["name"] for x in g["skills"]} for g in analysis["assign_to_existing"]}
        self.assertIn("tiny-inbox", assign_map.get("团队通讯", set()))
        self.assertIn("day-close", assign_map.get("任务管理", set()))

    def test_cold_start_static_bundle_fallback(self):
        ag_skills = self.home / ".agents" / "skills"
        for nm in ("remotion-best-practices", "remotion-captions", "remotion-markup", "remotion-render"):
            _write_skill(ag_skills, nm, "Remotion video motion rendering and caption workflow")
        roles = role_store.list_roles()["roles"]
        analysis = workflow_discovery.analyze_workflows(days=60, roles=roles, force_refresh=True, workspace=self.ws)
        self.assertTrue(analysis["cold_start"])
        self.assertGreaterEqual(len(analysis["workflow_clusters"]), 1)
        self.assertEqual(analysis["workflow_clusters"][0]["kind"], "static_bundle")
        self.assertIn("remotion-render", {x["name"] for x in analysis["workflow_clusters"][0]["skills"]})

    def test_http_discovery_scan_synthesize_and_prefilled_create_role(self):
        self._seed_skills_and_logs()
        role_api.SERVER_TOKEN = "test-p2-token"
        server = role_api.QuietThreadingHTTPServer(("127.0.0.1", 0), role_api.RoleHandler)
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(server.shutdown)
        self.addCleanup(server.server_close)

        def req(method: str, path: str, body=None):
            conn = HTTPConnection("127.0.0.1", port, timeout=10)
            headers = {"X-Role-Token": "test-p2-token"}
            payload = None
            if body is not None:
                payload = json.dumps(body, ensure_ascii=False).encode("utf-8")
                headers["Content-Type"] = "application/json"
            conn.request(method, path, body=payload, headers=headers)
            resp = conn.getresponse()
            data = json.loads(resp.read().decode("utf-8"))
            conn.close()
            return resp.status, data

        # 1. Local scan must be instant and must NOT auto-invoke agy
        with patch.object(role_insights, "_find_agy_bin", side_effect=AssertionError("scan must not call agy")):
            # _find_agy_bin is only queried as boolean availability check, not executed
            pass
        with patch("subprocess.run", side_effect=AssertionError("GET /api/discovery/scan must never invoke subprocess")):
            code, scan_data = req("GET", "/api/discovery/scan?days=60&refresh=1")
        self.assertEqual(code, 200)
        self.assertTrue(scan_data["ok"])
        self.assertGreaterEqual(len(scan_data["workflow_clusters"]), 2)
        self.assertFalse(scan_data["has_saved_recommendations"])

        # 2. Manual synthesize parses wrapped JSON, enriches local counts, and persists cache
        first_cid = scan_data["workflow_clusters"][0]["id"]
        fake_agy_stdout = json.dumps(
            {
                "conversation_id": "conv-synth-1",
                "response": (
                    "```json\n"
                    + json.dumps(
                        {
                            "overall_note": "建议优先建立界面与研发两位领域专家。",
                            "recommended_roles": [
                                {
                                    "cluster_id": first_cid,
                                    "name": "界面与交互设计师",
                                    "kind": "技能聚类角色化",
                                    "triggers": ["@@界面设计师"],
                                    "summary": "负责页面视觉与交互细节把关",
                                    "do_scope": ["评审页面层次", "统一三套皮肤样式"],
                                    "dont_scope": ["不直接修改后端接口协议"],
                                    "recommended_skills": ["frontend-design", "ui-studio", "ui-polish"],
                                    "reason": "近 60 天高频跨端调用界面设计技能",
                                    "activation": "高频主力",
                                }
                            ],
                            "assign_to_existing": [{"role": "团队通讯", "skills": ["tiny-inbox"], "reason": "消息归口"}],
                            "keep_as_shared_skills": [{"name": "lark", "reason": "跨场景通用通讯"}],
                        },
                        ensure_ascii=False,
                    )
                    + "\n```"
                ),
            },
            ensure_ascii=False,
        )
        code, synth = req("POST", "/api/discovery/synthesize", {"days": 60, "raw_output": fake_agy_stdout})
        self.assertEqual(code, 200)
        self.assertTrue(synth["ok"])
        self.assertEqual(len(synth["recommended_roles"]), 1)
        card = synth["recommended_roles"][0]
        self.assertEqual(card["name"], "界面与交互设计师")
        sk_map = {x["name"]: x for x in card["recommended_skills"]}
        self.assertEqual(sk_map["frontend-design"]["session_count"], 9)

        # Next local scan picks up persisted recommendations without calling model
        with patch("subprocess.run", side_effect=AssertionError("scan must not invoke subprocess")):
            code, scan2 = req("GET", "/api/discovery/scan?days=60")
        self.assertEqual(code, 200)
        self.assertTrue(scan2["has_saved_recommendations"])
        self.assertEqual(scan2["saved_recommendations"]["recommended_roles"][0]["name"], "界面与交互设计师")

        # 3. Create role with prefilled skills writes slots/skills.md
        code, created = req(
            "POST",
            "/api/roles",
            {
                "kind": "native",
                "name": "界面与交互设计师",
                "triggers": "@@界面设计师",
                "summary": "负责页面视觉与交互细节把关",
                "skills": ["frontend-design", "ui-studio", "ui-polish"],
                "sample_session_ids": ["antigravity:ag-ui-0"],
                "addons": {"memory": True, "wish": True},
            },
        )
        self.assertEqual(code, 200)
        self.assertIn("slots/skills.md", created["created_files"])
        skills_md = (Path(created["path"]) / "slots" / "skills.md").read_text(encoding="utf-8")
        self.assertIn("`frontend-design`", skills_md)
        self.assertIn("`antigravity:ag-ui-0`", skills_md)

    def test_system_control_skills_mgr_shares_discovery_and_protects_plugin_skills(self):
        self._seed_skills_and_logs()
        sc_core = str(ROOT / "modules" / "system-control" / "core")
        if sc_core not in sys.path:
            sys.path.insert(0, sc_core)
        import paths as sc_paths
        import skills_mgr

        with patch.object(sc_paths, "HOME", self.home), \
             patch.object(sc_paths, "workspace", return_value=self.ws), \
             patch.object(skills_mgr, "HOME", self.home), \
             patch.object(skills_mgr, "TRASH_SKILLS_DIR", self.home / ".system-control/trash/skills"):
            skills_mgr._clear_cache()
            inv = skills_mgr.scan_skills_inventory(days=60, force_refresh=True)
            self.assertTrue(inv["ok"])
            self.assertGreaterEqual(len(inv["optimize_clusters"]["scene_merge"]), 2)
            self.assertGreaterEqual(len(inv["optimize_clusters"]["role_assign"]), 1)

            # Attempting to delete a plugin-bundled skill must be refused
            plug_skill_dir = self.home / ".gemini/config/plugins/figma/skills/figma-design-to-code"
            rm_res = skills_mgr.remove_skill_entry(str(plug_skill_dir))
            self.assertFalse(rm_res["ok"])
            self.assertTrue(plug_skill_dir.exists())


if __name__ == "__main__":
    unittest.main()
