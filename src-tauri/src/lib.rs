mod asr;
mod audio;
mod config;
mod dashboard;
mod data;
mod feedback;
mod hotwords;
mod llm;
pub mod matcher;
mod models;
pub mod pipeline;
pub mod parser;
mod permissions;
mod recorder;
mod session;
pub mod store;
mod students_api;
mod shortcuts;
mod hotkey;
mod tray;

use config::{AppConfig, Template, SECRET_DOUBAO_API_KEY, SECRET_DOUBAO_TOKEN};
use llm::{LlmClient, LlmParams, LlmTestResult};
use serde::Deserialize;
use serde_json::json;
use session::{cancel_recording, start_recording, stop_recording, Session};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::RwLock;
use tauri::{AppHandle, Emitter, Manager};

pub struct AppState {
    pub config: RwLock<AppConfig>,
    pub config_dir: std::path::PathBuf,
}

#[tauri::command]
fn get_config(state: tauri::State<AppState>) -> AppConfig {
    // config.json 直存密钥明文,而 get_config 会下发给全部 4 个
    // 窗口(挂载即调用)。返回剔除密钥的副本,恢复"配置下发不含密钥"不变式:
    // 前端从不读这些字段(密钥只经白名单命令 reveal_secret 的小眼睛回显取回),
    // 不必把明文送进 webview 的 JS 堆。见 AppConfig::redacted。
    state.config.read().unwrap().redacted()
}

/// `get_data_paths` 的返回体:设置 → 数据与隐私 页只展示
/// 这两条真实路径 + "打开文件夹"按钮(`@tauri-apps/plugin-opener` 的
/// `openPath`),不做数据库/导出导入/清空——那些等后续数据层扩展。
#[derive(Debug, serde::Serialize)]
pub struct DataPathsDto {
    /// `config.json` 所在目录(即 `AppState::config_dir`,来自
    /// `app.path().app_config_dir()`)。
    pub config_dir: String,
    /// 本地模型文件所在目录(`models::model_dir`/`models_root` 的父目录约定,
    /// 即 `app.path().app_data_dir()?.join("models")`——与 `models.rs` 的
    /// `list_models`/`download_model` 等命令使用同一份 `app_data_dir()`,
    /// 这里只是多拼一层 `"models"` 用于展示,不影响 `models.rs` 的实际路径
    /// 计算逻辑(那边仍各自调用 `app.path().app_data_dir()`)。
    pub models_dir: String,
    /// 滚动日志文件所在目录(`feedback::init_logging`
    /// 落盘到的同一个 `<config_dir>/logs`),供"帮助与反馈"的"打开日志
    /// 目录"按钮使用。
    pub logs_dir: String,
    /// SQLite 数据库文件路径(`<config_dir>/classmemo.db`)。
    pub db_path: String,
}

/// 数据与隐私页(详见 `DataTab.tsx`):展示 config 目录 + models
/// 目录两条真实路径。目录可能尚不存在(例如从未下载过任何本地模型),这里
/// 只做路径拼接与展示,不负责创建——"打开文件夹"若目录不存在会在前端捕获
/// `openPath` 的错误并提示,而不是在这里静默 `create_dir_all`
/// (避免用户点一下"数据与隐私"页就在磁盘上产生空目录)。
#[tauri::command]
fn get_data_paths(app: AppHandle, state: tauri::State<AppState>) -> Result<DataPathsDto, String> {
    let app_data = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(DataPathsDto {
        config_dir: state.config_dir.to_string_lossy().into_owned(),
        models_dir: app_data.join("models").to_string_lossy().into_owned(),
        logs_dir: state.config_dir.join("logs").to_string_lossy().into_owned(),
        db_path: state.config_dir.join("classmemo.db").to_string_lossy().into_owned(),
    })
}

#[tauri::command]
fn set_doubao_credentials(
    state: tauri::State<AppState>,
    app_id: String,
    token: String,
) -> Result<(), String> {
    // App ID + Access Token 一并落盘 config.json(Token 从钥匙串
    // 迁回),经 persist_with_revert 保证内存/磁盘一致、落盘失败整体回滚。
    config::persist_with_revert(&state.config, &state.config_dir, move |cfg| {
        cfg.doubao_app_id = app_id;
        cfg.set_secret(SECRET_DOUBAO_TOKEN, &token);
        Ok(())
    })
}

/// `save_doubao_config` 的入参:5 个非密态豆包连接字段 + `doubao_app_id`
/// (App ID 本身不是密钥,历史上就和 Token 分开存 `config.json` / 钥匙串)。
#[derive(Debug, Deserialize)]
pub struct DoubaoConfigPatch {
    pub doubao_app_id: String,
    pub doubao_url: String,
    pub doubao_resource_id: String,
    pub doubao_model_name: String,
    pub doubao_model_version: String,
    pub doubao_auth_mode: String,
}

/// 保存豆包连接配置(不含密钥):App ID + 5 个非密态字段,整体落盘 `config.json`。
/// 密钥(Access Token / API Key)分别经 `set_doubao_credentials` /
/// `set_doubao_api_key` 写入 `config.json` 的密钥字段。
#[tauri::command]
fn save_doubao_config(
    state: tauri::State<AppState>,
    cfg_patch: DoubaoConfigPatch,
) -> Result<(), String> {
    config::persist_with_revert(&state.config, &state.config_dir, move |cfg| {
        cfg.doubao_app_id = cfg_patch.doubao_app_id;
        cfg.doubao_url = cfg_patch.doubao_url;
        cfg.doubao_resource_id = cfg_patch.doubao_resource_id;
        cfg.doubao_model_name = cfg_patch.doubao_model_name;
        cfg.doubao_model_version = cfg_patch.doubao_model_version;
        cfg.doubao_auth_mode = cfg_patch.doubao_auth_mode;
        Ok(())
    })
}

/// 写入新版鉴权(单一 API Key)密钥到 `config.json` 的 `doubao_api_key` 字段
/// (从系统钥匙串迁回;经 persist_with_revert 落盘并 0600)。
#[tauri::command]
fn set_doubao_api_key(state: tauri::State<AppState>, api_key: String) -> Result<(), String> {
    config::persist_with_revert(&state.config, &state.config_dir, move |cfg| {
        cfg.set_secret(SECRET_DOUBAO_API_KEY, &api_key);
        Ok(())
    })
}

/// 豆包两个密钥槶(Access Token / API Key)是否已保存的安全 DTO(镜像
/// `get_llm_key_status`,同样不返回明文)。AsrTab 小眼睛用它决定:
/// 未睁眼、输入未被用户编辑时,掩码占位符要不要显示「●●●●(已保存)」;睁眼时
/// 要不要调用 `reveal_secret` 取回明文。
#[derive(Debug, serde::Serialize)]
pub struct DoubaoKeyStatusDto {
    pub has_token: bool,
    pub has_api_key: bool,
}

/// 查询豆包两个密钥槶是否已保存(读 `config.json` 密钥字段,不返回明文)。
#[tauri::command]
fn get_doubao_key_status(state: tauri::State<AppState>) -> DoubaoKeyStatusDto {
    let cfg = state.config.read().unwrap();
    DoubaoKeyStatusDto {
        has_token: cfg.secret(SECRET_DOUBAO_TOKEN).is_some(),
        has_api_key: cfg.secret(SECRET_DOUBAO_API_KEY).is_some(),
    }
}

/// `reveal_secret` 命令的核心逻辑(密钥回显小眼睛):拆出便于单测——不
/// 依赖 `tauri::State`,直接接收 `&AppConfig`(密钥已从钥匙串
/// 迁回 config 字段,单测直接构造 `AppConfig` 即可,不再需要 mock store)。
/// 白名单校验见 [`config::is_valid_secret_kind`];通过白名单但 config 里该
/// 字段为空 → `Err("未保存")`,与豆包/LLM 密钥输入框「留空则不修改已保存的
/// 密钥」这套语义共用同一份"未保存"文案。
fn reveal_secret_core(cfg: &AppConfig, kind: &str) -> Result<String, String> {
    if !config::is_valid_secret_kind(kind) {
        return Err(format!("不支持的密钥类型: {kind}"));
    }
    cfg.secret(kind).ok_or_else(|| "未保存".to_string())
}

/// 密钥回显守卫命令:小眼睛睁开、且用户尚未输入(留空)时,前端据此
/// 从 `config.json` 取回已保存的明文用于展示(之后可编辑,睁眼态直接暴露真实
/// 值,闭眼态照常掩码)。**严格白名单**——见 [`config::is_valid_secret_kind`]——
/// 只放行 `doubao_token`/`doubao_api_key`/7 个已知服务商的
/// `llm_key_<provider>`,不接受任意 kind,不能借这个命令读到白名单之外的
/// 任何 config 字段。
#[tauri::command]
fn reveal_secret(state: tauri::State<AppState>, kind: String) -> Result<String, String> {
    reveal_secret_core(&state.config.read().unwrap(), &kind)
}

/// `set_theme`/`save_general_settings` 共用的落盘失败回滚 helper 之一:
/// 镜像 `shortcuts.rs` 的 `persist_kind_accel`/`persist_trigger_mode`——先在
/// 内存里换新值,`config::save` 失败就把内存换回旧值再报错,绝不允许内存与
/// 磁盘各自持有不同的值(此前这两个命令是
/// "先改内存、再落盘、落盘失败只把错误透传给前端"——UI 会显示保存失败,但
/// 内存里的 `AppConfig`已经是新值,后续任何读取/再次保存都会把这个从未真正
/// 落盘过的值当成"当前值",与磁盘上的旧值不一致)。
fn persist_theme(
    cfg: &mut AppConfig,
    config_dir: &std::path::Path,
    theme: &str,
) -> Result<(), String> {
    let old = std::mem::replace(&mut cfg.theme, theme.to_string());
    if let Err(e) = config::save(config_dir, cfg) {
        cfg.theme = old;
        return Err(format!("配置保存失败,主题未更改: {e}"));
    }
    Ok(())
}

/// 把 app 主题(三档 light/dark/auto)映射到**主窗口原生标题栏**外观
/// (NSWindow appearance):light/dark 显式设定,auto(及未知值)→ `None` 交还
/// 系统跟随 `prefers-color-scheme`(与 theme.css `[data-theme=auto]` 同源)。
/// 纯前端 `getCurrentWindow().setTheme()` 未能改标题栏明暗,改在
/// Rust 侧设更可靠。仅主窗口有原生标题栏(ball/panel/strip 是无边框透明窗);
/// 找不到窗口 / 调用失败只告警不阻断(顶多标题栏明暗回退,不影响功能)。
fn apply_main_window_theme(app: &AppHandle, theme: &str) {
    let native = match theme {
        "light" => Some(tauri::Theme::Light),
        "dark" => Some(tauri::Theme::Dark),
        _ => None,
    };
    if let Some(win) = app.get_webview_window("main") {
        if let Err(e) = win.set_theme(native) {
            log::warn!("[classmemo] 设置主窗口标题栏主题失败(明暗可能不同步,不影响功能): {e}");
        }
    }
}

/// 主题三档切换:校验取值、落盘 config、广播 `theme:changed` 到全部窗口
/// (ball/panel/strip 经 `src/lib/theme.ts` 的 `initTheme()` 订阅;主窗口自身的
/// 三段开关状态也依赖这个事件保持与其它入口一致),并同步主窗口原生标题栏外观。
#[tauri::command]
fn set_theme(app: AppHandle, state: tauri::State<AppState>, theme: String) -> Result<(), String> {
    if !config::is_valid_theme(&theme) {
        return Err(format!("invalid theme: {theme}"));
    }
    {
        let mut cfg = state.config.write().unwrap();
        persist_theme(&mut cfg, &state.config_dir, &theme)?;
    }
    apply_main_window_theme(&app, &theme);
    let _ = app.emit("theme:changed", json!({ "theme": theme }));
    Ok(())
}

/// `save_general_settings` 的落盘失败回滚 helper(见 `persist_theme` 顶部
/// 注释,同一动机):两个字段一起换新、一起在失败时回滚,不会出现"只有
/// `play_sounds` 回滚了、`show_ball` 却留在新值"这种半吊子状态。
fn persist_general_settings(
    cfg: &mut AppConfig,
    config_dir: &std::path::Path,
    play_sounds: bool,
    show_ball: bool,
) -> Result<(), String> {
    let old_play_sounds = std::mem::replace(&mut cfg.play_sounds, play_sounds);
    let old_show_ball = std::mem::replace(&mut cfg.show_ball, show_ball);
    if let Err(e) = config::save(config_dir, cfg) {
        cfg.play_sounds = old_play_sounds;
        cfg.show_ball = old_show_ball;
        return Err(format!("配置保存失败,通用设置未更改: {e}"));
    }
    Ok(())
}

/// 通用设置(提示音效 + 显示悬浮球),落盘 + 广播 `settings:changed` 到全部窗口:
/// - `play_sounds`:提示音播放若挂在 Rust 侧 rodio(见
///   `recording::cue`/`sound.rs`),会碰到挂在 `session.rs`(本任务禁止
///   改动)的那条链路;故本项目把"录音开始/结束播放提示音"移到前端——仅 BallWindow
///   接音效(避免与录音条双响),监听 `recorder:state`,读一次本字段的初值
///   再订阅 `settings:changed` 保持同步,决定是否播放(WebAudio 短促合成音),
///   rationale 见 `src/lib/sound.ts`。
/// - `show_ball`:`PanelWindow.tsx` 的 show/hide-ball 协调逻辑读同一事件,
///   `show_ball == false` 时放弃"录音结束后重新亮出悬浮球"这一步,避免
///   把用户主动关闭的悬浮球强行拉回来。
#[tauri::command]
fn save_general_settings(
    app: AppHandle,
    state: tauri::State<AppState>,
    play_sounds: bool,
    show_ball: bool,
) -> Result<(), String> {
    {
        let mut cfg = state.config.write().unwrap();
        persist_general_settings(&mut cfg, &state.config_dir, play_sounds, show_ball)?;
    }
    let _ = app.emit(
        "settings:changed",
        json!({ "play_sounds": play_sounds, "show_ball": show_ball }),
    );
    Ok(())
}

/// `save_download_source` 的核心落盘逻辑(模型下载源)。校验已在
/// 调用方(`save_download_source` 命令)做过,这里的 `mutate` 是纯粹赋值,
/// 不会失败,故直接走 `config::persist_with_revert`(而不是像
/// `persist_general_settings` 那样手写一份等价的回滚逻辑——两个字段都是简单
/// 赋值,没有 `persist_general_settings` 那种"字段少、已有测试、合并收益不大"
/// 的历史包袱,新命令直接用收敛后的 helper)。
fn persist_download_source(
    cfg_lock: &RwLock<AppConfig>,
    config_dir: &std::path::Path,
    source: &str,
    mirror_prefix: &str,
) -> Result<(), String> {
    config::persist_with_revert(cfg_lock, config_dir, |cfg| {
        cfg.download_source = source.to_string();
        cfg.download_mirror_prefix = mirror_prefix.to_string();
        Ok(())
    })
}

/// 模型下载源(通用页「模型下载源」行):官方(默认)/ 国内镜像 /
/// 自定义前缀。**立即生效于下一次下载**——`models::download_model`/
/// `models::retry_vad_download` 在发起下载的那一刻读取本配置改写 URL(见
/// `models::rewrite_url` 顶部文档);已在下载中的任务此刻已经把 URL 解析
/// 定死,不受影响,这是刻意的取舍而非 bug(切换下载源不应该也不需要中断/
/// 重启一个正在进行的下载)。
#[tauri::command]
fn save_download_source(
    app: AppHandle,
    state: tauri::State<AppState>,
    source: String,
    mirror_prefix: String,
) -> Result<(), String> {
    if !config::is_valid_download_source(&source) {
        return Err(format!("未知下载源: {source}"));
    }
    persist_download_source(&state.config, &state.config_dir, &source, &mirror_prefix)?;
    let _ = app.emit("settings:changed", json!({ "download_source": source }));
    Ok(())
}

/// `save_close_behavior` 的核心落盘逻辑(关闭主窗口行为可选)。
/// 校验已在调用方(`save_close_behavior` 命令)做过,这里的 `mutate` 是纯粹
/// 赋值,不会失败。
fn persist_close_behavior(
    cfg_lock: &RwLock<AppConfig>,
    config_dir: &Path,
    behavior: &str,
) -> Result<(), String> {
    config::persist_with_revert(cfg_lock, config_dir, |cfg| {
        cfg.close_behavior = behavior.to_string();
        Ok(())
    })
}

/// 关闭主窗口时的行为(通用页「关闭主窗口时」行):最小化到
/// 托盘(默认)或直接退出。**实时生效**——不重新注册任何东西,只是把新值
/// 落盘;`on_window_event` 的 `CloseRequested` 分支每次触发都重新读取
/// `AppState.config` 里的当前值决定分支(见 [`close_action_for`]),不需要
/// 像快捷键那样在切换时额外做一次运行时动作。
#[tauri::command]
fn save_close_behavior(
    app: AppHandle,
    state: tauri::State<AppState>,
    behavior: String,
) -> Result<(), String> {
    if !config::is_valid_close_behavior(&behavior) {
        return Err(format!("未知关闭行为: {behavior}"));
    }
    persist_close_behavior(&state.config, &state.config_dir, &behavior)?;
    let _ = app.emit("settings:changed", json!({ "close_behavior": behavior }));
    Ok(())
}

/// 主窗口 `CloseRequested` 该走哪个分支。从 `on_window_event`
/// 闭包里拆出来的纯函数,不需要真实的 `tauri::Window`/`Event` 就能单测。
/// 未知取值(正常情况下不会出现——写入前已经过 `is_valid_close_behavior`
/// 校验,这里只是防御性兜底)一律按最保守的"收进托盘"处理,不会因为一条
/// 脏配置值就把应用直接退出。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CloseAction {
    HideToTray,
    Quit,
}

fn close_action_for(close_behavior: &str) -> CloseAction {
    if close_behavior == config::CLOSE_BEHAVIOR_QUIT {
        CloseAction::Quit
    } else {
        CloseAction::HideToTray
    }
}

/// 找回主窗口的唯一入口:托盘菜单「打开工作台」与 macOS Dock
/// 图标重新点击(`RunEvent::Reopen`,见本文件底部 `run()` 的 `.run(...)`
/// 回调)共用同一条路径——关闭到托盘后主窗口只是 `hide()`,并没有被销毁,
/// 找回时除了 `show`+`set_focus` 之外还要 `unminimize`(用户可能在关闭前
/// 先把窗口最小化过,`hide()` 不会清掉这个状态,单纯 `show()` 找不回一个
/// 仍处于最小化状态的窗口)。找不到 "main" 窗口/任一步操作失败都静默忽略
/// (镜像本文件其它地方对窗口操作的处理方式)——没有更好的恢复路径,不该
/// panic 掉整个应用。
fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// 自定义提示音效文件的落地目录:`<config_dir>/sounds/`。
fn custom_sound_dir(config_dir: &Path) -> PathBuf {
    config_dir.join("sounds")
}

/// 清掉 `sounds/` 目录下所有 `custom.*` 文件(不管上次存的是什么扩展名,
/// 换格式后不留旧文件残留)。目录不存在时静默跳过——`set_custom_sound`/
/// `clear_custom_sound` 在从未设置过自定义音效时都会调用到这里。
fn remove_existing_custom_sound_files(dir: &Path) {
    remove_custom_sound_files_except(dir, None);
}

/// `remove_existing_custom_sound_files` 的通用实现:`keep` 给定时跳过文件名
/// 与之完全相等的那一个条目——`set_custom_sound_core` 在把新文件原子
/// `rename` 落地之后,用它清理"扩展名不同的旧 `custom.*` 遗留文件",不能
/// 把刚刚落地的新文件也一并删掉(同扩展名场景下新文件已经在 `rename`
/// 那一步原地替换了旧文件,不会再走到这个清理函数)。
fn remove_custom_sound_files_except(dir: &Path, keep: Option<&str>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let Some(name) = entry.file_name().to_str().map(str::to_string) else {
            continue;
        };
        let is_custom = name.starts_with("custom.");
        let is_kept = keep == Some(name.as_str());
        if is_custom && !is_kept {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

/// `set_custom_sound` 命令的核心逻辑:校验扩展名(白名单)/体积(≤1MB)、把
/// 源文件拷贝进 `<config_dir>/sounds/custom.<ext>`、写入 `custom_sound_file`。
/// 拆出来便于单测——用 `tempfile::tempdir` 造源文件和 config 目录即可,不
/// 需要真实的 Tauri State/AppHandle。
///
/// 任何"删掉磁盘上已存在的旧文件"这类
/// 破坏性操作,都必须放在 `config::persist_with_revert` **成功之后**——
/// 改造前是"先删旧 `custom.*`、拷新文件到 `custom.<ext>`,落盘失败时只把
/// 新拷贝的文件删掉",一旦新旧文件扩展名相同(`dest` 路径完全一致),旧
/// 文件在拷贝那一步就已经被覆盖/删除,落盘失败时根本没有"旧文件"可
/// 恢复,导致 config 在内存与磁盘上都指向一个已被永久删除的文件。现在
/// 改成:先把新文件拷贝进一个不会与旧文件路径冲突的临时名(`.custom.<ext>.new`,
/// 故意不以 `custom.` 开头,不会被上面的清理函数当成"旧 custom 文件"误删),
/// 落盘成功后才用 `rename` 把临时文件原子替换到 `custom.<ext>`(同扩展名时
/// `rename` 本身就会整体替换旧文件,不存在"目标文件短暂不存在"的窗口),
/// 最后再清掉扩展名不同的旧 `custom.*` 遗留文件。落盘失败时只删掉这个
/// 临时文件,旧文件全程未被触碰。返回写入的文件名(`"custom.<ext>"`),供
/// 调用方广播 `settings:changed`。
fn set_custom_sound_core(
    cfg_lock: &RwLock<AppConfig>,
    config_dir: &Path,
    src_path: &Path,
) -> Result<String, String> {
    let ext = src_path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !config::is_valid_sound_extension(&ext) {
        return Err(format!("不支持的音频格式: .{ext}(仅支持 wav/mp3)"));
    }
    let size = std::fs::metadata(src_path)
        .map_err(|e| format!("读取文件失败: {e}"))?
        .len();
    if !config::is_valid_sound_size(size) {
        return Err(format!(
            "文件过大({:.2}MB),请选择 ≤1MB 的音频文件",
            size as f64 / (1024.0 * 1024.0)
        ));
    }
    let dir = custom_sound_dir(config_dir);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let filename = format!("custom.{ext}");
    let dest = dir.join(&filename);
    let tmp_dest = dir.join(format!(".{filename}.new"));
    if let Err(e) = std::fs::copy(src_path, &tmp_dest) {
        // `std::fs::copy` 可能已经在磁盘上创建了 `tmp_dest` 并写入部分字节才
        // 失败(例如磁盘写满/权限在拷贝过程中被收回)——清掉这个残留的临时
        // 文件,否则 `.{filename}.new` 会永久留在 `sounds/` 目录里(不以
        // `custom.` 开头,不会被 `remove_custom_sound_files_except` 扫到,
        // 只能靠用户手动发现并删除)。`remove_file` 本身失败(文件其实没
        // 创建成功)是预期路径,忽略即可。
        let _ = std::fs::remove_file(&tmp_dest);
        return Err(format!("复制文件失败: {e}"));
    }
    let persisted_name = filename.clone();
    if let Err(e) = config::persist_with_revert(cfg_lock, config_dir, move |cfg| {
        cfg.custom_sound_file = persisted_name;
        Ok(())
    }) {
        let _ = std::fs::remove_file(&tmp_dest);
        return Err(e);
    }
    // 落盘已经成功,才做破坏性的文件系统变更。
    if let Err(e) = std::fs::rename(&tmp_dest, &dest) {
        let _ = std::fs::remove_file(&tmp_dest);
        return Err(format!("写入文件失败: {e}"));
    }
    remove_custom_sound_files_except(&dir, Some(&filename));
    Ok(filename)
}

/// 选择本地音频文件作为自定义提示音效。`path` 是前端经
/// `@tauri-apps/plugin-dialog` 的原生文件选择器拿到的绝对路径。校验扩展名
/// (wav/mp3)+ 体积(≤1MB),拷贝进 `<config_dir>/sounds/`,替换旧文件,
/// 广播 `settings:changed` 让 `sound.ts` 立即切到新的播放源。
#[tauri::command]
fn set_custom_sound(
    app: AppHandle,
    state: tauri::State<AppState>,
    path: String,
) -> Result<(), String> {
    let filename = set_custom_sound_core(&state.config, &state.config_dir, Path::new(&path))?;
    let _ = app.emit("settings:changed", json!({ "custom_sound_file": filename }));
    Ok(())
}

/// `clear_custom_sound` 命令的核心逻辑:把 `custom_sound_file` 清空、删掉
/// `sounds/` 目录下的 `custom.*` 文件。拆出来便于单测。
///
/// 改造前是"先删文件、再落盘",落盘失败时
/// 文件已经被无条件删除,内存字段虽然回滚回旧文件名,但那个文件已经不
/// 存在了——零回滚可言。现在改成先落盘(`persist_with_revert` 失败时自己
/// 会把内存字段回滚回旧值,函数在这里直接 `?` 提前返回,文件全程未被
/// 触碰),落盘成功后才删文件;删除这一步本身失败(极罕见,如文件被外部
/// 改动权限)只忽略,不影响返回值——此时 config 已经不再引用它,状态仍
/// 然一致,不会出现"内存/磁盘 config 与实际文件"三者不一致的情况。
fn clear_custom_sound_core(cfg_lock: &RwLock<AppConfig>, config_dir: &Path) -> Result<(), String> {
    config::persist_with_revert(cfg_lock, config_dir, |cfg| {
        cfg.custom_sound_file = String::new();
        Ok(())
    })?;
    remove_existing_custom_sound_files(&custom_sound_dir(config_dir));
    Ok(())
}

/// 清除自定义提示音效,回落到内置合成音(`sound.ts` 的
/// `beep`)。
#[tauri::command]
fn clear_custom_sound(app: AppHandle, state: tauri::State<AppState>) -> Result<(), String> {
    clear_custom_sound_core(&state.config, &state.config_dir)?;
    let _ = app.emit("settings:changed", json!({ "custom_sound_file": "" }));
    Ok(())
}

/// `set_asr_engine` 的核心落盘逻辑(收敛进
/// `config::persist_with_revert`,见其顶部文档——落盘失败时内存回滚为旧值,
/// 不再像改造前那样"内存已换新值、只把保存错误透传给前端")。校验已在
/// 调用方(`set_asr_engine` 命令)做过,这里的 `mutate` 是纯粹赋值,不会失败。
fn persist_asr_engine(
    cfg_lock: &RwLock<AppConfig>,
    config_dir: &std::path::Path,
    engine: &str,
) -> Result<(), String> {
    config::persist_with_revert(cfg_lock, config_dir, |cfg| {
        cfg.asr_engine = engine.to_string();
        Ok(())
    })
}

/// 切换 ASR 引擎(豆包 + 4 个本地引擎),校验取值、落盘、广播 `settings:changed`。
/// **立即生效**:`session::start_recording` 每次录音都重新读一遍 `config` 再按
/// `asr_engine` 分派引擎(见其顶部注释),所以这里只需持久化 + 广播,无需像
/// 快捷键那样重注册。本地引擎未下载时的拦截仍在 `start_recording` 里(下载守卫)。
#[tauri::command]
fn set_asr_engine(
    app: AppHandle,
    state: tauri::State<AppState>,
    engine: String,
) -> Result<(), String> {
    if !config::is_valid_asr_engine(&engine) {
        return Err(format!("invalid asr engine: {engine}"));
    }
    persist_asr_engine(&state.config, &state.config_dir, &engine)?;
    let _ = app.emit("settings:changed", json!({ "asr_engine": engine }));
    Ok(())
}

/// `save_asr_params` 的核心落盘逻辑(收敛进
/// `config::persist_with_revert`)。解析失败(未知 section / JSON 结构不匹配)
/// 在 `mutate` 内部提前 `Err`——helper 据此整体回滚且不触发落盘,与改造前
/// "解析失败 = 零副作用"的语义一致。
fn persist_asr_params(
    cfg_lock: &RwLock<AppConfig>,
    config_dir: &std::path::Path,
    section: &str,
    params: serde_json::Value,
) -> Result<(), String> {
    config::persist_with_revert(cfg_lock, config_dir, |cfg| {
        match section {
            "doubao" => {
                cfg.doubao_params = serde_json::from_value(params).map_err(|e| e.to_string())?
            }
            "doubao_custom" => {
                cfg.doubao_custom_fields =
                    serde_json::from_value(params).map_err(|e| e.to_string())?
            }
            "sense_voice" => {
                cfg.sense_voice_params =
                    serde_json::from_value(params).map_err(|e| e.to_string())?
            }
            "zipformer" => {
                cfg.zipformer_params = serde_json::from_value(params).map_err(|e| e.to_string())?
            }
            "funasr" => {
                cfg.funasr_params = serde_json::from_value(params).map_err(|e| e.to_string())?
            }
            "qwen3" => {
                cfg.qwen3_params = serde_json::from_value(params).map_err(|e| e.to_string())?
            }
            "common" => {
                cfg.asr_common = serde_json::from_value(params).map_err(|e| e.to_string())?
            }
            other => return Err(format!("未知参数分区: {other}")),
        }
        Ok(())
    })
}

/// 保存某一分区的识别参数(**整段替换**:前端持有该分区完整结构,编辑后回传)。
/// `section` ∈ `doubao` / `doubao_custom` / `sense_voice` / `zipformer` /
/// `funasr` / `qwen3` / `common`;`params` 是该分区结构的完整 JSON(反序列化失败
/// 即 Err,不会写坏 config)。落盘后广播 `settings:changed`——下次录音即用新参数
/// (`start_recording` 每次重读 config)。
#[tauri::command]
fn save_asr_params(
    app: AppHandle,
    state: tauri::State<AppState>,
    section: String,
    params: serde_json::Value,
) -> Result<(), String> {
    persist_asr_params(&state.config, &state.config_dir, &section, params)?;
    let _ = app.emit("settings:changed", json!({ "asr_section": section }));
    Ok(())
}

// ── AI 模型(LLM provider + 参数 + 自定义 + 模板) ──

/// 服务商预设表(id/name/base_url/default_model/needs_key)。前端渲染服务商
/// pill 网格、非自定义服务商的只读 Base URL 展示、Ollama"免 Key"提示,全部
/// 读这份数据——不在 TS 里手抄一份可能与这 7 个 URL 漂移的副本。
#[tauri::command]
fn list_llm_providers() -> Vec<llm::ProviderPreset> {
    llm::provider_presets().to_vec()
}

/// 每个服务商是否已存过 Key 的安全 DTO(即「add `has_key: bool`
/// 每个 provider 到一个安全 DTO 而不是返回密钥」)。读 `config.json` 的
/// `key_per_provider`(从钥匙串迁回),空/缺项 = `false`。
#[tauri::command]
fn get_llm_key_status(state: tauri::State<AppState>) -> HashMap<String, bool> {
    let cfg = state.config.read().unwrap();
    llm::provider_presets()
        .iter()
        .map(|p| (p.id.to_string(), cfg.secret(&llm::key_name(p.id)).is_some()))
        .collect()
}

/// `save_llm_settings` 的入参:连接(服务商 + 分商模型 + 自定义 Base URL)+
/// 分商生成参数,不含模板(模板走 `save_template`/`delete_template`/
/// `set_active_template`,不含密钥(密钥走 `set_llm_key`)。
#[derive(Debug, Deserialize)]
pub struct LlmSettingsPatch {
    pub provider: String,
    pub model_per_provider: HashMap<String, String>,
    pub base_url_custom: String,
    pub params_per_provider: HashMap<String, LlmParams>,
}

/// `save_llm_settings` 的核心落盘逻辑(收敛进
/// `config::persist_with_revert`)。服务商合法性已在调用方校验过,这里的
/// `mutate` 是纯粹的整段替换,不会失败。
fn persist_llm_settings(
    cfg_lock: &RwLock<AppConfig>,
    config_dir: &std::path::Path,
    patch: LlmSettingsPatch,
) -> Result<(), String> {
    config::persist_with_revert(cfg_lock, config_dir, move |cfg| {
        cfg.llm.provider = patch.provider;
        cfg.llm.model_per_provider = patch.model_per_provider;
        cfg.llm.base_url_custom = patch.base_url_custom;
        cfg.llm.params_per_provider = patch.params_per_provider;
        Ok(())
    })
}

/// 保存服务商 + 分商模型 + 自定义 Base URL + 分商生成参数(整体替换,前端持有
/// 完整结构编辑后回传,与 `save_asr_params` 的"整段替换"策略一致)。
#[tauri::command]
fn save_llm_settings(
    app: AppHandle,
    state: tauri::State<AppState>,
    patch: LlmSettingsPatch,
) -> Result<(), String> {
    if !llm::is_valid_provider(&patch.provider) {
        return Err(format!("未知服务商: {}", patch.provider));
    }
    persist_llm_settings(&state.config, &state.config_dir, patch)?;
    let _ = app.emit("settings:changed", json!({ "llm": true }));
    Ok(())
}

/// 写入某服务商的 API Key 到 `config.json` 的 `key_per_provider`
/// (`llm_key_<provider>`,从钥匙串迁回;经 persist_with_revert
/// 落盘并 0600)。空字符串也允许写入(前端不会主动清空,这里不额外拦截,交由
/// 前端约束"留空不改")。
#[tauri::command]
fn set_llm_key(state: tauri::State<AppState>, provider: String, key: String) -> Result<(), String> {
    if !llm::is_valid_provider(&provider) {
        return Err(format!("未知服务商: {provider}"));
    }
    config::persist_with_revert(&state.config, &state.config_dir, move |cfg| {
        cfg.set_secret(&llm::key_name(&provider), &key);
        Ok(())
    })
}

/// 测试连接:小 prompt 往返,返回耗时;Ollama 额外先探活
/// `GET /api/tags`,探活失败直接返回 [`llm::ollama_not_found_message`]
/// (前端据此展示安装引导卡)。读配置(含密钥字段)全部在第一个 `.await` 之前
/// 完成,不把 `RwLockReadGuard`/`State` 带过 await 点(镜像 `models.rs`
/// `cancel_download` 的既有写法)。
#[tauri::command]
async fn test_llm_connection(state: tauri::State<'_, AppState>) -> Result<LlmTestResult, String> {
    let (provider, base_url, model, api_key) = {
        let cfg = state.config.read().unwrap();
        let provider = cfg.llm.provider.clone();
        let base_url = llm::resolve_base_url(&provider, &cfg.llm.base_url_custom);
        let model = cfg
            .llm
            .model_per_provider
            .get(&provider)
            .cloned()
            .unwrap_or_default();
        // Key 从 config 字段读(不再走钥匙串);在 drop(cfg) 前取出。
        let api_key = cfg.secret(&llm::key_name(&provider));
        drop(cfg);
        (provider, base_url, model, api_key)
    };

    if base_url.trim().is_empty() {
        return Err("连接失败 · 尚未填写 Base URL".to_string());
    }

    if provider == "ollama" {
        let tags_url = llm::ollama_tags_url(&base_url);
        let probe = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(3))
            .build()
            .map_err(|e| e.to_string())?
            .get(&tags_url)
            .send()
            .await;
        match probe {
            Ok(resp) if resp.status().is_success() => {}
            _ => return Err(llm::ollama_not_found_message()),
        }
    }

    let client = LlmClient::new(base_url, api_key, model.clone());
    // 极小 ping:不传 system,温度取 0 让结果尽量稳定,max_tokens 压到 8——
    // 只是验证鉴权/网络通不通,不是真的解析。
    let ping_params = LlmParams {
        temperature: Some(0.0),
        top_p: None,
        max_tokens: Some(8),
    };
    let started = std::time::Instant::now();
    match client.chat("", "ping", &ping_params).await {
        Ok(_) => {
            let latency_ms = started.elapsed().as_millis() as u64;
            let shown_model = if model.is_empty() {
                "默认模型".to_string()
            } else {
                model
            };
            Ok(LlmTestResult {
                ok: true,
                latency_ms,
                message: format!("连接成功 · {latency_ms}ms · {shown_model}"),
            })
        }
        Err(e) => Err(e),
    }
}

/// `save_template` 的核心落盘逻辑(收敛进
/// `config::persist_with_revert`)。`config::upsert_template` 本身就是
/// "查找/校验/写入"一体的函数——id 不存在时返回 `Err` 且不改动 `templates`,
/// 天然满足 `persist_with_revert` 对 `mutate` 的约定(校验失败 = 零副作用)。
fn persist_template(
    cfg_lock: &RwLock<AppConfig>,
    config_dir: &std::path::Path,
    t: Template,
) -> Result<(), String> {
    config::persist_with_revert(cfg_lock, config_dir, move |cfg| {
        config::upsert_template(&mut cfg.llm.templates, t)
    })
}

/// 新建/编辑模板(id 为空 → 生成新 id,`builtin` 强制为 `false`;id 命中已有
/// 模板 → 更新名称/正文,`builtin` 沿用已有值,不允许客户端翻转——内置模板
/// 可编辑但不可"变成"自定义,反之亦然;**非空 id 未命中 → 拒绝**,不接受
/// 客户端自带 id 静默建新)。纯逻辑在 [`config::upsert_template`](含单测),
/// 这里只做锁/落盘/emit。
#[tauri::command]
fn save_template(app: AppHandle, state: tauri::State<AppState>, t: Template) -> Result<(), String> {
    persist_template(&state.config, &state.config_dir, t)?;
    let _ = app.emit("settings:changed", json!({ "llm_templates": true }));
    Ok(())
}

/// `delete_template` 的核心落盘逻辑(收敛进
/// `config::persist_with_revert`)。未知 id / 内置模板拒绝的校验逻辑保持
/// 原样,只是从"手动持锁 + 手动落盘"改成经 helper 统一持锁 + 落盘失败回滚。
fn persist_delete_template(
    cfg_lock: &RwLock<AppConfig>,
    config_dir: &std::path::Path,
    id: &str,
) -> Result<(), String> {
    config::persist_with_revert(cfg_lock, config_dir, |cfg| {
        match cfg.llm.templates.iter().find(|t| t.id == id) {
            None => return Err(format!("模板不存在: {id}")),
            Some(t) if t.builtin => return Err("内置模板不可删除".to_string()),
            _ => {}
        }
        cfg.llm.templates.retain(|t| t.id != id);
        if cfg.llm.active_template_id == id {
            cfg.llm.active_template_id = cfg
                .llm
                .templates
                .first()
                .map(|t| t.id.clone())
                .unwrap_or_default();
        }
        Ok(())
    })
}

/// 删除自定义模板(内置模板拒绝,mirror 设计稿:内置卡没有删除按钮)。若删的
/// 恰好是当前启用模板,自动落回列表第一条(通常就是内置「课堂观察」)。
#[tauri::command]
fn delete_template(
    app: AppHandle,
    state: tauri::State<AppState>,
    id: String,
) -> Result<(), String> {
    persist_delete_template(&state.config, &state.config_dir, &id)?;
    let _ = app.emit("settings:changed", json!({ "llm_templates": true }));
    Ok(())
}

/// `set_active_template` 的核心落盘逻辑(收敛进
/// `config::persist_with_revert`)。
fn persist_active_template(
    cfg_lock: &RwLock<AppConfig>,
    config_dir: &std::path::Path,
    id: &str,
) -> Result<(), String> {
    config::persist_with_revert(cfg_lock, config_dir, |cfg| {
        if !cfg.llm.templates.iter().any(|t| t.id == id) {
            return Err(format!("模板不存在: {id}"));
        }
        cfg.llm.active_template_id = id.to_string();
        Ok(())
    })
}

/// 单选启用某模板(解析据此消费)。
#[tauri::command]
fn set_active_template(
    app: AppHandle,
    state: tauri::State<AppState>,
    id: String,
) -> Result<(), String> {
    persist_active_template(&state.config, &state.config_dir, &id)?;
    let _ = app.emit("settings:changed", json!({ "active_template_id": id }));
    Ok(())
}

// ── 热词库(组管理 + 注入 ASR) ──

/// `save_hotword_groups` 的核心落盘逻辑(收敛进
/// `config::persist_with_revert`)。只读组保护校验放在 `mutate` 内部(需要
/// 读当前 `cfg.hotword_groups` 才能比对),校验失败时 helper 整体回滚、不
/// 落盘,与改造前一致。
fn persist_hotword_groups(
    cfg_lock: &RwLock<AppConfig>,
    config_dir: &std::path::Path,
    groups: Vec<hotwords::HotwordGroup>,
) -> Result<(), String> {
    config::persist_with_revert(cfg_lock, config_dir, move |cfg| {
        // 任何当前存储里 `readonly=true` 的组,只允许 `enabled` 变化——
        // `name`/`words`/`readonly` 一律拒绝篡改。见
        // `hotwords::validate_readonly_unchanged` 顶部注释(这是纯粹的防御性
        // 校验,今天没有任何组会是 readonly)。
        hotwords::validate_readonly_unchanged(&groups, &cfg.hotword_groups)?;
        cfg.hotword_groups = groups;
        Ok(())
    })
}

/// 保存全部热词组(**整段替换**:前端持有完整标签墙状态,编辑后整体回传,
/// 与 `save_asr_params`/`save_llm_settings` 的"整段替换"策略一致——比逐词/
/// 逐组命令简单得多)。校验:名称非空(trim 后)、id 互不重复;每组词表再经
/// `hotwords::split_words` 兜底归一化(trim + 去重,前端已经按同规则过滤过,
/// 这里是防御性的第二道关,防止未来别的客户端/脚本绕过前端直接调用本命令
/// 写入脏数据)。落盘后广播 `settings:changed`,下次 `start_recording` 即经
/// `hotwords::collect_enabled_words` 生效(该函数每次录音都重读 config)。
#[tauri::command]
fn save_hotword_groups(
    app: AppHandle,
    state: tauri::State<AppState>,
    groups: Vec<hotwords::HotwordGroup>,
) -> Result<(), String> {
    let mut seen_ids = std::collections::HashSet::new();
    for g in &groups {
        if g.name.trim().is_empty() {
            return Err("词组名称不能为空".into());
        }
        if !seen_ids.insert(g.id.clone()) {
            return Err(format!("重复的词组 id: {}", g.id));
        }
    }
    let mut groups = groups;
    for g in &mut groups {
        g.words = hotwords::split_words(&g.words.join(" "));
    }
    persist_hotword_groups(&state.config, &state.config_dir, groups)?;
    let _ = app.emit("settings:changed", json!({ "hotword_groups": true }));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    // ── reveal_secret(密钥回显小眼睛) ─────────────────────────────────
    // 密钥已从钥匙串迁回 config 字段,单测直接构造 `AppConfig`
    // 并经 `set_secret` 预置,不再需要 mock 的 `SecretStore`。

    #[test]
    fn reveal_secret_rejects_unknown_kind() {
        let cfg = AppConfig::default();
        let err = reveal_secret_core(&cfg, "arbitrary_keyring_entry").unwrap_err();
        assert!(
            err.contains("不支持的密钥类型"),
            "白名单拒绝要有明确文案: {err}"
        );
    }

    #[test]
    fn reveal_secret_rejects_unknown_llm_provider_suffix() {
        let cfg = AppConfig::default();
        // 前缀对(llm_key_)但服务商不在预设表里 → 仍然拒绝,不当成
        // "合法 kind 只是没存"(那样会走到下面的"未保存"分支,泄露"这个
        // kind 是受支持的"这一信息)。
        let err = reveal_secret_core(&cfg, "llm_key_unknown").unwrap_err();
        assert!(err.contains("不支持的密钥类型"));
    }

    #[test]
    fn reveal_secret_missing_known_kind_returns_not_saved() {
        let cfg = AppConfig::default();
        assert_eq!(
            reveal_secret_core(&cfg, config::SECRET_DOUBAO_TOKEN).unwrap_err(),
            "未保存"
        );
    }

    #[test]
    fn reveal_secret_returns_stored_doubao_token() {
        let mut cfg = AppConfig::default();
        cfg.set_secret(config::SECRET_DOUBAO_TOKEN, "tok-123");
        assert_eq!(
            reveal_secret_core(&cfg, config::SECRET_DOUBAO_TOKEN).unwrap(),
            "tok-123"
        );
    }

    #[test]
    fn reveal_secret_returns_stored_doubao_api_key() {
        let mut cfg = AppConfig::default();
        cfg.set_secret(config::SECRET_DOUBAO_API_KEY, "vk-456");
        assert_eq!(
            reveal_secret_core(&cfg, config::SECRET_DOUBAO_API_KEY).unwrap(),
            "vk-456"
        );
    }

    #[test]
    fn reveal_secret_maps_llm_key_provider_kind() {
        let mut cfg = AppConfig::default();
        cfg.set_secret("llm_key_kimi", "sk-abc");
        assert_eq!(reveal_secret_core(&cfg, "llm_key_kimi").unwrap(), "sk-abc");
    }

    // ── get_doubao_key_status ────────────────────────────────────────────

    #[test]
    fn doubao_key_status_reflects_config_fields() {
        let mut cfg = AppConfig::default();
        cfg.set_secret(SECRET_DOUBAO_TOKEN, "tok");
        // 直接复用 DTO 构造逻辑的形状(命令函数本身只是包一层 tauri::State,
        // 不值得为它搭一个真实 AppState 才能跑的集成测试)。
        let status = DoubaoKeyStatusDto {
            has_token: cfg.secret(SECRET_DOUBAO_TOKEN).is_some(),
            has_api_key: cfg.secret(SECRET_DOUBAO_API_KEY).is_some(),
        };
        assert!(status.has_token);
        assert!(!status.has_api_key);
    }

    /// 造一个"占了目录名的普通文件"——`config::save` 内部 `create_dir_all`
    /// 撞见同名文件必然失败,以此制造"落盘失败"场景。镜像
    /// `shortcuts.rs` 的同名私有 helper(两处各自维护一份,互不依赖导入,
    /// 都只有几行,不值得为此拆一个公共测试工具模块)。
    fn unwritable_config_dir(parent: &std::path::Path) -> std::path::PathBuf {
        let p = parent.join("occupied-by-a-file");
        std::fs::write(&p, b"x").unwrap();
        p
    }

    // ── persist_theme ──────────────────────────────────────────────────

    #[test]
    fn persist_theme_success_updates_memory_and_disk() {
        let dir = tempfile::tempdir().unwrap();
        let mut cfg = AppConfig::default();
        persist_theme(&mut cfg, dir.path(), "dark").unwrap();
        assert_eq!(cfg.theme, "dark");
        assert_eq!(config::load(dir.path()).theme, "dark");
    }

    #[test]
    fn persist_theme_save_failure_reverts_memory() {
        let dir = tempfile::tempdir().unwrap();
        let bad_dir = unwritable_config_dir(dir.path());
        let mut cfg = AppConfig::default();
        let before = cfg.clone();
        let err = persist_theme(&mut cfg, &bad_dir, "dark").unwrap_err();
        assert!(
            err.contains("配置保存失败"),
            "错误文案要指明是保存失败: {err}"
        );
        assert_eq!(cfg, before, "保存失败后内存字段必须回滚为原值");
    }

    // ── persist_general_settings ─────────────────────────────────────────

    #[test]
    fn persist_general_settings_success_updates_memory_and_disk() {
        let dir = tempfile::tempdir().unwrap();
        let mut cfg = AppConfig::default();
        persist_general_settings(&mut cfg, dir.path(), false, false).unwrap();
        assert!(!cfg.play_sounds);
        assert!(!cfg.show_ball);
        let reloaded = config::load(dir.path());
        assert!(!reloaded.play_sounds);
        assert!(!reloaded.show_ball);
    }

    #[test]
    fn persist_general_settings_save_failure_reverts_memory() {
        let dir = tempfile::tempdir().unwrap();
        let bad_dir = unwritable_config_dir(dir.path());
        let mut cfg = AppConfig::default();
        let before = cfg.clone();
        let err = persist_general_settings(&mut cfg, &bad_dir, false, false).unwrap_err();
        assert!(
            err.contains("配置保存失败"),
            "错误文案要指明是保存失败: {err}"
        );
        assert_eq!(
            cfg, before,
            "保存失败后内存字段必须回滚为原值(两个字段一起回滚)"
        );
    }

    // ── persist_download_source ─────────────────────────────────────────

    #[test]
    fn persist_download_source_success_updates_memory_and_disk() {
        let dir = tempfile::tempdir().unwrap();
        let lock = RwLock::new(AppConfig::default());
        persist_download_source(&lock, dir.path(), "mirror", "").unwrap();
        assert_eq!(lock.read().unwrap().download_source, "mirror");
        assert_eq!(config::load(dir.path()).download_source, "mirror");
    }

    #[test]
    fn persist_download_source_custom_prefix_roundtrips() {
        let dir = tempfile::tempdir().unwrap();
        let lock = RwLock::new(AppConfig::default());
        persist_download_source(&lock, dir.path(), "custom", "https://my-proxy.example/").unwrap();
        let loaded = config::load(dir.path());
        assert_eq!(loaded.download_source, "custom");
        assert_eq!(loaded.download_mirror_prefix, "https://my-proxy.example/");
    }

    #[test]
    fn persist_download_source_save_failure_reverts_memory() {
        let dir = tempfile::tempdir().unwrap();
        let bad_dir = unwritable_config_dir(dir.path());
        let lock = RwLock::new(AppConfig::default());
        let err = persist_download_source(&lock, &bad_dir, "mirror", "").unwrap_err();
        assert!(err.contains("未更改"), "错误文案要指明设置未更改: {err}");
        assert_eq!(
            lock.read().unwrap().download_source,
            "official",
            "保存失败后必须回滚为原值"
        );
    }

    // ── close_action_for / persist_close_behavior ───────────────────────

    #[test]
    fn close_action_for_tray_hides() {
        assert_eq!(close_action_for("tray"), CloseAction::HideToTray);
    }

    #[test]
    fn close_action_for_quit_exits() {
        assert_eq!(close_action_for("quit"), CloseAction::Quit);
    }

    #[test]
    fn close_action_for_unknown_value_falls_back_to_tray() {
        // 防御性兜底:理论上写入前已经过 is_valid_close_behavior 校验,但
        // 万一出现脏值也绝不能被解读成"退出"。
        assert_eq!(close_action_for("bogus"), CloseAction::HideToTray);
        assert_eq!(close_action_for(""), CloseAction::HideToTray);
    }

    #[test]
    fn persist_close_behavior_success_updates_memory_and_disk() {
        let dir = tempfile::tempdir().unwrap();
        let lock = RwLock::new(AppConfig::default());
        persist_close_behavior(&lock, dir.path(), "quit").unwrap();
        assert_eq!(lock.read().unwrap().close_behavior, "quit");
        assert_eq!(config::load(dir.path()).close_behavior, "quit");
    }

    #[test]
    fn persist_close_behavior_save_failure_reverts_memory() {
        let dir = tempfile::tempdir().unwrap();
        let bad_dir = unwritable_config_dir(dir.path());
        let lock = RwLock::new(AppConfig::default());
        let err = persist_close_behavior(&lock, &bad_dir, "quit").unwrap_err();
        assert!(err.contains("未更改"), "错误文案要指明设置未更改: {err}");
        assert_eq!(
            lock.read().unwrap().close_behavior,
            "tray",
            "保存失败后必须回滚为原值"
        );
    }

    // ── set_custom_sound_core / clear_custom_sound_core ─────────────────

    #[test]
    fn set_custom_sound_core_rejects_unsupported_extension() {
        let config_dir = tempfile::tempdir().unwrap();
        let lock = RwLock::new(AppConfig::default());
        // 扩展名校验发生在任何文件系统访问之前,源文件甚至不需要真实存在。
        let err =
            set_custom_sound_core(&lock, config_dir.path(), Path::new("/nonexistent/tune.ogg"))
                .unwrap_err();
        assert!(err.contains("不支持的音频格式"), "错误文案不对: {err}");
        assert_eq!(lock.read().unwrap().custom_sound_file, "");
        assert!(
            !config_dir.path().join("sounds").exists(),
            "拒绝时不应创建 sounds 目录"
        );
    }

    #[test]
    fn set_custom_sound_core_rejects_oversized_file() {
        let config_dir = tempfile::tempdir().unwrap();
        let src_dir = tempfile::tempdir().unwrap();
        let src = src_dir.path().join("big.wav");
        std::fs::write(
            &src,
            vec![0u8; (config::CUSTOM_SOUND_MAX_BYTES + 1) as usize],
        )
        .unwrap();
        let lock = RwLock::new(AppConfig::default());
        let err = set_custom_sound_core(&lock, config_dir.path(), &src).unwrap_err();
        assert!(err.contains("过大"), "错误文案不对: {err}");
        assert_eq!(lock.read().unwrap().custom_sound_file, "");
        assert!(
            !config_dir.path().join("sounds").exists(),
            "拒绝时不应创建 sounds 目录"
        );
    }

    #[test]
    fn set_custom_sound_core_copies_file_and_persists_filename() {
        let config_dir = tempfile::tempdir().unwrap();
        let src_dir = tempfile::tempdir().unwrap();
        let src = src_dir.path().join("cue.wav");
        std::fs::write(&src, b"RIFF-fake-wav-bytes").unwrap();
        let lock = RwLock::new(AppConfig::default());
        let filename = set_custom_sound_core(&lock, config_dir.path(), &src).unwrap();
        assert_eq!(filename, "custom.wav");
        assert_eq!(lock.read().unwrap().custom_sound_file, "custom.wav");
        assert_eq!(
            config::load(config_dir.path()).custom_sound_file,
            "custom.wav"
        );
        let dest = config_dir.path().join("sounds").join("custom.wav");
        assert_eq!(std::fs::read(dest).unwrap(), b"RIFF-fake-wav-bytes");
    }

    #[test]
    fn set_custom_sound_core_replaces_previous_file_with_different_extension() {
        let config_dir = tempfile::tempdir().unwrap();
        let sounds_dir = config_dir.path().join("sounds");
        std::fs::create_dir_all(&sounds_dir).unwrap();
        std::fs::write(sounds_dir.join("custom.mp3"), b"old-mp3-bytes").unwrap();
        let lock = RwLock::new(AppConfig::default());
        lock.write().unwrap().custom_sound_file = "custom.mp3".into();

        let src_dir = tempfile::tempdir().unwrap();
        let src = src_dir.path().join("new-cue.wav");
        std::fs::write(&src, b"new-wav-bytes").unwrap();
        let filename = set_custom_sound_core(&lock, config_dir.path(), &src).unwrap();

        assert_eq!(filename, "custom.wav");
        assert_eq!(lock.read().unwrap().custom_sound_file, "custom.wav");
        assert!(
            !sounds_dir.join("custom.mp3").exists(),
            "旧扩展名的文件必须被清理"
        );
        assert!(sounds_dir.join("custom.wav").exists());
    }

    #[test]
    fn set_custom_sound_core_copy_failure_leaves_no_orphaned_tmp_file() {
        // copy 中途失败(磁盘写满/权限中途被收回等)不应在
        // `sounds/` 目录残留 `.custom.<ext>.new` 临时文件。用一个以 `.wav`
        // 结尾的**目录**充当 `src_path`:`std::fs::metadata` 能正常读到它的
        // 大小(远小于 1MB,顺利通过扩展名/体积校验),但 `std::fs::copy`
        // 无法把目录当文件读出字节,必然失败——这是比"权限只读目录"更贴近
        // 真实故障(拷贝已经开始,写到一半才发现读不出更多字节)的失败点。
        let config_dir = tempfile::tempdir().unwrap();
        let fake_src_dir = tempfile::tempdir().unwrap();
        let src = fake_src_dir.path().join("not-really-a-file.wav");
        std::fs::create_dir_all(&src).unwrap();
        let lock = RwLock::new(AppConfig::default());

        let err = set_custom_sound_core(&lock, config_dir.path(), &src).unwrap_err();
        assert!(
            err.contains("复制文件失败"),
            "错误文案要指明是复制失败: {err}"
        );
        assert_eq!(
            lock.read().unwrap().custom_sound_file,
            "",
            "复制失败不应触碰 config"
        );

        let sounds_dir = config_dir.path().join("sounds");
        let leftovers: Vec<_> = std::fs::read_dir(&sounds_dir)
            .unwrap()
            .flatten()
            .map(|e| e.file_name())
            .collect();
        assert!(
            leftovers.is_empty(),
            "复制失败后 sounds/ 目录不应留下任何 .new 临时文件,实际残留: {leftovers:?}"
        );
    }

    #[test]
    fn set_custom_sound_core_save_failure_rolls_back_copied_file() {
        // config_dir 本身可写(sounds/ 子目录能正常创建/拷贝),但让
        // config.json 这个路径被一个同名目录占用 → config::save 内部的
        // std::fs::write 必然失败("Is a directory")。这样能精确制造
        // "落盘失败"而不影响 sounds/ 目录创建/拷贝这一步(两者是不相干的
        // 同级路径),从而单独验证"文件已拷贝、但落盘失败"这条回滚路径。
        let config_dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(config_dir.path().join("config.json")).unwrap();
        let src_dir = tempfile::tempdir().unwrap();
        let src = src_dir.path().join("cue.wav");
        std::fs::write(&src, b"wav-bytes").unwrap();
        let lock = RwLock::new(AppConfig::default());

        let err = set_custom_sound_core(&lock, config_dir.path(), &src).unwrap_err();
        assert!(err.contains("未更改"), "错误文案要指明设置未更改: {err}");
        assert_eq!(lock.read().unwrap().custom_sound_file, "");
        assert!(
            !config_dir.path().join("sounds").join("custom.wav").exists(),
            "落盘失败必须清理已拷贝的文件,不留孤儿文件"
        );
    }

    #[test]
    fn set_custom_sound_core_save_failure_with_same_extension_preserves_old_file() {
        // 核心场景:旧文件与新文件同扩展名 → `dest` 与旧
        // 文件路径完全一致。落盘失败时旧文件必须原样保留(不能被中途删除/
        // 覆盖),新拷贝的临时文件也不能遗留在磁盘上,config 必须仍指向
        // 旧文件名(与失败前一致)。
        let config_dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(config_dir.path().join("config.json")).unwrap();
        let sounds_dir = config_dir.path().join("sounds");
        std::fs::create_dir_all(&sounds_dir).unwrap();
        std::fs::write(sounds_dir.join("custom.wav"), b"old-wav-bytes").unwrap();
        let lock = RwLock::new(AppConfig::default());
        lock.write().unwrap().custom_sound_file = "custom.wav".into();

        let src_dir = tempfile::tempdir().unwrap();
        let src = src_dir.path().join("new-cue.wav");
        std::fs::write(&src, b"new-wav-bytes").unwrap();

        let err = set_custom_sound_core(&lock, config_dir.path(), &src).unwrap_err();
        assert!(err.contains("未更改"), "错误文案要指明设置未更改: {err}");
        assert_eq!(
            lock.read().unwrap().custom_sound_file,
            "custom.wav",
            "落盘失败后 config 必须仍指向旧文件名"
        );
        assert_eq!(
            std::fs::read(sounds_dir.join("custom.wav")).unwrap(),
            b"old-wav-bytes",
            "落盘失败必须保留旧文件原样,不能被新内容覆盖"
        );
        let leftovers: Vec<_> = std::fs::read_dir(&sounds_dir)
            .unwrap()
            .flatten()
            .map(|e| e.file_name())
            .collect();
        assert_eq!(
            leftovers,
            vec![std::ffi::OsString::from("custom.wav")],
            "不应留下任何临时文件"
        );
    }

    #[test]
    fn set_custom_sound_core_save_failure_with_different_extension_preserves_old_file() {
        // 旧文件与新文件扩展名不同(旧 `custom.mp3` vs 新 `custom.wav`)→
        // 两者路径不冲突,但改造前的实现会在拷贝新文件前就先把旧文件删掉,
        // 落盘失败时同样回不来。落盘失败时旧文件必须还在,新文件不能落地,
        // 也不能有任何临时文件残留。
        let config_dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(config_dir.path().join("config.json")).unwrap();
        let sounds_dir = config_dir.path().join("sounds");
        std::fs::create_dir_all(&sounds_dir).unwrap();
        std::fs::write(sounds_dir.join("custom.mp3"), b"old-mp3-bytes").unwrap();
        let lock = RwLock::new(AppConfig::default());
        lock.write().unwrap().custom_sound_file = "custom.mp3".into();

        let src_dir = tempfile::tempdir().unwrap();
        let src = src_dir.path().join("new-cue.wav");
        std::fs::write(&src, b"new-wav-bytes").unwrap();

        let err = set_custom_sound_core(&lock, config_dir.path(), &src).unwrap_err();
        assert!(err.contains("未更改"), "错误文案要指明设置未更改: {err}");
        assert_eq!(
            lock.read().unwrap().custom_sound_file,
            "custom.mp3",
            "落盘失败后 config 必须仍指向旧文件名"
        );
        assert_eq!(
            std::fs::read(sounds_dir.join("custom.mp3")).unwrap(),
            b"old-mp3-bytes",
            "落盘失败必须保留旧文件,不能被删除"
        );
        assert!(
            !sounds_dir.join("custom.wav").exists(),
            "落盘失败不应留下新文件"
        );
        let leftovers: Vec<_> = std::fs::read_dir(&sounds_dir)
            .unwrap()
            .flatten()
            .map(|e| e.file_name())
            .collect();
        assert_eq!(
            leftovers,
            vec![std::ffi::OsString::from("custom.mp3")],
            "不应留下任何临时文件"
        );
    }

    #[test]
    fn clear_custom_sound_core_removes_file_and_resets_config() {
        let config_dir = tempfile::tempdir().unwrap();
        let sounds_dir = config_dir.path().join("sounds");
        std::fs::create_dir_all(&sounds_dir).unwrap();
        std::fs::write(sounds_dir.join("custom.wav"), b"wav-bytes").unwrap();
        let lock = RwLock::new(AppConfig::default());
        lock.write().unwrap().custom_sound_file = "custom.wav".into();

        clear_custom_sound_core(&lock, config_dir.path()).unwrap();

        assert_eq!(lock.read().unwrap().custom_sound_file, "");
        assert_eq!(config::load(config_dir.path()).custom_sound_file, "");
        assert!(!sounds_dir.join("custom.wav").exists());
    }

    #[test]
    fn clear_custom_sound_core_is_idempotent_without_existing_file() {
        let config_dir = tempfile::tempdir().unwrap();
        let lock = RwLock::new(AppConfig::default());
        clear_custom_sound_core(&lock, config_dir.path()).unwrap();
        assert_eq!(lock.read().unwrap().custom_sound_file, "");
    }

    #[test]
    fn clear_custom_sound_core_save_failure_preserves_file_and_config() {
        // 改造前"先删文件、再落盘"——落盘失败时文件已经被
        // 无条件删掉,内存字段回滚回旧文件名也没意义,那个文件已经不存在
        // 了。现在落盘失败时文件必须还在,config 必须仍指向它。
        let config_dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(config_dir.path().join("config.json")).unwrap();
        let sounds_dir = config_dir.path().join("sounds");
        std::fs::create_dir_all(&sounds_dir).unwrap();
        std::fs::write(sounds_dir.join("custom.wav"), b"wav-bytes").unwrap();
        let lock = RwLock::new(AppConfig::default());
        lock.write().unwrap().custom_sound_file = "custom.wav".into();

        let err = clear_custom_sound_core(&lock, config_dir.path()).unwrap_err();
        assert!(err.contains("未更改"), "错误文案要指明设置未更改: {err}");
        assert_eq!(
            lock.read().unwrap().custom_sound_file,
            "custom.wav",
            "落盘失败后 config 必须仍指向旧文件"
        );
        assert!(
            sounds_dir.join("custom.wav").exists(),
            "落盘失败必须保留文件,不能被清除"
        );
        assert_eq!(
            std::fs::read(sounds_dir.join("custom.wav")).unwrap(),
            b"wav-bytes"
        );
    }

    // ── 7 个收敛到 config::persist_with_revert 的命令 ──────────────────────
    // 每个命令一个"成功落盘"+ 一个"落盘失败回滚"测试;此外各挑一个原有校验
    // 场景确认"校验失败 = 零副作用"(不落盘、内存不变)在改造后仍然成立。

    // ── persist_asr_engine ──────────────────────────────────────────────

    #[test]
    fn persist_asr_engine_success_updates_memory_and_disk() {
        let dir = tempfile::tempdir().unwrap();
        let lock = RwLock::new(AppConfig::default());
        persist_asr_engine(&lock, dir.path(), "sense_voice").unwrap();
        assert_eq!(lock.read().unwrap().asr_engine, "sense_voice");
        assert_eq!(config::load(dir.path()).asr_engine, "sense_voice");
    }

    #[test]
    fn persist_asr_engine_save_failure_reverts_memory() {
        let dir = tempfile::tempdir().unwrap();
        let bad_dir = unwritable_config_dir(dir.path());
        let lock = RwLock::new(AppConfig::default());
        let err = persist_asr_engine(&lock, &bad_dir, "sense_voice").unwrap_err();
        assert!(err.contains("未更改"), "错误文案要指明设置未更改: {err}");
        assert_eq!(
            lock.read().unwrap().asr_engine,
            "doubao",
            "保存失败后必须回滚为原值"
        );
    }

    // ── persist_asr_params ───────────────────────────────────────────────

    #[test]
    fn persist_asr_params_success_updates_memory_and_disk() {
        let dir = tempfile::tempdir().unwrap();
        let lock = RwLock::new(AppConfig::default());
        let params = serde_json::to_value(config::AsrCommon {
            num_threads: 9,
            ..config::AsrCommon::default()
        })
        .unwrap();
        persist_asr_params(&lock, dir.path(), "common", params).unwrap();
        assert_eq!(lock.read().unwrap().asr_common.num_threads, 9);
        assert_eq!(config::load(dir.path()).asr_common.num_threads, 9);
    }

    #[test]
    fn persist_asr_params_save_failure_reverts_memory() {
        let dir = tempfile::tempdir().unwrap();
        let bad_dir = unwritable_config_dir(dir.path());
        let lock = RwLock::new(AppConfig::default());
        let params = serde_json::to_value(config::AsrCommon {
            num_threads: 9,
            ..config::AsrCommon::default()
        })
        .unwrap();
        let err = persist_asr_params(&lock, &bad_dir, "common", params).unwrap_err();
        assert!(err.contains("未更改"), "错误文案要指明设置未更改: {err}");
        assert_eq!(
            lock.read().unwrap().asr_common.num_threads,
            2,
            "保存失败后必须回滚为原值"
        );
    }

    #[test]
    fn persist_asr_params_unknown_section_is_err_no_save_no_mutation() {
        let dir = tempfile::tempdir().unwrap();
        let lock = RwLock::new(AppConfig::default());
        let err = persist_asr_params(&lock, dir.path(), "nope", json!({})).unwrap_err();
        assert_eq!(err, "未知参数分区: nope");
        assert_eq!(*lock.read().unwrap(), AppConfig::default());
        assert!(
            !dir.path().join("config.json").exists(),
            "未知分区不应触发落盘"
        );
    }

    // ── persist_llm_settings ─────────────────────────────────────────────

    fn sample_llm_patch() -> LlmSettingsPatch {
        LlmSettingsPatch {
            provider: "kimi".into(),
            model_per_provider: HashMap::from([(
                "kimi".to_string(),
                "moonshot-v1-32k".to_string(),
            )]),
            base_url_custom: "https://proxy.example/v1".into(),
            params_per_provider: HashMap::new(),
        }
    }

    #[test]
    fn persist_llm_settings_success_updates_memory_and_disk() {
        let dir = tempfile::tempdir().unwrap();
        let lock = RwLock::new(AppConfig::default());
        persist_llm_settings(&lock, dir.path(), sample_llm_patch()).unwrap();
        assert_eq!(lock.read().unwrap().llm.provider, "kimi");
        assert_eq!(config::load(dir.path()).llm.provider, "kimi");
    }

    #[test]
    fn persist_llm_settings_save_failure_reverts_memory() {
        let dir = tempfile::tempdir().unwrap();
        let bad_dir = unwritable_config_dir(dir.path());
        let lock = RwLock::new(AppConfig::default());
        let err = persist_llm_settings(&lock, &bad_dir, sample_llm_patch()).unwrap_err();
        assert!(err.contains("未更改"), "错误文案要指明设置未更改: {err}");
        assert_eq!(
            lock.read().unwrap().llm.provider,
            "deepseek",
            "保存失败后必须回滚为原值"
        );
    }

    // ── persist_template ─────────────────────────────────────────────────

    #[test]
    fn persist_template_success_updates_memory_and_disk() {
        let dir = tempfile::tempdir().unwrap();
        let lock = RwLock::new(AppConfig::default());
        persist_template(
            &lock,
            dir.path(),
            Template {
                id: "".into(),
                name: "作业讲评".into(),
                body: "正文".into(),
                builtin: false,
            },
        )
        .unwrap();
        assert_eq!(lock.read().unwrap().llm.templates.len(), 3);
        assert_eq!(config::load(dir.path()).llm.templates.len(), 3);
    }

    #[test]
    fn persist_template_save_failure_reverts_memory() {
        let dir = tempfile::tempdir().unwrap();
        let bad_dir = unwritable_config_dir(dir.path());
        let lock = RwLock::new(AppConfig::default());
        let err = persist_template(
            &lock,
            &bad_dir,
            Template {
                id: "".into(),
                name: "作业讲评".into(),
                body: "正文".into(),
                builtin: false,
            },
        )
        .unwrap_err();
        assert!(err.contains("未更改"), "错误文案要指明设置未更改: {err}");
        assert_eq!(
            lock.read().unwrap().llm.templates.len(),
            2,
            "保存失败后新模板不应留在内存里"
        );
    }

    #[test]
    fn persist_template_unknown_id_is_err_no_save_no_mutation() {
        let dir = tempfile::tempdir().unwrap();
        let lock = RwLock::new(AppConfig::default());
        let err = persist_template(
            &lock,
            dir.path(),
            Template {
                id: "made-up-id".into(),
                name: "x".into(),
                body: "y".into(),
                builtin: false,
            },
        )
        .unwrap_err();
        assert_eq!(err, "模板不存在: made-up-id");
        assert_eq!(*lock.read().unwrap(), AppConfig::default());
        assert!(
            !dir.path().join("config.json").exists(),
            "校验失败不应触发落盘"
        );
    }

    // ── persist_delete_template ──────────────────────────────────────────

    fn config_with_custom_template() -> AppConfig {
        let mut cfg = AppConfig::default();
        cfg.llm.templates.push(Template {
            id: "custom-1".into(),
            name: "自定义".into(),
            body: "正文".into(),
            builtin: false,
        });
        cfg
    }

    #[test]
    fn persist_delete_template_success_updates_memory_and_disk() {
        let dir = tempfile::tempdir().unwrap();
        let lock = RwLock::new(config_with_custom_template());
        persist_delete_template(&lock, dir.path(), "custom-1").unwrap();
        assert_eq!(lock.read().unwrap().llm.templates.len(), 2);
        assert_eq!(config::load(dir.path()).llm.templates.len(), 2);
    }

    #[test]
    fn persist_delete_template_save_failure_reverts_memory() {
        let dir = tempfile::tempdir().unwrap();
        let bad_dir = unwritable_config_dir(dir.path());
        let lock = RwLock::new(config_with_custom_template());
        let err = persist_delete_template(&lock, &bad_dir, "custom-1").unwrap_err();
        assert!(err.contains("未更改"), "错误文案要指明设置未更改: {err}");
        assert_eq!(
            lock.read().unwrap().llm.templates.len(),
            3,
            "保存失败后删除不应生效"
        );
    }

    #[test]
    fn persist_delete_template_builtin_is_err_no_save_no_mutation() {
        let dir = tempfile::tempdir().unwrap();
        let lock = RwLock::new(AppConfig::default());
        let err = persist_delete_template(&lock, dir.path(), "classroom").unwrap_err();
        assert_eq!(err, "内置模板不可删除");
        assert_eq!(*lock.read().unwrap(), AppConfig::default());
        assert!(
            !dir.path().join("config.json").exists(),
            "校验失败不应触发落盘"
        );
    }

    // ── persist_active_template ──────────────────────────────────────────

    #[test]
    fn persist_active_template_success_updates_memory_and_disk() {
        let dir = tempfile::tempdir().unwrap();
        let lock = RwLock::new(AppConfig::default());
        persist_active_template(&lock, dir.path(), "parent_contact").unwrap();
        assert_eq!(
            lock.read().unwrap().llm.active_template_id,
            "parent_contact"
        );
        assert_eq!(
            config::load(dir.path()).llm.active_template_id,
            "parent_contact"
        );
    }

    #[test]
    fn persist_active_template_save_failure_reverts_memory() {
        let dir = tempfile::tempdir().unwrap();
        let bad_dir = unwritable_config_dir(dir.path());
        let lock = RwLock::new(AppConfig::default());
        let err = persist_active_template(&lock, &bad_dir, "parent_contact").unwrap_err();
        assert!(err.contains("未更改"), "错误文案要指明设置未更改: {err}");
        assert_eq!(
            lock.read().unwrap().llm.active_template_id,
            "classroom",
            "保存失败后必须回滚为原值"
        );
    }

    #[test]
    fn persist_active_template_unknown_id_is_err_no_save_no_mutation() {
        let dir = tempfile::tempdir().unwrap();
        let lock = RwLock::new(AppConfig::default());
        let err = persist_active_template(&lock, dir.path(), "made-up-id").unwrap_err();
        assert_eq!(err, "模板不存在: made-up-id");
        assert_eq!(*lock.read().unwrap(), AppConfig::default());
        assert!(
            !dir.path().join("config.json").exists(),
            "校验失败不应触发落盘"
        );
    }

    // ── persist_hotword_groups ───────────────────────────────────────────

    #[test]
    fn persist_hotword_groups_success_updates_memory_and_disk() {
        let dir = tempfile::tempdir().unwrap();
        let lock = RwLock::new(AppConfig::default());
        let mut groups = lock.read().unwrap().hotword_groups.clone();
        groups.push(hotwords::HotwordGroup {
            id: "custom-1".into(),
            name: "自建组".into(),
            enabled: true,
            words: vec!["张浩".into()],
            readonly: false,
        });
        persist_hotword_groups(&lock, dir.path(), groups).unwrap();
        assert_eq!(lock.read().unwrap().hotword_groups.len(), 3);
        assert_eq!(config::load(dir.path()).hotword_groups.len(), 3);
    }

    #[test]
    fn persist_hotword_groups_save_failure_reverts_memory() {
        let dir = tempfile::tempdir().unwrap();
        let bad_dir = unwritable_config_dir(dir.path());
        let lock = RwLock::new(AppConfig::default());
        let mut groups = lock.read().unwrap().hotword_groups.clone();
        groups.push(hotwords::HotwordGroup {
            id: "custom-1".into(),
            name: "自建组".into(),
            enabled: true,
            words: vec!["张浩".into()],
            readonly: false,
        });
        let err = persist_hotword_groups(&lock, &bad_dir, groups).unwrap_err();
        assert!(err.contains("未更改"), "错误文案要指明设置未更改: {err}");
        assert_eq!(
            lock.read().unwrap().hotword_groups.len(),
            2,
            "保存失败后新组不应留在内存里"
        );
    }

    #[test]
    fn persist_hotword_groups_readonly_violation_is_err_no_save_no_mutation() {
        let dir = tempfile::tempdir().unwrap();
        let mut cfg = AppConfig::default();
        cfg.hotword_groups[0].readonly = true;
        let lock = RwLock::new(cfg);
        let mut groups = lock.read().unwrap().hotword_groups.clone();
        groups[0].name = "改名试试".into(); // 只读组不可改名
        let err = persist_hotword_groups(&lock, dir.path(), groups).unwrap_err();
        assert!(
            err.contains("只读词组不可修改"),
            "错误文案要指明只读保护: {err}"
        );
        assert_eq!(lock.read().unwrap().hotword_groups[0].name, "学科词汇");
        assert!(
            !dir.path().join("config.json").exists(),
            "校验失败不应触发落盘"
        );
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_autostart::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            let dir = app.path().app_config_dir()?;
            // 此处而不是上面链式 `.plugin(...)` 里初始化滚动日志 logger,
            // 原因见 `feedback::init_logging` 文档——目标路径
            // 要挂在 `<config_dir>/logs`,而 `dir` 只有到这一行才算出来。
            // 失败(极少见,如目录不可写)只记 stderr 不阻断启动:没有日志
            // 落盘不该让整个 app 打不开。
            if let Err(e) = feedback::init_logging(app.handle(), &dir) {
                eprintln!("[classmemo] 日志文件初始化失败(不影响其他功能,诊断信息仅落在终端): {e}");
            }
            let cfg = config::load(&dir);
            let initial_theme = cfg.theme.clone();
            app.manage(AppState {
                config: RwLock::new(cfg),
                config_dir: dir.clone(),
            });
            // 打开 <config_dir>/classmemo.db 并迁到最新版。开库/迁移
            // 失败(极少见:磁盘满/权限)不 panic——退化到内存库,保证 app 仍能
            // 启动(设置/录音等功能不依赖 DB);数据不落盘的降级会记 error
            // 供用户日志排查。绝不让「打不开数据库」把整个应用锁死在门外。
            let db_conn = match store::open(&dir.join("classmemo.db")) {
                Ok(c) => c,
                Err(e) => {
                    log::error!("[classmemo] 打开数据库失败,本次退化到内存库(数据不落盘): {e}");
                    store::open_in_memory().expect("内存库兜底不应失败")
                }
            };
            app.manage(store::Db(std::sync::Mutex::new(db_conn)));
            app.manage(Session::new());
            app.manage(models::Downloads::default());
            // 清扫孤儿 VAD 唯一临时文件
            // (`silero_vad.onnx.part-<pid>-<seq>`,见 `models::unique_vad_part_name`)。
            // 场景:上次运行 app 被强杀/断电/系统重启,`ensure_vad` 正在写的
            // 临时文件没能走到 rename 就留在磁盘上,没有任何 in-flight 任务
            // 会再去清理它,只能靠下次启动扫一遍。只扫本函数文档里限定的那
            // 一个子目录,绝不触碰主模型可续传的 `<id>.part`/`<id>.tmp`
            // (那些挂在 `models_root` 下,目录层级不同,见 `models.rs` 顶部
            // 对 `cleanup_orphan_vad_temp_files` 的说明)。拿不到 `app_data_dir`
            // 就跳过(不阻断启动)。
            if let Ok(app_data) = app.path().app_data_dir() {
                models::cleanup_orphan_vad_temp_files(&app_data);
            }
            let handle = app.handle();
            // 方角原生阴影修复:panel/strip/ball 三个透明无边框子窗口
            // 在 tauri.conf.json 里已写死 `shadow:false`,但 macOS 上这份【静态配置】
            // 对 transparent 子窗口并不总在运行时生效(tao/Tauri 已知行为)——启动后
            // 系统仍会按窗口矩形绘制原生窗口阴影,从圆角卡片四角外溢成一圈“方角纸色框”
            // (用户在浅色设置页背景上四角实测到的正是它;CSS overflow/mask/border-radius
            // 都在 webview 内部,管不到这层 OS 级阴影)。这里在窗口创建后再【运行时】
            // 显式关一次,与配置形成双保险。拿不到句柄或调用失败都只告警不阻断启动:
            // 阴影没关成顶多是外观回退,不该让整个 app 打不开。
            for label in ["panel", "strip", "ball"] {
                match app.get_webview_window(label) {
                    Some(win) => {
                        if let Err(e) = win.set_shadow(false) {
                            log::warn!("[classmemo] set_shadow(false) 失败(window={label},外观可能回退到带原生窗口阴影,不影响功能): {e}");
                        }
                    }
                    None => {
                        log::warn!("[classmemo] 关原生阴影时未找到窗口(window={label},可能标签变更;不影响功能)");
                    }
                }
            }
            // 启动时按已存主题设一次主窗口原生标题栏外观(切换时另由
            // set_theme 命令同步)。放在窗口创建之后。
            apply_main_window_theme(handle, &initial_theme);
            // 悬浮球窗口现在 tauri.conf.json 里是 "visible": false
            // 启动(不再写死 x/y)——真正的初始定位(贴右边缘 60% 高度)和
            // "该不该显示"(读 `show_ball`)都挪到了 `BallWindow.tsx` 挂载时
            // 一次性做完(见其顶部注释),这里不需要再补一次 `hide()`:窗口
            // 创建时本来就还没显示,不存在"先出现在旧位置、再被这里隐藏"
            // 这个中间态。
            //
            // 自研 keytap 热键引擎替代 tauri-plugin-global-shortcut。
            // 权限缺失时 setup 内部返回无活动监听的 manager,不阻断启动(见
            // hotkey::listener)。启动后延迟广播一次 shortcut:status 让球窗口
            //(始终可见)立刻知道引擎是否生效——observe-only 无"注册失败/被
            // 占用"一说,只有"生效中/需辅助功能权限"两态。托盘注册失败同样
            // 不阻断启动:托盘缺失只是功能降级,panic 掉整个 app 才是真事故。
            if let Err(e) = hotkey::setup_keytap_hotkeys(handle) {
                log::error!("[classmemo] 热键引擎初始化失败(不影响录音,可用悬浮球开停): {e}");
            }
            let active = handle
                .try_state::<hotkey::HotkeyConfig>()
                .map(|c| hotkey::hotkey_active(&c))
                .unwrap_or(false);
            let emit_handle = handle.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_millis(600)).await;
                let _ = emit_handle.emit("shortcut:status", json!({ "active": active }));
            });
            if let Err(e) = tray::setup(handle) {
                log::warn!("[classmemo] 托盘创建失败(应用继续运行;关主窗仍会隐藏,退出请用 Cmd+Q 或结束进程): {e}");
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    // 关闭主窗口行为可选——实时读取当前配置决定分支,
                    // 不缓存/不依赖启动时的快照(用户可能刚在设置页切换过)。
                    let behavior = window
                        .state::<AppState>()
                        .config
                        .read()
                        .unwrap()
                        .close_behavior
                        .clone();
                    match close_action_for(&behavior) {
                        CloseAction::Quit => {
                            window.app_handle().exit(0);
                        }
                        CloseAction::HideToTray => {
                            api.prevent_close();
                            let _ = window.hide();
                        }
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_config,
            get_data_paths,
            set_doubao_credentials,
            save_doubao_config,
            set_doubao_api_key,
            get_doubao_key_status,
            reveal_secret,
            set_theme,
            save_general_settings,
            save_download_source,
            save_close_behavior,
            set_custom_sound,
            clear_custom_sound,
            set_asr_engine,
            save_asr_params,
            list_llm_providers,
            get_llm_key_status,
            save_llm_settings,
            set_llm_key,
            test_llm_connection,
            save_template,
            delete_template,
            set_active_template,
            save_hotword_groups,
            start_recording,
            stop_recording,
            cancel_recording,
            models::list_models,
            models::download_model,
            models::retry_vad_download,
            models::get_vad_model_status,
            models::delete_vad_model,
            models::cancel_download,
            models::delete_model,
            models::download_punct_model,
            models::get_punct_model_status,
            models::delete_punct_model,
            permissions::check_permissions,
            permissions::open_permission_settings,
            permissions::request_mic_permission,
            shortcuts::rebind,
            shortcuts::set_trigger_mode,
            shortcuts::record_hotkey,
            shortcuts::get_hotkey_status,
            shortcuts::reinit_hotkey,
            feedback::bundle_logs,
            feedback::get_os_name,
            pipeline::parse_transcript,
            pipeline::confirm_records,
            pipeline::match_persons,
            pipeline::create_student,
            pipeline::create_class,
            pipeline::park_record,
            pipeline::cancel_record,
            pipeline::discard_record,
            pipeline::reparse_record,
            pipeline::list_classes,
            students_api::list_students,
            students_api::list_students_with_aliases,
            students_api::update_student,
            students_api::set_student_focused,
            students_api::add_alias,
            students_api::delete_alias,
            students_api::get_student_profile,
            students_api::update_class,
            students_api::archive_class,
            students_api::add_student_to_class,
            students_api::remove_student_from_class,
            students_api::import_roster,
            students_api::delete_student,
            dashboard::today_overview,
            dashboard::list_inbox,
            dashboard::link_candidate,
            dashboard::new_student_for_candidate,
            dashboard::ignore_candidate,
            dashboard::search_all,
            dashboard::generate_student_summary,
            dashboard::set_todo_done,
            dashboard::update_todo,
            dashboard::class_dashboard,
            dashboard::add_todo,
            dashboard::delete_event,
            dashboard::update_event,
            dashboard::add_event,
            data::export_data,
            data::import_data,
            data::clear_all_data
        ])
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|app_handle, event| {
            // mac Dock 图标点击不重开主窗口的修复点。关闭到托盘后
            // 主窗口只是 `hide()` 过、进程仍在跑,但 macOS 不会把"点击 Dock
            // 图标"当成"重新打开一个新窗口"来处理——它会给 NSApplicationDelegate
            // 发 `applicationShouldHandleReopen`,tauri 把这个转成
            // `RunEvent::Reopen`(仅 macOS 才有这个变体,`#[cfg(target_os =
            // "macos")]` 编译门控;其它平台上这一条 match 分支在编译期就不
            // 存在,不是运行期判断)。找回逻辑与托盘菜单「打开工作台」共用
            // `show_main_window`(见其文档),不重复维护第二份 show+focus 逻辑。
            #[cfg(target_os = "macos")]
            {
                if let tauri::RunEvent::Reopen { .. } = event {
                    show_main_window(app_handle);
                }
            }
            #[cfg(not(target_os = "macos"))]
            {
                let _ = (app_handle, event);
            }
        });
}
