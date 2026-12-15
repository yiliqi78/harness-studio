"""Regression tests with temporary configuration and no external services."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "shared/runtime"))
sys.path.insert(0, str(ROOT / "modules/system-control/core"))

import paths
import quiet_agy


class BackgroundTests(unittest.TestCase):
    def test_status_failure_and_timeout_never_start_inference(self):
        for outcome in (subprocess.CompletedProcess([], 1), FileNotFoundError(), subprocess.TimeoutExpired([], 4)):
            with self.subTest(outcome=outcome), patch.object(subprocess, "run", side_effect=[outcome]) as run:
                result = quiet_agy.run(["agy", "-p", "test"], timeout=20)
                self.assertNotEqual(result.returncode, 0)
                run.assert_called_once()
                self.assertEqual(run.call_args.args[0], ["agy", "login", "--status"])

    def test_authenticated_prompt_preserves_quiet_environment(self):
        with patch.object(subprocess, "run", return_value=subprocess.CompletedProcess([], 0)) as run:
            command = ["agy", "-p", "demo"]
            quiet_agy.run(command, timeout=20, env={"BROWSER": "open", "CUSTOM": "keep"})
            self.assertEqual(run.call_count, 2)
            self.assertEqual(run.call_args.args[0], command)
            for call in run.call_args_list:
                self.assertEqual(call.kwargs["env"], {"BROWSER": "false", "NO_BROWSER": "1", "CUSTOM": "keep"})
                self.assertEqual(call.kwargs["stdin"], subprocess.DEVNULL)


class WorkspaceTests(unittest.TestCase):
    def test_switch_pins_inflight_request_and_refreshes_derived_paths(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp).resolve()
            first, second = home / "one", home / "two"
            first.mkdir()
            second.mkdir()
            config = home / "config.json"
            config.write_text(json.dumps({"workspaceDir": str(first), "other": 42}))
            with patch.object(paths, "CONFIG", config), patch.object(paths, "STUDIO_HOME", home), \
                    patch.dict(os.environ, {"SYSTEM_CONTROL_WORKSPACE": str(first)}):
                with paths.workspace_snapshot():
                    self.assertTrue(paths.switch_workspace(str(second))["ok"])
                    self.assertTrue(paths.backup_dir().is_relative_to(first))
                self.assertEqual(paths.workspace(), second)
                self.assertTrue(paths.csv_files()["issues"].is_relative_to(second))
                saved = config.read_bytes()
                self.assertEqual(json.loads(saved)["other"], 42)
                for invalid in ("", None, "relative", str(config), str(home / "missing")):
                    self.assertFalse(paths.switch_workspace(invalid)["ok"])
                    self.assertEqual(config.read_bytes(), saved)
