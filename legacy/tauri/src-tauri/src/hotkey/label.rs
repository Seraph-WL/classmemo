//! Hotkey display labels for the settings UI.
//!
//! 备注:标签渲染目前在前端 JS 侧完成(`normalizeHotkeyLabel`),
//! 后端这份镜像实现暂无 crate 内消费者。移植保留(与前端逻辑
//! 对照的可信实现,含完整单测)。放行采用**单个** narrow-scope
//! `#[allow(dead_code)]`——只挂在入口 `format_hotkey_label` 上:它被放行后即成
//! dead-code 分析的 root,其唯一调用者链上的 `normalize_hotkey_key` 随之被视为
//! 存活(实测:两函数都去掉 allow 则各报一次 never used;仅保留
//! `format_hotkey_label` 的 allow 则零警告)。刻意不退回 hotkey/mod.rs 的模块级
//! blanket allow——后者会连带掩盖整个引擎的真 dead_code,这里只精确放行确知
//! 未接线的展示辅助。

/// Map one accelerator token to the display label the settings UI shows.
/// Mirrors the frontend `normalizeHotkeyLabel` so the overlay label matches
/// system settings. Compiled per target OS: macOS renders Apple symbols
/// (⌃ ⇧ ⌥ ⌘), Windows renders its native labels (Ctrl / Shift / Alt / Win).
/// 无独立 allow:靠下方 `format_hotkey_label`(唯一调用者、已放行)保持存活。
pub fn normalize_hotkey_key(key: &str) -> &str {
    // [windows_label, macos_symbol], indexed by the compiled target OS.
    let idx = cfg!(target_os = "macos") as usize;
    match key {
        // CmdOrCtrl resolves to Ctrl on Windows (accelerator convention).
        "CmdOrCtrl" | "CommandOrControl" | "Command" | "Cmd" | "Meta" => ["Ctrl", "⌘"][idx],
        "Control" | "Ctrl" => ["Ctrl", "⌃"][idx],
        "Shift" => ["Shift", "⇧"][idx],
        "Alt" | "Option" => ["Alt", "⌥"][idx],
        "Space" => "␣",
        "ControlLeft" => ["L Ctrl", "L ⌃"][idx],
        "ControlRight" => ["R Ctrl", "R ⌃"][idx],
        "ShiftLeft" => ["L Shift", "L ⇧"][idx],
        "ShiftRight" => ["R Shift", "R ⇧"][idx],
        "AltLeft" => ["L Alt", "L ⌥"][idx],
        "AltRight" => ["R Alt", "R ⌥"][idx],
        "MetaLeft" => ["L Win", "L ⌘"][idx],
        "MetaRight" => ["R Win", "R ⌘"][idx],
        other => other,
    }
}

/// Format an accelerator string ("AltRight", "Control+Space") into the display
/// label shown in settings. Per-platform via `normalize_hotkey_key`: macOS
/// ("R ⌥", "⌃ ␣"), Windows ("R Alt", "Ctrl ␣").
#[allow(dead_code)] // 展示辅助入口,后端暂无消费者;本模块唯一 allow(见模块头)。
pub fn format_hotkey_label(hotkey: &str) -> String {
    hotkey
        .split('+')
        .map(|k| normalize_hotkey_key(k.trim()))
        .collect::<Vec<_>>()
        .join(" ")
}

#[cfg(test)]
mod tests {
    use super::format_hotkey_label;

    #[test]
    fn function_key_passes_through() {
        assert_eq!(format_hotkey_label("F13"), "F13");
    }

    #[test]
    fn sided_modifier_matches_settings_symbol() {
        // Mirrors the frontend normalizeHotkeyLabel.
        if cfg!(target_os = "macos") {
            assert_eq!(format_hotkey_label("AltRight"), "R ⌥");
        } else {
            assert_eq!(format_hotkey_label("AltRight"), "R Alt");
        }
    }

    #[test]
    fn combo_is_symbolized_and_joined() {
        if cfg!(target_os = "macos") {
            assert_eq!(format_hotkey_label("Control+Space"), "⌃ ␣");
            assert_eq!(format_hotkey_label("CmdOrCtrl+Shift+A"), "⌘ ⇧ A");
        } else {
            assert_eq!(format_hotkey_label("Control+Space"), "Ctrl ␣");
            assert_eq!(format_hotkey_label("CmdOrCtrl+Shift+A"), "Ctrl Shift A");
        }
    }

    #[test]
    fn empty_stays_empty() {
        assert_eq!(format_hotkey_label(""), "");
    }
}
