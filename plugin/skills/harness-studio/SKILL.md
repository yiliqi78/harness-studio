---
name: harness-studio
description: Harness Studio 套件总控、本地 Antigravity 环境与适配度体检、7 大模块卡片启停管理、初始化工作区角色基座，以及一键导出脱敏诊断包用于 GitHub 社区共创反馈。当用户要求「环境体检」「检查插件适配度」「开启/关闭某个 Harness 模块」「初始化角色工作区」「打开 Harness Studio 引导中心」「导出诊断信息报 bug」时使用。
---

# Harness Studio 套件总控与引导安装技能

## 核心职责

帮助用户在本地顺利运行与定制 Harness Studio：
1. **环境与适配度体检**：检测 OS、Node.js（>=22）、Python（>=3.10）、Antigravity 进程与 CDP 端口（`DevToolsActivePort`）、工作区结构、已有独立插件冲突情况，输出 0–100 适配度评分与逐项修复建议。
2. **模块启停管理**：按需开启或关闭 7 大可选模块（`role-manager`、`daily-session-hub`、`system-control`、`tiny-inbox`、`mind-pack`、`praise-me`、`harness-theme`）。
3. **工作区基座初始化**：为新用户一键生成 `06_Agents/` 角色目录骨架与示例角色，让 `@@角色名` 协议开箱即用。
4. **开源社区一手资料导出**：生成不含敏感路径/密钥的脱敏诊断 JSON，辅助用户向 `https://github.com/yiliqi78/harness-studio/issues` 提交环境适配报告或 Bug。

## 常用命令行（本机实时查询）

优先使用本机已安装的 `harness-studio` CLI（或直接运行仓库内脚本）：

```bash
# 1. 运行完整环境体检（人类可读 / JSON）
harness-studio doctor
harness-studio doctor --json

# 2. 查看当前配置与模块运行状态
harness-studio status

# 3. 启用 / 停用单个模块（立即写入配置，守护进程自动热同步）
harness-studio enable role-manager
harness-studio disable tiny-inbox

# 4. 初始化用户工作区的 Harness 角色工程基座
harness-studio init-workspace --dir ~/Documents/HarnessWorkspace

# 5. 生成脱敏诊断报告（可直接粘贴到 GitHub Issue）
harness-studio diagnostic --markdown
```

## 引导原则

- 绝不硬编码任何固定绝对路径或特定人名，始终读取 `~/.harness-studio/config.json`。
- 如果发现用户本机已经安装了独立版旧插件（如 `~/.gemini/config/plugins/role-manager`），先如实提示冲突并默认跳过托管该模块，等用户明确决定后再操作。
- 当前套件优先支持 macOS（已在 macOS 实测开箱可用）；Windows / Linux 暂未完成开箱适配、待后续排期。若用户在 Windows / Linux 上尝试安装，或遇到特定 AGY 版本 DOM 变更等无法自动解决的环境差异，先如实说明当前支持范围，再按需帮用户运行 `harness-studio diagnostic --markdown` 整理一手资料，引导其提交 Issue 或参与后续适配 PR。
