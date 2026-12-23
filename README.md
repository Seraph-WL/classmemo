# ClassMemo

一个以日常教学为中心的本地优先工作空间：在课堂上留下观察，在课后整理学生学情，把好题沉淀为自己的题库与试卷。

桌面整合了[赛博老爸的教师班主任工作台](https://github.com/cyberdaddyleo/workstation-teacher)。ClassMemo 绘制的教室、师生和助手接入原工作台的教学操作，并与本地数据、语音、多模型和加密同步共用。当前版本为 **ClassMemo 独立维护的非官方、非商业衍生版本**，原作者未参与、认可或赞助本版本。

**桌面：Electron + React + TypeScript + Rust。Android 和 iOS 使用 React Native + Expo 原生开发构建，HarmonyOS NEXT 使用 ArkTS 和 ArkUI。** 完整工作台和班级档案放在老师自己的电脑。老师可以用手机离线拍、写、录，按需连接同一存储空间同步。上课前导出课堂文件，通过学校允许的 U 盘或校内文件平台带到教室。单屏一体机用 WPS、PowerPoint、浏览器或 PDF 阅读器打开即可，无需安装 ClassMemo 或登录教师账号。[教室离线使用指南](docs/classroom-display-and-distribution.md)

[桌面版操作指南](docs/teaching-workflows.md) · [完整备份与恢复](docs/backup.md) · [教师协作与离线传递](docs/teacher-collaboration.md)

![ClassMemo 课堂示例，早期版本界面](docs/images/workbench.png)

上图为早期版本的示例班级。[早期课堂工具验收归档](docs/classroom-verification.md) · [原工作台整合验收](docs/workstation-integration-verification.md)。

## 功能

| 工作区 | 实际工作流 |
| --- | --- |
| 课堂 | 支持师生双视角的图形教室、推拉黑板、今日值日牌、悬停档案、考勤、随机点名、点评、作业检查和调座位。新安装默认空白，可选择示例班级 |
| 课堂角色 | 18 门学科的老师、课代表和 12 种班级职务均有男女形象。在「设置 → 个人与学期 → 个人资料」或学生编辑页展开「更换形象」，可新建角色、改配色、分别上传正背面图片。[查看全部角色](docs/images/classroom-roles.png) |
| 班级与学生 | 多班级关系、名单批量录入、别名、学生档案、成长观察、成绩和错题。家长沟通可按学生与时间引用已有的迟到、缺交或课堂观察，逐条预览日期与出处。 |
| 教师协作 | 任课老师分享一条课堂表现，班主任可转为待办并回复。任课老师在原记录中查看反馈。「设置 → 同步与协作」提供局域网连接和加密的 `.cmteacher` 文件交换，无需启用个人多设备同步。[连接与使用说明](docs/teacher-collaboration.md) |
| 课堂工具 | 在教师电脑上计时、记录课堂表现、制作生日贺卡并导出 PDF。学情默认看近 30 天的表现，也可查看考试成绩或名次，课堂点评可选加分。 |
| 班级大屏 | 在「课堂 → 课堂工具 → 班级大屏」选取荣誉表彰、家长会汇报、今日班务或班主任月报，点击「导出离线网页」。默认隐藏个人分数，值日姓名需单独勾选。教室浏览器双击网页画面可全屏轮播。 |
| 系统提醒 | 在「设置 → 桌面偏好 → 系统提醒」开启待办到期或课前提醒。macOS 首次启用时按系统提示允许通知。若曾拒绝，可点「打开系统通知设置」调整权限，返回后点「发送测试提醒」验证。Windows 也支持跳转到系统通知设置。 |
| 课堂记录 | 手机首页可以直接写一句、点「记下」，也可从系统相册分享一张或多张照片，离线保存原图。手机照片已传到私人电脑时，可在「记录与待办 → 课堂记录 → 导入照片」保存，无需开启设备同步。电脑运行 ClassMemo 时，按 macOS 的 ⌘⌥J 或 Windows 的 Ctrl+Alt+J 可打开独立的「随手记」小窗。支持即时录音、多选导入录音笔文件、按需转写、AI 整理和编辑观察标签。草稿可从「今日工作台 → 最近草稿」或「课堂记录」找回，教师确认后可归档或生成待办。 |
| 题库 | 「题库与资源 → 题库 → 导入题目 → 识题与校对」支持从图片或 PDF 跨页框选题面、参考答案，也可用本机 OCR 或已配置的 AI 提取文字。使用本机 OCR 识别扫描件时按需下载约 54 MB 的 PaddleOCR 包。已有 JSON 或 CSV 题库可在「导入题目 → 导入已有题库」选择文件，逐题核对后入库。 |
| 图书角与英语角 | 图书角可按学段浏览五类精选或跨类搜索。英语角可在本机试听对话，也可选情景对话、阅读选篇或自填英文，点击「导出离线领读」。在教室浏览器打开 HTML 后点击「开始领读」。「添加文件」支持多选 PDF、Word（DOCX）、TXT、Markdown、图片或音频。资料放入当前班级的对应角，随工作空间备份。 |
| 英语课文听读 | 在「英语角 → 课文听读」导入音频和同名 LRC 字幕，或导入含 `book.json` 的 NCE 格式课本目录，即可逐句点读。此处最近导入的一组听读资料保存在当前设备，独立于工作台备份。 |
| 组题 | 在「题库与资源 → 组题」从题库选题、排序、设分值，保存后保留题目快照。在「打印与导出 → 预览与导出」选择 A4 单栏、A3 双栏或 8 开双栏。学生卷可添加密封线并导出 PDF。讲评 PPTX 默认每道题单独起页，可选在各题后附答案和解析，长题自动续页。 |
| 作业登记 | 在「作业与考评 → 作业」按学号或拼音查找，全班多选，一次填写其余未登记学生。课代表可用纸质名单记录少数例外；校方允许安装并且两台电脑可互访时，也可用单项作业登记文件。Android 和 iOS 可查看已同步的结果。 [操作说明](docs/homework-registration.md) |
| 科目资源 | 按学段、学科、版本、册次和章节选资料。可直接看题干、选题组卷，从原卷截取带图试题，阅读出版社原版或离线 PDF。支持导入自己的教材、试卷与答案。 |
| 备课与课件 | 从科目资源选题，或在「教学计划 → 按日备课」打开课程制作课件。分环节倒计时在本机跳到绑定页。点「导出课件」可核对学生可见内容，导出课堂版 PPTX、PDF 讲义或单文件离线 HTML。含互动页时选 HTML 以保留操作。教师自用的 PPTX 可另行勾选附上备注和参考答案。 |
| 课程与评价 | 在「作业与考评 → 考试与成绩」选定考试和班级，点「考试科目与范围」关联大纲与知识点，在「答卷批改」核对 AI 建议。「错题集」按已有作答统计历史错题率，并可按题生成讲解。 |
| 模型与同步 | ASR / TTS / 文本 / 视觉分别配置本地和云端服务；WebDAV / S3 兼容存储、加密附件与冲突处理 |

在「题库与资源 → 科目资源 → 浏览知识点与诊断练习」选择学科，首次下载后即可离线查知识点、看题目和解析、选题组卷。可以检查新版资源，也可以退回已下载的版本。上游提供覆盖小学、初中和高中的 11 科 AI 诊断练习，使用前请核对题目与答案。历年考试原卷在真题目录里单独查找。[数据发布与许可](https://github.com/xiaoyang111222/cn-math-taxonomy/releases/tag/v2026.11.27)

桌面侧栏有八个入口，分别是今日工作台、课堂、教学计划、记录与待办、作业与考评、题库与资源、学生名单和 AI 助手。左下角「设置」分为个人与学期、班级与课堂、模型与语音、同步与协作、桌面偏好、数据与关于六组。[查看各项操作与注意事项](docs/teaching-workflows.md)

在「教学计划 → 周课表」点一节课就能备课或查看课件。点击学生后，在同一份档案的「成长与观察」回看记录和跟进情况。

在「作业与考评 → 考试与成绩」可切换分数录入、答卷批改、评语与错题、考试分析。要给家长发成绩，在「考试分析 → 单人成绩反馈条」搜索学生，核对预览后点「导出此人 PDF」。「导出全班 PDF」包含该班所有学生，每人一页，仅供打印后分别发放。

原工作台的业务数据现保存到同一 SQLite 工作空间：标准班级、学生、测评等复用既有实体，课表、座位、点评、题目批改和 UI 偏好等按条目保存为扩展实体。图片纳入受管理附件；不再将整份工作台存进浏览器 localStorage 或作为一个同步对象。

Android 和 iOS 采用独立原生交互。工作台、记录、题库、学生四个主入口，以及模型和同步设置。班级、学生和记录均可离线保存。原生麦克风、相机、文件选择、SQLite 和系统凭据存储直接用于实际操作。

拍下的习题会先保存为“待识别照片”，即使离线或没有配置模型，重启后也能继续处理；同步后可在桌面识别和校对。组卷只选择已经确认的题目。

### 语音与模型

- **ASR**：桌面内嵌 sherpa-onnx，可下载 SenseVoice、Zipformer、FunASR-Nano、Qwen3-ASR；也可配置豆包或 OpenAI-compatible 服务。手机提供原生 Sherpa 适配和 HTTP ASR。
- **TTS**：桌面系统语音、手机系统语音、手机 Sherpa TTS，以及本地或云端 OpenAI-compatible TTS。
- **文本与视觉**：OpenAI-compatible、Ollama、Anthropic。可以为同一能力保存多个服务，逐项选择默认服务或在任务中指定。
- 模型配置中的“本地 HTTP”表示请求所填地址。手机连接电脑时填写电脑的局域网地址；手机的 `127.0.0.1` 指手机自身。只有本机引擎直接在该设备加载权重。
- 没有配置模型时仍可记文字、管理班级和保存音频。失败不会用示例文字假装识别成功。
- 模型密钥只保存在各设备本机，不进入业务数据、云同步或普通数据备份。不同设备需要分别配置模型。

模型连接测试只检查对应连接或模块状态；实际推理需要真实材料和可用权重 / 账户。详情见 [AI 服务说明](crates/classmemo-ai/README.md) 和 [手机本机模型说明](apps/mobile/NATIVE_MODELS.md)。

### 记录与数据

原始文字和音频先保存，模型结果与确认后的观察分开。学生姓名有歧义时保留候选姓名；只有原文中的姓名或别名在相应班级唯一精确匹配时才预关联学生，最后由老师确认。

试卷保存题目快照，后续修改题库不会改变已保存试卷。识别原件用于回溯；题面按校对时确认的顺序显示 `figureAttachmentIds`，参考答案图 `answerFigureAttachmentIds` 只在查看或导出答案时显示。

## 桌面开发

需要 Node.js 24、npm 和当前 stable Rust。首次构建会下载 Electron、FFmpeg 和 sherpa-onnx 静态库；本地语音权重在应用中按需下载。

```sh
npm ci
npm run dev
```

`npm run dev` 会构建 Rust worker 并启动 Electron。打开普通浏览器不会得到一个假的桌面桥接环境。renderer 通过受限 preload 调用原生能力，不能任意读写文件或执行 shell。

Linux 构建还需 ALSA 开发包；运行需要常规 Electron 桌面依赖与 ALSA。Debian / Ubuntu 示例：

```sh
sudo apt-get install build-essential pkg-config libasound2-dev
# 系统 TTS 可选安装：
sudo apt-get install espeak-ng
```

macOS 使用 Xcode Command Line Tools，Windows 使用 MSVC Rust 工具链与 Visual Studio C++ Build Tools。需要平台上的真实麦克风权限。

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 完整桌面开发启动 |
| `npm run build` | 类型检查、release Rust worker、生产前端与 Electron 代码 |
| `npm run preview:mac-arm64` | 在 Apple 芯片 Mac 上刷新可双击运行的 `release/mac-arm64/classmemo.app` |
| `npm run package` | 构建当前平台安装包，输出到 `release/`，不自动发布 |
| `npm run build:ui` | 只构建 Electron 与 React，供已有 worker 联调 |
| `npm run build:worker` | 构建 debug worker |
| `npm test` | 桌面组件、IPC、worker 生命周期和导出回归 |
| `npm run test:rust` | Rust workspace 测试，默认包含内嵌 ASR |
| `npm run test:e2e` | 真实 Electron + Rust + SQLite 工作流验收，需要桌面显示服务 |

默认全局快捷键为 `Ctrl/Cmd + Shift + M` 打开记录，`Ctrl/Cmd + Shift + Space` 切换录音，可在「设置 → 桌面偏好 → 快捷键」中更改或停用。工作台内按 `Ctrl/Cmd + K` 搜索。关闭窗口会保留托盘；从托盘退出前会处理未保存的编辑和已录音频。

### 构建细节

- 发布 worker 默认启用 `local-asr`，静态链接 sherpa-onnx / ONNX Runtime；模型权重独立按需下载。
- `node scripts/build-worker.mjs --without-local-asr` 可构建不含内嵌 ASR 的开发 worker，模型目录会显示不可用原因。
- 受代理或离线构建影响时，可按 [AI 构建说明](crates/classmemo-ai/README.md) 使用官方静态库归档和 `SHERPA_ONNX_ARCHIVE_DIR`；不需要关闭 TLS 验证。
- `CLASSMEMO_DATA_DIR` 可指定独立数据目录，适合开发和测试。正式版默认放入 Electron `userData/workspace`。
- `CLASSMEMO_WORKER_BINARY` 仅用于开发时指定 worker；打包版固定使用随包二进制。`CLASSMEMO_FFMPEG` 由主进程指向随包解码器。
- 发布按目标平台分别安装依赖和构建，不能将 Linux FFmpeg / Rust 二进制放入 Windows 或 macOS 包。
- `scripts/prepare-resources.mjs` 在打包时收集实际依赖的许可和版本。Actions 的 Desktop packages 默认只生成供体验的构建产物。在与桌面版本一致的正式标签上运行并勾选发布后，四个平台产物均通过校验且两种 macOS 构建具备 Developer ID 签名时，流程将安装包、差分文件和更新清单一起发布到 GitHub Releases。Quality 检查桌面、Rust、手机和真实 Electron 端到端流程。
- `scripts/prepare-workstation.mjs` 从校验过的上游原件生成本地 CSS、脚本和 HTML 容器，开发和构建前自动执行；不需要联网加载界面资源。固定源文件、版本校验和修改记录位于 `third_party/workstation-teacher/`。

## 鸿蒙手机开发

使用 DevEco Studio 打开 `apps/harmony`，或在仓库根目录运行 `npm run harmony`。随后双击 `release/harmony/打开模拟器预览.command`，即可在本机已配置的 Mate 90 Pro 模拟器上安装并打开 ClassMemo。个人真机调试需在 DevEco Studio 中为对应设备签名。[鸿蒙原生验收](docs/reviews/2026-12-04-鸿蒙原生验收.md)

鸿蒙版支持离线随手记、草稿恢复、记录检索与编辑，以及照片和录音原件。首次连接时，先在电脑设置 WebDAV 并同步一次，然后点「复制手机连接信息」，通过老师自己的设备传到手机。在鸿蒙「电脑互通」长按 WebDAV 地址栏粘贴，即可填好地址和同步目录。确认后按需填写账号、密码和加密口令并保存。Android、iOS 首次设置 WebDAV 时也能在「多设备同步」的地址栏粘贴。手机连接信息仅含地址和目录。

鸿蒙手机发送后，在桌面端同步即可到「课堂记录」查看原文和附件。鸿蒙目前支持手机向电脑发送记录。

## Android 和 iOS 开发

手机依赖独立于桌面，避免两端 React 与原生依赖互相影响：

```sh
cd apps/mobile
npm ci
npm run start
```

完整手机能力需要原生开发构建：

```sh
npx expo prebuild
npm run android
# iOS 需在 macOS / Xcode 环境中执行：
npm run ios
```

`npm run export` 检查两平台 Metro bundle，`npm run typecheck` 检查 TypeScript，`npm test` 运行 SQLite、协议与跨端同步测试。Metro 导出和原生自动链接成功不代表已完成手机编译或真机推理。

Expo Go 不包含 Sherpa 原生模块。本机模型需要应用可读的完整模型目录；当前没有手机权重商店，使用方式和设备边界详见 [NATIVE_MODELS.md](apps/mobile/NATIVE_MODELS.md)。

## 多设备同步

在桌面「设置 → 同步与协作」的「连接自己的手机与教师电脑」卡片上打开「启用多设备同步」。配置存储、附件同步与加密口令后点「保存并同步」。后续修改先写入本机 SQLite，再由桌面后台同步，也可点「立即同步」。

电脑、Android 和 iOS 使用同一个 **WebDAV 目录**或 **S3 兼容存储桶及前缀**。启用加密时各设备填写相同口令。鸿蒙目前通过 WebDAV 向电脑发送记录。与同事交换观察时，请使用[教师协作收件箱](docs/teacher-collaboration.md)，各自保留独立的存储空间。

- 每台设备有独立设备 ID；业务记录有稳定 ID、revision、changeId 和删除标记。
- 交换不可变变更及按内容 hash 保存的附件，**不上传并覆盖整份 SQLite 文件**。
- 同一条数据并发修改时保留两个版本，由用户选择或合并；删除也参与冲突判断。
- 加密使用 AES-256-GCM，口令经 PBKDF2-SHA256 派生；每个对象有独立 nonce 和完整性校验。
- 同步目标不保存模型密钥、权重、本机绝对路径。同步配置只存本机。
- 不同工作空间应使用不同前缀；更换口令或存储位置前保留备份，并确保各设备配置一致。

协议细节见 [core README](crates/classmemo-core/README.md) 和 [统一协议](docs/protocol.md)。手机和桌面的加密互通、并发修改 / 删除、附件恢复使用实际 HTTP 服务测试。

## 备份与恢复

换电脑时，在「设置 → 数据与关于 → 数据与备份」点「导出完整备份」，把整个文件夹复制到新电脑。在欢迎页或数据与备份页点「恢复完整备份」，选择包含 `backup.json` 的文件夹。核对班级、学生、记录和附件数后点「继续恢复」，查看自动备份位置，再点「恢复并重启」。

应用会先备份当前工作空间，再切换到恢复的资料。两份数据不会合并。恢复后自动同步关闭，模型和同步凭据需重新配置，教师协作需重新绑定。

请使用当前版本导出的完整备份。资料校验未通过时，应用会保留当前工作空间。[备份与恢复说明](docs/backup.md)

## 范围与验收边界

- 单附件上限 256 MiB。桌面新录音采用 16 kHz 单声道 16-bit WAV，单段约 139 分钟达到文件上限时保留可保存内容并提示中断；长材料请分段。导入后的解码 / 转写上限 3 小时。
- 单份识题文档上限 60 MiB，PDF 最多 30 页，文字最多 18 万字符；超过时明确提示拆分，不静默截断。DOCX 仅提取文字，嵌入图片和复杂公式建议转换 PDF 后识别。
- AI 草稿和评分建议需要老师核对。网络握手、协议测试、真实模型推理、操作系统权限和真机体验分别记录，不相互替代。
- macOS 可在「设置 → 桌面偏好 → 快捷键」启用 Fn／地球键按住录音。允许「输入监控」和「麦克风」后，按住开始、松开保存；休眠或锁屏会结束本次按住录音。其他平台使用可配置的全局组合键。
- 桌面与手机的「设置 → 模型与语音 → AI 整理模板」可新建、编辑并启用课堂观察或家长沟通等模板。整理结果由老师确认后归档。
- 正式安装版在后台检查、下载更新。更新准备好后，左栏设置上方会出现「有新版本」，点开可查看详情。正常退出应用时安装，也可在「设置 → 数据与关于 → 桌面更新」手动检查、重启安装。录音、同步、后台任务进行中或有未保存内容时，重启前会提示先处理。Mac 本地体验版可检查正式版本并打开下载页。
- Mac 正式版会复用本机缓存的上一版 ZIP，仅下载发生变化的部分。首次更新、缓存被清理或服务器无法提供分段下载时，应用自动下载完整包并校验。发布流程会逐块核对 Mac ZIP，有前一版公开 Electron 安装包时验证真实更新和回退，再核对 GitHub 暂存资产的摘要。
- 录音时如果麦克风权限已关闭，可在原页面打开系统设置。返回后保留已选班级，老师点「开始录音」才开始采集。手机拍题也会在使用相机时处理授权，仍可直接选择已有图片。
- 本分支不包含代码签名证书、公证、商店账户或用户云端服务密钥，也没有自动发布到应用商店。

桌面、手机和早期课堂方案的历史评审见[全项目体验设计与验收](docs/reviews/2026-12-03-全项目体验设计.md)。其余执行记录见[验证报告](docs/verification.md)。

## 目录

- `apps/desktop/`：Electron 主进程、preload、文档解析线程和完整 React 工作台。
- `apps/mobile/`：Android 和 iOS 界面、原生适配、SQLite 与同协议同步。
- `apps/harmony/`：鸿蒙 ArkUI 手机界面、离线采集和 WebDAV 传输。
- `packages/shared/`：两端领域类型与 RPC 契约。
- `crates/classmemo-core/`：本地数据、备份、附件和同步。
- `crates/classmemo-ai/`：录音、多模型、ASR / TTS 和 AI 草稿任务。
- `crates/classmemo-worker/`：独立 Rust 工作进程，以 JSON-RPC over stdio 通信。
- `docs/`：完整设计、实施计划、备份和验证说明。
- `legacy/tauri/`：旧版归档，退出默认构建和发布流程。

## 许可与来源

**包含原工作台的组合版本适用《教师班主任工作台非商业许可协议（第 1.0 版）》**，不能再将此版本标为整体 MIT 授权。保留原作者完整署名和条款，衍生版本继续适用同一许可；商业使用须取得原作者事先书面授权。完整条款见 [LICENSE](LICENSE)，固定源文件与修改记录见 [上游目录](third_party/workstation-teacher/)，简要说明见 [第三方声明](THIRD_PARTY_NOTICES.md)。桌面安装包的 `resources/licenses/` 目录随附作者署名、许可全文和修改说明。

集成前的 ClassMemo MIT 声明保留在 [LICENSES/ClassMemo-MIT.txt](LICENSES/ClassMemo-MIT.txt)，原有授权不被撤销。迁移的 VoicePaste ASR 封装保留 MIT 声明；sherpa-onnx、FFmpeg、手机原生依赖和模型权重各自遵守对应许可证，详见 [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md)。
