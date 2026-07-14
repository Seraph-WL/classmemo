/**
 * 录音条(StripWindow)可见性编排器。
 *
 * ## 为什么需要它(实机复现的竞态)
 *
 * 录音条对 `recorder:state` 的旧处理方式是:`recording` 分支先 await
 * 定位(`currentMonitor` + `setPosition`)与快捷键提示刷新(`get_config`)
 * 两次 IPC,再 `win.show()`;`idle` 分支则立刻 `win.hide()`。两类事件相隔
 * 足够近时(hold 触发方式下快捷键轻点 = Pressed 开始 + Released 停止,
 * `recording`/`idle` 同一秒内先后广播;toggle 双击、引擎秒挂同理),
 * `idle` 的 hide 会赶在 `recording` 分支还没 await 完就执行——hide 先
 * 落地、**迟到的 show 后落地**,录音条在录音早已停止后被显示出来并永久
 * 卡死:结束按钮按下时录音机已是 Idle(`stop_recording` 返回 Err、不再
 * 广播任何事件),快捷键每次轻点又复现同一竞态,两条"关闭"路径全部
 * 失效。
 *
 * ## 语义:最新事件胜出(latest-wins)
 *
 * 每个可能改变可见性的输入(`recorder:state` 任意取值、`asr:error`、
 * 结束按钮兜底)都会把世代号 +1;`recording` 分支在异步准备工作完成后、
 * 真正 show 之前复核世代号,**只有仍是最新事件时才允许 show**——被超越
 * 的在途 show 一律丢弃。hide 无异步前置,天然即时,无需守卫。
 *
 * 与 Rust 侧 `session.rs` 的会话世代(`Session::generation`,丢弃上一段
 * 录音的迟到 ASR 事件)是同一思想在前端窗口编排层的应用。
 *
 * 纯逻辑、不 import 任何 Tauri API——`StripWindowLike`/`prepareShow` 由
 * 调用方注入,单测见 `stripVisibility.test.ts`。
 */

/** 编排器需要的最小窗口接口(生产环境即 Tauri `Window` 的 show/hide)。 */
export type StripWindowLike = {
  show(): Promise<void>;
  hide(): Promise<void>;
};

/**
 * 判定纯逻辑:一次识别的最终转写是否「空」(无可确认的内容)。
 *
 * 语义与后端 `asr:final`「累计已确认全文,全量替换」一致——`asr:result`
 * 携带的就是本段录音的终态全文。这里用「去掉首尾空白后为空串」作为唯一
 * 判据(含纯空白/换行的结果同样视为空):
 * - hold 模式轻点(按下即松开 ≈ 0 秒音频)→ 引擎产出空转写;
 * - 任何模式下引擎没听清 / 只采到静音 → 空转写。
 *
 * 空结果没有任何可供用户「确认/修改」的内容,弹结果面板无意义(反而突兀);
 * 调用方据此改为一条轻提示后回空闲。刻意**不**把「纯标点」也算空:单个
 * 标点也可能是用户真实想要的(如仅说了一个字被识别成词),从严只挡纯空白,
 * 避免误吞合法的极短结果。
 */
export function isBlankTranscript(text: string | null | undefined): boolean {
  return (text ?? "").trim().length === 0;
}

/**
 * @param win 录音条窗口(或测试替身)。
 * @param prepareShow show 之前的异步准备工作(定位到屏幕底部居中 + 重读
 *   快捷键提示)。**失败不阻断显示**:定位/读配置哪怕全挂,录音条也必须
 *   出现——用户正在录音,一个位置略偏/提示略旧的录音条远好过静默缺席。
 */
export function createStripVisibility(win: StripWindowLike, prepareShow: () => Promise<void>) {
  let epoch = 0;
  const hideNow = async (): Promise<void> => {
    ++epoch; // 压制一切在途 show
    await win.hide();
  };
  return {
    /** `recorder:state` 事件入口。 */
    async onRecorderState(state: string): Promise<void> {
      const token = ++epoch;
      if (state === "recording") {
        await prepareShow().catch(() => {});
        if (token !== epoch) return; // 期间已有更新事件,这次 show 已过期
        await win.show();
        // 上面那次复查只挡住了"await prepareShow 期间"到达的更新
        // 事件——`win.show()` 自己也是一次 IPC 往返,这段 await 期间同样
        // 可能有更新的 hide/idle(或 hideNow)到达并把 epoch 推进,而当时
        // show() 还没落地,拦不住它。留到这里再复查一次:一旦发现 show()
        // 落地时 epoch 已经不是当初拿到的 token,说明这次显示已经过期,
        // 必须立即补一次 hide 让窗口状态追上最新事件,不留一个"用户其实已
        // 停止录音,条却因迟到的 show 冒出来"的短暂僵尸窗口。
        if (token !== epoch) {
          await win.hide();
        }
      } else {
        await win.hide();
      }
    },
    /**
     * 立即隐藏并使一切在途 show 失效。两个调用方:`asr:error` 监听(引擎
     * 报错时录音条退场),以及结束按钮的 `stop_recording` 失败兜底(录音机
     * 已是 Idle 时后端不会再广播 `recorder:state`,录音条必须能自行退场,
     * 不能留下一个任何操作都关不掉的僵尸条)。
     */
    hideNow,
    /**
     * 空识别轻提示:把录音条以「提示态」短暂显示,`delayMs` 后自动隐藏。
     * 沿用同一套「最新事件胜出」世代语义——`token` 取当前 epoch,期间任何
     * 更新事件(新一段 `recording`、`hideNow`、又一次 `flashHint`)推进
     * epoch 都会:① 作废在途的 show(prepareShow / show 落地后复查 token);
     * ② 作废这次提示的自动隐藏(定时器回调里复查 token),使自动隐藏绝不
     * 会误关一条已被新录音接管的录音条。定时器经 `schedule` 注入(生产传
     * `setTimeout`),便于单测用假时钟精确驱动。
     *
     * @param schedule 定时器注入点(生产 = `(fn, ms) => window.setTimeout(fn, ms)`)。
     * @param delayMs  提示停留时长(到点自动隐藏)。
     * @param onHidden 可选:提示**隐藏完成后**的回调(生产 = `() => setHint(null)`)。
     *   见下方时序说明——必须在 `win.hide()` 落地之后、且世代未被超越时才触发。
     */
    async flashHint(
      schedule: (fn: () => void, ms: number) => void,
      delayMs: number,
      onHidden?: () => void,
    ): Promise<void> {
      const token = ++epoch;
      await prepareShow().catch(() => {});
      if (token !== epoch) return; // 期间已被更新事件超越,这次提示作废
      await win.show();
      if (token !== epoch) {
        // show() 的 IPC 往返途中被超越(同 onRecorderState 处的补丁):补一次 hide。
        await win.hide();
        return;
      }
      schedule(() => {
        // 仍是本次提示才自动隐藏;被新事件接管(epoch 已变)则交给对方,不越权。
        if (token !== epoch) return;
        // 提示到点后**先隐藏窗口、隐藏完成后再清空提示文案**
        // (`onHidden` → StripWindow 的 `setHint(null)`)。顺序是关键:旧实现
        // 由 StripWindow 侧另起一个同为 1800ms 的独立定时器抢先 setHint(null),
        // 它比本处的 hide 早一个 show 的 IPC 往返(D ms)落地——那段时间窗口
        // 仍可见但 hint 已空,录音条会闪回"正在聆听…"直播态(圆点/波形/结束
        // 按钮)再隐藏。把清空并入 hide 之后:窗口此刻确已隐藏,清空不可能
        // 造成任何可见帧。`hideEpoch` 复用同一套世代守卫——隐藏期间若被新一段
        // recording / 新一次 flashHint 超越(epoch 再次前进,窗口可能已显示
        // 新提示),本次清空作废,绝不擦掉别人的新提示文案(等价 hideNow 的
        // `++epoch` 压制在途 show)。
        const hideEpoch = ++epoch;
        void win.hide().then(() => {
          if (hideEpoch === epoch) onHidden?.();
        });
      }, delayMs);
    },
  };
}
