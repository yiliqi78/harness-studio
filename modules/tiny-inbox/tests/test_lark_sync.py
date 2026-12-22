#!/usr/bin/env python3
"""Tiny Inbox 飞书采集机制离线单元测试（零真实飞书 API 调用）。

覆盖验证：
1. 短时超过 50 条消息的固定窗口升序分页与写库成功才推进游标；
2. 数据库写入失败绝不推进游标或断点；
3. 断线重启续翻断点与 page_token 过期安全回退；
4. 空群正常推进游标；
5. 私聊批量查 P2P chat_id 缓存、老库预热与冷却复用；
6. 白名单批量搜近期变化只拉有动静会话，搜索漏条由每小时核对兜底；
7. 长连接重复事件去重与核对重叠去重 + 姓名回填；
8. 一条消息只回复一次 + 外部已有机器人进程共存兼容；
9. 月额度错误 99991403 立即熔断停止空重试并保留进度；
10. 手动同步与后台定时共用同一把排他锁；
11. 默认配置、老用户升级兼容与主循环调度节拍。
"""

from __future__ import annotations

import json
import sqlite3
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from typing import Any
from unittest import mock

REPO_ROOT = Path(__file__).resolve().parents[1]
CORE_DIR = REPO_ROOT / "core"
if str(CORE_DIR) not in sys.path:
    sys.path.insert(0, str(CORE_DIR))

import agent_inbox  # noqa: E402
import feishu_watcher  # noqa: E402
import inbox_profile  # noqa: E402
import inbox_store  # noqa: E402


def _make_raw_msg(
    mid: str,
    chat_id: str,
    ts: int,
    sender_id: str = "ou_alice",
    sender_name: str = "爱丽丝",
    content: str = "你好",
    sender_type: str = "user",
    msg_type: str = "text",
) -> dict[str, Any]:
    return {
        "message_id": mid,
        "chat_id": chat_id,
        "msg_type": msg_type,
        "create_time": agent_inbox._fmt_iso_ts(ts),
        "content": content,
        "sender": {
            "id": sender_id,
            "name": sender_name,
            "sender_type": sender_type,
        },
        "deleted": False,
        "message_app_link": f"https://applink.feishu.cn/client/chat/open?openChatId={chat_id}",
    }


class BaseInboxTestCase(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory(prefix="tiny-inbox-test-")
        self.tmp_dir = Path(self._tmp.name)
        self.inbox_dir = self.tmp_dir / ".agent-inbox"
        self.inbox_dir.mkdir(parents=True, exist_ok=True)
        self.workspace_dir = self.tmp_dir / "workspace"
        self.workspace_dir.mkdir(parents=True, exist_ok=True)

        self.config_path = self.inbox_dir / "config.json"
        self.state_path = self.inbox_dir / "state.json"
        self.jsonl_path = self.inbox_dir / "inbox.jsonl"
        self.db_path = self.inbox_dir / "inbox.db"
        self.lock_path = self.inbox_dir / ".lock"
        self.sync_lock_path = self.inbox_dir / ".lark_sync.lock"
        self.watcher_lock_path = self.inbox_dir / "watcher.lock"
        self.watcher_state_path = self.inbox_dir / "watcher_state.json"
        self.watcher_log_path = self.inbox_dir / "watcher.log"
        self.rules_path = self.inbox_dir / "rules.json"
        self.contacts_path = self.inbox_dir / "contacts.json"
        self.todo_path = self.workspace_dir / "inbox-todos.md"

        self.cfg: dict[str, Any] = {
            "lark": {
                "enabled": True,
                "bin": "lark-cli",
                "event_ws_enabled": True,
                "watcher_enabled": True,
                "external_bot_mode": "auto",
                "change_poll_interval_sec": 180,
                "reconcile_interval_sec": 3600,
                "overlap_sec": 120,
                "initial_lookback_sec": 3600,
                "page_size": 50,
                "self_open_id": "ou_owner",
                "self_bot_ids": ["cli_bot", "ou_bot"],
                "users": [
                    {"name": "测试成员", "open_id": "ou_member_demo"},
                    {"name": "三亿", "open_id": "ou_sanyi"},
                ],
                "chats": [
                    {"name": "产品群", "chat_id": "oc_group_1"},
                    {"name": "空群", "chat_id": "oc_empty"},
                ],
            },
            "profile": {
                "owner_name": "主人",
                "assistant_name": "小念",
                "owner_mention_names": ["主人", "Tiny"],
                "workspace_root": str(self.workspace_dir),
                "todo_staging_file": "inbox-todos.md",
            },
        }
        self.config_path.write_text(json.dumps(self.cfg, ensure_ascii=False, indent=2), encoding="utf-8")

        self.patches = [
            mock.patch.object(inbox_profile, "DATA_DIR", self.inbox_dir),
            mock.patch.object(inbox_profile, "CONFIG_PATH", self.config_path),
            mock.patch.object(inbox_profile, "RULES_PATH", self.rules_path),
            mock.patch.object(inbox_profile, "CONTACTS_PATH", self.contacts_path),
            mock.patch.object(inbox_store, "INBOX_DIR", self.inbox_dir),
            mock.patch.object(inbox_store, "DB_PATH", self.db_path),
            mock.patch.object(inbox_store, "LEGACY_JSONL_PATH", self.jsonl_path),
            mock.patch.object(agent_inbox, "INBOX_DIR", self.inbox_dir),
            mock.patch.object(agent_inbox, "CONFIG_PATH", self.config_path),
            mock.patch.object(agent_inbox, "INBOX_PATH", self.jsonl_path),
            mock.patch.object(agent_inbox, "STATE_PATH", self.state_path),
            mock.patch.object(agent_inbox, "LOCK_PATH", self.lock_path),
            mock.patch.object(agent_inbox, "SYNC_LOCK_PATH", self.sync_lock_path),
            mock.patch.object(agent_inbox.inbox_api, "ping_running_api", lambda *_a, **_kw: None),
            mock.patch.object(feishu_watcher, "INBOX_DIR", self.inbox_dir),
            mock.patch.object(feishu_watcher, "INBOX_PATH", self.jsonl_path),
            mock.patch.object(feishu_watcher, "INBOX_LOCK_PATH", self.lock_path),
            mock.patch.object(feishu_watcher, "WATCHER_LOCK_PATH", self.watcher_lock_path),
            mock.patch.object(feishu_watcher, "WATCHER_STATE_PATH", self.watcher_state_path),
            mock.patch.object(feishu_watcher, "WATCHER_LOG_PATH", self.watcher_log_path),
            mock.patch.object(feishu_watcher, "RULES_CONFIG_PATH", self.rules_path),
            mock.patch.object(feishu_watcher, "STAGING_TODO_PATH", self.todo_path),
            mock.patch.object(feishu_watcher, "PROFILE", inbox_profile.profile()),
            mock.patch.object(feishu_watcher.inbox_api, "ping_running_api", lambda *_a, **_kw: None),
        ]
        for p in self.patches:
            p.start()

        with agent_inbox._WS_DEDUP_LOCK:
            agent_inbox._WS_RECENT_MIDS.clear()
        inbox_store.init_db()

    def tearDown(self) -> None:
        for p in reversed(self.patches):
            p.stop()
        self._tmp.cleanup()

    def _read_state(self) -> dict[str, Any]:
        return json.loads(self.state_path.read_text(encoding="utf-8"))

    def _count_db_messages(self, chat_id: str | None = None) -> int:
        conn = inbox_store.connect_db()
        try:
            if chat_id:
                row = conn.execute("SELECT COUNT(*) AS c FROM messages WHERE chat_id = ?", (chat_id,)).fetchone()
            else:
                row = conn.execute("SELECT COUNT(*) AS c FROM messages").fetchone()
            return int(row["c"])
        finally:
            conn.close()


class TestLarkSyncAndWatcher(BaseInboxTestCase):
    def test_1_burst_over_50_messages_ascending_pagination(self) -> None:
        """短时超过 50 条：按固定结束时间、升序逐页翻到最后一页，全部入库后才推进游标。"""
        base_ts = 1797210000
        fixed_end = base_ts + 3600
        all_msgs = [
            _make_raw_msg(f"om_burst_{i:03d}", "oc_group_1", base_ts + i * 10, content=f"消息 {i}")
            for i in range(120)
        ]
        pages = {
            "": {"messages": all_msgs[:50], "has_more": True, "page_token": "tok_p2"},
            "tok_p2": {"messages": all_msgs[50:100], "has_more": True, "page_token": "tok_p3"},
            "tok_p3": {"messages": all_msgs[100:120], "has_more": False, "page_token": ""},
        }
        seen_calls: list[list[str]] = []

        def fake_cli(_bin: str, args: list[str], **_kw: Any) -> dict[str, Any]:
            seen_calls.append(args)
            tok = args[args.index("--page-token") + 1] if "--page-token" in args else ""
            return {
                "ok": True,
                "data": pages[tok],
                "raw": {},
                "error_code": None,
                "error_message": "",
                "is_quota_exceeded": False,
                "is_invalid_page_token": False,
            }

        target = {"bucket": "chat:oc_group_1", "chat_id": "oc_group_1", "channel": "群聊:产品群", "is_dm": False}
        with mock.patch.object(agent_inbox, "_run_lark_cli", side_effect=fake_cli):
            res = agent_inbox.sync_single_lark_chat(target, self.cfg, fixed_end_ts=fixed_end)

        self.assertTrue(res["ok"])
        self.assertEqual(res["pages"], 3)
        self.assertEqual(res["added"], 120)
        self.assertEqual(self._count_db_messages("oc_group_1"), 120)
        # 所有 3 页必须用升序、page_size=50、且共用同一个固定 --end
        end_values = {c[c.index("--end") + 1] for c in seen_calls}
        self.assertEqual(len(end_values), 1)
        for c in seen_calls:
            self.assertEqual(c[c.index("--order") + 1], "asc")
            self.assertEqual(c[c.index("--page-size") + 1], "50")
            self.assertNotIn("--page-all", c)

        st = self._read_state()
        cur = st["lark_cursors"]["oc_group_1"]
        self.assertEqual(cur["cursor_ts"], fixed_end)
        self.assertNotIn("in_progress", cur)

    def test_2_db_write_failure_does_not_advance_cursor(self) -> None:
        """数据库写失败绝不推进游标或跳过失败页，恢复后可完整续翻。"""
        base_ts = 1797210000
        fixed_end = base_ts + 3600
        all_msgs = [
            _make_raw_msg(f"om_dbfail_{i:03d}", "oc_group_1", base_ts + i * 5, content=f"m{i}")
            for i in range(80)
        ]
        pages = {
            "": {"messages": all_msgs[:50], "has_more": True, "page_token": "tok_2"},
            "tok_2": {"messages": all_msgs[50:80], "has_more": False, "page_token": ""},
        }

        def fake_cli(_bin: str, args: list[str], **_kw: Any) -> dict[str, Any]:
            tok = args[args.index("--page-token") + 1] if "--page-token" in args else ""
            return {
                "ok": True,
                "data": pages[tok],
                "raw": {},
                "error_code": None,
                "error_message": "",
                "is_quota_exceeded": False,
                "is_invalid_page_token": False,
            }

        real_upsert = inbox_store.upsert_messages
        call_n = {"n": 0}

        def flaky_upsert(items: list[dict[str, Any]]) -> int:
            call_n["n"] += 1
            if call_n["n"] == 2:
                raise sqlite3.OperationalError("database is locked")
            return real_upsert(items)

        target = {"bucket": "chat:oc_group_1", "chat_id": "oc_group_1", "channel": "群聊:产品群", "is_dm": False}
        with mock.patch.object(agent_inbox, "_run_lark_cli", side_effect=fake_cli):
            with mock.patch.object(inbox_store, "upsert_messages", side_effect=flaky_upsert):
                res1 = agent_inbox.sync_single_lark_chat(target, self.cfg, fixed_end_ts=fixed_end)

        self.assertFalse(res1["ok"])
        self.assertEqual(self._count_db_messages("oc_group_1"), 50)
        st1 = self._read_state()["lark_cursors"]["oc_group_1"]
        self.assertEqual(st1.get("cursor_ts", 0), 0)
        self.assertEqual(st1["in_progress"]["page_token"], "tok_2")

        # 数据库恢复后再次同步：直接续翻 tok_2 并补全剩余 30 条
        called_tokens: list[str] = []

        def fake_cli2(_bin: str, args: list[str], **_kw: Any) -> dict[str, Any]:
            tok = args[args.index("--page-token") + 1] if "--page-token" in args else ""
            called_tokens.append(tok)
            return {
                "ok": True,
                "data": pages[tok],
                "raw": {},
                "error_code": None,
                "error_message": "",
                "is_quota_exceeded": False,
                "is_invalid_page_token": False,
            }

        with mock.patch.object(agent_inbox, "_run_lark_cli", side_effect=fake_cli2):
            res2 = agent_inbox.sync_single_lark_chat(target, self.cfg, fixed_end_ts=fixed_end)

        self.assertTrue(res2["ok"])
        self.assertEqual(called_tokens, ["tok_2"])
        self.assertEqual(self._count_db_messages("oc_group_1"), 80)
        st2 = self._read_state()["lark_cursors"]["oc_group_1"]
        self.assertEqual(st2["cursor_ts"], fixed_end)
        self.assertNotIn("in_progress", st2)

    def test_3_disconnect_restart_resume_and_expired_token_fallback(self) -> None:
        """断线重启：先续翻原固定窗，再补拉重启期间新增；page_token 过期时自动按安全水位回退重拉。"""
        t0 = 1797210000
        t1 = t0 + 3600
        t2 = t1 + 600
        msgs_win1 = [_make_raw_msg(f"om_w1_{i:03d}", "oc_group_1", t0 + i * 20) for i in range(70)]
        msgs_win2 = [_make_raw_msg(f"om_w2_{i:03d}", "oc_group_1", t1 + 10 + i * 10) for i in range(5)]

        # 第一次同步：第 1 页成功，第 2 页断网
        def cli_disconnect(_bin: str, args: list[str], **_kw: Any) -> dict[str, Any]:
            if "--page-token" not in args:
                return {
                    "ok": True,
                    "data": {"messages": msgs_win1[:50], "has_more": True, "page_token": "tok_w1_p2"},
                    "raw": {},
                    "error_code": None,
                    "error_message": "",
                    "is_quota_exceeded": False,
                    "is_invalid_page_token": False,
                }
            return {
                "ok": False,
                "data": {},
                "raw": {},
                "error_code": None,
                "error_message": "network timeout",
                "is_quota_exceeded": False,
                "is_invalid_page_token": False,
            }

        target = {"bucket": "chat:oc_group_1", "chat_id": "oc_group_1", "channel": "群聊:产品群", "is_dm": False}
        with mock.patch.object(agent_inbox, "_run_lark_cli", side_effect=cli_disconnect):
            r1 = agent_inbox.sync_single_lark_chat(target, self.cfg, fixed_end_ts=t1)
        self.assertFalse(r1["ok"])
        self.assertEqual(self._count_db_messages("oc_group_1"), 50)

        # 模拟重启在 t2 恢复：先续翻 tok_w1_p2（固定 end=t1），再拉 [t1-overlap, t2]
        resume_calls: list[tuple[str, str]] = []

        def cli_resume(_bin: str, args: list[str], **_kw: Any) -> dict[str, Any]:
            tok = args[args.index("--page-token") + 1] if "--page-token" in args else ""
            end_val = args[args.index("--end") + 1]
            resume_calls.append((tok, end_val))
            if tok == "tok_w1_p2":
                return {
                    "ok": True,
                    "data": {"messages": msgs_win1[50:], "has_more": False, "page_token": ""},
                    "raw": {},
                    "error_code": None,
                    "error_message": "",
                    "is_quota_exceeded": False,
                    "is_invalid_page_token": False,
                }
            return {
                "ok": True,
                "data": {"messages": msgs_win2, "has_more": False, "page_token": ""},
                "raw": {},
                "error_code": None,
                "error_message": "",
                "is_quota_exceeded": False,
                "is_invalid_page_token": False,
            }

        with mock.patch.object(agent_inbox, "_run_lark_cli", side_effect=cli_resume):
            r2 = agent_inbox.sync_single_lark_chat(target, self.cfg, fixed_end_ts=t2)
        self.assertTrue(r2["ok"])
        self.assertEqual(len(resume_calls), 2)
        self.assertEqual(resume_calls[0][0], "tok_w1_p2")
        self.assertEqual(resume_calls[0][1], agent_inbox._fmt_iso_ts(t1))
        self.assertEqual(resume_calls[1][0], "")
        self.assertEqual(resume_calls[1][1], agent_inbox._fmt_iso_ts(t2))
        self.assertEqual(self._count_db_messages("oc_group_1"), 75)
        self.assertEqual(self._read_state()["lark_cursors"]["oc_group_1"]["cursor_ts"], t2)

        # 场景 B：page_token 过期时自动回退重拉
        t3 = t2 + 7200
        st = self._read_state()
        st["lark_cursors"]["oc_group_1"]["in_progress"] = {
            "start_ts": t2 - 120,
            "end_ts": t2 + 3600,
            "page_token": "expired_tok",
            "last_page_msg_ts": t2 + 100,
            "prev_sender_id": "",
        }
        self.state_path.write_text(json.dumps(st, ensure_ascii=False, indent=2), encoding="utf-8")
        expired_fallback_msg = _make_raw_msg("om_after_expire", "oc_group_1", t2 + 500)

        def cli_expired(_bin: str, args: list[str], **_kw: Any) -> dict[str, Any]:
            if "--page-token" in args:
                return {
                    "ok": False,
                    "data": {},
                    "raw": {},
                    "error_code": 230001,
                    "error_message": "invalid page_token",
                    "is_quota_exceeded": False,
                    "is_invalid_page_token": True,
                }
            return {
                "ok": True,
                "data": {"messages": [expired_fallback_msg], "has_more": False, "page_token": ""},
                "raw": {},
                "error_code": None,
                "error_message": "",
                "is_quota_exceeded": False,
                "is_invalid_page_token": False,
            }

        with mock.patch.object(agent_inbox, "_run_lark_cli", side_effect=cli_expired):
            r3 = agent_inbox.sync_single_lark_chat(target, self.cfg, fixed_end_ts=t3)
        self.assertTrue(r3["ok"])
        self.assertEqual(r3["added"], 1)
        self.assertEqual(self._read_state()["lark_cursors"]["oc_group_1"]["cursor_ts"], t3)
        self.assertNotIn("in_progress", self._read_state()["lark_cursors"]["oc_group_1"])

    def test_4_empty_chat_advances_cursor_cleanly(self) -> None:
        """空群返回空列表时，不报错且安全推进 cursor_ts。"""
        t1 = 1797220000

        def cli_empty(_bin: str, _args: list[str], **_kw: Any) -> dict[str, Any]:
            return {
                "ok": True,
                "data": {"messages": [], "has_more": False, "page_token": ""},
                "raw": {},
                "error_code": None,
                "error_message": "",
                "is_quota_exceeded": False,
                "is_invalid_page_token": False,
            }

        target = {"bucket": "chat:oc_empty", "chat_id": "oc_empty", "channel": "群聊:空群", "is_dm": False}
        with mock.patch.object(agent_inbox, "_run_lark_cli", side_effect=cli_empty):
            res = agent_inbox.sync_single_lark_chat(target, self.cfg, fixed_end_ts=t1)
        self.assertTrue(res["ok"])
        self.assertEqual(res["added"], 0)
        self.assertEqual(self._read_state()["lark_cursors"]["oc_empty"]["cursor_ts"], t1)

    def test_5_dm_p2p_batch_query_and_cache_reuse(self) -> None:
        """私聊：老库预热 + 一次批查缺失 P2P chat_id + 缓存复用 + 占位符姓名纠正。"""
        # 往配置里加第三个尚未建立私聊的联系人
        self.cfg["lark"]["users"].append({"name": "新同事", "open_id": "ou_newbie"})
        self.cfg["lark"]["chats"] = []

        # 模拟老用户 DB 里已有测试成员的历史私聊记录（应零 API 预热）
        inbox_store.upsert_message(
            {
                "uid": "lark:om_old_dm",
                "source": "lark",
                "channel": "私聊:测试成员",
                "chat_id": "oc_p2p_member_demo",
                "sender_name": "测试成员",
                "sender_id": "ou_member_demo",
                "content": "历史消息",
                "received_ts": 1797200000,
                "sent_at": "2026-12-14 08:00:00",
            }
        )

        p2p_calls: list[list[str]] = []
        list_calls: list[list[str]] = []
        search_chat_ids: list[list[str]] = []
        t1 = 1797210000

        def fake_cli(_bin: str, args: list[str], **_kw: Any) -> dict[str, Any]:
            if "/open-apis/im/v1/chat_p2p/batch_query" in args:
                body = json.loads(args[args.index("--data") + 1])
                p2p_calls.append(body["chatter_ids"])
                return {
                    "ok": True,
                    "data": {"p2p_chats": [{"chatter_id": "ou_sanyi", "chat_id": "oc_p2p_sanyi"}]},
                    "raw": {},
                    "error_code": None,
                    "error_message": "",
                    "is_quota_exceeded": False,
                    "is_invalid_page_token": False,
                }
            if "+chat-messages-list" in args:
                list_calls.append(args)
                cid = args[args.index("--chat-id") + 1]
                if cid == "oc_p2p_member_demo":
                    # 模拟飞书返回占位名「用户898770」
                    msgs = [_make_raw_msg("om_dm_1", cid, t1 - 30, "ou_member_demo", "用户898770", "私聊内容")]
                else:
                    msgs = [_make_raw_msg("om_dm_2", cid, t1 - 20, "ou_sanyi", "三亿", "你好")]
                return {
                    "ok": True,
                    "data": {"messages": msgs, "has_more": False, "page_token": ""},
                    "raw": {},
                    "error_code": None,
                    "error_message": "",
                    "is_quota_exceeded": False,
                    "is_invalid_page_token": False,
                }
            if "/open-apis/im/v1/messages/search" in args:
                body = json.loads(args[args.index("--data") + 1])
                search_chat_ids.append(body["filter"]["chat_ids"])
                return {
                    "ok": True,
                    "data": {"items": [], "has_more": False, "page_token": ""},
                    "raw": {},
                    "error_code": None,
                    "error_message": "",
                    "is_quota_exceeded": False,
                    "is_invalid_page_token": False,
                }
            raise AssertionError(f"unexpected cli call: {args}")

        with mock.patch.object(agent_inbox, "_run_lark_cli", side_effect=fake_cli):
            res1 = agent_inbox.reconcile_lark_all(self.cfg, now_ts=t1, blocking=True)
            # 第二轮在冷却期内，应完全复用缓存，不再调用 chat_p2p/batch_query
            res2 = agent_inbox.poll_lark_changes(self.cfg, now_ts=t1 + 180, blocking=True)

        self.assertTrue(res1["ok"])
        self.assertEqual(res1["added"], 2)
        # 第一轮只批查了 DB 里缺失的 [ou_sanyi, ou_newbie]，没查已预热的 ou_member_demo；第二轮 0 次
        self.assertEqual(p2p_calls, [["ou_sanyi", "ou_newbie"]])
        # 拉消息全部用 --chat-id，绝不用 --user-id
        for c in list_calls:
            self.assertIn("--chat-id", c)
            self.assertNotIn("--user-id", c)
        # 占位符名被自动纠正为白名单名字「测试成员」
        detail = inbox_store.get_message_detail("lark:om_dm_1")
        self.assertIsNotNone(detail)
        assert detail is not None
        self.assertEqual(detail["sender_name"], "测试成员")
        self.assertTrue(res2["ok"])
        self.assertEqual(search_chat_ids, [["oc_p2p_member_demo", "oc_p2p_sanyi"]])

    def test_6_batch_search_only_pulls_changed_chats_and_reconcile_catches_missed(self) -> None:
        """批量搜索只拉有动静的会话；长连接已入库时不调 mget/list；搜索漏掉的消息由每小时核对补齐。"""
        t1 = 1797210000
        # 预置两个群的游标和无私聊配置，聚焦多群合查
        self.cfg["lark"]["users"] = []
        self.cfg["lark"]["chats"] = [
            {"name": "群A", "chat_id": "oc_a"},
            {"name": "群B", "chat_id": "oc_b"},
            {"name": "群C", "chat_id": "oc_c"},
        ]
        st = agent_inbox._default_state()
        st["lark_cursors"] = {
            "oc_a": {"cursor_ts": t1 - 600},
            "oc_b": {"cursor_ts": t1 - 600},
            "oc_c": {"cursor_ts": t1 - 600},
        }
        st["lark_last_search_ts"] = t1 - 180
        self.state_path.write_text(json.dumps(st, ensure_ascii=False, indent=2), encoding="utf-8")

        # 场景 A：群A 已有长连接入库的消息 om_ws_1，搜索只命中 om_ws_1 -> 不应调 mget 也不应调 list
        inbox_store.upsert_message(
            {
                "uid": "lark:om_ws_1",
                "source": "lark",
                "channel": "群聊:群A",
                "chat_id": "oc_a",
                "sender_name": "测试成员",
                "sender_id": "ou_member_demo",
                "content": "ws 已经收到",
                "received_ts": t1 - 50,
                "sent_at": "2026-12-14 10:00:00",
                "via": "ws_event",
            }
        )
        calls_a: list[str] = []

        def cli_all_seen(_bin: str, args: list[str], **_kw: Any) -> dict[str, Any]:
            calls_a.append(" ".join(args[:4]))
            if "/open-apis/im/v1/messages/search" in args:
                return {
                    "ok": True,
                    "data": {"items": ["om_ws_1"], "has_more": False, "page_token": ""},
                    "raw": {},
                    "error_code": None,
                    "error_message": "",
                    "is_quota_exceeded": False,
                    "is_invalid_page_token": False,
                }
            raise AssertionError(f"不应额外调用 mget 或 list: {args}")

        with mock.patch.object(agent_inbox, "_run_lark_cli", side_effect=cli_all_seen):
            ra = agent_inbox.poll_lark_changes(self.cfg, now_ts=t1, blocking=True)
        self.assertTrue(ra["ok"])
        self.assertEqual(len(calls_a), 1)

        # 场景 B：搜索只发现群B有新消息 om_b_1，漏掉了群C的实际新消息 om_c_missed
        pulled_cids: list[str] = []

        def cli_partial_search(_bin: str, args: list[str], **_kw: Any) -> dict[str, Any]:
            if "/open-apis/im/v1/messages/search" in args:
                return {
                    "ok": True,
                    "data": {"items": ["om_ws_1", "om_b_1"], "has_more": False, "page_token": ""},
                    "raw": {},
                    "error_code": None,
                    "error_message": "",
                    "is_quota_exceeded": False,
                    "is_invalid_page_token": False,
                }
            if "+messages-mget" in args:
                return {
                    "ok": True,
                    "data": {"messages": [{"message_id": "om_b_1", "chat_id": "oc_b"}]},
                    "raw": {},
                    "error_code": None,
                    "error_message": "",
                    "is_quota_exceeded": False,
                    "is_invalid_page_token": False,
                }
            if "+chat-messages-list" in args:
                cid = args[args.index("--chat-id") + 1]
                pulled_cids.append(cid)
                if cid == "oc_b":
                    msgs = [_make_raw_msg("om_b_1", "oc_b", t1 + 10, content="群B新消息")]
                elif cid == "oc_c":
                    msgs = [_make_raw_msg("om_c_missed", "oc_c", t1 + 15, content="搜索漏掉的消息")]
                else:
                    msgs = []
                return {
                    "ok": True,
                    "data": {"messages": msgs, "has_more": False, "page_token": ""},
                    "raw": {},
                    "error_code": None,
                    "error_message": "",
                    "is_quota_exceeded": False,
                    "is_invalid_page_token": False,
                }
            raise AssertionError(f"unexpected: {args}")

        t2 = t1 + 180
        with mock.patch.object(agent_inbox, "_run_lark_cli", side_effect=cli_partial_search):
            rb = agent_inbox.poll_lark_changes(self.cfg, now_ts=t2, blocking=True)
        self.assertTrue(rb["ok"])
        self.assertEqual(pulled_cids, ["oc_b"])
        # 搜索不能作为群C已同步的依据：群C游标保持原值 t1 - 600！
        st_mid = self._read_state()
        self.assertEqual(st_mid["lark_cursors"]["oc_b"]["cursor_ts"], t2)
        self.assertEqual(st_mid["lark_cursors"]["oc_c"]["cursor_ts"], t1 - 600)

        # 场景 C：每小时核对逐会话补扫，成功补回群C漏掉的 om_c_missed
        pulled_cids.clear()
        t3 = t1 + 3600
        with mock.patch.object(agent_inbox, "_run_lark_cli", side_effect=cli_partial_search):
            rc = agent_inbox.reconcile_lark_all(self.cfg, now_ts=t3, blocking=True)
        self.assertTrue(rc["ok"])
        self.assertEqual(set(pulled_cids), {"oc_a", "oc_b", "oc_c"})
        self.assertIn("lark:om_c_missed", inbox_store.existing_uids(["lark:om_c_missed"]))
        self.assertEqual(self._read_state()["lark_cursors"]["oc_c"]["cursor_ts"], t3)

    def test_7_duplicate_ws_events_and_overlap_with_reconcile(self) -> None:
        """重复事件（含重启后重放）和每小时核对重叠拉取均严格按 message_id 去重，并补全姓名。"""
        ts_ms = str(1797215000 * 1000)
        evt = {
            "message_id": "om_dup_001",
            "message_type": "text",
            "chat_type": "group",
            "chat_id": "oc_group_1",
            "sender_id": "ou_stranger",
            "sender_type": "user",
            "content": "@小念 帮我看下",
            "create_time": ts_ms,
        }
        g1 = agent_inbox.ingest_lark_ws_event(evt, self.cfg)
        g2 = agent_inbox.ingest_lark_ws_event(evt, self.cfg)
        # 模拟重启清空内存去重集合后再收到同一事件
        with agent_inbox._WS_DEDUP_LOCK:
            agent_inbox._WS_RECENT_MIDS.clear()
        g3 = agent_inbox.ingest_lark_ws_event(evt, self.cfg)

        self.assertEqual((g1, g2, g3), (1, 0, 0))
        self.assertEqual(self._count_db_messages("oc_group_1"), 1)
        detail1 = inbox_store.get_message_detail("lark:om_dup_001")
        assert detail1 is not None
        self.assertEqual(detail1["sender_name"], "ou_stranger")

        # 每小时核对拉回同一条消息（带真实姓名），不重复入库且回填真实姓名
        def cli_same_msg(_bin: str, _args: list[str], **_kw: Any) -> dict[str, Any]:
            return {
                "ok": True,
                "data": {
                    "messages": [_make_raw_msg("om_dup_001", "oc_group_1", 1797215000, "ou_stranger", "陈默", "@小念 帮我看下")],
                    "has_more": False,
                    "page_token": "",
                },
                "raw": {},
                "error_code": None,
                "error_message": "",
                "is_quota_exceeded": False,
                "is_invalid_page_token": False,
            }

        target = {"bucket": "chat:oc_group_1", "chat_id": "oc_group_1", "channel": "群聊:产品群", "is_dm": False}
        with mock.patch.object(agent_inbox, "_run_lark_cli", side_effect=cli_same_msg):
            res = agent_inbox.sync_single_lark_chat(target, self.cfg, fixed_end_ts=1797216000)
        self.assertTrue(res["ok"])
        self.assertEqual(res["added"], 0)
        self.assertEqual(self._count_db_messages("oc_group_1"), 1)
        detail2 = inbox_store.get_message_detail("lark:om_dup_001")
        assert detail2 is not None
        self.assertEqual(detail2["sender_name"], "陈默")

    def test_8_single_reply_idempotency_and_external_bot_coexist(self) -> None:
        """一条消息只回复一次；同批同群上下文只拉一次；外部机器人共存模式下不抢回复。"""
        rules = {
            "identity": {"owner_open_id": "ou_owner", "self_bot_ids": ["cli_bot", "ou_bot"], "self_bot_names": ["小念"]},
            "channels": {
                "auto_reply_chat_ids": {"oc_group_1": "产品群"},
                "task_only_chat_ids": {},
                "known_other_bot_names": [],
            },
            "guardrails": {"max_message_age_hours": 6, "max_batch_size": 12, "notify_owner_dm_on_new_tasks": False},
        }
        self.rules_path.write_text(json.dumps(rules, ensure_ascii=False, indent=2), encoding="utf-8")

        now_sec = int(time.time())
        rec1 = {
            "uid": "lark:om_reply_once",
            "source": "lark",
            "channel": "群聊:产品群",
            "chat_id": "oc_group_1",
            "message_id": "om_reply_once",
            "sender_name": "测试成员",
            "sender_id": "ou_member_demo",
            "sender_type": "user",
            "content": "@小念 收到请回一下",
            "msg_type": "text",
            "sent_at": agent_inbox.now_str(),
            "received_ts": now_sec,
            "acked": False,
        }
        rec2 = {
            **rec1,
            "uid": "lark:om_reply_ctx_2",
            "message_id": "om_reply_ctx_2",
            "content": "@小念 顺便看下第二条",
        }
        agent_inbox.append_messages([rec1, rec2], strict_db=True)

        sent_replies: list[tuple[str, str]] = []
        ctx_fetch_calls: list[str] = []

        def fake_fetch_raw(cid: str, limit: int = 12) -> list[dict[str, Any]]:
            ctx_fetch_calls.append(cid)
            return []

        def fake_runner(_rcfg: dict[str, Any], _prompt: str, _conv_id: str) -> tuple[dict[str, Any], str]:
            payload = {
                "decisions": [
                    {"uid": "lark:om_reply_once", "action": "reply", "reply_text": "收到啦", "reason": "点名打招呼"},
                    {"uid": "lark:om_reply_ctx_2", "action": "ignore", "reply_text": "", "reason": "略过"},
                ]
            }
            return {"conversation_id": "conv_1", "response": json.dumps(payload, ensure_ascii=False)}, ""

        def fake_send(mid: str, text: str) -> bool:
            sent_replies.append((mid, text))
            return True

        with (
            mock.patch.object(feishu_watcher, "_fetch_chat_messages_raw", side_effect=fake_fetch_raw),
            mock.patch.object(feishu_watcher, "run_decision_runner", side_effect=fake_runner),
            mock.patch.object(feishu_watcher, "send_assistant_reply", side_effect=fake_send),
        ):
            r1 = feishu_watcher.process_pending()
            # 模拟 inbox.jsonl 异常未标记 watcher_done，再次触发 process_pending
            items = feishu_watcher.load_inbox_items()
            for it in items:
                it["watcher_done"] = False
                it["acked"] = False
            feishu_watcher.save_inbox_items(items)
            r2 = feishu_watcher.process_pending()

        self.assertTrue(r1["ok"])
        self.assertEqual(r1["replied"], 1)
        self.assertEqual(r2["processed"], 0)
        # 严格只回复一次，且同批同群 2 条消息只拉了 1 次上下文
        self.assertEqual(sent_replies, [("om_reply_once", "收到啦")])
        self.assertEqual(ctx_fetch_calls, ["oc_group_1"])

        # 外部机器人共存模式（external_bot_mode=coexist）：不触发本地自动回复
        self.cfg["lark"]["external_bot_mode"] = "coexist"
        self.config_path.write_text(json.dumps(self.cfg, ensure_ascii=False, indent=2), encoding="utf-8")
        self.assertFalse(agent_inbox.should_trigger_local_watcher(self.cfg))

        rec3 = {**rec1, "uid": "lark:om_coexist_3", "message_id": "om_coexist_3", "content": "@小念 测试共存"}
        agent_inbox.append_messages([rec3], strict_db=True)
        with (
            mock.patch.object(feishu_watcher, "_fetch_chat_messages_raw", return_value=[]),
            mock.patch.object(
                feishu_watcher,
                "run_decision_runner",
                return_value=({"conversation_id": "conv_1", "response": json.dumps({"decisions": [{"uid": "lark:om_coexist_3", "action": "reply", "reply_text": "不应发", "reason": "test"}]})}, ""),
            ),
            mock.patch.object(feishu_watcher, "send_assistant_reply", side_effect=fake_send),
        ):
            r3 = feishu_watcher.process_pending()
        self.assertTrue(r3["ok"])
        self.assertEqual(r3["replied"], 0)
        self.assertEqual(len(sent_replies), 1)

    def test_9_quota_99991403_stops_retries_and_preserves_progress(self) -> None:
        """月额度错误 99991403 立即熔断停止余下会话与后续自动空重试，同时保留已完成页与断点。"""
        self.cfg["lark"]["users"] = []
        self.cfg["lark"]["chats"] = [
            {"name": "群1", "chat_id": "oc_q1"},
            {"name": "群2", "chat_id": "oc_q2"},
            {"name": "群3", "chat_id": "oc_q3"},
        ]
        t1 = 1797220000
        q2_msgs = [_make_raw_msg(f"om_q2_{i:03d}", "oc_q2", t1 - 500 + i * 2) for i in range(60)]
        calls: list[str] = []

        def cli_quota(_bin: str, args: list[str], **_kw: Any) -> dict[str, Any]:
            cid = args[args.index("--chat-id") + 1]
            tok = args[args.index("--page-token") + 1] if "--page-token" in args else ""
            calls.append(f"{cid}:{tok}")
            if cid == "oc_q1":
                return {
                    "ok": True,
                    "data": {"messages": [_make_raw_msg("om_q1_1", "oc_q1", t1 - 10)], "has_more": False, "page_token": ""},
                    "raw": {},
                    "error_code": None,
                    "error_message": "",
                    "is_quota_exceeded": False,
                    "is_invalid_page_token": False,
                }
            if cid == "oc_q2" and tok == "":
                return {
                    "ok": True,
                    "data": {"messages": q2_msgs[:50], "has_more": True, "page_token": "tok_q2_p2"},
                    "raw": {},
                    "error_code": None,
                    "error_message": "",
                    "is_quota_exceeded": False,
                    "is_invalid_page_token": False,
                }
            # 群2 第2页触发 99991403 月额度耗尽
            return {
                "ok": False,
                "data": {},
                "raw": {"code": 99991403},
                "error_code": 99991403,
                "error_message": "monthly api call limit exceeded (code=99991403)",
                "is_quota_exceeded": True,
                "is_invalid_page_token": False,
            }

        with mock.patch.object(agent_inbox, "_run_lark_cli", side_effect=cli_quota):
            r1 = agent_inbox.reconcile_lark_all(self.cfg, now_ts=t1, blocking=True)
            # 熔断后自动调度必须停止空重试（0 次新 API 调用）
            tick = agent_inbox.daemon_lark_tick(self.cfg, now_ts=t1 + 3600)
            r_auto = agent_inbox.poll_lark_changes(self.cfg, now_ts=t1 + 3600, blocking=True)

        self.assertFalse(r1["ok"])
        self.assertTrue(r1["quota_blocked"])
        # 绝不继续请求 群3
        self.assertEqual(calls, ["oc_q1:", "oc_q2:", "oc_q2:tok_q2_p2"])
        self.assertEqual(tick["action"], "quota_blocked")
        self.assertTrue(r_auto["quota_blocked"])
        # 进度完好保留：群1 推进、群2 第 1 页 50 条已落库且断点保留在 tok_q2_p2
        st = self._read_state()
        self.assertTrue(st["lark_quota"]["blocked"])
        self.assertEqual(st["lark_cursors"]["oc_q1"]["cursor_ts"], t1)
        self.assertEqual(st["lark_cursors"]["oc_q2"]["in_progress"]["page_token"], "tok_q2_p2")
        self.assertEqual(self._count_db_messages("oc_q2"), 50)

        # 模拟手动同步且额度恢复：解除熔断并接着把群2第2页和群3补齐
        def cli_recovered(_bin: str, args: list[str], **_kw: Any) -> dict[str, Any]:
            cid = args[args.index("--chat-id") + 1]
            tok = args[args.index("--page-token") + 1] if "--page-token" in args else ""
            if cid == "oc_q2" and tok == "tok_q2_p2":
                return {
                    "ok": True,
                    "data": {"messages": q2_msgs[50:], "has_more": False, "page_token": ""},
                    "raw": {},
                    "error_code": None,
                    "error_message": "",
                    "is_quota_exceeded": False,
                    "is_invalid_page_token": False,
                }
            return {
                "ok": True,
                "data": {"messages": [], "has_more": False, "page_token": ""},
                "raw": {},
                "error_code": None,
                "error_message": "",
                "is_quota_exceeded": False,
                "is_invalid_page_token": False,
            }

        with mock.patch.object(agent_inbox, "_run_lark_cli", side_effect=cli_recovered):
            added, errs = agent_inbox.poll_lark_once(self.cfg, seed_only=False, manual=True, now_ts=t1 + 600)
        self.assertEqual(errs, [])
        self.assertEqual(added, 10)
        self.assertEqual(self._count_db_messages("oc_q2"), 60)
        self.assertFalse(self._read_state().get("lark_quota", {}).get("blocked", False))

    def test_10_shared_sync_lock_blocks_concurrent_sync(self) -> None:
        """手动同步与后台定时共用同一把排他锁，不并发重叠执行。"""
        self.cfg["lark"]["users"] = []
        self.cfg["lark"]["chats"] = [{"name": "群1", "chat_id": "oc_lock_1"}]
        events: list[str] = []
        entered = threading.Event()
        release = threading.Event()

        def slow_bg() -> None:
            with agent_inbox.lark_sync_lock(blocking=True):
                events.append("bg_start")
                entered.set()
                release.wait(timeout=2.0)
                events.append("bg_end")

        t_bg = threading.Thread(target=slow_bg)
        t_bg.start()
        self.assertTrue(entered.wait(timeout=1.0))

        # 后台非阻塞轮询立即跳过，绝不阻塞也不重拉
        skip_res = agent_inbox.poll_lark_changes(self.cfg, blocking=False)
        self.assertEqual(skip_res.get("skipped"), "sync_busy")

        # 手动同步阻塞等待后台释放同一把锁后再执行
        def manual_call() -> None:
            def fake_cli(_bin: str, _args: list[str], **_kw: Any) -> dict[str, Any]:
                events.append("manual_cli")
                return {
                    "ok": True,
                    "data": {"messages": [], "has_more": False, "page_token": ""},
                    "raw": {},
                    "error_code": None,
                    "error_message": "",
                    "is_quota_exceeded": False,
                    "is_invalid_page_token": False,
                }

            with mock.patch.object(agent_inbox, "_run_lark_cli", side_effect=fake_cli):
                agent_inbox.poll_lark_once(self.cfg, manual=True, now_ts=1797221000)

        t_man = threading.Thread(target=manual_call)
        t_man.start()
        time.sleep(0.15)
        self.assertEqual(events, ["bg_start"])
        release.set()
        t_bg.join(timeout=2.0)
        t_man.join(timeout=2.0)
        self.assertEqual(events, ["bg_start", "bg_end", "manual_cli"])

    def test_11_default_config_and_legacy_upgrade_and_daemon_tick(self) -> None:
        """默认配置已去除 12s 高频轮询；老用户旧配置无缝升级；主循环按 3 分钟/1 小时节拍调度。"""
        default_lark = agent_inbox.DEFAULT_CONFIG["lark"]
        self.assertNotIn("poll_interval_sec", default_lark)
        self.assertEqual(default_lark["change_poll_interval_sec"], 180)
        self.assertEqual(default_lark["reconcile_interval_sec"], 3600)
        self.assertEqual(default_lark["page_size"], 50)
        self.assertEqual(default_lark["external_bot_mode"], "auto")

        # 老用户旧配置（poll_interval_sec=12, page_size=10）自动升级为 180s / 3600s / 50
        legacy_cfg = {
            "lark": {
                "enabled": True,
                "poll_interval_sec": 12,
                "event_ws_enabled": True,
                "page_size": 10,
                "users": [],
                "chats": [{"name": "群1", "chat_id": "oc_group_1"}],
            }
        }
        norm = agent_inbox.normalize_lark_config(legacy_cfg)
        self.assertEqual(norm["change_poll_interval_sec"], 180)
        self.assertEqual(norm["reconcile_interval_sec"], 3600)
        self.assertEqual(norm["page_size"], 50)

        # 主循环节拍校验：12 秒后应为 idle（不调用任何 API），满 180 秒做 change_poll，满 3600 秒做 reconcile
        t0 = 1797230000
        st = agent_inbox._default_state()
        st["lark_last_search_ts"] = t0
        st["lark_last_reconcile_ts"] = t0
        self.state_path.write_text(json.dumps(st, ensure_ascii=False, indent=2), encoding="utf-8")

        with mock.patch.object(agent_inbox, "_run_lark_cli", side_effect=AssertionError("12s 不应调 API")):
            r_idle = agent_inbox.daemon_lark_tick(legacy_cfg, now_ts=t0 + 12)
        self.assertEqual(r_idle["action"], "idle")

        with mock.patch.object(
            agent_inbox,
            "_run_lark_cli",
            return_value={
                "ok": True,
                "data": {"items": [], "messages": [], "has_more": False, "page_token": ""},
                "raw": {},
                "error_code": None,
                "error_message": "",
                "is_quota_exceeded": False,
                "is_invalid_page_token": False,
            },
        ):
            r_chg = agent_inbox.daemon_lark_tick(legacy_cfg, now_ts=t0 + 185)
            self.assertEqual(r_chg["action"], "change_poll")
            r_rec = agent_inbox.daemon_lark_tick(legacy_cfg, now_ts=t0 + 3605)
            self.assertEqual(r_rec["action"], "reconcile")

    def test_12_external_ws_conflict_backoff_and_no_duplicate_reply(self) -> None:
        """检测到已有外部机器人长连接冲突时长退避（不每 10s 空撞），并停用本地重复回复。"""
        import io

        class FakeConflictProc:
            pid = 43210

            def __init__(self) -> None:
                self.stdin = io.StringIO()
                self.stdout = io.StringIO("")
                self.stderr = io.StringIO(
                    "another event bus is already connected to this app (1 remote event connection(s) detected via API)"
                )

            def poll(self) -> int:
                return 1

            def wait(self, timeout: float = 5) -> int:
                return 1

            def terminate(self) -> None:
                pass

        stop_event = threading.Event()
        waited: list[float] = []
        real_wait = stop_event.wait

        def capture_wait(timeout: float | None = None) -> bool:
            if timeout is not None:
                waited.append(timeout)
                stop_event.set()
            return real_wait(0)

        with (
            mock.patch.object(agent_inbox, "_find_external_lark_consume_pids", return_value=[]),
            mock.patch.object(agent_inbox.subprocess, "Popen", return_value=FakeConflictProc()),
            mock.patch.object(stop_event, "wait", side_effect=capture_wait),
        ):
            agent_inbox.lark_event_watch_loop(stop_event, lambda: self.cfg)

        self.assertEqual(waited, [300])
        st = self._read_state()
        self.assertTrue(st["health"]["lark_ws"]["external_conflict"])
        self.assertFalse(st["health"]["lark_ws"]["ok"])
        self.assertFalse(agent_inbox.should_trigger_local_watcher(self.cfg))

    def test_13_scope_cache_prevents_hourly_auth_status_calls(self) -> None:
        """飞书权限检查命中 6 小时缓存，每小时健康检查不重复调 lark-cli auth status。"""
        fake_proc = mock.Mock(
            returncode=0,
            stdout=json.dumps({"identities": {"user": {"available": True, "scope": "im:message.send_as_user"}}}),
            stderr="",
        )
        with mock.patch.object(agent_inbox.subprocess, "run", return_value=fake_proc) as mocked_run:
            s1 = agent_inbox._check_lark_reply_scope()
            s2 = agent_inbox._check_lark_reply_scope()
            self.assertEqual(s1, "正常（已授权 im:message.send_as_user）")
            self.assertEqual(s2, s1)
            self.assertEqual(mocked_run.call_count, 1)

    def test_14_message_text_mentioning_99991403_does_not_trigger_quota_block(self) -> None:
        """正常 API 响应中聊天正文包含 99991403 字样时，绝不误判为月度额度熔断。"""
        ok_stdout = json.dumps(
            {
                "ok": True,
                "data": {
                    "messages": [
                        _make_raw_msg("om_mention_99991403", "oc_group_1", 1797220100, content="月额度错误 99991403 要停止空重试")
                    ],
                    "has_more": False,
                    "page_token": "",
                },
            },
            ensure_ascii=False,
        )
        fake_proc = mock.Mock(returncode=0, stdout=ok_stdout, stderr="")
        with mock.patch.object(agent_inbox.subprocess, "run", return_value=fake_proc):
            res = agent_inbox._run_lark_cli("lark-cli", ["im", "+chat-messages-list", "--chat-id", "oc_group_1"])
        self.assertTrue(res["ok"])
        self.assertFalse(res["is_quota_exceeded"])
        self.assertEqual(len(res["data"]["messages"]), 1)

        with mock.patch.object(feishu_watcher.subprocess, "run", return_value=fake_proc):
            raw_msgs = feishu_watcher._fetch_chat_messages_raw("oc_group_1", limit=12)
        self.assertEqual(len(raw_msgs), 1)

    def test_15_detect_external_lark_consume_pids_filters_self_and_degrades_safely(self) -> None:
        """同机检测只识别外部 lark-cli event consume 进程，排除自身与管理子进程，并在无 ps/非 POSIX 时安全降级。"""
        my_pid = agent_inbox.os.getpid()
        ps_stdout = "\n".join(
            [
                f"  {my_pid} {my_pid} 1 /usr/local/bin/lark-cli event consume im.message.receive_v1 --as bot",
                "  2001 2001 1 /usr/local/bin/lark-cli event consume im.message.receive_v1 --as bot",
                "  2002 2001 2001 node /opt/npm/lib/lark-cli.js event consume im.message.receive_v1 --as bot",
                "  3001 3001 1 /opt/homebrew/bin/lark-cli event consume im.message.receive_v1 --as bot",
                "  3002 3002 1 node /Users/demo/.npm-global/lib/lark-cli/bin/lark-cli.js event consume im.message.receive_v1 --as bot",
                "  4001 4001 1 /opt/homebrew/bin/lark-cli im +chat-messages-list --chat-id oc_demo",
                "  4002 4002 1 grep lark-cli event consume",
                "  4003 4003 1 python3 -m unittest test_lark_sync.py",
                "  notapid 1 1 /opt/homebrew/bin/lark-cli event consume im.message.receive_v1",
            ]
        )
        fake_ps = mock.Mock(returncode=0, stdout=ps_stdout, stderr="")
        with (
            mock.patch.object(agent_inbox.os, "name", "posix"),
            mock.patch.object(agent_inbox.subprocess, "run", return_value=fake_ps),
        ):
            pids = agent_inbox._find_external_lark_consume_pids(
                exclude_pids={2001},
                exclude_pgids={2001},
            )
        self.assertEqual(pids, [3001, 3002])

        # 无 ps 命令（FileNotFoundError）或非零退出时安全降级返回空列表
        with (
            mock.patch.object(agent_inbox.os, "name", "posix"),
            mock.patch.object(agent_inbox.subprocess, "run", side_effect=FileNotFoundError("ps not found")),
        ):
            self.assertEqual(agent_inbox._find_external_lark_consume_pids(), [])

        with (
            mock.patch.object(agent_inbox.os, "name", "posix"),
            mock.patch.object(agent_inbox.subprocess, "run", return_value=mock.Mock(returncode=1, stdout="", stderr="err")),
        ):
            self.assertEqual(agent_inbox._find_external_lark_consume_pids(), [])

        # 非 POSIX 平台安全降级，不调用 ps
        with (
            mock.patch.object(agent_inbox.os, "name", "nt"),
            mock.patch.object(agent_inbox.subprocess, "run", side_effect=AssertionError("nt 不应调用 ps")),
        ):
            self.assertEqual(agent_inbox._find_external_lark_consume_pids(), [])

    def test_16_local_external_lark_consume_process_triggers_backoff_without_spawning(self) -> None:
        """检测到本机已有其他 lark-cli event consume 订阅进程时，直接退避不启动新子进程且不误杀。"""
        stop_event = threading.Event()
        waited: list[float] = []
        real_wait = stop_event.wait

        def capture_wait(timeout: float | None = None) -> bool:
            if timeout is not None:
                waited.append(timeout)
                stop_event.set()
            return real_wait(0)

        with (
            mock.patch.object(agent_inbox, "_find_external_lark_consume_pids", return_value=[98765]),
            mock.patch.object(agent_inbox.subprocess, "Popen", side_effect=AssertionError("存在外部订阅时不应启动新 Popen")),
            mock.patch.object(agent_inbox.os, "kill", side_effect=AssertionError("不应向外部进程发送信号")),
            mock.patch.object(stop_event, "wait", side_effect=capture_wait),
        ):
            agent_inbox.lark_event_watch_loop(stop_event, lambda: self.cfg)

        self.assertEqual(waited, [300])
        st = self._read_state()
        self.assertTrue(st["health"]["lark_ws"]["external_conflict"])
        self.assertFalse(st["health"]["lark_ws"]["ok"])
        self.assertIn("98765", st["health"]["lark_ws"]["detail"])
        self.assertFalse(agent_inbox.should_trigger_local_watcher(self.cfg))


if __name__ == "__main__":
    unittest.main(verbosity=2)
