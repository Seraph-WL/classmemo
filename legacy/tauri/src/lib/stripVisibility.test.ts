import { describe, expect, it } from "vitest";
import { createStripVisibility, isBlankTranscript, type StripWindowLike } from "./stripVisibility";

/**
 * 录音条可见性编排回归测试。
 *
 * 实机复现(2026-07-11,hold 触发方式下快捷键轻点):`recorder:state
 * recording` 与 `idle` 在同一秒内先后到达,旧实现里 recording 分支先
 * await 定位/读配置再 show,idle 分支的 hide 立刻执行——hide 先落地、
 * 迟到的 show 后落地,录音条在"已停止录音"后被永久显示出来(卡死,
 * 结束按钮与快捷键都无法关闭)。这组测试锁定新编排器的"最新事件胜出"
 * 语义:任何被更新事件超越的在途 show 必须被丢弃。
 */

/** 手动可控的假窗口:记录 show/hide 调用序列,便于断言最终可见性。 */
function fakeWin(): StripWindowLike & { calls: string[]; visible: boolean } {
  const w = {
    calls: [] as string[],
    visible: false,
    async show() {
      w.calls.push("show");
      w.visible = true;
    },
    async hide() {
      w.calls.push("hide");
      w.visible = false;
    },
  };
  return w;
}

/** 手动 resolve 的挂起 promise,模拟 prepareShow(定位 + 读配置)在途。 */
function deferred() {
  let resolve!: () => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("createStripVisibility", () => {
  it("正常路径:recording → prepareShow 完成 → show", async () => {
    const win = fakeWin();
    const c = createStripVisibility(win, () => Promise.resolve());
    await c.onRecorderState("recording");
    expect(win.calls).toEqual(["show"]);
    expect(win.visible).toBe(true);
  });

  it("idle 直接 hide(无前置 recording 也幂等)", async () => {
    const win = fakeWin();
    const c = createStripVisibility(win, () => Promise.resolve());
    await c.onRecorderState("idle");
    expect(win.calls).toEqual(["hide"]);
    expect(win.visible).toBe(false);
  });

  it("核心回归:prepareShow 在途时 idle 到达 → 迟到的 show 被丢弃", async () => {
    const win = fakeWin();
    const gate = deferred();
    const c = createStripVisibility(win, () => gate.promise);
    const showing = c.onRecorderState("recording"); // show 挂在 prepareShow 上
    await c.onRecorderState("idle"); // 用户已停止:hide 先落地
    gate.resolve(); // 定位/读配置此刻才完成
    await showing;
    expect(win.calls).toEqual(["hide"]); // 绝不允许 hide 之后再冒出 show
    expect(win.visible).toBe(false);
  });

  it("prepareShow 在途时 asr:error 到达 → 迟到的 show 同样被丢弃", async () => {
    const win = fakeWin();
    const gate = deferred();
    const c = createStripVisibility(win, () => gate.promise);
    const showing = c.onRecorderState("recording");
    await c.hideNow(); // StripWindow 的 asr:error 监听走这条
    gate.resolve();
    await showing;
    expect(win.calls).toEqual(["hide"]);
    expect(win.visible).toBe(false);
  });

  it("快速 停止→再录音:只有最新一次 recording 的 show 生效", async () => {
    const win = fakeWin();
    const gates = [deferred(), deferred()];
    let i = 0;
    const c = createStripVisibility(win, () => gates[i++].promise);
    const first = c.onRecorderState("recording");
    await c.onRecorderState("idle");
    const second = c.onRecorderState("recording");
    // 两次 prepareShow 完成顺序颠倒(第二次先完成)也不影响结果:
    gates[1].resolve();
    await second;
    gates[0].resolve();
    await first;
    expect(win.visible).toBe(true);
    // 第一次 recording 的 show 已被 idle 与第二次 recording 超越,被丢弃;
    // 可见性变化序列:hide(idle)→ show(第二次 recording),共两次调用。
    expect(win.calls).toEqual(["hide", "show"]);
  });

  it("prepareShow 失败不阻断 show:定位/读配置失败时录音条仍要出现", async () => {
    // 旧实现的隐患:Promise.all(定位, 读配置) 一旦 reject,show 永远不会
    // 执行,录音条静默缺席(用户反馈的"第一次按快捷键录音条没出现"的
    // 另一条潜在路径)。编排器必须把 prepareShow 的失败当作"跳过准备,
    // 照常显示"。
    const win = fakeWin();
    const c = createStripVisibility(win, () => Promise.reject(new Error("no monitor")));
    await c.onRecorderState("recording");
    expect(win.calls).toEqual(["show"]);
    expect(win.visible).toBe(true);
  });

  it("hideNow 幂等且总是压制在途 show", async () => {
    const win = fakeWin();
    const gate = deferred();
    const c = createStripVisibility(win, () => gate.promise);
    const showing = c.onRecorderState("recording");
    await c.hideNow();
    await c.hideNow(); // 结束按钮兜底 + asr:error 可能先后触发
    gate.resolve();
    await showing;
    expect(win.visible).toBe(false);
  });

  it("flashHint:显示提示条并在到点后自动隐藏", async () => {
    const win = fakeWin();
    let fire: (() => void) | null = null;
    const schedule = (fn: () => void) => {
      fire = fn;
    };
    const c = createStripVisibility(win, () => Promise.resolve());
    await c.flashHint(schedule, 1800);
    expect(win.calls).toEqual(["show"]);
    expect(win.visible).toBe(true);
    fire!(); // 停留时长到点 → 自动隐藏
    await Promise.resolve();
    expect(win.calls).toEqual(["show", "hide"]);
    expect(win.visible).toBe(false);
  });

  it("flashHint:到点后先隐藏窗口、隐藏完成后才清空提示文案(消除结尾闪帧)", async () => {
    // finding1 回归:onHidden(生产 = setHint(null))必须在 win.hide() 落地
    // 之后才触发,否则窗口仍可见而 hint 已空 → 录音条闪回"正在聆听…"直播态。
    const win = fakeWin();
    let fire: (() => void) | null = null;
    const schedule = (fn: () => void) => {
      fire = fn;
    };
    const c = createStripVisibility(win, () => Promise.resolve());
    const cleared: string[] = [];
    await c.flashHint(schedule, 1800, () => cleared.push("cleared"));
    expect(win.calls).toEqual(["show"]);
    fire!(); // 停留到点
    expect(win.calls).toEqual(["show", "hide"]); // hide 同步入队
    expect(cleared).toEqual([]); // 但提示文案此刻还没清 —— 等 hide 的 promise 落地
    await Promise.resolve();
    expect(cleared).toEqual(["cleared"]); // 窗口已隐藏之后才清空
    expect(win.visible).toBe(false);
  });

  it("flashHint:隐藏途中被新一段 recording 超越 → 不清空提示(不擦掉新提示文案)", async () => {
    // finding1 世代守卫:1800ms 内到达第二个事件(新录音)在前一次提示的
    // hide 落地前推进 epoch,前一次的 onHidden 必须作废——否则会把新提示的
    // 文案 setHint(null) 擦成空白。
    const win = fakeWin();
    let fire: (() => void) | null = null;
    const schedule = (fn: () => void) => {
      fire = fn;
    };
    const c = createStripVisibility(win, () => Promise.resolve());
    const cleared: string[] = [];
    await c.flashHint(schedule, 1800, () => cleared.push("cleared"));
    fire!(); // hideEpoch 认领,win.hide() 的 .then 尚未 flush
    await c.onRecorderState("recording"); // 新录音推进 epoch → hideEpoch 失效
    await Promise.resolve();
    expect(cleared).toEqual([]); // 被超越 → onHidden 不触发,新提示/新录音文案不被擦
    expect(win.visible).toBe(true); // 新录音条仍在
  });

  it("flashHint:提示在途被新一段 recording 超越 → 自动隐藏成 no-op,不误关新录音条", async () => {
    const win = fakeWin();
    let fire: (() => void) | null = null;
    const schedule = (fn: () => void) => {
      fire = fn;
    };
    const c = createStripVisibility(win, () => Promise.resolve());
    await c.flashHint(schedule, 1800); // show(提示)
    await c.onRecorderState("recording"); // show(新录音)—— epoch 前进,提示作废
    expect(win.calls).toEqual(["show", "show"]);
    fire!(); // 提示的自动隐藏到点,但已被新录音超越
    await Promise.resolve();
    expect(win.visible).toBe(true); // 新录音条仍在,绝不能被旧提示的定时器关掉
    expect(win.calls).toEqual(["show", "show"]);
  });

  it("flashHint:prepareShow 在途时 hideNow 到达 → 提示的 show 被丢弃", async () => {
    const win = fakeWin();
    const gate = deferred();
    const c = createStripVisibility(win, () => gate.promise);
    const flashing = c.flashHint(() => {}, 1800);
    await c.hideNow(); // 例如结束按钮兜底 / asr:error
    gate.resolve();
    await flashing;
    expect(win.calls).toEqual(["hide"]);
    expect(win.visible).toBe(false);
  });

  it("win.show() 自身的 IPC 往返途中 hideNow 到达 → 落地后复查补 hide", async () => {
    // 这组测试锁定"残余竞态窗口":旧实现只在 `await prepareShow()` 之后、
    // `win.show()` 之前复查一次 epoch——`win.show()` 本身也是一次异步 IPC
    // 往返,这段等待期间到达的更新 hide/idle 事件不会被那次复查挡住,
    // show() 落地后窗口会带着一个已经过期的可见状态。这里把 `win.show()`
    // 做成一个"先标记已开始调用、再卡在一个可手动 resolve 的 gate 上"的
    // 假实现,这样能确定性地(不依赖猜测微任务节拍数)让 hideNow 精确
    // 落在 show() 的 IPC 往返途中,而不是它开始之前或结束之后。
    const showGate = deferred();
    const showStarted = deferred();
    const win: StripWindowLike & { calls: string[]; visible: boolean } = {
      calls: [],
      visible: false,
      async show() {
        win.calls.push("show-called");
        showStarted.resolve(); // 让测试知道 show() 已经真正被调用
        await showGate.promise; // 模拟 show() 的 IPC 往返耗时
        win.calls.push("show");
        win.visible = true;
      },
      async hide() {
        win.calls.push("hide");
        win.visible = false;
      },
    };
    const c = createStripVisibility(win, () => Promise.resolve());
    const showing = c.onRecorderState("recording");
    await showStarted.promise; // 此刻 win.show() 已发起但还未落地
    await c.hideNow(); // 模拟一个更新的 hide 在 show() 途中到达,epoch 前进
    showGate.resolve(); // show() 的 IPC 终于落地
    await showing;
    // 若没有本次补丁,show() 落地后不会再复查,calls 会停在
    // ["show-called", "hide", "show"] 且 visible 为 true(僵尸窗口重现)。
    expect(win.calls).toEqual(["show-called", "hide", "show", "hide"]);
    expect(win.visible).toBe(false);
  });
});

describe("isBlankTranscript(空识别结果判定)", () => {
  it("空串 / 纯空白 / 换行制表 / null / undefined 皆视为空", () => {
    expect(isBlankTranscript("")).toBe(true);
    expect(isBlankTranscript("   ")).toBe(true);
    expect(isBlankTranscript("\n\t  ")).toBe(true);
    expect(isBlankTranscript(null)).toBe(true);
    expect(isBlankTranscript(undefined)).toBe(true);
  });

  it("含任一可见字符即非空(含首尾空白、纯标点、单字这类合法极短结果)", () => {
    expect(isBlankTranscript("你好")).toBe(false);
    expect(isBlankTranscript("  好  ")).toBe(false);
    expect(isBlankTranscript("。")).toBe(false);
    expect(isBlankTranscript("a")).toBe(false);
  });
});
