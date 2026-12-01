# 桌面与 Rust 核心协议

实体和 UI 类型以 `packages/shared/src/domain.ts` 为准。每个工作台请求经过 Electron preload 白名单转发到 Rust worker，使用 JSON-RPC 2.0 over stdio。

## 数据核心

- `entity.list({kind?,classId?,studentId?,query?,limit?,offset?,includeDeleted?,filters?}) -> {items,total}`，默认分页 100，最大 500。`filters` 支持 status、done、focused、reviewed、deleted、date/dateFrom/dateTo、assessmentId、paperId 、工作台集合 collection 和单项作业登记 homeworkId。筛选先于分页与计数。
- `entity.get({id}) -> Entity|null`；`entity.put({kind,id?,data,expectedRevision?}) -> Entity`。
- `entity.delete/restore({id,expectedRevision?}) -> Entity`，删除为 tombstone。
- `entity.batch({operations:[{method,params}],preconditions?:[{id,changeId?}]}) -> {results:unknown[]}`，在同一事务内校验每个前置实体的 changeId，再执行原子写入。省略 changeId 表示该实体须尚未创建。
- `workspace.summary({}) -> {counts,pendingRecords,openTodos}`；`workspace.demo({remove?:boolean})` 仅在用户主动选择时执行。
- `workspace.importLegacy({path})` 仅由文件选择器授予路径；旧 SQLite 只读、重复导入幂等。
- `workspace.backup({path?})` 输出备份信息，不覆盖既有文件。
- `attachments.import({path}) -> Attachment`；`attachments.list({ids?:string[]}) -> Attachment[]`。
- `records.confirm({recordId,expectedRevision?,observations:ObservationDraft[]}) -> {events:Entity[],todos:Entity[],record:Entity}`。

## 模型与任务

- `providers.list({}) -> ProviderProfile[]`，不返回密钥；`providers.save({profile,apiKey?,clearCredential?}) -> ProviderProfile`；`providers.delete({id})`。
- `providers.test({id}) -> {ok,message}`；`providers.models({id}) -> {models:string[]}`。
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

## 同步

- `sync.status({}) -> SyncStatus`，config 中凭据置空，提供 hasCredential/hasPassphrase 等元信息可扩展。
- `sync.configure({config:SyncConfig}) -> SyncStatus`；未提交的秘密保持原值，清除必须明确。
- `sync.run({}) -> SyncStatus`；`sync.conflicts({}) -> SyncConflict[]`。
- `sync.resolve({id,choice:'local'|'remote',data?}) -> Entity`。
- 共享不可变变更 schema 为 `SyncChange`。多个设备同时修改同一祖先产生冲突，重复变更幂等。

## 原生选择与资源

renderer 只能通过 `pickFiles(kind)` 获取原生选择后的附件。音频使用附件 ID 交给 audio.import；旧库选择后直接导入并返回空附件数组。附件访问使用 `classmemo://attachment/<id>`，主进程验证 ID 并从核心获取真实路径；不暴露通用文件协议。

手机离线拍照保存为 `question` 草稿，`source='photo-inbox'`、`reviewed=false`，通过 attachmentIds 保留原件。两端可重新打开；校对保存用 entity.batch 原子创建正式题目并移除待识别草稿。组卷选择必须使用 `filters.reviewed=true`。question.attachmentIds 保存校对来源。figureAttachmentIds 按题面顺序存储，answerFigureAttachmentIds 仅供查看答案或导出教师版。两组重叠时按答案图处理。

`legacy.imported` 通知的 result 包含 imported、skipped、preservedCandidates、backupPath、warnings。界面立即展示报告，并在数据设置保留最近一次结果；材料缺失不能被当作无警告的完整迁移。

错误不得包含密钥。RPC 方法不存在返回 -32601；无效参数 -32602；修订冲突通过错误 message/data 让 UI 提示重新加载或保留本地修改。后台任务错误保留原始记录和附件。
