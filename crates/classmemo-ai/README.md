# ClassMemo AI 与原生音频

`AiService::new(Arc<Store>, emit)` / `dispatch(method, params)` 实现 `docs/protocol.md` 的模型与任务方法。通过回调输出 `task.updated`、`audio.state`、`audio.transcript`、`entity.changed`、`tts.ready`、`tts.stopped`；worker 负责 JSON-RPC 包装。

## 构建与原生打包

- 默认 feature `native-audio` 使用 cpal。Linux 构建需要 ALSA 开发包，运行需要 `libasound.so.2`；macOS/Windows 使用对应系统音频后端。
- `local-asr` 启用迁移的 sherpa-onnx 原生 ASR。完整桌面构建：`cargo build -p classmemo-worker --release --features classmemo-ai/local-asr`。
- sherpa-onnx 1.13.x 使用 `default-features = false`，桌面默认静态链接。`sherpa-onnx-sys` 按目标平台下载官方静态库，缓存到 `target/sherpa-onnx-prebuilt/<platform-release>/lib`。不需要额外携带 sherpa/onnx 共享库；Linux 仍依赖 libc、libstdc++、libgcc、libm 与 ALSA 系统运行库。
- 离线/受代理影响的构建可将官方对应版本归档预先放入目录，设置 `SHERPA_ONNX_ARCHIVE_DIR`。也可提供已解包的对应版本 `SHERPA_ONNX_LIB_DIR`。不得通过关闭 TLS 验证来下载依赖。
- FFmpeg 用于非 PCM WAV 音频，优先读取 `CLASSMEMO_FFMPEG`，随后从 PATH 查找 `ffmpeg`。桌面应随包提供 FFmpeg 并设置此变量。缺少解码器会返回可操作错误，原始文件保持可用。
- `--no-default-features` 可编译不含麦克风和内嵌 ASR 的服务；录音/模型安装请求会清楚报告缺少对应功能。HTTP 模型与音频导入仍可用。

## 模型协议与能力

| 协议 | 能力 | 配置 |
|---|---|---|
| `openai-compatible` | ASR、TTS、text、vision | 本地/云端 URL（包含 API 前缀，例如 `/v1`）、model，可选 API Key |
| `ollama` | text、vision | 默认 `http://127.0.0.1:11434`，model；请求 `/api/chat`，图像按 base64 传递 |
| `anthropic` | text、vision | 默认 `https://api.anthropic.com/v1`，model、API Key；`options.apiVersion` 可覆盖版本头 |
| `doubao` | ASR | 原有 WebSocket 协议，API Key；可选 `options.resourceId`、`modelVersion`、`authMode` |
| `sherpa-onnx` | 本地 ASR | `model` 为引擎名，`modelPath` 为实际模型目录；需 `local-asr` feature |
| `system-tts` | 本地 TTS | macOS `say`、Windows System.Speech、Linux `espeak-ng`/`espeak`，可选 voice |

每种能力独立选择默认配置。显式 providerId 优先，其后为此能力的默认配置；只有一个可用配置时自动采用。有多个配置且未选默认时要求选择，避免隐式切换云端。

OpenAI-compatible ASR 使用 multipart `POST /audio/transcriptions`（file、model、response_format、可选 language/prompt）；TTS 使用 `POST /audio/speech` 并要求真实 WAV。文字/视觉使用 `/chat/completions`。`options.jsonMode=true` 可启用兼容服务的 JSON 模式，默认关闭以适应不支持该选项的服务。Anthropic 和 Ollama 同样解析真实结构化返回，不以占位结果替代失败。

旧版豆包凭据可以在专用 `apiKey` 参数中保存 JSON `{"appId":"…","accessToken":"…"}`，同时设置 `options.authMode="legacy"`。单一 API Key 使用 `apikey` 模式。敏感字段不能置于公开 options。

`providers.test` 验证模型列表/本地可用性/豆包握手并明确注明未执行推理；不将握手成功视为完成真实识别。

## 数据与任务约定

桌面 `ai.complete` 接收 `{providerId?, capability:'text'|'vision', messages, temperature?, maxTokens?}`，
立即返回标准 queued Task；订阅 `task.updated` 或调用 `tasks.list` 获取终态，成功时 `result={text:string}`。
消息保留 `system/user/assistant` 的历史对话，内容支持字符串或 `text` / `image_url` blocks；
视觉图片只接受带正确 PNG/JPEG/GIF/WebP 文件头的 base64 data URL，不接受系统消息中的图片。
请求不接受服务 URL、HTTP headers、模型 ID 或凭据覆盖，全部使用已有 Provider 配置；
通用文字响应不强制解析成 JSON。`tasks.cancel` 会取消排队或在途 HTTP 请求，迟到响应不能覆盖终态。

边界：1–64 条消息，每条最多 32 blocks，总文字最多 240,000 UTF-8 bytes，最多 4 张图，
单图及所有图片解码后合计最多 4 MiB，完整参数最多 7 MiB。
`temperature` 范围 0–2，`maxTokens` 为 1–16,384 的整数；未指定时沿用 Provider 的输出上限或 4,096。
HTTP 保持现有 180 秒超时、无重定向和 4 MiB JSON 响应上限。

- 模型配置存于 `private/ai-providers.json`，凭据单独存于 `private/ai-credentials.json`。Unix 目录权限 0700，文件权限 0600；不写入 Store 实体或同步变更。列表仅返回 `hasCredential`。错误和事件脱敏，上游回显的凭据也不会进入转写记录。
- 录音先建本地草稿，再启动麦克风，将采集声音按原项目格式持续保存为 16 kHz 单声道 16-bit WAV，周期更新 WAV 头。跨回调连续重采样，无需等待 ASR 配置。文件字节达到 core 的 256 MiB 上限（约 139 分钟）即停止采集并明确显示 interrupted，WAV 仍可保存为附件，不会延迟到停止时才发现过大；队列尾部也不能突破上限。停止后导入不可变附件；无 ASR 配置时仍返回保存成功及明确提示。
- 中断采集返回 `audio.state=interrupted`；UI 仍应提供 `audio.stop` 来保存已录内容。worker 重启会修复未完成 WAV 头、恢复关联附件，保留教师已编辑的原文。
- 音频导入单个原始文件最多 256 MiB，较大文件需先分段；已接受的文件先保存记录与原附件，再异步解码/转写。原生 PCM WAV 按块读取；其他格式经 FFmpeg。解码后处理上限 3 小时，每个推理段约 60 秒。失败、取消均保留原附件和已完成的转写段。
- Task progress 为 0–1。普通任务并发 2，原生识别并发 1，最多 32 个待处理任务；终态不能被迟到的响应覆盖。ONNX 内部调用不能强制中断，取消后其专用并发许可保持到当前有限段退出，且不再回写结果。
- `records.organize`、`questions.recognize`、`assessments.review`、`students.summarize` 返回草稿并登记可取消任务，UI/worker 应并发处理 RPC。它们不直接确认观察、保存题目、写成绩或更新学生小结。
- 学生关联仅接受原文出现的姓名/别名在当前班级中唯一精确匹配。模型提供的 ID 被丢弃；重名/同音均保持待确认。
- 学生小结来源仅接受实际提供的记录 ID；批改分值以保存的试卷分值为准，错题 ID 必须属于试卷。题目识别始终设置 reviewed=false。
- `tts.speak` 返回 taskId。完成任务 result 与 `tts.ready` 包含 attachmentId，renderer 使用安全附件协议播放；`tts.stop` 取消尚未完成的合成并通知 UI 停止播放。服务不宣称自己已经播放音频。

## 模型管理

模型目录包含 SenseVoice、双语/中文 Zipformer、FunASR-Nano、Qwen3-ASR。安装执行真实 HTTPS 下载、长度限制、SHA-256 记录、安全解包、必需文件校验与原子目录移动；删除只作用于目录中已知模型的受管目录。未编入 `local-asr` 时 catalog.available=false，并提供原因。

`models.catalog` 提供 `id,name,description,engine,capabilities,sizeBytes,installed,available,reason,modelPath` 等字段。安装任务完成时 result 为 `{id,modelPath,installed:true,sha256}`。创建 provider 时使用 catalog.engine 作为 model，而不是下载 artifact id。

许可与迁移归属见 `NOTICE.md`、仓库 `LICENSE` 与 `THIRD_PARTY_LICENSES.md`。

## 验证

常规协议/数据库/引擎测试（不调用付费 API）：

```sh
cargo test -p classmemo-ai --features local-asr
cargo test --workspace --features classmemo-ai/local-asr
```

一次公开模型端到端验收（约 158 MB 下载，临时目录；实际安装→官方中文 WAV→本地推理→删除）：

```sh
cargo test -p classmemo-ai --features local-asr --test native_acceptance -- --ignored --nocapture
```

2026-11-29 已在 Linux 完成上述真实 SenseVoice 验收。麦克风设备/系统权限、macOS/Windows 系统语音、用户实际云端账户仍需相应平台和账户验收；其未验状态不替代协议与本地推理测试结果。
