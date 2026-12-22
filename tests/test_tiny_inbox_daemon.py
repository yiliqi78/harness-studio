#!/usr/bin/env python3
"""Unit tests for tiny-inbox daemon --port flag and lark-cli hot-stop behavior."""

from __future__ import annotations

import json
import os
import signal
import stat
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

REPO_ROOT = Path(__file__).resolve().parent.parent
TINY_INBOX_CORE = REPO_ROOT / "modules" / "tiny-inbox" / "core"
if str(TINY_INBOX_CORE) not in sys.path:
    sys.path.insert(0, str(TINY_INBOX_CORE))

import agent_inbox  # noqa: E402


def _pid_alive(pid: int) -> bool:
    if pid <= 0:
        return False
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True


def _wait_until(predicate, timeout: float = 5.0, interval: float = 0.05) -> bool:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if predicate():
            return True
        time.sleep(interval)
    return False


class TestTinyInboxDaemonCli(unittest.TestCase):
    def test_daemon_help_exposes_port_option(self) -> None:
        proc = subprocess.run(
            [sys.executable, str(TINY_INBOX_CORE / "agent_inbox.py"), "daemon", "--help"],
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertIn("--port", proc.stdout)

    def test_parse_port_validation(self) -> None:
        self.assertEqual(agent_inbox._parse_port("0"), 0)
        self.assertEqual(agent_inbox._parse_port("18765"), 18765)
        self.assertEqual(agent_inbox._parse_port("65535"), 65535)
        for bad in ("-1", "65536", "abc", ""):
            with self.assertRaises(Exception):
                agent_inbox._parse_port(bad)

    def test_daemon_rejects_invalid_port_via_cli(self) -> None:
        proc = subprocess.run(
            [sys.executable, str(TINY_INBOX_CORE / "agent_inbox.py"), "daemon", "--port", "70000"],
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
        self.assertNotEqual(proc.returncode, 0)
        self.assertIn("65535", proc.stderr)

    def test_main_forwards_port_to_run_daemon(self) -> None:
        with mock.patch.object(agent_inbox, "run_daemon", return_value=0) as mocked_run:
            with mock.patch.object(sys, "argv", ["agent_inbox.py", "daemon", "--port", "28765"]):
                rc = agent_inbox.main()
        self.assertEqual(rc, 0)
        mocked_run.assert_called_once_with(port=28765)

    def test_resolve_daemon_port_handles_env_and_validation(self) -> None:
        self.assertEqual(agent_inbox._resolve_daemon_port(0), 0)
        self.assertEqual(agent_inbox._resolve_daemon_port(28765), 28765)
        with self.assertRaises(ValueError):
            agent_inbox._resolve_daemon_port(70000)
        with self.assertRaises(ValueError):
            agent_inbox._resolve_daemon_port(-1)
        with mock.patch.dict(os.environ, {"INBOX_API_PORT": ""}, clear=False):
            self.assertEqual(agent_inbox._resolve_daemon_port(None), agent_inbox.inbox_api.DEFAULT_PORT)
        with mock.patch.dict(os.environ, {"INBOX_API_PORT": "abc"}, clear=False):
            self.assertEqual(agent_inbox._resolve_daemon_port(None), agent_inbox.inbox_api.DEFAULT_PORT)
        with mock.patch.dict(os.environ, {"INBOX_API_PORT": "70000"}, clear=False):
            self.assertEqual(agent_inbox._resolve_daemon_port(None), agent_inbox.inbox_api.DEFAULT_PORT)
        with mock.patch.dict(os.environ, {"INBOX_API_PORT": "28765"}, clear=False):
            self.assertEqual(agent_inbox._resolve_daemon_port(None), 28765)


class TestTinyInboxLarkHotStop(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp_dir = tempfile.TemporaryDirectory(prefix="hs-tiny-inbox-test-")
        self.tmp_path = Path(self.tmp_dir.name)
        self.pid_file = self.tmp_path / "pids.json"
        self.fake_lark = self.tmp_path / "fake-lark-cli.py"
        # Fake wrapper that spawns a grandchild process (mimicking node -> native lark-cli)
        self.fake_lark.write_text(
            f"#!{sys.executable}\n"
            "import json, os, subprocess, sys, time\n"
            f"pid_file = {str(self.pid_file)!r}\n"
            "child = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(60)'])\n"
            "tmp_pid = pid_file + '.tmp'\n"
            "with open(tmp_pid, 'w', encoding='utf-8') as f:\n"
            "    json.dump({'wrapper': os.getpid(), 'child': child.pid}, f)\n"
            "os.replace(tmp_pid, pid_file)\n"
            "sys.stdout.write(json.dumps({'ready': True}) + '\\n')\n"
            "sys.stdout.flush()\n"
            "try:\n"
            "    while True:\n"
            "        time.sleep(0.5)\n"
            "finally:\n"
            "    if child.poll() is None:\n"
            "        child.terminate()\n",
            encoding="utf-8",
        )
        self.fake_lark.chmod(self.fake_lark.stat().st_mode | stat.S_IXUSR)

        self.orig_inbox_dir = agent_inbox.INBOX_DIR
        self.orig_state_path = agent_inbox.STATE_PATH
        self.orig_lock_path = agent_inbox.LOCK_PATH
        self.orig_config_path = agent_inbox.CONFIG_PATH

        agent_inbox.INBOX_DIR = self.tmp_path
        agent_inbox.STATE_PATH = self.tmp_path / "state.json"
        agent_inbox.LOCK_PATH = self.tmp_path / ".lock"
        agent_inbox.CONFIG_PATH = self.tmp_path / "config.json"

    def tearDown(self) -> None:
        agent_inbox.INBOX_DIR = self.orig_inbox_dir
        agent_inbox.STATE_PATH = self.orig_state_path
        agent_inbox.LOCK_PATH = self.orig_lock_path
        agent_inbox.CONFIG_PATH = self.orig_config_path
        self.tmp_dir.cleanup()

    def _run_hot_stop_scenario(self, disable_key: str, fake_bin: Path | None = None) -> None:
        cfg_box = {
            "lark": {
                "enabled": True,
                "bin": str(fake_bin or self.fake_lark),
                "event_ws_enabled": True,
                "watcher_enabled": False,
            }
        }
        stop_event = threading.Event()
        worker = threading.Thread(
            target=agent_inbox.lark_event_watch_loop,
            args=(stop_event, lambda: cfg_box, 0.1),
            daemon=True,
        )
        wrapper_pid = 0
        child_pid = 0
        with mock.patch.object(agent_inbox, "_find_external_lark_consume_pids", return_value=[]):
            worker.start()
            try:
                self.assertTrue(_wait_until(lambda: self.pid_file.exists(), timeout=5.0), "fake lark-cli did not start")
                pids = json.loads(self.pid_file.read_text(encoding="utf-8"))
                wrapper_pid = int(pids["wrapper"])
                child_pid = int(pids["child"])
                self.assertTrue(_pid_alive(wrapper_pid))
                self.assertTrue(_pid_alive(child_pid))

                # Remove pid_file to verify no respawn happens after disabling
                self.pid_file.unlink()
                cfg_box["lark"][disable_key] = False

                self.assertTrue(
                    _wait_until(lambda: (not _pid_alive(wrapper_pid)) and (not _pid_alive(child_pid)), timeout=8.0),
                    f"lark-cli process tree did not stop after disabling {disable_key}",
                )

                # Confirm health status records clean config-disabled state
                self.assertTrue(
                    _wait_until(
                        lambda: agent_inbox.STATE_PATH.exists()
                        and (
                            json.loads(agent_inbox.STATE_PATH.read_text(encoding="utf-8"))
                            .get("health", {})
                            .get("lark_ws", {})
                            .get("detail")
                            == "disabled by config"
                        ),
                        timeout=3.0,
                    )
                )
                state = json.loads(agent_inbox.STATE_PATH.read_text(encoding="utf-8"))
                self.assertTrue(state["health"]["lark_ws"]["ok"])

                # Wait briefly to confirm it does not respawn while disabled
                time.sleep(0.35)
                self.assertFalse(self.pid_file.exists(), "lark-cli unexpectedly respawned while disabled")
            finally:
                stop_event.set()
                worker.join(timeout=5.0)
                sigkill = getattr(signal, "SIGKILL", signal.SIGTERM)
                for pid in (child_pid, wrapper_pid):
                    if pid > 0 and _pid_alive(pid):
                        try:
                            os.kill(pid, sigkill)
                        except OSError:
                            pass
                self.assertFalse(worker.is_alive())

    def test_hot_stops_process_tree_when_lark_enabled_turns_false(self) -> None:
        self._run_hot_stop_scenario("enabled")

    def test_hot_stops_process_tree_when_event_ws_enabled_turns_false(self) -> None:
        self._run_hot_stop_scenario("event_ws_enabled")

    def test_managed_process_without_owned_pgid_never_calls_killpg_and_is_idempotent(self) -> None:
        class FakeProc:
            pid = 43210

            def __init__(self) -> None:
                self.terminated = 0
                self.done = False

            def poll(self):
                return 0 if self.done else None

            def terminate(self) -> None:
                self.terminated += 1
                self.done = True

            def wait(self, timeout: float = 3.0) -> int:
                return 0

        fake = FakeProc()
        managed = agent_inbox._ManagedProcess(fake, owned_pgid=None)
        with mock.patch.object(agent_inbox.os, "killpg", side_effect=AssertionError("killpg must not be called")):
            managed.terminate()
            managed.terminate()
        self.assertEqual(fake.terminated, 1)
        self.assertFalse(managed.is_alive())

    def test_hot_stop_escalates_sigkill_when_grandchild_ignores_sigterm(self) -> None:
        stubborn_lark = self.tmp_path / "stubborn-lark-cli.py"
        stubborn_lark.write_text(
            f"#!{sys.executable}\n"
            "import json, os, signal, subprocess, sys, time\n"
            f"pid_file = {str(self.pid_file)!r}\n"
            "# Inherit SIG_IGN across fork+exec so child ignores SIGTERM immediately (no startup race)\n"
            "signal.signal(signal.SIGTERM, signal.SIG_IGN)\n"
            "child = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(60)'])\n"
            "signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))\n"
            "tmp_pid = pid_file + '.tmp'\n"
            "with open(tmp_pid, 'w', encoding='utf-8') as f:\n"
            "    json.dump({'wrapper': os.getpid(), 'child': child.pid}, f)\n"
            "os.replace(tmp_pid, pid_file)\n"
            "sys.stdout.write(json.dumps({'ready': True}) + '\\n')\n"
            "sys.stdout.flush()\n"
            "while True:\n"
            "    time.sleep(0.5)\n",
            encoding="utf-8",
        )
        stubborn_lark.chmod(stubborn_lark.stat().st_mode | stat.S_IXUSR)
        self._run_hot_stop_scenario("enabled", fake_bin=stubborn_lark)


if __name__ == "__main__":
    unittest.main()
