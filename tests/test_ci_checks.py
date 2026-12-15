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

    def test_bom_python_syntax_regex_comments_and_esm_jsdom_guard(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            (root / "tests" / "nested").mkdir(parents=True)
            (root / "modules" / "m1" / "tests").mkdir(parents=True)

            (root / "tests" / "bom.py").write_bytes(b"\xef\xbb\xbfx = 1\n")
            (root / "tests" / "bad.json").write_text("{bad", encoding="utf-8")
            # 包含正则字面量 /'/g 后紧跟注释里的 require('jsdom') -> 必须归入 pure_node
            (root / "tests" / "nested" / "pure.test.mjs").write_text(
                "const r = /'/g;\n// require('jsdom') in comment\nconst s = \"'\";\nexport {};\n",
                encoding="utf-8",
            )
            # 包含正则字面量 /[/*]/ 后跟真实 require('jsdom') -> 必须归入 jsdom_node
            (root / "modules" / "m1" / "tests" / "dom.test.cjs").write_text(
                "const r = /[/*]/; const { JSDOM } = require( 'jsdom' ); /* end */\n",
                encoding="utf-8",
            )
            (root / "tests" / "nested" / "test_deep.py").write_text("x = 1\n", encoding="utf-8")

            py_cnt, _, syn_errs = verify_repo.check_syntax(root, ["tests/bom.py", "tests/bad.json"])
            self.assertEqual(py_cnt, 1)
            self.assertEqual(len(syn_errs), 1)
            self.assertIn("tests/bad.json", syn_errs[0])

            disc, disc_errs = verify_repo.discover_tests(
                root,
                [
                    "tests/nested/pure.test.mjs",
                    "modules/m1/tests/dom.test.cjs",
                    "tests/nested/test_deep.py",
                ],
            )
            self.assertEqual(disc_errs, [])
            self.assertEqual(disc["pure_node"], ["tests/nested/pure.test.mjs"])
            self.assertEqual(disc["jsdom_node"], ["modules/m1/tests/dom.test.cjs"])
            self.assertEqual(disc["python"], ["tests/nested/test_deep.py"])

            # ESM 静态 import jsdom 必须明确报错提示（Node ESM 忽略 NODE_PATH）
            (root / "tests" / "bad_esm.test.mjs").write_text(
                "import { JSDOM } from 'jsdom';\n", encoding="utf-8"
            )
            _, esm_errs = verify_repo.discover_tests(root, ["tests/bad_esm.test.mjs"])
            self.assertTrue(any("NODE_PATH" in e for e in esm_errs), esm_errs)

            # 推荐写法 createRequire(import.meta.url)('jsdom') 必须准确归入 jsdom_node
            (root / "tests" / "good_esm_dom.test.mjs").write_text(
                "import { createRequire } from 'node:module';\n"
                "const { JSDOM } = createRequire(import.meta.url)('jsdom');\n",
                encoding="utf-8",
            )
            # 嵌套 HTML 模板字符串 + ${...} 内注释不得触发误判或失步
            (root / "tests" / "nested_tpl.test.mjs").write_text(
                "const html = `<div>${items.map(x => `<span>${x}</span>`).join('')}</div>`;\n"
                "// import { JSDOM } from 'jsdom'\n"
                "const html2 = `<div>${\n  // do not require('jsdom') here\n  render()\n}</div>`;\n",
                encoding="utf-8",
            )
            disc2, errs2 = verify_repo.discover_tests(
                root, ["tests/good_esm_dom.test.mjs", "tests/nested_tpl.test.mjs"]
            )
            self.assertEqual(errs2, [])
            self.assertEqual(disc2["jsdom_node"], ["tests/good_esm_dom.test.mjs"])
            self.assertEqual(disc2["pure_node"], ["tests/nested_tpl.test.mjs"])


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


if __name__ == "__main__":
    unittest.main()
