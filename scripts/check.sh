#!/usr/bin/env bash
# Harness Studio — 统一质量与业务契约校验脚本（本地与 GitHub Actions CI 共用）
#
# 用法:
#   ./scripts/check.sh                             # 本地完整校验（缺 jsdom 时依赖 jsdom 的单测自动跳过并提示）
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
      sed -n '2,7p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "[FAIL] 未知参数: $1（运行 ./scripts/check.sh --help 查看用法）" >&2
      exit 2
      ;;
  esac
done

export PYTHONDONTWRITEBYTECODE=1
unset FORCE_COLOR
export NO_COLOR=1

TMP_BASE="${TMPDIR:-/tmp}"
TMP_WORK="$(mktemp -d "${TMP_BASE%/}/harness-studio-check.XXXXXX")"
cleanup() {
  rm -rf "$TMP_WORK"
}
trap cleanup EXIT

VERIFY_PY="$REPO_ROOT/scripts/verify_repo.py"
START_TS="$(date +%s)"
step() {
  echo
  echo "==> $1"
}

# [1/8] 运行时最低版本 + 全仓 Shell / JS / Python / JSON 语法校验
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

REPO_FILES_Z="$TMP_WORK/repo-files.z"
git ls-files -z --cached --others --exclude-standard > "$REPO_FILES_Z"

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
done < "$REPO_FILES_Z"
echo "  Shell syntax OK: ${sh_count} files"
echo "  JS/CJS/MJS syntax OK: ${js_count} files"
python3 "$VERIFY_PY" syntax

# [2/8] 业务契约与清单一致性校验
step "[2/8] 业务契约与清单一致性校验 (catalog / AGENTS.md / PERSONA / SKILL / starter)"
python3 "$VERIFY_PY" contracts

# [3/8] 开源防隐私与密钥泄露扫描
step "[3/8] 开源防隐私与密钥泄露扫描 (个人路径 / 飞书 ID / 密钥)"
python3 "$VERIFY_PY" privacy

# [4/8] Git Diff 空白与冲突标记检查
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

# [5/8] Node 单元测试（由 Node 运行时本身判定依赖，不手搓静态 JS 分类器）
step "[5/8] Node 单元测试"

NODE_TEST_LIST="$TMP_WORK/node-tests.list"
python3 "$VERIFY_PY" discover-tests node > "$NODE_TEST_LIST"
NODE_TESTS=()
while IFS= read -r tfile; do
  if [[ -n "$tfile" ]]; then NODE_TESTS+=("$tfile"); fi
done < "$NODE_TEST_LIST"

if [[ "${#NODE_TESTS[@]}" -eq 0 ]]; then
  echo "[FAIL] 未发现任何 Node 单元测试 (*.test.cjs / *.test.mjs)" >&2
  exit 1
fi

HAS_JSDOM=0
if node -e "require.resolve('jsdom')" >/dev/null 2>&1; then
  HAS_JSDOM=1
elif [[ "$STRICT" -eq 1 ]]; then
  echo "[FAIL] 严格模式/CI 下未检测到 jsdom，禁止跳过浮窗 DOM 单测。" >&2
  echo "       可执行: npm --prefix /tmp/hs-test-deps install --no-save --ignore-scripts jsdom@29.1.1 && NODE_PATH=/tmp/hs-test-deps/node_modules ./scripts/check.sh --strict" >&2
  exit 1
fi

SKIPPED_JSDOM=0
for tfile in "${NODE_TESTS[@]}"; do
  echo "  -> node --test $tfile"
  if [[ "$HAS_JSDOM" -eq 1 ]]; then
    node --test "$tfile"
  else
    TEST_OUT="$TMP_WORK/node-test.out"
    if node --test "$tfile" >"$TEST_OUT" 2>&1; then
      cat "$TEST_OUT"
    elif grep -qE "Cannot find (module|package) 'jsdom'" "$TEST_OUT" \
      && grep -qE "pass 0$" "$TEST_OUT" \
      && grep -qE "fail 1$" "$TEST_OUT"; then
      SKIPPED_JSDOM=$((SKIPPED_JSDOM + 1))
      echo "  [SKIP] $tfile 需要 jsdom（本地未安装，CI 将强制执行）"
    else
      cat "$TEST_OUT"
      exit 1
    fi
  fi
done

if [[ "$SKIPPED_JSDOM" -gt 0 ]]; then
  echo "  [提示] 已跳过 ${SKIPPED_JSDOM} 个依赖 jsdom 的测试；如需本地全跑："
  echo "         npm --prefix /tmp/hs-test-deps install --no-save --ignore-scripts jsdom@29.1.1 && NODE_PATH=/tmp/hs-test-deps/node_modules ./scripts/check.sh --strict"
fi

# [6/8] Python 单元测试（按文件独立进程执行，防止模块全局状态串扰）
step "[6/8] Python 单元测试"

PY_TEST_LIST="$TMP_WORK/python-tests.list"
python3 "$VERIFY_PY" discover-tests python > "$PY_TEST_LIST"
PY_TEST_FILES=()
while IFS= read -r tfile; do
  if [[ -n "$tfile" ]]; then PY_TEST_FILES+=("$tfile"); fi
done < "$PY_TEST_LIST"

if [[ "${#PY_TEST_FILES[@]}" -eq 0 ]]; then
  echo "[FAIL] 未发现任何 Python 单元测试 (test_*.py)" >&2
  exit 1
fi

for tfile in "${PY_TEST_FILES[@]}"; do
  tdir="$(dirname "$tfile")"
  tname="$(basename "$tfile")"
  echo "  -> python3 -m unittest discover -s $tdir -p $tname -v"
  python3 -m unittest discover -s "$tdir" -p "$tname" -v
done

# [7/8] 隔离环境新用户主链路 + 脱敏诊断承诺冒烟测试
step "[7/8] 隔离环境新用户主链路与脱敏烟测 (CLI + install.sh --dry-run)"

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
    -u HARNESS_USER_NAME -u HARNESS_ASSISTANT_NAME \
    -u AGY_CDP_PORT -u HARNESS_STUDIO_PORT_FILE -u AGY_PORT_FILE \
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

python3 "$VERIFY_PY" smoke-assert \
  "$ISO_STUDIO" "$DOCTOR_JSON" "$CONFIG_JSON" "$THEME_JSON" "$THEME_RESET_JSON" "$DIAG_MD" "$FEEDBACK_MD"

# [8/8] 干净环境 6 后端冷启动与零意外外呼门禁 (空 HOME + 假桩外部 CLI)
step "[8/8] 干净环境全后端冷启动与零意外外呼门禁"
python3 "$VERIFY_PY" smoke-backends

ELAPSED=$(( $(date +%s) - START_TS ))
echo
echo "=================================================="
echo "  ALL CHECKS PASSED (${ELAPSED}s)"
echo "=================================================="
