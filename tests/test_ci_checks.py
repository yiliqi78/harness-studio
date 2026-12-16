"""Unit tests for scripts/verify_repo.py (positive & negative CI gate regression suite)."""

from __future__ import annotations

import json
import pathlib
import subprocess
import sys
import tempfile
import unittest

REPO_ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT / "scripts"))

import verify_repo  # noqa: E402


class TestYamlFrontmatter(unittest.TestCase):
    def _write_skill(self, tmp: pathlib.Path, content: str) -> pathlib.Path:
        p = tmp / "SKILL.md"
        p.write_text(content, encoding="utf-8")
        return p

    def test_valid_variants(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            cases = [
                '---\nname: "demo" # ok\ndescription: "hello world" # comment\n---\nbody\n',
                '\ufeff---  \r\ndescription: reversed order\r\nname: demo\r\n---  \r\n',
                '---\nname: demo\ndescription: |2\n  # heading inside block\n---\n',
                "---\nname: 'demo'\ndescription: 'it''s valid'\n---\n",
            ]
            for idx, body in enumerate(cases):
                p = self._write_skill(root, body)
                errs = verify_repo.validate_skill_frontmatter(p, "demo")
                self.assertEqual(errs, [], f"case {idx} should pass: {errs}")

    def test_invalid_bypasses_rejected(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            bad_cases = [
                '---\nname: "demo"\ndescription: "" # empty\n---\n',
                '---\nname: demo\ndescription: |\n---\n',
                '---\nname: demo\ndescription: |2\n---\n',
                '---\ndescription:\nname: demo\n---\n',
                '---\nname: demo\ndescription: null\n---\n',
                '---\nname: demo\ndescription: # todo\n---\n',
                '---\nname: demo\n---\ndescription: fake\n---\n',
                '---\nname: other\ndescription: ok\n---\n',
            ]
            for idx, body in enumerate(bad_cases):
                p = self._write_skill(root, body)
                errs = verify_repo.validate_skill_frontmatter(p, "demo")
                self.assertTrue(errs, f"bad case {idx} must be rejected")


class TestPrivacyScanner(unittest.TestCase):
    def test_git_ls_files_non_ascii_paths_and_secret_redaction(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            subprocess.check_call(["git", "init", "-q"], cwd=str(root))
            (root / ".gitignore").write_text(".ignored/\n", encoding="utf-8")

            cn_file = root / "示例角色" / "说明.md"
            cn_file.parent.mkdir(parents=True)
            fake_aiza = "AIza" + "A" * 34 + "-"
            fake_sk = "sk-proj-" + "B" * 16 + "-"
            fake_feishu = "oc_" + "deadbeef" * 2
            fake_hook = "https://open.feishu.cn/open-apis/bot/v2/hook/" + "1234abcd-" * 2
            fake_win = "c:/users/" + "realperson/doc.txt"
            cn_file.write_text(
                "\n".join(
                    [
                        "path=" + "/Users/" + "realperson/work",
                        f'win="{fake_win}"',
                        f'aiza="{fake_aiza}"',
                        f'sk="{fake_sk}"',
                        f"chat={fake_feishu}",
                        f"hook={fake_hook}",
                    ]
                ),
                encoding="utf-8",
            )
            # 被 .gitignore 忽略的目录绝不扫描
            ignored = root / ".ignored" / "leak.txt"
            ignored.parent.mkdir()
            ignored.write_text("/Users/" + "shouldnotscan", encoding="utf-8")

            # 走真实的 git ls-files -z 路径（验证 core.quotepath 不再漏扫中文文件名）
            scanned, hits = verify_repo.scan_privacy(root)
            self.assertEqual(scanned, 2)  # .gitignore + 示例角色/说明.md
            self.assertEqual(len(hits), 6, f"expected 6 hits, got: {hits}")

            joined = "\n".join(hits)
            self.assertNotIn(fake_aiza, joined)
            self.assertNotIn(fake_sk, joined)
            self.assertNotIn(fake_feishu, joined)
            self.assertIn("*** (len=", joined)

    def test_allows_placeholders(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            p = root / "doc.md"
            p.write_text("/Users/xxx/app\n/Users/test/demo\n/home/runner/work\n", encoding="utf-8")
            scanned, hits = verify_repo.scan_privacy(root, ["doc.md"])
            self.assertEqual(scanned, 1)
            self.assertEqual(hits, [])

    def test_feishu_bitable_doc_tokens_and_baseline_ratchet(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            f1 = root / "leak.py"
            fake_tbl = "tbl" + "AbCdEf1234567"
            fake_base_tok = "NtZab" + "OmiTaoePBs4xjVc2"
            fake_wiki = "https://acme.feishu.cn/wiki/" + "W1k1T0kenAbCdEf1234"
            f1.write_text(
                "\n".join(
                    [
                        "DEFAULT_BITABLE_" + f'BASE_TOKEN = "{fake_base_tok}"',
                        "DEFAULT_ISSUES_" + f'TABLE_ID = "{fake_tbl}"',
                        f"url = '{fake_wiki}'",
                    ]
                )
                + "\n",
                encoding="utf-8",
            )

            # 无基线时全部命中且脱敏
            _, hits = verify_repo.scan_privacy(root, ["leak.py"], baseline={})
            self.assertEqual(len(hits), 4, f"expected 4 hits (2 const + 1 tbl + 1 wiki), got: {hits}")
            joined = "\n".join(hits)
            self.assertNotIn(fake_tbl, joined)
            self.assertNotIn(fake_base_tok, joined)
            self.assertNotIn("W1k1T0kenAbCdEf1234", joined)

            # 基线允许已知存量，但超出限额或跨文件新增立刻拦截
            baseline = {
                ("leak.py", "feishu_hardcoded_bitable_const"): 2,
                ("leak.py", "feishu_bitable_table_id"): 1,
                ("leak.py", "feishu_doc_url_token"): 1,
            }
            resolved: list[str] = []
            _, hits_under = verify_repo.scan_privacy(root, ["leak.py"], baseline=baseline, resolved_out=resolved)
            self.assertEqual(hits_under, [])
            self.assertEqual(resolved, [])

            # 同文件超出基线配额（含带类型注解的常量）或跨文件新增必须拦截
            f1.write_text(
                f1.read_text(encoding="utf-8") + "BITABLE_APP_" + f'TOKEN: str = "{fake_base_tok}"\n',
                encoding="utf-8",
            )
            f2 = root / "other.py"
            f2.write_text(f"extra = '{fake_tbl}'\n", encoding="utf-8")
            _, hits_over = verify_repo.scan_privacy(root, ["leak.py", "other.py"], baseline=baseline)
            self.assertEqual(len(hits_over), 2, f"expected 2 new hits above baseline, got: {hits_over}")

            # 清理原文件后不报错且输出可移除基线提示
            f1.write_text("DEFAULT_BITABLE_" + 'BASE_TOKEN = ""\n', encoding="utf-8")
            resolved_after: list[str] = []
            _, hits_after = verify_repo.scan_privacy(root, ["leak.py"], baseline=baseline, resolved_out=resolved_after)
            self.assertEqual(hits_after, [])
            self.assertEqual(len(resolved_after), 3)


class TestContractsAndDiscovery(unittest.TestCase):
    def _build_mini_repo(self, root: pathlib.Path) -> None:
        (root / "config").mkdir()
        (root / "plugin" / "assets").mkdir(parents=True)
        (root / "plugin" / "rules").mkdir(parents=True)
        (root / "plugin" / "skills" / "harness-studio").mkdir(parents=True)
        (root / "plugin" / "skills" / "alpha").mkdir(parents=True)
        (root / "modules" / "alpha" / "core").mkdir(parents=True)
        (root / "modules" / "alpha" / "plugin" / "sidecars" / "daemon").mkdir(parents=True)
        (root / "templates" / "starter-workspace" / "06_Agents" / "示例").mkdir(parents=True)

        (root / "plugin" / "assets" / "logo.svg").write_text("<svg/>", encoding="utf-8")
        (root / "plugin" / "plugin.json").write_text(
            json.dumps({"name": "harness-studio", "version": "0.1.0", "logo": "assets/logo.svg"}),
            encoding="utf-8",
        )
        (root / "config" / "catalog.json").write_text(
            json.dumps(
                {
                    "version": "0.1.0",
                    "modules": [
                        {
                            "id": "alpha",
                            "port": 18801,
                            "triggers": ["@@阿尔法", "@@alpha"],
                            "personaPath": "modules/alpha/PERSONA.md",
                            "sidecar": "modules/alpha/plugin/sidecars/daemon/main.mjs",
                            "backend": {"cli": "modules/alpha/core/alpha.py"},
                        }
                    ],
                }
            ),
            encoding="utf-8",
        )
        (root / "modules" / "alpha" / "PERSONA.md").write_text("# Alpha\n", encoding="utf-8")
        (root / "modules" / "alpha" / "core" / "alpha.py").write_text("x = 1\n", encoding="utf-8")
        (root / "modules" / "alpha" / "plugin" / "sidecars" / "daemon" / "main.mjs").write_text(
            "export {};\n", encoding="utf-8"
        )
        (root / "plugin" / "skills" / "harness-studio" / "SKILL.md").write_text(
            "---\nname: harness-studio\ndescription: root\n---\n", encoding="utf-8"
        )
        (root / "plugin" / "skills" / "alpha" / "SKILL.md").write_text(
            "---\nname: alpha\ndescription: alpha\n---\n", encoding="utf-8"
        )
        (root / "templates" / "starter-workspace" / "AGENTS.md").write_text("# Starter\n", encoding="utf-8")
        (root / "plugin" / "rules" / "AGENTS.md").write_text(
            "## 内置插件角色双 `@` 唤醒路由表\n\n"
            "| 全局唤醒词 | 对应模块 | 人格入口 | 本地默认端口 |\n"
            "|---|---|---|---|\n"
            "| `@@Harness Studio` | 总控 | `plugin/skills/harness-studio/SKILL.md` | — |\n"
            "| `@@阿尔法` / `@@alpha` | Alpha | `modules/alpha/PERSONA.md` | `18801` |\n",
            encoding="utf-8",
        )

    def test_contracts_pass_ignore_gitignored_sidecar_and_detect_drift(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            subprocess.check_call(["git", "init", "-q"], cwd=str(root))
            (root / ".gitignore").write_text(".harness-studio-test/\n", encoding="utf-8")
            self._build_mini_repo(root)

            # 被 .gitignore 忽略的坏 sidecar.json 不应干扰契约校验
            bad_ignored = root / ".harness-studio-test" / "sidecar.json"
            bad_ignored.parent.mkdir()
            bad_ignored.write_text("{broken", encoding="utf-8")

            _, errs = verify_repo.check_contracts(root)
            self.assertEqual(errs, [])

            # 注入孤立路由行 + 孤立技能目录
            agents = root / "plugin" / "rules" / "AGENTS.md"
            agents.write_text(
                agents.read_text(encoding="utf-8")
                + "| `@@幽灵` | Ghost | `plugin/skills/ghost/SKILL.md` | `18899` |\n",
                encoding="utf-8",
            )
            orphan_skill = root / "plugin" / "skills" / "ghost"
            orphan_skill.mkdir()
            (orphan_skill / "SKILL.md").write_text(
                "---\nname: ghost\ndescription: ghost\n---\n", encoding="utf-8"
            )
            _, errs = verify_repo.check_contracts(root)
            self.assertTrue(any("孤立路由行" in e for e in errs), errs)
            self.assertTrue(any("plugin/skills/ghost" in e for e in errs), errs)

    def test_contracts_handles_missing_core_files_gracefully(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            _, errs = verify_repo.check_contracts(pathlib.Path(td), files=[])
            self.assertGreaterEqual(len(errs), 3)

    def test_bom_python_syntax_and_test_discovery(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            (root / "tests" / "nested").mkdir(parents=True)
            (root / "modules" / "m1" / "tests").mkdir(parents=True)

            (root / "tests" / "bom.py").write_bytes(b"\xef\xbb\xbfx = 1\n")
            (root / "tests" / "bad.json").write_text("{bad", encoding="utf-8")
            (root / "tests" / "nested" / "pure.test.mjs").write_text("export {};\n", encoding="utf-8")
            (root / "modules" / "m1" / "tests" / "dom.test.cjs").write_text("module.exports = {};\n", encoding="utf-8")
            (root / "tests" / "nested" / "test_deep.py").write_text("x = 1\n", encoding="utf-8")

            py_cnt, _, syn_errs = verify_repo.check_syntax(root, ["tests/bom.py", "tests/bad.json"])
            self.assertEqual(py_cnt, 1)
            self.assertEqual(len(syn_errs), 1)
            self.assertIn("tests/bad.json", syn_errs[0])

            disc = verify_repo.discover_tests(
                root,
                [
                    "tests/nested/pure.test.mjs",
                    "modules/m1/tests/dom.test.cjs",
                    "tests/nested/test_deep.py",
                ],
            )
            self.assertEqual(
                disc["node"],
                ["tests/nested/pure.test.mjs", "modules/m1/tests/dom.test.cjs"],
            )
            self.assertEqual(disc["python"], ["tests/nested/test_deep.py"])


class TestSmokeAssertions(unittest.TestCase):
    def test_smoke_pass_and_home_leak_rejection(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            tmp = pathlib.Path(td)
            iso = tmp / "studio"
            ws = iso / "workspace"
            for sub in ("00_Inbox", "01_Projects", "06_Agents/示例"):
                (ws / sub).mkdir(parents=True)
            (ws / "AGENTS.md").write_text("# AGENTS\n", encoding="utf-8")

            doctor = tmp / "doctor.json"
            doctor.write_text(
                json.dumps({"checks": [{"id": "node", "status": "pass"}, {"id": "python3", "status": "pass"}]}),
                encoding="utf-8",
            )
            cfg = tmp / "config.json"
            cfg.write_text(
                json.dumps({"enabledModules": {"tiny-inbox": True, "praise-me": False}}),
                encoding="utf-8",
            )
            t_set = tmp / "theme.json"
            t_set.write_text(json.dumps({"global": {"family": "archive", "appearance": "dark"}}), encoding="utf-8")
            t_reset = tmp / "theme-reset.json"
            t_reset.write_text(json.dumps({"global": {"family": "suite", "variant": "spring"}}), encoding="utf-8")
            diag = tmp / "diag.md"
            diag.write_text("clean report " + "x" * 120, encoding="utf-8")
            fb = tmp / "fb.md"
            fb.write_text("clean feedback " + "y" * 120, encoding="utf-8")

            fake_home = "/home/" + "realuser"
            errs = verify_repo.assert_smoke(iso, doctor, cfg, t_set, t_reset, diag, fb, real_home=fake_home)
            self.assertEqual(errs, [])

            # 注入真实 HOME 泄露必须被拦截
            diag.write_text(f"leaked {fake_home}/secret " + "x" * 120, encoding="utf-8")
            errs_leak = verify_repo.assert_smoke(iso, doctor, cfg, t_set, t_reset, diag, fb, real_home=fake_home)
            self.assertTrue(any("HOME" in e for e in errs_leak), errs_leak)


class TestBackendCleanRoomSmoke(unittest.TestCase):
    def _write_mini_backend_repo(
        self,
        root: pathlib.Path,
        *,
        invoke_cli: str | None = None,
        async_after_bind: bool = False,
        fail_init: bool = False,
        emit_traceback: bool = False,
        mutate_path: bool = False,
    ) -> None:
        (root / "config").mkdir(parents=True)
        (root / "modules" / "demo" / "core").mkdir(parents=True)
        (root / "templates" / "starter-workspace").mkdir(parents=True)
        (root / "templates" / "starter-workspace" / "AGENTS.md").write_text("# Demo\n", encoding="utf-8")
        (root / "config" / "catalog.json").write_text(
            json.dumps(
                {
                    "version": "0.1.0",
                    "modules": [
                        {
                            "id": "demo",
                            "dataDir": "~/.demo-mod",
                            "port": 18999,
                            "backend": {
                                "cli": "modules/demo/core/demo_srv.py",
                                "initArgs": ["init-config"],
                                "serveArgs": ["daemon"],
                                "healthPath": "/api/health",
                            },
                        }
                    ],
                }
            ),
            encoding="utf-8",
        )
        init_exit = "sys.stderr.write('init boom\\n'); raise SystemExit(2)" if fail_init else "raise SystemExit(0)"
        path_lines = (
            [
                "env = dict(os.environ)",
                "env['PATH'] = os.pathsep.join([str(pathlib.Path.home() / '.npm-global' / 'bin'), '/opt/homebrew/bin', '/usr/local/bin', env.get('PATH', '')])",
            ]
            if mutate_path
            else ["env = None"]
        )
        call_line = f"subprocess.run([{invoke_cli!r}, 'ping'], env=env, check=False)" if invoke_cli else "pass"
        sync_snippet = "" if async_after_bind or not invoke_cli else "\n".join([*path_lines, call_line]) + "\n"
        async_snippet = (
            "\n".join(
                [
                    "def _bg():",
                    "    time.sleep(0.05)",
                    *[f"    {ln}" for ln in path_lines],
                    f"    {call_line}",
                    "threading.Thread(target=_bg, daemon=True).start()",
                ]
            )
            + "\n"
            if async_after_bind and invoke_cli
            else ""
        )
        tb_snippet = "sys.stderr.write('Traceback (most recent call last):\\nRuntimeError: boom\\n'); sys.stderr.flush()\n" if emit_traceback else ""
        (root / "modules" / "demo" / "core" / "demo_srv.py").write_text(
            "import argparse, json, os, pathlib, signal, subprocess, sys, threading, time\n"
            "from http.server import BaseHTTPRequestHandler, HTTPServer\n"
            "p = argparse.ArgumentParser()\n"
            "sub = p.add_subparsers(dest='cmd', required=True)\n"
            "sub.add_parser('init-config')\n"
            "d = sub.add_parser('daemon')\n"
            "d.add_argument('--port', type=int, default=18999)\n"
            "args = p.parse_args()\n"
            "data_dir = pathlib.Path.home() / '.demo-mod'\n"
            "data_dir.mkdir(parents=True, exist_ok=True)\n"
            "if args.cmd == 'init-config':\n"
            "    (data_dir / 'config.json').write_text('{}', encoding='utf-8')\n"
            f"    {init_exit}\n"
            f"{sync_snippet}"
            f"{tb_snippet}"
            "tok = 'test-token-123456'\n"
            "class H(BaseHTTPRequestHandler):\n"
            "    def do_GET(self):\n"
            "        if self.headers.get('X-Harness-Token') != tok:\n"
            "            self.send_response(401); self.end_headers(); return\n"
            "        body = json.dumps({'ok': True, 'service': 'demo'}).encode()\n"
            "        self.send_response(200); self.send_header('Content-Type', 'application/json')\n"
            "        self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)\n"
            "    def log_message(self, *a): pass\n"
            "srv = HTTPServer(('127.0.0.1', args.port), H)\n"
            "(data_dir / 'api.json').write_text(json.dumps({'port': srv.server_address[1], 'token': tok}), encoding='utf-8')\n"
            f"{async_snippet}"
            "signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))\n"
            "try:\n"
            "    srv.serve_forever()\n"
            "finally:\n"
            "    srv.server_close()\n",
            encoding="utf-8",
        )

    def test_clean_backend_passes_and_unconfigured_cli_call_is_blocked(self) -> None:
        with tempfile.TemporaryDirectory() as td1:
            clean_root = pathlib.Path(td1)
            self._write_mini_backend_repo(clean_root, invoke_cli=None)
            resolved: list[str] = []
            stats, errs = verify_repo.smoke_backends(
                clean_root,
                trap_baseline={("demo", "lark-cli"): "old debt"},
                resolved_out=resolved,
                settle_sec=0.1,
            )
            self.assertEqual(errs, [], errs)
            self.assertEqual(stats["checked"], 1)
            self.assertEqual(len(resolved), 1)

        with tempfile.TemporaryDirectory() as td2:
            naughty_root = pathlib.Path(td2)
            self._write_mini_backend_repo(
                naughty_root,
                invoke_cli="lark-cli",
                async_after_bind=True,
                mutate_path=True,
            )
            _, errs_bad = verify_repo.smoke_backends(naughty_root, trap_baseline={}, settle_sec=0.8)
            self.assertTrue(any("lark-cli" in e for e in errs_bad), errs_bad)

            # 基线豁免仅放行指定模块+工具
            _, errs_ok = verify_repo.smoke_backends(
                naughty_root,
                trap_baseline={("demo", "lark-cli"): "temporary"},
                settle_sec=0.8,
            )
            self.assertEqual(errs_ok, [], errs_ok)

    def test_init_failure_and_stderr_traceback_are_rejected(self) -> None:
        with tempfile.TemporaryDirectory() as td1:
            root = pathlib.Path(td1)
            self._write_mini_backend_repo(root, fail_init=True)
            resolved: list[str] = []
            _, errs = verify_repo.smoke_backends(
                root,
                trap_baseline={("demo", "lark-cli"): "should not resolve on failed boot"},
                resolved_out=resolved,
                settle_sec=0.1,
            )
            self.assertTrue(any("initArgs" in e for e in errs), errs)
            self.assertEqual(resolved, [])

        with tempfile.TemporaryDirectory() as td2:
            root = pathlib.Path(td2)
            self._write_mini_backend_repo(root, emit_traceback=True)
            _, errs = verify_repo.smoke_backends(root, trap_baseline={}, settle_sec=0.1)
            self.assertTrue(any("Traceback" in e for e in errs), errs)


if __name__ == "__main__":
    unittest.main()
