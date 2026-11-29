//! 系统托盘:菜单“打开工作台 / 退出”。主窗口关闭时并不退出进程(见 lib.rs 的
//! `on_window_event`),托盘是重新唤出主窗口或彻底退出应用的唯一入口。

use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    AppHandle,
};

pub fn setup(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "打开工作台", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &quit])?;
    TrayIconBuilder::with_id("main-tray")
        .icon(app.default_window_icon().unwrap().clone())
        .menu(&menu)
        .on_menu_event(|app, e| match e.id.as_ref() {
            // 找回主窗口的逻辑与 macOS Dock 图标重新点击
            // (`lib.rs` 的 `RunEvent::Reopen` 分支)共用 `show_main_window`
            // ——之前这里只有 show+focus 两步,漏掉了"窗口曾被最小化"这个
            // 情形的 unminimize,现在统一走同一个 helper,两条入口永远
            // 一致。
            "open" => crate::show_main_window(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .build(app)?;
    Ok(())
}
