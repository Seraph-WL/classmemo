import { useCallback, useEffect, useState } from "react";
import { cmd, type PermissionsDto } from "../../../lib/ipc";

/**
 * 系统权限:pixel-copy 自设计原型
 * (`.perm-row`/`.perm-ic`/`.perm-st`/`.pill`/`.hint-card` 挪进了
 * `../../main.css`)。SettingsPage 自己的 `<h2>设置</h2>` + tab 按钮已经
 * 承担了标题的角色,和 GeneralTab 一样这里不重复渲染 `pane-h`。
 *
 * 权限检测:麦克风走
 * `AVCaptureDevice.authorizationStatusForMediaType:`,辅助功能走
 * `AXIsProcessTrusted()`,真正的 FFI 调用与三态归一化在
 * `src-tauri/src/permissions.rs`(`check_permissions`/
 * `open_permission_settings` 两个 command)。
 *
 * 与设计稿的两处刻意差异:
 * - 设计稿的 `.pill` 只定义了 `ok`(绿·已授权)和 `err`(红·未授权 + 去开启
 *   按钮)两态,后端 `PermissionsDto` 却是 granted/denied/not_determined
 *   三态——胶囊本身统一按"未授权"展示,但麦克风的按钮行为按状态分流:
 *   `not_determined`(从未询问)时应用还没出现在系统设置的麦克风列表里,
 *   跳设置是死路,按钮改为"请求权限"、调 `request_mic_permission` 触发
 *   原生授权弹窗(短暂开一路真实采集流,音频全部丢弃);`denied` 时系统
 *   不会再弹框,按钮保持"去开启"跳系统设置。辅助功能的设置面板会主动
 *   列出应用(无论是否请求过),统一走"去开启"。
 * - "系统通知"这一行设计稿画的是静态"已授权",本项目目前没有接
 *   `tauri-plugin-notification`,没有真实权限可查——保留这一行(pixel-copy
 *   + 预告待办提醒功能),但不接假状态、也不参与 `check_permissions`
 *   轮询,就是一段常绿的静态展示。
 *
 * 状态在挂载时查一次,并在窗口重新获得焦点时再查一次——用户很可能是去
 * 系统设置里改完权限、切回本窗口,不需要用户手动点刷新。
 */

type PermKind = "mic" | "accessibility";

const INITIAL: PermissionsDto = { mic: "not_determined", accessibility: "not_determined" };

function isGranted(status: string): boolean {
  return status === "granted";
}

export default function PermissionsTab() {
  const [perms, setPerms] = useState<PermissionsDto>(INITIAL);
  const [openingKind, setOpeningKind] = useState<PermKind | null>(null);

  const refresh = useCallback(() => {
    cmd
      .checkPermissions()
      .then((p) => {
        setPerms(p);
        // 用户很可能刚在系统设置授予辅助功能后切回本窗口——若已授权,免重启
        // 热启动 keytap 监听(reinit_hotkey → ensure_hotkey_active 幂等:已在
        // 跑时直接返回 true,不重复建线程)。失败静默:权限态展示已由上面
        // setPerms 更新,热启动失败不该干扰 UI。
        if (p.accessibility === "granted") cmd.reinitHotkey().catch(() => {});
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);

  const grant = async (kind: PermKind) => {
    setOpeningKind(kind);
    try {
      await cmd.openPermissionSettings(kind);
    } catch {
      // 忽略:非 macOS 平台上按钮本身就不会渲染出来(Windows 分支返回
      // granted 常量),这里的 catch 只是兜底跳转命令本身失败的情况。
    } finally {
      setOpeningKind(null);
    }
  };

  const requestMic = async () => {
    setOpeningKind("mic");
    try {
      // 等待用户点原生授权弹窗时可能挂起数秒——Rust 侧跑在
      // spawn_blocking 里,UI 不冻结,这里 await 即可。
      await cmd.requestMicPermission();
    } catch {
      // 拒绝/超时/无输入设备都会走到这里——无所谓,finally 里的 refresh
      // 会给出真实状态,denied 时按钮自动变回"去开启"。
    } finally {
      setOpeningKind(null);
      refresh();
    }
  };

  const renderStatus = (kind: PermKind, status: string) => {
    const granted = isGranted(status);
    // 麦克风 not_determined → 原生授权弹窗;其余未授权情形 → 跳系统设置。
    // (理由见组件顶部文档注释"刻意差异"第一条。)
    const nativePrompt = kind === "mic" && status === "not_determined";
    const busy = openingKind === kind;
    return (
      <div className="perm-st">
        <span className={`pill ${granted ? "ok" : "err"}`}>
          <i />
          {granted ? "已授权" : "未授权"}
        </span>
        {!granted && (
          <button
            type="button"
            className="mini-btn"
            onClick={() => (nativePrompt ? requestMic() : grant(kind))}
            disabled={busy}
          >
            {busy ? (nativePrompt ? "等待授权…" : "正在打开…") : nativePrompt ? "请求权限" : "去开启"}
          </button>
        )}
      </div>
    );
  };

  return (
    <div>
      <div className="grp" style={{ marginTop: 8 }}>
        <div className="perm-row">
          <div className={`perm-ic${isGranted(perms.mic) ? "" : " off"}`}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
              <path d="M12 15a4 4 0 0 0 4-4V6a4 4 0 1 0-8 0v5a4 4 0 0 0 4 4z" />
              <path d="M19 11a7 7 0 0 1-14 0M12 18v3" />
            </svg>
          </div>
          <div className="rw-main">
            <div className="rw-lb">麦克风</div>
            <div className="rw-ds">录音必需,不授权无法语音记录</div>
          </div>
          {renderStatus("mic", perms.mic)}
        </div>
        <div className="perm-row">
          <div className={`perm-ic${isGranted(perms.accessibility) ? "" : " off"}`}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
              <rect x="2" y="6" width="20" height="12" rx="2" />
              <path d="M7 14h10" />
            </svg>
          </div>
          <div className="rw-main">
            <div className="rw-lb">辅助功能(全局快捷键)</div>
            <div className="rw-ds">全局快捷键必需——未授权时录音/面板热键不生效,可用悬浮球代替</div>
          </div>
          {renderStatus("accessibility", perms.accessibility)}
        </div>
        <div className="perm-row">
          <div className="perm-ic">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
              <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
              <path d="M13.7 21a2 2 0 0 1-3.4 0" />
            </svg>
          </div>
          <div className="rw-main">
            <div className="rw-lb">系统通知</div>
            <div className="rw-ds">待办到点弹出提醒</div>
          </div>
          <div className="perm-st">
            <span className="pill ok">
              <i />
              已授权
            </span>
          </div>
        </div>
      </div>
      <div className="hint-card">
        <b>手动路径</b> —— macOS:系统设置 → 隐私与安全性 → 麦克风 / 辅助功能(全局快捷键依赖辅助功能;若系统另行提示"输入监控",在同一"隐私与安全性"内一并开启即可);Windows:设置
        → 隐私 → 麦克风。修改后回到本页会自动刷新状态。
      </div>
    </div>
  );
}
