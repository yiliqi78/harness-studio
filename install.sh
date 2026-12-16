#!/usr/bin/env bash
# Harness Studio — 一键引导安装脚本
# 用法:
#   ./install.sh                  # 标准安装（先做环境体检，再挂载统一插件）
#   ./install.sh --dry-run        # 仅预演与环境体检，不写入本机目录
#   ./install.sh --workspace DIR  # 指定你的 Harness 角色工作区目录
set -euo pipefail

REPO="$(cd "$(dirname "$0")" && pwd)"
DRY_RUN=0
WORKSPACE_ARG=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) DRY_RUN=1; shift ;;
    --workspace)
      if [[ $# -lt 2 || -z "${2:-}" || "$2" =~ ^[[:space:]]*$ || "$2" == -* ]]; then
        echo "[FAIL] --workspace 需要指定一个工作区目录路径。" >&2
        exit 1
      fi
      WORKSPACE_ARG="$2"
      shift 2
      ;;
    -h|--help)
      echo "用法: ./install.sh [--dry-run] [--workspace <工作区路径>]"
      exit 0
      ;;
    *)
      echo "未知参数: $1"
      exit 1
      ;;
  esac
done

echo "=================================================="
echo "  Harness Studio · 开源角色工程化工作台安装引导"
echo "=================================================="
echo

# 1. Check Node >= 22 and Python >= 3.10 together so new users see all missing prerequisites at once
NODE_OK=1
NODE_MSG=""
if ! command -v node >/dev/null 2>&1; then
  NODE_OK=0
  NODE_MSG="[FAIL] 未检测到 Node.js（需要 >= 22）。"
else
  if ! NODE_MAJOR="$(node -e 'process.stdout.write(process.versions.node.split(".")[0])' 2>/dev/null)"; then
    NODE_MAJOR=0
  fi
  if [[ ! "$NODE_MAJOR" =~ ^[0-9]+$ ]]; then
    NODE_MAJOR=0
  fi
  if [[ "$NODE_MAJOR" -lt 22 ]]; then
    NODE_OK=0
    NODE_RAW="$(node -v 2>&1 | sed -n '1p' || true)"
    NODE_MSG="[FAIL] 当前 Node.js 为 ${NODE_RAW:-不可用}，Harness Studio 需要 Node.js >= 22。"
  fi
fi

PY_OK=1
PY_MSG=""
if ! command -v python3 >/dev/null 2>&1; then
  PY_OK=0
  PY_MSG="[WARN] 未检测到 python3（核心模块需要 Python >= 3.10）。"
else
  if ! PY_VER="$(python3 -c 'import sys; print(f"{sys.version_info.major}.{sys.version_info.minor}")' 2>/dev/null)"; then
    PY_VER="0.0"
  fi
  if [[ "$PY_VER" =~ ^([0-9]+)\.([0-9]+)$ ]]; then
    PY_MAJOR="${BASH_REMATCH[1]}"
    PY_MINOR="${BASH_REMATCH[2]}"
  else
    PY_MAJOR=0
    PY_MINOR=0
  fi
  if [[ "$PY_MAJOR" -lt 3 || ( "$PY_MAJOR" -eq 3 && "$PY_MINOR" -lt 10 ) ]]; then
    PY_OK=0
    PY_RAW="$(python3 --version 2>&1 | sed -n '1p' || true)"
    PY_MSG="[WARN] 当前 python3 为 ${PY_RAW:-不可用}，核心模块需要 Python >= 3.10（macOS 自带常为 3.9）。"
  fi
fi

if [[ "$NODE_OK" -eq 0 ]]; then
  echo "$NODE_MSG"
  if [[ "$PY_OK" -eq 0 ]]; then
    echo "$PY_MSG"
  fi
  echo
  echo "建议安装方式（任选其一）："
  echo "  1) 免 sudo 一键安装（推荐，同时补齐 Node 22 与 Python 3.12）："
  echo "       curl -fsSL https://mise.run | sh && ~/.local/bin/mise use -g node@22 python@3.12"
  if command -v brew >/dev/null 2>&1; then
    echo "  2) Homebrew 安装（注意 node@22 为 keg-only，装完需加入 PATH）："
    echo "       brew install node@22 python@3.12"
    echo "       echo 'export PATH=\"\$(brew --prefix node@22)/bin:\$PATH\"' >> ~/.zshrc && source ~/.zshrc"
  else
    echo "  2) 官网安装包：https://nodejs.org/ （选 LTS >= 22）与 https://www.python.org/downloads/"
  fi
  exit 1
fi

DISCOVERED_PY=""
SAVE_DISCOVERED_PY=0
if [[ "$NODE_OK" -eq 1 && "$PY_OK" -eq 0 ]]; then
  PY_PROBE="$(NO_COLOR=1 FORCE_COLOR=0 node --input-type=module -e '
    import path from "node:path";
    import { pathToFileURL } from "node:url";
    const repo = process.argv[1];
    const { loadConfig } = await import(pathToFileURL(path.join(repo, "plugin/src/config.mjs")).href);
    const { resolvePythonBinary } = await import(pathToFileURL(path.join(repo, "shared/runtime/python-resolver.mjs")).href);
    const cfg = loadConfig();
    const r = resolvePythonBinary({ configuredPath: cfg.pythonPath });
    if (r.ok && r.executable) {
      process.stdout.write(r.executable + "\t" + (r.version || "") + "\t" + (r.source || ""));
    }
  ' "$REPO" 2>/dev/null || true)"
  if [[ -n "$PY_PROBE" ]]; then
    IFS=$'\t' read -r DISCOVERED_PY DISCOVERED_PY_VER DISCOVERED_PY_SRC <<<"$PY_PROBE"
    PY_OK=1
    PY_MSG=""
    if [[ "$DISCOVERED_PY_SRC" != "config" ]]; then
      SAVE_DISCOVERED_PY=1
      echo "[INFO] 默认 python3 不可用或版本偏低，已自动探测到 ${DISCOVERED_PY_VER}（${DISCOVERED_PY_SRC}），正式安装时将写入 pythonPath。"
    else
      echo "[INFO] 默认 python3 不可用或版本偏低，将沿用配置中已保存的 ${DISCOVERED_PY_VER}（pythonPath）。"
    fi
  fi
fi

if [[ "$PY_OK" -eq 0 ]]; then
  echo "$PY_MSG"
  echo "  提示：若本机已安装新版 Python，请先检查 PATH（如 which -a python3）；否则可按需安装 Python >= 3.10。"
  echo
fi

# 2. Run built-in Environment Doctor
echo "[1/4] 正在检测你的本地 Antigravity 环境与适配度..."
node "$REPO/tools/cli.mjs" doctor || true

if [[ "$DRY_RUN" -eq 1 ]]; then
  display_path() {
    local p="$1"
    local home_norm="${HOME%/}"
    if [[ -n "$home_norm" && ( "$p" == "$home_norm" || "$p" == "$home_norm/" ) ]]; then
      printf '%s\n' "~"
    elif [[ -n "$home_norm" && "$p" == "$home_norm/"* ]]; then
      local rel="${p#"$home_norm/"}"
      while [[ "$rel" == /* ]]; do rel="${rel#/}"; done
      printf '~/%s\n' "$rel"
    else
      printf '%s\n' "$p"
    fi
  }

  CLI_BIN="$HOME/.local/bin/harness-studio"
  if [[ -e "$CLI_BIN" || -L "$CLI_BIN" ]]; then
    CLI_ACTION="将更新包装脚本（已存在）"
  else
    CLI_ACTION="将新建可执行包装脚本"
  fi

  STUDIO_CFG_INFO="$(
    REPO_ENV="$REPO" WORKSPACE_ENV="$WORKSPACE_ARG" node --input-type=module -e '
      import path from "node:path";
      import { pathToFileURL } from "node:url";
      const cfgMod = await import(pathToFileURL(path.join(process.env.REPO_ENV, "plugin", "src", "config.mjs")).href);
      const cfgPath = cfgMod.resolveConfigPath();
      const existingWs = cfgMod.expandHome(cfgMod.loadConfig().workspaceDir);
      const wsDir = cfgMod.expandHome(process.env.WORKSPACE_ENV || existingWs);
      process.stdout.write(cfgPath + "\n" + wsDir + "\n" + existingWs + "\n");
    '
  )"
  CFG_PATH="$(printf '%s\n' "$STUDIO_CFG_INFO" | sed -n '1p')"
  WS_PATH="$(printf '%s\n' "$STUDIO_CFG_INFO" | sed -n '2p')"
  EXISTING_WS_PATH="$(printf '%s\n' "$STUDIO_CFG_INFO" | sed -n '3p')"

  if [[ -f "$CFG_PATH" ]]; then
    if [[ -n "$WORKSPACE_ARG" && "$WS_PATH" != "$EXISTING_WS_PATH" ]]; then
      CFG_ACTION="已存在，将更新 workspaceDir 并保留其余配置"
    else
      CFG_ACTION="已存在，将保留现有配置并按需补全字段"
    fi
  else
    CFG_ACTION="将新建配置文件"
  fi
  if [[ "$SAVE_DISCOVERED_PY" -eq 1 ]]; then
    CFG_ACTION="${CFG_ACTION}（并自动写入可用 pythonPath）"
  fi
  if [[ -d "$WS_PATH" ]]; then
    WS_ACTION="已存在，仅补齐缺失模板文件（不覆盖已有文件）"
  else
    WS_ACTION="将新建标准角色基座目录与示例角色"
  fi

  PLUGINS_LINK="$HOME/.gemini/config/plugins/harness-studio"
  if [[ ! -d "$HOME/.gemini" ]]; then
    PLUGIN_ACTION="未发现 ~/.gemini 目录，将跳过挂载（请先打开一次 Antigravity 桌面端）"
  elif [[ -e "$PLUGINS_LINK" && ! -L "$PLUGINS_LINK" ]]; then
    PLUGIN_ACTION="已存在独立目录，将自动跳过以保护原目录"
  elif [[ -L "$PLUGINS_LINK" ]]; then
    CUR_TARGET="$(readlink "$PLUGINS_LINK" || true)"
    PLUGIN_ACTION="已是软链（当前指向 $(display_path "$CUR_TARGET")），将更新指向当前仓库 plugin/"
  else
    PLUGIN_ACTION="将新建软链指向当前仓库 plugin/"
  fi

  echo "--------------------------------------------------"
  echo "  正式安装预计改动清单（仅预演，实际未写入任何文件）"
  echo "--------------------------------------------------"
  echo "  1. 命令行入口: $(display_path "$CLI_BIN")"
  echo "     -> $CLI_ACTION"
  echo "  2. 配置文件:   $(display_path "$CFG_PATH")"
  echo "     -> $CFG_ACTION"
  echo "     工作区目录: $(display_path "$WS_PATH")"
  echo "     -> $WS_ACTION"
  echo "  3. 插件挂载:   $(display_path "$PLUGINS_LINK")"
  echo "     -> $PLUGIN_ACTION"
  echo
  echo "  不会改动: ~/.gemini/GEMINI.md、~/.gemini/config/GEMINI.md、团队公共 Harness 及已有旧插件数据目录。"
  echo "--------------------------------------------------"
  echo "[DRY-RUN] 预演模式结束，未修改本机任何文件。"
  exit 0
fi

# 3. Install unified CLI wrapper
echo "[2/4] 安装 harness-studio 命令行工具..."
mkdir -p "$HOME/.local/bin"
cat > "$HOME/.local/bin/harness-studio" <<WRAP
#!/usr/bin/env bash
exec node "$REPO/tools/cli.mjs" "\$@"
WRAP
chmod +x "$HOME/.local/bin/harness-studio"
echo "  -> 已安装 ~/.local/bin/harness-studio"

# 4. Initialize config & starter workspace (non-destructive)
echo "[3/4] 初始化配置与 Harness 角色工程基座..."
if [[ -n "$WORKSPACE_ARG" ]]; then
  node "$REPO/tools/cli.mjs" init-workspace --dir "$WORKSPACE_ARG"
else
  node "$REPO/tools/cli.mjs" init-workspace
fi
if [[ "$SAVE_DISCOVERED_PY" -eq 1 && -n "$DISCOVERED_PY" ]]; then
  node "$REPO/tools/cli.mjs" config --python-path "$DISCOVERED_PY" >/dev/null
  echo "  -> 已自动保存可用 Python 解释器到配置（pythonPath）"
fi

# 5. Mount unified Antigravity plugin
echo "[4/4] 挂载统一 Antigravity 插件..."
PLUGINS_DIR="$HOME/.gemini/config/plugins"
if [[ -d "$HOME/.gemini" ]]; then
  mkdir -p "$PLUGINS_DIR"
  TARGET="$PLUGINS_DIR/harness-studio"
  if [[ -e "$TARGET" && ! -L "$TARGET" ]]; then
    echo "  [WARN] $TARGET 已存在且不是软链，已跳过挂载以保护原目录。"
  else
    ln -sfn "$REPO/plugin" "$TARGET"
    echo "  -> 已挂载到 $TARGET"
  fi
else
  echo "  [WARN] 未发现 ~/.gemini 目录，请先打开一次 Antigravity 桌面端后再重新运行 ./install.sh"
fi

echo
echo "安装完成！接下来只需 3 步："
echo "  1. 重启或刷新 Antigravity 客户端（首次启动会自动弹出 Harness Studio 引导中心）"
echo "  2. 在「选装卡片」中按需勾选 7 个模块并点击「应用勾选并热生效」"
echo "  3. 在任意对话中输入 @@角色管理 / @@任务管理 / @@系统中控 体验角色化工作流"
echo
echo "遇到环境适配问题？运行以下命令一键生成脱敏诊断报告并提交 Issue："
echo "  harness-studio diagnostic"
echo "  https://github.com/yiliqi78/harness-studio/issues/new/choose"
