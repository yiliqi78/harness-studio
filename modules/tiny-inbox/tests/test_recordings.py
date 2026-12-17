#!/usr/bin/env python3
"""录音通道单元测试（完全隔离临时目录，不触碰真实 ~/.agent-inbox）。"""

from __future__ import annotations

import json
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

CORE_DIR = Path(__file__).resolve().parents[1] / "core"
if str(CORE_DIR) not in sys.path:
    sys.path.insert(0, str(CORE_DIR))

import inbox_profile  # noqa: E402
import inbox_recordings  # noqa: E402
import inbox_store  # noqa: E402
import inbox_threads  # noqa: E402


class RecordingChannelTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory(prefix="tiny_inbox_rec_test_")
        root = Path(self._tmp.name)
        self.db_path = root / "inbox.db"
        self.state_path = root / "recordings_state.json"
        self.todo_path = root / "todos.md"

        self._patches = [
            mock.patch.object(inbox_store, "INBOX_DIR", root),
            mock.patch.object(inbox_store, "DB_PATH", self.db_path),
            mock.patch.object(inbox_store, "LEGACY_JSONL_PATH", root / "inbox.jsonl"),
            mock.patch.object(inbox_recordings, "RECORDINGS_STATE_PATH", self.state_path),
            mock.patch.object(
                inbox_profile,
                "profile",
                return_value={
                    "owner_name": "Tiny",
                    "assistant_name": "小念",
                    "owner_mention_names": ["Tiny", "TinyZh", "庄阳谦"],
                    "workspace_root": str(root),
                    "todo_staging_file": str(self.todo_path),
                    "cli": str(CORE_DIR / "agent_inbox.py"),
                },
            ),
            mock.patch.object(inbox_profile, "todo_file", return_value=self.todo_path),
        ]
        for p in self._patches:
            p.start()
        inbox_store.init_db()

    def tearDown(self) -> None:
        for p in reversed(self._patches):
            p.stop()
        self._tmp.cleanup()

    def test_ingest_cleans_summary_identifies_owner_tasks_and_exports_markdown(self) -> None:
        sample = {
            "id": "gn_001",
            "provider": "getnote",
            "provider_label": "得到大脑",
            "note_type": "meeting",
            "title": "产品评审周会",
            "recorded_at": "2026-12-15 10:00:00",
            "duration_sec": 2400,
            "participants": ["Tiny", "小七姐", "铁梅"],
            "summary": (
                "### 会议摘要\n"
                "- 确认团队通讯先上录音通道，再考虑笔记通道。\n"
                "- 录音支持结构化清洗与 Markdown 分享。\n\n"
                "### 行动项\n"
                "- Tiny 负责本周五前完成录音通用接口和扫码绑定界面\n"
                "- 小七姐跟进设计稿走查\n"
                "- 同步整理一份使用说明发到讨论组\n"
            ),
            "platform_todos": [
                {"title": "Tiny 负责本周五前完成录音通用接口和扫码绑定界面", "assignee": "Tiny"},
            ],
            "transcript": "Tiny：我们把录音先做扎实……小七姐：同意，设计稿我来走查。",
            "url": "https://www.biji.com/note/gn_001",
        }

        res = inbox_recordings.ingest_recordings([sample])
        self.assertTrue(res["ok"])
        self.assertEqual(res["added"], 1)
        self.assertEqual(res["auto_todos"], 1)

        # 幂等重投不会重复新建
        res2 = inbox_recordings.ingest_recordings([sample])
        self.assertEqual(res2["added"], 0)

        # 会话列表归到 recording 类型，不串进邮件
        threads_res = inbox_threads.query_threads()
        kinds = [k["id"] for k in threads_res["kinds"]]
        self.assertIn("recording", kinds)
        rec_threads = [t for t in threads_res["threads"] if t["kind"] == "recording"]
        self.assertEqual(len(rec_threads), 1)
        self.assertEqual(rec_threads[0]["title"], "产品评审周会")
        self.assertEqual(rec_threads[0]["tasks"], 1)

        # 读取线程详情校验三类任务识别
        td = inbox_threads.get_thread(rec_threads[0]["id"])
        self.assertIsNotNone(td)
        assert td is not None
        rec = td["messages"][0]["recording"]
        by_rel = {t["relevance"]: t for t in rec["tasks"]}
        self.assertIn("direct", by_rel)
        self.assertIn("other", by_rel)
        self.assertIn("review", by_rel)
        self.assertTrue(by_rel["direct"]["added_to_todo"])
        self.assertFalse(by_rel["review"]["added_to_todo"])

        # 自动写入待办暂存文件
        self.assertTrue(self.todo_path.is_file())
        self.assertIn("录音通用接口", self.todo_path.read_text(encoding="utf-8"))

        # 一键把待确认任务加入待办
        uid = res["uids"][0]
        promo = inbox_recordings.promote_recording_task_to_todo(uid, by_rel["review"]["id"])
        self.assertTrue(promo["ok"])
        self.assertTrue(promo["task"]["added_to_todo"])

        # 导出分享用 Markdown（不含原文 / 含原文）
        md_short = inbox_recordings.get_recording_markdown(uid, include_transcript=False)
        self.assertTrue(md_short["ok"])
        self.assertIn("# 产品评审周会", md_short["markdown"])
        self.assertNotIn("## 转写原文", md_short["markdown"])
        self.assertTrue(md_short["filename"].endswith(".md"))

        md_full = inbox_recordings.get_recording_markdown(uid, include_transcript=True)
        self.assertIn("## 转写原文", md_full["markdown"])
        self.assertIn("小七姐：同意", md_full["markdown"])

    def test_group_feishu_minute_link_extract_and_upgrade_after_auth(self) -> None:
        lark_msg = {
            "uid": "lark:om_test_001",
            "source": "lark",
            "channel": "群聊:小七Tiny讨论组",
            "sender_name": "铁梅",
            "content": "刚开的评审会录音整理好了：https://myteam.feishu.cn/minutes/obcn1234567890abcd?from=chat",
        }
        # 未补妙记权限时先收录占位记录，不丢群录音链接
        with mock.patch.object(inbox_recordings, "probe_feishu_minutes", return_value={"status": "need_scope"}):
            ex = inbox_recordings.extract_recordings_from_lark_messages([lark_msg])
        self.assertEqual(ex["extracted"], 1)

        td1 = inbox_threads.get_thread("rec:rec:feishu_minutes:obcn1234567890abcd")
        self.assertIsNotNone(td1)
        assert td1 is not None
        self.assertTrue(td1["messages"][0]["recording"]["pending_auth"])
        self.assertEqual(td1["messages"][0]["recording"]["origin_channel"], "群聊:小七Tiny讨论组")

        # 补授权后重新拉取同一 token，原地补全摘要和原文不重复产生两条
        upgraded_detail = {
            "id": "obcn1234567890abcd",
            "provider": "feishu_minutes",
            "provider_label": "飞书妙记",
            "title": "评审会正式录音",
            "ts": time.time(),
            "summary": "### 总结\n- 完成评审。\n### 待办\n- Tiny 明天发布 PR",
            "transcript": "完整逐字稿内容",
            "url": "https://myteam.feishu.cn/minutes/obcn1234567890abcd",
            "origin_channel": "群聊:小七Tiny讨论组",
            "origin_sender": "铁梅",
        }
        res = inbox_recordings.ingest_recordings([upgraded_detail])
        self.assertEqual(res["added"], 0)
        self.assertEqual(res["updated"], 1)
        td2 = inbox_threads.get_thread("rec:rec:feishu_minutes:obcn1234567890abcd")
        assert td2 is not None
        self.assertFalse(td2["messages"][0]["recording"]["pending_auth"])
        self.assertEqual(td2["title"], "评审会正式录音")

    def test_since_now_watermark_skips_old_getnote_recordings(self) -> None:
        now = int(time.time())
        inbox_recordings.update_recordings_config({"providers": {"getnote": {"enabled": True, "since_ts": now}}})

        fake_notes = {
            "success": True,
            "data": {
                "notes": [
                    {"id": "new_1", "note_type": "meeting", "title": "新录音", "created_at": inbox_recordings._fmt_ts(now + 60)},
                    {"id": "old_1", "note_type": "meeting", "title": "历史老录音", "created_at": inbox_recordings._fmt_ts(now - 3600)},
                    {"id": "txt_1", "note_type": "plain_text", "title": "普通文字笔记", "created_at": inbox_recordings._fmt_ts(now + 120)},
                ]
            },
        }

        def fake_detail(_bin: str, nid: str, _env: dict) -> dict:
            return {
                "id": nid,
                "provider": "getnote",
                "provider_label": "得到大脑",
                "note_type": "meeting",
                "title": f"标题-{nid}",
                "ts": now + 60 if nid == "new_1" else now - 3600,
                "summary": "测试总结",
                "transcript": "原文",
                "url": f"https://www.biji.com/note/{nid}",
            }

        fake_proc = mock.Mock(returncode=0, stdout=json.dumps(fake_notes), stderr="")
        with (
            mock.patch.object(inbox_recordings, "_find_bin", return_value="/usr/local/bin/getnote"),
            mock.patch.object(inbox_recordings.subprocess, "run", return_value=fake_proc),
            mock.patch.object(inbox_recordings, "_fetch_getnote_detail", side_effect=fake_detail),
        ):
            res = inbox_recordings.sync_getnote()
        self.assertTrue(res["ok"])
        self.assertEqual(res["added"], 1)
        self.assertEqual(res["uids"], ["rec:getnote:new_1"])

    def test_asr_fuzzy_owner_assignee_fix_and_today_integration(self) -> None:
        item = {
            "id": "meeting_asr_01",
            "provider": "getnote",
            "provider_label": "得到大脑",
            "note_type": "meeting",
            "title": "产品体验梳理与运营规划讨论",
            "ts": time.time() - 86400 * 3,
            "summary": (
                "### 📑 智能总结\n\n"
                "#### 录音信息\n"
                "- **录音时间**：2026-12-08 10:33:56 ～ 2026-12-08 11:18:45\n"
                "- **时长**：约 44 分钟\n"
                "- **参与人数**：约 5 人\n\n"
                "#### 录音总结\n"
                "核心结论：先打磨初见沉浸感再放量。\n\n"
                "#### 待办事项\n"
                "- 运营负责人：本周把 1.0 推到小红书内测\n"
                "- Tany：负责固定位置文案，去掉 AI 味\n"
                "- Tany：下午对完后告知运营负责人结果\n"
                "- Toby：配合整理相关资料\n"
                "- 大家确认下周五复盘时间\n"
            ),
            "transcript": "Tany 说固定位置文案不能有 AI 味。",
        }
        res = inbox_recordings.ingest_recordings([item], owner_aliases=["Tiny"])
        self.assertEqual(res["added"], 1)
        self.assertEqual(res["auto_todos"], 2)

        td = inbox_threads.get_thread("rec:rec:getnote:meeting_asr_01")
        assert td is not None
        rec = td["messages"][0]["recording"]
        # 自动从 summary 兜底提取时长和人数，并清洗头部重复元数据
        self.assertEqual(rec["duration_sec"], 44 * 60)
        self.assertEqual(rec["duration_label"], "44 分钟")
        self.assertEqual(rec["participant_count"], 5)
        self.assertNotIn("录音信息", rec["summary_display_md"])
        self.assertIn("核心结论", rec["summary_display_md"])

        by_title = {t["title"]: t for t in rec["tasks"]}
        # 运营负责人不再被错切成长句
        op_task = by_title["运营负责人：本周把 1.0 推到小红书内测"]
        self.assertEqual(op_task["assignee"], "运营负责人")
        self.assertEqual(op_task["relevance"], "other")
        # Tany 通过 1 字符首尾一致模糊匹配命中 Tiny，而 Toby 不会被误杀
        tany_1 = by_title["Tany：负责固定位置文案，去掉 AI 味"]
        tany_2 = by_title["Tany：下午对完后告知运营负责人结果"]
        toby = by_title["Toby：配合整理相关资料"]
        rev = by_title["大家确认下周五复盘时间"]
        self.assertEqual(tany_1["relevance"], "direct")
        self.assertEqual(tany_2["relevance"], "direct")
        self.assertEqual(toby["relevance"], "other")
        self.assertEqual(rev["relevance"], "review")

        # 逐条展开进「今天 / 小念待办」的 carry，review 进 maybe，counts.todos_open 准确计 2 条
        counts = inbox_store.get_counts()
        self.assertEqual(counts["todos_open"], 2)
        today = inbox_threads.build_today("today")
        rec_todos = [x for x in (today["carry"] + today["todos"]) if x["kind"] == "recording"]
        self.assertEqual(len(rec_todos), 2)
        rec_maybes = [x for x in today["maybe"] if x["kind"] == "recording"]
        self.assertEqual(len(rec_maybes), 1)

        # 单条勾选完成后 todos_open 减 1，另一条仍未完成
        done_res = inbox_recordings.toggle_recording_task_done("rec:getnote:meeting_asr_01", tany_1["id"], done=True)
        self.assertTrue(done_res["ok"])
        self.assertEqual(inbox_store.get_counts()["todos_open"], 1)

        # 忽略待确认任务后不再出现在 maybe
        dis_res = inbox_recordings.dismiss_recording_task("rec:getnote:meeting_asr_01", rev["id"])
        self.assertTrue(dis_res["ok"])
        today2 = inbox_threads.build_today("today")
        self.assertEqual([x for x in today2["maybe"] if x["kind"] == "recording"], [])

    def test_group_meeting_note_backfill_and_manual_collect(self) -> None:
        now = time.time()
        # 1. 准备本地共享目录模拟坚果云里的完整纪要与清洗后录音
        shared_root = Path(self._tmp.name) / "shared_drive"
        meeting_dir = shared_root / "00_team" / "12-15-AI工作流分享"
        meeting_dir.mkdir(parents=True, exist_ok=True)
        (meeting_dir / "会议纪要.md").write_text(
            "# 组织智能与 AI 工作流实战分享\n\n核心结论：统一团队工作流打包机制。\n",
            encoding="utf-8",
        )
        (meeting_dir / "清洗后录音.md").write_text(
            "主持人：今天大家一起对齐 AI 工作流打包规范。\nTiny：我来负责整理视频和 UI 工作流。",
            encoding="utf-8",
        )
        inbox_recordings.update_recordings_config({"owner_aliases": ["Tiny"], "shared_roots": [str(shared_root)]})

        # 2. 写入 3 条群聊消息：1 条带目录+Get笔记链接+TODO 的纪要，1 条带下一步分工的纪要，1 条普通群聊（不应被误判）
        inbox_store.upsert_messages(
            [
                {
                    "uid": "lark:om_note_1",
                    "source": "lark",
                    "account": "feishu",
                    "channel": "群聊:产品研发群",
                    "chat_id": "oc_demo_group",
                    "message_id": "om_note_1",
                    "sender_name": "小李",
                    "sender_id": "ou_demo_1",
                    "sender_type": "user",
                    "subject": "",
                    "content": (
                        "@_all\n\n今天下午（12-15）的《组织智能与 AI 工作流实战分享》会议纪要和清洗后录音已上传至坚果云：\n"
                        "00_team/12-15-AI工作流分享/\n"
                        "Get 笔记原声与原文：https://biji.com/note/share_note/demoNoteShare01\n\n"
                        "本次会议 TODO：\n"
                        "1. 小明：把开源仓库安装说明发群里。\n"
                        "2. Tiny：把最新版视频工作流与 UI 工作流打包成团队角色。\n"
                    ),
                    "msg_type": "text",
                    "sent_at": inbox_recordings._fmt_ts(now - 3600),
                    "received_ts": now - 3600,
                },
                {
                    "uid": "lark:om_note_2",
                    "source": "lark",
                    "account": "feishu",
                    "channel": "群聊:产品研发群",
                    "chat_id": "oc_demo_group",
                    "message_id": "om_note_2",
                    "sender_name": "小红",
                    "sender_id": "ou_demo_2",
                    "sender_type": "user",
                    "subject": "",
                    "content": (
                        "@_all\n\n今天下午《产品定位与初见方案》的会议纪要已整理好并同步：\n\n"
                        "核心要点速览：\n"
                        "- 产品形态：卡片聚合作为统一载体\n"
                        "- 下一步分工：Tiny 探索角色形象与初见原型；阿强重构聊天体验\n"
                    ),
                    "msg_type": "text",
                    "sent_at": inbox_recordings._fmt_ts(now - 1800),
                    "received_ts": now - 1800,
                },
                {
                    "uid": "lark:om_chat_normal",
                    "source": "lark",
                    "account": "feishu",
                    "channel": "群聊:产品研发群",
                    "chat_id": "oc_demo_group",
                    "message_id": "om_chat_normal",
                    "sender_name": "小红",
                    "sender_id": "ou_demo_2",
                    "sender_type": "user",
                    "subject": "",
                    "content": "@小李 帮大家对齐一下测试集，这两点我们明天下午一起看下，前面会议纪要里提过一句。",
                    "msg_type": "text",
                    "sent_at": inbox_recordings._fmt_ts(now - 900),
                    "received_ts": now - 900,
                },
            ]
        )

        # 3. 执行 7 天回扫：精准命中前 2 条，不误杀第 3 条普通群聊，且自动读取本地完整纪要和清洗后录音
        bf = inbox_recordings.backfill_group_recordings(days=7)
        self.assertTrue(bf["ok"])
        self.assertEqual(bf["added"], 2)
        self.assertEqual(bf["auto_todos"], 2)

        td1 = inbox_threads.get_thread("rec:rec:feishu_group_note:group_msg_om_note_1")
        assert td1 is not None
        rec1 = td1["messages"][0]["recording"]
        self.assertEqual(rec1["title"], "组织智能与 AI 工作流实战分享")
        self.assertEqual(rec1["source_url"], "https://biji.com/note/share_note/demoNoteShare01")
        self.assertIn("统一团队工作流打包机制", rec1["summary_md"])
        self.assertIn("视频和 UI 工作流", rec1["transcript"])

        td2 = inbox_threads.get_thread("rec:rec:feishu_group_note:group_msg_om_note_2")
        assert td2 is not None
        rec2 = td2["messages"][0]["recording"]
        self.assertTrue(any("Tiny 探索角色形象与初见原型" in t["title"] and t["added_to_todo"] for t in rec2["tasks"]))

        # 4. 重复回扫幂等不新增重复记录
        bf2 = inbox_recordings.backfill_group_recordings(days=7)
        self.assertEqual(bf2["added"], 0)

        # 5. 手动收入普通群消息为录音纪要
        col = inbox_recordings.collect_messages_as_recording(["lark:om_chat_normal"], title="测试集对齐记录")
        self.assertTrue(col["ok"])
        self.assertEqual(col["added"], 1)
        self.assertEqual(col["title"], "测试集对齐记录")


if __name__ == "__main__":
    unittest.main()
