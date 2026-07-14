import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { currentMonitor, getCurrentWindow, PhysicalPosition } from "@tauri-apps/api/window";
import { cmd, onEvent } from "../lib/ipc";
import { mergeTranscript, tailScrollLeft } from "../lib/tail";
import { stripStopHint } from "../lib/shortcuts";
import { createStripVisibility, isBlankTranscript } from "../lib/stripVisibility";
import "./strip.css";

// 兜底默认值:镜像 Rust `AppConfig::default().shortcut_record`
// (`src-tauri/src/config.rs`)——只在 `get_config` 还没返回的极短窗口内
// 显示,不该发生用户可感知的场景(录音条第一次出现前 IPC 早已 resolve),
// 纯粹是"总要有个初始值"的兜底,不是配置的另一份拷贝。
const DEFAULT_SHORTCUT_RECORD = "CmdOrCtrl+Shift+Space";

// Logical design size of the strip capsule (matches src-tauri/tauri.conf.json
// window "strip": width 620, and the vertical offset from the screen bottom).
const STRIP_WIDTH = 620;
const STRIP_BOTTOM_OFFSET = 140;

// 空识别轻提示:文案 + 停留时长。空转写(hold 轻点空录音 / 没听清)不弹
// 结果面板,改在录音条上短暂显示这条提示后自动回空闲(见下方 asr:result)。
const EMPTY_RESULT_HINT = "没听清,可重录";
const HINT_DURATION_MS = 1800;

// Static heights/delays for the mini waveform bars (purely decorative).
const WAVE_BARS = [
  { height: 8, delay: "0s" },
  { height: 15, delay: "0.15s" },
  { height: 10, delay: "0.3s" },
  { height: 18, delay: "0.1s" },
  { height: 12, delay: "0.45s" },
];

export default function StripWindow() {
  // final:累计已确认全文(asr:final 全量替换);partial:未确认尾部。
  const [final, setFinal] = useState("");
  const [partial, setPartial] = useState("");
  // 真实配置的录音快捷键(见下方 `stripStopHint` 渲染),而不是
  // 硬编码的 "Ctrl+⇧+Space"。
  const [shortcutRecord, setShortcutRecord] = useState(DEFAULT_SHORTCUT_RECORD);
  // 触发方式(toggle/hold)。hold 模式下"结束录音"的正确
  // 操作是**松开按键**——提示文案必须区分,否则会诱导用户松开后再按一次
  // 快捷键,而那实际是开启新录音(见 lib/shortcuts.ts `stripStopHint`)。
  const [triggerMode, setTriggerMode] = useState("toggle");
  // 非空时为 null(录音条走正常录音态);空识别结果时置为提示文案,
  // 录音条切到「提示态」短暂显示后由 flashHint 自动隐藏。
  const [hint, setHint] = useState<string | null>(null);
  // `.text` 容器的 ref——文本变化后把 scrollLeft 钉到尾部
  // (见下面的 useLayoutEffect 与 `lib/tail.ts` 的 `tailScrollLeft`)。
  const textRef = useRef<HTMLDivElement>(null);

  // 读取录音快捷键 + 触发方式的真实值;抽成函数是因为除了 mount 时读一次,
  // 每次录音条即将出现(recorder:state -> "recording")时也要重读——
  // 录音条通常是启动时创建、一直隐藏/显示复用的同一个窗口实例,如果
  // 用户在它隐藏期间去设置页改绑了录音键/切换了触发方式,下一次录音条
  // 出现时必须已经显示新值("so a rebind updates the hint
  // next time the strip appears")。当前后端 `rebind` 命令
  // (`src-tauri/src/shortcuts.rs`)改绑成功后会广播 `settings:changed`
  // 的 `shortcut_record` 字段(下面订阅兜底),但 `set_trigger_mode`
  // 不广播,所以"重新出现时重读"仍是触发方式唯一可靠的同步时机。
  //
  // 返回 Promise:"recording" 分支在 `win.show()` 前
  // await 它,保证窗口露脸那一帧提示已经是新值——否则新值能否赶在显示
  // 前到位取决于 IPC 与定位工作的时序运气(`currentMonitor()` 返回 null
  // 时定位一步都不做、窗口几乎立即 show,最容易输掉这场竞速)。读取失败
  // (catch)也正常 resolve:提示退回上一次的值,不能因为一次读配置失败
  // 卡住录音条不显示。
  const refreshShortcut = (): Promise<void> =>
    cmd
      .getConfig()
      .then((c) => {
        setShortcutRecord(c.shortcut_record);
        setTriggerMode(c.shortcut_trigger_mode);
      })
      .catch(() => {});

  // 录音条可见性统一交给"最新事件胜出"编排器
  // (`lib/stripVisibility.ts`,含单测)。修复前 "recording" 分支先 await
  // 定位/读配置再 show,"idle"/asr:error 的 hide 立刻执行——两类事件相隔
  // 足够近时(hold 轻点、toggle 双击、引擎秒挂),hide 先落地、迟到的
  // show 后落地,录音条在录音早已停止后被永久显示且无法关闭。挂在 ref
  // 上跨渲染复用同一个世代计数器。
  const stripVis = useRef(
    createStripVisibility(getCurrentWindow(), async () => {
      const win = getCurrentWindow();
      // 提示刷新与窗口定位并行,但都必须在 show() 之前完成——用户看到
      // 录音条的第一帧就该是改绑后的新快捷键,不靠 IPC 时序运气。
      const positioned = (async () => {
        const monitor = await currentMonitor();
        if (monitor) {
          const x = Math.round((monitor.size.width - STRIP_WIDTH * monitor.scaleFactor) / 2);
          const y = Math.round(monitor.size.height - STRIP_BOTTOM_OFFSET * monitor.scaleFactor);
          await win.setPosition(new PhysicalPosition(x, y));
        }
      })();
      await Promise.all([refreshShortcut(), positioned]);
    }),
  );

  useEffect(() => {
    refreshShortcut();
    const subs = [
      onEvent<{ text: string }>("asr:partial", (p) => setPartial(p.text)),
      onEvent<{ text: string }>("asr:final", (p) => {
        setFinal(p.text);
        setPartial("");
      }),
      // `set_trigger_mode` 也推 `shortcut_trigger_mode`,让
      // "松开按键结束 / ⌘⇧␣ 结束"提示即时切换,而不必等录音条下次重新出现
      // 时才 refreshShortcut 读到新值。`shortcut_record` 仍按旧路径同步。
      onEvent<{ shortcut_record?: string; shortcut_trigger_mode?: string }>(
        "settings:changed",
        (p) => {
          if (typeof p.shortcut_record === "string") setShortcutRecord(p.shortcut_record);
          if (p.shortcut_trigger_mode === "toggle" || p.shortcut_trigger_mode === "hold") {
            setTriggerMode(p.shortcut_trigger_mode);
          }
        },
      ),
      onEvent<{ state: string }>("recorder:state", (p) => {
        if (p.state === "recording") {
          setFinal("");
          setPartial("");
          setHint(null); // 新录音开始:清掉可能残留的提示态,回到正常录音条
        }
        void stripVis.current.onRecorderState(p.state);
      }),
      onEvent<{ message: string }>("asr:error", () => {
        void stripVis.current.hideNow();
      }),
      // 本段录音的终态结果。非空由 PanelWindow 弹结果面板,录音条不介入
      // (此刻它已随 idle 隐藏);空(轻点空录音 / 没听清)则不弹面板,改在
      // 录音条上短暂提示「没听清,可重录」后自动回空闲。flashHint 复用同一套
      // 世代语义:期间任何新事件都会作废这次提示的显示与自动隐藏,不会盖掉
      // 新录音条,也不留僵尸条(见 lib/stripVisibility.ts)。
      onEvent<{ text: string }>("asr:result", (p) => {
        if (!isBlankTranscript(p.text)) return;
        setHint(EMPTY_RESULT_HINT);
        const schedule = (fn: () => void, ms: number) => window.setTimeout(fn, ms);
        // 提示文案的清空交给 flashHint —— 它在窗口**隐藏完成
        // 后**才回调 setHint(null),且复用世代守卫(被新录音 / 新一次提示超越
        // 则不清空,不会擦掉新提示的文案)。旧实现在此另起一个同为 1800ms 的
        // 独立定时器抢先 setHint(null),会早窗口隐藏一个 show 的 IPC 往返落地,
        // 导致录音条闪回"正在聆听…"直播态再隐藏(结尾闪帧)。
        void stripVis.current.flashHint(schedule, HINT_DURATION_MS, () => setHint(null));
      }),
    ];
    return () => {
      subs.forEach((s) => s.then((un) => un()));
    };
  }, []);

  const text = mergeTranscript(final, partial);

  // 尾部跟随:每次显示的文本变化后,把 `.text` 的 scrollLeft 钉
  // 到 `tailScrollLeft()` 算出的位置,让最新说的话(尾部)始终贴着容器
  // 右边缘可见、旧文字从左侧滚出视口——用 useLayoutEffect(而不是
  // useEffect)在浏览器绘制前同步纠正,不会先闪一帧"头部可见"再跳过去。
  //
  // 这里每个 asr:partial 帧都读一次 scrollWidth/clientWidth(强制 layout)
  // 是有意为之且开销有界的:录音条是一个只有单行文本的 620×64 小窗口,
  // 一次布局微不足道,且 partial 事件的到达频率(语音识别帧)远低于刷新率。
  useLayoutEffect(() => {
    const el = textRef.current;
    if (!el) return;
    const offset = tailScrollLeft(el.scrollWidth, el.clientWidth);
    el.scrollLeft = offset;
    // 左侧有内容被裁掉时给 `.text` 挂上 .clipped(左缘渐隐 mask,见
    // strip.css)——提示"前面还有内容"。直接操作 classList 而不是走 React
    // state:几何
    // 信息本来就只在这个 effect 里产生,绕一圈 state 只是多一次渲染;
    // React 对常量 className 属性不做 diff 补丁,不会把这个类冲掉。
    el.classList.toggle("clipped", offset > 0);
  }, [text]);

  // 提示态:空识别结果时录音条只居中显示一条轻提示,不带录音圆点/波形/
  // 结束按钮(那些是录音进行态的部件,此刻录音早已停止)。样式走行内(strip.css
  // 不在本次改动范围),复用 .strip-root 的深色胶囊底与圆角。
  if (hint) {
    return (
      <div className="strip-root">
        <span
          style={{
            flex: 1,
            textAlign: "center",
            fontSize: 13,
            color: "#edebe4",
            whiteSpace: "nowrap",
          }}
        >
          {hint}
        </span>
      </div>
    );
  }

  return (
    <div className="strip-root">
      <span className="dot" />
      <div className="wave" aria-hidden="true">
        {WAVE_BARS.map((bar, i) => (
          <i key={i} style={{ height: bar.height, animationDelay: bar.delay }} />
        ))}
      </div>
      <div className="text" ref={textRef}>
        <span>{text || "正在聆听…"}</span>
      </div>
      <b className="caret">▍</b>
      <span className="kbd">{stripStopHint(triggerMode, shortcutRecord)}</span>
      {/* stop_recording 在录音机已是 Idle 时返回 Err 且不再
          广播任何 recorder:state——若录音条因任何原因停留在陈旧的可见状态,
          这里必须能自行退场(hideNow 同时压制在途 show),不能留一个任何
          操作都关不掉的僵尸条。 */}
      <button
        className="stop-btn"
        onClick={() => cmd.stopRecording().catch(() => stripVis.current.hideNow())}
      >
        结束
      </button>
    </div>
  );
}
