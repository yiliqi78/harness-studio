#!/usr/bin/env python3
"""Unit tests for shared/runtime/local_index.py (Phase 1 local search, memory health, diff preview)."""
from __future__ import annotations

import os
import sqlite3
import sys
import tempfile
import time
import unittest
from datetime import date
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / "shared" / "runtime"))

import local_index  # noqa: E402


def _create_hub_db(path: Path, *, legacy_schema: bool = False) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path))
    try:
        if legacy_schema:
            # Pre-migration hub.db without last_renamed_title
            conn.executescript(
                """
                CREATE TABLE session_meta (
                    conversation_id TEXT PRIMARY KEY,
                    project_label TEXT NOT NULL DEFAULT '',
                    origin_topic TEXT NOT NULL DEFAULT '',
                    current_direction TEXT NOT NULL DEFAULT '',
                    suggested_title TEXT NOT NULL DEFAULT '',
                    note TEXT NOT NULL DEFAULT '',
                    updated_at INTEGER NOT NULL
                );
                """
            )
        else:
            conn.executescript(
                """
                CREATE TABLE session_meta (
                    conversation_id TEXT PRIMARY KEY,
                    project_label TEXT NOT NULL DEFAULT '',
                    origin_topic TEXT NOT NULL DEFAULT '',
                    current_direction TEXT NOT NULL DEFAULT '',
                    suggested_title TEXT NOT NULL DEFAULT '',
                    note TEXT NOT NULL DEFAULT '',
                    last_renamed_title TEXT NOT NULL DEFAULT '',
                    updated_at INTEGER NOT NULL
                );
                """
            )
        conn.executescript(
            """
            CREATE TABLE carryovers (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                context TEXT NOT NULL DEFAULT '',
                source_file TEXT NOT NULL DEFAULT '',
                done INTEGER NOT NULL DEFAULT 0,
                linked_conversation_id TEXT NOT NULL DEFAULT '',
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );
            CREATE TABLE notes (
                id TEXT PRIMARY KEY,
                content TEXT NOT NULL,
                tag TEXT NOT NULL DEFAULT '',
                pinned INTEGER NOT NULL DEFAULT 0,
                status TEXT NOT NULL DEFAULT 'active',
                linked_conversation_id TEXT NOT NULL DEFAULT '',
                source TEXT NOT NULL DEFAULT 'ui',
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );
            """
        )
        now = int(time.time())
        if legacy_schema:
            conn.execute(
                """INSERT INTO session_meta VALUES (?, ?, ?, ?, ?, ?, ?)""",
                (
                    "conv-legacy",
                    "harness-studio",
                    "旧版迁移前会话主题",
                    "进行中",
                    "旧版会话标题",
                    "兼容旧表结构",
                    now,
                ),
            )
        else:
            conn.execute(
                """INSERT INTO session_meta VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    "conv-cdp-37",
                    "harness-studio",
                    "收口 8 份重复 cdp.cjs",
                    "已合入 main，准备切入方案一",
                    "PR #37 CDP 核心收口",
                    "单一真相源 shared/runtime/cdp-core.cjs",
                    "重命名别名标签",
                    now,
                ),
            )
        conn.execute(
            """INSERT INTO carryovers VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                "co-1",
                "确认只读审批边界",
                "搭档目录保持 403 只读保护",
                "daily/2026-12-17.md",
                0,
                "conv-cdp-37",
                now,
                now,
            ),
        )
        conn.execute(
            """INSERT INTO notes VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            ("note-shared", "旧版 hub 便签内容", "旧标签", 0, "active", "", "ui", now, now - 10),
        )
        conn.execute(
            """INSERT INTO notes VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            ("note-hub-only", "仅存在于 hub.db 的历史便签：审批通过", "历史", 0, "active", "", "ui", now, now),
        )
        conn.commit()
    finally:
        conn.close()


def _create_pack_db(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path))
    try:
        conn.executescript(
            """
            CREATE TABLE notes (
                id TEXT PRIMARY KEY,
                content TEXT NOT NULL,
                tag TEXT NOT NULL DEFAULT '',
                pinned INTEGER NOT NULL DEFAULT 0,
                status TEXT NOT NULL DEFAULT 'active',
                linked_conversation_id TEXT NOT NULL DEFAULT '',
                source TEXT NOT NULL DEFAULT 'ui',
                client TEXT NOT NULL DEFAULT 'antigravity',
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );
            """
        )
        now = int(time.time())
        conn.execute(
            """INSERT INTO notes VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            ("note-shared", "新版 pack.db 思维行囊：机制下沉拍板记录", "决策", 1, "active", "", "ui", "antigravity", now, now),
        )
        conn.commit()
    finally:
        conn.close()


class TestLocalSearchIndex(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.ws = self.root / "workspace"
        self.cache_dir = self.root / "cache"
        self.hub_db = self.root / "session-hub" / "hub.db"
        self.pack_db = self.root / "mind-pack" / "pack.db"
        self.ws.mkdir()

        # Partner root files (readonly)
        (self.ws / "MEMORY.md").write_text(
            "# 核心搭档长期记忆\n- 根目录规则与记忆保持只读，禁止自动化覆盖。\n",
            encoding="utf-8",
        )
        (self.ws / "SOUL.md").write_text("# 核心搭档原则\n保持克制与透明。\n", encoding="utf-8")

        # Role memory files (writable)
        role_dir = self.ws / "06_Agents" / "研发评审员"
        role_dir.mkdir(parents=True)
        (role_dir / "MEMORY.md").write_text(
            "# 研发评审员记忆\n- 遇到重复实现先收口单一真相源再修复。\n- 保存前必须预演逐行 Diff 并校验 mtime_ns。\n",
            encoding="utf-8",
        )
        nested_mem = self.ws / "06_Agents" / "写稿助手" / "space" / "memory"
        nested_mem.mkdir(parents=True)
        (nested_mem / "MEMORY.md").write_text("# 写稿记忆\n- 结论先行，避免套话。\n", encoding="utf-8")
        (role_dir / "WISH.md").write_text("# 愿望池\n- 支持中文子串快速检索。\n", encoding="utf-8")

        # Internal mechanism dir under 06_Agents/_机制 must NOT be misclassified as a role
        mech_dir = self.ws / "06_Agents" / "_机制"
        mech_dir.mkdir(parents=True)
        (mech_dir / "MEMORY.md").write_text("# 机制说明\n- 内部规范文档 MECHANISM_DOC_MARKER。\n", encoding="utf-8")

        # Regular workspace doc
        docs_dir = self.ws / "01_Docs"
        docs_dir.mkdir()
        (docs_dir / "security.md").write_text(
            "# 团队安全与审批边界\n- 外发前需要显式审批。\n- 缓存索引放在独立目录。\n",
            encoding="utf-8",
        )

        # Internal symlink pointing to partner MEMORY.md (must be skipped so it never overwrites MEMORY.md)
        os.symlink(self.ws / "MEMORY.md", docs_dir / "z_alias.md")

        # Files that MUST be skipped
        git_dir = self.ws / ".git"
        git_dir.mkdir()
        (git_dir / "leak.md").write_text("SHOULD_NOT_INDEX_GIT", encoding="utf-8")
        nm_dir = self.ws / "node_modules" / "pkg"
        nm_dir.mkdir(parents=True)
        (nm_dir / "readme.md").write_text("SHOULD_NOT_INDEX_NODE_MODULES", encoding="utf-8")
        (self.ws / ".hidden.md").write_text("SHOULD_NOT_INDEX_HIDDEN", encoding="utf-8")
        (docs_dir / "binary.txt").write_bytes(b"abc\x00SHOULD_NOT_INDEX_BINARY")
        (docs_dir / "huge.md").write_text("HUGE_TOKEN " * 60000, encoding="utf-8")  # > 512 KiB

        # Symlink escaping workspace (must be skipped)
        outside = self.root / "outside_secret.md"
        outside.write_text("OUTSIDE_SYMLINK_SECRET", encoding="utf-8")
        os.symlink(outside, docs_dir / "escape.md")

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def _make_index(self, *, with_dbs: bool = False, force_fts_mode: str | None = None) -> local_index.LocalSearchIndex:
        if with_dbs:
            _create_hub_db(self.hub_db)
            _create_pack_db(self.pack_db)
        return local_index.LocalSearchIndex(
            self.ws,
            cache_dir=self.cache_dir,
            hub_db=self.hub_db,
            pack_db=self.pack_db,
            force_fts_mode=force_fts_mode,
        )

    def test_cache_isolation_and_no_db_side_effects(self) -> None:
        idx = self._make_index(with_dbs=False)
        res = idx.sync(force=True)
        self.assertTrue(res["ok"])
        self.assertFalse(res["partial"])
        self.assertTrue((self.cache_dir / "local-index.db").is_file())
        self.assertEqual(list(self.ws.rglob("*.db")), [])
        self.assertFalse(self.hub_db.exists())
        self.assertFalse(self.pack_db.exists())

    def test_cjk_trigram_short_word_metacharacters_and_query_caps(self) -> None:
        idx = self._make_index(with_dbs=True)
        idx.sync(force=True)

        r3 = idx.search("单一真相源")
        self.assertTrue(r3["ok"])
        if idx.fts_mode == "trigram":
            self.assertEqual(r3["engine"], "fts5_trigram")
        self.assertGreaterEqual(len(r3["items"]), 2)
        for item in r3["items"]:
            self.assertTrue(item["highlights"])
            s, e = item["highlights"][0]
            self.assertEqual(item["snippet"][s:e], "单一真相源")

        # 2-char Chinese query uses LIKE fallback
        r2 = idx.search("只读")
        self.assertTrue(r2["ok"])
        self.assertEqual(r2["engine"], "like_fallback")
        rel_paths = {it["rel_path"] for it in r2["items"]}
        self.assertIn("MEMORY.md", rel_paths)

        # last_renamed_title is searchable in session_meta body
        r_renamed = idx.search("重命名别名标签", scope="sessions")
        self.assertEqual(len(r_renamed["items"]), 1)

        # Multi-term AND
        rm = idx.search("Diff mtime_ns")
        self.assertTrue(rm["ok"])
        self.assertEqual(len(rm["items"]), 1)
        self.assertEqual(rm["items"][0]["role_id"], "研发评审员")

        # Special FTS5/LIKE syntax chars and huge token-count query must never crash
        huge_query = " ".join(f"t{i}" for i in range(1500))
        for nasty in ['"OR NOT *', "(test) : -", "100%_\\test", "   ", huge_query]:
            rn = idx.search(nasty)
            self.assertTrue(rn["ok"], f"Query failed: {nasty[:30]!r}")

        # Invalid limit / query types (including inf, NUL byte, lone surrogate) rejected cleanly
        self.assertFalse(idx.search("只读", limit="abc")["ok"])
        self.assertFalse(idx.search("只读", limit=True)["ok"])
        self.assertFalse(idx.search("只读", limit=float("inf"))["ok"])
        self.assertFalse(idx.search("\x00\x00\x00")["ok"])
        self.assertFalse(idx.search("bad \ud800")["ok"])
        self.assertFalse(idx.search(123)["ok"])  # type: ignore[arg-type]

    def test_unicode_expanding_lowercase_snippet_highlights(self) -> None:
        (self.ws / "01_Docs" / "istanbul.md").write_text(
            "Hello İstanbul 只读 barbaz\n电阻 10Ω Über Москва\n",
            encoding="utf-8",
        )
        idx = self._make_index(with_dbs=False)
        idx.sync(force=True)
        res = idx.search("barbaz", auto_sync=False)
        self.assertEqual(len(res["items"]), 1)
        item = res["items"][0]
        self.assertEqual(item["highlights"], [[18, 24]])
        s, e = item["highlights"][0]
        self.assertEqual(item["snippet"][s:e], "barbaz")

        # Non-ASCII uppercase in LIKE fallback (short query & mixed short+long query & fts_mode=none)
        self.assertEqual(len(idx.search("Ω", auto_sync=False)["items"]), 1)
        self.assertEqual(len(idx.search("只读 İstanbul", auto_sync=False)["items"]), 1)
        idx_none = local_index.LocalSearchIndex(
            self.ws,
            cache_dir=self.root / "cache-unicode-none",
            hub_db=self.hub_db,
            pack_db=self.pack_db,
            force_fts_mode="none",
        )
        idx_none.sync(force=True)
        self.assertEqual(len(idx_none.search("Über", auto_sync=False)["items"]), 1)
        self.assertEqual(len(idx_none.search("über", auto_sync=False)["items"]), 1)
        self.assertEqual(len(idx_none.search("Москва", auto_sync=False)["items"]), 1)

    def test_fallback_mode_none_and_invalid_fts_mode(self) -> None:
        with self.assertRaises(ValueError):
            self._make_index(force_fts_mode="invalid'; DROP TABLE docs;--")

        cache_sub = self.root / "cache-none"
        idx = local_index.LocalSearchIndex(
            self.ws,
            cache_dir=cache_sub,
            hub_db=self.hub_db,
            pack_db=self.pack_db,
            force_fts_mode="none",
        )
        idx.sync(force=True)
        res = idx.search("单一真相源")
        self.assertTrue(res["ok"])
        self.assertEqual(res["engine"], "like_fallback")
        self.assertEqual(len(res["items"]), 1)
        self.assertEqual(res["items"][0]["role_id"], "研发评审员")

    def test_scope_classification_internal_symlink_and_security_filters(self) -> None:
        idx = self._make_index(with_dbs=True)
        idx.sync(force=True)

        # Partner root MEMORY.md stays memory/partner/readonly despite 01_Docs/z_alias.md symlink
        mem = idx.search("保持只读", scope="memory")
        self.assertEqual(len(mem["items"]), 1)
        self.assertEqual(mem["items"][0]["rel_path"], "MEMORY.md")
        self.assertEqual(mem["items"][0]["role_id"], "partner")
        self.assertTrue(mem["items"][0]["readonly"])
        self.assertTrue(os.path.isabs(mem["items"][0]["abs_path"]))
        self.assertEqual(idx.search("保持只读", scope="docs")["items"], [])

        # 06_Agents/_机制/MEMORY.md classified as docs (not role_id="_机制")
        mech = idx.search("MECHANISM_DOC_MARKER")
        self.assertEqual(len(mech["items"]), 1)
        self.assertEqual(mech["items"][0]["scope"], "docs")
        self.assertIsNone(mech["items"][0]["role_id"])

        # Nested role memory & WISH.md classified as memory
        nested = idx.search("避免套话", scope="memory")
        self.assertEqual(len(nested["items"]), 1)
        self.assertEqual(nested["items"][0]["role_id"], "写稿助手")
        self.assertFalse(nested["items"][0]["readonly"])

        wish = idx.search("中文子串", scope="memory")
        self.assertEqual(len(wish["items"]), 1)
        self.assertEqual(wish["items"][0]["rel_path"], "06_Agents/研发评审员/WISH.md")

        # Skipped artifacts must never appear
        for secret in (
            "SHOULD_NOT_INDEX_GIT",
            "SHOULD_NOT_INDEX_NODE_MODULES",
            "SHOULD_NOT_INDEX_HIDDEN",
            "SHOULD_NOT_INDEX_BINARY",
            "HUGE_TOKEN",
            "OUTSIDE_SYMLINK_SECRET",
        ):
            r = idx.search(secret)
            self.assertEqual(r["items"], [], f"Leaked skipped content: {secret}")

        self.assertFalse(idx.search("只读", scope="invalid")["ok"])

    def test_uri_special_chars_pre_migration_hub_and_transient_db_preservation(self) -> None:
        # Path containing '#', '?', '%20', and spaces must open strictly read-only without creating files
        tricky_dir = self.root / "dir #hash ?q %20 space"
        tricky_hub = tricky_dir / "hub.db"
        tricky_pack = tricky_dir / "pack.db"
        _create_hub_db(tricky_hub, legacy_schema=True)
        _create_pack_db(tricky_pack)

        idx = local_index.LocalSearchIndex(
            self.ws,
            cache_dir=self.root / "cache-tricky",
            hub_db=tricky_hub,
            pack_db=tricky_pack,
        )
        res = idx.sync(force=True)
        self.assertTrue(res["ok"])
        self.assertFalse(res["partial"])
        # No spurious truncated file created before '#'
        self.assertFalse((self.root / "dir ").exists())
        # Legacy hub.db without last_renamed_title still indexed cleanly
        self.assertEqual(len(idx.search("旧版迁移前会话主题", scope="sessions")["items"]), 1)
        self.assertEqual(len(idx.search("机制下沉拍板记录", scope="sessions")["items"]), 1)

        # Simulate transient corrupt/unreadable pack.db:
        # existing pack:* rows are preserved, while hub's stale duplicate note-shared does NOT flood back
        tricky_pack.write_bytes(b"NOT_A_VALID_SQLITE_HEADER")
        partial_res = idx.sync(force=False, max_age_sec=0.0)
        self.assertTrue(partial_res["ok"])
        self.assertTrue(partial_res["partial"])
        self.assertEqual(len(idx.search("机制下沉拍板记录", scope="sessions", auto_sync=False)["items"]), 1)
        self.assertEqual(idx.search("旧版 hub 便签内容", scope="sessions", auto_sync=False)["items"], [])

        # Restore pack.db and break hub.db via broken symlink -> hub:* preserved while pack:* succeeds
        tricky_pack.unlink()
        _create_pack_db(tricky_pack)
        tricky_hub.unlink()
        os.symlink(tricky_dir / "missing_target.db", tricky_hub)
        partial_hub = idx.sync(force=False, max_age_sec=0.0)
        self.assertTrue(partial_hub["ok"])
        self.assertTrue(partial_hub["partial"])
        self.assertEqual(len(idx.search("旧版迁移前会话主题", scope="sessions", auto_sync=False)["items"]), 1)
        self.assertEqual(len(idx.search("机制下沉拍板记录", scope="sessions", auto_sync=False)["items"]), 1)

    def test_millisecond_timestamps_and_workspace_config_resolution(self) -> None:
        # Millisecond timestamp in pack.db must normalize cleanly without SQLite int64 overflow
        _create_pack_db(self.pack_db)
        conn = sqlite3.connect(str(self.pack_db))
        try:
            conn.execute(
                "INSERT INTO notes VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                ("note-ms", "毫秒时间戳测试条目 MS_TIMESTAMP_OK", "测试", 0, "active", "", "ui", "antigravity", 1765949953000, 1765949953000),
            )
            conn.commit()
        finally:
            conn.close()

        idx = self._make_index(with_dbs=False)
        res = idx.sync(force=True)
        self.assertTrue(res["ok"])
        hit = idx.search("MS_TIMESTAMP_OK", scope="sessions", auto_sync=False)["items"]
        self.assertEqual(len(hit), 1)
        self.assertLessEqual(hit[0]["mtime_ns"], local_index.MAX_SQLITE_INT64)

        # resolve_workspace reads HARNESS_STUDIO_HOME/config.json and cache_db_path("") ignores empty string
        fake_home = self.root / "studio-home"
        fake_home.mkdir()
        (fake_home / "config.json").write_text(f'{{"workspaceDir": "{self.ws}"}}', encoding="utf-8")
        old_home = os.environ.get("HARNESS_STUDIO_HOME")
        os.environ["HARNESS_STUDIO_HOME"] = str(fake_home)
        try:
            self.assertEqual(local_index.resolve_workspace(), self.ws.resolve())
            cdb = local_index.cache_db_path("")
            self.assertEqual(cdb, fake_home / "cache" / "local-index.db")
            self.assertEqual(os.stat(cdb.parent).st_mode & 0o777, 0o700)
        finally:
            if old_home is None:
                os.environ.pop("HARNESS_STUDIO_HOME", None)
            else:
                os.environ["HARNESS_STUDIO_HOME"] = old_home

    def test_sessions_aggregation_and_note_deduplication(self) -> None:
        # 1. When pack.db is present (Mind Pack active), pack.db is authoritative for notes:
        #    deleted migrated notes in pack.db NEVER resurrect from stale hub.db copies.
        idx = self._make_index(with_dbs=True)
        idx.sync(force=True)

        shared_new = idx.search("机制下沉拍板记录", scope="sessions")
        self.assertEqual(len(shared_new["items"]), 1)
        self.assertEqual(shared_new["items"][0]["record_kind"], "note")
        self.assertIsNone(shared_new["items"][0]["abs_path"])
        self.assertTrue(shared_new["items"][0]["readonly"])
        self.assertIn("pack.db", shared_new["items"][0]["rel_path"])

        self.assertEqual(idx.search("旧版 hub 便签内容", scope="sessions")["items"], [])
        self.assertEqual(idx.search("仅存在于 hub.db", scope="sessions")["items"], [])
        self.assertEqual(len(idx.search("cdp-core.cjs", scope="sessions")["items"]), 1)
        self.assertEqual(len(idx.search("403 只读保护", scope="sessions")["items"]), 1)

        # Delete the migrated note in pack.db -> must vanish permanently (not reappear as hub:note:*)
        pconn = sqlite3.connect(str(self.pack_db))
        pconn.execute("DELETE FROM notes WHERE id = 'note-shared'")
        pconn.commit()
        pconn.close()
        idx.sync(force=True)
        self.assertEqual(idx.search("机制下沉拍板记录", scope="sessions", auto_sync=False)["items"], [])
        self.assertEqual(idx.search("旧版 hub 便签内容", scope="sessions", auto_sync=False)["items"], [])

        # 2. When pack.db does NOT exist (legacy user without Mind Pack), hub.db notes ARE indexed
        legacy_idx = local_index.LocalSearchIndex(
            self.ws,
            cache_dir=self.root / "cache-legacy-only",
            hub_db=self.hub_db,
            pack_db=self.root / "no-pack.db",
        )
        legacy_idx.sync(force=True)
        self.assertEqual(len(legacy_idx.search("仅存在于 hub.db", scope="sessions", auto_sync=False)["items"]), 1)
        self.assertEqual(len(legacy_idx.search("旧版 hub 便签内容", scope="sessions", auto_sync=False)["items"]), 1)

    def test_concurrent_sync_serialized_prevents_stale_overwrite(self) -> None:
        import threading
        from unittest import mock

        idx1 = self._make_index(with_dbs=False)
        idx2 = self._make_index(with_dbs=False)
        doc = self.ws / "01_Docs" / "security.md"
        doc.write_text("# 并发基线\n- OLD_CONCURRENT_TOKEN\n", encoding="utf-8")
        idx1.sync(force=True)

        entered = threading.Event()
        release = threading.Event()
        orig_read = local_index._read_regular_file_readonly
        paused_once = False
        order: list[str] = []

        def slow_read(path: Path, **kwargs: Any) -> dict[str, Any]:
            nonlocal paused_once
            res = orig_read(path, **kwargs)
            if not paused_once and path.name == "security.md":
                paused_once = True
                # t1 has already read OLD_CONCURRENT_TOKEN into memory
                entered.set()
                release.wait(timeout=5.0)
            return res

        t1_err: list[BaseException] = []
        t2_err: list[BaseException] = []

        def run_first() -> None:
            try:
                idx1.sync(force=True)
                order.append("t1_done")
            except BaseException as exc:  # pragma: no cover
                t1_err.append(exc)

        def run_second() -> None:
            try:
                entered.wait(timeout=5.0)
                doc.write_text("# 并发更新\n- CONCURRENT_NEWER_EDIT\n", encoding="utf-8")
                idx2.sync(force=True)
                order.append("t2_done")
            except BaseException as exc:  # pragma: no cover
                t2_err.append(exc)

        with mock.patch.object(local_index, "_read_regular_file_readonly", side_effect=slow_read):
            t1 = threading.Thread(target=run_first)
            t2 = threading.Thread(target=run_second)
            t1.start()
            t2.start()
            self.assertTrue(entered.wait(timeout=5.0))
            time.sleep(0.05)
            release.set()
            t1.join(timeout=10.0)
            t2.join(timeout=10.0)

        self.assertEqual(t1_err, [])
        self.assertEqual(t2_err, [])
        self.assertEqual(order, ["t1_done", "t2_done"])
        # Because _db_write_lock serializes snapshot -> commit, t2 runs after t1 and wins cleanly
        self.assertEqual(len(idx1.search("CONCURRENT_NEWER_EDIT", auto_sync=False)["items"]), 1)
        self.assertEqual(idx1.search("OLD_CONCURRENT_TOKEN", auto_sync=False)["items"], [])

    def test_incremental_sync_update_and_delete(self) -> None:
        idx = self._make_index(with_dbs=False)
        for _ in range(10):
            first = idx.sync(force=True)
            self.assertGreater(first["upserted"], 0)
            skipped = idx.sync(force=False, max_age_sec=60.0)
            self.assertTrue(skipped["skipped"])

        noop = idx.sync(force=False, max_age_sec=0.0)
        self.assertFalse(noop["skipped"])
        self.assertEqual(noop["upserted"], 0)
        self.assertGreater(noop["unchanged"], 0)

        sec_file = self.ws / "01_Docs" / "security.md"
        sec_file.write_text("# 安全文档\n- 新增关键字：零信任门禁令牌\n", encoding="utf-8")
        upd = idx.sync(force=False, max_age_sec=0.0)
        self.assertEqual(upd["upserted"], 1)
        self.assertEqual(len(idx.search("零信任门禁令牌", auto_sync=False)["items"]), 1)

        sec_file.unlink()
        rem = idx.sync(force=False, max_age_sec=0.0)
        self.assertEqual(rem["deleted"], 1)
        self.assertEqual(idx.search("零信任门禁令牌", auto_sync=False)["items"], [])

    def test_workspace_namespace_isolation(self) -> None:
        ws2 = self.root / "workspace_b"
        ws2.mkdir()
        (ws2 / "notes.md").write_text("# 独立工作区\n- 专属密语：ALPHA_WORKSPACE_B\n", encoding="utf-8")

        idx_a = self._make_index(with_dbs=False)
        idx_b = local_index.LocalSearchIndex(
            ws2,
            cache_dir=self.cache_dir,
            hub_db=self.hub_db,
            pack_db=self.pack_db,
        )
        idx_a.sync(force=True)
        idx_b.sync(force=True)

        self.assertEqual(idx_a.search("ALPHA_WORKSPACE_B", auto_sync=False)["items"], [])
        self.assertEqual(len(idx_b.search("ALPHA_WORKSPACE_B", auto_sync=False)["items"]), 1)
        self.assertEqual(idx_b.search("单一真相源", auto_sync=False)["items"], [])


class TestMemoryHealthAndDiff(unittest.TestCase):
    def test_analyze_memory_health_duplicates_stale_fences_and_dates(self) -> None:
        sample = "\ufeff" + "\n".join([
            "# 长期记忆 · 研发评审员",
            "- 发现两份以上重复实现逻辑时，先抽取公共模块收口单一真相源，再统一修复与补测。",
            "- 发现两份以上重复实现逻辑时，先抽取公共模块收口单一真相源，再做修复与回归测试。",
            "- 短词",
            "- 短词",
            "---",
            "```markdown",
            "- 2025-01-01 代码示例里的重复条目不应被误报。",
            "- 2025-01-01 代码示例里的重复条目不应被误报。",
            "```",
            "```inline_cmd``` 单行反引号不应锁死代码块状态。",
            "## 历史备忘（2026-10-12）",
            "- 2026-08-01 规则（2026-12-15 已复核）不应误报过期。",
            "- 2026-02-30 无效日期后跟真实 2026/10/01 应识别为过期。",
            "- 2026年12月10日 最新通过门禁结论。",
        ])
        rep = local_index.analyze_memory_health(sample, today=date(2026, 12, 17))
        self.assertTrue(rep["ok"])
        self.assertFalse(rep["over_limit"])
        self.assertFalse(rep["healthy"])
        self.assertEqual(len(rep["duplicates"]), 1)
        dup = rep["duplicates"][0]
        self.assertEqual((dup["line_a"], dup["line_b"]), (2, 3))
        self.assertGreaterEqual(dup["similarity"], 0.72)

        # Only 2026-10-12 and 2026-10-01 flagged stale (fence, reviewed 2026-12-15, and 2026-12-10 ignored)
        stale_dates = [s["date"] for s in rep["stale"]]
        self.assertEqual(stale_dates, ["2026-10-12", "2026-10-01"])

    def test_analyze_memory_health_bounded_on_bloated_input_and_file_caps(self) -> None:
        lines = [f"- 重复条目模板内容编号与说明文档第 {i % 3} 组保持一致结构" for i in range(1200)]
        t0 = time.perf_counter()
        rep = local_index.analyze_memory_health("\n".join(lines), today=date(2026, 12, 17))
        elapsed = time.perf_counter() - t0
        self.assertTrue(rep["ok"])
        self.assertTrue(rep["over_limit"])
        self.assertTrue(rep["duplicates_truncated"])
        self.assertLessEqual(len(rep["duplicates"]), local_index.MAX_DUPLICATE_PAIRS)
        self.assertLess(elapsed, 2.0)

        with tempfile.TemporaryDirectory() as tmp:
            tdir = Path(tmp)
            big_path = tdir / "BIG.md"
            big_path.write_text("A" * (local_index.MAX_FILE_BYTES + 10), encoding="utf-8")
            frep = local_index.analyze_memory_file(big_path)
            self.assertFalse(frep["ok"])
            self.assertTrue(frep["over_limit"])

            # Symlink, directory, missing, binary, invalid limit/surrogate checks
            target = tdir / "real.md"
            target.write_bytes(b"\xef\xbb\xbf# BOM\n- \xe6\xb5\x8b\xe8\xaf\x95\n")
            bom_rep = local_index.analyze_memory_file(target)
            self.assertTrue(bom_rep["ok"])
            self.assertEqual(bom_rep["size_bytes"], target.stat().st_size)

            sym = tdir / "sym.md"
            os.symlink(target, sym)
            srep = local_index.analyze_memory_file(sym)
            self.assertFalse(srep["ok"])
            self.assertTrue(srep["readonly"])

            drep = local_index.analyze_memory_file(tdir)
            self.assertFalse(drep["ok"])
            self.assertTrue(drep["exists"])

            mrep = local_index.analyze_memory_file(tdir / "missing.md")
            self.assertFalse(mrep["ok"])
            self.assertFalse(mrep["exists"])

            bin_p = tdir / "bin.md"
            bin_p.write_bytes(b"\x00\x01\x02")
            self.assertFalse(local_index.analyze_memory_file(bin_p)["ok"])

            self.assertFalse(local_index.analyze_memory_health("hi", limit_bytes=0)["ok"])
            self.assertFalse(local_index.analyze_memory_health("bad \ud800")["ok"])

    def test_preview_unified_diff_preserves_dash_plus_and_trailing_newline(self) -> None:
        # Lines starting with '-- ' and '++ ' must NEVER be dropped as diff headers
        res_flags = local_index.preview_unified_diff("-- old flag\nkeep\n", "++ new flag\nkeep\n")
        self.assertTrue(res_flags["ok"])
        self.assertTrue(res_flags["changed"])
        self.assertEqual(res_flags["added"], 1)
        self.assertEqual(res_flags["removed"], 1)
        types_texts = [(row["type"], row["text"]) for row in res_flags["lines"]]
        self.assertIn(("del", "-- old flag"), types_texts)
        self.assertIn(("add", "++ new flag"), types_texts)

        # Trailing newline change in both directions must produce clean non-merged unified_diff
        res_nl = local_index.preview_unified_diff("# Title\n- item\n", "# Title\n- item")
        self.assertTrue(res_nl["ok"])
        self.assertTrue(res_nl["changed"])
        self.assertEqual(res_nl["added"], 1)
        self.assertEqual(res_nl["removed"], 1)
        self.assertTrue(res_nl["unified_diff"].startswith("--- a/MEMORY.md\n+++ b/MEMORY.md\n@@ "))

        res_nl_rev = local_index.preview_unified_diff("# Title\n- item", "# Title\n- item\n")
        self.assertTrue(res_nl_rev["ok"])
        self.assertTrue(res_nl_rev["changed"])
        self.assertIn("-- item\n+- item", res_nl_rev["unified_diff"])
        self.assertNotIn("-- item+- item", res_nl_rev["unified_diff"])
        self.assertFalse(local_index.preview_unified_diff("a", "b", context_lines=float("inf"))["ok"])

    def test_preview_file_diff_side_effect_free_and_security_guards(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "MEMORY.md"
            orig = "# 记忆\n- 规则 A\n- 规则 B\n"
            p.write_text(orig, encoding="utf-8")
            orig_mtime = p.stat().st_mtime_ns

            draft = "# 记忆\n- 规则 A（更新）\n- 规则 B\n- 规则 C\n"
            res = local_index.preview_file_diff(p, draft, rel_path="MEMORY.md")
            self.assertTrue(res["ok"])
            self.assertTrue(res["changed"])
            self.assertFalse(res["is_new_file"])
            self.assertEqual(res["mtime_ns"], orig_mtime)
            self.assertEqual(res["added"], 2)
            self.assertEqual(res["removed"], 1)
            self.assertEqual(p.read_text(encoding="utf-8"), orig)

            # Readonly, symlink, hardlink, and invalid types rejected cleanly
            self.assertTrue(local_index.preview_file_diff(p, draft, readonly=True)["readonly"])

            link = Path(tmp) / "link.md"
            os.symlink(p, link)
            self.assertTrue(local_index.preview_file_diff(link, draft)["readonly"])

            hard = Path(tmp) / "hard.md"
            os.link(p, hard)
            self.assertTrue(local_index.preview_file_diff(hard, draft)["readonly"])
            hard.unlink()

            self.assertFalse(local_index.preview_file_diff(p, 123)["ok"])
            self.assertFalse(local_index.preview_file_diff(p, "bad \ud800")["ok"])
            self.assertFalse(local_index.preview_file_diff(p, "A" * (local_index.MAX_FILE_BYTES + 1))["ok"])
            self.assertFalse(local_index.preview_file_diff(p, draft, context_lines="bad")["ok"])
            # NotADirectoryError (file used as parent dir) must return ok=False, NOT is_new_file=True
            enotdir = local_index.preview_file_diff(p / "child.md", draft)
            self.assertFalse(enotdir["ok"])
            self.assertNotIn("is_new_file", enotdir)

            # PermissionError on parent directory must return ok=False, NOT is_new_file=True
            if os.geteuid() != 0:
                locked = Path(tmp) / "locked"
                locked.mkdir()
                secret_file = locked / "a.md"
                secret_file.write_text("existing\n", encoding="utf-8")
                locked.chmod(0o000)
                try:
                    lres = local_index.preview_file_diff(secret_file, "new\n")
                    self.assertFalse(lres["ok"])
                    self.assertNotIn("is_new_file", lres)
                finally:
                    locked.chmod(0o700)

            # Non-existent file supported as new file preview
            new_p = Path(tmp) / "WISH.md"
            nres = local_index.preview_file_diff(new_p, "# 愿望\n- 新条目\n")
            self.assertTrue(nres["ok"])
            self.assertTrue(nres["is_new_file"])
            self.assertEqual(nres["mtime_ns"], 0)
            self.assertFalse(new_p.exists())

            # CRLF file with normalize_eol=True compares logically without false full-file diffs
            crlf_p = Path(tmp) / "CRLF.md"
            crlf_p.write_bytes(b"# Title\r\n- line 1\r\n- line 2\r\n")
            no_chg = local_index.preview_file_diff(crlf_p, "# Title\n- line 1\n- line 2\n", normalize_eol=True)
            self.assertTrue(no_chg["ok"])
            self.assertFalse(no_chg["changed"])
            one_add = local_index.preview_file_diff(
                crlf_p, "# Title\n- line 1\n- line 2\n- line 3\n", normalize_eol=True
            )
            self.assertTrue(one_add["ok"])
            self.assertTrue(one_add["changed"])
            self.assertEqual(one_add["added"], 1)
            self.assertEqual(one_add["removed"], 0)

            # Binary NUL byte past 8 KiB must still be rejected
            nul_tail = Path(tmp) / "nul_tail.md"
            nul_tail.write_bytes((b"a" * 9000) + b"\x00tail")
            nt_res = local_index.preview_file_diff(nul_tail, "clean\n")
            self.assertFalse(nt_res["ok"])

    def test_corrupt_cache_self_healing_and_non_utf8_paths(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            ws = root / "ws"
            ws.mkdir()
            cache = root / "cache"
            cache.mkdir()
            (ws / "guide.md").write_text("# 指南\n- 自愈测试关键字：PHOENIX_CACHE_OK\n", encoding="utf-8")

            # 1. Corrupt non-SQLite header in local-index.db -> auto-rebuilt on init/search
            db_file = cache / "local-index.db"
            db_file.write_bytes(b"NOT_A_VALID_SQLITE_HEADER_1234567890" * 10)
            idx = local_index.LocalSearchIndex(ws, cache_dir=cache)
            res = idx.search("PHOENIX_CACHE_OK")
            self.assertTrue(res["ok"])
            self.assertEqual(len(res["items"]), 1)

            # 2. Corrupt file mid-lifecycle after __init__ -> search/sync self-heals
            db_file.write_bytes(b"\xff\xfeCORRUPTED_MID_SESSION" * 100)
            res2 = idx.search("PHOENIX_CACHE_OK", auto_sync=True)
            self.assertTrue(res2["ok"])
            self.assertEqual(len(res2["items"]), 1)

            # 2b. Healthy DB skips unlink when check_intact_first=True
            from unittest import mock

            with mock.patch.object(idx, "_unlink_cache_files") as mock_unlink:
                with idx._db_write_lock():
                    idx._reset_corrupt_cache(check_intact_first=True)
            mock_unlink.assert_not_called()

            # 2c. FTS5 logical corruption (quick_check='ok', including empty averages record block=X'') still self-heals
            if idx.fts_mode == "trigram":
                for corrupt_blob in ("X'ff'", "X''"):
                    raw_conn = sqlite3.connect(str(db_file))
                    raw_conn.execute(f"UPDATE docs_fts_data SET block = {corrupt_blob} WHERE id = 1")
                    raw_conn.commit()
                    raw_conn.close()
                    res3 = idx.search("PHOENIX_CACHE_OK", auto_sync=True)
                    self.assertTrue(res3["ok"])
                    self.assertEqual(len(res3["items"]), 1)

            # 3. Non-UTF-8 (surrogateescape) path filtered out cleanly in _iter_workspace_files

            fake_walk = [
                (str(ws), ["bad\udcffdir"], ["guide.md", "bad\udcff.md"]),
            ]
            with mock.patch("os.walk", return_value=fake_walk):
                yielded = list(local_index._iter_workspace_files(ws))
            self.assertEqual([p.name for p in yielded], ["guide.md"])

            # 4. Two different workspaces sharing local-index.db use the SAME DB-level lock file
            ws2 = root / "ws2"
            ws2.mkdir()
            (ws2 / "b.md").write_text("# WS2\n- SECOND_WS_TOKEN\n", encoding="utf-8")
            idx2 = local_index.LocalSearchIndex(ws2, cache_dir=cache)
            self.assertEqual(idx.db_lock_file, idx2.db_lock_file)
            self.assertEqual(idx.db_lock_file.name, "local-index.db.lock")

            # 5. Windows msvcrt lock path: locks byte 0 without writing before lock and retries contention
            import errno as errno_mod
            import types

            calls: list[int] = []

            def flaky_locking(fd: int, mode: int, nbytes: int) -> None:
                calls.append(mode)
                if mode == 1 and len(calls) < 3:
                    raise OSError(errno_mod.EACCES, "contended")

            fake_msvcrt = types.SimpleNamespace(LK_LOCK=1, LK_UNLCK=2, locking=flaky_locking)
            with mock.patch.object(local_index, "fcntl", None), \
                 mock.patch.object(local_index, "msvcrt", fake_msvcrt), \
                 mock.patch("os.write") as mock_write:
                with idx._db_write_lock(timeout_sec=5.0):
                    pass
            self.assertEqual(calls, [1, 1, 1, 2])
            mock_write.assert_not_called()


if __name__ == "__main__":
    unittest.main()
