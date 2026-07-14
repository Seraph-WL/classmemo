//! 全局热键引擎。
//!
//! 用 keytap 的 observe-only 原始键盘事件流替换 tauri-plugin-global-shortcut,
//! 支持纯修饰键组合与左右修饰键区分。子模块私有,对 crate
//! 暴露的 API 从这里 re-export。
//!
//! 原子切换后本模块已被 lib.rs(setup_keytap_hotkeys /
//! hotkey_active)与 shortcuts.rs(parse_hotkey_string / reload_hotkey_bindings /
//! record_combination / ensure_hotkey_active / HotkeyConfig)全面接线,移植期
//! 的模块级 `#![allow(dead_code)]` / `#![allow(unused_imports)]` 已移除,不再
//! 需要掩盖"未接线"噪声。

mod label;
mod listener;
mod matcher;
mod parse;
mod recorder;

use std::collections::BTreeSet;
use std::sync::{Arc, Mutex, RwLock};

use crossbeam_channel::Sender as CrossbeamSender;
use keytap::Key;
use tauri::{AppHandle, Manager};

// format_hotkey_label:后端暂无消费者(标签渲染在前端 JS 侧),
// 移植保留其可信实现;narrow-scope 放行未接线的 re-export 告警,不退回模块级
// blanket allow。ensure_hotkey_active(reinit_hotkey)、reset_recording
// (record_hotkey 收尾清 matcher)均已接线消费。
#[allow(unused_imports)]
pub use label::format_hotkey_label;
pub use listener::{ensure_hotkey_active, reset_recording};
pub use matcher::MatcherState;
pub use parse::parse_hotkey_string;
pub(crate) use recorder::record_combination;

// 共享类型:这三个纯数据类型被 matcher 先行引用,与依赖 recorder/listener 的
// HotkeyConfigInner / HotkeyManager / create_config / setup / 热重载 / re-export
// 等其余部分分开,提前落在此处。

/// 录音键触发方式(与 config.shortcut_trigger_mode 对应)。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HotkeyMode {
    Toggle,
    Hold,
}

impl HotkeyMode {
    pub fn from_str(s: &str) -> Self {
        if s == "hold" {
            HotkeyMode::Hold
        } else {
            HotkeyMode::Toggle
        }
    }
}

/// 绑定的动作类型:录音键(用 mode)或面板键/今日待办键(one-shot)。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BindingAction {
    Record,
    Panel,
    Today,
}

/// 一条已解析的热键绑定:键集 + 触发方式 + 动作。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HotkeyBinding {
    pub keys: BTreeSet<Key>,
    pub mode: HotkeyMode,
    pub action: BindingAction,
}

/// 可热更新的共享热键配置。
#[derive(Debug)]
pub struct HotkeyConfigInner {
    pub bindings: Vec<HotkeyBinding>,
    /// keytap 监听线程是否在跑(false = tap 创建失败,通常是缺辅助功能权限)。
    pub tap_active: bool,
    /// UI 改键录制进行中:常驻 listener 把事件转发给 recorder 而非匹配绑定。
    pub recording: bool,
    /// 录制期间的中继通道(见 recorder::record_combination)。
    pub record_tx: Option<CrossbeamSender<keytap::Event>>,
    /// 匹配状态机(与本锁同持,便于带外 reset)。
    pub matcher: MatcherState,
}

pub type HotkeyConfig = Arc<RwLock<HotkeyConfigInner>>;

/// 管理监听线程生命周期(线程随进程存活,Drop 不停线程——全局热键需全程可用)。
pub struct HotkeyManager {
    _config: HotkeyConfig,
}

/// Tauri 托管态:让 manager 活到 app 退出。
pub struct HotkeyManagerState {
    pub _inner: Mutex<HotkeyManager>,
}

fn create_config(bindings: Vec<HotkeyBinding>) -> HotkeyConfig {
    Arc::new(RwLock::new(HotkeyConfigInner {
        bindings,
        tap_active: false,
        recording: false,
        record_tx: None,
        matcher: MatcherState::new(),
    }))
}

/// 从三个 accelerator 字符串 + 触发方式构建绑定(能解析的才加入,最多三条)。
pub fn build_bindings(record: &str, panel: &str, today: &str, mode: &str) -> Vec<HotkeyBinding> {
    let mut out = Vec::new();
    if let Some(keys) = parse_hotkey_string(record) {
        out.push(HotkeyBinding {
            keys,
            mode: HotkeyMode::from_str(mode),
            action: BindingAction::Record,
        });
    } else if !record.trim().is_empty() {
        log::warn!(target: "Hotkey", "[classmemo] 录音键无法解析,已跳过: '{record}'");
    }
    if let Some(keys) = parse_hotkey_string(panel) {
        out.push(HotkeyBinding {
            keys,
            mode: HotkeyMode::Toggle,
            action: BindingAction::Panel,
        });
    } else if !panel.trim().is_empty() {
        log::warn!(target: "Hotkey", "[classmemo] 面板键无法解析,已跳过: '{panel}'");
    }
    if let Some(keys) = parse_hotkey_string(today) {
        out.push(HotkeyBinding {
            keys,
            mode: HotkeyMode::Toggle,
            action: BindingAction::Today,
        });
    } else if !today.trim().is_empty() {
        log::warn!(target: "Hotkey", "[classmemo] 今日待办键无法解析,已跳过: '{today}'");
    }
    out
}

/// 热重载绑定(tap 保持运行,只换共享状态里的模式)。改键/切触发方式后调用。
pub fn reload_bindings(config: &HotkeyConfig, record: &str, panel: &str, today: &str, mode: &str) {
    let new_bindings = build_bindings(record, panel, today, mode);
    let mut cfg = config.write().unwrap();
    if cfg.bindings == new_bindings {
        return;
    }
    log::debug!(target: "Hotkey", "[classmemo] 热键绑定变更,加载 {} 条", new_bindings.len());
    cfg.bindings = new_bindings;
    // 绑定集变了,清掉 matcher 里可能残留的 held/录音状态,避免旧键卡住。
    cfg.matcher.reset_recording();
}

/// 从当前 AppState 读配置并热重载。
pub fn reload_hotkey_bindings(app: &AppHandle) {
    let Some(hc) = app.try_state::<HotkeyConfig>() else {
        log::error!(target: "Hotkey", "[classmemo] HotkeyConfig 未托管,跳过热重载");
        return;
    };
    let state = app.state::<crate::AppState>();
    let (record, panel, today, mode) = {
        let cfg = state.config.read().unwrap();
        (
            cfg.shortcut_record.clone(),
            cfg.shortcut_open_panel.clone(),
            cfg.shortcut_open_today.clone(),
            cfg.shortcut_trigger_mode.clone(),
        )
    };
    reload_bindings(&hc, &record, &panel, &today, &mode);
}

/// 启动 keytap 监听。读配置、建绑定、起常驻线程,把共享 config 与 manager
/// 托管进 Tauri state。权限缺失时 listener 返回无活动监听的 manager(不阻断启动)。
pub fn setup_keytap_hotkeys(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let (record, panel, today, mode) = {
        let state = app.state::<crate::AppState>();
        let cfg = state.config.read().unwrap();
        (
            cfg.shortcut_record.clone(),
            cfg.shortcut_open_panel.clone(),
            cfg.shortcut_open_today.clone(),
            cfg.shortcut_trigger_mode.clone(),
        )
    };
    let bindings = build_bindings(&record, &panel, &today, &mode);
    let hotkey_config = create_config(bindings);
    let manager = listener::start_hotkey_listener(hotkey_config.clone(), app.clone())
        .map_err(|e| format!("keytap init failed: {e:?}"))?;
    app.manage(hotkey_config);
    app.manage(HotkeyManagerState {
        _inner: Mutex::new(manager),
    });
    Ok(())
}

/// 引擎是否生效(监听线程在跑)。get_hotkey_status 命令与 BallWindow 提示的真相源。
pub fn hotkey_active(config: &HotkeyConfig) -> bool {
    config.read().unwrap().tap_active
}

#[cfg(test)]
mod tests {
    use super::*;
    use keytap::Key;

    #[test]
    fn build_bindings_makes_record_panel_and_today() {
        let b = build_bindings(
            "CmdOrCtrl+Shift+Space",
            "CmdOrCtrl+Shift+M",
            "CmdOrCtrl+Shift+T",
            "toggle",
        );
        assert_eq!(b.len(), 3);
        assert_eq!(b[0].action, BindingAction::Record);
        assert_eq!(b[0].mode, HotkeyMode::Toggle);
        assert_eq!(b[1].action, BindingAction::Panel);
        assert_eq!(b[2].action, BindingAction::Today);
    }

    #[test]
    fn build_bindings_hold_mode_and_pure_modifier_record() {
        let b = build_bindings(
            "RightSuper+RightAlt",
            "CmdOrCtrl+Shift+M",
            "CmdOrCtrl+Shift+T",
            "hold",
        );
        assert_eq!(b[0].mode, HotkeyMode::Hold);
        assert_eq!(b[0].keys, BTreeSet::from([Key::MetaRight, Key::AltRight]));
    }

    #[test]
    fn build_bindings_skips_unparseable() {
        let b = build_bindings("ZZZ-nope", "CmdOrCtrl+Shift+M", "CmdOrCtrl+Shift+T", "toggle");
        assert_eq!(b.len(), 2);
        assert_eq!(b[0].action, BindingAction::Panel);
        assert_eq!(b[1].action, BindingAction::Today);
    }

    #[test]
    fn build_bindings_legacy_and_side_specific_record() {
        // 旧默认值(CmdOrCtrl 别名)+ 面板键 + 今日待办键都解析成功,恰好三条绑定。
        let b = build_bindings(
            "Control+Shift+Space",
            "MetaLeft+Shift+M",
            "MetaLeft+Shift+T",
            "toggle",
        );
        assert_eq!(b.len(), 3);
        assert_eq!(
            b[0].keys,
            BTreeSet::from([Key::ControlLeft, Key::ShiftLeft, Key::Space])
        );
        assert_eq!(b[0].action, BindingAction::Record);
        assert_eq!(b[1].action, BindingAction::Panel);
        assert_eq!(b[2].action, BindingAction::Today);
    }

    #[test]
    fn reload_bindings_updates_shared_state() {
        let config = create_config(vec![]);
        reload_bindings(&config, "Control+A", "Control+M", "Control+T", "hold");
        let cfg = config.read().unwrap();
        assert_eq!(cfg.bindings.len(), 3);
        assert_eq!(cfg.bindings[0].mode, HotkeyMode::Hold);
    }

    #[test]
    fn reload_bindings_swaps_previous_bindings() {
        // 先装一组,再热重载成另一组:绑定被整体替换,键集随之更新。
        let config = create_config(build_bindings(
            "Control+A",
            "Control+M",
            "Control+T",
            "toggle",
        ));
        reload_bindings(&config, "F13", "F14", "F15", "hold");
        let cfg = config.read().unwrap();
        assert_eq!(cfg.bindings.len(), 3);
        assert_eq!(cfg.bindings[0].keys, BTreeSet::from([Key::F13]));
        assert_eq!(cfg.bindings[0].mode, HotkeyMode::Hold);
        assert_eq!(cfg.bindings[1].keys, BTreeSet::from([Key::F14]));
        assert_eq!(cfg.bindings[1].action, BindingAction::Panel);
        assert_eq!(cfg.bindings[2].keys, BTreeSet::from([Key::F15]));
        assert_eq!(cfg.bindings[2].action, BindingAction::Today);
    }

    #[test]
    fn hotkey_active_defaults_false() {
        let config = create_config(vec![]);
        assert!(!hotkey_active(&config));
    }
}
