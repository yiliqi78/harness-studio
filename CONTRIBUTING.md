# 参与共创 Harness Studio（CONTRIBUTING）

欢迎加入 Harness Studio 的打磨与共创！无论你是**提交本地环境适配的一手资料**，还是**直接修改代码提 PR**，都极其宝贵。

## 仓库结构速览

```text
harness-studio/
├── config/catalog.json             # 7 大可选模块的单一事实来源（UI/调度器/体检共用）
├── plugin/                         # 统一挂载到 ~/.gemini/config/plugins/harness-studio 的单插件
│   ├── plugin.json
│   ├── rules/AGENTS.md             # @@角色名 显性自然语言驱动协议（全局自动生效）
│   ├── skills/                     # 汇聚全部模块的 Skills
│   ├── sidecars/daemon/main.mjs    # 统一调度器（Orchestrator）：管理引导中心 + 按需启停 7 模块
│   └── src/
│       ├── config.mjs              # 统一配置与 starter 工作区初始化
│       ├── doctor.mjs              # 环境与适配度体检 + 脱敏诊断报告生成
│       ├── cdp.cjs                 # Antigravity 宿主 CDP 连接器
│       └── client.js               # 侧栏入口 + 7 卡片引导中心 Shadow DOM 浮窗
├── modules/                        # 7 个高度独立的子模块（改单个模块只动对应目录）
│   ├── role-manager/
│   ├── daily-session-hub/
│   ├── system-control/
│   ├── tiny-inbox/
│   ├── mind-pack/
│   ├── praise-me/
│   └── harness-theme/
├── templates/starter-workspace/    # 新用户一键初始化的角色工程基座模板
└── tools/cli.mjs                   # harness-studio 命令行入口
```

## 本地隔离开发与测试（绝不污染你的日常环境）

可以通过 `HARNESS_STUDIO_HOME` 环境变量把配置和工作区隔离到临时目录：

```bash
# 在隔离目录测试体检与工作区初始化
HARNESS_STUDIO_HOME=/tmp/hs-dev node tools/cli.mjs doctor
HARNESS_STUDIO_HOME=/tmp/hs-dev node tools/cli.mjs init-workspace
HARNESS_STUDIO_HOME=/tmp/hs-dev node tools/cli.mjs status
```

## 提交 PR 的 4 条底线

1. **零隐私硬编码**：严禁在代码或文档里写死任何个人绝对路径（如 `/Users/xxx`）、私有群 ID、邮箱、API Key 或 Token。路径一律从 `~/.harness-studio/config.json` 或 `HARNESS_WORKSPACE_DIR` 环境变量读取。
2. **零外部运行时重依赖**：引导中心与调度器保持 Node >= 22 零 npm 依赖；模块后端保持 Python >= 3.10 标准库优先。
3. **不破坏独立模块边界**：给单个模块修 bug 或加功能时，尽量只修改 `modules/<id>/` 与 `config/catalog.json` 中对应条目。
4. **验证通过再提 PR**：提交前运行统一校验脚本（与 GitHub Actions `verify` 跑同一套检查）：
   ```bash
   ./scripts/check.sh
   ```
   如需在本地一并跑完依赖 `jsdom` 的浮窗 DOM 测试（与 CI 严格模式完全一致）：
   ```bash
   npm --prefix /tmp/hs-test-deps install --no-save --ignore-scripts jsdom@29.1.1
   NODE_PATH=/tmp/hs-test-deps/node_modules ./scripts/check.sh --strict
   ```

## 最欢迎的三类贡献

- 🌍 **后续多平台适配**：当前优先支持 macOS，Windows / Linux 暂未完成开箱适配（待后续排期）；欢迎社区先期贡献 Windows / Linux 下的安装脚本、`DevToolsActivePort` 路径探测与 Python 命令兼容（`python` vs `python3`）。
- 🔌 **Antigravity 宿主版本适配**：当 Antigravity 升级导致侧栏 DOM 选择器或 CDP 端口变化时，第一时间提交诊断报告或修复 PR。
- 🧩 **新角色 / 新可选卡片**：遵循 `modules/<id>/` + `config/catalog.json` 规范，把你打磨好的角色化工具封装成新的可选卡片！
