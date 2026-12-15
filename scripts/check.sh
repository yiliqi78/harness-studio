#!/usr/bin/env bash
# Harness Studio — 统一质量与业务契约校验脚本（本地与 GitHub Actions CI 共用）
#
# 用法:
#   ./scripts/check.sh                             # 本地完整校验（若无 jsdom 则自动跳过浮窗 DOM 测试并提示）
#   ./scripts/check.sh --strict                    # 严格模式（缺 jsdom 直接失败；CI=true 时自动开启）
#   ./scripts/check.sh --base <ref> [--head <ref>] # 指定 git 基准/目标提交用于 git diff --check（CI 使用）
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO_ROOT"

STRICT=0
if [[ "${CI:-}" == "true" || "${CI:-}" == "1" ]]; then
  STRICT=1
fi
BASE_REF=""
HEAD_REF="HEAD"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --strict)
      STRICT=1
      shift
      ;;
    --base)
      BASE_REF="${2:-}"
      if [[ -z "$BASE_REF" ]]; then
        echo "[FAIL] --base 需要提供一个 git ref 或 commit SHA" >&2
        exit 2
      fi
      shift 2
      ;;
    --head)
      HEAD_REF="${2:-}"
      if [[ -z "$HEAD_REF" ]]; then
        echo "[FAIL] --head 需要提供一个 git ref 或 commit SHA" >&2
        exit 2
      fi
      shift 2
      ;;
    -h|--help)
      sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "[FAIL] 未知参数: $1（运行 ./scripts/check.sh --help 查看用法）" >&2
      exit 2
      ;;
  esac
done

export PYTHONDONTWRITEBYTECODE=1

TMP_WORK="$(mktemp -d "${TMPDIR:-/tmp}/harness-studio-check.XXXXXX")"
cleanup() {
  rm -rf "$TMP_WORK"
}
trap cleanup EXIT

START_TS="$(date +%s)"
step() {
  echo
  echo "==> $1"
}

# ---------------------------------------------------------------------------
# [1/8] 运行时最低版本 + 全仓 Shell / JS / Python / JSON 语法校验
# ---------------------------------------------------------------------------
step "[1/8] 运行时版本与全仓语法校验 (Node >= 22 / Python >= 3.10 / Shell / JSON)"

command -v node >/dev/null 2>&1 || { echo "[FAIL] 未找到 node（需要 >= 22）" >&2; exit 1; }
command -v python3 >/dev/null 2>&1 || { echo "[FAIL] 未找到 python3（需要 >= 3.10）" >&2; exit 1; }

NODE_MAJOR="$(node -p 'parseInt(process.versions.node.split(".")[0], 10)')"
if [[ "$NODE_MAJOR" -lt 22 ]]; then
  echo "[FAIL] Node.js 需要 >= 22，当前为 $(node -v)" >&2
  exit 1
fi
python3 -c 'import sys; assert sys.version_info >= (3, 10), f"Python 需要 >= 3.10，当前为 {sys.version}"'
echo "  Runtime: node $(node -v), $(python3 --version)"

# 使用 git ls-files -z 统一获取所有已跟踪 + 未忽略的新文件（避免跳过 .github/ 或误扫 .gitignore 临时目录，并正确处理中文路径）
sh_count=0
js_count=0
while IFS= read -r -d '' rel_file; do
  [[ -f "$rel_file" && ! -L "$rel_file" ]] || continue
  case "$rel_file" in
    *.sh)
      bash -n "$rel_file"
      sh_count=$((sh_count + 1))
      ;;
    *.js|*.cjs|*.mjs)
      node --check "$rel_file"
      js_count=$((js_count + 1))
      ;;
  esac
done < <(git ls-files -z --cached --others --exclude-standard)
echo "  Shell syntax OK: ${sh_count} files"
echo "  JS/CJS/MJS syntax OK: ${js_count} files"

python3 - <<'PY'
import json
import pathlib
import subprocess

root = pathlib.Path(".")
raw = subprocess.check_output(
    ["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
)
files = [f for f in raw.decode("utf-8").split("\x00") if f]

py_count = 0
json_count = 0
for rel in sorted(files):
    p = root / rel
    if p.is_symlink() or not p.is_file():
        continue
    if p.suffix == ".py":
        compile(p.read_text(encoding="utf-8"), str(p), "exec")
        py_count += 1
    elif p.suffix == ".json":
        json.loads(p.read_text(encoding="utf-8"))
        json_count += 1

print(f"  Python syntax OK: {py_count} files")
print(f"  JSON syntax OK: {json_count} files")
PY

# ---------------------------------------------------------------------------
# [2/8] 业务契约与清单一致性校验（catalog <-> AGENTS.md <-> PERSONA/SKILL/模板）
# ---------------------------------------------------------------------------
step "[2/8] 业务契约与清单一致性校验 (catalog / AGENTS.md / PERSONA / SKILL / starter)"

python3 - <<'PY'
import json
import pathlib
import re
import sys

root = pathlib.Path(".")
errors = []

def check_skill_frontmatter(path: pathlib.Path, expected_name: str = "") -> None:
    if not path.is_file():
        errors.append(f"缺少技能文件: {path}")
        return
    txt = path.read_text(encoding="utf-8").lstrip("\ufeff").replace("\r\n", "\n")
    m = re.match(r"^---\n([\s\S]*?)\n---(?:\n|$)", txt)
    if not m:
        errors.append(f"{path} 缺少合法 YAML frontmatter（需以 --- 包裹）")
        return
    fm = m.group(1)
    name_m = re.search(r"(?m)^name:\s*(\S+)\s*$", fm)
    desc_m = re.search(
        r"(?m)^description:\s*(?:\S+|[|>][+-]?\s*\n[ \t]+\S+|\n[ \t]+\S+)",
        fm,
    )
    if not name_m:
        errors.append(f"{path} frontmatter 缺少 name 字段")
    elif expected_name and name_m.group(1).strip("\"'") != expected_name:
        errors.append(
            f"{path} frontmatter name ({name_m.group(1)}) 与目录名 ({expected_name}) 不一致"
        )
    if not desc_m:
        errors.append(f"{path} frontmatter 缺少非空 description 字段")

catalog_path = root / "config" / "catalog.json"
plugin_json_path = root / "plugin" / "plugin.json"
agents_md_path = root / "plugin" / "rules" / "AGENTS.md"

catalog = json.loads(catalog_path.read_text(encoding="utf-8"))
plugin_meta = json.loads(plugin_json_path.read_text(encoding="utf-8"))
agents_md = agents_md_path.read_text(encoding="utf-8").replace("\r\n", "\n")

# 解析 plugin/rules/AGENTS.md 中的 Markdown 路由表行（按行校验，避免跨行错位/端口互换）
agents_table_rows = []
for line in agents_md.splitlines():
    stripped = line.strip()
    if not (stripped.startswith("|") and stripped.endswith("|")):
        continue
    cells = [c.strip() for c in stripped.strip("|").split("|")]
    if len(cells) >= 4 and not all(re.fullmatch(r":?-{3,}:?", c) for c in cells):
        agents_table_rows.append(cells)

# 1. 根插件与套件版本号对齐 + logo 文件 + 根技能 frontmatter
if catalog.get("version") != plugin_meta.get("version"):
    errors.append(
        f"版本号漂移: config/catalog.json ({catalog.get('version')}) != plugin/plugin.json ({plugin_meta.get('version')})"
    )

logo_rel = plugin_meta.get("logo")
if not logo_rel or not (root / "plugin" / logo_rel).is_file():
    errors.append(f"plugin/plugin.json logo 缺失: {logo_rel}")

check_skill_frontmatter(root / "plugin" / "skills" / "harness-studio" / "SKILL.md", "harness-studio")

# 2. 校验 catalog.json 全部模块声明、端口唯一性、文件存在性及 AGENTS.md 同行路由对齐
seen_ids = set()
seen_ports = {}
modules = catalog.get("modules") or []
if not modules:
    errors.append("config/catalog.json modules 为空")

for mod in modules:
    mid = mod.get("id")
    if not mid:
        errors.append("config/catalog.json 存在无 id 的模块")
        continue
    if mid in seen_ids:
        errors.append(f"模块 id 重复: {mid}")
    seen_ids.add(mid)

    port = mod.get("port")
    if port is not None:
        if not isinstance(port, int) or not (1024 <= port <= 65535):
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

    backend = mod.get("backend")
    if backend:
        cli_rel = backend.get("cli")
        if not cli_rel or not (root / cli_rel).is_file():
            errors.append(f"模块 {mid} 声明的 backend.cli 不存在: {cli_rel}")
        check_skill_frontmatter(root / "plugin" / "skills" / mid / "SKILL.md", mid)

    # 业务契约：catalog 里的 @@唤醒词、personaPath、端口必须同时落在 AGENTS.md 同一路由表行内
    triggers = mod.get("triggers") or []
    if triggers:
        persona_rel = mod.get("personaPath") or ""
        matching_rows = [
            row for row in agents_table_rows
            if persona_rel and f"`{persona_rel}`" in row[2]
        ]
        if len(matching_rows) != 1:
            errors.append(
                f"路由表漂移: {mid} 的人格入口 `{persona_rel}` 在 plugin/rules/AGENTS.md 路由表中匹配到 {len(matching_rows)} 行（应为 1 行）"
            )
        else:
            row = matching_rows[0]
            trigger_cell, port_cell = row[0], row[3]
            row_triggers = set(re.findall(r"`([^`]+)`", trigger_cell))
            for trig in triggers:
                if trig not in row_triggers:
                    errors.append(
                        f"唤醒词漂移: {mid} 的 `{trig}` 未出现在 plugin/rules/AGENTS.md 对应路由行 ({trigger_cell})"
                    )
            if port is not None and f"`{port}`" not in port_cell:
                errors.append(
                    f"路由端口漂移: {mid} 的端口 `{port}` 未出现在 plugin/rules/AGENTS.md 对应路由行 ({port_cell})"
                )

# 3. 校验各模块 plugin.json / sidecar.json 与主题 pack.json 必填字段
for pj in sorted(root.glob("modules/*/plugin/plugin.json")):
    data = json.loads(pj.read_text(encoding="utf-8"))
    if not data.get("name"):
        errors.append(f"{pj} 缺少 name 字段")

for sj in sorted(root.rglob("sidecar.json")):
    if any(part in {".git", "node_modules"} for part in sj.parts):
        continue
    data = json.loads(sj.read_text(encoding="utf-8"))
    if not data.get("command") or not isinstance(data.get("args"), list):
        errors.append(f"{sj} 缺少合法 command / args 字段")

for pk in sorted(root.glob("shared/themes/*/pack.json")):
    data = json.loads(pk.read_text(encoding="utf-8"))
    if not data.get("id") or not data.get("variants"):
        errors.append(f"{pk} 缺少 id 或 variants 字段")

# 4. 新手工作区模板完整性
starter = root / "templates" / "starter-workspace"
if not (starter / "AGENTS.md").is_file() or not (starter / "AGENTS.md").read_text(encoding="utf-8").strip():
    errors.append("缺少新手工作区模板 templates/starter-workspace/AGENTS.md")
sample_roles = [
    d for d in (starter / "06_Agents").iterdir()
    if d.is_dir() and not d.name.startswith(".")
] if (starter / "06_Agents").is_dir() else []
if not sample_roles:
    errors.append("templates/starter-workspace/06_Agents 下缺少示例角色目录")

if errors:
    for e in errors:
        print(f"  [FAIL] {e}", file=sys.stderr)
    sys.exit(1)

print(
    f"  Contract OK: {len(modules)} modules, {len(seen_ports)} unique ports, "
    f"AGENTS.md row-level triggers/ports aligned, {len(sample_roles)} starter sample role(s)"
)
PY

# ---------------------------------------------------------------------------
# [3/8] 开源防隐私与密钥泄露扫描
# ---------------------------------------------------------------------------
step "[3/8] 开源防隐私与密钥泄露扫描 (个人路径 / 飞书 ID / 密钥)"

python3 - <<'PY'
import pathlib
import re
import subprocess
import sys

root = pathlib.Path(".")
raw = subprocess.check_output(
    ["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
)
tracked = [f for f in raw.decode("utf-8").split("\x00") if f]

# 允许文档与测试固件中的合成占位用户名，拒绝真实本机用户名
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
    ("win_user_path", re.compile(r"[A-Za-z]:(?:\\\\|\\|/)Users(?:\\\\|\\|/)" + r"([A-Za-z0-9._-]+)")),
]

SECRET_PATTERNS = [
    ("feishu_chat_id", re.compile(r"\boc_" + r"[0-9a-f]{16,}\b", re.IGNORECASE)),
    ("feishu_open_id", re.compile(r"\bou_" + r"[0-9a-f]{16,}\b", re.IGNORECASE)),
    ("feishu_app_id", re.compile(r"\bcli_" + r"[0-9a-f]{12,}\b", re.IGNORECASE)),
    ("feishu_webhook", re.compile(
        r"open\.(?:feishu\.cn|larksuite\.com)/open-apis/bot/v2/hook/" + r"[0-9a-f-]{16,}",
        re.IGNORECASE,
    )),
    ("api_token", re.compile(
        r"\b(?:sk-" + r"[A-Za-z0-9_-]{20,}|ghp_" + r"[A-Za-z0-9]{20,}|github_pat_" + r"[A-Za-z0-9_]{20,}|AIza" + r"[0-9A-Za-z_-]{35}|xox[baprs]-" + r"[A-Za-z0-9-]{10,})\b"
    )),
    ("private_key", re.compile(
        r"-----BEGIN " + r"(?:RSA |DSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----"
    )),
]

hits = []
scanned = 0

for rel in tracked:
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
                uname = m.group(1).lower()
                if uname not in PLACEHOLDER_USERS:
                    hits.append(f"{rel}:{lineno} [{label}] {m.group(0)}")
        for label, rx in SECRET_PATTERNS:
            for m in rx.finditer(line):
                hits.append(f"{rel}:{lineno} [{label}] {m.group(0)[:24]}...")

if hits:
    print("  [FAIL] 发现疑似隐私路径或敏感凭证：", file=sys.stderr)
    for h in hits:
        print(f"    - {h}", file=sys.stderr)
    sys.exit(1)

print(f"  Privacy scan OK: {scanned} text files clean (including non-ASCII paths)")
PY

# ---------------------------------------------------------------------------
# [4/8] Git Diff 空白与冲突标记检查
# ---------------------------------------------------------------------------
step "[4/8] Git Diff 空白与冲突标记检查 (git diff --check)"

if [[ -n "$BASE_REF" ]]; then
  if git rev-parse --verify "${BASE_REF}^{commit}" >/dev/null 2>&1 \
    && git rev-parse --verify "${HEAD_REF}^{commit}" >/dev/null 2>&1; then
    git diff --check "${BASE_REF}...${HEAD_REF}"
    echo "  git diff --check ${BASE_REF}...${HEAD_REF} OK"
  else
    echo "  [WARN] 提交区间 ${BASE_REF}...${HEAD_REF} 不可解析，回退为工作区检查"
    git diff --check
    git diff --cached --check
  fi
else
  git diff --check
  git diff --cached --check
  if git rev-parse --verify origin/main >/dev/null 2>&1; then
    MERGE_BASE="$(git merge-base origin/main HEAD 2>/dev/null || true)"
    if [[ -n "$MERGE_BASE" && "$MERGE_BASE" != "$(git rev-parse HEAD)" ]]; then
      git diff --check "${MERGE_BASE}..HEAD"
    fi
  fi
  echo "  git diff --check OK"
fi

# ---------------------------------------------------------------------------
# [5/8] Node 零依赖单元测试（自动发现 tests/ 与 modules/*/tests/）
# ---------------------------------------------------------------------------
step "[5/8] Node 零依赖单元测试"

PURE_NODE_TESTS=()
JSDOM_NODE_TESTS=()

while IFS= read -r tfile; do
  if grep -qE "require\(['\"]jsdom['\"]\)" "$tfile"; then
    JSDOM_NODE_TESTS+=("$tfile")
  else
    PURE_NODE_TESTS+=("$tfile")
  fi
done < <(find tests modules -maxdepth 3 -type f -name '*.test.cjs' 2>/dev/null | sort)

if [[ "${#PURE_NODE_TESTS[@]}" -eq 0 ]]; then
  echo "[FAIL] 未发现任何纯 Node 单元测试 (*.test.cjs)" >&2
  exit 1
fi

for tfile in "${PURE_NODE_TESTS[@]}"; do
  echo "  -> node --test $tfile"
  node --test "$tfile"
done

# ---------------------------------------------------------------------------
# [6/8] Node 浮窗 DOM 单元测试（自动发现依赖 jsdom 的 *.test.cjs）
# ---------------------------------------------------------------------------
step "[6/8] Node 浮窗 DOM 测试 (jsdom)"

TOTAL_JSDOM="${#JSDOM_NODE_TESTS[@]}"
if [[ "$TOTAL_JSDOM" -gt 0 ]]; then
  if node -e "require.resolve('jsdom')" >/dev/null 2>&1; then
    for tfile in "${JSDOM_NODE_TESTS[@]}"; do
      echo "  -> node --test $tfile"
      node --test "$tfile"
    done
  elif [[ "$STRICT" -eq 1 ]]; then
    echo "[FAIL] 严格模式/CI 下缺少 jsdom，无法运行 ${TOTAL_JSDOM} 项浮窗 DOM 测试。" >&2
    echo "       可执行: npm --prefix /tmp/hs-test-deps install --no-save --ignore-scripts jsdom@29.1.1 && NODE_PATH=/tmp/hs-test-deps/node_modules ./scripts/check.sh --strict" >&2
    exit 1
  else
    echo "  [SKIP] 本地未检测到 jsdom，已跳过 ${TOTAL_JSDOM} 项浮窗 DOM 测试（CI 将强制执行）。"
    echo "         如需本地补跑，运行："
    echo "         npm --prefix /tmp/hs-test-deps install --no-save --ignore-scripts jsdom@29.1.1 && NODE_PATH=/tmp/hs-test-deps/node_modules ./scripts/check.sh --strict"
  fi
else
  echo "  未发现 jsdom 浮窗测试，跳过"
fi

# ---------------------------------------------------------------------------
# [7/8] Python 单元测试（自动发现 tests/ 与 modules/*/tests/）
# ---------------------------------------------------------------------------
step "[7/8] Python 单元测试"

PY_TEST_DIRS=()
if [[ -d "tests" && -n "$(find tests -maxdepth 1 -type f -name 'test_*.py')" ]]; then
  PY_TEST_DIRS+=("tests")
fi
while IFS= read -r tdir; do
  if [[ -n "$(find "$tdir" -maxdepth 1 -type f -name 'test_*.py')" ]]; then
    PY_TEST_DIRS+=("$tdir")
  fi
done < <(find modules -maxdepth 2 -type d -name 'tests' 2>/dev/null | sort)

if [[ "${#PY_TEST_DIRS[@]}" -eq 0 ]]; then
  echo "[FAIL] 未发现任何 Python 单元测试 (test_*.py)" >&2
  exit 1
fi

for tdir in "${PY_TEST_DIRS[@]}"; do
  echo "  -> python3 -m unittest discover -s $tdir -p 'test_*.py' -v"
  python3 -m unittest discover -s "$tdir" -p 'test_*.py' -v
done

# ---------------------------------------------------------------------------
# [8/8] 隔离环境新用户主链路 + 脱敏诊断承诺冒烟测试
# ---------------------------------------------------------------------------
step "[8/8] 隔离环境新用户主链路与脱敏烟测 (CLI + install.sh --dry-run)"

ISO_STUDIO="$TMP_WORK/studio-home"
ISO_GEMINI="$TMP_WORK/fake-gemini"
mkdir -p "$ISO_STUDIO" "$ISO_GEMINI"

DOCTOR_JSON="$TMP_WORK/doctor.json"
DIAG_MD="$TMP_WORK/diagnostic.md"
FEEDBACK_MD="$TMP_WORK/feedback.md"
CONFIG_JSON="$TMP_WORK/config.json"
THEME_JSON="$TMP_WORK/theme.json"
THEME_RESET_JSON="$TMP_WORK/theme-reset.json"

run_iso() {
  env -u HARNESS_THEME_FILE -u HARNESS_WORKSPACE_DIR \
    HARNESS_STUDIO_HOME="$ISO_STUDIO" \
    ANTIGRAVITY_GEMINI_DIR="$ISO_GEMINI" \
    "$@"
}

run_iso node tools/cli.mjs doctor --json > "$DOCTOR_JSON"
run_iso node tools/cli.mjs init-workspace
run_iso node tools/cli.mjs enable tiny-inbox >/dev/null
run_iso node tools/cli.mjs disable praise-me >/dev/null
run_iso node tools/cli.mjs config > "$CONFIG_JSON"
run_iso node tools/cli.mjs theme set archive --appearance dark --json > "$THEME_JSON"
run_iso node tools/cli.mjs theme reset --json > "$THEME_RESET_JSON"
run_iso node tools/cli.mjs status >/dev/null
run_iso node tools/cli.mjs diagnostic > "$DIAG_MD"
run_iso node tools/cli.mjs feedback --title "ci-smoke" --out "$FEEDBACK_MD" >/dev/null

DRY_OUT="$(run_iso ./install.sh --dry-run)"
grep -q '\[DRY-RUN\]' <<<"$DRY_OUT" || {
  echo "[FAIL] ./install.sh --dry-run 未输出 [DRY-RUN] 标记" >&2
  exit 1
}

python3 - "$ISO_STUDIO" "$DOCTOR_JSON" "$CONFIG_JSON" "$THEME_JSON" "$THEME_RESET_JSON" "$DIAG_MD" "$FEEDBACK_MD" <<'PY'
import json
import os
import pathlib
import sys

iso_studio = pathlib.Path(sys.argv[1])
doctor = json.loads(pathlib.Path(sys.argv[2]).read_text(encoding="utf-8"))
cfg = json.loads(pathlib.Path(sys.argv[3]).read_text(encoding="utf-8"))
theme_set = json.loads(pathlib.Path(sys.argv[4]).read_text(encoding="utf-8"))
theme_reset = json.loads(pathlib.Path(sys.argv[5]).read_text(encoding="utf-8"))
diag_md = pathlib.Path(sys.argv[6]).read_text(encoding="utf-8")
feedback_md = pathlib.Path(sys.argv[7]).read_text(encoding="utf-8")

# 1. doctor 核心检查通过
checks = {c["id"]: c["status"] for c in doctor.get("checks", [])}
assert checks.get("node") == "pass", f"doctor node check != pass: {checks}"
assert checks.get("python3") == "pass", f"doctor python3 check != pass: {checks}"

# 2. init-workspace 生成完整基座目录与示例角色
ws = iso_studio / "workspace"
for sub in ("00_Inbox", "01_Projects", "06_Agents"):
    assert (ws / sub).is_dir(), f"缺少工作区目录: {ws / sub}"
assert (ws / "AGENTS.md").is_file(), "缺少初始化后的 workspace/AGENTS.md"
roles = [d for d in (ws / "06_Agents").iterdir() if d.is_dir() and not d.name.startswith(".")]
assert len(roles) >= 1, "init-workspace 未生成示例角色"

# 3. enable / disable 持久化生效
enabled = cfg.get("enabledModules") or {}
assert enabled.get("tiny-inbox") is True, f"enable tiny-inbox 未生效: {enabled}"
assert enabled.get("praise-me") is False, f"disable praise-me 未生效: {enabled}"

# 4. theme set / reset 生效
assert theme_set["global"]["family"] == "archive", theme_set
assert theme_set["global"]["appearance"] == "dark", theme_set
assert theme_reset["global"]["family"] == "suite", theme_reset
assert theme_reset["global"]["variant"] == "spring", theme_reset

# 5. 脱敏承诺：diagnostic 与 feedback 报告非空且不得泄露真实 $HOME 绝对路径
assert len(diag_md.strip()) > 100, "diagnostic 输出过短"
assert len(feedback_md.strip()) > 100, "feedback 输出过短"
real_home = os.path.expanduser("~")
if len(real_home) > 1 and real_home != "/root":
    assert real_home not in diag_md, f"diagnostic 报告泄露了真实 HOME 路径: {real_home}"
    assert real_home not in feedback_md, f"feedback 报告泄露了真实 HOME 路径: {real_home}"

print("  Smoke & sanitization assertions OK")
PY

ELAPSED=$(( $(date +%s) - START_TS ))
echo
echo "=================================================="
echo "  ALL CHECKS PASSED (${ELAPSED}s)"
echo "=================================================="
