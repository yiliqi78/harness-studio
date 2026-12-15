"""Unit tests for scripts/verify_repo.py (positive & negative CI gate regression suite)."""

from __future__ import annotations

import json
import pathlib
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
                # 正常带尾随注释的引号标量
                '---\nname: "demo" # ok\ndescription: "hello world" # comment\n---\nbody\n',
                # description 在 name 之前 + BOM + CRLF + 尾随空格 ---
                '\ufeff---  \r\ndescription: reversed order\r\nname: demo\r\n---  \r\n',
                # 块标量 |2 内含 # 开头行（属于正文而非注释）
                '---\nname: demo\ndescription: |2\n  # heading inside block\n---\n',
                # 单引号转义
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
                # 空引号 + 注释
                '---\nname: "demo"\ndescription: "" # empty\n---\n',
                # 空块标量 | 与 |2
                '---\nname: demo\ndescription: |\n---\n',
                '---\nname: demo\ndescription: |2\n---\n',
                # description 空行紧跟 name（跨行绕过）
                '---\ndescription:\nname: demo\n---\n',
                # null / ~ / 纯注释
                '---\nname: demo\ndescription: null\n---\n',
                '---\nname: demo\ndescription: # todo\n---\n',
                # description 在正文里，frontmatter 里缺失
                '---\nname: demo\n---\ndescription: fake\n---\n',
                # name 不匹配目录名
                '---\nname: other\ndescription: ok\n---\n',
            ]
            for idx, body in enumerate(bad_cases):
                p = self._write_skill(root, body)
                errs = verify_repo.validate_skill_frontmatter(p, "demo")
                self.assertTrue(errs, f"bad case {idx} must be rejected")


class TestPrivacyScanner(unittest.TestCase):
    def test_catches_non_ascii_paths_and_redacts_secrets(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            cn_file = root / "示例角色" / "说明.md"
            cn_file.parent.mkdir(parents=True)
            # 构造合成泄漏样本（拆分拼接避免测试文件自身误触发主仓扫描）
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

            rel = "示例角色/说明.md"
            scanned, hits = verify_repo.scan_privacy(root, [rel])
            self.assertEqual(scanned, 1)
            self.assertEqual(len(hits), 6, f"expected 6 hits, got: {hits}")

            # 凭据输出必须脱敏，绝不回显完整密钥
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

    def test_contracts_pass_and_detect_drift(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            self._build_mini_repo(root)
            _, errs = verify_repo.check_contracts(root)
            self.assertEqual(errs, [])

            # 1. 注入孤立路由行 + 孤立技能目录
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

    def test_bom_python_syntax_and_test_discovery(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            (root / "tests" / "nested").mkdir(parents=True)
            (root / "modules" / "m1" / "tests").mkdir(parents=True)

            (root / "tests" / "bom.py").write_bytes(b"\xef\xbb\xbfx = 1\n")
            (root / "tests" / "bad.json").write_text("{bad", encoding="utf-8")
            (root / "tests" / "nested" / "pure.test.mjs").write_text(
                "// require('jsdom') in comment should not trigger jsdom bucket\nexport {};\n",
                encoding="utf-8",
            )
            (root / "modules" / "m1" / "tests" / "dom.test.cjs").write_text(
                "const { JSDOM } = require( 'jsdom' );\n", encoding="utf-8"
            )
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
            self.assertEqual(disc["pure_node"], ["tests/nested/pure.test.mjs"])
            self.assertEqual(disc["jsdom_node"], ["modules/m1/tests/dom.test.cjs"])
            self.assertEqual(disc["python"], ["tests/nested/test_deep.py"])


if __name__ == "__main__":
    unittest.main()
