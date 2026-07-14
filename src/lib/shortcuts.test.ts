import { describe, expect, it } from "vitest";
import {
  acceleratorSegments,
  formatAcceleratorCompact,
  isDangerousBareKey,
  prettifyAccelerator,
  stripStopHint,
} from "./shortcuts";

// 改键捕获整体移入后端 keytap 中继
// (`cmd.recordHotkey`),前端删除了 `eventToAccelerator`/`AcceleratorEvent`/
// `BARE_MODIFIER_KEYS` 的 DOM 归一化路径,以及 observe-only 引擎下不再存在的
// `failedShortcutKinds`(旧 per-kind 注册试错模型)。本文件只覆盖展示层
// (token→标签映射,含左右修饰键 + Fn + 旧 CmdOrCtrl)与危险裸键软提醒。
// 注意:新 token 表把 `Space` 映射成 `␣`(mac,对齐后端 label.rs),因此下面
// mac 分支的 Space 断言是 `␣` 而非旧的字面 "Space";非 mac 表不含 Space,
// 仍原样透传为 "Space"。

describe("formatAcceleratorCompact", () => {
  // 录音条提示专用的紧凑格式——显式传 platform,不依赖/不需要
  // mock navigator。

  it("mac: concatenates symbol tokens with no separator (泛型修饰键标左)", () => {
    // 泛型 CmdOrCtrl/Shift 运行时解析成左键,展示层随之标「左」。
    expect(formatAcceleratorCompact("CmdOrCtrl+Shift+Space", "mac")).toBe("左⌘左⇧␣");
  });

  it("mac: single modifier + letter", () => {
    expect(formatAcceleratorCompact("CmdOrCtrl+M", "mac")).toBe("左⌘M");
  });

  it("other: joins text tokens with a bare + (no surrounding spaces)", () => {
    expect(formatAcceleratorCompact("CmdOrCtrl+Shift+Space", "other")).toBe("L Ctrl+L Shift+Space");
  });

  it("other: expands CmdOrCtrl to (L) Ctrl even with three modifiers", () => {
    expect(formatAcceleratorCompact("CmdOrCtrl+Alt+Shift+Q", "other")).toBe(
      "L Ctrl+L Alt+L Shift+Q",
    );
  });

  it("passes through multi-char key names unchanged on both platforms", () => {
    expect(formatAcceleratorCompact("Shift+F5", "mac")).toBe("左⇧F5");
    expect(formatAcceleratorCompact("Shift+F5", "other")).toBe("L Shift+F5");
  });

  it("defaults the platform param from detectPlatform() when omitted", () => {
    // vitest 默认跑在 node 环境(无 DOM),`navigator` 在 Node 20 上是
    // undefined,所以 IS_MAC 恒为 false、default 落在 "other"。
    expect(formatAcceleratorCompact("CmdOrCtrl+Shift+Space")).toBe("L Ctrl+L Shift+Space");
  });
});

describe("formatAcceleratorCompact — new tokens", () => {
  // 左右修饰键 / 纯修饰键组合 / Fn(Globe)——底层换成新 token 表。
  it("joins mac sided symbols with no separator", () => {
    expect(formatAcceleratorCompact("MetaRight+AltRight", "mac")).toBe("右⌘右⌥");
  });
  it("joins non-mac with +", () => {
    expect(formatAcceleratorCompact("MetaRight+AltRight", "other")).toBe("R Win+R Alt");
  });
  it("renders Fn as the globe symbol on mac, plain text elsewhere", () => {
    expect(formatAcceleratorCompact("Fn", "mac")).toBe("🌐");
    expect(formatAcceleratorCompact("Fn", "other")).toBe("Fn");
  });
});

describe("acceleratorSegments", () => {
  // 每个 token 一段,供 ShortcutsTab 渲染成
  // 独立的 <kbd> 键帽,而不是像旧版 prettifyAccelerator 那样揉成一整段。

  it("mac: returns one symbol per token (泛型修饰键标左)", () => {
    expect(acceleratorSegments("CmdOrCtrl+Shift+Space", "mac")).toEqual(["左⌘", "左⇧", "␣"]);
  });

  it("mac: three modifiers stay three separate segments (the 中间键 case)", () => {
    // 三个修饰键 + 一个字母:分键帽渲染下每一个都要独立可数,不能因为紧排
    // 拼接(旧版 prettifyAccelerator 的 "⌘⌥⇧Q")而让中间的 ⌥/⇧ 被忽略。
    expect(acceleratorSegments("CmdOrCtrl+Alt+Shift+Q", "mac")).toEqual([
      "左⌘",
      "左⌥",
      "左⇧",
      "Q",
    ]);
  });

  it("other: returns one text token per segment, generic CmdOrCtrl/Shift → L Ctrl/L Shift", () => {
    expect(acceleratorSegments("CmdOrCtrl+Shift+Space", "other")).toEqual([
      "L Ctrl",
      "L Shift",
      "Space",
    ]);
  });

  it("passes through multi-char key names unchanged on both platforms", () => {
    expect(acceleratorSegments("Shift+F5", "mac")).toEqual(["左⇧", "F5"]);
    expect(acceleratorSegments("Shift+F5", "other")).toEqual(["L Shift", "F5"]);
  });

  it("defaults the platform param from detectPlatform() when omitted", () => {
    expect(acceleratorSegments("CmdOrCtrl+M")).toEqual(["L Ctrl", "M"]);
  });

  // ── 与 formatAcceleratorCompact/prettifyAccelerator 的 token 对齐 ──────
  // 三个展示函数共用同一份 mapAcceleratorToken 映射;这里断言把
  // acceleratorSegments 的分段按各自的分隔符拼回去,必须逐字等于另外两个
  // 函数的输出——防止未来有人在某一个函数里单独改动映射导致三者漂移。
  // 用例覆盖旧 token 与新 token(左右修饰键 / 纯修饰键组合 / Fn)。

  const CASES: Array<[string, "mac" | "other"]> = [
    ["CmdOrCtrl+Shift+Space", "mac"],
    ["CmdOrCtrl+Shift+Space", "other"],
    ["CmdOrCtrl+Alt+Shift+Q", "mac"],
    ["CmdOrCtrl+Alt+Shift+Q", "other"],
    ["Shift+F5", "mac"],
    ["Shift+F5", "other"],
    ["CmdOrCtrl+M", "mac"],
    ["CmdOrCtrl+M", "other"],
    ["MetaRight+AltRight", "mac"],
    ["MetaRight+AltRight", "other"],
    ["ControlLeft+ShiftLeft", "mac"],
    ["ControlLeft+ShiftLeft", "other"],
    // 泛型/裸修饰键(现在标「左」)也要三函数对齐,不能只在某个函数里加左标识。
    ["Ctrl+Shift+Alt+F5", "mac"],
    ["Ctrl+Shift+Alt+F5", "other"],
    ["Fn", "mac"],
    ["Fn", "other"],
  ];

  it.each(CASES)(
    "aligns with formatAcceleratorCompact for %s on %s",
    (accel, platform) => {
      const segs = acceleratorSegments(accel, platform);
      const joined = segs.join(platform === "mac" ? "" : "+");
      expect(joined).toBe(formatAcceleratorCompact(accel, platform));
    },
  );

  it("prettifyAccelerator (non-mac branch, since vitest has no navigator) aligns with acceleratorSegments joined by ' + '", () => {
    // prettifyAccelerator 内部读 IS_MAC(vitest 的 node 环境里恒为 false),
    // 走的是非 mac 分支(" + " 连接)——校验它与 acceleratorSegments(accel,
    // "other") 用同样的分隔符拼接后逐字相同。含新 token 一并校验。
    for (const accel of ["CmdOrCtrl+Alt+Shift+Q", "MetaRight+AltRight", "Fn"]) {
      expect(acceleratorSegments(accel, "other").join(" + ")).toBe(prettifyAccelerator(accel));
    }
  });
});

describe("acceleratorSegments — sided & pure-modifier tokens", () => {
  // 后端 keytap 现在产出左右修饰键(MetaRight/AltRight/…)、Fn/Globe、
  // 以及纯修饰键组合。展示层要能把它们渲染成 右⌘/右⌥/🌐(mac)与 R Win/R Alt
  // (Windows 文本)。
  it("renders right ⌘/⌥ with 左右 indicator on mac", () => {
    expect(acceleratorSegments("MetaRight+AltRight", "mac")).toEqual(["右⌘", "右⌥"]);
  });
  it("renders left modifiers with 左 indicator on mac", () => {
    expect(acceleratorSegments("ControlLeft+ShiftLeft", "mac")).toEqual(["左⌃", "左⇧"]);
  });
  it("renders a single sided modifier token", () => {
    expect(acceleratorSegments("AltRight", "mac")).toEqual(["右⌥"]);
  });
  it("renders Fn on mac as globe symbol", () => {
    expect(acceleratorSegments("Fn", "mac")).toEqual(["🌐"]);
  });
  it("renders sided tokens as L/R text on non-mac", () => {
    expect(acceleratorSegments("MetaRight+AltRight", "other")).toEqual(["R Win", "R Alt"]);
  });
  it("legacy CmdOrCtrl / bare modifiers render with the 左 indicator (mac)", () => {
    // 泛型修饰键运行时解析成左键(parse.rs),展示层随之标「左」——不再是
    // 无侧向的 ⌘⇧。
    expect(acceleratorSegments("CmdOrCtrl+Shift+M", "mac")).toEqual(["左⌘", "左⇧", "M"]);
  });
});

describe("acceleratorSegments — generic modifiers labelled 左", () => {
  // 后端 parse.rs 把每个裸/泛型修饰键都解析到**左键**(bare Ctrl→ControlLeft、
  // Shift→ShiftLeft、Cmd/Meta/Super→MetaLeft、CmdOrCtrl→mac MetaLeft/win
  // ControlLeft)。展示层必须让「左」在每个键帽上都可见,默认组合
  // `CmdOrCtrl+Shift+Space` 因此显示为 左⌘ 左⇧ ␣(不再是有歧义的 ⌘⇧␣)。
  it("default combo shows 左⌘ / 左⇧ / ␣ on mac", () => {
    const segs = acceleratorSegments("CmdOrCtrl+Shift+Space", "mac");
    expect(segs).toEqual(["左⌘", "左⇧", "␣"]);
    expect(segs).toContain("左⌘");
    expect(segs).toContain("左⇧");
    expect(segs).toContain("␣");
  });
  it("default combo shows L Ctrl / L Shift on Windows (与 sided token 的 L/R 一致)", () => {
    expect(acceleratorSegments("CmdOrCtrl+Shift+Space", "other")).toEqual([
      "L Ctrl",
      "L Shift",
      "Space",
    ]);
  });
  it("every bare modifier alias resolves to a 左 keycap on mac", () => {
    expect(acceleratorSegments("Cmd+Meta+Super+Ctrl+Control+Shift+Alt+Option", "mac")).toEqual([
      "左⌘",
      "左⌘",
      "左⌘",
      "左⌃",
      "左⌃",
      "左⇧",
      "左⌥",
      "左⌥",
    ]);
  });
  it("explicit sided combos keep 右 unchanged (右⌘ / 右⌥)", () => {
    // 录制得到的显式带侧向组合不受影响——右键仍然显示右⌘/右⌥。
    expect(acceleratorSegments("MetaRight+AltRight", "mac")).toEqual(["右⌘", "右⌥"]);
    expect(formatAcceleratorCompact("MetaRight+AltRight", "mac")).toBe("右⌘右⌥");
    expect(acceleratorSegments("MetaRight+AltRight", "other")).toEqual(["R Win", "R Alt"]);
  });
});

describe("isDangerousBareKey", () => {
  // 裸字母/数字/Space(无修饰键)软提醒——见 shortcuts.ts
  // 顶部文档注释。这里覆盖:危险的三类(字母/数字/Space)、安全的两类
  // (带修饰键、F 键/多字符 key 天然豁免)、以及标点符号明确排除在范围外。

  it("裸单个字母算危险", () => {
    expect(isDangerousBareKey("A")).toBe(true);
    expect(isDangerousBareKey("Q")).toBe(true);
  });

  it("裸单个数字算危险", () => {
    expect(isDangerousBareKey("5")).toBe(true);
  });

  it("裸 Space 算危险", () => {
    expect(isDangerousBareKey("Space")).toBe(true);
  });

  it("带任意修饰键就不算危险,即使基础键是字母/数字/Space", () => {
    expect(isDangerousBareKey("CmdOrCtrl+A")).toBe(false);
    expect(isDangerousBareKey("Shift+5")).toBe(false);
    expect(isDangerousBareKey("Alt+Space")).toBe(false);
  });

  it("F1-F12 是多字符 token,天然豁免", () => {
    expect(isDangerousBareKey("F1")).toBe(false);
    expect(isDangerousBareKey("F12")).toBe(false);
  });

  it("方向键/媒体键等多字符 key 天然豁免", () => {
    expect(isDangerousBareKey("ArrowUp")).toBe(false);
    expect(isDangerousBareKey("MediaPlayPause")).toBe(false);
    expect(isDangerousBareKey("Tab")).toBe(false);
  });

  it("裸标点符号不在本次范围内(ledger 措辞明确是字母/数字/Space)", () => {
    expect(isDangerousBareKey("-")).toBe(false);
    expect(isDangerousBareKey("/")).toBe(false);
  });
});

describe("isDangerousBareKey — pure-modifier now legal", () => {
  // 左右/纯修饰键组合是合法快捷键(keytap 能唯一识别),不再警告。
  it("does NOT flag pure-modifier combos or single modifier/Fn", () => {
    expect(isDangerousBareKey("MetaRight+AltRight")).toBe(false);
    expect(isDangerousBareKey("Fn")).toBe(false);
    expect(isDangerousBareKey("MetaRight")).toBe(false);
  });
  it("still flags bare single letter/digit/Space", () => {
    expect(isDangerousBareKey("A")).toBe(true);
    expect(isDangerousBareKey("5")).toBe(true);
    expect(isDangerousBareKey("Space")).toBe(true);
  });
  it("does not flag function keys or combos", () => {
    expect(isDangerousBareKey("F13")).toBe(false);
    expect(isDangerousBareKey("CmdOrCtrl+Shift+Space")).toBe(false);
  });
});

// ── stripStopHint(录音条结束提示按触发方式区分) ─────────────
describe("stripStopHint", () => {
  it("toggle 模式显示快捷键 + 结束(mac 紧排,泛型修饰键标左,Space→␣)", () => {
    expect(stripStopHint("toggle", "CmdOrCtrl+Shift+Space", "mac")).toBe("左⌘左⇧␣ 结束");
  });

  it("toggle 模式非 mac 平台用 + 连接", () => {
    expect(stripStopHint("toggle", "CmdOrCtrl+Shift+Space", "other")).toBe(
      "L Ctrl+L Shift+Space 结束",
    );
  });

  it("hold 模式提示松开按键结束,不显示快捷键组合", () => {
    // 核心回归:hold 模式下再按一次快捷键是"开启新录音"而不是结束,
    // 提示绝不能诱导用户去按(困惑来源之一)。
    expect(stripStopHint("hold", "CmdOrCtrl+Shift+Space", "mac")).toBe("松开按键结束");
  });

  it("未知触发方式按 toggle 兜底(与 Rust 侧 hold 判定同一取向)", () => {
    expect(stripStopHint("", "Alt+R", "other")).toBe("L Alt+R 结束");
  });
});
