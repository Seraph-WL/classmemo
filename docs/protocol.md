# 桌面与 Rust 核心协议

实体和 UI 类型以 `packages/shared/src/domain.ts` 为准。数据核心请求经过 Electron preload 白名单转发到 Rust worker，使用 JSON-RPC 2.0 over stdio。文件选择、工作空间切换和教师协作由桌面主进程协调。

## 数据核心

- `entity.list({kind?,classId?,studentId?,query?,limit?,offset?,includeDeleted?,filters?}) -> {items,total}`，默认分页 100，最大 500。`filters` 支持 status、done、focused、reviewed、deleted、date/dateFrom/dateTo、assessmentId、paperId 、工作台集合 collection 和单项作业登记 homeworkId。筛选先于分页与计数。
- `entity.get({id}) -> Entity|null`；`entity.put({kind,id?,data,expectedRevision?}) -> Entity`。
- `entity.delete/restore({id,expectedRevision?}) -> Entity`，删除为 tombstone。
- `entity.batch({operations:[{method,params}],preconditions?:[{id,changeId?}],workstationWrite?:boolean}) -> {results:unknown[]}`，在同一事务内校验每个前置实体的 changeId，再执行原子写入。省略 changeId 表示该实体须尚未创建。
- `workspace.summary({}) -> {counts,pendingRecords,openTodos}`；`workspace.demo({remove?:boolean})` 仅在用户主动选择时执行。
- 桌面调用 `workspace.backup({})`，由系统目录选择器确定导出位置，完整备份使用独立文件夹。
- `restoreBackup()` 通过主进程选择并校验完整备份，要求数据库 SHA-256、附件和清单一致。两次确认后自动备份当前资料，重启切换整个工作空间。操作、凭据与撤销步骤见[完整备份与故障恢复](backup.md)。
- `attachments.import({path}) -> Attachment`；`attachments.list({ids?:string[]}) -> Attachment[]`。
- `records.confirm({recordId,expectedRevision?,observations:ObservationDraft[]}) -> {events:Entity[],todos:Entity[],record:Entity}`。

## 模型与任务

- `providers.list({}) -> ProviderProfile[]`，不返回密钥；`providers.save({profile,apiKey?,clearCredential?}) -> ProviderProfile`；`providers.delete({id})`。
- `providers.test({id}) -> {ok,message}` 或 `providers.test({profile,apiKey?}) -> {ok,message}`。后者在保存前测试当前配置。`providers.models({id}) -> {models:string[]}`。
- `models.catalog({}) -> ModelDescriptor[]`；`models.install({id}) -> Task`；`models.remove({id})`。
- `audio.start({classId?,providerId?}) -> {recordId,state}`；`audio.stop({}) -> {recordId,state,taskId?}`；`audio.status({}) -> {state,recordId?}`。
- `audio.import({attachmentId,recordId?,classId?,providerId?}) -> Task`，task.result 包含 recordId。不传 recordId 时创建导入记录；传入时只重试这条有效记录绑定的同一原件，保留人工正文和已归档状态，最新结果写入 transcript。
- `tts.speak({text,providerId?,voice?}) -> {attachmentId?:string,taskId?:string,playing?:boolean}`；`tts.stop({})`。
- `records.organize({recordId,providerId?}) -> OrganizeResult`，不自动确认归档。
- `questions.recognize({attachmentId?,text?,providerId?}) -> {questions:QuestionData[]}`，返回待校对草稿。
- `assessments.review({attachmentId,paperId,studentId?,providerId?}) -> {score,maxScore,comment,wrongQuestionIds,suggestions?}`，不直接写成绩。
- `students.summarize({studentId,providerId?}) -> {summary,sources:string[]}`，UI确认后可保存。
- `tasks.list({}) -> Task[]`；`tasks.cancel({id}) -> Task`。
- 通知 `task.updated`、`audio.state`、`audio.transcript`、`entity.changed`；由 worker 包装成 method=event 的 JSON-RPC notification。

工作台通过 `entity.batch` 写回时设置 `workstationWrite: true`。桌面端按接收窗口标记 `entity.changed` 的 `fromThisWindow`。工作台忽略本窗口自身写回以及 `receivedChanges === 0` 的同步事件，保留来自其他窗口或实际外部变更的更新。

## 同步

- `sync.status({}) -> SyncStatus`，config 中凭据置空，提供 hasCredential/hasPassphrase 等元信息可扩展。
- `sync.configure({config:SyncConfig}) -> SyncStatus`；未提交的秘密保持原值，清除必须明确。
- `sync.run({}) -> SyncStatus`；`sync.conflicts({}) -> SyncConflict[]`。
- `sync.resolve({id,choice:'local'|'remote',data?}) -> Entity`。
- 共享不可变变更 schema 为 `SyncChange`。多个设备同时修改同一祖先产生冲突，重复变更幂等。

## 教师协作

桌面通过 `teacherCollaboration(request)` 调用主进程，类型以 `packages/shared/src/teacher-collaboration.ts` 为准。文件交换使用 `{op:'exportPackage',kind:'enroll'|'action'|'receipt',id}` 和 `{op:'importPackage'}`。加密的 `.cmteacher` 文件分别传递绑定申请、观察或状态变更、回执。导出只确认已写入本地文件，送达以导入回执为准。教师协作连接、消息和反馈独立于个人多设备同步与完整备份。详见[教师协作](teacher-collaboration.md)。

## 原生选择与资源

renderer 只能通过 `pickFiles(kind)` 获取原生选择后的附件。音频使用附件 ID 交给 audio.import。附件访问使用 `classmemo://attachment/<id>`，主进程验证 ID 并从核心获取真实路径；不暴露通用文件协议。

手机离线拍照保存为 `question` 草稿，`source='photo-inbox'`、`reviewed=false`，通过 attachmentIds 保留原件。两端可重新打开；校对保存用 entity.batch 原子创建正式题目并移除待识别草稿。组卷选择必须使用 `filters.reviewed=true`。question.attachmentIds 保存校对来源。figureAttachmentIds 按题面顺序存储，answerFigureAttachmentIds 仅供查看答案或导出教师版。两组重叠时按答案图处理。

错误不得包含密钥。RPC 方法不存在返回 -32601；无效参数 -32602；修订冲突通过错误 message/data 让 UI 提示重新加载或保留本地修改。后台任务错误保留原始记录和附件。
