# ClassMemo 教师工作台：完整重写设计

## 已确认的产品与技术决策

用户已要求按完整方案重写：桌面 Electron + React + TypeScript，原生计算与数据层 Rust；移动端 React Native。教师工作台是产品中心，语音与学情能力贯穿工作流。网页不作为独立产品交付。保留本地优先、离线记录，增加用户可配置的云存储和多设备同步。ASR、TTS、文本和视觉模型均区分本地与云端，允许多配置、多模型和按任务选择。

本设计记录前面讨论已经确定的范围，不再次请求技术栈审批。具体文件拆分、协议命名和视觉细节由实现者决定。发布到商店、合并主分支、使用付费模型账户均不在本次自动执行范围内。

## 产品工作流

1. **今日工作台**：当前班级、今日课程、待跟进、最近记录与处理任务，快捷录音、文字记录、拍题/导入和查找学生。首页不堆技术配置。
2. **班级与课堂**：创建班级、手动/名单批量录入学生、学生多班级关系、座位、点名、随机点名、计时器、课堂观察。教室采用原创的克制布局，不复制参考项目的受限图形或源码。
3. **学生学情**：学生档案、原始记录、观察事件、待办、成绩和错题关联；摘要必须来源于实际记录，保留证据和日期。重名、别名及跨班级匹配有歧义时保留待确认状态。
4. **语音记录**：即时录音、停止、原始音频保存、转写、编辑、AI整理、确认归档；导入已有录音并转写，显示进度与错误，允许重试。未配置模型也可保存记录。关闭面板不能静默丢失内容。
5. **模型中心**：独立配置 ASR/TTS/text/vision，模型配置保存名称、协议、位置、本地路径或 URL、模型 ID 和能力。秘密不随业务数据同步，不在状态事件和日志回传。提供连接测试和明确的未配置/不支持状态。兼容云端及本机 OpenAI-compatible 服务、Ollama、原有豆包和 sherpa-onnx 本地 ASR；TTS 提供本地与云端实际执行路径。
6. **习题与组卷**：图片/文档导入、识别草稿、题干/选项/答案/解析/知识点人工校对、入库、筛选搜索、组卷、排序、分值、独立答案、打印/PDF导出。公式安全渲染。模型识别不能未经确认覆盖题目。
7. **教学与评价**：课程计划/课表/进度，测评与成绩录入，按试卷批改建议及教师确认，错题跟进；所有 AI 结果均可编辑、追溯，不伪造已批改或已识别结果。
8. **同步**：用户配置 WebDAV 或 S3-compatible 存储；先本地事务保存、后台同步。按变更与附件同步，不上传并覆盖整份 SQLite。设备标识、稳定 ID、修订版本、删除标记、并发冲突及手动合并均须有模型。凭据、模型权重、绝对路径不进入业务变更。
9. **移动端**：RN 独立交互，支持随手录音、录音导入、拍题、查看学生/记录/题库和待办、离线保存及相同同步协议。重模型按设备能力选择，不能把桌面进程方案直接搬到手机。

## 数据与迁移

使用 SQLite 存储版本化实体，稳定 UUID、kind、data、revision、updatedAt、deletedAt；常用关系和检索建立索引。实体包括 class、student、record、event、todo、question、paper、lesson、assessment、score、attendance。附件独立存储，以附件 ID 引用，不以绝对路径跨设备关联。

旧库只读导入：复制/备份后导入新库，班级、学生、多班级关系、别名、原文、事件、待办、候选及摘要尽量保留；稳定旧 ID 映射支持重复导入不重复。不得自动修改旧 SQLite 或旧配置。旧版 Tauri 源码保留为迁移参考，发布入口全部切换 Electron。

同步使用不可变变更对象；每次本地编辑有 changeId、deviceId、entity、baseRevision/baseChangeId。相同 changeId 重放必须幂等。并发编辑保留冲突版本，不能以客户端时间简单覆盖。删除为 tombstone。附件内容 hash 检查完整性。同步有加密模式及恢复密钥/口令配置，未配置远端时本地功能完整。

## 架构与目录

- `apps/desktop/electron/`：主进程、受限 preload、Rust worker 生命周期、文件选择、系统集成与打印。
- `apps/desktop/src/`：全新 React 工作台。仅通过 preload 提供的白名单 API 访问原生能力。
- `apps/mobile/`：React Native 应用，独立依赖和原生能力适配。
- `packages/shared/src/`：跨端实体类型、协议、验证和纯业务工具。
- `crates/classmemo-core/`：SQLite、实体、附件、迁移和同步。
- `crates/classmemo-ai/`：模型配置、录音/转写/TTS、视觉识别和整理任务。
- `crates/classmemo-worker/`：JSON-RPC 2.0 over stdio 的桌面工作进程；stdout 只输出协议，诊断写 stderr。
- `docs/`：产品方案、构建和迁移说明、验证记录、已知平台限制。

Electron 开启 contextIsolation、sandbox，关闭 nodeIntegration；不暴露任意文件系统、shell 或通用 IPC。Rust 崩溃要反馈并可恢复，未完成录音原文件保留。CPU 密集任务与界面隔离，长音频分块、任务受限并发、列表分页、图片缩略图；系统能自动处理的事情不增加额外确认。

## 统一协议

请求 `{jsonrpc:"2.0",id:string,method:string,params:object}`；响应 `{jsonrpc:"2.0",id,result}` 或 `{jsonrpc:"2.0",id,error:{code,message,data?}}`。通知 `{jsonrpc:"2.0",method:"event",params:{type:string,...}}`。数据字段 camelCase，时间 ISO8601；课程的日历日期使用 `YYYY-MM-DD`。

统一实体 `{id,kind,data,revision,updatedAt,deletedAt?,changeId?,deviceId?}`。列表响应 `{items,total}`。附件 `{id,name,mimeType,size,sha256,createdAt}`。任务 `{id,kind,status,progress,message,createdAt,updatedAt,result?,error?}`，status 为 queued/running/completed/failed/cancelled。

`entity.put` 参数 `{kind,id?,data,expectedRevision?}`；`entity.list` 参数 `{kind?,classId?,studentId?,query?,limit?,offset?,includeDeleted?}`；`entity.get/delete/restore` 参数 `{id,expectedRevision?}`。数据校验集中于核心，UI 校验用于即时反馈。其他方法定义见 `packages/shared/src/protocol.ts` 与实施计划。

## 原创视觉与交互方向

成熟教师工具：浅灰白底、深墨色文字、单一低饱和蓝色强调，紧凑侧栏、清晰标题、足够留白。班级课堂可有轻量座位图，但不做幼态卡通。首页引导由实际数据决定；演示数据只有用户主动选择才创建，并可整体移除。状态变化使用短而连续的动画，尊重减少动态效果设置。保存反馈即时；可撤销的操作提供撤销，危险删除提供确认；长任务不阻断当前工作。

## 验收与诚实边界

必须能安装依赖、构建桌面、启动真实 Rust worker，完成班级→学生→记录→事件/待办，题目→试卷→PDF的端到端流程；同步使用可控本地 WebDAV/S3 测试服务验证并发和恢复，不能只断言 mock 被调用。验证 IPC 拒绝非法方法、worker 异常、重复导入、同步冲突和删除、模型失败不丢原文。

未提供用户模型 API Key、模型权重或云存储账户时，用本地协议测试服务验证适配器，明确区分“协议测试通过”和“用户实际服务已连通”。Linux 环境不能代替 macOS/Windows 原生录音、系统快捷键、签名安装与真机 RN 验收。报告实际完成项及平台待验项，不把占位页面或未接通按钮称为功能完成。
