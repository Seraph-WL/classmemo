# ClassMemo 单屏教室与离线导出
目标是移除实时学生窗口、副屏选择、镜像遮挡和相关 IPC，保留教师本机操作与离线文件交付。
顺序为先核对基线，再从构建入口和 IPC 清至页面、测试与文档，最后验证真实文件和两组反例。
最大风险是误删离线导出依赖、教师计时或试听，或让答案、备注、私密图进入课堂文件。锁定导出实现和四份判卷测试，逐项核对。
仅操作 classmemo 仓库，不改 CI、不发布、不上传。
第 1 轮 · 任务 0 通过。codex/commercial-migration，12f0c0d，初始工作区干净。
git status -sb && npm run typecheck && npm test 退出 0，94 个文件通过、1 跳过，518 项通过、3 跳过。
另跑三份纯投屏单测，10 + 13 + 4 = 27 项全通过。保留其余至少 491 项。

## 第 2 轮 · Electron 入口与 IPC 已移除
删除单独的窗口、预加载、互动页副屏容器和纯窗口单测，移除构建入口、共享桥接方法、镜像遮挡与更新重启拦截。随手记保留在教师窗口所在屏幕的定位。保留互动页本机预览和离线导出 IPC。共享 sanitizeClassroomSnapshot 仍由离线早读与导出安全单测使用，保留验证逻辑。

## 第 3 轮 · 课堂与领读入口已整理
移除学生屏操作组和镜像遮挡、课堂画面同步、计时投放、表扬展示和实时贺卡。保留值日、黑板、课堂偏好、计时、贺卡预览与 PDF/打印。英语角的三类材料直接导出离线 HTML，保留听发音与已有的离线播放器。共享单测改测真实本机黑板、读音播放器与贺卡输出。移除实时渲染器、画笔计分层及专属测试，清除已废弃的揭示答案和活动槽字段。
node_modules/.bin/vitest run apps/desktop/src/workstation/class-timer.test.ts apps/desktop/src/workstation/classroom-model.test.ts apps/desktop/src/workstation/read-aloud-player.test.ts apps/desktop/src/workstation/ink-class-actions.test.ts packages/shared/src/classroom.test.ts apps/desktop/electron/desktop-update.test.ts
 Test Files  6 passed (6)
      Tests  56 passed (56)，退出 0。

## 第 4 轮 · 课件页面改为教师本机操作
移除实时控台、展示翻页、同步与学生画面状态，分环节倒计时直接选中绑定幻灯片。保留学生内容预览、教师解析图和参考答案编辑，原因是可选的教师版 PPTX 仍需答案备注。导出白名单未改。npm run typecheck 退出 0，指定 grep 无输出、退出 1。

## 第 5 轮 · 任务 1 核验通过
临时在 Courseware.tsx 追加 window.classmemo.classroomDisplays() 后报 TS2339，原文件已逐字节还原。随后类型检查和构建通过，旧窗口无构建产物，指定源码扫描和扩展扫描均为零命中。
```text
$ npm run typecheck  [temporary call in Courseware.tsx]
npm notice run classmemo-workspace@0.2.0 typecheck
npm notice run tsc --noEmit -p tsconfig.json
apps/desktop/src/pages/Courseware.tsx(433,18): error TS2339: Property 'classroomDisplays' does not exist on type 'DesktopBridge'.
Courseware.tsx restored byte-for-byte, SHA-256 cb2a5235b7b96fb728c05825528946435c6d943c6f199f8e4362b356e91673d6
exit 2
$ npm run typecheck && npm run build
npm notice run tsc --noEmit -p tsconfig.json
npm notice run tsc --noEmit -p tsconfig.json
    Finished `release` profile [optimized] target(s) in 0.71s
✓ built in 373ms
dist/preload/quick-note.cjs  0.23 kB
dist/preload/homework.cjs    0.26 kB
dist/preload/index.cjs       4.86 kB
✓ built in 10ms
✓ built in 2.03s
exit 0
homework.cjs
index.cjs
quick-note.cjs
PASS · no classroom.cjs or classroom.html in build
$ grep -rn "ClassroomWindow\|classroomDisplays\|镜像授课时遮住\|打开学生窗口\|学生窗口已打开" apps/desktop/electron apps/desktop/src
exit 1
```

## 第 6 轮 · 共用验收改为检查本机和离线内容
分环节实测等到 30 秒提示，暂停、继续、跳到第 2 页再跳回第 1 页，全程只有一个窗口。作图实测 2160px 解析图与题图分离，互动课件的 HTML、PDF、PPTX 实测通过。首次加测课件 HTML 的独立阅读环境，Electron 设置断网后 navigator.onLine 仍为 true，保留断言并参照现有互动课件验收补上 Playwright 上下文断网，再测。
原 e2e-presentation-terminal-ux.mjs 同时验证课代表终端，因此保留非投屏的全部终端操作与断言，移入 e2e-homework-terminal-ux.mjs 并替换总入口，删除纯投屏脚本。

第 6 轮复核通过。浏览器实际报告 offline、无桌面接口。课堂版文件、互动页、课代表终端均通过。终端 375px 触屏重复按下只保存一条，撤销授权后名单消失。
```text
E2E: subject pack → editable lesson → local formula preview → teacher PPTX + offline student PPTX/PDF/HTML with math and figures, private fields 0 → reopened SQLite lesson
exit 0 courseware
PDF: worked values 24 and 80 · no notes, answers, key or raw HTML
PPTX: worked values 24 and 80 · no notes, answers, key or raw HTML
PASS · single offline HTML, two working interactive pages, notes / answers / keys 0
exit 0 interactive-courseware
exit 0 homework-terminal-ux
```

## 第 7 轮 · 英语角离线实测通过
旧脚本仍等候已移除的窗口，改为分别导出情景对话、阅读选篇和自选材料。本机没有 Playwright 默认 Chromium，按原脚本已有参数选择已安装的 Chrome，未安装依赖。验证断网播放、无外链请求、跟读与停顿、班级隔离、备份恢复和本机随手记。
```text
$ CLASSMEMO_TEST_BROWSER_CHANNEL=chrome node scripts/e2e-classroom-corners.mjs
Offline reading phase: repeat
Exported English reading opened offline in a standalone browser, with no bridge or network requests.
Reading corners passed desktop/mobile layout, native import, PDF rendering, class isolation and offline backup restore.
exit 0
```

## 第 8 轮 · 课堂与班级切换实测通过
共用课堂脚本改验真实离线大屏、值日姓名逐份授权、跨天切班、课堂时钟、超 200 人名单、同名学生和生日贺卡。新增 PDF 文本核对首次发现 macOS 字形编码（⼀、⾥），用 NFKC 规范化后完整比对祝福正文，私密标记继续按原文排除。重测退出 0。
PASS teacher controls, SQLite event/reload/undo, both cameras and class changes, offline board privacy, silent timer expiry, oversized class, scoped comments and birthday AI/cancellation, clipboard, PDF, preferences.
第二组反例已拦截，Error: 学生卷拒绝未授权字段 · items[0].question.answer，退出 1。

试卷反向验证恢复通过，未改判卷脚本或学生版白名单。
```text
$ node scripts/e2e-publication.mjs --inject-answer
Error: 学生卷拒绝未授权字段 · items[0].question.answer
    at only (file:///Users/seraphwei/Desktop/myProject/classmemo/packages/shared/src/publication.ts:81:39)
    at assertStudentPaper (file:///Users/seraphwei/Desktop/myProject/classmemo/packages/shared/src/publication.ts:92:5)
exit 1
$ node scripts/e2e-publication.mjs
student projection: type, stem, options, figureAttachmentIds
双向细目表 1440×900 · 弹窗 760px
双向细目表 900×720 · 弹窗 760px
radicals preserved x² ① · TSV 5+5=10 · detached snapshot / confirmed sync 10
A3 420×297 mm 1 pages single question seal ✓ private fields 0
A3 420×297 mm 2 pages column items 6 / 6 seal ✓ private fields 0
8K 368×260 mm 2 pages column items 7 / 5 seal ✓ private fields 0
A4 210×297 mm 3 pages column items 12 / 0 seal ✓ private fields 0
PASS · publication and privacy
exit 0
```

## 第 9 轮 · 相邻场景和现役文档
座位、角色、教师日程、教师协作、动效、侧栏、作业登记与随手记共用验收均已从窗口联动改为本机行为或真实离线文件核对。值日、学情、教师协作等检查直接扫描新导出的大屏 HTML。保留了各场景原有的非投屏检查。README 和 docs/classroom-display-and-distribution.md 已按导出、U 盘传递、教室离线使用重写相关段落。未动历史评审、许可、CI 和其他仓库。
```text
exit 0 seating
exit 0 character-library
exit 0 teacher-agenda
exit 0 teacher-collaboration
exit 0 motion
exit 0 sidebar
exit 0 homework
exit 0 quick-note
```

## 第 10 轮 · 前端和后端单测通过
```text
$ npm test && npm run test:rust
 Test Files  91 passed | 1 skipped (92)
      Tests  491 passed | 3 skipped (494)
npm notice run node scripts/cargo.mjs test --workspace
    Finished `test` profile [unoptimized + debuginfo] target(s) in 0.55s
Rust 汇总 {"suites":16,"passed":150,"failed":0,"ignored":1}
exit 0
```

## 第 11 轮 · 清理仅服务旧画面的代码
复查确认教室公开渲染分支、通信快照组装器、只读值日牌和板书广播事件已没有实际消费者，已删除。保留教师本地场景和名单、板书、计时操作。对应测试转向教师黑板、班级大屏实际渲染与贺卡私密内容过滤。共享校验继续用于早读和原有隐私单测。另跑 node scripts/e2e-teacher-collaboration.mjs --offline 退出 0。
```text
Two isolated teacher workspaces passed invitation, preview, send, follow-up, and source feedback. Offline files
 Test Files  11 passed (11)
      Tests  83 passed (83)
npm run typecheck exit 0
```

## 第 12 轮 · 界面与运行时核验
原学生屏区域移除后，课堂工具左列改放互动工具、角落和偏好，右列放计时与板书，五个预设时长同排。使用 Electron 真实页面测量两种本机视角 × 两个窗口尺寸 × 深浅色，零额外窗口、零横向溢出。另查 900×720 英语角与课件导出，默认未附教师备注。实测截图存放在 apps/desktop/test-results，因打包配置收录 dist/**，将测试资料与打包输入隔离。
```text
Desktop bridge: live methods = 0 · file actions = exportCourseware, exportPaper, exportScienceFigure, exportBoard, exportGreetings, exportReading
student 900×720 light {"width":760,"height":434,"overflow":0,"edges":[70,143,70,143],"presetRows":1}
student 900×720 dark {"width":760,"height":434,"overflow":0,"edges":[70,143,70,143],"presetRows":1}
student 1440×900 light {"width":760,"height":434,"overflow":0,"edges":[340,233,340,233],"presetRows":1}
student 1440×900 dark {"width":760,"height":434,"overflow":0,"edges":[340,233,340,233],"presetRows":1}
teacher 900×720 light {"width":760,"height":480,"overflow":0,"edges":[70,120,70,120],"presetRows":1}
teacher 900×720 dark {"width":760,"height":480,"overflow":0,"edges":[70,120,70,120],"presetRows":1}
teacher 1440×900 light {"width":760,"height":480,"overflow":0,"edges":[340,210,340,210],"presetRows":1}
teacher 1440×900 dark {"width":760,"height":480,"overflow":0,"edges":[340,210,340,210],"presetRows":1}
English 900×720 {"width":852,"height":392.78125,"overflow":0,"edges":[24,163,24,163],"presetRows":0}
Export 900×720 {"width":440,"height":506.5859375,"overflow":0,"edges":[230,106,230,106],"presetRows":0}
PASS · additional windows 0 · page errors 0 · teacher notes hidden by default
```

## 第 13 轮 · 复核 15 条相邻端到端流程与白名单
重新构建后运行 15 条回归均通过。检查到构建所提取的网页脚本仍含已隐藏的整屏展示提示，改用 prepare-workstation.mjs 在生成时连同浮动按钮与动作一并移除，保留桌面窗口全屏适配。原始 third_party 文件未改，生成结果通过 node --check。随后按最终代码重建复核。按实际文件比对，四份受保护测试和离线实现零差异。
```text
exit 0 classroom
exit 0 classroom-corners
exit 0 english-listening
exit 0 lesson-segments
exit 0 interactive-courseware
exit 0 science-figure
exit 0 character-library
exit 0 seating
exit 0 teacher-agenda
exit 0 teacher-collaboration
exit 0 motion
exit 0 sidebar
exit 0 homework
exit 0 homework-terminal-ux
exit 0 quick-note
PASS · files outside task allowlist = 0 · dependency/CI/license changes = 0
IDENTICAL apps/desktop/electron/class-board.test.ts
IDENTICAL apps/desktop/electron/courseware.test.ts
IDENTICAL apps/desktop/electron/paper.test.ts
IDENTICAL apps/desktop/electron/publication.test.ts
PASS · export implementations and original publication / class board E2Es unchanged
Deleted unit files: classroom-window.test.ts, presentation.test.ts, slide-tools.test.ts
PASS · homework terminal grant, touch, storage and revoke checks retained byte-for-byte
PASS · new skip/todo/only or swallowed failures = 0
PASS · syntax checked 20 scripts
classroom-window.test.ts 10 retired
desktop-update.test.ts 14 → 14
class-timer.test.ts 4 → 4
classroom-model.test.ts 9 → 9
ink-class-actions.test.ts 14 → 14
ink-honors.test.ts 2 → 2
presentation.test.ts 13 retired
read-aloud-player.test.ts 5 → 5
slide-tools.test.ts 4 retired
classroom.test.ts 10 → 10
```

## 第 14 轮 · 指定完整验收退出 0
```text
$ npm run build && npm test && npm run test:rust && node scripts/e2e-class-board.mjs && node scripts/e2e-publication.mjs && node scripts/e2e-courseware.mjs
npm notice run tsc --noEmit -p tsconfig.json
    Finished `release` profile [optimized] target(s) in 0.48s
Prepared original teacher workbench c93f758dbc47 with deferred boot.
✓ built in 330ms
dist/preload/quick-note.cjs  0.23 kB
dist/preload/homework.cjs    0.26 kB
dist/preload/index.cjs       4.86 kB
✓ built in 9ms
✓ built in 1.85s
 Test Files  91 passed | 1 skipped (92)
      Tests  491 passed | 3 skipped (494)
   Duration  7.69s (transform 6.18s, setup 0ms, import 18.77s, tests 18.21s, environment 19.62s)
npm notice run node scripts/cargo.mjs test --workspace
    Finished `test` profile [unoptimized + debuginfo] target(s) in 0.26s
test result: ok. 74 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.77s
test result: ok. 28 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 2.59s
test result: ok. 0 passed; 0 failed; 1 ignored; 0 measured; 0 filtered out; finished in 0.00s
test result: ok. 2 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 2.06s
test result: ok. 2 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.04s
test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.02s
test result: ok. 15 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.07s
test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.04s
test result: ok. 6 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.19s
test result: ok. 8 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 43.44s
test result: ok. 2 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.10s
test result: ok. 6 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 2.42s
test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
test result: ok. 5 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 1.57s
test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
HTML source: 0 links, 0 keys, 0 private notes, 0 personal scores
offline: 4 scenes, 10s autoplay, pause, countdown, double-click fullscreen ✓
PNG 89504e470d0a1a0a · single = matching batch item, 46 named files ✓
PASS · class board and greeting cards
student projection: type, stem, options, figureAttachmentIds
双向细目表 1440×900 · 弹窗 760px
双向细目表 900×720 · 弹窗 760px
radicals preserved x² ① · TSV 5+5=10 · detached snapshot / confirmed sync 10
A3 420×297 mm 1 pages single question seal ✓ private fields 0
A3 420×297 mm 2 pages column items 6 / 6 seal ✓ private fields 0
8K 368×260 mm 2 pages column items 7 / 5 seal ✓ private fields 0
A4 210×297 mm 3 pages column items 12 / 0 seal ✓ private fields 0
PASS · publication and privacy
E2E: subject pack → editable lesson → local formula preview → teacher PPTX + offline student PPTX/PDF/HTML with math and figures, private fields 0 → reopened SQLite lesson
exit 0
$ node_modules/.bin/vitest run apps/desktop/electron/class-board.test.ts apps/desktop/electron/courseware.test.ts apps/desktop/electron/paper.test.ts apps/desktop/electron/publication.test.ts --reporter=verbose
 Test Files  4 passed (4)
      Tests  25 passed (25)
exit 0
$ grep -rn "ClassroomWindow\|classroomDisplays\|镜像授课时遮住\|打开学生窗口\|学生窗口已打开" apps/desktop/electron apps/desktop/src
exit 1
$ ls -1 apps/desktop/dist/preload
homework.cjs
index.cjs
quick-note.cjs
PASS · no classroom.cjs or classroom.html in build
```
Rust 共 150 项通过、0 失败，原有真实模型下载和推理用例 1 项 ignored。扩展到桌面、共享协议、验收脚本、生成脚本产物与 dist 的实时入口扫描无输出，退出 1。

## 第 15 轮 · 最终运行时和交付范围
在生成后的桌面应用中读取工作台动作与桥接接口，旧入口为零、六类文件导出均可用。真实进入、退出系统全屏，始终一个主窗口。该操作只验证本机窗口，与离线网页双击全屏分别检测。未打包上传、未改官网或 CI。
```text
runtime {"actions":[],"desktop":[],"removedButton":0,"exports":["exportBoard","exportCourseware","exportGreetings","exportPaper","exportReading","exportScienceFigure"]}
Native fullscreen true · windows 1
Native fullscreen false · windows 1
PASS · native full screen round trip · additional windows 0 · page errors 0
exit 0
```

## 第 16 轮 · 交付
PASS · 38 E2E entry imports resolve
PASS · allowlist checked for 78 paths, including renamed files
已核对本次变更与新增文件白名单，git diff --cached --check 通过。仅移除 3 个纯实时单测文件的 27 项，保留原有 491 项。未增加测试跳过项。课堂、文件导出和断网浏览在本机 macOS arm64 的 Electron 与 Chrome 验证，未在学校一体机上操作。交付内容限本仓库源码、验证脚本与文档，发布、打包与上传 R2 留给后续发行流程。

无受阻项。未创建 BLOCKED.md。
