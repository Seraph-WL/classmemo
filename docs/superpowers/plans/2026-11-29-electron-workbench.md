# ClassMemo Electron + Rust 完整重写实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 按已确认的完整教师工作台方案实现 Electron + Rust 桌面与 RN 移动应用。

**Architecture:** Electron 使用受限 preload 与独立 Rust JSON-RPC worker。SQLite 本地优先；模型任务、同步、界面彼此解耦；跨端共享类型与同步格式。

**Tech Stack:** Electron、React、TypeScript、Vite、Rust、SQLite、React Native。

**Spec:** `docs/superpowers/specs/2026-11-29-electron-workbench-design.md`

## Global Constraints

- 桌面 Electron + React + TypeScript，原生计算与数据层 Rust；移动端 React Native。
- 旧库只读导入，不覆盖旧数据；模型凭据、权重、绝对路径不参与业务同步。
- 不使用参考工作台的受限源码或图形；不生成假识别、假批改、假同步结果。
- Electron 开启 contextIsolation、sandbox，关闭 nodeIntegration；JSON-RPC stdout 只输出协议。
- 本地保存必须独立于模型和网络；同名学生歧义保留待确认。

## Review Focus

- 旧数据库重复导入与学生多班级映射：核心集成测试验证数量、引用和旧库未写入。
- worker 退出/畸形输出/请求超时：主进程客户端测试验证 pending 请求被拒绝和后续恢复。
- 断网、同一实体两设备编辑与删除重放：同步测试验证幂等、冲突保留和 tombstone。
- 未配置模型、音频过长、取消后再返回：AI任务测试验证原始数据保存与终态一致。
- 导出用户文本含 HTML/公式/恶意链接：打印测试验证转义、允许内容和本地导出流程。

---

### Task 1: 共享合同、Electron 外壳与 Rust 进程桥接

**Files:** `packages/shared/src/{domain,protocol,index}.ts`，`apps/desktop/electron/*`，根 package/Cargo workspace/build 脚本。

**Interfaces:** renderer 获得 `window.classmemo.request<T>(method, params?)`、`subscribe(listener):()=>void`、`pickFiles(kind)`、`exportPaper(paperId, format)`；worker 请求/响应遵循 Spec。

- [ ] 先写 IPC 非法方法、worker退出和超时、打印转义的行为测试并确认失败。
- [ ] 实现主窗口、preload、worker 启动/关闭、白名单、文件选择、打印/PDF。
- [ ] 配置 npm workspace、Rust workspace、开发与打包命令，运行相关测试。
- [ ] 审查并提交。

### Task 2: Rust 数据核心、旧库迁移与可配置同步

**Files:** `crates/classmemo-core/**`。

**Interfaces:** `Store::open(data_dir: impl AsRef<Path>) -> anyhow::Result<Self>`；`Store::dispatch(&self, method: &str, params: serde_json::Value) -> anyhow::Result<Value>`；`Store::resolve_attachment(&self,id:&str)->Result<PathBuf>`；`Store::import_attachment(&self,path:&Path)->Result<Value>`；`Store::data_dir(&self)->&Path`。内部用 Mutex/事务保证可跨线程共享。

**Methods:** system.info、workspace.summary/demo/importLegacy/backup、entity.list/get/put/delete/restore/batch、attachments.import/list、records.confirm、sync.status/configure/run/conflicts/resolve。

- [ ] 写实体校验/修订冲突、旧库幂等导入、离线保存、删除与同步并发测试，确认失败。
- [ ] 实现 SQLite 实体、检索、附件、旧数据完整映射。
- [ ] 实现 WebDAV 与 S3-compatible 同步、加密/完整性、冲突版本、离线重试；模型秘密排除。
- [ ] 用临时数据库和本地 HTTP 服务运行测试；审查并提交。

### Task 3: 多模型、原生语音与识别/整理任务

**Files:** `crates/classmemo-ai/**`。

**Interfaces:** `AiService::new(store:Arc<classmemo_core::Store>,emit:Arc<dyn Fn(Value)+Send+Sync>)->Result<Self>`；`async fn dispatch(&self,method:&str,params:Value)->Result<Value>`。使用核心 Store 接口，不改其他 crate。事件通过 emit 回调发送 `{type:"task.updated",task}` 等。

**Methods:** providers.list/save/delete/test/models、models.catalog/install/remove、audio.start/stop/status/import、tts.speak/stop、records.organize、questions.recognize、assessments.review、students.summarize、tasks.list/cancel。

- [ ] 写兼容 ASR/TTS/text/vision 请求与失败/取消保留原文的测试，确认失败。
- [ ] 实现 provider registry、独立能力选择、私密配置、本地/云端协议适配和连接测试。
- [ ] 迁移已有纯 Rust ASR 算法与热词/学生匹配思路，接入录音及文件导入，提供 TTS 本地与云端执行路径。
- [ ] 实现结构化整理、习题识别、批改建议和学生小结，返回待确认草稿及来源。
- [ ] 用本地协议服务验证，无真实凭据时明确未完成的真实服务验收；审查并提交。

### Task 4: 全新教师工作台 UI

**Files:** `apps/desktop/src/**`，`apps/desktop/index.html`。

**Interfaces:** 只消费 Task 1 的 window.classmemo 与共享类型；不写 Electron/Rust。实体 data 字段以 shared/domain.ts 为准。

- [ ] 建立关键流程测试：创建班级学生、保存文字、确认整理、选题组卷及未配置模型反馈。
- [ ] 实现今日、教室、学生档案、记录、题库、组卷、课表、测评、待办与设置。
- [ ] 实现录音/导入/任务反馈、模型和同步配置、离线/错误/冲突、原始材料追溯。
- [ ] 使用原创成熟视觉、键盘交互、减少动态效果；列表分页且不默认注入演示数据。
- [ ] 运行构建和流程测试，视觉检查；审查并提交。

### Task 5: RN 手机端与相同数据协议

**Files:** `apps/mobile/**`，必要共享纯函数。

**Interfaces:** 使用 shared 领域类型和相同同步对象格式，手机本地 SQLite/附件独立；原生采集和系统权限属于手机实现。

- [ ] 验证本地保存/恢复、同步格式、取消录音和未配置模型行为。
- [ ] 实现手机首页、记录/音频导入、拍题/题库、班级学生、待办与同步设置。
- [ ] 接入实际 RN 音频/相机/文档选择、本地数据与模型适配；标明需要原生开发构建的模块。
- [ ] 运行类型检查/打包验证，记录真机待验内容；审查并提交。

### Task 6: 集成、打包、文档和整体评审

**Files:** `crates/classmemo-worker/**`、`scripts/**`、CI、README、验证说明。

- [ ] 启动真实 Rust worker 完成 RPC 集成测试，验证安全边界和进程退出。
- [ ] 桌面端完成班级→记录→学情，以及题目→组卷→PDF的端到端验证。
- [ ] 运行 npm 测试/类型检查/构建、cargo 测试/检查，修复具体失败。
- [ ] 进行整体审查、更新文档和迁移说明，创建独立分支草稿 PR；不自动合并主分支。

## 执行裁定

用户已明确选择技术栈并要求按完整方案重写，实施无需再次询问方案或执行方式。独立文件所有权的任务并行执行，接口变更由主代理协调；整体集成后统一提交。Rust/云端模型/手机真机的环境限制必须如实记录，不能降格成纯静态原型。
