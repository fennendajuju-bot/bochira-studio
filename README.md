# BochiraStudio

<img src="public/avatars/retro/app-icon.png" alt="BochiraStudio 复古场记板标志" width="96" />

BochiraStudio 是基于 **Electron + React** 的个人多角色 AI 桌面工作台。它直接编排本机的 Antigravity CLI（`agy`）和 Codex CLI（`codex`），让你在同一个项目里安排需求拆解、代码实现、资料调研和只读审查，并持续跟踪每项任务的进展。

## 界面预览

### 主控台 · 时间线群聊协作
![时间线主控台](docs/screenshots/01-timeline.png)

### 全面监控 · 多员工实时进度与拖拽分栏
![全面监控看板](docs/screenshots/02-grid-monitor.png)

### 横向多栏 · 并排流式协作与比例拉伸
![横向多栏工作台](docs/screenshots/03-columns.png)

### 独立设置页 · 外观、默认偏好与 Telegram 远程传话筒
![独立设置页](docs/screenshots/04-settings.png)

## 核心亮点

- **双引擎协同与实时用量统计** — 每个角色可单独绑定引擎和模型。界面实时展示 CLI 输出、执行日志和工具活动，并按场次及引擎汇总 CLI 回传的 Token 用量。
- **多角色分工与只读审查** — 用 `@总控导演` 拆解任务，交给 `@主力开发` 实现。开启自动派单后，导演可以分派工作，常规审查可以只读检查、要求返工并跟进复核。需要独立审计时，可手动点名 `@严苛审查`。
- **三种工作视图** — 用时间线回看上下文，用全面监控查看多个角色的进度，用横向多栏并排跟踪任务。支持拖拽调整栏目顺序和对话面板尺寸。
- **项目组与 Git Worktree** — 按项目收纳场次，为每个场次绑定独立工作目录。需要并行处理 Git 任务时，可创建独立 worktree，在分开的工作树里推进改动。
- **拖拽与粘贴文件/图片** — 支持从访达或聊天软件直接拖拽或 `Cmd+V` 粘贴 PDF、文档、代码文件及截图，输入框以独立附件卡片呈现，并随任务交给对应 CLI 分析；产出文件支持一键在访达中定位。
- **独立设置与自定义外观** — 集中设置默认工作区、默认角色和共享技能目录，按需调整背景风格、皮肤及角色头像。
- **临时侧聊（不打断主对话）** — 主对话或监控视图正在跑任务时，可随时从右侧滑出临时侧聊抽屉独立提问，不占用主对话角色队列，也不写入主对话历史与会话池。
- **Telegram 远程传话筒** — 从 Telegram 私聊发送文字或图片给桌面工作台，任务结束后在聊天里查看角色回复。可用命令新建对话、切换项目、查看进度和停止任务。

## 环境要求

- macOS。
- Node.js 24、npm 和 pnpm，用于安装依赖、运行开发环境和构建。
- 本机已安装并登录 Antigravity CLI 和 Codex CLI。可在终端用 `agy --version` 和 `codex --version` 检查命令是否可用，启动应用后可在引擎页确认探测结果。
- Git。创建或管理 worktree 时，需要指向已有提交的 Git 仓库。

## 快速开始

在项目根目录安装依赖并启动 Electron 开发环境：

```sh
pnpm install --frozen-lockfile
npm run electron:dev
```

启动后，在侧边栏新建场次并选择工作目录。输入 `@总控导演 梳理当前目录并给出下一步计划`，或点名其他角色直接开始工作。

运行 TypeScript 类型检查与全部单元测试：

```sh
npm run typecheck
npm test
```

在 macOS 上打包本地 `.app`：

```sh
npm run electron:build
```

应用包位于 `release/mac*/BochiraStudio.app`。当前打包配置生成未签名的本地应用包。

## Telegram 远程传话筒

1. 用 Telegram 的 `@BotFather` 创建 Bot。在 BochiraStudio 的「设置」中启用「纸飞机（Telegram）远程传话筒」，填入 Bot Token，点击「保存并连接」。
2. 连上后点击「生成配对码」，从要绑定的 Telegram 账号私聊 Bot，发送桌面显示的 `/pair <配对码>`。配对码生成后 5 分钟内有效，只能使用一次。
3. 收到绑定成功的回复后，可以发送文字、图片或下表中的命令。使用时需保持桌面应用运行。

从支持自动绑定的旧版升级后，需要在桌面设置里重新配对一次。

| 命令 | 功能 |
| --- | --- |
| `/menu` | 打开点按式快捷导航按钮面板 |
| `/scenes` | 分页查看并切换历史场次（按最近活跃排序，每页 10 条，原地翻页不刷屏） |
| `/help` | 查看用法 |
| `/new [项目名]` | 新建对话，可选项目组 |
| `/projects` | 查看项目组和当前场次 |
| `/use <项目名或编号>` | 切换到指定项目组最近更新的场次。项目组没有场次时，创建并切换到新场次。 |
| `/status` | 查看当前场次的角色进度 |
| `/stop` | 停止当前场次正在运行和排队的任务 |

## 项目结构

| 路径 | 职责 |
| --- | --- |
| `electron/` | Electron 主进程、预加载桥接、CLI 调度、Telegram 接入、数据持久化和工作区管理 |
| `shared/` | 主进程与界面共用的 TypeScript 类型和规则 |
| `src/` | React 界面、场次交互、监控视图和设置 |
| `public/` | Logo、角色头像和背景等静态资源 |
| `build/` | macOS 打包资源 |
| `test/` | 角色派单、IPC、偏好迁移和工作区管理等测试 |

## 开源协议

本项目采用 [MIT License](LICENSE)。
