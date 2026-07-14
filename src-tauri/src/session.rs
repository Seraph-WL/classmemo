//! 录音编排:把 command 层、采集器(`Recorder`/`start_capture`)与
//! ASR 引擎(`DoubaoAsr`)接线起来,并把两路事件(录音状态、ASR 结果)
//! 经 Tauri 事件总线广播给前端。
//!
//! 事件契约(与前端约定,不可随意改名):
//! - `recorder:state` `{ "state": "recording" | "idle" }`
//! - `asr:partial` / `asr:final` `{ "text": String }`
//! - `asr:error` `{ "message": String }`

use crate::asr::doubao::{AuthMode, DoubaoAsr, DoubaoParams, AUTH_MODE_API_KEY};
use crate::asr::local::{LocalAsr, LocalParams};
use crate::asr::{AsrEngine, AsrEvent};
use crate::config::{AppConfig, SECRET_DOUBAO_API_KEY, SECRET_DOUBAO_TOKEN};
use crate::hotwords;
use crate::models::{self, ModelKind};
use crate::recorder::{start_capture, CaptureHandle, RecState, Recorder};
use serde_json::json;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};

/// 会话态:录音状态机 + 当前采集句柄 + 会话世代。由 `lib.rs` 通过
/// `app.manage(Session::new())` 注入,三个 command 共享同一份实例。
///
/// `generation`:每次 `start_recording` 成功 begin 后自增一次,作为本次录音的
/// 世代号。引擎结束后的转发任务只在"世代仍为当次"时下发事件并执行收尾复位——
/// 上一段录音遗留的迟到事件因世代已变而被丢弃,引擎中途报错时也能凭世代
/// 判定"是否仍归我收尾"从而复位麦克风。`stop_recording` 正常路径**不**自增
/// 世代,因此 stop 之后、下一次 start 之前到达的 Final 仍属当次世代,会被正常下发;
/// **例外**:极短误触(`is_accidental_tap`)时 stop 会自增世代作废后台引擎
/// 迟到输出,并立即下发空 `asr:result`,避免豆包 15s 超时(见 `stop_recording`)。
pub struct Session {
    pub recorder: Mutex<Recorder>,
    pub capture: Mutex<Option<CaptureHandle>>,
    pub generation: AtomicU64,
}

impl Session {
    pub fn new() -> Self {
        Self {
            recorder: Mutex::new(Recorder::new()),
            capture: Mutex::new(None),
            generation: AtomicU64::new(0),
        }
    }
}

/// 引擎流结束后的收尾决策(纯逻辑,不碰 AppHandle / 锁,便于单测)。
/// 仅当本转发任务仍是**当前世代**、且录音器仍处于 `Recording` 时才需要复位:
/// - 陈旧世代(已开启新录音)→ 不复位,避免误杀新会话;
/// - 已经 Idle(`stop_recording` 已复位)→ 不复位,幂等。
fn should_reset_on_stream_end(task_gen: u64, current_gen: u64, state: RecState) -> bool {
    task_gen == current_gen && state == RecState::Recording
}

/// 引擎流结束后是否应广播本次录音的终态结果事件 `asr:result`(纯逻辑)。
/// 前端据 `asr:result` 决定「弹结果面板(非空)/ 仅轻提示回空闲(空)」,把
/// 「空识别不弹面板」的判定收敛到唯一的终态信号(而不是 stop 时先于引擎收尾
/// 发出、当时还不知道最终转写的 `recorder:state=idle`)。两个否决条件:
/// - `saw_error`:本段已广播过 `asr:error`(引擎报错)→ 交给悬浮球的错误脸,
///   不再补一条「没听清」,避免「错误脸 + 轻提示」并存的双重反馈;
/// - 陈旧世代(`task_gen != current_gen`,期间已开启新录音)→ 不得让上一段
///   录音迟到的收尾盖过已开始的新录音。
fn should_emit_result(saw_error: bool, task_gen: u64, current_gen: u64) -> bool {
    !saw_error && task_gen == current_gen
}

/// 「极短误触录音」判定阈值(纯逻辑,便于单测)。
///
/// 采集管线(`recorder.rs`)统一把音频重采样为 **16 kHz 单声道 i16 小端** 后按
/// 字节流累计,故 `captured_bytes / 2 = 采样点数`、`/ 32_000 = 秒`。低于 300 ms
/// 视为「误触轻点」:hold 触发方式下按下即松开通常只有数十~百余毫秒;300 ms
/// 已足够容纳任何有意的极短发声,取值偏保守——宁可放行也不误吞真实录音。
///
/// 命中时 `stop_recording` 直接补发终态空 `asr:result`(见其内注释),不再等
/// 引擎:豆包对空/极短音频要 ~15 s 才超时报错(asr:error → 悬浮球错误脸,且
/// 无「没听清」轻提示),短路后任意引擎都能秒出提示、无 15 s 空等。达到/超过
/// 阈值的录音(哪怕全程静音)仍照旧走引擎,行为不变。
const SHORT_TAP_MS: usize = 300;
/// 16 kHz × 2 字节/采样 × 0.3 s = 9_600 字节(重采样目标见 `recorder.rs` 回调)。
const SHORT_TAP_MAX_BYTES: usize = 16_000 * 2 * SHORT_TAP_MS / 1000;

/// 采集到的音频字节数是否低于「误触轻点」阈值(即应短路为即时空结果)。
fn is_accidental_tap(captured_bytes: usize) -> bool {
    captured_bytes < SHORT_TAP_MAX_BYTES
}

/// 引擎流结束(Ok/Err)后的世代守卫复位:若仍归本次世代且处于 Recording,则
/// 取出并 drop 采集句柄、置 Recorder 为 Idle、广播 `recorder:state idle`。
///
/// 锁纪律(与 `start_recording` 一致):在 recorder 锁内原子完成"判定 + 取句柄 +
/// 置 Idle",消除与并发 `stop_recording` / `start_recording` 的竞态;句柄取出后
/// 在**锁外** drop(drop 会 join 采集线程,绝不能持锁等待)。嵌套拿 capture 锁
/// 沿用 start_recording 的加锁次序(recorder→capture),不构成锁序死锁。
fn guarded_reset_on_stream_end(app: &AppHandle, session: &Session, task_gen: u64) {
    let handle = {
        let mut rec = session.recorder.lock().unwrap();
        if !should_reset_on_stream_end(
            task_gen,
            session.generation.load(Ordering::SeqCst),
            rec.state(),
        ) {
            return;
        }
        let handle = session.capture.lock().unwrap().take();
        rec.end().ok();
        handle
    };
    // 锁已释放:drop 句柄会 join 采集线程,此处不持任何锁。
    drop(handle);
    emit_state(app, "idle");
}

// 定档的日志点:录音编排类故障(录音条卡死/面板空弹)全靠
// 用户日志里这几行还原事件时序(recorder:state 与 asr:final/error 的相对
// 顺序、间隔),频率 = 每段录音一两条,不含任何识别内容明文。
fn emit_state(app: &AppHandle, s: &str) {
    log::info!("[classmemo] 广播 recorder:state={s}");
    let _ = app.emit("recorder:state", json!({ "state": s }));
    // 录音结束(含说完自动停 / ASR 收尾,不只是快捷键 stop)时,复位热键
    // toggle 的内部录音态,避免它与实际录音态错位(自动停后第一次按空转成
    // stop、第二次才 start)。`idle` 是"录音已停"的唯一广播口径,在此收敛最省。
    // 热键未初始化(权限缺失等)时 try_state 为 None,直接跳过。
    if s == "idle" {
        if let Some(cfg) = app.try_state::<crate::hotkey::HotkeyConfig>() {
            if let Ok(mut guard) = cfg.write() {
                guard.matcher.clear_recording();
            }
        }
    }
}

/// 按 `cfg.doubao_auth_mode` 校验豆包凭据,返回可直接喂给 [`DoubaoAsr`] 的
/// [`AuthMode`]。
///
/// - `"apikey"`:`api_key` 为 `None` 或空白视为未配置。
/// - 其它值(含默认 `"legacy"`):`token` 为 `None` 或空白、`app_id` 为空白均视为
///   未配置。
///
/// 纯函数(不碰配置存储/Tauri),便于对两种模式的 缺失/空白/成功 三种场景单测。
fn validate_doubao(
    cfg: &AppConfig,
    token: Option<String>,
    api_key: Option<String>,
) -> Result<AuthMode, String> {
    if cfg.doubao_auth_mode == AUTH_MODE_API_KEY {
        return match api_key {
            Some(k) if !k.trim().is_empty() => Ok(AuthMode::ApiKey(k)),
            _ => Err("未配置豆包 API Key,请到主窗口填写".into()),
        };
    }
    let token = match token {
        Some(t) if !t.trim().is_empty() => t,
        _ => return Err("未配置豆包 Token,请到主窗口填写".into()),
    };
    if cfg.doubao_app_id.trim().is_empty() {
        return Err("未配置豆包 App ID".into());
    }
    Ok(AuthMode::Legacy {
        app_id: cfg.doubao_app_id.clone(),
        token,
    })
}

#[tauri::command]
pub fn start_recording(app: AppHandle) -> Result<(), String> {
    let state = app.state::<crate::AppState>();
    let session = app.state::<Session>();
    // 本次录音的世代号:begin 成功后自增并捕获。引擎/转发任务据此判定归属,
    // 上一段录音的迟到事件与收尾会因世代已变而被丢弃/跳过。
    // 自增必须与 begin() 同处 recorder 临界区:guarded_reset 在 recorder 锁内
    // 读世代做复位判定,若 begin 与自增之间放锁,上一段录音的守卫复位可能
    // 恰落在缝隙里(旧世代仍==当前世代 且 state 已是 Recording)误杀新录音。
    let cfg = state.config.read().unwrap().clone();

    // 按 asr_engine 分派并组装引擎——**在 begin() 之前**完成,因此所有校验失败
    // (本地模型未下载、豆包凭据缺失)都在产生任何录音副作用前直接 Err 返回,
    // 录音状态机保持 Idle,无需回滚(未下载 → Err 先于 begin)。
    let (engine, hotwords): (Box<dyn AsrEngine>, Vec<String>) =
        match ModelKind::from_asr_engine(&cfg.asr_engine) {
            Some(kind) => {
                // 本地 sherpa-onnx 引擎:模型必须已下载。
                let app_data = app.path().app_data_dir().map_err(|e| e.to_string())?;
                let info = models::find_by_kind(kind)
                    .ok_or_else(|| format!("未知本地引擎: {}", cfg.asr_engine))?;
                if models::status(&app_data, info.id) != models::ModelStatus::Downloaded {
                    return Err("模型未下载,请到 设置→语音识别 下载".into());
                }
                let dir = models::model_dir(&app_data, info.id);
                let engine = LocalAsr::new(kind, dir)
                    .map_err(|e| e.to_string())?
                    // 逐模型 + 通用参数来自 AppConfig;
                    // asr_common 里的通用参数拆成 AsrDefaults(线程/后端)+ VadParams。
                    .with_params(LocalParams {
                        defaults: cfg.asr_common.asr_defaults(),
                        vad: cfg.asr_common.vad_params(),
                        sense_voice: cfg.sense_voice_params.clone(),
                        funasr: cfg.funasr_params.clone(),
                        qwen3: cfg.qwen3_params.clone(),
                        zipformer: cfg.zipformer_params.clone(),
                        punctuation_mode: cfg.asr_common.punctuation_mode.clone(),
                        hotword_replace: cfg.asr_common.hotword_replace,
                        stream_simulate: cfg.asr_common.stream_simulate,
                    })
                    // silero-vad 存在则启用 VAD 分段,缺失则整段解码(见 LocalAsr 文档)。
                    .with_vad_model(models::vad_model_path(&app_data))
                    // 标点模型存在且 kind 无内置标点时启用标点后处理,
                    // 缺失或 kind 自带标点(FunASR-Nano/Qwen3-ASR)都保持原样。
                    .with_punct_model(models::punct_model_path(&app_data));
                // 热词:设置→热词库里启用组的词表,按组顺序保序去重
                // 展开——Zipformer/FunASR-Nano/Qwen3-ASR 走本地 boosting 管线消费
                // (SenseVoice 不支持,喂给它会被忽略,不报错;见 hotwords.rs 文档)。
                (
                    Box::new(engine),
                    hotwords::collect_enabled_words(&cfg.hotword_groups),
                )
            }
            None => {
                // 豆包(在线)——默认引擎(含未知取值的回退)。
                // 密钥从 config 字段读(不再走钥匙串)。
                let token = cfg.secret(SECRET_DOUBAO_TOKEN);
                let api_key = cfg.secret(SECRET_DOUBAO_API_KEY);
                let auth = validate_doubao(&cfg, token, api_key)?;
                let params = DoubaoParams {
                    url: cfg.doubao_url.clone(),
                    resource_id: cfg.doubao_resource_id.clone(),
                    model_name: cfg.doubao_model_name.clone(),
                    model_version: cfg.doubao_model_version.clone(),
                    auth,
                    // 高级参数 22 项 + 自定义字段:接入 first-frame 请求体。
                    request: cfg.doubao_params.clone(),
                    custom_fields: cfg.doubao_custom_fields.clone(),
                };
                // 热词:同上,豆包在线引擎经既有 corpus.context 字段消费(见 doubao.rs)。
                (
                    Box::new(DoubaoAsr::new(params)),
                    hotwords::collect_enabled_words(&cfg.hotword_groups),
                )
            }
        };

    let generation = {
        let mut rec = session.recorder.lock().unwrap();
        rec.begin()?;
        session.generation.fetch_add(1, Ordering::SeqCst) + 1
    };

    let (audio_tx, audio_rx) = tokio::sync::mpsc::channel::<Vec<u8>>(64);
    let (evt_tx, mut evt_rx) = tokio::sync::mpsc::channel::<AsrEvent>(64);

    // 不能在持锁期间调用 start_capture:它可能因权限弹窗/慢驱动阻塞长达 10s,
    // 若持锁会把同一时间内所有访问 session 锁的调用(包括 stop_recording)一起卡住。
    let handle = match start_capture(audio_tx) {
        Ok(h) => h,
        Err(e) => {
            session.recorder.lock().unwrap().end().ok();
            return Err(e.to_string());
        }
    };

    // 关闭 start/stop 竞态:start_capture 阻塞期间若有并发 stop_recording 完成
    // (end() → Idle,take() 拿到 None),此刻不能再把句柄存进去——否则麦克风
    // 持续采集而状态已是 idle(孤儿采集)。在 recorder 锁内复核状态并存入句柄,
    // 使"检查 + 存入"对 stop_recording 原子。嵌套拿 capture 锁是安全的:
    // stop_recording 从不在持有 recorder 锁的同时去拿 capture 锁
    // (它的两次加锁是先后独立的单语句),不会构成锁序死锁。
    {
        let rec = session.recorder.lock().unwrap();
        if rec.state() != RecState::Recording {
            drop(rec);
            drop(handle); // join 采集线程,此时不持任何锁
            return Err("录音在启动期间被取消".into());
        }
        *session.capture.lock().unwrap() = Some(handle);
        drop(rec);
    }

    emit_state(&app, "recording");

    tauri::async_runtime::spawn(async move {
        let _ = engine.stream(audio_rx, hotwords, evt_tx).await;
    });
    // 转发任务携带本次世代号 `generation`:
    //  - 只在世代仍为当次时下发事件(丢弃上一段录音的迟到事件);
    //  - 事件耗尽(引擎 stream 返回,sink 关闭)后做世代守卫复位 —— 引擎中途
    //    报错(如 401)也能把麦克风/状态机复位,不再"静音麦 + 卡住球"。
    let app2 = app.clone();
    tauri::async_runtime::spawn(async move {
        // 追踪本次世代的终态转写(asr:final 全量替换语义 → 末次即全文)与是否
        // 已报错,供流结束后广播 `asr:result`(空识别不弹结果面板)。
        let mut last_final = String::new();
        let mut saw_error = false;
        while let Some(ev) = evt_rx.recv().await {
            if app2.state::<Session>().generation.load(Ordering::SeqCst) != generation {
                continue; // 迟到事件属于上一段录音,丢弃。
            }
            match ev {
                AsrEvent::Partial(t) => {
                    let _ = app2.emit("asr:partial", json!({ "text": t }));
                }
                AsrEvent::Final(t) => {
                    // 只记长度不记内容:够用来判断"识别为空"类反馈,不泄露语音明文。
                    log::info!("[classmemo] 广播 asr:final(长度={})", t.chars().count());
                    last_final = t.clone();
                    let _ = app2.emit("asr:final", json!({ "text": t }));
                }
                AsrEvent::Error(m) => {
                    // 悬浮球隐藏时 asr:error 没有任何可见落点(错误脸在球上),
                    // 日志是用户反馈里唯一能看到引擎报错原因的地方。
                    saw_error = true;
                    log::warn!("[classmemo] 广播 asr:error: {m}");
                    let _ = app2.emit("asr:error", json!({ "message": m }));
                }
            }
        }
        // 引擎流已结束(Ok/Err):事件已排空,执行世代守卫复位。
        let session = app2.state::<Session>();
        guarded_reset_on_stream_end(&app2, &session, generation);
        // 终态结果信号:流已收尾,广播一次本段录音的最终转写。前端
        // (PanelWindow)据此决定弹结果面板(非空)还是仅轻提示回空闲(空)。
        // 世代守卫 + saw_error 否决见 `should_emit_result`。这是「空识别不弹
        // 面板」的唯一权威判定点——`recorder:state=idle` 在 stop 时先于引擎
        // 收尾发出,当时还不知道最终转写,不能拿它开面板。
        if should_emit_result(
            saw_error,
            generation,
            session.generation.load(Ordering::SeqCst),
        ) {
            log::info!(
                "[classmemo] 广播 asr:result(空={})",
                last_final.trim().is_empty()
            );
            let _ = app2.emit("asr:result", json!({ "text": last_final }));
        }
    });
    Ok(())
}

#[tauri::command]
pub fn stop_recording(app: AppHandle) -> Result<(), String> {
    let session = app.state::<Session>();
    session.recorder.lock().unwrap().end()?;
    // 先取出句柄再释放锁,drop 时会 join 采集线程,不能持锁等待。
    let handle = session.capture.lock().unwrap().take();
    // 读本段实际采集到的音频字节数(16kHz 单声道 i16),
    // 判定是否「极短误触」。此刻句柄尚未 drop,计数器仍可读。
    let captured = handle.as_ref().map(|h| h.captured_bytes()).unwrap_or(0);
    let short_tap = is_accidental_tap(captured);
    if short_tap {
        // 推进世代:作废本段引擎转发任务后续的一切输出——迟到的 partial/final/
        // error 与流收尾时的终态 result / 守卫复位都会因世代已变而被丢弃(见
        // `should_emit_result` 与 `guarded_reset_on_stream_end`)。这样豆包对
        // 空/极短音频 ~15 s 后的超时报错(asr:error → 悬浮球错误脸)不会出现,
        // 反馈改由下方即时补发的空结果接管。自增须在 drop(handle) 之前完成:
        // drop 才关闭 audio_tx、引擎随后走到收尾时读到的已是新世代。
        session.generation.fetch_add(1, Ordering::SeqCst);
    }
    drop(handle); // 停止 cpal 流 → audio_tx 关闭 → 引擎收到 last-audio 并结束
    emit_state(&app, "idle");
    if short_tap {
        // 直接补发本段终态空结果(与引擎正常收尾走同一个 `asr:result` 契约):
        // 前端 StripWindow 立即闪「没听清,可重录」轻提示,PanelWindow 因空
        // 文本不弹面板。放在 emit idle 之后:前端先随 idle 收起录音条,再由空
        // result 以「提示态」短暂重现,时序与引擎正常空结果完全一致。引擎侧
        // 的流/WS 由被 drop 的采集句柄关闭 audio_tx 后自行收尾关闭,不残留。
        log::info!(
            "[classmemo] 极短误触(采集 {captured} 字节 < 阈值 {SHORT_TAP_MAX_BYTES})→ 即时空 asr:result,免引擎等待/超时"
        );
        let _ = app.emit("asr:result", json!({ "text": "" }));
    }
    Ok(())
}

#[tauri::command]
pub fn cancel_recording(app: AppHandle) -> Result<(), String> {
    // 取消与停止行为一致(不保留/回放已识别文本的差异化处理),
    // 由上层 UI 决定是否丢弃这次结果。
    stop_recording(app)
}

#[cfg(test)]
mod tests {
    use super::*;

    // ── validate_doubao:legacy 模式(App ID + Access Token,默认) ──────────

    fn legacy_cfg(app_id: &str) -> AppConfig {
        AppConfig {
            doubao_app_id: app_id.into(),
            ..AppConfig::default()
        }
    }

    #[test]
    fn legacy_missing_token_is_rejected() {
        let err = validate_doubao(&legacy_cfg("app-1"), None, None).unwrap_err();
        assert!(err.contains("Token"));
    }

    #[test]
    fn legacy_blank_token_is_rejected() {
        assert!(validate_doubao(&legacy_cfg("app-1"), Some(String::new()), None).is_err());
        let err = validate_doubao(&legacy_cfg("app-1"), Some("   ".into()), None).unwrap_err();
        assert!(err.contains("Token"));
    }

    #[test]
    fn legacy_missing_app_id_is_rejected() {
        let err = validate_doubao(&legacy_cfg(""), Some("tok".into()), None).unwrap_err();
        assert!(err.contains("App ID"));
    }

    #[test]
    fn legacy_valid_credentials_pass_through() {
        let auth = validate_doubao(&legacy_cfg("app-1"), Some("tok".into()), None).unwrap();
        match auth {
            AuthMode::Legacy { app_id, token } => {
                assert_eq!(app_id, "app-1");
                assert_eq!(token, "tok");
            }
            AuthMode::ApiKey(_) => panic!("expected legacy auth mode"),
        }
    }

    // ── validate_doubao:apikey 模式(单一 API Key) ────────────────────────

    fn apikey_cfg() -> AppConfig {
        AppConfig {
            doubao_auth_mode: AUTH_MODE_API_KEY.into(),
            ..AppConfig::default()
        }
    }

    #[test]
    fn apikey_missing_is_rejected() {
        let err = validate_doubao(&apikey_cfg(), None, None).unwrap_err();
        assert!(err.contains("API Key"));
    }

    #[test]
    fn apikey_blank_is_rejected() {
        assert!(validate_doubao(&apikey_cfg(), None, Some(String::new())).is_err());
        let err = validate_doubao(&apikey_cfg(), None, Some("   ".into())).unwrap_err();
        assert!(err.contains("API Key"));
    }

    #[test]
    fn apikey_valid_passes_through() {
        let auth = validate_doubao(&apikey_cfg(), None, Some("key-1".into())).unwrap();
        match auth {
            AuthMode::ApiKey(k) => assert_eq!(k, "key-1"),
            AuthMode::Legacy { .. } => panic!("expected apikey auth mode"),
        }
    }

    // ── 引擎流结束后的世代守卫复位决策 ─────────────────────────────

    #[test]
    fn guarded_reset_current_gen_recording_resets() {
        // 当前世代 + Recording → 应复位。
        assert!(should_reset_on_stream_end(3, 3, RecState::Recording));
        // 复位路径把 Recorder 从 Recording 拉回 Idle。
        let mut r = Recorder::new();
        r.begin().unwrap();
        assert_eq!(r.state(), RecState::Recording);
        r.end().ok();
        assert_eq!(r.state(), RecState::Idle);
    }

    #[test]
    fn guarded_reset_stale_gen_is_noop() {
        // 陈旧世代(期间已开启新录音)→ 不复位,避免误杀新会话。
        assert!(!should_reset_on_stream_end(2, 3, RecState::Recording));
    }

    #[test]
    fn guarded_reset_already_idle_is_noop() {
        // 当前世代但已 Idle(stop_recording 已复位)→ 不复位,幂等。
        assert!(!should_reset_on_stream_end(3, 3, RecState::Idle));
    }

    // ── 终态结果事件(asr:result)的广播决策 ─────────────────────────

    #[test]
    fn result_emitted_when_current_gen_and_no_error() {
        // 正常收尾(未报错 + 当前世代)→ 广播 asr:result(前端据文本空/非空
        // 决定弹面板还是轻提示)。
        assert!(should_emit_result(false, 3, 3));
    }

    #[test]
    fn result_suppressed_when_error_seen() {
        // 本段已广播 asr:error(引擎报错)→ 不再补终态结果,错误由悬浮球
        // 错误脸承接,避免「错误脸 + 没听清」双重反馈。
        assert!(!should_emit_result(true, 3, 3));
    }

    #[test]
    fn result_suppressed_for_stale_generation() {
        // 陈旧世代(期间已开启新录音)→ 上一段迟到的收尾不得盖过新录音,
        // 即便未报错也不广播。
        assert!(!should_emit_result(false, 2, 3));
    }

    // ── 极短误触阈值判定 ────────────────────────────────

    #[test]
    fn accidental_tap_zero_and_sub_threshold_are_too_short() {
        // 完全没采到(纯轻点,采集回调一次都没跑满一个分块)。
        assert!(is_accidental_tap(0));
        // ~100ms ≈ 一个采集分块(16000×2×0.1 = 3_200 字节),仍属误触。
        assert!(is_accidental_tap(3_200));
        // 阈值下沿(299ms 那侧)——严格小于阈值即短路。
        assert!(is_accidental_tap(SHORT_TAP_MAX_BYTES - 1));
    }

    #[test]
    fn recording_at_or_above_threshold_goes_through_engine() {
        // 恰好 300ms(= 阈值)→ 不短路,照旧交引擎。
        assert!(!is_accidental_tap(SHORT_TAP_MAX_BYTES));
        // 阈值即 9_600 字节(16kHz 单声道 i16 的 300ms),锁定常量口径。
        assert_eq!(SHORT_TAP_MAX_BYTES, 9_600);
        // 1 秒录音(哪怕全程静音)→ 仍走引擎,行为不变。
        assert!(!is_accidental_tap(16_000 * 2));
    }
}
