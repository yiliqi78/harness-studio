# Harness Studio

**把「Harness 角色工程化」装进一个开箱即用、可按需选装的开源 Antigravity 插件套件。**

在这里，每一个工具不再是孤立的脚本或弹窗，而是一个拥有独立职责、记忆与实时数据的**显性角色**：
- **对话里用 `@@角色名` 直接驱动**（自然语言即操作界面）
- **侧栏/顶栏自带图形面板（GUI）**（所见即所得的状态仪表盘）
- **本地 Context 与工作区完全打通**（所有模块共享同一套本机配置与工作区基座）

---

## 核心理念：为什么是一个统一套件，而不是零散插件？

传统插件生态需要用户逐个克隆、逐个配置路径、逐个起后台服务，且模块之间彼此失联。  
**Harness Studio** 用**一个统一插件 + 一个开场引导中心**解决三个核心问题：

1. **先体检、再安装**：内置 `Environment Doctor`，自动检测本机 OS、Node.js、Python、Antigravity CDP 通道、工作区结构与旧插件冲突，给出 **0–100 适配度评分** 与逐项修复建议。
2. **卡片式按需选装**：开场以 7 张功能卡片展示全部模块，勾谁启谁、关谁停谁，**零多余进程、热生效免重启**。
3. **统一调度器托管（零 `launchd` 依赖）**：由统一调度器（Orchestrator）按需托管各模块的本地 Python API 与 Node 侧栏注入器，不强绑 macOS `launchd`，为后续扩展多平台预留架构空间。

---

## 7 大可选功能卡片

| 模块 | 定位 | 显性唤醒词 | 核心能力 |
|---|---|---|---|
| **🎭 角色管理** (`role-manager`) | 核心基座 | `@@角色管理` | 角色花名册、4 步向导新建角色、记忆限容与意见本进化 |
| **📋 任务管理** (`daily-session-hub`) | 高频日常 | `@@任务管理` | 每日 Antigravity 会话聚拢、遗留待办追踪、一键接续新会话 |
| **🎛️ 系统中控** (`system-control`) | 系统治理 | `@@系统中控` | 12 项工作区健康体检、Context X-Ray 上下文透视、脚本管理 |
| **📥 团队通讯** (`tiny-inbox`) | 消息聚合 | `@@团队通讯` / `@@收件箱` | 本机多源收件箱、助手值守草稿、按需接入飞书（`lark-cli`）或邮箱 |
| **🎒 思维行囊** (`mind-pack`) | 顶栏挂件 | `@@思维行囊` | 随身小背包 + 悬浮 Pin 球，跨 Antigravity / Codex 同步灵感 |
| **🐻 超级小熊** (`praise-me`) | 正向反馈 | `@@超级小熊` / `@@我厉害吧` | 追踪面板发起的任务战绩，提炼真实价值并生成每日夸夸时间线 |
| **🎨 主题外观** (`harness-theme`) | 视觉联动 | — | 素白磨砂 / 春带彩 / 暗夜 / 自动四态换肤，实时联动所有面板 |

---

## 3 分钟快速开始

### 前置依赖
- **操作系统**：**当前优先支持 macOS**（已在 macOS + Antigravity 实测开箱可用）；**Windows / Linux 暂未完成开箱适配，待后续排期**
- **Antigravity** 桌面端（已打开至少一次）
- **Node.js >= 22**（零第三方 npm 依赖）
- **Python >= 3.10**（运行 6 个核心模块的本地 SQLite/HTTP 引擎）

### 方式一：命令行一键引导安装（推荐）

```bash
git clone https://github.com/yiliqi78/harness-studio.git
cd harness-studio
./install.sh
```

> 想先体检、不改本机任何文件？运行 `./install.sh --dry-run`。  
> 已有自己的工作区目录？运行 `./install.sh --workspace /path/to/your/workspace`。

### 方式二：直接丢给 Antigravity 里的 Agent 帮你装

把下面这句话发给你的 Antigravity：
> 帮我克隆 `https://github.com/yiliqi78/harness-studio`，先运行 `./install.sh --dry-run` 检查我的环境适配度，没问题再正式安装并带我完成初始化。

### 安装后怎么用

1. 重启或刷新 Antigravity，左侧栏顶部会出现 **Harness Studio**（首次安装会自动弹出引导中心）。
2. 在 **「🩺 环境体检」** 页确认适配度评分，点击 **「一键初始化角色基座」**（自动生成 `06_Agents/` 目录与示例角色）。
3. 在 **「🎯 选装卡片」** 页按需勾选模块，点击 **「应用勾选并热生效」**。
4. 在任意对话里输入 `@@角色管理`、`@@任务管理`、`@@系统中控`、`@@思维行囊` 开始使用！

---

## 常用 CLI 命令

```bash
harness-studio doctor                  # 检测本地 Antigravity 环境与适配度
harness-studio status                  # 查看配置与 7 个模块实时状态
harness-studio update                  # 一键安全更新到最新版（支持 --check / --dry-run）
harness-studio enable role-manager     # 启用单个模块
harness-studio disable tiny-inbox      # 停用单个模块
harness-studio init-workspace          # 初始化标准角色工作区基座
harness-studio diagnostic              # 生成已自动脱敏的 Markdown 诊断报告
harness-studio feedback                # 导出本地脱敏反馈文件（无需 GitHub 账号，可直接发群）
```

---

## 开源共创：提交一手资料或直接提 PR

这套套件目前优先支持 **macOS + Antigravity**（已在 macOS 实测开箱可用）；**Windows / Linux 暂未完成开箱适配，待后续排期**。非常欢迎 macOS 用户在真实工作流里实测反馈，也欢迎愿意参与 Windows / Linux 后续适配的开发者提 Issue 或 PR 共创：

- **没有 GitHub 账号也能反馈**：在全局设置「体检与反馈」页点击 **「导出反馈文件（发群用）」**，或运行 `harness-studio feedback --title "你的问题"`，会自动在桌面生成一份已脱敏的 `.md` 反馈包，直接拖进协作群发给维护者即可。
- **有 GitHub 账号**：点击 **「复制脱敏诊断包」**（或运行 `harness-studio diagnostic`），在 [Issues](https://github.com/yiliqi78/harness-studio/issues/new/choose) 选择对应模板（Bug / 功能建议 / 环境适配）粘贴提交。
- **有能力自己修复或增强某个模块**：每个模块都独立放在 `modules/<module-id>/` 下，边界清晰、互不踩脚。请阅读 [CONTRIBUTING.md](CONTRIBUTING.md) 直接发起 PR！

## License

[MIT](LICENSE)
