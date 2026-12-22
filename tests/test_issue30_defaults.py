#!/usr/bin/env python3
"""Regression tests for Issue #30 defaults and personal-template cleanup."""

from __future__ import annotations

import json
import os
import pathlib
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent


class TestIssue30DefaultsAndCleanup(unittest.TestCase):
    def test_tiny_inbox_defaults_lark_disabled_for_fresh_install_and_preserves_explicit_true(self) -> None:
        tiny_core = str(REPO_ROOT / "modules" / "tiny-inbox" / "core")
        if tiny_core not in sys.path:
            sys.path.insert(0, tiny_core)
        import agent_inbox  # noqa: E402

        self.assertIs(agent_inbox.DEFAULT_CONFIG["lark"]["enabled"], False)
        self.assertIs(agent_inbox.normalize_lark_config({})["enabled"], False)
        self.assertIs(agent_inbox.normalize_lark_config({"lark": {}})["enabled"], False)
        self.assertIs(agent_inbox.normalize_lark_config({"lark": {"enabled": True}})["enabled"], True)
        # Legacy config omitting `enabled` but specifying targets stays enabled; explicit False always wins
        legacy_cfg = {"lark": {"chats": [{"name": "demo", "chat_id": "oc_demo_placeholder"}]}}
        self.assertIs(agent_inbox.normalize_lark_config(legacy_cfg)["enabled"], True)
        explicit_off = {"lark": {"enabled": False, "chats": [{"name": "demo", "chat_id": "oc_demo_placeholder"}]}}
        self.assertIs(agent_inbox.normalize_lark_config(explicit_off)["enabled"], False)
        self.assertIn("飞书 已停用", agent_inbox._format_channel_brief(explicit_off, {}, []))
        self.assertNotIn("飞书 已停用", agent_inbox._format_channel_brief(legacy_cfg, {}, []))

        with tempfile.TemporaryDirectory(prefix="hs-i30-inbox-") as td:
            env = {
                **os.environ,
                "HOME": td,
                "PYTHONDONTWRITEBYTECODE": "1",
            }
            proc = subprocess.run(
                [sys.executable, str(REPO_ROOT / "modules" / "tiny-inbox" / "core" / "agent_inbox.py"), "init-config"],
                env=env,
                capture_output=True,
                text=True,
                timeout=15,
                check=False,
            )
            self.assertEqual(proc.returncode, 0, proc.stderr)
            cfg = json.loads((pathlib.Path(td) / ".agent-inbox" / "config.json").read_text(encoding="utf-8"))
            self.assertIs(cfg["lark"]["enabled"], False)

    def test_starter_workspace_includes_soul_md_without_overwrite_and_partner_has_zero_warnings(self) -> None:
        with tempfile.TemporaryDirectory(prefix="hs-i30-ws-") as td:
            studio_home = pathlib.Path(td) / "studio"
            env = {
                **os.environ,
                "HOME": td,
                "HARNESS_STUDIO_HOME": str(studio_home),
                "PYTHONDONTWRITEBYTECODE": "1",
            }
            env.pop("HARNESS_WORKSPACE_DIR", None)
            proc = subprocess.run(
                ["node", str(REPO_ROOT / "tools" / "cli.mjs"), "init-workspace"],
                env=env,
                capture_output=True,
                text=True,
                timeout=15,
                check=False,
            )
            self.assertEqual(proc.returncode, 0, proc.stderr)
            ws = studio_home / "workspace"
            soul_path = ws / "SOUL.md"
            self.assertTrue(soul_path.is_file(), "init-workspace should generate SOUL.md")
            self.assertTrue(soul_path.read_text(encoding="utf-8").strip())

            # Running init-workspace again must not overwrite user's customized SOUL.md
            soul_path.write_text("# Custom Soul\n", encoding="utf-8")
            proc2 = subprocess.run(
                ["node", str(REPO_ROOT / "tools" / "cli.mjs"), "init-workspace"],
                env=env,
                capture_output=True,
                text=True,
                timeout=15,
                check=False,
            )
            self.assertEqual(proc2.returncode, 0, proc2.stderr)
            self.assertEqual(soul_path.read_text(encoding="utf-8"), "# Custom Soul\n")

            # Verify role-manager partner role has zero warnings on the initialized workspace
            rm_cli = REPO_ROOT / "modules" / "role-manager" / "core" / "role_manager.py"
            rm_env = {**env, "ROLE_MANAGER_DATA_DIR": str(pathlib.Path(td) / "rm-data")}
            rm_proc = subprocess.run(
                [sys.executable, str(rm_cli), "list", "--json"],
                env=rm_env,
                capture_output=True,
                text=True,
                timeout=15,
                check=False,
            )
            self.assertEqual(rm_proc.returncode, 0, rm_proc.stderr)
            data = json.loads(rm_proc.stdout)
            roles = data.get("roles") or data.get("items") or []
            partners = [r for r in roles if r.get("category") == "partner" or r.get("kind") == "partner"]
            self.assertTrue(partners, f"expected partner role in fresh workspace: {roles}")
            for partner in partners:
                self.assertEqual(partner.get("warnings") or [], [], f"unexpected partner warnings: {partner}")

    def test_praise_me_and_role_manager_persona_cleaned_of_personal_leftovers(self) -> None:
        praise_core = str(REPO_ROOT / "modules" / "praise-me" / "core")
        if praise_core not in sys.path:
            sys.path.insert(0, praise_core)
        import praise_store  # noqa: E402
        import session_harvester  # noqa: E402

        self.assertNotIn("ceo-console", praise_store.PLUGIN_PROFILES)
        for pid, _, anchors in session_harvester.STRICT_DISCOVER_RULES:
            self.assertNotEqual(pid, "ceo-console")
            for a in anchors:
                self.assertNotIn("PRJ-012", a)
                self.assertNotIn("CEO 中控", a)

        persona_txt = (REPO_ROOT / "modules" / "role-manager" / "PERSONA.md").read_text(encoding="utf-8")
        self.assertNotIn("~/projects/role-manager", persona_txt)
        self.assertIn("modules/role-manager/core/role_manager.py", persona_txt)

        praise_ui_js = (REPO_ROOT / "modules" / "praise-me" / "plugin" / "ui" / "core.js").read_text(encoding="utf-8")
        self.assertNotIn("ceo-console", praise_ui_js)
        self.assertNotIn("CEO 中控", praise_ui_js)

    def test_system_control_supports_daemon_alias_for_serve(self) -> None:
        sc_core = REPO_ROOT / "modules" / "system-control" / "core"
        sc_cli = sc_core / "system_control.py"
        for subcmd in ("serve", "daemon"):
            proc = subprocess.run(
                [sys.executable, str(sc_cli), subcmd, "--help"],
                capture_output=True,
                text=True,
                timeout=10,
                check=False,
            )
            self.assertEqual(proc.returncode, 0, proc.stderr)
            self.assertIn("--port", proc.stdout)

        if str(sc_core) not in sys.path:
            sys.path.insert(0, str(sc_core))
        import system_control  # noqa: E402

        captured: list[int] = []
        with (
            mock.patch.object(system_control, "cmd_serve", side_effect=lambda args: captured.append(args.port)),
            mock.patch.object(sys, "argv", ["system_control.py", "daemon", "--port", "28766"]),
        ):
            system_control.main()
        self.assertEqual(captured, [28766])

    def test_daily_session_hub_insights_distinguishes_local_and_feishu_board(self) -> None:
        dsh_core = str(REPO_ROOT / "modules" / "daily-session-hub" / "core")
        if dsh_core not in sys.path:
            sys.path.insert(0, dsh_core)
        import hub_insights  # noqa: E402
        import hub_store  # noqa: E402

        with tempfile.TemporaryDirectory(prefix="hs-i27-insights-") as td:
            data_dir = pathlib.Path(td)
            hub_insights._invalidate_board_cache()

            # 1) 纯本地模式（未配置飞书多维表）
            with (
                mock.patch.object(hub_store, "data_dir", return_value=data_dir),
                mock.patch.object(hub_insights, "_bitable_target", return_value=("", "")),
            ):
                annotated = hub_insights._annotate_insights_with_board_state(
                    {"system_ideas": [{"title": "统一快捷入口", "detail": "减少重复点击"}]},
                    {},
                )
                self.assertIs(annotated["feishu_configured"], False)
                self.assertEqual(annotated["board_source"], "local")
                self.assertNotIn("board_error", annotated)

                pushed = hub_insights.push_idea_to_harness_board("统一快捷入口", "减少重复点击")
                self.assertTrue(pushed["ok"])
                self.assertIs(pushed["feishu_configured"], False)
                self.assertEqual(pushed["storage"], "local")
                self.assertEqual(pushed["feishu_err"], "")

                annotated_after = hub_insights._annotate_insights_with_board_state(
                    {"system_ideas": [{"title": "统一快捷入口", "detail": "减少重复点击"}]},
                    {},
                )
                self.assertEqual(annotated_after["system_ideas"][0]["pushed_storage"], "local")

            # 2) 已配置飞书但接口暂不可用 -> 保留降级到 fallback_db 语义
            hub_insights._invalidate_board_cache()
            with (
                mock.patch.object(hub_store, "data_dir", return_value=data_dir),
                mock.patch.object(hub_insights, "_bitable_target", return_value=("base_demo", "tbl_demo")),
                mock.patch.object(hub_insights, "_run_lark_base", side_effect=RuntimeError("network down")),
            ):
                pushed_fb = hub_insights.push_idea_to_harness_board("另一个改进方向", "用于测试飞书降级")
                self.assertTrue(pushed_fb["ok"])
                self.assertIs(pushed_fb["feishu_configured"], True)
                self.assertEqual(pushed_fb["storage"], "fallback_db")
                self.assertIn("network down", pushed_fb["feishu_err"])

        dsh_ui_js = (REPO_ROOT / "modules" / "daily-session-hub" / "plugin" / "ui" / "core.js").read_text(encoding="utf-8")
        self.assertIn("转入本地系统看板", dsh_ui_js)
        self.assertIn("正在转入本地系统看板…", dsh_ui_js)
        self.assertIn("已转入本地系统看板：", dsh_ui_js)
        self.assertIn("写入飞书看板", dsh_ui_js)


if __name__ == "__main__":
    unittest.main()
