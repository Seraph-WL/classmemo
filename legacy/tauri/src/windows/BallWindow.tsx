import { useCallback, useEffect, useRef, useState } from "react";
import { currentMonitor, getCurrentWindow, PhysicalPosition } from "@tauri-apps/api/window";
import { cmd, onEvent } from "../lib/ipc";
import {
  computeInitialPosition,
  computeSnapTarget,
  monitorBounds,
  snapStepPosition,
  SNAP_DURATION_MS,
  type Point,
} from "../lib/ballSnap";
import { initRecordingSoundCues, warmAudio } from "../lib/sound";
import "./ball.css";

type Mode = "idle" | "recording" | "error";

// Pointer must move at least this many px (screen space) before a
// pointerdown-drag-pointerup gesture is treated as a drag instead of a
// click. Keeps a steady-handed click from accidentally starting a drag.
const DRAG_THRESHOLD_PX = 4;

// 拖拽 + 贴边动画的实现方式说明。
//
// 旧实现用 `getCurrentWindow().startDragging()` 把拖拽整个交给 OS,自己只
// 监听 `win.onMoved` 再加 250ms 防抖去猜"用户什么时候松的手"——`onMoved`
// 在 `startDragging()` 期间会连续触发,只能靠"停止一段时间没再动"来判断
// 拖拽结束,体感就是"漂完才吸":防抖窗口越短,越容易在拖拽
// 途中误判成已松手,越长则松手后要等更久才开始贴边。`startDragging()`
// 本身不提供任何"拖拽结束"事件,这是这个猜测法的根源。
//
// 没有可以照抄的"悬浮球拖拽"先例(参照过的同类悬浮胶囊实现大多是固定
// 底部居中显示,不支持用户拖拽)。于是这里改成自己实现拖拽(方案 b):
// `onPointerMove` 里累计位移量,用 rAF 节流每帧调一次
// `setPosition` 让窗口跟手;这样 `onPointerUp` 就是一个真实、即时的
// "拖拽结束"信号,松手当帧就能算目标边并起播 150ms ease-out 贴边动画,
// 不再需要猜测。
//
// 权衡:换成手动拖拽意味着"跟手是否流畅"完全是我们自己的责任(不再是 OS
// 原生拖拽的免费保证)——每次 pointermove 都做一次 rAF 节流 + IPC
// `setPosition`,在这个 88×88 的小窗口上开销很小,冒烟测试里没有观察到
// 掉帧;真正的风险点在"拖得比一帧还快时指针会不会跑出窗口丢失事件",这里
// 依赖浏览器的 `setPointerCapture`(pointerdown 时已调用)——Chromium/
// WebKit 的指针捕获在指针离开窗口物理范围后仍会继续把事件路由给捕获的
// 元素,这也是很多"无边框可拖拽浮窗"网页实现依赖的同一机制。

// Static heights/delays for the mini waveform bars (purely decorative,
// mirrors StripWindow's WAVE_BARS approach).
const WAVE_BARS = [
  { height: 10, delay: "0s" },
  { height: 15, delay: "0.15s" },
  { height: 9, delay: "0.3s" },
  { height: 13, delay: "0.45s" },
];

const MIC_ICON = (
  <svg viewBox="0 0 24 24" fill="currentColor" width="22" height="22" aria-hidden="true">
    <path d="M12 15a4 4 0 0 0 4-4V6a4 4 0 1 0-8 0v5a4 4 0 0 0 4 4z" />
    <path d="M19 11a1 1 0 1 0-2 0 5 5 0 0 1-10 0 1 1 0 1 0-2 0 7 7 0 0 0 6 6.93V21h2v-3.07A7 7 0 0 0 19 11z" />
  </svg>
);

export default function BallWindow() {
  const [mode, setMode] = useState<Mode>("idle");
  // observe-only 的 keytap 引擎不做 OS 级注册,
  // 没有"被占用/注册失败"的 per-kind 失效清单了——只有一个布尔"引擎是否
  // 生效"(active===false 即辅助功能未授权、监听线程没在跑)。球窗口是唯一
  // "用户不用打开设置页也一定看得到"的界面,引擎未生效时复用已有的
  // .orb.error(灰底 + 感叹号)+ 切换 tooltip 文案提示,不单独发明视觉。
  const [shortcutIssue, setShortcutIssue] = useState<boolean>(false);
  // applyHotkeyActive 需要读"上一次是否有问题"来决定要不要放下错误脸,
  // 但它挂在 mount-once 的事件订阅闭包里,直接读 state 会拿到首帧的旧值
  // (stale closure)——用 ref 镜像一份最新值。
  const shortcutIssueRef = useRef<boolean>(false);

  // 引擎状态的**唯一**落地点——两条数据通路(`shortcut:status` 事件推送、
  // 挂载时 `get_hotkey_status` 兜底轮询)都汇到这里,不各写一份。
  //
  // 不变式:警示 tooltip(shortcutIssue===true)与它抬起的错误脸
  // (mode==="error")永远同步——引擎失效时二者一起出现,恢复生效时二者
  // 一起消失。**高频 emit 安全性**(评审重点):辅助功能已授权时,后端每次
  // 窗口获得焦点都会广播 `{active:true}`;此处 `hadIssue` 守卫保证这类"本来
  // 就没问题"的重复 active 推送**不触碰** mode——不会误放下 asr:error 抬起
  // 的错误脸(它有自己的 recorder:state 自愈路径),`setShortcutIssue(false)`
  // 传入未变的原始值 React 会自行 bail-out、不产生多余重渲染,也不 spam。
  // 极端情况(快捷键问题和 ASR 错误同时在场,权限先修好)会把 ASR 的错误脸
  // 一并放下——可接受:那个脸本来就是"下次录音即自愈"的瞬态提示。
  const applyHotkeyActive = useCallback((active: boolean) => {
    const hadIssue = shortcutIssueRef.current;
    if (!active) {
      shortcutIssueRef.current = true;
      setShortcutIssue(true);
      setMode((m) => (m === "recording" ? m : "error"));
    } else {
      shortcutIssueRef.current = false;
      setShortcutIssue(false);
      if (hadIssue) setMode((m) => (m === "error" ? "idle" : m));
    }
  }, []);
  // In-flight guard: mode only flips when the backend's "recorder:state"
  // event arrives, which can lag by seconds (e.g. behind the first-run mic
  // permission dialog). Without this, a second click meanwhile re-enters
  // the start branch, the backend rejects ("already recording"), and the
  // catch would flip the ball into a false error state.
  const busy = useRef(false);

  // Click/drag discrimination: pointerdown records the starting screen
  // coords; pointermove past DRAG_THRESHOLD_PX before pointerup flips
  // isDragging so the subsequent pointerup skips toggle().
  const dragStart = useRef<{ x: number; y: number } | null>(null);
  const isDragging = useRef(false);

  // ── Manual-drag bookkeeping (see the block comment near the top of
  // this file for why we don't use startDragging() anymore) ──
  //
  // `dragOrigin` is captured once per gesture, the instant the 4px
  // threshold is crossed: the window's *physical* position at that moment
  // plus the monitor's scaleFactor (pointer screenX/Y are logical/CSS
  // pixels -- e.g. macOS points -- while setPosition/PhysicalPosition want
  // physical pixels, so every delta has to be scaled). Capturing it once
  // means every later pointermove is just cheap arithmetic, no per-frame
  // await. `pendingScreen` holds the latest raw pointer coords; the rAF
  // loop below reads it once per frame (coalescing any faster-than-frame
  // moves) and issues exactly one setPosition call.
  const dragOrigin = useRef<{ winX: number; winY: number; scale: number } | null>(null);
  const pendingScreen = useRef<Point | null>(null);
  const moveRaf = useRef<number | null>(null);
  // Last position we told the OS to move the window to (drag step or snap
  // frame). The snap animation reads this back as its start point instead
  // of an async outerPosition() call, which could race a drag that grabs
  // the ball again moments later. Seeded once on mount below.
  const lastPos = useRef<Point | null>(null);
  // Handle for the in-flight snap rAF loop, so a fresh drag (pointerdown)
  // can cancel it cleanly instead of fighting it (see handlePointerDown).
  const snapRaf = useRef<number | null>(null);

  const cancelSnap = useCallback(() => {
    if (snapRaf.current !== null) {
      cancelAnimationFrame(snapRaf.current);
      snapRaf.current = null;
    }
  }, []);

  // Apply a position immediately: update the tracked `lastPos` synchronously
  // (so the very next frame's math/snap-start reads a fresh value even
  // though the IPC call itself is async) and fire the setPosition call.
  const applyPosition = useCallback((win: ReturnType<typeof getCurrentWindow>, p: Point) => {
    lastPos.current = p;
    win.setPosition(new PhysicalPosition(Math.round(p.x), Math.round(p.y))).catch(() => {});
  }, []);

  // 松手瞬间立即起播的贴边动画——rAF 逐帧调 `snapStepPosition`
  // (纯函数,单测见 lib/ballSnap.test.ts),150ms ease-out 到位;若一帧的
  // elapsed 已 ≥ duration,`snapStepPosition` 保证结果精确等于 target,
  // 不会因为 rAF 调度抖动漂移半像素。
  const animateSnap = useCallback(
    (win: ReturnType<typeof getCurrentWindow>, start: Point, target: Point) => {
      cancelSnap();
      const startTime = performance.now();
      const step = (now: number) => {
        const elapsed = now - startTime;
        applyPosition(win, snapStepPosition(start, target, elapsed));
        if (elapsed < SNAP_DURATION_MS) {
          snapRaf.current = requestAnimationFrame(step);
        } else {
          snapRaf.current = null;
        }
      };
      snapRaf.current = requestAnimationFrame(step);
    },
    [applyPosition, cancelSnap],
  );

  // 松手时算最近边 + 触发贴边动画。起点优先用 `lastPos`(拖拽中每帧都在
  // 更新,免一次可能race的 IPC 往返);只有从未记录过时(理论上只会发生在
  // 挂载后第一次拖拽、且挂载时的初始读取还没回来的极端时序)才回退到真实
  // `outerPosition()`。找不到 monitor 时跳过(维持旧实现的行为:无法判定
  // 屏幕边界就不贴边,好过贴到错误的地方)。
  const snapToNearestEdge = useCallback(() => {
    const win = getCurrentWindow();
    const posPromise: Promise<Point> = lastPos.current
      ? Promise.resolve(lastPos.current)
      : win.outerPosition().then((p) => ({ x: p.x, y: p.y }));
    Promise.all([posPromise, win.outerSize(), currentMonitor()])
      .then(([start, size, monitor]) => {
        if (!monitor) return; // can't compute bounds -- skip snapping
        // 必须和下面挂载 effect 里的 `computeInitialPosition`
        // 用同一份 bounds 来源(`workArea`,即扣掉 Dock/任务栏后的可用区域),
        // 否则在左右侧放置 Dock 的机器上,"启动时贴的右边缘"和"拖拽松手贴的
        // 右边缘"会因为 Dock 宽度而错开一截,破坏"初始位==贴边位"的不变式;
        // `workArea` 同时也顺带避免贴到 Dock 底下被半遮挡。
        const bounds = monitorBounds(monitor.workArea.position, monitor.workArea.size);
        const target = computeSnapTarget(start, size, bounds);
        animateSnap(win, start, target);
      })
      .catch(() => {});
  }, [animateSnap]);

  useEffect(() => {
    const win = getCurrentWindow();
    // 悬浮球没有任何位置持久化机制(见 ballSnap.ts 顶部
    // `computeInitialPosition` 的文档),所以每一次启动都当成"第一次出现"——
    // 不需要先查"有没有保存过的位置"这一步,直接算默认贴边点。
    //
    // `tauri.conf.json` 里 ball 窗口现在是 `"visible": false` 启动(不再写死
    // 旧的 x/y)——这样"先在旧位置露一下脸、再跳到这里算出来的贴边位置"这个
    // 可见跳变就不会发生:窗口造出来时压根还没显示,这里算完新位置、
    // `setPosition` 落地之后才第一次调用 `show()`。是否应该显示悬浮球
    // (`show_ball` 配置项)也一并在这里读一次决定——这是该配置项在启动路径
    // 上唯一的权威判断点,`lib.rs` `setup()` 那边不再重复做一次(见其注释);
    // 运行期切换仍旧是 `GeneralTab.tsx`/`PanelWindow.tsx` 各自直接调用
    // ball 窗口的 show()/hide(),不受这里影响。
    Promise.all([win.outerSize(), currentMonitor(), cmd.getConfig()])
      .then(([size, monitor, cfg]) => {
        if (monitor) {
          const bounds = monitorBounds(monitor.workArea.position, monitor.workArea.size);
          applyPosition(win, computeInitialPosition(size, bounds));
        }
        if (cfg.show_ball) {
          win.show().catch(() => {});
        }
      })
      .catch(() => {
        // 定位/读配置失败(极端情况,如 IPC 掉线):仍然把窗口显示出来——
        // 用户因为这里的异常而永远看不到悬浮球,比"位置退回系统默认"更糟。
        win.show().catch(() => {});
      });

    const subs = [
      onEvent<{ state: string }>("recorder:state", (p) =>
        setMode(p.state === "recording" ? "recording" : "idle")
      ),
      onEvent<{ message: string }>("asr:error", () => setMode("error")),
      // payload 改为引擎是否生效 `{ active: boolean }`,
      // 不再是旧的 per-kind 失效清单 `{ failed: string[] }`。发射点:辅助功能
      // 授权态变化 / 引擎热启动后广播;辅助功能已授权时**每次窗口获得焦点**都
      // 会高频重发 `{active:true}`(见 applyHotkeyActive 的 hadIssue 守卫,保证
      // 这类重复推送不误清合法错误脸、不 spam)。缺字段兜底按"生效"处理
      // (`p.active !== false`),不因一次异常 payload 误抬错误脸。不拿它去阻断
      // 点击录音——只借用既有 error 视觉(灰底感叹号)提示引擎未生效。
      onEvent<{ active?: boolean }>("shortcut:status", (p) =>
        applyHotkeyActive(p.active !== false)
      ),
      // 提示音效:只在这一个窗口挂载(不在 StripWindow 重复挂载),原因见
      // lib/sound.ts 顶部文档注释。
      initRecordingSoundCues(),
    ];
    return () => {
      if (moveRaf.current !== null) cancelAnimationFrame(moveRaf.current);
      cancelSnap();
      subs.forEach((s) => s.then((un) => un()));
    };
  }, [cancelSnap]);

  // 兜底:上面 `shortcut:status` 监听在启动场景可能赶不上后端那次广播(极端
  // 情况——系统负载很高、球窗口 JS bundle 加载比平时慢)。挂载时主动查一次
  // `get_hotkey_status`(命令随时可查、非一次性事件)兜住这个缺口,与事件
  // 通路汇入同一个 applyHotkeyActive——见其顶部的不变式注释。
  useEffect(() => {
    cmd
      .getHotkeyStatus()
      .then((s) => applyHotkeyActive(s.active))
      .catch(() => {});
  }, [applyHotkeyActive]);

  const toggle = () => {
    if (busy.current) return; // ignore clicks while a command is in flight
    busy.current = true;
    // Starting a new recording also clears a prior "error" mode: the
    // resulting "recorder:state":"recording" event will flip mode back
    // to "recording" once start_recording succeeds.
    const call = mode === "recording" ? cmd.stopRecording() : cmd.startRecording();
    call
      .catch(() => setMode("error"))
      .finally(() => {
        busy.current = false;
      });
  };

  // 拖拽第一次越过 4px 阈值时调用一次:记录窗口此刻的真实(physical)位置
  // + 当前显示器的 scaleFactor(pointer 的 screenX/Y 是逻辑像素——如
  // macOS 的 "points"——setPosition 要的是物理像素,换算需要这个系数)。
  // 这一步是唯一的 await;此时窗口还没被我们移动过,所以查到的位置就是
  // pointerdown 那一刻的位置,可以放心地用 dragStart(而不是阈值刚越过
  // 那一刻的 screen 坐标)算总位移。
  const beginManualDrag = useCallback(() => {
    const win = getCurrentWindow();
    Promise.all([win.outerPosition(), currentMonitor()])
      .then(([pos, monitor]) => {
        dragOrigin.current = { winX: pos.x, winY: pos.y, scale: monitor?.scaleFactor ?? 1 };
        lastPos.current = { x: pos.x, y: pos.y };
      })
      .catch(() => {});
  }, []);

  // 每帧最多触发一次的 setPosition:pointermove 可能比屏幕刷新率更密集
  // (尤其是高轮询率鼠标/触控板),这里用一个"本帧是否已排期"标记把它们
  // 合并成一次,读最新的 pendingScreen 计算位置——避免每个 move 事件都各发
  // 一次 IPC 造成队列积压、跟手变卡。
  const scheduleMoveFlush = useCallback(() => {
    if (moveRaf.current !== null) return;
    moveRaf.current = requestAnimationFrame(() => {
      moveRaf.current = null;
      const origin = dragOrigin.current;
      const screen = pendingScreen.current;
      const start = dragStart.current;
      if (!origin || !screen || !start) return;
      const dx = (screen.x - start.x) * origin.scale;
      const dy = (screen.y - start.y) * origin.scale;
      applyPosition(getCurrentWindow(), { x: origin.winX + dx, y: origin.winY + dy });
    });
  }, [applyPosition]);

  const handlePointerDown = (e: React.PointerEvent) => {
    // WKWebView 自动播放策略:AudioContext 必须在真实用户手势里恢复,后续
    // recorder:state 回调(非手势上下文)里的提示音才出得了声,见 warmAudio。
    warmAudio();
    // 拖拽中途重新抓球(mid-drag re-grab):立刻停掉正在播放的贴边动画,
    // 不然它会和接下来手动拖拽写的位置打架。新的拖拽从球当前(动画播放
    // 到一半的)位置继续跟手,不会跳回旧目标。
    cancelSnap();
    dragStart.current = { x: e.screenX, y: e.screenY };
    isDragging.current = false;
    dragOrigin.current = null;
    // Capture so move/up keep firing even once the pointer strays outside
    // the 56px orb (window is 88px, so a quick drag can exit it fast) --
    // and, now that we drive the drag ourselves instead of handing off to
    // startDragging(), this capture is what keeps pointermove/pointerup
    // flowing to us for the *entire* gesture, including moments the
    // pointer briefly outruns the window before our next setPosition lands.
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!dragStart.current) return;
    if (!isDragging.current) {
      const dx = e.screenX - dragStart.current.x;
      const dy = e.screenY - dragStart.current.y;
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      isDragging.current = true;
      beginManualDrag();
    }
    pendingScreen.current = { x: e.screenX, y: e.screenY };
    scheduleMoveFlush();
  };

  // Shared cleanup for pointerup and pointercancel. `toggle()` only fires
  // from a genuine pointerup that never crossed the drag threshold --
  // pointercancel (e.g. the OS interrupting the gesture) never toggles, but
  // still snaps a mid-drag ball to an edge instead of leaving it stranded
  // wherever the cancel happened to land.
  const endGesture = (allowToggle: boolean) => {
    const wasDragging = isDragging.current;
    dragStart.current = null;
    isDragging.current = false;
    dragOrigin.current = null;
    pendingScreen.current = null;
    if (moveRaf.current !== null) {
      cancelAnimationFrame(moveRaf.current);
      moveRaf.current = null;
    }
    if (wasDragging) {
      snapToNearestEdge();
    } else if (allowToggle) {
      toggle();
    }
  };

  const handlePointerUp = () => endGesture(true);
  const handlePointerCancel = () => endGesture(false);

  return (
    <div className="ball-root">
      <div
        className={`orb ${mode}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        title={
          shortcutIssue
            ? '有全局快捷键未生效——请到 设置→权限 开启"辅助功能",或用悬浮球开始/结束录音'
            : "点击开始/结束录音,拖动可移动悬浮球"
        }
      >
        {mode === "recording" ? (
          <div className="mini-wave" aria-hidden="true">
            {WAVE_BARS.map((bar, i) => (
              <i key={i} style={{ height: bar.height, animationDelay: bar.delay }} />
            ))}
          </div>
        ) : mode === "error" ? (
          <b>!</b>
        ) : (
          MIC_ICON
        )}
      </div>
    </div>
  );
}
