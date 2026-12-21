# ClassMemo 三阶段实施进度
目标理解：沿用 Electron、React、Rust/SQLite 与现有工作台，在原生仓储打通备课、命题、授课、离线展示。
执行顺序：备课时间条 → 诊断与遮挡 → 组卷与版面 → 大屏与寄语卡 → 双屏批注 → 沙盒与作图 → 全量验收。
最大风险：原图、密钥、学生分数、教师备注与答案越界。按输出用途构造最小数据，导出与 IPC 双重校验，隔离不可信内容。
约束：仅在白名单改源码与文档，保留 3.0，独立实现，不新增依赖、权限及跳过项。按完整实施与验收迭代计轮，连败 3 次换项，30 轮止损。
第 1 轮 · 任务 0 已完成。codex/commercial-migration，基线 9fa0f24，工作区初始干净。
`npm run typecheck && npm test && npm run test:rust` 退出 0。87 个文件通过、1 个跳过，484 项通过、3 项跳过。Rust 142 项通过、1 项原有忽略。

## 第 2 轮 · 任务 1 完成
- `LessonData` 可选字段，无数据库变更。按学科、课型、实际课长推荐环节，超时标红，按比例取整并可撤销。保留原有两项输入，新增教学要点、讲义、反思默认折叠。
- 计时在教师课件控台，稳定页标识跟随重排。按实际时间差计时，末 30 秒提示，超时等待老师决定。首次验收发现课型下拉无独立无障碍名称，补齐后通过。
- `npm run typecheck`、`npm test -- apps/desktop/src/pages/lesson-segments.test.ts`（3 项）、`npm run build:ui`、`node scripts/e2e-lesson-segments.mjs` 均退出 0。900×720 真实等待 30 秒并验证暂停、续计、绑定页跳转。

## 第 3 轮 · 任务 2 完成
- Rust 分类 Key、余额、权限、限流和超时，错误事件仅带内部分类与状态码。SQLite 存本机累计数字，不含提示、密钥、学生信息，备份剔除。助手深度思考默认关，按已知协议显式切换，未知模型不开启未支持的功能。
- 识题、识别答案、批改和 React 单图入口共用遮挡画布。按原图坐标涂黑、撤销，确认后只发送重新编码的栅格图。只使用本机图片，保留原件。
- Rust 核心与 AI 单测 30 项通过，前端定向 12 项通过。类型、worker 和 UI 构建退出 0。反向 `node scripts/e2e-model-diagnostics.mjs --invalid-key` 得 HTTP 401 / AI_KEY，故意失败退出 1，[诊断截图](proofs/model-401.png)。修正测试密钥并用已完成的 worker 计数等待异步请求，正常命令退出 0。未配置请求 0，输入 32、输出 12、缓存命中 14，识题和批改接收端解码中心像素均从白色变成不透明黑色。

## 第 4 轮 · 任务 3 完成
- 按字符清洗康熙部首，保留上标、圈号与公式。组题和 React 预览都有双向细目表，按知识点分摊到百分之一分，复制 TSV 适配表格，防公式注入。题库变更按题确认同步，已批改或发布时保留原卷并另存。Rust 在同一写入事务内固化仅传 ID 的题目，未改变删除原题时的错题引用边界。
- 学生卷按白名单构造，快印、PDF 和 PPTX 分离题图与答案图。A4 单栏、A3 横向双栏、8 开（368×260 mm）双栏与可选密封线。保留题库授权出处。修复 Electron 剪贴板受限及 macOS Chromium 生成 PDF 复制出康熙部首的问题，只更新自生成 PDF 中已识别的 ToUnicode 映射。
- Rust 快照与工作台 7 项、出版定向 6 项、既有试卷和课件 10 项、类型检查、worker 和 UI 构建通过。`node scripts/e2e-publication.mjs --inject-answer` 按预期拒绝 items[0].question.answer 退出 1。正常命令退出 0，验收实际剪贴板、单题同步和三种 PDF 纸型、全页密封线、无答案，12 题 A4 单栏 3 页、8 开双栏 2 页无漏题重复。
- 追加 A3 双栏实卷复验（12 题），2 页左右各 6 题，8 开左右各 6 题，A4 单栏 12 题，四份 PDF 全部通过。

## 第 5 轮 · 任务 4 完成
- 班级大屏放在课堂工具，不增加主导航。基于当前班级本机测评、课表、值日、作业和成长记录，制作 4 种可单独选取的内容和 3 种主题。默认只表扬名字，值日姓名额外授权。导出前和生成文件时均按用途投影，无个人分数、私密记录、模型设置或远程依赖。可选时刻倒计时，10 秒轮播，双击画面全屏。
- 反馈条的单人寄语按学生独立保存于本次对话框，Canvas 本机绘制，PNG 经主进程重新编码，批量按班级新建目录、序号和姓名区分重名。未引入依赖。
- 类型、UI 构建和大屏 4 项单测通过。首轮发现 Electron 单独禁网后浏览器仍报告在线，补上浏览器上下文离线。已检测到全屏但 macOS 在进入系统全屏的过渡期间等待退出，改为确认全屏元素和按钮后直接关闭测试窗口。系两个独立测试环境问题。CLASSMEMO_BOARD_PROOF=1 node scripts/e2e-class-board.mjs 退出 0，实测离线、轮播、暂停、倒计时、全屏、隐私源码、46 张合法 PNG、单人和对应批量文件字节一致。

## 第 6 轮 · 任务 5 完成
- 沿用原独立窗口与已有扩展屏自动选择。教师控台保留私密备注，新增逐题公开答案字段。只在主动揭示后构造含本题公开答案的消息，翻页默认收起，不从旧备注猜测答案。原生主进程再次白名单构造。画笔、撤销、清空和 2–6 组计分只在学生窗口内运行，翻页保留组分，换题不携带笔迹。
- 类型与 UI 构建通过。投屏相关 4 文件 31 项单测通过。CLASSMEMO_SLIDE_PROOF=1 node scripts/e2e-slide-tools.mjs 退出 0。900×720 单屏独立窗口实测，接收端 6 次真实快照，未揭示答案与备注泄漏均 0。验证批注实际像素、撤销、清空、翻页与 2/6 组计分。物理双屏位置和触控笔手感需实物验收。

## 第 7 轮 · 任务 6 作图部分完成
- 数学表达式由有界语法解析，逐属性白名单。几何、函数、受力、电路和化学结构生成 2160 × 1440 SVG。可导出两个独立 SVG，插入题库走现有无损 PNG 附件，避免允许任意 SVG 文件进入仓储。题库与 React 编辑器共用。
- 两次故意非法输入分别拒绝非法表达式、onclick（各退出 1）。7 项单测、类型、UI 构建、CLASSMEMO_PLOT_PROOF=1 node scripts/e2e-science-figure.mjs 退出 0。实际插入、存盘、重开，学生图红色辅助像素 0，教师图 6083，两份原生导出和渲染结果逐字节一致。

## 第 8 轮 · 任务 6 互动页完成
- 课件编辑器可无模型复制脱敏提示词、手工粘贴，或通过已有文本模型生成、提修改意见、撤销后采用。仅编译约束 HTML 和预计算数值，未知标签、属性、脚本、资源及无效表达式一律拒绝。浏览器只执行本机固定、哈希校验的程序，iframe 唯一标志为 allow-scripts。
- 学生窗口原有禁用框架策略不变，用隔离的 Electron 内容视图承载互动页，无宿主桥、持久化、网络和权限。批注只冻结当前公开互动视图。离线单文件 HTML 内嵌同一播放器。
- npm test -- apps/desktop/electron/activity.test.ts apps/desktop/electron/classroom-window.test.ts 通过 13 项。首次 E2E 发现背景与对话框的复制按钮同名，已将点击精确定位到对话框。CLASSMEMO_ACTIVITY_PROOF=1 node scripts/e2e-interactive-courseware.mjs 退出 0，实测沙盒源为 null、访问父级和网络被拒，未配置请求 0。本机验收接口 2 次生成与修改皆经真实 worker。独立投屏数值 32 → 批注 → 40，换页销毁，断网 HTML 两页可操作，无密钥、备注、答案。


## 第 9 轮 · 900 × 720 视觉复核
- 截图发现教师控台和互动预览样式未进入工作台 ShadowRoot。改为公共样式入口导入，增加控台页标题和并排实时预览。三人荣誉名单居中。计分板追加 6 组同排及实际宽度断言，首测为两行，改用等宽列后全部宽 132px、同一行，无内容溢出。
- npm run typecheck、npm run build:ui、CLASSMEMO_SLIDE_PROOF=1 node scripts/e2e-slide-tools.mjs、CLASSMEMO_ACTIVITY_PROOF=1 node scripts/e2e-interactive-courseware.mjs 均退出 0。见 [教师控台](proofs/teacher-console.png)、[学生窗口](proofs/student-projection.png)、[互动页](proofs/activity-preview.png)。


## 第 10 轮 · 隐私往返复验
- 修复工作台转换可能把试卷中的未校对题提升为已校对的问题。保留未校对标记到写回，快印、学生卷与课件三处均拒绝。先规范选项再清洗部首，涵盖字母键形式。
- 新增前端开关、未校对快照与 Rust 图像边界单测。首次开关单测在脱离页面的复选框上无变化事件，改为挂载在真实 DOM 再点击后通过。类型检查、3 文件 14 项、AI Rust 库 29 项、worker 与 UI 重建均通过。node scripts/e2e-model-diagnostics.mjs && node scripts/e2e-publication.mjs 退出 0。在识题、答案卡、批改 3 个入口均核对实际接收图中心白→黑、唯一图片、无原图与未配置时外发请求 0。四份 PDF 复测通过。


## 第 11 轮 · 静态课件校验
- 避免互动页导出为静态文件时只剩空标题。沿用同一白名单计算器取初始值、边界值形成静态对照。选择学生版时在进入导出 IPC 前先去掉私密内容，落盘前再次构造相应版本。
- npm run typecheck && npm run test:rust && npm test 退出 0，中途全量回归 148 项 Rust 通过（原有 1 忽略），94 个前端文件通过，516 项通过、原有 3 跳过。定向 2 文件 10 项、UI 构建及 CLASSMEMO_ACTIVITY_PROOF=1 node scripts/e2e-interactive-courseware.mjs 均通过。实际三页 PDF 与 PPTX 的 XML 文字包含 24 和 80，无教师备注、答案、密钥或原始标记，单文件 HTML 断网可操作。


## 第 12 轮 · 自由文本的展示边界
- 新增测试先复现作业标题、考试名称可夹带分数及用零宽字符拆分密钥的问题（1 项失败）。对外显示前先清除控制字符，单独筛掉成绩样式，任课表、作业和考试相关自由标题不作为公开学生姓名的依据。保留正常题号、课长和正文。
- npm test -- apps/desktop/electron/class-board.test.ts && npm run typecheck && npm run build:ui && CLASSMEMO_BOARD_PROOF=1 node scripts/e2e-class-board.mjs 退出 0。5 项通过，已核对离线文件源码，含学生姓名与分数的作业标题已隐藏，普通作业仍在。见 [大屏预览](proofs/board-editor.png)、[离线网页](proofs/board-offline.png)、[寄语卡](proofs/greeting.png)。

## 第 13 轮 · 深浅色与静态预览核对
- 6 条新增验收脚本切换系统模拟深色和浅色，断言实际媒体查询状态、页面与对应控件宽度。补强互动页静态预览检查，直接选中第三页，核对预览正文数值且无 iframe。
- 900×720 下 interactive-courseware、publication、science-figure、model-diagnostics、slide-tools、lesson-segments 均退出 0。大屏两种模式见第 12 轮。[备课时间条](proofs/lesson-plan.png)。另在图片复核中发现单题双栏预览的标题与密封线排版有优化空间。

## 第 14 轮 · 试卷分栏与密封线
- [单题双栏预览](proofs/paper-preview.png)题头与第一题在同栏，密封文字单列，印刷样式按左栏优先，再流入右栏。增强 E2E，同时校验预览和 PDF 文字坐标。
- npm run build:ui && CLASSMEMO_PAPER_PROOF=1 node scripts/e2e-publication.mjs 退出 0。单题 A3 在左栏，12 道题的 A3 共 2 页（左右 6/6）、8 开共 2 页（7/5）、A4 共 3 页（12/0），密封线每页都有，题目无重无漏。

## 第 15 轮 · 批注锚点与揭示答案
- 原像素测试能检查有无笔迹，未识别计分板开合导致整幅批注上下漂移。新增中点坐标断言先报 ink moved relative to the question when collapsing the scoreboard。现以题目左上为原点，两轴按同一比例缩放。仅答案变化时保留原画布、互动底图、键盘焦点和正在绘制的笔画。
- npm run typecheck、slide-tools 单测、npm run build:ui、CLASSMEMO_SLIDE_PROOF=1 node scripts/e2e-slide-tools.mjs && node scripts/e2e-interactive-courseware.mjs 退出 0。笔迹中点 (169,217) 在收起、打开计分板及揭示答案后仍命中。独立窗口 6 次快照无未揭示答案或教师备注，互动页批注、切页、导出复核通过。

## 第 16 轮 · 旧教案零写入与上课联动
- 有起止时间的旧教案在课件页也能直接按学科推荐环节开始计时，临时计算不写入。末 30 秒暂停时优先提示「已暂停」。
- npm run typecheck && npm run build:ui && CLASSMEMO_LESSON_PROOF=1 node scripts/e2e-lesson-segments.mjs 退出 0。实际 SQLite 存入无环节、页面 ID 的旧教案，经查看、取消、打开旧课件及倒计时后比对整条记录与版本号不变。另用新课实等 30 秒，教师端环节 1 → 2，独立学生窗口课件 2 → 1。

## 第 17 轮 · 覆盖五种全局诊断
- 在批改页通过本机 HTTP 接口实测 401、402、403、429、504。初测把成功入队误认为任务完成，改按 ai.complete 返回的任务 ID 等待并校验终态，同时核对弹窗和任务详情不含服务端回显。保留无服务时调用立即拒绝的断言。
- node scripts/e2e-model-diagnostics.mjs 退出 0。五次失败分别触发 AI_KEY、AI_BALANCE、AI_ACCESS、AI_RATE、AI_TIMEOUT，累计用量没有虚增；开关、缓存计数和三个遮挡像素测试均通过。

## 第 18 轮 · 课件和教师解析图连通
- rustfmt 仅整理新文件与改动行，随后 npm run build:worker 退出 0（debug + 内嵌 ASR）。未改动既有测试或无关逻辑。
- 练习入课件后教师能在控台查看解析图，也可在制作课件时直接作图。解析图仅供本机查看，不进入任何导出版本；遇到题图 ID 和解析图 ID 重叠时拒绝保存，显示和投放也会先排除。分开移除两类图片。
- 类型、UI 构建、投屏与课件定向 2 文件 10 项、node scripts/e2e-science-figure.mjs 均退出 0。题库附件 2160×1440，学生图红色辅助像素 0，解析图 6083。教师控台解码出 2160px 解析图；实取学生窗口 IPC、解码离线网页内图片，逐像素对照题图一致、与解析图不同。

## 第 19 轮 · 图片备份完整性
- 模拟仅收到课件和试卷引用却漏收一张图。原备份检查仅覆盖顶层附件，新增用例先复现错误放行。现同时检查幻灯片与入卷快照的题图、解析图引用，缺失时沿用原有报错与目录清理。两份真实 PNG 由不同路径恢复，逐文件对比字节和计时绑定。
- node scripts/cargo.mjs test -p classmemo-core --test teaching_backup --test restore && npm run build:worker && node scripts/e2e-restore.mjs 退出 0。2 项新增、6 项原有恢复单测全通过。完整备份、校验拒绝、预览、取消、全新目录恢复、附件、同步隔离和回退通过。

## 第 20 轮 · 三组反向验证复测
- 分别执行 node scripts/e2e-model-diagnostics.mjs --invalid-key、node scripts/e2e-publication.mjs --inject-answer、node scripts/e2e-science-figure.mjs --bad-expression 和同脚本 --bad-attribute。4 次均按预期退出 1，分别是 AI_KEY / HTTP 401、拒绝 items[0].question.answer、非法表达式、越权属性 onclick。故障输入仅在本次进程生效。
- node scripts/e2e-model-diagnostics.mjs && node scripts/e2e-publication.mjs && node scripts/e2e-science-figure.mjs 退出 0。三组均以正常输入验证通过，未改动断言。

## 第 21 轮 · 教师指引与整套回归前半段
- [从备课到家校展示](teaching-loop.md)按现场设备说明扩展屏、镜像和离线课件的区别，列出隐私检查和应用内操作。13 个文档链接均有效，其中 11 张本地截图均使用验收数据。
- 任务书收尾命令已完成 npm run typecheck && npm run test:rust && npm test，均退出 0。Rust 16 组汇总 150 通过、0 失败、1 原有忽略。前端 94 文件通过、1 原有跳过，518 项通过、3 原有跳过。相较第 1 轮新增 8 项 Rust、34 项前端通过。继续运行同一命令的 build 和 E2E。

## 第 22 轮 · 正式构建及四条原有 E2E
- npm run build 退出 0，release worker 33.65 秒。Vite 对 Resources、index 两个大于 500 kB 的分块给出体积警告，保留原有告警阈值。
- node scripts/e2e-teaching-workflows.mjs && node scripts/e2e-assessment-export.mjs && node scripts/e2e-ai-privacy.mjs && node scripts/e2e-courseware.mjs 均退出 0。涵盖教学联动、46 和 45 人独立分页、AI 姓名保护、隔离投放及 SQLite 重开。
- 初查差异清单，白名单外文件、已存在的测试或脚本文件变更、依赖和权限清单变更均为 0。git diff 9fa0f24 -- apps/desktop/public/workstation/upstream.js apps/desktop/public/workstation/upstream.css 无输出。

## 第 23 轮 · 七条新增 E2E
- node scripts/e2e-lesson-segments.mjs && node scripts/e2e-model-diagnostics.mjs && node scripts/e2e-publication.mjs && node scripts/e2e-class-board.mjs && node scripts/e2e-slide-tools.mjs && node scripts/e2e-science-figure.mjs && node scripts/e2e-interactive-courseware.mjs 退出 0。与第 21、22 轮在同一个 && 命令中连续运行，整串退出 0。
- 实测 30 秒计时、三路遮挡、五类诊断、四份试卷、四个大屏主题内容、46 张实名寄语卡、六次学生端 IPC 消息，教师解析层像素 6083 对学生 0，沙盒源 null、无宿主与网络，互动页生成和修改、离线互动及静态课件均通过。模型服务使用本机回环测试地址，执行真实 Worker，不使用商业密钥。

## 第 24 轮 · 离线 release worker 复核
- 原有 Electron 验收脚本默认加载 debug worker。另以 macOS sandbox-exec 对本次 target/release/classmemo-worker 单独禁止网络，临时空目录执行 JSON-RPC，两次进程退出 0。未配置时 ai.complete 被拒，ai.usage 6 个计数全 0。修改原题后重启读回，卷内仍是旧题，备课环节和绑定页不变，完整备份 SQLite 文件非空。未更改系统网络配置。

## 第 25 轮 · 既有裁题和课堂回归
- `node scripts/e2e-paper-crop.mjs` 在断线前通过。断线后先检查进度、分支和构建时间，确认业务代码和测试都没有晚于第 21–23 轮构建。既有课堂回归的最终返回值未留存，单独补跑 `node scripts/e2e-classroom.mjs`，退出 0。
- 实测跨页裁题、独立答案图、关联试卷快照、师生视角、换班、超大班清屏、静音计时、快捷点评和生日展示等。课堂脚本在隔离目录内生成 18 张临时截图，完成后已清理。交付保留 [操作指南](teaching-loop.md) 中的 11 张示例截图和 [验收记录](teaching-verification.md)。

## 第 26 轮 · 提交核查与交付
- Rust 和配套测试已提交为 `84c347d`，桌面端、共享类型和配套单测为 `112c0c1`。本记录随 7 条新增 E2E、操作指南、命令实录和 11 张示例截图共同提交。本次仅本地提交。
- 相对 `9fa0f24` 共 98 个文件，全部位于指定白名单。未改既有脚本、测试文件、权限或依赖清单。未引入 AGPL 或其他外部实现。工作台 3.0 的两个上游文件差异均为 0 字节。三份 Markdown 引用的 16 个本地目标可访问，11 张 PNG 的块校验均有效，无附加文本或 EXIF。
- 指定检查全部通过，3 组反向验证均有失败与恢复记录，另通过备份恢复、跨页裁题和原有课堂工具回归。无受阻项。现场仍需实际扩展屏和触控笔核对显示位置、画风与笔感。
