import { useEffect, useRef, useState } from "react";
import { disable as autostartDisable, enable as autostartEnable, isEnabled as autostartIsEnabled } from "@tauri-apps/plugin-autostart";
import { getVersion } from "@tauri-apps/api/app";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { open as openFileDialog } from "@tauri-apps/plugin-dialog";
import { openPath, openUrl } from "@tauri-apps/plugin-opener";
import { check as checkUpdate } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { cmd } from "../../../lib/ipc";
import { buildFeedbackFormUrl } from "../../../lib/feedback";
import Select from "../../../components/Select";

/**
 * 通用设置:pixel-copy 自设计原型
 * (`.sec-label`/`.grp`/`.row`/`.rw-main`/`.rw-lb`/`.rw-ds`/`.sw` 这套类挪进了
 * `main.css`,和 AsrTab 一样不再重复渲染 `设置 → 通用` 标题——`SettingsPage`
 * 的 `<h2>设置</h2>` + tab 按钮已经承担了这个角色)。
 *
 * "关闭主窗口时"现在是真实下拉框(最小化到托盘 / 直接退出),
 * 由 `save_close_behavior` 命令写入,`lib.rs` 的 `on_window_event` 每次触发
 * `CloseRequested` 都重新读取当前值决定分支——早期版本这里曾因为"直接退出"
 * 分支尚未实现而临时改成固定文案的静态展示(见历史 commit),后来
 * 把两端都补齐了。
 *
 * 与设计稿的两处刻意差异:
 * - "外观"(浅色/深色/跟随系统)已经在 `Shell.tsx` 顶部工具条实现
 *   (复用同一份 `theme`/`theme:changed`),本页不重复放一份,
 *   避免两处入口的本地 state 不同步。
 * - "提示音效"的描述文案已经补上设计稿里的"、保存成功时"——录音开始/
 *   结束、快记保存成功三个音效挂载点都已实现,详见 `src/lib/sound.ts`
 *   顶部文档注释。
 *
 * 提示音效的播放方式:
 * 提示音播放的自然挂载点是 Rust 侧的录音生命周期,本项目的录音开始/结束
 * 在 `src-tauri/src/session.rs`,而本任务的文件边界明确禁止改动
 * `asr/`/`session.rs`/`models.rs`。因此提示音效改在前端实现:仅
 * `BallWindow` 接开始/结束两个音效(避免与录音条 StripWindow 双响,
 * rationale 见 `src/lib/sound.ts`),在其 `recorder:state` 监听上叠加"读一次
 * `play_sounds` 初值 + 订阅本页 `save_general_settings` 触发的
 * `settings:changed` 事件保持同步",就能在不碰 `session.rs` 的前提下于
 * 开始/结束时机播放提示音。保存成功音效挂在 `PanelWindow` 的快记确认保存
 * 成功那一刻(独立 webview,同样经 `sound.ts` 的 `play_sounds` 门控,不
 * 重复订阅 `recorder:state`)。音效素材统一用极短的 WebAudio 振荡器合成
 * (而不是打包 mp3 素材)——因为 mp3 资源在本项目里没有 Rust 侧 rodio
 * 播放链路可挂,前端播放本地合成音不需要新依赖、不需要把文件打进
 * `tauri.conf.json` 的 `bundle.resources`,是当前文件边界下最小的实现。
 *
 * 自定义提示音效:「选择文件」经 `@tauri-apps/plugin-dialog`
 * 的原生文件选择器(过滤 wav/mp3)拿到绝对路径,交给 `set_custom_sound`
 * 命令——Rust 侧校验扩展名 + 体积(≤1MB)后拷贝进 `<config_dir>/sounds/`,
 * 只在 config 里存文件名。`sound.ts` 播放时才拼出完整路径(经
 * `convertFileSrc` + asset protocol),这里只负责选择/清除 + 展示当前文件名,
 * 不做任何本地播放预览。
 *
 * 「模型下载」一节:官方/国内镜像/自定义前缀
 * 三选一,经 save_download_source 写入,只影响下一次发起的下载(models.rs
 * 的 rewrite_url 在 download_model/retry_vad_download 命令入口处按当前设置
 * 改写 URL,进行中的下载不受影响)。切到「自定义」时才展示前缀输入框,
 * 防抖保存做法与 LlmTab.tsx 的 Base URL 输入一致。
 *
 * 「帮助与反馈」一节(把"反馈并附日志"的落地方式重新做了一遍):
 * 主入口是飞书多维表格表单
 * (零凭据、结构化、支持附件)
 * ——"快速反馈"直接打开表单(应用版本/操作系统/当前引擎经 URL 预填,拼接
 * 逻辑在纯函数 `lib/feedback.ts` 里,vitest 覆盖编码正确性);"反馈并附
 * 日志"先调 `bundle_logs`(把 `logs/` 目录 + 不含密钥的 manifest 打成 zip
 * 落盘到 `<config_dir>/feedback/`,Rust 侧顺手在 Finder/资源管理器里选中
 * 作为定位手段),成功后同样打开预填表单,并展示一张**不会自动消失**的
 * 提示卡片:说明日志包已生成、完整路径是什么、已在 Finder/资源管理器中
 * 选中,引导用户把它拖进(或用表单自带的"上传"按钮选择)表单「附件(日志/
 * 截图)」栏,附一个"打开所在文件夹"按钮(路径从 `bundle_logs` 返回的
 * `zip_path` 现取父目录,不新增 IPC 命令)方便随时再次定位。
 *
 * 之前这里还额外把 zip 以**文件对象**写入系统剪贴板,提示
 * 文案是"已复制,直接粘贴即可"——用户真机复现"根本没粘进去":浏览器的
 * web 表单文件选择控件不接受系统剪贴板里的文件对象(能粘贴的是 Clipboard
 * API 写入的图片/文本,和"文件"是两回事),这条路线架构上就走不通,且
 * 前端的"已复制"提示本身是失真的。把整段剪贴板写入连同前端的"粘贴"
 * 文案一起去掉,改为如实、可靠的"reveal + 完整路径 + 手动拖拽/上传"——
 * 全自动上传本来就被用户否决过(客户端埋凭据=拆包即泄露),这一步始终
 * 需要用户手动完成一次拖拽/上传,不必再假装还有一条
 * "自动粘贴"的捷径。次要行是打开日志目录(`get_data_paths` 新增的 `logs_dir`
 * 字段,同 DataTab.tsx 的 `openPath` 用法)。
 */
/**
 * 从 `bundle_logs` 返回的绝对路径里取出父目录,给"打开所在文件夹"按钮用
 * (不新增一个只为这一个用途存在的 IPC 命令/`DataPathsDto` 字段)。兼容
 * macOS `/` 与 Windows `\` 两种分隔符——`zip_path` 是 Rust
 * `PathBuf::to_string_lossy()` 的产出,不同平台天然带对应平台的分隔符,
 * 不能假设只会看到 `/`。纯字符串处理,不碰文件系统。
 */
function dirnameOf(path: string): string {
  const idx = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return idx === -1 ? path : path.slice(0, idx);
}

export default function GeneralTab() {
  const [autostart, setAutostart] = useState(false);
  const [playSounds, setPlaySounds] = useState(true);
  const [showBall, setShowBall] = useState(true);
  const [version, setVersion] = useState("");
  const [downloadSource, setDownloadSource] = useState("official");
  const [mirrorPrefix, setMirrorPrefix] = useState("");
  const [closeBehavior, setCloseBehavior] = useState("tray");
  const [customSoundFile, setCustomSoundFile] = useState("");
  const [soundError, setSoundError] = useState("");
  const [logsDir, setLogsDir] = useState("");
  const [feedbackBusy, setFeedbackBusy] = useState(false);
  // 「反馈并附日志」成功后的持久提示(不设自动消失定时器——明确要求
  // "PERSISTENT, clear message",用户手动再次操作/离开设置页之前应始终
  // 可见)。`zipDir` 从 `zipPath` 现取父目录,驱动"打开所在文件夹"按钮。
  const [feedbackResult, setFeedbackResult] = useState<{
    zipPath: string;
    zipDir: string;
    managerLabel: string;
  } | null>(null);
  const [feedbackError, setFeedbackError] = useState("");
  // 应用内自动更新:检查中/结果文案 + 忙态。check() 命中 GitHub Release
  // 的 latest.json,有新版则下载(经更新签名校验)、安装、重启。
  const [updBusy, setUpdBusy] = useState(false);
  const [updMsg, setUpdMsg] = useState("");
  const prefixSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleCheckUpdate = async () => {
    setUpdBusy(true);
    setUpdMsg("检查中…");
    try {
      const update = await checkUpdate();
      if (update) {
        setUpdMsg(`发现新版本 v${update.version},下载并安装中…`);
        await update.downloadAndInstall();
        setUpdMsg("已安装,正在重启…");
        await relaunch();
      } else {
        setUpdMsg("已是最新版本");
      }
    } catch (e) {
      setUpdMsg(`检查更新失败:${String(e)}`);
    } finally {
      setUpdBusy(false);
    }
  };

  useEffect(() => {
    cmd.getConfig().then((c) => {
      setPlaySounds(c.play_sounds);
      setShowBall(c.show_ball);
      setDownloadSource(c.download_source);
      setMirrorPrefix(c.download_mirror_prefix);
      setCloseBehavior(c.close_behavior);
      setCustomSoundFile(c.custom_sound_file);
    });
    cmd
      .getDataPaths()
      .then((p) => setLogsDir(p.logs_dir))
      .catch(() => {});
    // 真实状态:登录项由系统管理,不能只信本地 state——每次挂载都问一遍
    // 插件的 isEnabled(),用户可能在系统设置里手动关掉过。
    autostartIsEnabled()
      .then(setAutostart)
      .catch(() => {});
    getVersion()
      .then(setVersion)
      .catch(() => {});
  }, []);

  // 版本(app handle)/操作系统(std,`get_os_name` 命令)/当前引擎(config)
  // 三个值都现取——三者都可能在设置页停留期间悄悄变化(切换引擎/系统升级
  // 之类的场景概率虽低,但"反馈里写的引擎跟用户点按钮那一刻实际用的引擎
  // 不一致"完全没必要冒这个险),不缓存进 state 保持同步的心智负担。
  // 同时返回预填好的表单 URL 与 `os`——`os` 既拼进 URL、又给"反馈并附日志"
  // 的文件管理器名称(访达/资源管理器)复用,`get_os_name` 只调一次
  // (此前 handleFeedbackWithLogs 既直接调 getOsName 又调
  // buildPrefillUrl(内部也调一次),重复,这里让 buildPrefillUrl 独占来源)。
  const buildPrefillUrl = async (): Promise<{ url: string; os: string }> => {
    const [cfg, os] = await Promise.all([cmd.getConfig(), cmd.getOsName()]);
    return {
      url: buildFeedbackFormUrl({
        version: version || "unknown",
        os,
        engine: cfg.asr_engine,
      }),
      os,
    };
  };

  const handleQuickFeedback = async () => {
    setFeedbackError("");
    try {
      const { url } = await buildPrefillUrl();
      await openUrl(url);
    } catch (err) {
      setFeedbackError(`打开反馈表单失败:${String(err)}`);
    }
  };

  const handleFeedbackWithLogs = async () => {
    setFeedbackError("");
    setFeedbackResult(null);
    setFeedbackBusy(true);
    try {
      const [{ zip_path }, { url, os }] = await Promise.all([cmd.bundleLogs(), buildPrefillUrl()]);
      await openUrl(url);
      setFeedbackResult({
        zipPath: zip_path,
        zipDir: dirnameOf(zip_path),
        managerLabel: os === "macOS" ? "访达" : os === "Windows" ? "资源管理器" : "文件管理器",
      });
    } catch (err) {
      setFeedbackError(`打包日志失败:${String(err)}`);
    } finally {
      setFeedbackBusy(false);
    }
  };

  /** 「打开所在文件夹」:反馈提示卡片里的按钮,复用 `openPath`(同
   * `handleOpenLogDir`),不新增 IPC 命令——目标目录从上一次 `bundle_logs`
   * 返回的 `zip_path` 现取父目录(`feedbackResult.zipDir`)。 */
  const handleOpenFeedbackDir = async () => {
    if (!feedbackResult) return;
    try {
      await openPath(feedbackResult.zipDir);
    } catch (err) {
      setFeedbackError(`打开失败:${String(err)}`);
    }
  };

  const handleOpenLogDir = async () => {
    if (!logsDir) return;
    try {
      await openPath(logsDir);
    } catch (err) {
      setFeedbackError(`打开失败,日志目录可能还不存在:${String(err)}`);
    }
  };

  const handleAutostartToggle = async () => {
    try {
      if (autostart) {
        await autostartDisable();
      } else {
        await autostartEnable();
      }
    } catch {
      // 失败(权限/平台限制)时不假装成功——下面重新读取真实状态即可,
      // 开关会自己弹回失败前的状态。
    }
    autostartIsEnabled()
      .then(setAutostart)
      .catch(() => {});
  };

  const handlePlaySoundsToggle = () => {
    const next = !playSounds;
    setPlaySounds(next);
    cmd.saveGeneralSettings(next, showBall).catch(() => {});
  };

  const handleShowBallToggle = () => {
    const next = !showBall;
    setShowBall(next);
    // 立即生效,不等 save_general_settings 的后端往返(和 Shell.tsx 的主题
    // 三档切换同一个套路)。
    WebviewWindow.getByLabel("ball")
      .then((ball) => (next ? ball?.show() : ball?.hide()))
      .catch(() => {});
    cmd.saveGeneralSettings(playSounds, next).catch(() => {});
  };

  const handleDownloadSourceChange = (next: string) => {
    setDownloadSource(next);
    // 切换来源立即保存(同 LlmTab 服务商切换),不走防抖——只有下面的前缀
    // 输入框需要防抖,避免每敲一个字符都触发一次保存。
    if (prefixSaveTimer.current) {
      clearTimeout(prefixSaveTimer.current);
      prefixSaveTimer.current = null;
    }
    cmd.saveDownloadSource(next, mirrorPrefix).catch(() => {});
  };

  const handleMirrorPrefixChange = (next: string) => {
    setMirrorPrefix(next);
    if (prefixSaveTimer.current) clearTimeout(prefixSaveTimer.current);
    prefixSaveTimer.current = setTimeout(() => {
      cmd.saveDownloadSource(downloadSource, next).catch(() => {});
    }, 350);
  };

  const handleCloseBehaviorChange = (next: string) => {
    setCloseBehavior(next);
    cmd.saveCloseBehavior(next).catch(() => {
      // 失败时不强行弹回旧值——下拉框保持用户刚选的展示,重新打开设置页会
      // 用真实的落盘值刷新(与本页其它下拉/开关失败时的处理一致,均不在这
      // 里做乐观回滚)。
    });
  };

  const handleChooseSoundFile = async () => {
    setSoundError("");
    let path: string | null;
    try {
      path = await openFileDialog({
        multiple: false,
        filters: [{ name: "音频文件", extensions: ["wav", "mp3"] }],
      });
    } catch {
      return;
    }
    if (!path) return; // 用户取消选择。
    try {
      await cmd.setCustomSound(path);
      const c = await cmd.getConfig();
      setCustomSoundFile(c.custom_sound_file);
    } catch (err) {
      // 校验失败(格式不支持/超过 1MB)——原样展示 Rust 侧的中文错误信息,
      // 当前自定义音效(若有)保持不变。
      setSoundError(String(err));
    }
  };

  const handleClearSound = async () => {
    setSoundError("");
    try {
      await cmd.clearCustomSound();
      setCustomSoundFile("");
    } catch (err) {
      setSoundError(String(err));
    }
  };

  return (
    <div>
      <div className="sec-label" style={{ marginTop: 0 }}>
        启动与常驻
      </div>
      <div className="grp">
        <div className="row">
          <div className="rw-main">
            <div className="rw-lb">开机自启动</div>
            <div className="rw-ds">登录后自动在后台运行,悬浮球常驻屏幕边缘</div>
          </div>
          <button
            type="button"
            className={`sw${autostart ? " on" : ""}`}
            onClick={handleAutostartToggle}
            aria-pressed={autostart}
            aria-label="开机自启动"
          />
        </div>
        <div className="row">
          <div className="rw-main">
            <div className="rw-lb">显示悬浮球</div>
            <div className="rw-ds">关闭后仍可用快捷键随时记录</div>
          </div>
          <button
            type="button"
            className={`sw${showBall ? " on" : ""}`}
            onClick={handleShowBallToggle}
            aria-pressed={showBall}
            aria-label="显示悬浮球"
          />
        </div>
        <div className="row">
          <div className="rw-main">
            <div className="rw-lb">关闭主窗口时</div>
            <div className="rw-ds">收进托盘可保证待办提醒照常送达</div>
          </div>
          <Select
            style={{ width: "auto" }}
            ariaLabel="关闭主窗口时"
            value={closeBehavior}
            onChange={handleCloseBehaviorChange}
            options={[
              { value: "tray", label: "最小化到托盘" },
              { value: "quit", label: "直接退出" },
            ]}
          />
        </div>
      </div>

      <div className="sec-label">提醒</div>
      <div className="grp">
        <div className="row">
          <div className="rw-main">
            <div className="rw-lb">提示音效</div>
            <div className="rw-ds">录音开始/结束、快记保存成功时播放轻提示音</div>
          </div>
          <button
            type="button"
            className={`sw${playSounds ? " on" : ""}`}
            onClick={handlePlaySoundsToggle}
            aria-pressed={playSounds}
            aria-label="提示音效"
          />
        </div>
        <div className="row">
          <div className="rw-main">
            <div className="rw-lb">自定义提示音效</div>
            <div className="rw-ds">
              {customSoundFile ? (
                <>
                  当前:<span className="mono">{customSoundFile}</span>
                </>
              ) : (
                "未设置 · 使用内置提示音"
              )}
            </div>
            {soundError && (
              <div className="rw-ds" style={{ color: "var(--red)", marginTop: 4 }}>
                {soundError}
              </div>
            )}
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className="mini-btn" onClick={handleChooseSoundFile}>
              选择文件
            </button>
            {customSoundFile && (
              <button type="button" className="mini-btn danger" onClick={handleClearSound}>
                清除
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="sec-label">模型下载</div>
      <div className="grp">
        <div className="row">
          <div className="rw-main">
            <div className="rw-lb">模型下载源</div>
            <div className="rw-ds">下载慢时可切换国内镜像</div>
          </div>
          <Select
            style={{ width: "auto" }}
            ariaLabel="模型下载源"
            value={downloadSource}
            onChange={handleDownloadSourceChange}
            options={[
              { value: "official", label: "官方" },
              { value: "mirror", label: "国内镜像" },
              { value: "custom", label: "自定义" },
            ]}
          />
        </div>
        {downloadSource === "custom" && (
          <div className="row">
            <div className="rw-main">
              <div className="rw-lb">自定义前缀</div>
              <div className="rw-ds">拼在完整原始下载地址前面,如自建反代地址</div>
            </div>
            <input
              className="in mono"
              style={{ width: 220 }}
              placeholder="https://your-proxy.example/"
              value={mirrorPrefix}
              onChange={(e) => handleMirrorPrefixChange(e.target.value)}
            />
          </div>
        )}
      </div>

      <div className="sec-label">版本</div>
      <div className="grp">
        <div className="row">
          <div className="rw-main">
            <div className="rw-lb">检查更新</div>
            <div className="rw-ds">
              {updMsg || <>当前 <span className="mono">v{version || "…"}</span> · 更新不会动你的任何数据</>}
            </div>
          </div>
          <button type="button" className="mini-btn" disabled={updBusy} onClick={handleCheckUpdate}>
            {updBusy ? "检查中…" : "检查更新"}
          </button>
        </div>
      </div>

      <div className="sec-label">帮助与反馈</div>
      <div className="grp">
        <div className="row">
          <div className="rw-main">
            <div className="rw-lb">飞书反馈表单</div>
            <div className="rw-ds">零凭据、结构化、支持附件——问题/建议在这里提最快</div>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className="mini-btn" onClick={handleQuickFeedback}>
              快速反馈
            </button>
            <button
              type="button"
              className="mini-btn"
              onClick={handleFeedbackWithLogs}
              disabled={feedbackBusy}
            >
              {feedbackBusy ? "打包中…" : "反馈并附日志"}
            </button>
          </div>
        </div>
        <div className="row">
          <div className="rw-main">
            <div className="rw-lb">本地日志</div>
            <div className="rw-ds">排查问题时可直接查看本地日志文件</div>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className="mini-btn" onClick={handleOpenLogDir}>
              打开日志目录
            </button>
          </div>
        </div>
      </div>
      {/* hint-card 是独立的顶层块(见 main.css 里的注释:背景/边框/圆角/
          margin-bottom 都是自带的),不嵌进 .grp——AsrTab.tsx 的 VAD 下载失败
          提示就是紧跟在 .grp 闭合之后同级摆放,这里照抄同一约定;塞进 .grp
          内部会双重描边,还会打断 `.row + .row` 的分隔线。
          这张卡片不设自动消失定时器,只在下一次「反馈并附日志」/离开
          页面前始终可见(persistent message,不是转瞬即逝的 toast)——用户
          需要有充分时间去表单里完成拖拽/上传,期间随时能回来看一眼完整
          路径或再点一次"打开所在文件夹"。 */}
      {feedbackResult && (
        <div className="hint-card">
          <div>
            日志包已生成,已在{feedbackResult.managerLabel}中选中该文件。请将它拖入反馈表单的
            「附件(日志/截图)」栏(或点击表单里的"上传"按钮选择该文件)。
          </div>
          <div className="mono" style={{ marginTop: 6, wordBreak: "break-all" }}>
            {feedbackResult.zipPath}
          </div>
          <div style={{ marginTop: 8 }}>
            <button type="button" className="mini-btn" onClick={handleOpenFeedbackDir}>
              打开所在文件夹
            </button>
          </div>
        </div>
      )}
      {feedbackError && <div className="hint-card warn">{feedbackError}</div>}
    </div>
  );
}
