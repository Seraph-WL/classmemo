import { convertFileSrc } from "@tauri-apps/api/core";
import { join } from "@tauri-apps/api/path";
import { cmd, onEvent } from "./ipc";

/**
 * 提示音效:录音开始/结束、快记保存成功各播放一个短促的 WebAudio 合成音
 * ("嘟"),而不是 rodio + bundled mp3 方案——选择理由见
 * `windows/main/settings/GeneralTab.tsx` 顶部文档注释(session.rs 文件边界
 * 限制,前端合成音不需要新依赖/不需要 resource_dir 打包)。
 *
 * 开始/结束只从 `BallWindow` 挂载一次(`initRecordingSoundCues`),不在
 * `StripWindow` 重复挂载:录音进行时 ball 和 strip 两个窗口同时可见(见
 * `PanelWindow.tsx` 的 hideBall/showBall 协调逻辑——面板隐藏、ball 显示、
 * strip 也显示),如果两边都订阅 `recorder:state` 播放,会在同一次状态切换
 * 里听到两次提示音。ball 窗口即使被 `show_ball=false` 隐藏,其 webview 仍在
 * 运行、事件监听仍然生效(`hide()` 不等于销毁窗口),所以提示音不受"显示
 * 悬浮球"开关影响,只受这里的 `play_sounds` 配置项影响。
 *
 * 保存成功音效只在 `PanelWindow` 的快记确认保存(`ConfirmCards` 点"保存"→
 * `confirmRecords` 成功)那一刻播放——这是"保存成功"最自然、唯一的落点,
 * 不挂到其它设置保存等高频操作上,避免提示音变成噪音。`PanelWindow` 是
 * 独立的 webview,`sound.ts` 的模块级状态(`playSounds`/`configPrimed`)不与
 * `BallWindow` 共享,因此它需要自己调一次 `primeSoundSettings()` 补齐配置,
 * 而不必(也不应)重复订阅 `recorder:state`。
 *
 * 自定义提示音效:`custom_sound_file` 非空时,`GeneralTab`
 * 已经把选中的 wav/mp3 拷贝进 `<config_dir>/sounds/`;这里经
 * `@tauri-apps/api/path` 的 `join()` 拼出完整路径,再用
 * `@tauri-apps/api/core` 的 `convertFileSrc()` 转成 `asset://` URL 交给一个
 * `HTMLAudioElement` 播放(`tauri.conf.json` 的 `assetProtocol.scope` 已经
 * 把 `$APPCONFIG/sounds/*` 加进白名单)。开始/结束共用同一个自定义音效文件
 * (config 只存一个文件名,不像内置合成音区分两种音调);保存成功音效不接
 * 自定义文件,始终是内置合成音。任何一步失败——路径解析失败、文件加载
 * 失败、`play()` 被浏览器策略拒绝——都必须回退到内置合成音,绝不能安静地
 * "什么声音都不播"。
 */

let playSounds = true;
let configPrimed = false;
/** 当前自定义提示音效的 `HTMLAudioElement`;`custom_sound_file` 为空或路径
 * 解析失败时为 `null`,此时一律回退内置合成音。 */
let customAudio: HTMLAudioElement | null = null;

/** 把 `custom_sound_file`(仅文件名)解析成可播放的 `asset://` URL。
 * `getDataPaths()` 拿到的 `config_dir` 与 Rust `set_custom_sound` 落盘目录
 * (`<config_dir>/sounds/`)是同一份路径来源,不会漂移。导出(而非模块私有)
 * 只是为了让 `sound.test.ts` 能直接单测这条路径解析逻辑(含 `getDataPaths`/
 * `join` 失败时回退 `null` 的分支),模块内部仍按原样从 `applyCustomSoundFile`
 * 调用,不改变任何运行时行为。 */
export async function resolveCustomSoundUrl(filename: string): Promise<string | null> {
  if (!filename) return null;
  try {
    const { config_dir } = await cmd.getDataPaths();
    const fullPath = await join(config_dir, "sounds", filename);
    return convertFileSrc(fullPath);
  } catch {
    return null;
  }
}

function applyCustomSoundFile(filename: string) {
  if (!filename) {
    customAudio = null;
    return;
  }
  resolveCustomSoundUrl(filename)
    .then((url) => {
      customAudio = url ? new Audio(url) : null;
    })
    .catch(() => {
      customAudio = null;
    });
}

function primeConfig() {
  if (configPrimed) return;
  configPrimed = true;
  cmd
    .getConfig()
    .then((c) => {
      playSounds = c.play_sounds;
      applyCustomSoundFile(c.custom_sound_file);
    })
    .catch(() => {});
  onEvent<{ play_sounds?: boolean; custom_sound_file?: string }>("settings:changed", (p) => {
    if (typeof p.play_sounds === "boolean") playSounds = p.play_sounds;
    if (typeof p.custom_sound_file === "string") applyCustomSoundFile(p.custom_sound_file);
  }).catch(() => {});
}

let audioCtx: AudioContext | null = null;

function getAudioCtx(): AudioContext | null {
  if (typeof AudioContext === "undefined") return null;
  if (!audioCtx) audioCtx = new AudioContext();
  // WKWebView(macOS Tauri 的 webview)套用 Safari 的自动播放策略:没有用户
  // 手势背书的 AudioContext 会以 "suspended" 状态创建,且不会自己恢复——
  // 若不显式 resume,后续所有 beep 都是无声空转。resume() 返回 Promise,
  // 这里不 await:本次 beep 若因仍在恢复中而丢失,下一次状态切换的提示音
  // 会正常发声(配合 warmAudio 的手势预热,实际很难走到丢失分支)。
  if (audioCtx.state === "suspended") void audioCtx.resume();
  return audioCtx;
}

/**
 * 在真实用户手势里预热 AudioContext。WKWebView 的自动播放策略要求音频上下文
 * 由用户手势创建/恢复,否则一直卡在 "suspended";而 `recorder:state` 事件
 * 回调不是手势上下文,在那里 resume 可能被策略拒绝。`BallWindow` 的
 * pointerdown(点击/拖拽判定入口)是天然的手势钩子——首次按下悬浮球时调用
 * 一次,之后事件回调里的 beep 就能直接出声。幂等,重复调用无害。
 */
export function warmAudio() {
  void getAudioCtx();
}

// 极短的正弦波"嘟"声:指数包络避免 click 噪声,开始音调更高/更短(提神),
// 结束音调更低/略长(收尾感)。
function beep(freqHz: number, durationMs: number) {
  const c = getAudioCtx();
  if (!c) return;
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = "sine";
  osc.frequency.value = freqHz;
  gain.gain.setValueAtTime(0.0001, c.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.18, c.currentTime + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + durationMs / 1000);
  osc.connect(gain);
  gain.connect(c.destination);
  osc.start();
  osc.stop(c.currentTime + durationMs / 1000 + 0.02);
}

/**
 * 给不需要开始/结束提示音、只需要"保存成功"提示音的窗口(目前是
 * `PanelWindow`)按需接线:补齐 `play_sounds` 配置读取/同步,但不订阅
 * `recorder:state`——那是 `initRecordingSoundCues` 的职责,两边都订阅会在
 * 同一次状态切换里造成双响。`sound.ts` 的模块级状态不跨 webview 共享(每个
 * 窗口是独立的 JS 运行时),所以每个要播放这里任何一种提示音的窗口都必须
 * 自己调一次某个 prime 函数。
 */
export function primeSoundSettings() {
  primeConfig();
}

// 保存成功提示音:两个音高上行的短音("叮-铃"),与开始/结束提示音的单音
// "嘟"在音色上明显区分,收尾是上扬而不是持平/下沉,呼应"成功"的语义。用
// 全局 `setTimeout`(而非 `window.setTimeout`)——本文件的 vitest 用例跑在
// 无 `window` 的 node 环境里,全局函数两边都能用,行为不变。
function beepSaveSuccess() {
  beep(660, 70);
  setTimeout(() => beep(990, 90), 70);
}

/**
 * 快记确认保存成功时调用一次。只受 `play_sounds` 配置门控,规则与开始/
 * 结束提示音一致。防御性地兜底调一次 `primeConfig()`(幂等,`configPrimed`
 * 已置位则直接返回)——即使调用方忘记先调 `primeSoundSettings()`,也不会
 * 永远读到模块级默认值 `true`。不接自定义音效文件——保存成功音效始终是
 * 这里的内置合成音。
 */
export function playSaveSuccessSound() {
  primeConfig();
  if (!playSounds) return;
  beepSaveSuccess();
}

/**
 * 在 `BallWindow` 挂载时调用一次:补齐 `play_sounds`/`custom_sound_file`
 * 配置读取/同步,并订阅 `recorder:state` 在开始/结束时播放提示音。返回值和
 * 其余 `onEvent` 调用一样是 `Promise<UnlistenFn>`,拼进同一个 `subs` 数组
 * 即可复用现有的卸载清理逻辑。
 *
 * 优先播 `custom_sound_file`(若已设置),加载/播放失败一律回退内置合成音
 * ——`beep()` 只依赖已经预热过的 `AudioContext`,不会连带失败,是可靠的
 * 兜底,保证录音开始/结束永远有提示音(而不是自定义音效坏掉后静默无声)。
 */
export function initRecordingSoundCues() {
  primeConfig();
  return onEvent<{ state: string }>("recorder:state", (p) => {
    if (!playSounds) return;
    const fallbackBeep = () => {
      if (p.state === "recording") {
        beep(880, 90);
      } else {
        beep(520, 130);
      }
    };
    if (customAudio) {
      try {
        customAudio.currentTime = 0;
        const playResult = customAudio.play();
        if (playResult && typeof playResult.catch === "function") {
          playResult.catch(fallbackBeep);
        }
      } catch {
        fallbackBeep();
      }
      return;
    }
    fallbackBeep();
  });
}
