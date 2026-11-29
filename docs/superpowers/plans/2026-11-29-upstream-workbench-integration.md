# Upstream Workbench Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** 在原工作台的完整布局和交互中使用 ClassMemo 本地数据、语音、AI 和加密同步。

**Architecture:** 可追溯地保留上游 HTML 原件，拆为本地 CSS/脚本并延后 boot。数据仓库适配器把上游状态按实体保存到现有内核。React 补充工具采用 Shadow DOM 隔离，原生文件、AI、打印只经受限桥接。

**Tech Stack:** Electron / React / TypeScript / SVG / Rust / SQLite / React Native。

**Spec:** docs/superpowers/specs/2026-11-29-upstream-workbench-integration-design.md

## Global Constraints

- 用户已批准直接非商业复用，无需再次询问视觉方向或实施方式。
- 保留原角色和双视角；本轮不采用新品牌概念，不更改应用数据路径、包 ID、同步协议标识。
- 上游固定 c93f758dbc472ab82231ab9823811387cc2601d8，保留来源、版权、许可证与修改说明。
- 全部持久业务使用 SQLite 实体和受管理附件；密钥不参与业务同步；所有既有功能入口必须仍可到达。
- 不降低 Electron renderer 隔离；不发布正式版本或合并主分支。
- 最新用户指示：按全新项目处理，不把旧数据迁移或历史格式兼容作为交付要求。

## Review Focus

- 快速连续操作与失败后的重试：保持最后编辑，不提前显示已保存。
- 当前桌面与手机的新记录、未校对题目和当版备份：不得遗漏、误删除或擅自确认。
- 切换视角、班级和座位：逻辑 ID 与位置持久化一致。
- 外部同步与本地输入同时发生：保留编辑、显式修订冲突，不静默覆盖。
- 图片、打印、AI 输出与恶意导入内容：受限读写、无脚本打印、不传播凭据。

### Task 1: 原生内核契约与扩展实体

**Files:** crates/classmemo-core, crates/classmemo-ai, crates/classmemo-worker, packages/shared/src/domain.ts, packages/shared/src/protocol.ts, apps/mobile/src/data.

**Interfaces:** `workstation` 实体格式见 spec；`ai.complete` 返回 Task，结果 `{text:string}`；DesktopBridge 三个新增方法见 spec。

- [x] 编写扩展实体创建／同步／拒绝凭据及 AI 通用请求的关键失败用例，先运行验证。
- [x] 两端识别扩展实体并保留完整值；Rust 提供有限输入的通用文本／视觉任务，支持取消。
- [x] 运行受影响 Rust、手机和 TypeScript 检查。

### Task 2: 上游状态与统一实体双向适配

**Files:** packages/shared/src/workstation.ts, packages/shared/src/index.ts, apps/desktop/src/workstation/repository.ts, apps/desktop/src/__tests__/workstation-mapping.test.ts.

**Interfaces:** `WorkstationRepository(bridge)`；`load(defaultState): Promise<WorkbenchState>`；`save(state): Promise<void>`；`exportState(state): Promise<WorkbenchState>`。load 填充可显示的 qimg；save 串行克隆输入、导入 data URL、按修订批量提交；失败可通过再次 save 重试。标准实体保持现有 ID，扩展条目有稳定 ID 与 collection/key。

- [x] 用现有实体、完整上游状态、未校对照片、多班学生、并发修订及保存失败先写往返回归。
- [x] 映射标准字段并完整保留上游字段；所有其余数组／字典按条目分片。
- [x] 实现图片持久化、便携备份、分页载入、删除及串行提交；不保存整份状态或凭据。
- [x] 验证关键测试和类型。

### Task 3: 原界面挂载与补充工具

**Files:** apps/desktop/src/workstation/runtime.ts, apps/desktop/src/workstation/tools.tsx, apps/desktop/src/workstation/integration.css, apps/desktop/src/main.tsx, apps/desktop/src/app-context.tsx, apps/desktop/src/components/ui.tsx.

**Interfaces:** 生成的上游脚本暴露 `window.S/UI/ART/IMG/AIC/boot/defaultState`；启动时先装适配器再调用 boot。原生 bridge 与 repository 如前。root 提供本地 vendor CSS/script 和原 HTML 容器。

- [x] 保留上游渲染／交互，替换 Store 与图片存储，先加载统一数据再 boot。
- [x] 原 AI 调用改用 `ai.complete` 任务与取消；打印窗口写入捕获后转原生 printDocument。
- [x] 原导航新增课堂记录、模型与同步入口；带当前班级／学生打开隔离的 React 工具，保留录音快捷键。
- [x] 处理保存状态、退出、错误重试及外部实体刷新；React 对话框在 Shadow DOM 中保持键盘与焦点正常。
- [x] 验证挂载和核心交互。

### Task 4: 资源、原生图片／打印与许可

**Files:** third_party/workstation-teacher, scripts/prepare-workstation.mjs, apps/desktop/index.html, apps/desktop/electron.vite.config.ts, apps/desktop/electron/main.ts, apps/desktop/electron/preload.ts, scripts/prepare-resources.mjs, LICENSE, LICENSES, THIRD_PARTY_NOTICES.md, README.md.

- [x] 固定上游来源及完整许可，保留旧 MIT 声明并准确标识组合发行版。
- [x] 可重复拆分上游脚本与样式，移除自动 boot，保留原 DOM 容器；接现有 Vite 构建。
- [x] 实现有校验的图片导入、图片读取与隔离打印，保留 CSP、IPC 白名单、系统数据路径。
- [x] 更新打包资源和应用图标生成源，验证来源及声明进入产物。

### Task 5: 实际运行、回归与交付

**Files:** scripts/e2e-workstation.mjs, docs/verification.md, docs/images.

- [x] 真实 Electron 对照原工作台布局，检查两视角、悬停、考勤、座位、记录工具、主要页面。
- [x] 测试创建／修改后重启，查看 SQLite；运行真实 AI 协议、图片和 PDF 工作流。
- [x] 跑受影响测试、构建与独立审查，修复明确问题。
- [ ] 更新验证记录与实际截图，提交并更新已授权草稿 PR；不等待无关平台才能交付。
