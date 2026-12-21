# 桌面教学流程验收记录

[教师操作指南](teaching-loop.md) · [实施进度](PROGRESS.md) · [故意使用无效密钥时的弹窗](proofs/model-401.png)

基线为 codex/commercial-migration 的 9fa0f24。验收用隔离数据目录、示例班级及本机 HTTP 测试服务。图像断言读取接收方解码结果，PDF 断言读取实际导出文件的内容和坐标。投屏测试使用单屏上的独立 Electron 窗口。

## 基线和收尾命令

基线命令退出 0。

```text
$ npm run typecheck && npm test && npm run test:rust
 Test Files  87 passed | 1 skipped (88)
      Tests  484 passed | 3 skipped (487)
```

若在新检出目录复验，先执行 npm run build:worker。现有 Electron 测试启动器直接指定 target/debug/classmemo-worker。下面的命令还会生成 release worker 和桌面构建。整串退出 0。

```sh
npm run typecheck && \
  npm run test:rust && \
  npm test && \
  npm run build && \
  node scripts/e2e-teaching-workflows.mjs && \
  node scripts/e2e-assessment-export.mjs && \
  node scripts/e2e-ai-privacy.mjs && \
  node scripts/e2e-courseware.mjs && \
  node scripts/e2e-lesson-segments.mjs && \
  node scripts/e2e-model-diagnostics.mjs && \
  node scripts/e2e-publication.mjs && \
  node scripts/e2e-class-board.mjs && \
  node scripts/e2e-slide-tools.mjs && \
  node scripts/e2e-science-figure.mjs && \
  node scripts/e2e-interactive-courseware.mjs
```

Rust 按 test result 各组相加。下表顺序为通过、失败、忽略。

| 基线 | 收尾 |
| --- | --- |
| 142 / 0 / 1 | 150 / 0 / 1 |

新增 Rust 用例、原有忽略项、前端测试和构建输出节选。

```text
test completion::tests::vision_protocols_only_receive_the_flattened_pixels ... ok
test diagnostics::tests::count_cache_exactly_once ... ok
test diagnostics::tests::explicit_thinking_flags_are_protocol_specific ... ok
test diagnostics::tests::fault_codes_do_not_expose_server_echoes ... ok
test token_usage::tests::usage_persists_locally_without_entities_or_portable_counters ... ok
test bank_references_freeze_the_whole_question_at_insert_time ... ok
test restore_preserves_the_two_layers_and_the_timer_binding ... ok
test nested_figure_references_must_be_available_even_after_the_bank_source_is_removed ... ok
test installs_transcribes_official_audio_and_removes_model ... ignored, Downloads a real public SenseVoice model and runs ONNX inference
 Test Files  94 passed | 1 skipped (95)
      Tests  518 passed | 3 skipped (521)
    Finished `release` profile [optimized] target(s) in 33.65s
✓ built in 358ms
✓ built in 9ms
(!) Some chunks are larger than 500 kB after minification. Consider:
✓ built in 2.01s
```

## 三组反向验证

以下四个命令分别运行，故障输入只在对应进程生效。退出 1 表示非法密钥、答案字段、表达式或多余属性被拦截。不要把这些故障参数带入正常验收。

```text
$ node scripts/e2e-model-diagnostics.mjs --invalid-key
模型错误诊断: AI_KEY · HTTP 401 · no service echo · docs/proofs/model-401.png
AssertionError [ERR_ASSERTION]: [AI_KEY] API Key 无效或已失效，请核对服务和密钥。（HTTP 401）
exit 1

$ node scripts/e2e-publication.mjs --inject-answer
Error: 学生卷拒绝未授权字段 · items[0].question.answer
exit 1

$ node scripts/e2e-science-figure.mjs --bad-expression
Error: 非法表达式。可用 x、数字、四则运算、^、括号和常见数学函数。
exit 1

$ node scripts/e2e-science-figure.mjs --bad-attribute
Error: 越权属性 · onclick
exit 1
```

去掉故障输入，不改校验逻辑。相同的三个脚本重跑后整串退出 0。

```text
$ node scripts/e2e-model-diagnostics.mjs && node scripts/e2e-publication.mjs && node scripts/e2e-science-figure.mjs
PASS · model diagnostics, usage, reasoning and masked recognition/grading
PASS · publication and privacy
PASS · saved/reopened public & teacher figures, both native SVG exports byte-exact
```

## 端到端输出

按上面 4 条原有和 7 条新增命令的执行顺序摘录。

```text
Today, draft guard and backup controls passed
Timetable → lesson → slides → progress → undo passed
Exam context, feedback, analysis and linked paper import passed
Confirmed textbook filters passed in both the bank and paper builder
hr verified 46 A4 pages, one student per page
own verified 45 A4 pages, one student per page
Verified four A4 reports, threshold counts, recipient selection, personal scores and private-field exclusion.
Verified AI scene setup, privacy persistence, masked roster and raw text, local alias restoration and teacher-confirmed links.
E2E: subject pack → editable lesson → isolated formula projection → PPTX with teacher notes + offline student PDF/HTML with math and figures → reopened SQLite lesson
legacy: pre-segment SQLite lesson → plan → deck → timer · row and revision unchanged
live: timer step 1 → 2 changes student window from slide 2 → 1 without sending timer cues
PASS 900x720 lesson preset, overflow → 40 minutes, saved bindings, real 30-second warning, pause and slide jumps
unconfigured model: 0 requests, 0 usage
assistant: enable_thinking false → true, input=32 output=12 cached=14
qi-vis-go wire pixel RGBA [[255,255,255,255],[0,0,0,255]]
qk-vis-go wire pixel RGBA [[255,255,255,255],[0,0,0,255]]
qm-go wire pixel RGBA [[255,255,255,255],[0,0,0,255]]
diagnostics from grading: AI_KEY · HTTP 401 / AI_BALANCE · HTTP 402 / AI_ACCESS · HTTP 403 / AI_RATE · HTTP 429 / AI_TIMEOUT · HTTP 504 · no extra tokens
PASS · model diagnostics, usage, reasoning and masked recognition/grading
student projection: type, stem, options, figureAttachmentIds
radicals preserved x² ① · TSV 5+5=10 · detached snapshot / confirmed sync 10
A3 420×297 mm 1 pages single question seal ✓ private fields 0
A3 420×297 mm 2 pages column items 6 / 6 seal ✓ private fields 0
8K 368×260 mm 2 pages column items 7 / 5 seal ✓ private fields 0
A4 210×297 mm 3 pages column items 12 / 0 seal ✓ private fields 0
PASS · publication and privacy
HTML source: 0 links, 0 keys, 0 private notes, 0 personal scores
offline: 4 scenes, 10s autoplay, pause, countdown, double-click fullscreen ✓
PNG 89504e470d0a1a0a · single = matching batch item, 46 named files ✓
PASS · class board and greeting cards
student window isolated, teacher notes present on controller only, initial IPC keys: kind, view, className, title, message, figures
ink: anchored to (169,217) through scoreboard collapse, reopen and reveal
IPC: 6 real snapshots · unrevealed answers 0 · teacher notes 0
PASS · page-specific reveal, ink pixels / undo / clear, groups 2→6, score retained across turns, close
SVG deterministic, student auxiliary layer 0, teacher layer 1
question store: [{"width":2160,"height":1440,"red":0},{"width":2160,"height":1440,"red":6083}]
slide: teacher solution 2160px · student IPC and offline HTML only contain the public pixels
PASS · saved/reopened public & teacher figures, both native SVG exports byte-exact
preview: origin null · host, parent, network denied · 0 requests · x² = 12.25
no API: copied prompt excludes answers and notes, script refused, manual page saved
worker: generated 5x → revised 8x · two calls · original and instruction included, no private fields
projection: opaque sandbox, isolated activity, 32 → annotate → 40 · page turn disposes layer
PDF: worked values 24 and 80 · no notes, answers, key or raw HTML
PPTX: worked values 24 and 80 · no notes, answers, key or raw HTML
PASS · single offline HTML, two working interactive pages, notes / answers / keys 0
```

## 额外核对

备份恢复和启用 macOS 进程断网限制后的正式 worker 检查均退出 0。两次启动使用同一份临时数据，创建试卷后更改原题，重开时断言原卷仍使用快照。

```text
$ node scripts/cargo.mjs test -p classmemo-core --test teaching_backup --test restore && npm run build:worker && node scripts/e2e-restore.mjs
test result: ok. 6 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.25s
test result: ok. 2 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.10s
PASS complete backup, checksum rejection, preview, cancel, new workspace, attachments, sync isolation, rollback

classmemo-worker 0.2.0
network denied · unconfigured ai.complete rejected · {'cacheWrite': 0, 'cached': 0, 'input': 0, 'output': 0, 'requests': 0, 'unreported': 0}
PASS · release worker offline restart · lesson and page binding unchanged · frozen bank question intact · backup on disk
```

正式 worker 采用系统 sandbox-exec，仅对子进程限制网络。测试未使用真实学生资料或商业模型密钥。物理扩展屏位置、现场触控笔手感和投影色彩留给现场验收。

## 既有功能的补充回归

跨页裁题和原有课堂工具均通过。课堂测试用独立临时目录保存运行过程的截图，完成后清理。以下为输出节选。

```text
$ node scripts/e2e-paper-crop.mjs
Verified offline multipage PDF and image crops, fragment order, local reader page handoff, separate answer figures, editable review and the linked paper snapshot.

$ node scripts/e2e-classroom.mjs
PASS teacher controls, canonical SQLite event/reload/undo, both cameras/class change, isolated viewer, private navigation, silent timer expiry/oversized class/blank-close race, scoped subject comments and birthday AI/cancellation, clipboard, PDF, preferences.
original classroom test exit 0 · captured 18 screens
```
