# 工作台重写验证记录

> 本文保留早期 Electron/RN 重写阶段的验证记录。后续整合时的测试与截图见[原工作台整合验收](workstation-integration-verification.md)。当前导航、备份恢复、离线协作及回归脚本见[桌面版操作指南](teaching-workflows.md)。

本记录对应 `rewrite/electron-workbench` 分支的 Electron + Rust 桌面与 React Native 手机重写。基线为原 Tauri 项目 `afaf0fc`。日期：2026-11-29。

## 已执行的检查

| 检查 | 实际结果 |
| --- | --- |
| 桌面与共享 TypeScript | `npm run typecheck` 通过 |
| 桌面组件、IPC、worker 生命周期、试卷导出 | `npm test`，23 项通过，0 失败 |
| Rust workspace（默认启用内嵌 ASR） | 105 项通过，0 失败；需要下载权重的 1 项验收在常规测试中显式忽略 |
| 真实本地 SenseVoice | 上述独立验收已实际执行：官方模型下载 → 安装 → 官方中文 WAV 推理 → 删除模型，通过；并验证原始附件仍保留 |
| 手机 TypeScript | `npm run typecheck` 通过 |
| 手机 SQLite、HTTP 模型、原生适配、同步和 UI 工作流 | `npm test`，34 项通过，0 失败 |
| 手机 Android / iOS Metro | `EXPO_OFFLINE=1 npm run export` 双端 Hermes 导出成功，约 4.4 MB / 端 |
| React Native 原生依赖 | Android / iOS 自动链接和 Expo 配置检查通过；这不是原生编译结果 |
| Electron 生产构建 | 主进程、preload、文档解析线程、React renderer 均构建成功 |
| Rust release worker | 默认本地 ASR 构建成功，Linux x64 可执行文件约 37 MiB |
| 真实 Electron 端到端 | `scripts/e2e.mjs` 完整退出码 0；实际使用 Rust worker、SQLite 和文件系统 |
| Linux 解包应用目录 | electron-builder 构建成功，包含 ASAR、原生 worker、FFmpeg、canvas 和第三方声明 |
| Linux 安装产物 | `npm run package -w @classmemo/desktop -- --linux` 退出码 0；AppImage 约 202.3 MB，Debian 包约 160.2 MB |
| 随包二进制 | 从解包目录实际启动 worker，system.info 与 5 项本地模型目录返回成功；随包 FFmpeg 实际执行 `-version`；许可证清单含 278 项依赖 |

## 端到端覆盖了什么

实际启动 Electron，先验证新安装没有演示记录、renderer 没有 Node.js 接口、非法原生 RPC 被拒绝，然后通过界面主动建立示例工作空间并打开当时的全部十个工作区。

远端验收还发现首次窗口可能已加载但未收到首帧显示通知。主进程现在用 ready-to-show / did-finish-load 的一次性保障显示窗口，已显示或被教师隐藏的窗口不会因后到事件再次弹出。E2E 可通过 `CLASSMEMO_TEST_SKIP_READY_TO_SHOW=1` 故意跳过首帧通知；本地已先重现失败，再以相同真实 Electron 工作流验证修复。CI 使用该回归模式，保留正常单实例锁和全部业务断言。

课堂记录流程实际执行了：新建文字 → HTTP 协议适配 → AI 观察草稿 → 教师编辑 → 确认归档 → 学生关联观察与待办。草稿阶段没有提前写入已确认观察，原始记录在确认后仍可读取。

试卷流程实际执行了：手动录题 → 人工校对 → 选题与保存快照 → Chromium 导出真正 PDF。生成 PDF 已用 Poppler 提取文字并渲染检查，中文与公式清晰，学生卷不包含参考答案。导出 PDF 又被原生文件选择器导入，在独立文档线程中栅格化为 PNG，经视觉接口生成草稿；同时检查 TXT 内容哈希路径的格式判断与原始附件追溯。

备份流程通过原生目录选择器创建备份，检查 `backup.json` 明确不含模型和同步凭据。

这些 HTTP 模型步骤使用本地可控协议服务，验证真实网络请求、图像载荷、任务与持久化流程；它们不代表已经测试任何用户的付费账户，也不用于证明大模型识别或批改准确率。本地 SenseVoice 验收另用真实权重执行推理。

已实际生成 `ClassMemo-0.2.0-linux-x86_64.AppImage` 和 `ClassMemo-0.2.0-linux-amd64.deb`。检查了解包 ASAR 中的主进程、preload、renderer、文档线程，以及 ASAR 外的 FFmpeg / canvas 原生文件。未在本环境中执行系统安装，也未据文件存在声称安装后 UI 已验收。

## 数据保留与跨设备检查

- 当时验证了旧 SQLite 只读导入、重复导入幂等、数据迁移与缺失音频警告。现版已移除此入口，换机请使用[完整备份与恢复](backup.md)。
- 不可变附件按内容 hash 校验。备份和同步不复制模型密钥。损坏的模型 / 同步配置不会阻止普通离线记录访问，也不会被自动覆盖为默认配置。
- 实际 Rust worker 与移动 SQLite 通过真实 HTTP WebDAV 服务交换加密实体和附件，包含并发编辑、编辑与删除冲突、人工解决后双端收敛、附件延后恢复。
- S3 实际签名 HTTP、超过 1,000 个对象的分页、条件写入和官方签名参考向量；AES-GCM 加密格式另与独立标准加密实现互验，错误口令、错误路径、篡改和明文降级均拒绝。
- 记录确认带修订检查；重复确认不能重复创建学生观察。迟到的 ASR 分段不能重新打开已归档记录；重试沿用原记录与原附件，人工正文和最新转写分开保留。
- 手机照片先持久化为未校对的待识别草稿；模型失败、关闭界面、SQLite 重开后仍有恢复入口。保存题目与移除待识别草稿使用同一事务，过期修订整批回滚。
- 只有已校对题目进入组卷分页。打印拒绝未校对快照，原始识题照片不会自动成为打印附图，避免把答案一起印入学生卷。
- 模型返回的学生 ID 不作为归属依据；只从原文出现的姓名 / 别名做唯一精确匹配。学情小结来源和批改错题 ID 必须属于实际提供的材料。
- 手机前台自动同步会合并连续写入、避免重叠请求，在回到前台时拉取；后台与停用时停止定时调度。TTS 停止会取消尚未完成的生成，迟到响应不会播放。

## 本环境的限制

| 能力 | 验证边界 |
| --- | --- |
| Linux 桌面 UI、SQLite、文件、文档、PDF | 已实际执行；图形会话使用 Xvfb |
| Linux 本地 ASR | 已实际推理 SenseVoice；其他目录模型的安装 / 引擎适配有测试，未逐一下载并做准确率验收 |
| 麦克风、系统扬声器、全局快捷键、托盘体验 | 没有物理音频设备，仍需桌面实机检查 |
| Windows / macOS | 已提供各自原生构建的 Actions 矩阵；本机没有这些操作系统，不能据此声称安装、录音、签名与公证已验收 |
| React Native | TypeScript、数据与协议、自动链接、双端 JS bundle 通过；没有 Android / iOS 模拟器或真机，APK / IPA 编译、权限、相机、后台录音和本地权重推理未验收 |
| 用户模型与云存储 | 未使用用户密钥或账户；真实账户连通性需要配置后验证 |
| 远端 GitHub Actions | 配置已通过 actionlint 和静态审查；未运行过的 job 不算通过 |

受当前执行环境的 Unix socket 限制，E2E 仅在测试引导文件中替换了单实例锁，并使用 `--no-sandbox` 启动 Chromium。产品代码保留单实例锁、renderer `sandbox: true`、`contextIsolation: true` 和 `nodeIntegration: false`。这些环境措施不构成对操作系统沙箱的验收。

本地 SQLite 与附件不是整盘加密存储；同步对象加密与本机磁盘保护是不同边界。模型权重、设备凭据和本机绝对路径不参与业务同步。

## 重跑

```sh
npm ci
npm run typecheck
npm test
npm run test:rust
npm run build
npm run build:worker
npm run test:e2e
```

Linux 无桌面会话时可使用 `xvfb-run -a npm run test:e2e`。在允许正常单实例锁的系统中不要启用测试引导替换。

```sh
cd apps/mobile
npm ci
npm run typecheck
npm test
EXPO_OFFLINE=1 npm run export
```

原生模型验收命令与官方下载约束见 [AI 服务说明](../crates/classmemo-ai/README.md)。备份与恢复步骤见 [备份与恢复说明](backup.md)。手机完整开发构建与模型路径见 [NATIVE_MODELS.md](../apps/mobile/NATIVE_MODELS.md)。

## 发布前的平台验收

对应平台的负责人需要用真实设备检查安装启动、麦克风权限、录音中断恢复、关闭 / 退出、快捷键、音频播放、打印和一次真实云端模型请求。手机还需要检查相机、退后台与系统中断、照片重启恢复以及从另一台设备同步来的附件。代码签名、公证、商店发布与自动更新服务需要单独配置。

当时的交付保留了独立重写分支与旧版源码归档。
