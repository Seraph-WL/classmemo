import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { cmd, type HotkeyStatusDto } from "../../../lib/ipc";
import {
  acceleratorSegments,
  isDangerousBareKey,
  prettifyAccelerator,
} from "../../../lib/shortcuts";

/**
 * 快捷键:pixel-copy 自设计原型
 * (`.hotkey`/`.hotkey.recording`/`.hotkey.conflict`/`.seg`/`.def` 挪进了
 * `../../main.css`,和其它 tab 一样不重复渲染 `pane-h` 标题——`SettingsPage`
 * 的 `<h2>设置</h2>` + tab 按钮已经承担这个角色)。
 *
 * 改键捕获整体移入后端 keytap 中继:
 * - **录制走后端**:点击胶囊 → `setCapturing(kind)` → `await cmd.recordHotkey()`
 *   (keytap 临时中继捕获,能拿到 WebView 收不到的 Fn/Globe、精确区分左右
 *   修饰键、并支持纯修饰键组合)→ 非空则 `cmd.rebind(kind, accel)`;`null`
 *   (取消/超时)静默退出。删除了旧的浏览器 `keydown`/`eventToAccelerator`
 *   DOM 归一化路径。录制中胶囊显示"按下新组合…(松开完成 / Esc 取消)"——
 *   真正的 Esc/超时判定在后端 recorder;前端只保留 pointerdown/blur 取消交互
 *   (取消时后端 recorder 会因超时自行退出,前端 `setCapturing(null)` 并靠
 *   `captureSeq` 令牌忽略迟到的结果,不误 rebind)。
 * - **状态胶囊重设计**:三个热键共享同一 keytap 引擎,故用**一个**引擎级
 *   状态(`cmd.getHotkeyStatus()` → `{active, accessibility}`)而非每键一个。
 *   `active` → 绿 `.pill.ok`"生效中";`!active`(辅助功能未授权,引擎没在跑)
 *   → 红 `.pill.err`"需辅助功能权限" + 一行说明 + 复用 PermissionsTab 的
 *   "去开启"(`openPermissionSettings("accessibility")`),窗口重获焦点时
 *   重查并 `reinitHotkey()`(刚授权切回来则热启动)。**删除了旧的
 *   "注册失败·可能被其他应用占用"红标 + `请更换组合后重试` + per-kind
 *   `status` 失效清单**——observe-only 的 keytap 不做 OS 级注册,不存在
 *   "被占用/冲突"(见 `shortcuts.rs` 头注)。
 * - **双触发说明**:observe-only = 监听而不独占按键,所选组合若恰好也是别的
 *   应用的快捷键会同时触发——在分组下加一行常驻浅色说明提醒。
 * - **危险单键软提醒**:`isDangerousBareKey`(纯函数,vitest 覆盖)判定裸
 *   字母/数字/Space,`rebind` 成功后展示一行持续红色警告(不硬拦截);纯
 *   修饰键组合现已合法、不触发。挂载读取已保存的三个 accelerator 也判定一次。
 */

type Kind = "record" | "panel" | "today";

const CONFIRM_TIMEOUT_MS = 2600;
const DANGEROUS_BARE_KEY_WARNING = "单个字母/数字/空格会屏蔽对应按键的正常输入,建议改用 F1-F12 功能键或组合键。";
const DOUBLE_TRIGGER_NOTE =
  "本引擎监听而不独占按键——若所选组合恰好也是其它应用的快捷键,两者会同时触发,建议选一个不常与其它软件冲突的组合。";

export default function ShortcutsTab() {
  const [recordAccel, setRecordAccel] = useState("");
  const [panelAccel, setPanelAccel] = useState("");
  const [todayAccel, setTodayAccel] = useState("");
  const [triggerMode, setTriggerMode] = useState<"toggle" | "hold">("toggle");
  const [capturing, setCapturing] = useState<Kind | null>(null);
  const [errors, setErrors] = useState<Partial<Record<Kind, string>>>({});
  const [confirms, setConfirms] = useState<Partial<Record<Kind, string>>>({});
  const [modeError, setModeError] = useState("");
  // 引擎级状态(取代旧 per-kind `ShortcutStatusDto` 注册试错模型):两个热键
  // 共享同一 keytap 监听线程,`null` = 尚未取到,渲染时不展示胶囊(不臆造默认态)。
  const [hotkeyStatus, setHotkeyStatus] = useState<HotkeyStatusDto | null>(null);
  const [openingPerm, setOpeningPerm] = useState(false);
  // 危险单键软提醒:值存在即展示,undefined = 不展示。
  // 与 errors/confirms 分开维护——它反映"当前绑定的这个 accelerator 本身
  // 是否危险",不是某一次 rebind 操作的成功/失败结果,两者不互斥。
  const [dangerWarnings, setDangerWarnings] = useState<Partial<Record<Kind, string>>>({});

  // 录制令牌:每次 startCapture 递增并捕获一份;pointerdown/blur 取消或切换
  // 录制目标都会 bump 它。`await cmd.recordHotkey()`(后端阻塞至多 10s)迟到
  // 返回时若令牌已变,说明这次录制已被取消/取代——忽略结果,不误 rebind。
  const captureSeq = useRef(0);

  const refreshStatus = useCallback(() => {
    cmd
      .getHotkeyStatus()
      .then(setHotkeyStatus)
      .catch(() => {});
  }, []);

  useEffect(() => {
    cmd.getConfig().then((c) => {
      setRecordAccel(c.shortcut_record);
      setPanelAccel(c.shortcut_open_panel);
      setTodayAccel(c.shortcut_open_today);
      setTriggerMode(c.shortcut_trigger_mode === "hold" ? "hold" : "toggle");
      // 挂载即判定一次已保存的三个 accelerator——覆盖"配置本来就是危险单键,
      // 本次会话从没手动改过键"的场景(见文件顶部文档注释)。
      setDangerWarnings({
        record: isDangerousBareKey(c.shortcut_record) ? DANGEROUS_BARE_KEY_WARNING : undefined,
        panel: isDangerousBareKey(c.shortcut_open_panel) ? DANGEROUS_BARE_KEY_WARNING : undefined,
        today: isDangerousBareKey(c.shortcut_open_today) ? DANGEROUS_BARE_KEY_WARNING : undefined,
      });
    });
  }, []);

  useEffect(() => {
    refreshStatus();
    const onFocus = () => {
      // 用户很可能刚在系统设置授予辅助功能后切回本窗口——若已授权,免重启
      // 热启动 keytap 监听(reinit_hotkey → ensure_hotkey_active 幂等)。
      // 先 await 重启、**再**刷新状态:否则两者并发时 refreshStatus 可能在
      // 监听线程重启完成前读到 active=false,胶囊一直红到下次 focus。
      cmd
        .reinitHotkey()
        .catch(() => {})
        .finally(() => refreshStatus());
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refreshStatus]);

  // 取消当前录制:bump 令牌(作废在途 recordHotkey 结果)+ 退出录制态。
  const cancelCapture = useCallback(() => {
    captureSeq.current += 1;
    setCapturing(null);
  }, []);

  // 录制态下保留 pointerdown/blur 取消交互(与旧 DOM 捕获同款):点击录制胶囊
  // 以外的任意区域、或窗口失焦 = 取消当前录制。真正的按键捕获在后端 recorder,
  // 这里只需退出录制态并作废结果——recorder 会因超时自行退出。pointerdown 用
  // 捕获阶段,点另一条快捷键的胶囊时先取消当前、其 onClick 再接手录制,一次
  // 点击即切换录制目标。
  useEffect(() => {
    if (!capturing) return;
    const kind = capturing;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (target?.closest?.(`[data-capture-kind="${kind}"]`)) return;
      cancelCapture();
    };
    const onWindowBlur = () => cancelCapture();
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("blur", onWindowBlur);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("blur", onWindowBlur);
    };
  }, [capturing, cancelCapture]);

  const startCapture = async (kind: Kind) => {
    // 不以 capturing 非空为由拒绝——点击外部/另一胶囊已会取消进行中的录制,
    // 这里直接接管,配合 pointerdown 实现"一次点击切换录制目标"。
    const seq = ++captureSeq.current;
    setErrors((s) => ({ ...s, [kind]: undefined }));
    setConfirms((s) => ({ ...s, [kind]: undefined }));
    setCapturing(kind);
    try {
      const accel = await cmd.recordHotkey(); // 后端 keytap 中继,含 Fn/左右/纯修饰键
      if (captureSeq.current !== seq) return; // 已被取消/切换目标——忽略结果
      if (!accel) return; // 取消/超时
      await cmd.rebind(kind, accel);
      if (captureSeq.current !== seq) return; // rebind 期间被取消——不落地(边界)
      if (kind === "record") setRecordAccel(accel);
      else if (kind === "panel") setPanelAccel(accel);
      else setTodayAccel(accel);
      setConfirms((s) => ({ ...s, [kind]: `快捷键已更新:${prettifyAccelerator(accel)}` }));
      // 危险单键软提醒:仍照常完成 rebind(不硬拦截),只按新 accel 重判是否展示。
      setDangerWarnings((s) => ({
        ...s,
        [kind]: isDangerousBareKey(accel) ? DANGEROUS_BARE_KEY_WARNING : undefined,
      }));
      window.setTimeout(() => {
        setConfirms((s) => ({ ...s, [kind]: undefined }));
      }, CONFIRM_TIMEOUT_MS);
    } catch (err) {
      // rebind 只在"无法识别的按键组合"时 reject——保留这一条 inline error。
      if (captureSeq.current !== seq) return;
      setErrors((s) => ({ ...s, [kind]: String(err) }));
    } finally {
      setCapturing((c) => (c === kind ? null : c));
      refreshStatus();
    }
  };

  const openAccessibility = async () => {
    setOpeningPerm(true);
    try {
      await cmd.openPermissionSettings("accessibility");
    } catch {
      // 非 macOS 上按钮不该出现(引擎恒 active);兜底忽略跳转失败本身。
    } finally {
      setOpeningPerm(false);
    }
  };

  const handleTriggerMode = async (mode: "toggle" | "hold") => {
    if (mode === triggerMode) return;
    try {
      await cmd.setTriggerMode(mode);
      setTriggerMode(mode);
      setModeError("");
    } catch (err) {
      setModeError(String(err));
    } finally {
      // set_trigger_mode 内部用新触发语义重挂监听——顺手重查一次引擎状态。
      refreshStatus();
    }
  };

  // 分键帽渲染:每个 token 一个独立 `<kbd>`,中间用弱化的 `+` 分隔——
  // 而不是 prettifyAccelerator 揉出的一整段文字。数组打平成 `[kbd, sep,
  // kbd, sep, kbd, ...]`,不额外包一层 wrapper 元素,避免打乱 `.hotkey`
  // 的 flex 布局。
  const renderKeycaps = (accel: string): ReactNode[] => {
    const nodes: ReactNode[] = [];
    acceleratorSegments(accel).forEach((seg, i) => {
      if (i > 0) nodes.push(<span className="kbd-sep" key={`sep-${i}`}>+</span>);
      nodes.push(
        <kbd className="kbd-cap" key={`cap-${i}`}>
          {seg}
        </kbd>,
      );
    });
    return nodes;
  };

  // 引擎级状态胶囊(复用 PermissionsTab 已在用的 .pill.ok/.pill.err):尚未取到
  // 数据时不展示——不臆造默认态。active=true 绿"生效中";active=false(辅助
  // 功能未授权,监听线程没在跑)红"需辅助功能权限"。
  const renderEngineStatus = () => {
    if (!hotkeyStatus) return null;
    if (hotkeyStatus.active) {
      return (
        <span className="pill ok">
          <i />
          生效中
        </span>
      );
    }
    return (
      <span className="pill err" title="keytap 需要辅助功能权限才能监听全局按键">
        <i />
        需辅助功能权限
      </span>
    );
  };

  const renderHotkeyRow = (kind: Kind, label: string, desc: string, accel: string) => {
    // observe-only 引擎不做 OS 级注册,没有"被占用/注册失败"的红标。唯一的
    // "有问题"来源是这次改键尝试刚失败(errors[kind],消息来自 rebind 对
    // "无法识别的按键组合"的 reject)——保留这一条 inline error + conflict 红边。
    const hasIssue = Boolean(errors[kind]);
    // 录制态优先于 conflict 红样式:录制期间胶囊里显示的是"按下新组合…"占位
    // 文案而不是那个旧组合,红色描边容易被误读成"你正在按的键有问题"。
    const capsuleClass = `hotkey${capturing === kind ? " recording" : hasIssue ? " conflict" : ""}`;
    return (
      <div className="row">
        <div className="rw-main">
          <div className="rw-lb">{label}</div>
          <div className="rw-ds">{desc}</div>
          {errors[kind] && (
            <div className="rw-ds" style={{ color: "var(--red)", marginTop: 4 }}>
              {errors[kind]}
            </div>
          )}
          {!errors[kind] && confirms[kind] && (
            <div className="rw-ds" style={{ color: "var(--teal)", marginTop: 4 }}>
              {confirms[kind]}
            </div>
          )}
          {dangerWarnings[kind] && (
            <div className="rw-ds" style={{ color: "var(--red)", marginTop: 4 }}>
              {dangerWarnings[kind]}
            </div>
          )}
        </div>
        <button
          type="button"
          className={capsuleClass}
          data-capture-kind={kind}
          onClick={() => startCapture(kind)}
        >
          {capturing === kind ? "按下新组合…(松开完成 / Esc 取消)" : renderKeycaps(accel)}
        </button>
      </div>
    );
  };

  const permissionNeeded = Boolean(hotkeyStatus && !hotkeyStatus.active);

  return (
    <div>
      <div
        className="sec-label"
        style={{ marginTop: 0, display: "flex", alignItems: "center", gap: 8 }}
      >
        全局快捷键 {renderEngineStatus()}
      </div>
      {permissionNeeded && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            flexWrap: "wrap",
            margin: "0 0 8px",
            color: "var(--red)",
            fontSize: 11.5,
            lineHeight: 1.6,
          }}
        >
          <span>
            全局快捷键需要「辅助功能」权限才能监听按键;未授权时热键不生效,可先用悬浮球开始/结束录音。
          </span>
          <button type="button" className="mini-btn" onClick={openAccessibility} disabled={openingPerm}>
            {openingPerm ? "正在打开…" : "去开启"}
          </button>
        </div>
      )}
      <div className="grp">
        {renderHotkeyRow(
          "record",
          "开始 / 结束录音",
          "最常用的一个,建议留在顺手位置",
          recordAccel,
        )}
        {renderHotkeyRow("panel", "打开快记面板", "不录音,直接打字记录时用", panelAccel)}
        {renderHotkeyRow("today", "打开今日待办", "上课前快速过一遍要跟进的事", todayAccel)}
      </div>
      {/* 双触发说明:observe-only 引擎监听而不独占按键,常驻浅色提醒。 */}
      <div style={{ color: "var(--ink-3)", fontSize: 11.5, lineHeight: 1.6, marginTop: 8 }}>
        {DOUBLE_TRIGGER_NOTE}
      </div>

      <div className="sec-label">触发方式</div>
      <div className="grp">
        <div className="row">
          <div className="rw-main">
            <div className="rw-lb">
              录音触发方式 <span className="def">默认 点击切换</span>
            </div>
            <div className="rw-ds">点击切换:按一下开始再按一下结束 · 按住说话:按住录,松开停</div>
            {modeError && (
              <div className="rw-ds" style={{ color: "var(--red)", marginTop: 4 }}>
                {modeError}
              </div>
            )}
          </div>
          <div className="seg">
            <button
              type="button"
              className={triggerMode === "toggle" ? "on" : ""}
              onClick={() => handleTriggerMode("toggle")}
            >
              点击切换
            </button>
            <button
              type="button"
              className={triggerMode === "hold" ? "on" : ""}
              onClick={() => handleTriggerMode("hold")}
            >
              按住说话
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
