# ClassMemo 集成修改说明

原项目：[教师班主任工作台](https://github.com/cyberdaddyleo/workstation-teacher)，作者 **赛博老爸**。
固定版本：`c93f758dbc472ab82231ab9823811387cc2601d8`。本目录 `index.html` 与该版本原件一致，校验记录见 `UPSTREAM.json`；完整原始许可见 `LICENSE`。

ClassMemo 是由 SeraphWei 维护的独立非商业衍生版本。原作者未参与、认可或赞助本衍生版本。

## 修改范围

- 构建时从原 HTML 拆出本地 CSS / JavaScript 与静态 DOM，去掉末尾自动 `boot()`；通过唯一标记检查，仅将四个场景人物绘制调用转接至可替换的 ART 接口。保留原始教室布局、座位热区、桌椅、学生／教师视角和交互。
- 使用 ClassMemo Electron 外壳；SQLite 实体和受管理附件替代浏览器 localStorage / IndexedDB 的业务存储，按条目同步扩展数据。
- 为班级、学生、考勤、测评、成绩、题目、试卷等建立双向数据映射，保留上游字段及现有 ClassMemo 数据。原数据导入/导出经统一仓库处理，业务备份排除模型凭据。
- 原 AI 助手、识题与批改通过 Rust 任务系统访问已配置的本地/云端文本和视觉模型；保留原文案模板、上下文选择和隐私遮罩。
- 教室承担排座、考勤与录音入口。学生观察、按日备课、识题校对、成绩评语、当前试卷 PDF 和桌面备份从对应的工作台页面打开。错题集同时显示教师手工标记的错题。课堂记录、待办与今日工作台共用一套补充导航。
- 原打印窗口转为受限原生打印 / PDF 导出；图片通过受限桥接导入受管理附件。保留 Electron 上下文隔离、沙箱与严格 CSP。
- ClassMemo 原创教师、学生与对话手账助手绘于 `packages/shared/src/characters.ts`，通过 `brand.ts` 接入课堂、头像和助手。应用与托盘标识源于 `assets/brand/` 下的原创矢量，`scripts/generate-icons.mjs` 生成桌面、移动图像及角色总览。ClassMemo 应用标识和本机数据目录不变。
- 补充非商业许可、原作者署名、来源版本与本修改说明；原有第三方代码继续保留其许可。

实现入口：`scripts/prepare-workstation.mjs`、`apps/desktop/src/workstation/`、`packages/shared/src/workstation.ts` 以及桌面原生桥接。

分发本组合衍生作品须遵守本目录 LICENSE 的完整非商业许可。本目录原件不可被视为 MIT 授权。

- 课堂工具在启动前接入原有教室、学生档案、随机点名和生日入口。表现记录沿用成长事件，生日文案沿用本机模型与打印接口。生成脚本按唯一标记调整点名与生日提示文案、隐藏已关闭的生日黑板，并检查备用剪贴板操作的返回值。计时到期保留屏幕提醒并取消提示音；仅教师主动选择的单人及批量学科评语模板接入当班表现记录。固定上游 HTML 保持原始字节。
