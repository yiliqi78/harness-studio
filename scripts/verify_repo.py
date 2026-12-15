#!/usr/bin/env python3
"""Harness Studio — 仓库校验核心模块（Python >= 3.10 纯标准库，供 scripts/check.sh 与单元测试共用）。"""

from __future__ import annotations

import json
import os
import pathlib
import re
import subprocess
import sys
from typing import Any, Iterable

REPO_ROOT = pathlib.Path(__file__).resolve().parents[1]

PLACEHOLDER_USERS = {
    "xxx", "test", "user", "username", "yourname", "your-name",
    "example", "demo", "alice", "bob", "runner", "ci", "foo", "bar",
}

BINARY_EXTS = {
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".bmp",
    ".pdf", ".woff", ".woff2", ".ttf", ".otf", ".zip", ".gz", ".tar",
}

PATH_PATTERNS = [
    ("mac_user_path", re.compile(r"/Users/" + r"([A-Za-z0-9._-]+)")),
    ("linux_home_path", re.compile(r"/home/" + r"([A-Za-z0-9._-]+)")),
    (
        "win_user_path",
        re.compile(r"[A-Za-z]:(?:\\\\|\\|/)Users(?:\\\\|\\|/)" + r"([A-Za-z0-9._-]+)", re.IGNORECASE),
    ),
]

# 使用边界负向断言替代末尾 \b，避免以 '-' 或 '_' 结尾的密钥（如 AIza...- / sk-...-）逃逸检测
_TOK_PREFIX = r"(?<![A-Za-z0-9_-])"
_TOK_SUFFIX = r"(?![A-Za-z0-9_-])"

SECRET_PATTERNS = [
    ("feishu_chat_id", re.compile(r"\boc_" + r"[0-9a-f]{16,}\b", re.IGNORECASE)),
    ("feishu_open_id", re.compile(r"\bou_" + r"[0-9a-f]{16,}\b", re.IGNORECASE)),
    ("feishu_app_id", re.compile(r"\bcli_" + r"[0-9a-f]{12,}\b", re.IGNORECASE)),
    (
        "feishu_webhook",
        re.compile(
            r"open\.(?:feishu\.cn|larksuite\.com)/open-apis/bot/v2/hook/" + r"[0-9a-f-]{16,}",
            re.IGNORECASE,
        ),
    ),
    (
        "api_token",
        re.compile(
            _TOK_PREFIX
            + r"(?:"
            + r"sk-" + r"[A-Za-z0-9_-]{20,}"
            + r"|gh[pousr]_" + r"[A-Za-z0-9]{20,}"
            + r"|github_pat_" + r"[A-Za-z0-9_]{20,}"
            + r"|AIza" + r"[0-9A-Za-z_-]{35}"
            + r"|AKIA" + r"[0-9A-Z]{16}"
            + r"|xox(?:[baprs]|e\.1)-" + r"[A-Za-z0-9-]{10,}"
            + r")"
            + _TOK_SUFFIX
        ),
    ),
    (
        "private_key",
        re.compile(r"-----BEGIN " + r"(?:RSA |DSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----"),
    ),
]


def list_repo_files(root: pathlib.Path) -> list[str]:
    """列出已跟踪与未忽略的新文件（NUL 分隔，完整保留中文/非 ASCII 路径）。"""
    raw = subprocess.check_output(
        ["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
        cwd=str(root),
    )
    return sorted(f for f in raw.decode("utf-8", "surrogateescape").split("\x00") if f)


def _load_json_dict(path: pathlib.Path, rel_label: str, errors: list[str]) -> dict[str, Any] | None:
    if path.is_symlink() or not path.is_file():
        errors.append(f"缺少必需清单文件: {rel_label}")
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except Exception as exc:
        errors.append(f"{rel_label} JSON 解析失败: {exc}")
        return None
    if not isinstance(data, dict):
        errors.append(f"{rel_label} 顶层必须为 JSON 对象")
        return None
    return data


def check_syntax(root: pathlib.Path, files: Iterable[str] | None = None) -> tuple[int, int, list[str]]:
    """校验 Python（字节编译，兼容 UTF-8 BOM）与 JSON 文件语法。"""
    file_list = list(files) if files is not None else list_repo_files(root)
    py_count = 0
    json_count = 0
    errors: list[str] = []

    for rel in file_list:
        p = root / rel
        if p.is_symlink() or not p.is_file():
            continue
        if p.suffix == ".py":
            try:
                compile(p.read_bytes(), str(p), "exec")
                py_count += 1
            except SyntaxError as exc:
                errors.append(f"{rel}:{exc.lineno}: Python 语法错误: {exc.msg}")
        elif p.suffix == ".json":
            try:
                json.loads(p.read_text(encoding="utf-8"))
                json_count += 1
            except Exception as exc:
                errors.append(f"{rel}: JSON 语法错误: {exc}")

    return py_count, json_count, errors


def strip_yaml_scalar(raw_val: str) -> str:
    """解析单行 YAML 标量（支持带尾随 # 注释的引号值、拒绝空值/null/~）。"""
    val = raw_val.strip()
    if not val or val.startswith("#"):
        return ""
    if val[0] in ('"', "'"):
        quote = val[0]
        buf: list[str] = []
        i = 1
        closed = False
        while i < len(val):
            ch = val[i]
            if quote == '"' and ch == "\\" and i + 1 < len(val):
                buf.append(val[i + 1])
                i += 2
                continue
            if quote == "'" and ch == "'" and i + 1 < len(val) and val[i + 1] == "'":
                buf.append("'")
                i += 2
                continue
            if ch == quote:
                rest = val[i + 1 :].strip()
                if rest == "" or rest.startswith("#"):
                    closed = True
                    break
                return ""
            buf.append(ch)
            i += 1
        return "".join(buf).strip() if closed else ""
    val = re.sub(r"[ \t]+#.*$", "", val).strip()
    if val.lower() in {"null", "~"}:
        return ""
    return val


def validate_skill_frontmatter(path: pathlib.Path, expected_name: str = "") -> list[str]:
    """严格校验 SKILL.md YAML frontmatter（支持 BOM/CRLF/引号注释/多行块标量 | > |2）。"""
    errors: list[str] = []
    if not path.is_file():
        return [f"缺少技能文件: {path}"]

    txt = path.read_text(encoding="utf-8").lstrip("\ufeff").replace("\r\n", "\n")
    m = re.match(r"^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)", txt)
    if not m:
        return [f"{path} 缺少合法 YAML frontmatter（需以 --- 包裹）"]

    fm_lines = m.group(1).splitlines()
    name_val = ""
    has_desc = False
    i = 0
    while i < len(fm_lines):
        line = fm_lines[i]
        nm = re.match(r"^name:[ \t]*(.*)$", line)
        if nm:
            name_val = strip_yaml_scalar(nm.group(1))
            i += 1
            continue
        dm = re.match(r"^description:[ \t]*(.*)$", line)
        if dm:
            raw_desc = dm.group(1).strip()
            is_block_scalar = bool(
                re.fullmatch(r"[|>](?:[+-]?\d?|\d[+-]?)(?:[ \t]+#.*)?", raw_desc)
            )
            if not raw_desc or is_block_scalar:
                j = i + 1
                while j < len(fm_lines):
                    nxt = fm_lines[j]
                    if nxt.strip() == "":
                        j += 1
                        continue
                    if not re.match(r"^[ \t]+", nxt):
                        break
                    # 块标量(|/>)内的 # 属于正文内容；仅无块标量指示符的纯缩进续行忽略注释
                    if is_block_scalar or not nxt.lstrip().startswith("#"):
                        has_desc = True
                    j += 1
                i = j
                continue
            if strip_yaml_scalar(raw_desc):
                has_desc = True
            i += 1
            continue
        i += 1

    if not name_val:
        errors.append(f"{path} frontmatter 缺少非空 name 字段")
    elif expected_name and name_val != expected_name:
        errors.append(f"{path} frontmatter name ({name_val}) 与目录名 ({expected_name}) 不一致")
    if not has_desc:
        errors.append(f"{path} frontmatter 缺少非空 description 字段")
    return errors


def _parse_agents_routing_rows(agents_md: str) -> list[list[str]]:
    rows: list[list[str]] = []
    in_section = False
    saw_sep = False
    for line in agents_md.replace("\r\n", "\n").splitlines():
        stripped = line.strip()
        if stripped.startswith("## "):
            if "唤醒路由表" in stripped:
                in_section = True
                saw_sep = False
                continue
            if in_section:
                break
        if not in_section or not (stripped.startswith("|") and stripped.endswith("|")):
            continue
        cells = [c.strip() for c in stripped.strip("|").split("|")]
        if len(cells) < 4:
            continue
        if all(re.fullmatch(r":?-{3,}:?", c) for c in cells):
            saw_sep = True
            continue
        if saw_sep:
            rows.append(cells)
    return rows


def check_contracts(root: pathlib.Path, files: Iterable[str] | None = None) -> tuple[dict[str, int], list[str]]:
    """校验业务契约：catalog <-> plugin.json <-> AGENTS.md 双向路由 <-> PERSONA/SKILL/模板。"""
    errors: list[str] = []
    checked_skills: set[str] = set()

    def check_skill(path: pathlib.Path, expected_name: str) -> None:
        key = str(path.resolve()) if path.exists() else str(path)
        if key in checked_skills:
            return
        checked_skills.add(key)
        errors.extend(validate_skill_frontmatter(path, expected_name))

    catalog = _load_json_dict(root / "config" / "catalog.json", "config/catalog.json", errors)
    plugin_meta = _load_json_dict(root / "plugin" / "plugin.json", "plugin/plugin.json", errors)
    agents_path = root / "plugin" / "rules" / "AGENTS.md"
    if not agents_path.is_file():
        errors.append("缺少必需路由协议文件: plugin/rules/AGENTS.md")
        agents_md = ""
    else:
        agents_md = agents_path.read_text(encoding="utf-8")

    if catalog is None or plugin_meta is None or not agents_md:
        return {"modules": 0, "ports": 0, "sample_roles": 0}, errors

    routing_rows = _parse_agents_routing_rows(agents_md)
    if not routing_rows:
        errors.append("plugin/rules/AGENTS.md 未解析到唤醒路由表数据行")

    # 1. 根插件与套件版本号对齐 + logo + 根技能 + 根路由行
    if catalog.get("version") != plugin_meta.get("version"):
        errors.append(
            f"版本号漂移: config/catalog.json ({catalog.get('version')}) != plugin/plugin.json ({plugin_meta.get('version')})"
        )

    logo_rel = plugin_meta.get("logo")
    if not logo_rel or not (root / "plugin" / logo_rel).is_file():
        errors.append(f"plugin/plugin.json logo 缺失: {logo_rel}")

    root_skill_rel = "plugin/skills/harness-studio/SKILL.md"
    check_skill(root / root_skill_rel, "harness-studio")

    matched_rows: set[int] = set()
    root_row_idx = [idx for idx, row in enumerate(routing_rows) if f"`{root_skill_rel}`" in row[2]]
    if len(root_row_idx) != 1:
        errors.append(
            f"plugin/rules/AGENTS.md 根套件路由 `{root_skill_rel}` 匹配到 {len(root_row_idx)} 行（应为 1 行）"
        )
    else:
        matched_rows.add(root_row_idx[0])

    # 2. 校验 catalog.json 全部模块、端口唯一性、跨模块触发词唯一性及 AGENTS.md 双向对齐
    seen_ids: set[str] = set()
    seen_ports: dict[int, str] = {}
    seen_triggers: dict[str, str] = {}
    modules = catalog.get("modules") or []
    if not isinstance(modules, list) or not modules:
        errors.append("config/catalog.json modules 必须为非空列表")
        modules = []

    for mod in modules:
        if not isinstance(mod, dict):
            errors.append("config/catalog.json modules 包含非对象条目")
            continue
        mid = mod.get("id")
        if not mid:
            errors.append("config/catalog.json 存在无 id 的模块")
            continue
        if mid in seen_ids:
            errors.append(f"模块 id 重复: {mid}")
        seen_ids.add(mid)

        port = mod.get("port")
        if port is not None:
            if not isinstance(port, int) or isinstance(port, bool) or not (1024 <= port <= 65535):
                errors.append(f"模块 {mid} 端口非法: {port}")
            elif port in seen_ports:
                errors.append(f"端口冲突 {port}: {seen_ports[port]} 与 {mid}")
            else:
                seen_ports[port] = mid

        for field in ("personaPath", "sidecar"):
            rel = mod.get(field)
            if rel:
                p = root / rel
                if not p.is_file() or not p.read_text(encoding="utf-8").strip():
                    errors.append(f"模块 {mid} 声明的 {field} 不存在或为空: {rel}")

        if mod.get("backend"):
            cli_rel = mod["backend"].get("cli") if isinstance(mod["backend"], dict) else None
            if not cli_rel or not (root / cli_rel).is_file():
                errors.append(f"模块 {mid} 声明的 backend.cli 不存在: {cli_rel}")
            check_skill(root / "plugin" / "skills" / mid / "SKILL.md", mid)

        triggers = mod.get("triggers") or []
        for trig in triggers:
            key = trig.lower()
            if key in seen_triggers:
                errors.append(f"跨模块唤醒词冲突 {trig}: {seen_triggers[key]} 与 {mid}")
            else:
                seen_triggers[key] = mid

        if triggers:
            persona_rel = mod.get("personaPath") or ""
            matching_idx = [
                idx for idx, row in enumerate(routing_rows)
                if persona_rel and f"`{persona_rel}`" in row[2]
            ]
            if len(matching_idx) != 1:
                errors.append(
                    f"路由表漂移: {mid} 的人格入口 `{persona_rel}` 在 plugin/rules/AGENTS.md 路由表中匹配到 {len(matching_idx)} 行（应为 1 行）"
                )
            else:
                idx = matching_idx[0]
                matched_rows.add(idx)
                row = routing_rows[idx]
                row_triggers = set(re.findall(r"`([^`]+)`", row[0]))
                expected_triggers = set(triggers)
                if row_triggers != expected_triggers:
                    errors.append(
                        f"唤醒词双向漂移 ({mid}): 缺失={sorted(expected_triggers - row_triggers)} 多余={sorted(row_triggers - expected_triggers)}"
                    )
                row_ports = re.findall(r"`(\d+)`", row[3])
                expected_ports = [str(port)] if port is not None else []
                if row_ports != expected_ports:
                    errors.append(
                        f"路由端口双向漂移 ({mid}): 期望={expected_ports} 实际={row_ports}"
                    )

    # 3. 拦截 AGENTS.md 路由表里任何未匹配的孤立行（涵盖拼写错误与失效插件/技能行）
    for idx, row in enumerate(routing_rows):
        if idx not in matched_rows:
            errors.append(f"plugin/rules/AGENTS.md 存在未与 catalog.json 匹配的孤立路由行: {row[2]}")

    # 4. 校验 plugin/skills/ 下全部技能目录（拦截孤立技能目录）
    skills_root = root / "plugin" / "skills"
    if skills_root.is_dir():
        allowed_skills = {"harness-studio"} | seen_ids
        for sdir in sorted(d for d in skills_root.iterdir() if d.is_dir() and not d.name.startswith(".")):
            if sdir.name not in allowed_skills:
                errors.append(f"plugin/skills/{sdir.name} 未在 config/catalog.json 中注册")
            check_skill(sdir / "SKILL.md", sdir.name)

    # 5. 仅校验受控文件列表中的 plugin.json / sidecar.json / pack.json（尊重 .gitignore，不误扫临时目录）
    if files is not None:
        manifest_files = list(files)
    elif (root / ".git").exists():
        manifest_files = list_repo_files(root)
    else:
        manifest_files = sorted(
            str(p.relative_to(root).as_posix())
            for pattern in (
                "modules/*/plugin/plugin.json",
                "plugin/sidecars/*/sidecar.json",
                "modules/*/plugin/sidecars/*/sidecar.json",
                "shared/themes/*/pack.json",
            )
            for p in root.glob(pattern)
        )

    for rel in manifest_files:
        parts = pathlib.PurePosixPath(rel).parts
        if not parts:
            continue
        p = root / rel
        if len(parts) == 4 and parts[0] == "modules" and parts[2] == "plugin" and parts[3] == "plugin.json":
            data = _load_json_dict(p, rel, errors)
            if data is not None and not data.get("name"):
                errors.append(f"{rel} 缺少 name 字段")
        elif (
            (len(parts) == 4 and parts[0] == "plugin" and parts[1] == "sidecars" and parts[3] == "sidecar.json")
            or (
                len(parts) == 6
                and parts[0] == "modules"
                and parts[2] == "plugin"
                and parts[3] == "sidecars"
                and parts[5] == "sidecar.json"
            )
        ):
            data = _load_json_dict(p, rel, errors)
            if data is not None and (not data.get("command") or not isinstance(data.get("args"), list)):
                errors.append(f"{rel} 缺少合法 command / args 字段")
        elif len(parts) == 4 and parts[0] == "shared" and parts[1] == "themes" and parts[3] == "pack.json":
            data = _load_json_dict(p, rel, errors)
            if data is not None and (not data.get("id") or not data.get("variants")):
                errors.append(f"{rel} 缺少 id 或 variants 字段")

    # 6. 新手工作区模板完整性
    starter = root / "templates" / "starter-workspace"
    if not (starter / "AGENTS.md").is_file() or not (starter / "AGENTS.md").read_text(encoding="utf-8").strip():
        errors.append("缺少新手工作区模板 templates/starter-workspace/AGENTS.md")
    sample_roles = (
        [d for d in (starter / "06_Agents").iterdir() if d.is_dir() and not d.name.startswith(".")]
        if (starter / "06_Agents").is_dir()
        else []
    )
    if not sample_roles:
        errors.append("templates/starter-workspace/06_Agents 下缺少示例角色目录")

    stats = {
        "modules": len(modules),
        "ports": len(seen_ports),
        "sample_roles": len(sample_roles),
    }
    return stats, errors


def scan_privacy(root: pathlib.Path, files: Iterable[str] | None = None) -> tuple[int, list[str]]:
    """扫描仓库文本文件中的真实个人路径、飞书 ID/Webhook、密钥与私钥（输出严格脱敏）。"""
    file_list = list(files) if files is not None else list_repo_files(root)
    hits: list[str] = []
    scanned = 0

    for rel in file_list:
        p = root / rel
        if p.is_symlink() or not p.is_file() or p.suffix.lower() in BINARY_EXTS:
            continue
        try:
            text = p.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            continue
        scanned += 1
        for lineno, line in enumerate(text.splitlines(), 1):
            for label, rx in PATH_PATTERNS:
                for m in rx.finditer(line):
                    if m.group(1).lower() not in PLACEHOLDER_USERS:
                        hits.append(f"{rel}:{lineno} [{label}] {m.group(0)}")
            for label, rx in SECRET_PATTERNS:
                for m in rx.finditer(line):
                    val = m.group(0)
                    hits.append(f"{rel}:{lineno} [{label}] {val[:4]}*** (len={len(val)})")

    return scanned, hits


_REGEX_PRECEDING_CHARS = set("=(,:!&|?[;{}\n+-*%^~<>")
_REGEX_PRECEDING_KEYWORDS = {"return", "case", "throw", "in", "of", "typeof", "void", "delete", "new", "else", "do"}


def _strip_js_comments(src: str) -> str:
    """状态机剔除 JS 注释（正确跳过字符串、嵌套 ${...} 模板字符串与正则字面量）。"""
    out: list[str] = []
    n = len(src)
    i = 0
    last_sig = "\n"
    last_word = ""
    tpl_brace_stack: list[int] = []

    def consume_template() -> None:
        nonlocal i, last_sig, last_word
        while i < n:
            c = src[i]
            if c == "\\" and i + 1 < n:
                out.append(c)
                out.append(src[i + 1])
                i += 2
                continue
            if c == "`":
                out.append(c)
                i += 1
                last_sig = "`"
                last_word = ""
                return
            if c == "$" and i + 1 < n and src[i + 1] == "{":
                out.append("${")
                i += 2
                tpl_brace_stack.append(0)
                last_sig = "{"
                last_word = ""
                return
            out.append(c)
            i += 1

    while i < n:
        ch = src[i]
        nxt = src[i + 1] if i + 1 < n else ""

        # 行注释
        if ch == "/" and nxt == "/":
            i += 2
            while i < n and src[i] != "\n":
                i += 1
            continue

        # 块注释
        if ch == "/" and nxt == "*":
            i += 2
            while i < n and not (src[i] == "*" and i + 1 < n and src[i + 1] == "/"):
                if src[i] == "\n":
                    out.append("\n")
                i += 1
            i += 2
            continue

        # 模板字符串（支持 ${...} 表达式嵌套）
        if ch == "`":
            out.append(ch)
            i += 1
            consume_template()
            continue

        # 模板表达式花括号深度跟踪
        if tpl_brace_stack:
            if ch == "{":
                tpl_brace_stack[-1] += 1
                out.append(ch)
                last_sig = "{"
                last_word = ""
                i += 1
                continue
            if ch == "}":
                out.append(ch)
                i += 1
                if tpl_brace_stack[-1] > 0:
                    tpl_brace_stack[-1] -= 1
                    last_sig = "}"
                    last_word = ""
                else:
                    tpl_brace_stack.pop()
                    consume_template()
                continue

        # 单/双引号字符串字面量
        if ch in ("'", '"'):
            quote = ch
            out.append(ch)
            i += 1
            while i < n:
                c = src[i]
                out.append(c)
                if c == "\\" and i + 1 < n:
                    out.append(src[i + 1])
                    i += 2
                    continue
                i += 1
                if c == quote:
                    break
            last_sig = quote
            last_word = ""
            continue

        # 正则字面量（根据前一个有效 token 区分除法与正则）
        if ch == "/" and (last_sig in _REGEX_PRECEDING_CHARS or last_word in _REGEX_PRECEDING_KEYWORDS):
            out.append(ch)
            i += 1
            in_class = False
            while i < n:
                c = src[i]
                out.append(c)
                if c == "\\" and i + 1 < n:
                    out.append(src[i + 1])
                    i += 2
                    continue
                if c == "[":
                    in_class = True
                elif c == "]":
                    in_class = False
                elif c == "/" and not in_class:
                    i += 1
                    break
                elif c == "\n":
                    i += 1
                    break
                i += 1
            last_sig = "/"
            last_word = ""
            continue

        out.append(ch)
        if ch.isalnum() or ch in ("_", "$"):
            if last_sig.isalnum() or last_sig in ("_", "$"):
                last_word += ch
            else:
                last_word = ch
            last_sig = ch
        elif not ch.isspace():
            last_sig = ch
            last_word = ""
        elif ch == "\n":
            if last_sig not in (")", "]", "}", "'", '"', "`") and not (last_sig.isalnum() or last_sig in ("_", "$")):
                last_sig = "\n"
        i += 1

    return "".join(out)


def discover_tests(root: pathlib.Path, files: Iterable[str] | None = None) -> tuple[dict[str, list[str]], list[str]]:
    """基于 git 受控文件自动发现 Node 纯单测、jsdom 单测与 Python 单测。"""
    file_list = list(files) if files is not None else list_repo_files(root)
    pure_node: list[str] = []
    jsdom_node: list[str] = []
    py_tests: list[str] = []
    errors: list[str] = []

    cjs_jsdom_rx = re.compile(
        r"""(?:require|createRequire\s*\([^)]*\))\s*\(\s*['"]jsdom['"]\s*\)"""
    )
    esm_jsdom_rx = re.compile(r"""(?:from\s+['"]jsdom['"]|import\s*\(\s*['"]jsdom['"]\s*\))""")

    for rel in file_list:
        p = root / rel
        if p.is_symlink() or not p.is_file():
            continue
        parts = pathlib.PurePosixPath(rel).parts
        in_test_tree = (
            (len(parts) >= 2 and parts[0] == "tests")
            or (len(parts) >= 4 and parts[0] == "modules" and parts[2] == "tests")
        )
        if not in_test_tree:
            continue

        name = parts[-1]
        if name.endswith(".test.cjs") or name.endswith(".test.mjs"):
            try:
                raw_src = p.read_text(encoding="utf-8")
            except UnicodeDecodeError as exc:
                errors.append(f"{rel}: 无法以 UTF-8 读取测试文件: {exc}")
                continue
            code = _strip_js_comments(raw_src)
            if esm_jsdom_rx.search(code):
                # Node ESM 按规范忽略 NODE_PATH，隔离依赖模式下必挂，显式指引改用 createRequire / CJS
                errors.append(
                    f"{rel}: 检测到 ESM 方式加载 jsdom（Node ESM 不读取 NODE_PATH）。"
                    "请改用 `.test.cjs` + `require('jsdom')` 或 `createRequire(import.meta.url)('jsdom')`。"
                )
            elif cjs_jsdom_rx.search(code):
                jsdom_node.append(rel)
            else:
                pure_node.append(rel)
        elif name.startswith("test_") and name.endswith(".py"):
            py_tests.append(rel)

    return {
        "pure_node": pure_node,
        "jsdom_node": jsdom_node,
        "python": py_tests,
    }, errors


def assert_smoke(
    iso_studio: pathlib.Path,
    doctor_json: pathlib.Path,
    config_json: pathlib.Path,
    theme_json: pathlib.Path,
    theme_reset_json: pathlib.Path,
    diag_md: pathlib.Path,
    feedback_md: pathlib.Path,
    real_home: str | None = None,
) -> list[str]:
    """校验隔离环境新用户主链路与脱敏报告业务承诺。"""
    errors: list[str] = []
    doctor = json.loads(doctor_json.read_text(encoding="utf-8"))
    cfg = json.loads(config_json.read_text(encoding="utf-8"))
    theme_set = json.loads(theme_json.read_text(encoding="utf-8"))
    theme_reset = json.loads(theme_reset_json.read_text(encoding="utf-8"))
    diag_txt = diag_md.read_text(encoding="utf-8")
    feedback_txt = feedback_md.read_text(encoding="utf-8")

    checks = {c["id"]: c["status"] for c in doctor.get("checks", [])}
    if checks.get("node") != "pass":
        errors.append(f"doctor node check != pass: {checks}")
    if checks.get("python3") != "pass":
        errors.append(f"doctor python3 check != pass: {checks}")

    ws = iso_studio / "workspace"
    for sub in ("00_Inbox", "01_Projects", "06_Agents"):
        if not (ws / sub).is_dir():
            errors.append(f"缺少工作区目录: {ws / sub}")
    if not (ws / "AGENTS.md").is_file():
        errors.append("缺少初始化后的 workspace/AGENTS.md")
    roles = (
        [d for d in (ws / "06_Agents").iterdir() if d.is_dir() and not d.name.startswith(".")]
        if (ws / "06_Agents").is_dir()
        else []
    )
    if not roles:
        errors.append("init-workspace 未生成示例角色")

    enabled = cfg.get("enabledModules") or {}
    if enabled.get("tiny-inbox") is not True:
        errors.append(f"enable tiny-inbox 未生效: {enabled}")
    if enabled.get("praise-me") is not False:
        errors.append(f"disable praise-me 未生效: {enabled}")

    if theme_set.get("global", {}).get("family") != "archive" or theme_set.get("global", {}).get("appearance") != "dark":
        errors.append(f"theme set archive dark 未生效: {theme_set}")
    if theme_reset.get("global", {}).get("family") != "suite" or theme_reset.get("global", {}).get("variant") != "spring":
        errors.append(f"theme reset 未生效: {theme_reset}")

    if len(diag_txt.strip()) <= 100:
        errors.append("diagnostic 输出过短")
    if len(feedback_txt.strip()) <= 100:
        errors.append("feedback 输出过短")

    home_val = real_home if real_home is not None else os.path.expanduser("~")
    if len(home_val) > 1 and home_val != "/root":
        if home_val in diag_txt:
            errors.append("diagnostic 报告泄露了真实 HOME 绝对路径")
        if home_val in feedback_txt:
            errors.append("feedback 报告泄露了真实 HOME 绝对路径")

    return errors


def main(argv: list[str] | None = None) -> int:
    args = list(argv) if argv is not None else sys.argv[1:]
    root = REPO_ROOT

    if len(args) >= 2 and args[0] == "--root":
        root = pathlib.Path(args[1]).resolve()
        args = args[2:]

    if not args:
        print("用法: verify_repo.py [--root DIR] <syntax|contracts|privacy|discover-tests|smoke-assert> ...", file=sys.stderr)
        return 2

    cmd = args[0]

    if cmd == "syntax":
        py_cnt, json_cnt, errs = check_syntax(root)
        if errs:
            for e in errs:
                print(f"  [FAIL] {e}", file=sys.stderr)
            return 1
        print(f"  Python syntax OK: {py_cnt} files")
        print(f"  JSON syntax OK: {json_cnt} files")
        return 0

    if cmd == "contracts":
        stats, errs = check_contracts(root)
        if errs:
            for e in errs:
                print(f"  [FAIL] {e}", file=sys.stderr)
            return 1
        print(
            f"  Contract OK: {stats['modules']} modules, {stats['ports']} unique ports, "
            f"AGENTS.md bidirectional rows aligned, {stats['sample_roles']} starter sample role(s)"
        )
        return 0

    if cmd == "privacy":
        scanned, hits = scan_privacy(root)
        if hits:
            print("  [FAIL] 发现疑似隐私路径或敏感凭证：", file=sys.stderr)
            for h in hits:
                print(f"    - {h}", file=sys.stderr)
            return 1
        print(f"  Privacy scan OK: {scanned} text files clean (including non-ASCII paths)")
        return 0

    if cmd == "discover-tests":
        if len(args) != 2 or args[1] not in {"pure_node", "jsdom_node", "python"}:
            print("用法: verify_repo.py discover-tests <pure_node|jsdom_node|python>", file=sys.stderr)
            return 2
        found, errs = discover_tests(root)
        if errs:
            for e in errs:
                print(f"  [FAIL] {e}", file=sys.stderr)
            return 1
        for item in found[args[1]]:
            print(item)
        return 0

    if cmd == "smoke-assert":
        if len(args) != 8:
            print("用法: verify_repo.py smoke-assert <iso> <doctor> <cfg> <theme> <reset> <diag> <feedback>", file=sys.stderr)
            return 2
        errs = assert_smoke(*(pathlib.Path(a) for a in args[1:8]))
        if errs:
            for e in errs:
                print(f"  [FAIL] {e}", file=sys.stderr)
            return 1
        print("  Smoke & sanitization assertions OK")
        return 0

    print(f"未知子命令: {cmd}", file=sys.stderr)
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
