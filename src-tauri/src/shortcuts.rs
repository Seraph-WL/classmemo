//! 全局快捷键命令层:薄封装,委托给 hotkey keytap 引擎。
//!
//! observe-only 的 keytap 引擎不做 OS 级注册,因此不存在"被占用/注册失败"
//!(推翻此前的 `ShortcutStatus` 试错模型)。改键 = 校验
//! 可解析 → 落盘 → 热重载;状态 = 引擎是否生效(取决于辅助功能权限)。
//!
//! 因此本文件已删除旧的注册/试错体系:`ShortcutStatus`/`failed_kinds`/
//! `apply_register_results`/`write_status`/`MSG_SHORTCUT_DEAD`/`register_all`/
//! `register_record`/`register_panel`/`is_valid_accelerator`/`decide_record_action`/
//! `handle_record_event`/`get_shortcut_status`——录音开停判定已移入 matcher,
//! 系统层注册整体消失。

use serde::Serialize;
use serde_json::json;
use std::path::Path;
use tauri::{AppHandle, Emitter, Manager};

/// `rebind` 命令的 `kind` 入参取值:录音键。
pub const KIND_RECORD: &str = "record";
/// `rebind` 命令的 `kind` 入参取值:打开快记面板键。
pub const KIND_PANEL: &str = "panel";
/// `rebind` 命令的 `kind` 入参取值:打开今日待办键。
pub const KIND_TODAY: &str = "today";

/// `get_hotkey_status` 返回体:`active` = 引擎生效(监听线程在跑);
/// `accessibility` = 辅助功能授权态(granted/denied/not_determined),前端据此
/// 给"去开启"。字段名直接作为 JSON key,`ipc.ts` 按此对齐。
#[derive(Debug, Clone, Serialize)]
pub struct HotkeyStatusDto {
    pub active: bool,
    pub accessibility: String,
}

/// 把 `kind` 对应字段改成 `accel` 并落盘;保存失败回滚内存字段,保证内存与
/// 磁盘要么都是新值、要么都是旧值。纯逻辑(只碰 `AppConfig` + 文件系统),便于单测。
fn persist_kind_accel(
    cfg: &mut crate::config::AppConfig,
    config_dir: &Path,
    kind: &str,
    accel: &str,
) -> Result<(), String> {
    let old = match kind {
        KIND_RECORD => std::mem::replace(&mut cfg.shortcut_record, accel.to_string()),
        KIND_PANEL => std::mem::replace(&mut cfg.shortcut_open_panel, accel.to_string()),
        KIND_TODAY => std::mem::replace(&mut cfg.shortcut_open_today, accel.to_string()),
        _ => return Err(format!("未知快捷键类型: {kind}")),
    };
    if let Err(e) = crate::config::save(config_dir, cfg) {
        match kind {
            KIND_RECORD => cfg.shortcut_record = old,
            KIND_PANEL => cfg.shortcut_open_panel = old,
            KIND_TODAY => cfg.shortcut_open_today = old,
            _ => unreachable!("kind 已在上面的 match 中校验过"),
        }
        return Err(format!("配置保存失败,快捷键未更改: {e}"));
    }
    Ok(())
}

/// 同 [`persist_kind_accel`],但针对 `shortcut_trigger_mode` 字段。
fn persist_trigger_mode(
    cfg: &mut crate::config::AppConfig,
    config_dir: &Path,
    mode: &str,
) -> Result<(), String> {
    let old = std::mem::replace(&mut cfg.shortcut_trigger_mode, mode.to_string());
    if let Err(e) = crate::config::save(config_dir, cfg) {
        cfg.shortcut_trigger_mode = old;
        return Err(format!("配置保存失败,触发方式未更改: {e}"));
    }
    Ok(())
}

/// 校验一次改键是否合法:
/// ① 新组合能被引擎解析(`parse_hotkey_string`),否则 `Err`(纯修饰键组合
///    如 `RightSuper+RightAlt`/`Fn` 现在都合法,不再像旧 `is_valid_accelerator`
///    那样被拒);
/// ② 新组合的键集不能与"其余快捷键"中任何一个的键集互为子集/超集(含相等)——
///    那样运行期可能同时触发两个动作(matcher 已用 longest_match 兜底,但配置层
///    直接挡掉更清晰)。`other_accels` 中无法解析的项视为无冲突(引擎本就会
///    跳过它)。
///
/// 纯函数(只依赖字符串),便于单测。
fn validate_rebind(new_accel: &str, other_accels: &[&str]) -> Result<(), String> {
    let Some(new_keys) = crate::hotkey::parse_hotkey_string(new_accel) else {
        return Err("无法识别的按键组合,请重新录制".into());
    };
    for other_accel in other_accels {
        if let Some(other_keys) = crate::hotkey::parse_hotkey_string(other_accel) {
            if new_keys.is_subset(&other_keys) || new_keys.is_superset(&other_keys) {
                return Err(
                    "该组合与另一个快捷键存在包含关系,可能同时触发,请换一个".into(),
                );
            }
        }
    }
    Ok(())
}

/// 改绑某快捷键。observe-only:校验可解析 + 无包含冲突 → 落盘(失败回滚)→
/// 热重载。无"解绑旧值/试错注册/双重失败"路径。改绑 [`KIND_RECORD`] 成功后
/// 额外广播 `settings:changed` 的 `shortcut_record`——`StripWindow` 订阅了它,
/// 据此即时刷新录音条上的按键提示。
#[tauri::command]
pub fn rebind(app: AppHandle, kind: String, accel: String) -> Result<(), String> {
    if kind != KIND_RECORD && kind != KIND_PANEL && kind != KIND_TODAY {
        return Err(format!("未知快捷键类型: {kind}"));
    }
    {
        let state = app.state::<crate::AppState>();
        let mut cfg = state.config.write().unwrap();
        // 与"其余两个 kind"的当前值做包含冲突检测(三键两两互查)。
        let (other_a, other_b) = match kind.as_str() {
            KIND_RECORD => (cfg.shortcut_open_panel.clone(), cfg.shortcut_open_today.clone()),
            KIND_PANEL => (cfg.shortcut_record.clone(), cfg.shortcut_open_today.clone()),
            _ => (cfg.shortcut_record.clone(), cfg.shortcut_open_panel.clone()),
        };
        validate_rebind(&accel, &[&other_a, &other_b])?;
        persist_kind_accel(&mut cfg, &state.config_dir, &kind, &accel)?;
    }
    crate::hotkey::reload_hotkey_bindings(&app);
    if kind == KIND_RECORD {
        let _ = app.emit("settings:changed", json!({ "shortcut_record": accel }));
    }
    Ok(())
}

/// 切换录音键触发方式(toggle/hold)。校验 → 落盘(失败回滚)→ 热重载。
/// observe-only 下触发方式差异编译进绑定的 `HotkeyMode`,热重载即换新语义,
/// 不再需要重新注册。`StripWindow` 的"如何结束录音"提示依赖触发方式,一并推送。
#[tauri::command]
pub fn set_trigger_mode(app: AppHandle, mode: String) -> Result<(), String> {
    if !crate::config::is_valid_trigger_mode(&mode) {
        return Err(format!("未知触发方式: {mode}"));
    }
    {
        let state = app.state::<crate::AppState>();
        let mut cfg = state.config.write().unwrap();
        persist_trigger_mode(&mut cfg, &state.config_dir, &mode)?;
    }
    crate::hotkey::reload_hotkey_bindings(&app);
    let _ = app.emit("settings:changed", json!({ "shortcut_trigger_mode": mode }));
    Ok(())
}

/// 后端改键录制:用同一条 keytap 流临时中继捕获一个组合(能拿到 WebView 收不到
/// 的键、精确区分左右修饰键)。阻塞至多 10s;取消/超时返回 `None`。
#[tauri::command]
pub async fn record_hotkey(app: AppHandle) -> Result<Option<String>, String> {
    let config = app
        .try_state::<crate::hotkey::HotkeyConfig>()
        .map(|c| c.inner().clone())
        .ok_or_else(|| "热键引擎未初始化".to_string())?;
    let captured = tokio::task::spawn_blocking({
        let config = config.clone();
        move || crate::hotkey::record_combination(&config, std::time::Duration::from_secs(10))
    })
    .await
    .map_err(|e| format!("录制任务异常: {e}"))?;
    // 录制期间 listener 把事件转发给 recorder、绕过 matcher,matcher 的 held
    // 可能残留录制前按下的键(其 keyup 被 recorder 吞掉,matcher 没看到)。
    // 录制结束后清一次,避免下次真实热键被旧 held 卡住(顺带清 recording/
    // panel_armed 等瞬态)。
    crate::hotkey::reset_recording(&config);
    Ok(captured)
}

/// 引擎是否生效 + 辅助功能授权态。取代旧的 per-kind 注册状态。
/// `accessibility` 走 `permissions::accessibility_status_str`(只读辅助功能一项,
/// 不像 `check_permissions` 那样连带触发麦克风 TCC 查询),取值
/// `granted`/`denied`/`not_determined`,前端据此决定是否提示"去开启"。
#[tauri::command]
pub fn get_hotkey_status(app: AppHandle) -> HotkeyStatusDto {
    let active = app
        .try_state::<crate::hotkey::HotkeyConfig>()
        .map(|c| crate::hotkey::hotkey_active(&c))
        .unwrap_or(false);
    HotkeyStatusDto {
        active,
        accessibility: crate::permissions::accessibility_status_str(),
    }
}

/// 用户在系统设置授予辅助功能后调用:尝试启动监听并广播新状态。返回是否生效。
#[tauri::command]
pub fn reinit_hotkey(app: AppHandle) -> bool {
    let Some(config) = app.try_state::<crate::hotkey::HotkeyConfig>() else {
        return false;
    };
    let active = crate::hotkey::ensure_hotkey_active(&config, &app);
    let _ = app.emit("shortcut:status", json!({ "active": active }));
    active
}

#[cfg(test)]
mod tests {
    use super::*;

    // ── persist_*:保存成功写透磁盘 / 保存失败回滚内存 ─────────────────────

    /// 制造一个必然让 `config::save` 失败的 "config_dir":路径指向一个已
    /// 存在的普通文件,`create_dir_all` 会因 NotADirectory/AlreadyExists 报错。
    fn unwritable_config_dir(parent: &std::path::Path) -> std::path::PathBuf {
        let p = parent.join("occupied-by-a-file");
        std::fs::write(&p, b"x").unwrap();
        p
    }

    #[test]
    fn persist_kind_accel_success_updates_memory_and_disk() {
        let dir = tempfile::tempdir().unwrap();
        let mut cfg = crate::config::AppConfig::default();
        persist_kind_accel(&mut cfg, dir.path(), KIND_RECORD, "Alt+R").unwrap();
        assert_eq!(cfg.shortcut_record, "Alt+R");
        persist_kind_accel(&mut cfg, dir.path(), KIND_PANEL, "Alt+P").unwrap();
        assert_eq!(cfg.shortcut_open_panel, "Alt+P");
        persist_kind_accel(&mut cfg, dir.path(), KIND_TODAY, "Alt+T").unwrap();
        assert_eq!(cfg.shortcut_open_today, "Alt+T");
        let reloaded = crate::config::load(dir.path());
        assert_eq!(reloaded.shortcut_record, "Alt+R");
        assert_eq!(reloaded.shortcut_open_panel, "Alt+P");
        assert_eq!(reloaded.shortcut_open_today, "Alt+T");
    }

    #[test]
    fn persist_kind_accel_save_failure_reverts_memory() {
        let dir = tempfile::tempdir().unwrap();
        let bad_dir = unwritable_config_dir(dir.path());
        let mut cfg = crate::config::AppConfig::default();
        let before = cfg.clone();
        let err = persist_kind_accel(&mut cfg, &bad_dir, KIND_RECORD, "Alt+R").unwrap_err();
        assert!(
            err.contains("配置保存失败"),
            "错误文案要指明是保存失败: {err}"
        );
        assert_eq!(cfg, before, "保存失败后内存字段必须回滚为原值");
    }

    #[test]
    fn persist_kind_accel_unknown_kind_is_err_and_untouched() {
        let dir = tempfile::tempdir().unwrap();
        let mut cfg = crate::config::AppConfig::default();
        let before = cfg.clone();
        assert!(persist_kind_accel(&mut cfg, dir.path(), "nope", "Alt+X").is_err());
        assert_eq!(cfg, before);
        // 未知 kind 不应产生任何落盘。
        assert!(!dir.path().join("config.json").exists());
    }

    #[test]
    fn persist_trigger_mode_success_updates_memory_and_disk() {
        let dir = tempfile::tempdir().unwrap();
        let mut cfg = crate::config::AppConfig::default();
        persist_trigger_mode(&mut cfg, dir.path(), "hold").unwrap();
        assert_eq!(cfg.shortcut_trigger_mode, "hold");
        assert_eq!(
            crate::config::load(dir.path()).shortcut_trigger_mode,
            "hold"
        );
    }

    #[test]
    fn persist_trigger_mode_save_failure_reverts_memory() {
        let dir = tempfile::tempdir().unwrap();
        let bad_dir = unwritable_config_dir(dir.path());
        let mut cfg = crate::config::AppConfig::default();
        cfg.shortcut_trigger_mode = "hold".into();
        let err = persist_trigger_mode(&mut cfg, &bad_dir, "toggle").unwrap_err();
        assert!(
            err.contains("配置保存失败"),
            "错误文案要指明是保存失败: {err}"
        );
        assert_eq!(
            cfg.shortcut_trigger_mode, "hold",
            "保存失败后内存字段必须回滚为原值"
        );
    }

    // ── rebind 校验:纯修饰键现在合法 + 空非法 ─────────────────────────────

    #[test]
    fn pure_modifier_combo_now_parses_ok() {
        // 旧 is_valid_accelerator 会拒纯修饰键;现在引擎解析即合法。
        assert!(crate::hotkey::parse_hotkey_string("RightSuper+RightAlt").is_some());
        assert!(crate::hotkey::parse_hotkey_string("Fn").is_some());
        // 空/纯空白仍非法(parse 返回 None)。
        assert!(crate::hotkey::parse_hotkey_string("").is_none());
    }

    #[test]
    fn validate_rebind_rejects_unparseable() {
        let err = validate_rebind("ZZZ-nope", &["CmdOrCtrl+Shift+M"]).unwrap_err();
        assert!(err.contains("无法识别"), "应指明无法识别: {err}");
    }

    #[test]
    fn validate_rebind_accepts_pure_modifier_and_disjoint() {
        // 纯修饰键合法;与另一键无包含关系 → 放行。
        assert!(validate_rebind("RightSuper+RightAlt", &["CmdOrCtrl+Shift+M"]).is_ok());
        // 部分重叠但互不为子集(共享 Control,各自另有一键)→ 放行。
        assert!(validate_rebind("Control+A", &["Control+B"]).is_ok());
    }

    // ── 子集/超集包含冲突守卫(配置层挡掉 double-fire) ───────────────────

    #[test]
    fn validate_rebind_rejects_strict_subset_of_other() {
        // 新组合是另一键的严格子集:按下另一键时新组合也满足 → 会同时触发。
        let err = validate_rebind("Control+Shift", &["Control+Shift+Space"]).unwrap_err();
        assert!(err.contains("包含关系"), "应指明包含关系: {err}");
    }

    #[test]
    fn validate_rebind_rejects_strict_superset_of_other() {
        // 反向:新组合是另一键的严格超集。
        let err = validate_rebind("Control+Shift+Space", &["Control+Shift"]).unwrap_err();
        assert!(err.contains("包含关系"), "应指明包含关系: {err}");
    }

    #[test]
    fn validate_rebind_rejects_equal_keyset() {
        // 完全相同的键集(相等 = 互为子集)——最极端的 double-fire,必须拒。
        // 用同一字符串,避免 CmdOrCtrl 在 macOS/非 macOS 上解析成不同键集。
        let err = validate_rebind("Control+Shift+M", &["Control+Shift+M"]).unwrap_err();
        assert!(err.contains("包含关系"), "应指明包含关系: {err}");
    }

    #[test]
    fn validate_rebind_ignores_unparseable_other() {
        // 另一键当前不可解析(空/非法)→ 无冲突可言,只要新值本身合法即放行。
        assert!(validate_rebind("Control+Shift+Space", &[""]).is_ok());
        assert!(validate_rebind("Control+Shift+Space", &["ZZZ-nope"]).is_ok());
    }

    #[test]
    fn validate_rebind_checks_all_other_accels() {
        // 与列表中任意一个存在包含关系即拒,不止查第一个。
        let err = validate_rebind("Control+Shift+M", &["Control+Shift+Space", "Control+Shift+M"])
            .unwrap_err();
        assert!(err.contains("包含关系"), "应指明包含关系: {err}");
        // 与列表里所有项都无冲突才放行。
        assert!(
            validate_rebind("Control+Shift+M", &["Control+Shift+Space", "Control+Shift+R"])
                .is_ok()
        );
    }
}
