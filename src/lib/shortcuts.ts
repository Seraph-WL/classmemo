/**
 * 快捷键展示用的纯函数——不碰 DOM/Tauri,便于单测(见 `shortcuts.test.ts`)。
 *
 * 改键**捕获已整体移入后端** keytap 中继
 * (`cmd.recordHotkey()` → `shortcuts.rs::record_hotkey`)。前端不再用
 * 浏览器 `keydown` 归一化 accelerator——那条 DOM 路径(旧
 * `eventToAccelerator`/`AcceleratorEvent`/`BARE_MODIFIER_KEYS`)已删除。
 * 只有 keytap 流才能捕获 WebView 收不到的 macOS Fn/Globe 键、并给出精确
 * 左右修饰键(`MetaRight`/`AltRight`/…),同时避免第二个键盘钩子。
 *
 * 因此本模块现在只负责**展示层**:把后端产出的 accelerator token 串
 * (含左右修饰键 + Fn + 旧 `CmdOrCtrl`)映射成人类可读的键帽/文案,并判定
 * "危险裸键"软提醒。
 */

const IS_MAC =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent || "");

// mac:符号 + 中文左右指示(左⌘/右⌘、左⌥/右⌥…)。这是**实际发货**的展示表
// (与 label.rs 的差异见 mapAcceleratorToken 上方注释)。
//
// 泛型/裸修饰键(`CmdOrCtrl`/`Cmd`/`Command`/`Meta`/`Super`/`Ctrl`/`Control`/
// `Shift`/`Alt`/`Option`)在后端 `parse.rs::parse_single_key` **运行时一律解析
// 到左键变体**:bare `Ctrl`→`ControlLeft`、`Shift`→`ShiftLeft`、`Alt`→`AltLeft`、
// `Cmd`/`Meta`/`Super`→`MetaLeft`、`CmdOrCtrl`→mac `MetaLeft` / win `ControlLeft`。
// 因此展示层把这些泛型 token 统一渲染成**带「左」标识**的键帽(左⌘/左⇧/…),
// 与运行时实际绑定的物理键一致——否则用户看到无侧向的 `⌘⇧␣` 却去按右⌘会
// "按了没反应",误以为引擎坏了(用户验收要求:默认左侧,图标要标识清楚)。
// 想用右键、或左右任一都触发,需录制一个显式带侧向的组合(右⌘/右⌥ 等)。
const DISPLAY_TOKENS_MAC: Record<string, string> = {
  // 泛型/裸修饰键 → 左键标识(与 parse.rs 运行时的左键默认一致)
  CmdOrCtrl: "左⌘", Command: "左⌘", Cmd: "左⌘", Meta: "左⌘", Super: "左⌘",
  Control: "左⌃", Ctrl: "左⌃", Shift: "左⇧", Alt: "左⌥", Option: "左⌥",
  Space: "␣", Fn: "🌐",
  // 显式带侧向的 keytap token(录制得到)
  ControlLeft: "左⌃", ControlRight: "右⌃",
  ShiftLeft: "左⇧", ShiftRight: "右⇧",
  AltLeft: "左⌥", AltRight: "右⌥",
  MetaLeft: "左⌘", MetaRight: "右⌘",
};
// 非 mac:文本 + L/R 指示。泛型/裸修饰键同样标 `L`(左键),与下方 sided
// token 的 `L `/`R ` 约定保持一致。
const DISPLAY_TOKENS_OTHER: Record<string, string> = {
  // 泛型/裸修饰键 → 左键标识(CmdOrCtrl 在 win 上解析成 ControlLeft = L Ctrl)
  CmdOrCtrl: "L Ctrl", Command: "L Ctrl", Cmd: "L Ctrl", Meta: "L Ctrl", Super: "L Ctrl",
  Control: "L Ctrl", Ctrl: "L Ctrl", Shift: "L Shift", Alt: "L Alt", Option: "L Alt",
  Fn: "Fn",
  ControlLeft: "L Ctrl", ControlRight: "R Ctrl",
  ShiftLeft: "L Shift", ShiftRight: "R Shift",
  AltLeft: "L Alt", AltRight: "R Alt",
  MetaLeft: "L Win", MetaRight: "R Win",
};

/** 把单个 accelerator token 映射成展示标签。mac 走符号 + 左右指示表,其它
 * 平台走文本 + L/R 指示表;两张表都覆盖(泛型 + 显式左右)修饰键 + Fn + 旧
 * `CmdOrCtrl`,且**泛型/裸修饰键统一映射到左键标识**(左⌘ / L Ctrl…,与
 * `parse.rs` 运行时的左键默认一致,见两张表上方注释)。表里没有的 token
 * (普通字母/数字/`Space`(非 mac)/`F5`/方向键/标点/…)`?? token`
 * 原样透传。这份映射是三个展示函数(`acceleratorSegments` 的分键帽 /
 * `prettifyAccelerator` 的设置页文案 / `formatAcceleratorCompact` 的录音条
 * 提示)的唯一来源,只是分隔符不同,避免映射表漂移。
 *
 * 与后端 `hotkey/label.rs::normalize_hotkey_key` **同源思路但不逐条镜像**:
 * 后者是目前 crate 内无消费者的 Rust 侧格式化器,本表才是**实际发货**的
 * 展示,两者刻意有差异——mac 侧本表用中文"左/右"前缀(右⌘),label.rs 用
 * "L "/"R "(R ⌘);本表把 Fn 渲染成 🌐,label.rs 不认 Fn(原样透传);本表
 * Space→␣ 仅 mac,label.rs 则全平台 Space→␣。改这张表不需要同步 label.rs。 */
function mapAcceleratorToken(token: string, mac: boolean): string {
  if (mac) return DISPLAY_TOKENS_MAC[token] ?? token;
  return DISPLAY_TOKENS_OTHER[token] ?? token;
}

export type Platform = "mac" | "other";

/** 当前运行平台("mac" | "other")——`formatAcceleratorCompact`/
 * `acceleratorSegments` 不接收参数时的默认取值来源,单独导出方便调用方
 * (或测试)显式传入平台而不依赖 `navigator`。 */
export function detectPlatform(): Platform {
  return IS_MAC ? "mac" : "other";
}

/**
 * 把 accelerator 字符串拆成"每个 token 一段"的展示数组——mac 上每段是一个符号(`⌘`/`⇧`/`⌥`/字母/`F5`/…),其它平台每段是
 * 文本(`Ctrl`/`Shift`/字母/…)。**只做 `mapAcceleratorToken` 这一份映射**,
 * 不引入第二套 token 表——`prettifyAccelerator`/`formatAcceleratorCompact`
 * 都改成在这份分段结果上再 `join`,保证三者对同一个 accelerator 永远给出
 * 同一组 token(不会因为分别维护映射而在某个平台/某个 token 上悄悄漂移)。
 *
 * 用于 `ShortcutsTab.tsx` 把快捷键胶囊渲染成"分键帽"——每个 token 一个独立
 * 的 `<kbd>` 键帽 + 弱化的 `+` 分隔符,而不是像旧版 `prettifyAccelerator`
 * 那样揉成一整段文字(mac 上 `⌘⇧M` 三个符号紧挨着容易被当成一两个符号,
 * 中间的修饰键在视觉上"被忽略"——这正是分键帽要解决的问题)。
 */
export function acceleratorSegments(
  accel: string,
  platform: Platform = detectPlatform(),
): string[] {
  const mac = platform === "mac";
  return accel
    .split("+")
    .map((t) => t.trim())
    .map((t) => mapAcceleratorToken(t, mac));
}

/**
 * 把 accelerator 字符串转成展示用文案——mac 上用符号紧排(如 `⌘⇧M`),
 * 其它平台用 `Ctrl + Shift + M` 这种带分隔符的写法。只是展示层的美化,
 * 不影响实际传给 `cmd.rebind` 的原始 accelerator 字符串。构建在
 * `acceleratorSegments` 之上(而不是重新拆一遍 `accel.split("+")`),保证
 * 这里输出的每一段文字和 `ShortcutsTab.tsx` 分键帽渲染的每一个 `<kbd>`
 * 内容完全一致。
 *
 * 用于 `ShortcutsTab.tsx` 里非键帽场景的纯文字展示(改键成功提示行"快捷键
 * 已更新:⌘⇧M")。设置页胶囊本身的展示见 `acceleratorSegments`;录音条的
 * 紧凑提示见下面的 `formatAcceleratorCompact`。
 */
export function prettifyAccelerator(accel: string): string {
  if (IS_MAC) {
    return acceleratorSegments(accel, "mac").join("");
  }
  return acceleratorSegments(accel, "other").join(" + ");
}

/**
 * 录音条快捷键提示专用的紧凑展示格式——mac 符号紧排不变
 * (与 `prettifyAccelerator` 相同规则,如 `⌘⇧Space`),但非 mac 平台改用
 * 无空格的 `+` 连接(`Ctrl+Shift+Space`),比设置页胶囊的 `Ctrl + Shift +
 * Space` 更紧凑,匹配设计原型里 `.s-kbd`
 * 提示条(`Ctrl+⇧+Space 结束`)的排版密度。同样构建在 `acceleratorSegments`
 * 之上——三个展示函数(`prettifyAccelerator`/`formatAcceleratorCompact`/
 * `acceleratorSegments` 本身)对同一个 accelerator 永远给出对齐的 token,
 * 只是 join 的分隔符不同。
 *
 * 纯函数,显式接收 `platform` 而不是内部读 `navigator`——调用方(当前
 * 是 `StripWindow.tsx`)不传时取 `detectPlatform()` 的结果,单测则直接
 * 传 `"mac"`/`"other"`,不需要在测试里 mock `navigator`。
 */
export function formatAcceleratorCompact(
  accel: string,
  platform: Platform = detectPlatform(),
): string {
  const mac = platform === "mac";
  return acceleratorSegments(accel, platform).join(mac ? "" : "+");
}

/**
 * 危险单键判定——判断一个后端 `record_hotkey` 产出的 accelerator
 * 字符串是不是"裸字母/数字/Space,没有任何修饰键"。这类快捷键一旦生效成
 * 全局热键,会在所有应用里屏蔽掉这个字符的正常输入(比如把裸 `A` 绑成
 * 录音键,以后任何输入框都打不出字母 A),属于用户大概率不是故意为之的
 * 危险配置,但又不是非法输入(`rebind` 后端仍会正常接受)——所以这里只做
 * "软提醒"而不是硬拦截:`ShortcutsTab.tsx` 拿到 `true` 后仍然照常 `rebind`,
 * 只是额外展示一行持续可见的警告文案。
 *
 * **纯修饰键组合现在合法,不再警告**。左右修饰键组合
 * (如 `MetaRight+AltRight`)带 `+`,直接落进下面的"含修饰键即豁免"分支;
 * 单个 sided 修饰键 / `Fn`(`"MetaRight"`/`"Fn"`/…)是多字符 token,天然不
 * 落进 `/^[A-Z0-9]$/`——两类都返回 `false`。规则本身没变,仍**只**警告裸
 * 单字母/数字/Space。
 *
 * 判定规则:
 * - 带任何修饰键(accelerator 里含 `+`)一律不算危险——本函数只关心"裸键"。
 *   纯修饰键组合(`MetaRight+AltRight` 等)因此天然豁免。
 * - `Space` 算危险(空格键被占用同样会打断正常打字/选择操作)。
 * - 单个字母或数字(长度为 1 的大写 token,如 `"A"`/`"5"`)算危险。
 * - F1–F13、方向键、Tab/Enter/Backspace、媒体键(`MediaPlayPause` 等)、
 *   sided 修饰键(`MetaRight`/…)与 `Fn` 这些本身就是多字符 token,不落进
 *   "单字符或 Space"这个判定范围,天然豁免——日常打字/IME 不会用它们输入
 *   可见字符,裸绑定不会屏蔽正常输入。
 * - 单个标点符号(如裸的 `-`/`/`)不在本次范围内(ledger 措辞明确是"裸字母/
 *   数字/Space",不是"任意可打印字符"),按原样透传不警告。
 */
export function isDangerousBareKey(accel: string): boolean {
  if (accel.includes("+")) return false;
  return accel === "Space" || /^[A-Z0-9]$/.test(accel);
}

/**
 * 录音条右侧"如何结束录音"的提示文案。
 *
 * 触发方式为 hold(按住说话)时,录音在**松开按键**那一刻就结束了——旧
 * 文案不分触发方式恒显示「⌘⇧Space 结束」,会诱导 hold 用户"松开后再按
 * 一次快捷键去结束",而那一次按下实际是**开启一段新录音**(困惑来源
 * 之一:用户机器上触发方式是 hold,轻点快捷键 = 开始+
 * 立即结束,空结果面板直接弹出,用户却以为自己在 toggle 模式)。按触发
 * 方式给出各自正确的操作提示。纯函数,便于单测;`platform` 显式可注入,
 * 与 `formatAcceleratorCompact` 同一约定。
 */
export function stripStopHint(
  triggerMode: string,
  accel: string,
  platform: Platform = detectPlatform(),
): string {
  if (triggerMode === "hold") return "松开按键结束";
  return `${formatAcceleratorCompact(accel, platform)} 结束`;
}
