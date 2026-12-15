#!/usr/bin/env python3
"""Zero-touch sandbox server for Daily Session Hub using temporary SQLite data."""

from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / "core"))

tmp = tempfile.mkdtemp(prefix="session-hub-sandbox-")
os.environ["SESSION_HUB_DATA_DIR"] = tmp

import hub_api  # noqa: E402
import hub_store  # noqa: E402

hub_store.init_config()
hub_store.init_db()

hub_store.add_note(
    "把 Tiny Inbox 的左右分栏质感复用到思维行囊，便签点一下直接新开会话。",
    tag="产品想法",
    pinned=True,
    source="sandbox",
)
hub_store.add_note(
    "周五和团队同步双人讨论组与项目群的归档边界，先出三句人话版开场。",
    tag="话术",
    pinned=False,
    source="sandbox",
)
hub_store.add_carryover(
    "复核培训课件的移动端折行",
    context="来源：晨间开工交接 · 今日重点",
    source_file="sandbox",
)
hub_store.add_carryover(
    "确认 H-018 思维行囊第一版交互体验",
    context="来源：系统看板 · 最高优先级",
    source_file="sandbox",
)

print(f"沙盒数据目录：{tmp}")
print("独立网页端：http://127.0.0.1:18798/?token=sandbox")
hub_api.serve(port=18798, fixed_token="sandbox", sandbox=True)
