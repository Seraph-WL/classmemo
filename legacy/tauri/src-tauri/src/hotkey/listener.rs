//! keytap 监听线程。
//! 派发到 session::start/stop_recording 与 panel 窗口;去 escape 处理。

use keytap::{RecvTimeoutError, Tap};
use std::time::{Duration, Instant};

use super::matcher::{is_relevant_hotkey_event, HotkeyAction};
use super::{HotkeyConfig, HotkeyManager};
use tauri::{AppHandle, Emitter, Manager};

/// 起监听线程。权限缺失(PermissionDenied)时告警并返回无活动监听的 manager,
/// 让 app 照常启动;用户授权后可用 ensure_hotkey_active 重启。
pub(crate) fn start_hotkey_listener(
    config: HotkeyConfig,
    app_handle: AppHandle,
) -> Result<HotkeyManager, keytap::Error> {
    let tap = match Tap::new() {
        Ok(tap) => tap,
        Err(keytap::Error::PermissionDenied) => {
            log::warn!(target: "Hotkey", "[classmemo] 辅助功能权限未授予——全局热键暂不生效");
            return Ok(HotkeyManager { _config: config });
        }
        Err(e) => {
            log::error!(target: "Hotkey", "[classmemo] keytap 初始化失败: {e:?}——全局热键暂不生效");
            return Ok(HotkeyManager { _config: config });
        }
    };
    spawn_loop(tap, config.clone(), app_handle);
    config.write().unwrap().tap_active = true;
    Ok(HotkeyManager { _config: config })
}

/// 若监听未运行则尝试启动(用户后来授权辅助功能时调用)。返回是否已生效。
pub fn ensure_hotkey_active(config: &HotkeyConfig, app_handle: &AppHandle) -> bool {
    if config.read().unwrap().tap_active {
        return true;
    }
    let tap = match Tap::new() {
        Ok(tap) => tap,
        Err(e) => {
            log::warn!(target: "Hotkey", "[classmemo] 仍无法创建 keytap: {e:?}");
            return false;
        }
    };
    spawn_loop(tap, config.clone(), app_handle.clone());
    config.write().unwrap().tap_active = true;
    log::info!(target: "Hotkey", "[classmemo] 热键监听已启动(授权后重启)");
    true
}

fn spawn_loop(tap: Tap, config: HotkeyConfig, app_handle: AppHandle) {
    std::thread::Builder::new()
        .name("classmemo-hotkey".into())
        .spawn(move || run_listener_loop(&tap, &config, &app_handle))
        .expect("failed to spawn hotkey listener thread");
}

fn run_listener_loop(tap: &Tap, config: &HotkeyConfig, app_handle: &AppHandle) {
    let mut last_event_at = Instant::now();
    const STALE_QUIESCENCE: Duration = Duration::from_secs(2);

    loop {
        match tap.recv_timeout(Duration::from_millis(100)) {
            Ok(event) => {
                last_event_at = Instant::now();
                let event_kind = event.kind;
                let (is_recording, record_tx, bindings) = {
                    let cfg = config.read().unwrap();
                    (cfg.recording, cfg.record_tx.clone(), cfg.bindings.clone())
                };
                // 改键录制期间:把事件转发给 recorder,不匹配绑定。
                if is_recording {
                    if let Some(tx) = record_tx {
                        let _ = tx.try_send(event);
                    }
                    continue;
                }
                // 允许列表:非注册键一律丢弃(防丢失 keyup 卡住 held)。
                if !is_relevant_hotkey_event(event_kind, &bindings) {
                    continue;
                }
                let actions = {
                    let mut cfg = config.write().unwrap();
                    cfg.matcher.process(event_kind, &bindings)
                };
                for action in actions {
                    match action {
                        HotkeyAction::StartRecording => dispatch_start(app_handle),
                        HotkeyAction::StopRecording => dispatch_stop(app_handle),
                        HotkeyAction::OpenPanel => dispatch_open_panel(app_handle),
                        HotkeyAction::OpenToday => dispatch_open_today(app_handle),
                    }
                }
            }
            Err(RecvTimeoutError::Timeout) => {
                if Instant::now().duration_since(last_event_at) >= STALE_QUIESCENCE {
                    config.write().unwrap().matcher.clear_stale_held();
                }
                continue;
            }
            Err(RecvTimeoutError::Disconnected) => {
                log::debug!(target: "Hotkey", "[classmemo] tap 断开,监听线程退出");
                break;
            }
        }
    }
}

/// 复用 session 的开始/停止(内部函数调用,不走 IPC,与旧插件回调一致)。
/// 在阻塞线程上跑,失败广播 asr:error(保留既有的日志点)。
fn dispatch_start(app_handle: &AppHandle) {
    let h = app_handle.clone();
    log::info!(target: "Hotkey", "[classmemo] 录音快捷键事件: start");
    tauri::async_runtime::spawn_blocking(move || {
        if let Err(m) = crate::session::start_recording(h.clone()) {
            log::warn!("[classmemo] 快捷键触发开始录音失败: {m}");
            let _ = h.emit("asr:error", serde_json::json!({ "message": m }));
        }
    });
}

fn dispatch_stop(app_handle: &AppHandle) {
    let h = app_handle.clone();
    log::info!(target: "Hotkey", "[classmemo] 录音快捷键事件: stop");
    tauri::async_runtime::spawn_blocking(move || {
        if let Err(m) = crate::session::stop_recording(h.clone()) {
            log::warn!("[classmemo] 快捷键触发停止录音失败: {m}");
            let _ = h.emit("asr:error", serde_json::json!({ "message": m }));
        }
    });
}

fn dispatch_open_panel(app_handle: &AppHandle) {
    let h = app_handle.clone();
    tauri::async_runtime::spawn(async move {
        if let Some(w) = h.get_webview_window("panel") {
            let _ = w.show();
            let _ = w.set_focus();
        }
    });
}

/// 打开今日待办:show + focus 主窗口,再广播 `nav:goto` 让 `Shell.tsx` 切到
/// 今日页(主窗口是常驻的单页应用,没有独立路由,靠事件驱动切页)。
fn dispatch_open_today(app_handle: &AppHandle) {
    let h = app_handle.clone();
    tauri::async_runtime::spawn(async move {
        crate::show_main_window(&h);
        let _ = h.emit("nav:goto", serde_json::json!({ "page": "today" }));
    });
}

/// 带外结束录音/取消录制后,清空 matcher 状态(session 主动停止时调用,避免
/// 状态机仍以为在录音)。
pub fn reset_recording(config: &HotkeyConfig) {
    config.write().unwrap().matcher.reset_recording();
}
