# 原工作台整合验收

日期：2026-11-29。对应 `rewrite/electron-workbench` 本轮原工作台整合，不把先前重写的构建结果当作新界面的验收。

本文保留当时的页面名称和截图。当前版本将原有页面归入八个业务入口和六组设置，入口与使用步骤见[桌面版操作指南](teaching-workflows.md)。

## 当时的交付范围

按用户最新指示，以全新工作空间为目标，旧版数据迁移与历史格式兼容不作为交付要求。直接复用赛博老爸「教师班主任工作台」固定提交 `c93f758dbc472ab82231ab9823811387cc2601d8` 的原界面、图形和交互，并接入 Electron / Rust / SQLite、原生记录、多模型和加密同步。手机端接受并同步新增的工作台扩展实体；本轮没有把桌面布局硬套到手机。

## 本轮实际验证

| 项目 | 结果 |
| --- | --- |
| 桌面及共享 TypeScript | `npm run typecheck` 通过 |
| 桌面、原生边界、映射及当前数据保存回归 | 9 个文件，55 项通过，0 失败、0 跳过；启用真实 SQLite worker 用例 |
| Rust workspace，默认 local-asr | 116 项通过，0 失败，1 项已有的外部权重下载验收显式忽略 |
| React Native 数据与协议 | 手机 TypeScript 通过；39 项测试通过，含 Rust ↔ 手机 SQLite 加密同步 |
| Electron 生产构建 | 主进程、受限 preload、文档线程、原版 CSS/JS、React 补充工具构建通过 |
| 真实 Electron 运行 | `scripts/e2e-workstation.mjs` 完整退出码 0；实际 Rust worker、SQLite 和文件系统 |
| PDF 内容 | 两份真实 PDF 经 Poppler 提取文字；中文存在，脚本未执行，学生卷无教师答案 |
| 随包许可资源 | 278 项依赖清单生成成功；上游完整原许可、SHA、修改说明和既有 ClassMemo MIT 声明逐字核对一致 |
| 独立审查 | 原生图片/打印/IPC/CSP/许可边界，以及 UI 与数据适配交互已交叉审阅；发现的确定性问题已修复 |

## Electron 操作覆盖

1. 新安装欢迎页默认空白，数据库无示例班级；只有主动选取示例后才生成 3 个班、134 名学生。
2. 原版学生/教师视角正常切换，教师视角确实使用反转 SVG 场景；悬停学生出现原档案卡并可打开完整档案。
3. 通过界面点名修改考勤、交换两个学生座位，检查标准 SQLite 实体；重新载入生产 renderer 后视角和座位保留。
4. 逐一打开原工作台 13 个页面：课堂、课表、教学进度、作业、成绩录入、成绩分析、题库、组题、批改、错题集、学生名单、AI 助手、设置。
5. 原 AI 输入框实际发送消息，经原生 ai.complete 任务调用已配置的本地 HTTP Provider 并回显结果。
6. Shadow DOM 中十个 ClassMemo 补充工具均可打开，底层课堂在工具弹窗打开期间不可误操作。
7. 新建课堂文字记录 → AI 整理草稿 → 教师修改 → 确认归档 → 生成关联学生观察和待办；原始文字保留，草稿不会提前变成已确认学情。
8. 手动录题 → 选题 → 保存试卷快照 → Chromium 导出真实学生 PDF；PDF 再导入后栅格化并通过视觉协议识题，TXT 资料也能识别。
9. 原生图片接口导入并读取受管理 PNG；拒绝 SVG 输入。原生工作台文档 PDF 保留可打印内容，内联脚本被 CSP 阻断。
10. 原生备份通过系统目录选择器生成，检查模型和同步凭据不在备份中；业务状态没有写回浏览器 localStorage。

## 新数据可靠性

- 连续编辑立即捕获独立快照，串行保存，上一笔完成不会提前清除后一笔 dirty 状态。
- 原子批次最多 10,000 项，参数和提交前结果分别限制在 7 MiB；尾部修订失败或结果超限都完整回滚，避免提交成功却无法收到确认。
- 工作台扩展按条目保存，不把整份上游状态作为一个同步对象；类、学生、考勤、测评、成绩、题目、试卷等使用标准实体。
- 当前标准题目的原始 PDF/答案照片与老师确认的附图区分，只有 figureAttachmentIds 会进入原工作台题图和组卷。
- 修订冲突不会自动覆盖。失败内容保留在窗口并持续显示错误；可重试、导出，或经明确确认后载入已保存版本。
- 本地输入未提交时延后外部刷新；载入期间第二次新数据事件通过 generation 计数继续排队，避免漏掉更新。
- 学生同属多个班时，班级排序变化不会使已保存的姓名/公共字段回退。
- 三种通用文本/视觉协议的真实本地 HTTP 用例覆盖 OpenAI-compatible、Ollama、Anthropic；包括历史消息、普通文本返回、图像载荷、参数上限和取消后的迟到响应。

## 实际截图

![学生视角](images/workbench.png)

![教师视角](images/workbench-teacher.png)

![原档案界面](images/student-profile.png)

![课堂记录补充面板](images/records.png)

## 验证边界

本轮 Electron 使用 Linux Xvfb 图形会话。测试引导仅为此环境处理单实例 Unix socket 限制，并以 --no-sandbox 启动测试 Chromium；产品代码仍保留 sandbox、contextIsolation、关闭 Node integration、主窗口/main-frame IPC 校验和严格 CSP。

HTTP 模型测试使用本地协议服务，证明调用、任务、图片和持久化流程连通，不代表真实云账户的准确率或费用验收。本轮没有物理麦克风/扬声器、Windows/macOS 主机、Android/iOS 真机；系统打印机、设备权限、后台录音、平台安装和签名仍需对应设备验证。手机数据和同步测试通过不等于 APK/IPA 真机验收。

本轮未重新发布安装包或 GitHub Release，也未把先前界面的 AppImage/deb 当作此次界面产物。交付为已更新的源码分支、草稿 PR 与运行截图。

## 重跑

```sh
npm ci
npm run build:worker
npm run typecheck
CLASSMEMO_TEST_WORKER="$PWD/target/debug/classmemo-worker" npm test
npm run build:ui
npm run test:e2e
node scripts/prepare-resources.mjs
```

普通 Linux 无图形会话时使用 `xvfb-run -a npm run test:e2e`。Rust 和手机分别运行 `cargo test --workspace`、`cd apps/mobile && npm run typecheck && npm test`。上游来源、完整许可证和修改清单位于 `third_party/workstation-teacher/`。
