//! 本地 sherpa-onnx ASR 引擎。
//!
//! 本文件包含:
//! - SenseVoice 离线识别器构造
//! - FunASR-Nano 离线识别器构造 + 逗号分隔热词
//! - Qwen3-ASR 离线识别器构造
//! - Zipformer 在线识别器构造 + 热词 buffer(cjkchar/bpe 切分与 OOV 过滤)
//! - VAD(silero)封装
//! - 离线 VAD 分段解码循环
//! - 在线流式解码循环(endpoint 判定 + 部分结果)
//! - 热词解析 `parse_hotword_entry`
//!
//! 本仓的契约:
//! - 引擎抽象收敛为单方法
//!   `AsrEngine::stream(audio_rx, hotwords, sink)`——消费 16k/mono/i16le 音频块
//!   直到通道关闭,再 finish 收尾。
//! - 事件语义对齐本仓 `AsrEvent`:`Final(text)` = 累计已确认全文(全量替换,仅在
//!   增长时下发),`Partial(text)` = 未确认尾巴。非流式(SenseVoice/FunASR/Qwen3)
//!   按 VAD 句块累计发 `Final`;`asr_common.stream_simulate` 打开时,每句新增
//!   内容先按字符逐步揭示成一串 `Partial` 事件,再发 `Final` 收尾,观感对齐
//!   Zipformer 等流式模型;关闭时保持"整句一次性上屏"的原有行为。见
//!   `emit_offline_final`。
//! - 推理全部跑在**独立 OS 线程**上(sherpa 的 `create`/`decode` 是同步阻塞调用),
//!   绝不阻塞 tokio 运行时;线程经 `sink.blocking_send` 回吐事件。
//! - VAD:silero-vad 作为独立可下载模型,不塞进 `models::registry()`(那是固定
//!   四个 ASR 模型的用户可见集合,带 `len()==4` 断言,不宜塞入基础设施模型)。
//!   silero-vad 存在时(`vad_model_path`)启用 VAD 分段;缺失时离线路径退化为
//!   "整段一次性解码"(短促速记场景完全正确)。VAD 下载 UI 另行提供。
//!
//! 第三方许可:见仓库根 `THIRD_PARTY_LICENSES.md`。

use crate::asr::punct::PunctuationProcessor;
use crate::asr::{AsrEngine, AsrEvent};
use crate::models::ModelKind;
use anyhow::{anyhow, Result};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::mpsc as std_mpsc;
use tokio::sync::mpsc;

use sherpa_onnx::{
    OfflineFunASRNanoModelConfig, OfflineQwen3ASRModelConfig, OfflineRecognizer,
    OfflineRecognizerConfig, OfflineSenseVoiceModelConfig, OnlineRecognizer,
    OnlineRecognizerConfig, OnlineStream, SileroVadModelConfig, VadModelConfig,
    VoiceActivityDetector,
};

/// 采样率:全链路 16kHz(见 `asr/mod.rs` 音频契约)。
pub const SAMPLE_RATE: i32 = 16000;
/// 在线流式送帧的块大小(样本数):200ms @16k。
const STREAMING_CHUNK_SIZE: usize = 3200;
/// 最短有效语音段(秒):短于此的 VAD 段跳过(`offline.rs:153`)。
const MIN_SEGMENT_DURATION: f32 = 0.1;
/// `asr_common.stream_simulate` 揭示相邻两步之间的间隔(毫秒)。
///
/// 参考实现里模拟流式走的是"边录边解码"的节奏:对增长中的语音 buffer
/// 每隔 ~200ms 重新跑一次解码,吐出真实的中间假设。本仓离线路径的 `Final`
/// 已经是解码完成的确定文本,揭示阶段不重新解码,只是把同一段已知文本按
/// 字符分批送 `Partial`,借用同量级的节奏感但取更短的步进,避免揭示耗时
/// 明显超过原始语音本身。
const REVEAL_STEP_DELAY_MS: u64 = 40;

// ---------------------------------------------------------------------------
// 通用参数(asr_defaults group)与 VAD 参数
// ---------------------------------------------------------------------------

/// "通用参数"——默认值取自 `registry.json` 的 `defaults.asr`
/// (`num_threads: 2`、`provider: "cpu"`)。其它字段(rate/channel/format/bits)
/// 在本仓由音频采集层固定为 16k/mono/pcm16,无需在此重复。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AsrDefaults {
    pub num_threads: u32,
    pub provider: String,
}

impl Default for AsrDefaults {
    fn default() -> Self {
        Self {
            num_threads: 2,
            provider: "cpu".to_string(),
        }
    }
}

/// VAD 参数——默认值取自 `registry.json` 的 `defaults.vad`
/// (threshold 0.5 / min_silence 0.2 / min_speech 0.2 / max_speech 10.0)加上
/// `vad.rs` 里 num_threads/provider 复用 asr_defaults 的规则。
#[derive(Debug, Clone, PartialEq)]
pub struct VadParams {
    pub threshold: f32,
    pub min_silence_duration: f32,
    pub min_speech_duration: f32,
    pub max_speech_duration: f32,
    pub num_threads: u32,
    pub provider: String,
}

impl Default for VadParams {
    fn default() -> Self {
        Self {
            threshold: 0.5,
            min_silence_duration: 0.2,
            min_speech_duration: 0.2,
            max_speech_duration: 10.0,
            num_threads: 2,
            provider: "cpu".to_string(),
        }
    }
}

/// SenseVoice 逐模型参数——设计稿「常用 1 + 高级 1」;默认对齐
/// `registry.json:113-120`(`use_itn:true` / `language:"auto"`)。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct SenseVoiceParams {
    pub use_itn: bool,
    pub language: String,
}

impl Default for SenseVoiceParams {
    fn default() -> Self {
        Self {
            use_itn: true,
            language: "auto".to_string(),
        }
    }
}

/// FunASR-Nano 逐模型参数——设计稿「常用 7 + 高级 1」;默认逐条对齐
/// `registry.json:146-153`(其 `funasr_nano.rs:56-63` 读同名键)。`itn` 在设计稿
/// 是开关(bool),接入 sherpa 时转成 `i32`(1/0)。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct FunasrParams {
    pub system_prompt: String,
    pub user_prompt: String,
    pub max_new_tokens: i32,
    pub temperature: f32,
    pub top_p: f32,
    pub seed: i32,
    pub itn: bool,
    pub language: String,
}

impl Default for FunasrParams {
    fn default() -> Self {
        Self {
            system_prompt: "You are a helpful assistant.".to_string(),
            user_prompt: "语音转写：".to_string(),
            max_new_tokens: 512,
            temperature: 1e-6,
            top_p: 0.8,
            seed: 42,
            itn: true,
            language: "auto".to_string(),
        }
    }
}

/// Qwen3-ASR 逐模型参数——设计稿「常用 5,无高级」;默认对齐
/// `registry.json:224-253`(`qwen3_asr.rs:13-52`)。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Qwen3Params {
    pub max_total_len: i32,
    pub max_new_tokens: i32,
    pub temperature: f32,
    pub top_p: f32,
    pub seed: i32,
}

impl Default for Qwen3Params {
    fn default() -> Self {
        Self {
            max_total_len: 512,
            max_new_tokens: 128,
            temperature: 1e-6,
            top_p: 0.8,
            seed: 42,
        }
    }
}

/// Zipformer 逐模型参数——设计稿「常用 6,无高级」。除 endpoint 三规则
/// (移植自 `registry.json:184-188` / `online.rs:43-49`)外,补 `max_active_paths`
/// (解码束宽,`online.rs` 热词路径默认 16)与 `modeling_unit`(该双语模型为
/// `cjkchar+bpe`)。这些决定流式端点收敛节奏与解码行为,参数保真以 registry 默认值为准。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ZipformerParams {
    pub max_active_paths: i32,
    pub modeling_unit: String,
    pub enable_endpoint: bool,
    pub rule1_min_trailing_silence: f32,
    pub rule2_min_trailing_silence: f32,
    pub rule3_min_utterance_length: f32,
}

impl Default for ZipformerParams {
    fn default() -> Self {
        Self {
            max_active_paths: 16,
            modeling_unit: "cjkchar+bpe".to_string(),
            enable_endpoint: true,
            rule1_min_trailing_silence: 2.4,
            rule2_min_trailing_silence: 0.8,
            rule3_min_utterance_length: 20.0,
        }
    }
}

// ---------------------------------------------------------------------------
// LocalAsr
// ---------------------------------------------------------------------------

/// 本地 sherpa-onnx 引擎。按 [`ModelKind`] 在 [`stream`](AsrEngine::stream) 内
/// (于阻塞线程上)构造对应识别器并跑解码循环。
pub struct LocalAsr {
    kind: ModelKind,
    model_dir: PathBuf,
    /// silero-vad ONNX 路径;存在则启用 VAD 分段,否则离线路径退化整段解码。
    vad_model_path: Option<PathBuf>,
    /// CT-Transformer 标点模型路径;`kind` 无内置标点
    /// (`!kind.has_builtin_punctuation()`)、此文件存在、且
    /// `punctuation_mode != "off"` 时,`Final` 文本会补一遍标点(见
    /// `EventSink`)。缺内置标点判定之一不满足则保持原样,不报错。
    punct_model_path: Option<PathBuf>,
    /// 标点开关(`asr_common.punctuation_mode`):`"auto"`(默认)按下载状态 +
    /// 内置标点判定自动决定;`"off"` 无论是否已下载都不补标点。见
    /// `load_punct_processor`。
    punctuation_mode: String,
    /// 热词替换开关(`asr_common.hotword_replace`):为 `true` 时,`Final` 文本
    /// 送出前先跑一遍 [`replace_hotword_homophones`],把与热词同音但用字不同
    /// 的片段替换回热词本字;`false` 原样透传。见 `EventSink::blocking_send`。
    hotword_replace: bool,
    /// 模拟流式开关(`asr_common.stream_simulate`):为 `true` 时,离线模型
    /// (SenseVoice/FunASR-Nano/Qwen3-ASR)每句新增的最终文本先按字符逐步
    /// 揭示成一串 `Partial` 事件,再发 `Final`,观感对齐 Zipformer 等流式模型;
    /// `false` 保持"整句一次性上屏"的原有行为。只作用于离线路径——流式模型
    /// 本身已经在流式下发,不受此开关影响(`is_streaming`)。见
    /// `emit_offline_final`。
    stream_simulate: bool,
    defaults: AsrDefaults,
    vad: VadParams,
    sense_voice: SenseVoiceParams,
    funasr: FunasrParams,
    qwen3: Qwen3Params,
    zipformer: ZipformerParams,
}

/// 逐模型 + 通用参数的一次性注入载体(由 `session.rs` 从 `AppConfig` 组装)。
/// 只在构造 [`LocalAsr`] 时用一次,避免 `with_params` 参数列表过长。
pub struct LocalParams {
    pub defaults: AsrDefaults,
    pub vad: VadParams,
    pub sense_voice: SenseVoiceParams,
    pub funasr: FunasrParams,
    pub qwen3: Qwen3Params,
    pub zipformer: ZipformerParams,
    /// `asr_common.punctuation_mode`,原样传给 [`LocalAsr::punctuation_mode`]。
    pub punctuation_mode: String,
    /// `asr_common.hotword_replace`,原样传给 [`LocalAsr::hotword_replace`]。
    pub hotword_replace: bool,
    /// `asr_common.stream_simulate`,原样传给 [`LocalAsr::stream_simulate`]。
    pub stream_simulate: bool,
}

impl LocalAsr {
    /// 构造。`model_dir` 为该模型解压后的目录(`models::model_dir`)。默认参数
    /// 全部取各结构 `Default`(= registry 值);实际会话前由
    /// [`with_params`](LocalAsr::with_params) 用 `AppConfig` 里的用户配置覆盖。
    ///
    /// 说明:签名原本是 `new(kind, model_dir, hotwords)`,但本仓
    /// `AsrEngine::stream` 已在每次会话把 `hotwords` 传入,故本实现遵循 trait,
    /// 热词随 `stream` 到达(见模块文档"移植适配"),`new` 不再收 hotwords。
    pub fn new(kind: ModelKind, model_dir: impl Into<PathBuf>) -> Result<Self> {
        Ok(Self {
            kind,
            model_dir: model_dir.into(),
            vad_model_path: None,
            punct_model_path: None,
            punctuation_mode: "auto".to_string(),
            hotword_replace: true,
            stream_simulate: true,
            defaults: AsrDefaults::default(),
            vad: VadParams::default(),
            sense_voice: SenseVoiceParams::default(),
            funasr: FunasrParams::default(),
            qwen3: Qwen3Params::default(),
            zipformer: ZipformerParams::default(),
        })
    }

    /// 用配置里的逐模型 + 通用参数覆盖默认值(`session.rs` 每次会话调用一次)。
    pub fn with_params(mut self, p: LocalParams) -> Self {
        self.defaults = p.defaults;
        self.vad = p.vad;
        self.sense_voice = p.sense_voice;
        self.funasr = p.funasr;
        self.qwen3 = p.qwen3;
        self.zipformer = p.zipformer;
        self.punctuation_mode = p.punctuation_mode;
        self.hotword_replace = p.hotword_replace;
        self.stream_simulate = p.stream_simulate;
        self
    }

    /// 指定 silero-vad 模型文件(存在才启用 VAD 分段)。
    pub fn with_vad_model(mut self, path: impl Into<PathBuf>) -> Self {
        let p = path.into();
        if p.exists() {
            self.vad_model_path = Some(p);
        }
        self
    }

    /// 指定标点恢复模型文件(存在、`!kind.has_builtin_punctuation()`、且
    /// `punctuation_mode != "off"` 时才启用标点后处理;`kind` 本身自带标点、
    /// 文件不存在、或用户已关闭标点开关都保持原样不变)。
    pub fn with_punct_model(mut self, path: impl Into<PathBuf>) -> Self {
        let p = path.into();
        if p.exists() {
            self.punct_model_path = Some(p);
        }
        self
    }

    /// 是否为流式(在线)模型。
    fn is_streaming(&self) -> bool {
        matches!(self.kind, ModelKind::Zipformer | ModelKind::ZipformerZh)
    }
}

/// 传给工作线程的构造参数(全部 `Send`,可 move 进线程)。
struct WorkerBuild {
    kind: ModelKind,
    model_dir: PathBuf,
    vad_model_path: Option<PathBuf>,
    punct_model_path: Option<PathBuf>,
    punctuation_mode: String,
    hotword_replace: bool,
    stream_simulate: bool,
    defaults: AsrDefaults,
    vad: VadParams,
    sense_voice: SenseVoiceParams,
    funasr: FunasrParams,
    qwen3: Qwen3Params,
    zipformer: ZipformerParams,
    hotwords: Vec<String>,
}

/// 工作线程指令。
enum WorkerCmd {
    Audio(Vec<f32>),
    Finish,
}

#[async_trait::async_trait]
impl AsrEngine for LocalAsr {
    async fn stream(
        &self,
        mut audio_rx: mpsc::Receiver<Vec<u8>>,
        hotwords: Vec<String>,
        sink: mpsc::Sender<AsrEvent>,
    ) -> Result<()> {
        let build = WorkerBuild {
            kind: self.kind,
            model_dir: self.model_dir.clone(),
            vad_model_path: self.vad_model_path.clone(),
            punct_model_path: self.punct_model_path.clone(),
            punctuation_mode: self.punctuation_mode.clone(),
            hotword_replace: self.hotword_replace,
            stream_simulate: self.stream_simulate,
            defaults: self.defaults.clone(),
            vad: self.vad.clone(),
            sense_voice: self.sense_voice.clone(),
            funasr: self.funasr.clone(),
            qwen3: self.qwen3.clone(),
            zipformer: self.zipformer.clone(),
            hotwords,
        };
        let streaming = self.is_streaming();

        // 命令通道:无界,避免模型加载(可能数秒)期间 append 阻塞 tokio 线程,
        // 也不丢弃开头的音频(短促速记里句首极其重要)。
        let (cmd_tx, cmd_rx) = std_mpsc::channel::<WorkerCmd>();
        // 构造结果回执:识别器加载成功/失败。失败时线程已先发过 Error 事件。
        let (build_tx, build_rx) = tokio::sync::oneshot::channel::<Result<(), String>>();

        let sink_worker = sink.clone();
        let handle = std::thread::Builder::new()
            .name("classmemo-local-asr".to_string())
            .spawn(move || {
                worker_main(build, streaming, cmd_rx, sink_worker, build_tx);
            })
            .map_err(|e| anyhow!("启动本地识别线程失败: {e}"))?;

        // 等待识别器构造完成。
        match build_rx.await {
            Ok(Ok(())) => {}
            Ok(Err(msg)) => {
                let _ = tokio::task::spawn_blocking(move || handle.join()).await;
                return Err(anyhow!(msg));
            }
            Err(_) => {
                // 线程在回执前就退出(异常);尽力发一次 Error。
                let _ = sink
                    .send(AsrEvent::Error("本地识别线程意外退出".into()))
                    .await;
                let _ = tokio::task::spawn_blocking(move || handle.join()).await;
                return Err(anyhow!("本地识别线程意外退出"));
            }
        }

        // 送音频直到通道关闭(录音结束)。
        while let Some(bytes) = audio_rx.recv().await {
            let samples = pcm_i16le_to_f32(&bytes);
            if cmd_tx.send(WorkerCmd::Audio(samples)).is_err() {
                break; // 工作线程已退出
            }
        }
        // 音频结束:finish 收尾,worker 会发最终 Final。
        let _ = cmd_tx.send(WorkerCmd::Finish);
        drop(cmd_tx);

        let _ = tokio::task::spawn_blocking(move || handle.join()).await;
        Ok(())
    }
}

/// i16 小端 PCM 字节流 → f32 样本([-1,1))。奇数尾字节丢弃(不应发生)。
fn pcm_i16le_to_f32(bytes: &[u8]) -> Vec<f32> {
    bytes
        .chunks_exact(2)
        .map(|b| i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.0)
        .collect()
}

// ---------------------------------------------------------------------------
// 工作线程:构造识别器 + 跑解码循环
// ---------------------------------------------------------------------------

fn worker_main(
    build: WorkerBuild,
    streaming: bool,
    cmd_rx: std_mpsc::Receiver<WorkerCmd>,
    sink: mpsc::Sender<AsrEvent>,
    build_tx: tokio::sync::oneshot::Sender<Result<(), String>>,
) {
    if streaming {
        // ── Zipformer 在线流式 ──
        let recognizer = match build_online_recognizer(&build) {
            Ok(r) => r,
            Err(e) => {
                let _ = sink.blocking_send(AsrEvent::Error(e.clone()));
                let _ = build_tx.send(Err(e));
                return;
            }
        };
        let stream = recognizer.create_stream();
        let punct = load_punct_processor(&build);
        let event_sink = EventSink {
            sink,
            punct,
            hotword_replace: build.hotword_replace,
            hotwords: build.hotwords.clone(),
        };
        let _ = build_tx.send(Ok(()));
        run_online_worker(&recognizer, &stream, cmd_rx, &event_sink);
    } else {
        // ── 离线(SenseVoice / FunASR-Nano / Qwen3-ASR)──
        let recognizer = match build_offline_recognizer(&build) {
            Ok(r) => r,
            Err(e) => {
                let _ = sink.blocking_send(AsrEvent::Error(e.clone()));
                let _ = build_tx.send(Err(e));
                return;
            }
        };
        // VAD 可选:构造失败或未提供都退化为整段解码(不视为致命)。
        let vad =
            build
                .vad_model_path
                .as_ref()
                .and_then(|p| match VadProcessor::new(p, &build.vad) {
                    Ok(v) => Some(v),
                    Err(e) => {
                        log_vad_fallback(&e);
                        None
                    }
                });
        let punct = load_punct_processor(&build);
        let event_sink = EventSink {
            sink,
            punct,
            hotword_replace: build.hotword_replace,
            hotwords: build.hotwords.clone(),
        };
        let _ = build_tx.send(Ok(()));
        run_offline_worker(&recognizer, vad, build.stream_simulate, cmd_rx, &event_sink);
    }
}

fn log_vad_fallback(err: &str) {
    log::warn!("[classmemo] VAD 初始化失败,退化为整段解码: {err}");
}

fn log_punct_fallback(err: &str) {
    log::warn!("[classmemo] 标点模型加载失败,识别结果将不带标点: {err}");
}

/// `kind` 自带标点(FunASR-Nano/Qwen3-ASR)时不加载,避免重复处理;
/// `punctuation_mode == "off"` 时用户已明确关闭,同样不加载(即使模型已下载);
/// 否则仅在标点模型文件已就位(`with_punct_model` 已做过存在性检查)时尝试
/// 加载。加载失败(如模型文件损坏)按 [`VadProcessor`] 同样的"降级不致命"
/// 处理:记一条警告日志,返回 `None`,识别照常进行、只是没有标点。构造发生
/// 在 `worker_main` 所在的专用推理 OS 线程上,不阻塞 tokio 运行时。
fn load_punct_processor(build: &WorkerBuild) -> Option<PunctuationProcessor> {
    if build.kind.has_builtin_punctuation() {
        return None;
    }
    if build.punctuation_mode == "off" {
        return None;
    }
    let path = build.punct_model_path.as_ref()?;
    match PunctuationProcessor::new(path) {
        Ok(p) => Some(p),
        Err(e) => {
            log_punct_fallback(&e);
            None
        }
    }
}

/// 把 `Final` 事件送出前可选地补一遍标点,`Partial`/`Error` 原样透传。包一层
/// 而不是给每个解码循环函数额外传一个 `Option<&PunctuationProcessor>`
/// 参数、在每个发送点手写判断——本仓 `Final`/`Partial` 发送点分散在
/// `process_offline_segments`/`run_offline_worker`/`decode_online_ready`/
/// `finish_online_stream` 四个函数里,统一换成这一个类型,调用方写法
/// (`sink.blocking_send(...)`)完全不变。
struct EventSink {
    sink: mpsc::Sender<AsrEvent>,
    punct: Option<PunctuationProcessor>,
    /// `asr_common.hotword_replace`:为真时对 `Final` 文本先跑一遍
    /// [`replace_hotword_homophones`],见 `blocking_send` 里的顺序说明。
    hotword_replace: bool,
    hotwords: Vec<String>,
}

impl EventSink {
    /// 对一段文本跑一遍热词同音替换 + 标点恢复,返回处理后的结果,但不发送。
    ///
    /// 顺序:热词同音替换先跑在原始识别文本上,标点恢复后跑——先把用字纠正
    /// 回热词本字,再让标点模型看着"纠正后的干净文本"补标点,两者互不冲突
    /// (替换只换等长的字符片段,不产生/吃掉任何标点符号)。
    ///
    /// `emit_offline_final`(`stream_simulate` 揭示阶段)需要提前知道"处理后
    /// 的最终文本"才能对新增内容做增量揭示;`blocking_send` 真正发送 `Final`
    /// 事件时复用同一个函数,两处处理逻辑不会走岔。
    fn process_final_text(&self, text: &str) -> String {
        let text = if self.hotword_replace {
            replace_hotword_homophones(text, &self.hotwords)
        } else {
            text.to_string()
        };
        match &self.punct {
            Some(p) => p.add_punctuation(&text),
            None => text,
        }
    }

    fn blocking_send(&self, event: AsrEvent) -> Result<(), mpsc::error::SendError<AsrEvent>> {
        let event = match event {
            AsrEvent::Final(text) => AsrEvent::Final(self.process_final_text(&text)),
            other => other,
        };
        self.sink.blocking_send(event)
    }
}

// ---------------------------------------------------------------------------
// 离线识别器构造(SenseVoice / FunASR-Nano / Qwen3-ASR)
// ---------------------------------------------------------------------------

/// 解析模型目录下的文件路径;不存在则 None。
fn model_file(model_dir: &Path, name: &str) -> Option<String> {
    let p = model_dir.join(name);
    if p.exists() {
        p.to_str().map(str::to_string)
    } else {
        None
    }
}

fn build_offline_recognizer(build: &WorkerBuild) -> Result<OfflineRecognizer, String> {
    let config = assemble_offline_config(build)?;
    OfflineRecognizer::create(&config)
        .ok_or_else(|| format!("创建离线识别器失败({:?})", build.kind))
}

/// 组装离线识别器配置(纯函数,不加载模型)。与创建分离,便于单测钉住
/// 参数保真(registry 默认值)。
fn assemble_offline_config(build: &WorkerBuild) -> Result<OfflineRecognizerConfig, String> {
    let dir = &build.model_dir;
    let num_threads = build.defaults.num_threads as i32;
    let provider = Some(build.defaults.provider.clone());

    let mut config = OfflineRecognizerConfig::default();
    config.model_config.num_threads = num_threads;
    config.model_config.debug = cfg!(debug_assertions);
    config.model_config.provider = provider;

    match build.kind {
        ModelKind::SenseVoice => {
            let model = model_file(dir, "model.int8.onnx")
                .ok_or_else(|| "SenseVoice 缺少 model.int8.onnx".to_string())?;
            config.model_config.sense_voice = OfflineSenseVoiceModelConfig {
                model: Some(model),
                language: Some(build.sense_voice.language.clone()),
                use_itn: build.sense_voice.use_itn,
            };
            config.model_config.tokens = model_file(dir, "tokens.txt");
            config.model_config.model_type = Some("sense_voice".to_string());
        }
        ModelKind::FunasrNano => {
            let encoder_adaptor = model_file(dir, "encoder_adaptor.int8.onnx")
                .ok_or_else(|| "FunASR-Nano 缺少 encoder_adaptor.int8.onnx".to_string())?;
            let llm = model_file(dir, "llm.int8.onnx")
                .ok_or_else(|| "FunASR-Nano 缺少 llm.int8.onnx".to_string())?;
            let embedding = model_file(dir, "embedding.int8.onnx")
                .ok_or_else(|| "FunASR-Nano 缺少 embedding.int8.onnx".to_string())?;
            let tokenizer = dir.join("Qwen3-0.6B");
            let tokenizer = tokenizer
                .exists()
                .then(|| tokenizer.to_str().map(str::to_string))
                .flatten()
                .ok_or_else(|| "FunASR-Nano 缺少 Qwen3-0.6B 分词器目录".to_string())?;
            config.model_config.funasr_nano = OfflineFunASRNanoModelConfig {
                encoder_adaptor: Some(encoder_adaptor),
                llm: Some(llm),
                embedding: Some(embedding),
                tokenizer: Some(tokenizer),
                // 逐模型参数来自配置(FunasrParams),默认 = registry 值。
                system_prompt: Some(build.funasr.system_prompt.clone()),
                user_prompt: Some(build.funasr.user_prompt.clone()),
                max_new_tokens: build.funasr.max_new_tokens,
                temperature: build.funasr.temperature,
                top_p: build.funasr.top_p,
                seed: build.funasr.seed,
                language: Some(build.funasr.language.clone()),
                itn: if build.funasr.itn { 1 } else { 0 },
                hotwords: build_funasr_hotwords(&build.hotwords),
            };
            config.model_config.model_type = Some("funasr_nano".to_string());
        }
        ModelKind::Qwen3Asr => {
            let conv_frontend = model_file(dir, "conv_frontend.onnx")
                .ok_or_else(|| "Qwen3-ASR 缺少 conv_frontend.onnx".to_string())?;
            let encoder = model_file(dir, "encoder.int8.onnx")
                .ok_or_else(|| "Qwen3-ASR 缺少 encoder.int8.onnx".to_string())?;
            let decoder = model_file(dir, "decoder.int8.onnx")
                .ok_or_else(|| "Qwen3-ASR 缺少 decoder.int8.onnx".to_string())?;
            let tokenizer = dir.join("tokenizer");
            let tokenizer = tokenizer
                .exists()
                .then(|| tokenizer.to_str().map(str::to_string))
                .flatten()
                .ok_or_else(|| "Qwen3-ASR 缺少 tokenizer 目录".to_string())?;
            config.model_config.qwen3_asr = OfflineQwen3ASRModelConfig {
                conv_frontend: Some(conv_frontend),
                encoder: Some(encoder),
                decoder: Some(decoder),
                tokenizer: Some(tokenizer),
                // 逐模型参数来自配置(Qwen3Params),默认 = registry 值。
                max_total_len: build.qwen3.max_total_len,
                max_new_tokens: build.qwen3.max_new_tokens,
                temperature: build.qwen3.temperature,
                top_p: build.qwen3.top_p,
                seed: build.qwen3.seed,
                hotwords: build_funasr_hotwords(&build.hotwords),
            };
            // Qwen3-ASR 用 tokenizer 目录,tokens 必须置空串(`qwen3_asr.rs:48`)。
            config.model_config.tokens = Some(String::new());
        }
        ModelKind::Zipformer | ModelKind::ZipformerZh => {
            return Err("Zipformer 是流式模型,不该走离线构造".to_string());
        }
    }

    Ok(config)
}

// ---------------------------------------------------------------------------
// 在线识别器构造(Zipformer streaming transducer)
// ---------------------------------------------------------------------------

fn build_online_recognizer(build: &WorkerBuild) -> Result<OnlineRecognizer, String> {
    let config = assemble_online_config(build);
    OnlineRecognizer::create(&config).ok_or_else(|| "创建在线识别器失败(Zipformer)".to_string())
}

/// 组装在线识别器配置(纯函数,不加载模型)。与创建分离,便于单测钉住
/// endpoint 规则等参数保真。
fn assemble_online_config(build: &WorkerBuild) -> OnlineRecognizerConfig {
    let dir = &build.model_dir;
    let mut config = OnlineRecognizerConfig::default();
    // 中英双语款(Zipformer)与纯中文款(ZipformerZh)的模型文件命名不同,
    // 按种类分别取文件名;其余字段(endpoint 规则/束宽等)两者共用一份
    // ZipformerParams,行为一致。
    let (encoder_name, decoder_name, joiner_name) = match build.kind {
        ModelKind::ZipformerZh => ("encoder.int8.onnx", "decoder.onnx", "joiner.int8.onnx"),
        _ => (
            "encoder-epoch-99-avg-1.int8.onnx",
            "decoder-epoch-99-avg-1.onnx",
            "joiner-epoch-99-avg-1.int8.onnx",
        ),
    };
    config.model_config.transducer.encoder = model_file(dir, encoder_name);
    config.model_config.transducer.decoder = model_file(dir, decoder_name);
    config.model_config.transducer.joiner = model_file(dir, joiner_name);
    config.model_config.tokens = model_file(dir, "tokens.txt");
    config.model_config.num_threads = build.defaults.num_threads as i32;
    config.model_config.debug = cfg!(debug_assertions);
    config.model_config.provider = Some(build.defaults.provider.clone());
    // 逐模型参数来自配置(ZipformerParams),默认 = registry 值
    // (endpoint 规则 2.4/0.8/20、束宽 16、建模单元 cjkchar+bpe)。
    config.enable_endpoint = build.zipformer.enable_endpoint;
    config.rule1_min_trailing_silence = build.zipformer.rule1_min_trailing_silence;
    config.rule2_min_trailing_silence = build.zipformer.rule2_min_trailing_silence;
    config.rule3_min_utterance_length = build.zipformer.rule3_min_utterance_length;
    // 解码束宽无论是否有热词都按配置值(greedy_search 会忽略,无副作用)。
    config.max_active_paths = build.zipformer.max_active_paths;

    // 建模单元以磁盘上是否真有 bpe.vocab 为准,不盲信配置里的字符串——
    // 两个 Zipformer 变体共用同一份 ZipformerParams,若用户先选过双语款
    // 再切到纯中文款,配置里的 modeling_unit 可能仍是残留的 "cjkchar+bpe",
    // 但纯中文款模型目录压根没有 bpe.vocab,此时应强制退回 "cjkchar"。
    let bpe_vocab = model_file(dir, "bpe.vocab");
    let modeling_unit = if bpe_vocab.is_some() {
        build.zipformer.modeling_unit.clone()
    } else {
        "cjkchar".to_string()
    };
    let hotwords_buf = build_online_hotwords_buf(&build.hotwords, &modeling_unit, dir);

    if let Some(buf) = hotwords_buf {
        config.decoding_method = Some("modified_beam_search".to_string());
        config.hotwords_score = 4.0;
        config.hotwords_buf = Some(buf);
        config.model_config.modeling_unit = Some(modeling_unit);
        config.model_config.bpe_vocab = bpe_vocab;
    } else {
        config.decoding_method = Some("greedy_search".to_string());
    }

    config
}

// ---------------------------------------------------------------------------
// 离线解码循环(VAD 分段;缺 VAD 时整段解码)——移植自 offline.rs:143-215
// ---------------------------------------------------------------------------

fn decode_offline_segment(recognizer: &OfflineRecognizer, samples: &[f32]) -> String {
    if samples.is_empty() {
        return String::new();
    }
    let stream = recognizer.create_stream();
    stream.accept_waveform(SAMPLE_RATE, samples);
    recognizer.decode(&stream);
    stream
        .get_result()
        .map(|r| r.text.trim().to_string())
        .filter(|t| !t.is_empty())
        .unwrap_or_default()
}

/// 解码一批 VAD 段,累计后按增长发 `Final`(`stream_simulate` 打开时,发
/// `Final` 之前先揭示新增内容,见 [`emit_offline_final`])。
fn process_offline_segments(
    recognizer: &OfflineRecognizer,
    segments: Vec<Vec<f32>>,
    accumulated: &mut String,
    last_confirmed: &mut String,
    stream_simulate: bool,
    sink: &EventSink,
) {
    for seg in segments {
        let duration = seg.len() as f32 / SAMPLE_RATE as f32;
        if duration < MIN_SEGMENT_DURATION {
            continue;
        }
        let text = decode_offline_segment(recognizer, &seg);
        if !text.is_empty() {
            append_text(accumulated, &text);
            emit_offline_final(accumulated, last_confirmed, stream_simulate, sink);
        }
    }
}

fn run_offline_worker(
    recognizer: &OfflineRecognizer,
    mut vad: Option<VadProcessor>,
    stream_simulate: bool,
    cmd_rx: std_mpsc::Receiver<WorkerCmd>,
    sink: &EventSink,
) {
    let mut accumulated = String::new();
    // `stream_simulate` 揭示阶段的增量基准:上一次实际发出的(已 post-processed)
    // `Final` 文本,见 `emit_offline_final`/`offline_reveal_growth`。
    let mut last_confirmed = String::new();
    // 无 VAD 时缓冲全部音频,Finish 时一次性解码。
    let mut raw_buffer: Vec<f32> = Vec::new();

    while let Ok(cmd) = cmd_rx.recv() {
        match cmd {
            WorkerCmd::Audio(samples) => {
                if let Some(v) = vad.as_mut() {
                    let segments = v.accept_waveform(&samples);
                    process_offline_segments(
                        recognizer,
                        segments,
                        &mut accumulated,
                        &mut last_confirmed,
                        stream_simulate,
                        sink,
                    );
                } else {
                    raw_buffer.extend_from_slice(&samples);
                }
            }
            WorkerCmd::Finish => {
                if let Some(v) = vad.as_mut() {
                    let segments = v.flush();
                    process_offline_segments(
                        recognizer,
                        segments,
                        &mut accumulated,
                        &mut last_confirmed,
                        stream_simulate,
                        sink,
                    );
                } else if !raw_buffer.is_empty() {
                    let text = decode_offline_segment(recognizer, &raw_buffer);
                    if !text.is_empty() {
                        append_text(&mut accumulated, &text);
                    }
                }
                // 收尾:发一次最终累计 Final(即使为空,便于上层判定结束)。
                emit_offline_final(&accumulated, &mut last_confirmed, stream_simulate, sink);
                break;
            }
        }
    }
}

// ---------------------------------------------------------------------------
// 模拟流式揭示(`asr_common.stream_simulate`)——离线路径专用
// ---------------------------------------------------------------------------

/// 把一段已经识别好的文本拆成"渐进式前缀"序列,每步在末尾追加一个字符,
/// 最后一步等于完整文本。供 `emit_offline_final` 逐步下发 `Partial` 事件用。
/// 空串没有可揭示的内容,返回空序列;单字符文本只有一步(= 全文)。
pub(crate) fn reveal_steps(text: &str) -> Vec<String> {
    if text.is_empty() {
        return Vec::new();
    }
    let mut steps = Vec::with_capacity(text.chars().count());
    let mut prefix = String::new();
    for ch in text.chars() {
        prefix.push(ch);
        steps.push(prefix.clone());
    }
    steps
}

/// 两个字符序列的公共前缀长度(按字符计数,不按字节——CJK 字符是多字节
/// UTF-8,按字节切片会崩在字符边界上)。
fn common_prefix_len(a: &[char], b: &[char]) -> usize {
    a.iter().zip(b.iter()).take_while(|(x, y)| x == y).count()
}

/// 计算相对上一次已确认文本(`last_confirmed`)新增的部分——`Partial` 语义
/// 是"未确认尾巴,拼在 Final 之后显示"(见 `AsrEvent` 文档),已确认的前缀
/// 早就在屏幕上了,只有新增部分需要揭示。用公共前缀取差值而不是假定"单纯
/// 追加":标点恢复模型看到更多上下文后,理论上可能回溯性调整前一句末尾的
/// 标点,这种情况下公共前缀会在分歧点截断,揭示从分歧点重新开始,不会把
/// 整段文本重新播一遍。
fn offline_reveal_growth(processed: &str, last_confirmed: &str) -> String {
    let prev_chars: Vec<char> = last_confirmed.chars().collect();
    let new_chars: Vec<char> = processed.chars().collect();
    let common = common_prefix_len(&prev_chars, &new_chars);
    new_chars[common..].iter().collect()
}

/// 送出一次离线累计文本的 `Final`。
///
/// `stream_simulate` 打开时:先算好 post-processed(热词替换 + 标点恢复)之
/// 后的最终文本,取它相对 `last_confirmed` 的新增部分,按字符逐步下发
/// `Partial` 揭示,再发 `Final` 收尾;关闭时保持"整句一次性上屏"的原有行为
/// 不变,直接发 `Final`。
///
/// 顺序选择:先算好 post-processed 的最终文本再揭示,而不是揭示"原始识别
/// 文本"、等真正发 `Final` 时再刷成纠正后的样子——这样用户看到的是热词
/// 替换/标点恢复之后的干净文本逐字滚入,不会有"先出现错字、再突然变对"的
/// 闪烁。
fn emit_offline_final(
    accumulated: &str,
    last_confirmed: &mut String,
    stream_simulate: bool,
    sink: &EventSink,
) {
    if stream_simulate {
        let processed = sink.process_final_text(accumulated);
        let growth = offline_reveal_growth(&processed, last_confirmed);
        for step in reveal_steps(&growth) {
            let _ = sink.blocking_send(AsrEvent::Partial(step));
            std::thread::sleep(std::time::Duration::from_millis(REVEAL_STEP_DELAY_MS));
        }
        *last_confirmed = processed;
    }
    let _ = sink.blocking_send(AsrEvent::Final(accumulated.to_string()));
}

// ---------------------------------------------------------------------------
// 在线流式解码循环——移植自 online.rs:251-336(送帧/就绪解码/endpoint 收敛)
// ---------------------------------------------------------------------------

fn decode_online_ready(
    recognizer: &OnlineRecognizer,
    stream: &OnlineStream,
    finalized: &mut String,
    last_partial: &mut String,
    sink: &EventSink,
) {
    while recognizer.is_ready(stream) {
        recognizer.decode(stream);

        if let Some(result) = recognizer.get_result(stream) {
            let text = result.text.trim().to_string();
            if !text.is_empty() && text != *last_partial {
                *last_partial = text.clone();
                // 未确认尾巴:本仓 Partial 只承载"尾巴",不含已确认前缀。
                let _ = sink.blocking_send(AsrEvent::Partial(text));
            }
        }

        if recognizer.is_endpoint(stream) {
            if let Some(result) = recognizer.get_result(stream) {
                let text = result.text.trim();
                if !text.is_empty() {
                    append_text(finalized, text);
                    let _ = sink.blocking_send(AsrEvent::Final(finalized.clone()));
                }
            }
            last_partial.clear();
            recognizer.reset(stream);
        }
    }
}

fn accept_online_samples(
    recognizer: &OnlineRecognizer,
    stream: &OnlineStream,
    buffer: &mut Vec<f32>,
    samples: &[f32],
    finalized: &mut String,
    last_partial: &mut String,
    sink: &EventSink,
) {
    buffer.extend_from_slice(samples);
    while buffer.len() >= STREAMING_CHUNK_SIZE {
        let chunk: Vec<f32> = buffer.drain(..STREAMING_CHUNK_SIZE).collect();
        stream.accept_waveform(SAMPLE_RATE, &chunk);
        decode_online_ready(recognizer, stream, finalized, last_partial, sink);
    }
}

fn finish_online_stream(
    recognizer: &OnlineRecognizer,
    stream: &OnlineStream,
    buffer: &mut Vec<f32>,
    finalized: &mut String,
    last_partial: &mut String,
    sink: &EventSink,
) {
    if !buffer.is_empty() {
        stream.accept_waveform(SAMPLE_RATE, buffer.as_slice());
        buffer.clear();
        decode_online_ready(recognizer, stream, finalized, last_partial, sink);
    }
    // 尾部补 0.3s 静音促使 endpoint 收敛(`online.rs:322`)。
    let tail = vec![0.0f32; (0.3 * SAMPLE_RATE as f32) as usize];
    stream.accept_waveform(SAMPLE_RATE, &tail);
    stream.input_finished();
    decode_online_ready(recognizer, stream, finalized, last_partial, sink);

    if let Some(result) = recognizer.get_result(stream) {
        let text = result.text.trim();
        if !text.is_empty() {
            append_text(finalized, text);
        }
    }
    last_partial.clear();
    let _ = sink.blocking_send(AsrEvent::Final(finalized.clone()));
}

fn run_online_worker(
    recognizer: &OnlineRecognizer,
    stream: &OnlineStream,
    cmd_rx: std_mpsc::Receiver<WorkerCmd>,
    sink: &EventSink,
) {
    let mut finalized = String::new();
    let mut last_partial = String::new();
    let mut buffer: Vec<f32> = Vec::with_capacity(STREAMING_CHUNK_SIZE * 2);

    while let Ok(cmd) = cmd_rx.recv() {
        match cmd {
            WorkerCmd::Audio(samples) => {
                accept_online_samples(
                    recognizer,
                    stream,
                    &mut buffer,
                    &samples,
                    &mut finalized,
                    &mut last_partial,
                    sink,
                );
            }
            WorkerCmd::Finish => {
                finish_online_stream(
                    recognizer,
                    stream,
                    &mut buffer,
                    &mut finalized,
                    &mut last_partial,
                    sink,
                );
                break;
            }
        }
    }
}

// ---------------------------------------------------------------------------
// 累计文本拼接——移植自 sherpa_onnx/mod.rs:129-138
// ---------------------------------------------------------------------------

/// 把新识别文本追加到累计串:去空白、空则跳过、非空前补一个空格。
pub(crate) fn append_text(accumulated: &mut String, text: &str) {
    let text = text.trim();
    if text.is_empty() {
        return;
    }
    if !accumulated.is_empty() {
        accumulated.push(' ');
    }
    accumulated.push_str(text);
}

// ---------------------------------------------------------------------------
// VAD 封装——移植自 vad.rs:85-184
// ---------------------------------------------------------------------------

/// silero-vad 封装:缓冲输入,按 512 样本窗口喂给检测器,收集完整语音段。
pub(crate) struct VadProcessor {
    detector: VoiceActivityDetector,
    buffer: Vec<f32>,
    window_size: usize,
}

impl VadProcessor {
    pub(crate) fn new(model_path: &Path, params: &VadParams) -> Result<Self, String> {
        if !model_path.exists() {
            return Err(format!("VAD 模型文件不存在: {}", model_path.display()));
        }
        let silero = SileroVadModelConfig {
            model: model_path.to_str().map(str::to_string),
            threshold: params.threshold,
            min_silence_duration: params.min_silence_duration,
            min_speech_duration: params.min_speech_duration,
            max_speech_duration: params.max_speech_duration,
            ..Default::default()
        };
        let config = VadModelConfig {
            silero_vad: silero,
            sample_rate: SAMPLE_RATE,
            num_threads: params.num_threads as i32,
            provider: Some(params.provider.clone()),
            ..Default::default()
        };
        let detector = VoiceActivityDetector::create(&config, 30.0)
            .ok_or_else(|| "创建 VAD 检测器失败".to_string())?;
        Ok(Self {
            detector,
            buffer: Vec::with_capacity(1024),
            window_size: 512, // silero @16k
        })
    }

    /// 喂音频,返回已完成的语音段。
    pub(crate) fn accept_waveform(&mut self, samples: &[f32]) -> Vec<Vec<f32>> {
        self.buffer.extend_from_slice(samples);
        let mut segments = Vec::new();
        while self.buffer.len() >= self.window_size {
            self.detector
                .accept_waveform(&self.buffer[..self.window_size]);
            self.buffer.drain(..self.window_size);
            while let Some(seg) = self.detector.front() {
                let s = seg.samples().to_vec();
                if !s.is_empty() {
                    segments.push(s);
                }
                self.detector.pop();
            }
        }
        segments
    }

    /// 冲刷剩余缓冲,返回最后的语音段。
    pub(crate) fn flush(&mut self) -> Vec<Vec<f32>> {
        if !self.buffer.is_empty() {
            self.buffer.resize(self.window_size, 0.0);
            self.detector
                .accept_waveform(&self.buffer[..self.window_size]);
            self.buffer.clear();
        }
        self.detector.flush();
        let mut segments = Vec::new();
        while let Some(seg) = self.detector.front() {
            let s = seg.samples().to_vec();
            if !s.is_empty() {
                segments.push(s);
            }
            self.detector.pop();
        }
        segments
    }
}

// ---------------------------------------------------------------------------
// 热词处理
// ---------------------------------------------------------------------------

/// 解析 `word` 或 `word|weight` 条目;weight 默认 4.0、夹到 [1,10]。
pub(crate) fn parse_hotword_entry(entry: &str) -> (String, f32) {
    let trimmed = entry.trim();
    if let Some(pos) = trimmed.rfind('|') {
        let word = trimmed[..pos].trim().to_string();
        let w: f32 = trimmed[pos + 1..].trim().parse().unwrap_or(4.0);
        (word, w.clamp(1.0, 10.0))
    } else {
        (trimmed.to_string(), 4.0)
    }
}

/// FunASR-Nano / Qwen3-ASR 的逗号分隔热词串(剥去 `|weight`)。空列表返回 None。
pub(crate) fn build_funasr_hotwords(hotwords: &[String]) -> Option<String> {
    let words: Vec<String> = hotwords
        .iter()
        .map(|hw| parse_hotword_entry(hw).0)
        .filter(|w| !w.is_empty())
        .collect();
    if words.is_empty() {
        None
    } else {
        Some(words.join(","))
    }
}

/// 是否 CJK 表意字/日文假名(cjkchar 建模单元的独立 token)。
fn is_cjk_char(c: char) -> bool {
    matches!(c,
        '\u{3400}'..='\u{4DBF}'
        | '\u{4E00}'..='\u{9FFF}'
        | '\u{F900}'..='\u{FAFF}'
        | '\u{3040}'..='\u{30FF}'
    )
}

/// 为 cjkchar 建模单元切分热词:每个 CJK 字符单独成 token,连续拉丁/数字成一段。
fn split_cjk_hotword(word: &str) -> String {
    let mut pieces: Vec<String> = Vec::new();
    let mut latin = String::new();
    for c in word.chars() {
        if c.is_whitespace() {
            if !latin.is_empty() {
                pieces.push(std::mem::take(&mut latin));
            }
        } else if is_cjk_char(c) {
            if !latin.is_empty() {
                pieces.push(std::mem::take(&mut latin));
            }
            pieces.push(c.to_string());
        } else {
            latin.push(c);
        }
    }
    if !latin.is_empty() {
        pieces.push(latin);
    }
    pieces.join(" ")
}

/// 生成一行 transducer 热词 buffer(`TOKENS :score`)。
fn format_hotword_line(word: &str, weight: f32, needs_cjk_split: bool, uppercase: bool) -> String {
    let token_text = if needs_cjk_split {
        split_cjk_hotword(word)
    } else {
        word.to_string()
    };
    let token_text = if uppercase {
        token_text.to_uppercase()
    } else {
        token_text
    };
    format!("{token_text} :{weight}")
}

fn parse_token_line(line: &str) -> Option<String> {
    line.split_whitespace().next().map(str::to_string)
}

fn hotword_tokens_for_validation(hotword: &str) -> Vec<String> {
    let trimmed = hotword.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    if trimmed.split_whitespace().count() > 1 {
        return trimmed.split_whitespace().map(str::to_string).collect();
    }
    if trimmed.is_ascii() {
        return vec![trimmed.to_string()];
    }
    trimmed.chars().map(|ch| ch.to_string()).collect()
}

/// cjkchar 模型的 OOV 过滤:只保留 token 都在 tokens.txt 里的热词
/// (sherpa 对 OOV token 会抛不可捕获的 C++ 异常)。移植自 `online.rs:610-627`。
fn filter_valid_hotwords(hotwords: &[String], tokens: Option<&HashSet<String>>) -> Vec<String> {
    let Some(vocab) = tokens else {
        return hotwords.to_vec();
    };
    hotwords
        .iter()
        .filter(|hw| {
            // 校验按解析出的词本身(剥掉 `|weight` 后缀),否则权重数字/竖线
            // 会被当成 token 一并校验,导致带权重的合法热词被误判成 OOV。
            let word = parse_hotword_entry(hw).0;
            let pieces = hotword_tokens_for_validation(&word);
            !pieces.is_empty() && pieces.iter().all(|p| vocab.contains(p))
        })
        .cloned()
        .collect()
}

/// bpe.vocab 里出现过的字符集合。移植自 `online.rs:634-650`。
fn bpe_char_set(bpe_vocab_path: &Path) -> HashSet<char> {
    let Ok(content) = fs::read_to_string(bpe_vocab_path) else {
        return HashSet::new();
    };
    content
        .lines()
        .filter_map(|line| {
            let token = line.split('\t').next()?;
            if token.starts_with('<') {
                return None;
            }
            Some(token.trim_start_matches('▁').chars().collect::<Vec<_>>())
        })
        .flatten()
        .collect()
}

/// bpe 模型的字符过滤:剔除含 bpe 词表无法编码字符的热词。移植自 `online.rs:658-682`。
fn filter_bpe_chars(hotwords: &[String], bpe_chars: &HashSet<char>) -> Vec<String> {
    hotwords
        .iter()
        .filter(|hw| {
            let (word, _weight) = parse_hotword_entry(hw);
            let cleaned: String = word.chars().filter(|c| !c.is_ascii_punctuation()).collect();
            if cleaned.is_empty() {
                return false;
            }
            cleaned
                .chars()
                .all(|c| !c.is_ascii_graphic() || c.is_ascii_alphabetic() || bpe_chars.contains(&c))
        })
        .cloned()
        .collect()
}

/// 构造 Zipformer 在线热词 in-memory buffer。无有效热词时返回 None(走 greedy_search)。
fn build_online_hotwords_buf(
    hotwords: &[String],
    modeling_unit: &str,
    model_dir: &Path,
) -> Option<Vec<u8>> {
    if hotwords.is_empty() {
        return None;
    }
    let is_cjkchar_only = modeling_unit == "cjkchar";
    let is_bpe = modeling_unit.contains("bpe");

    let valid_tokens: Option<HashSet<String>> = if is_cjkchar_only {
        let tokens_path = model_dir.join("tokens.txt");
        tokens_path
            .exists()
            .then(|| fs::read_to_string(&tokens_path).ok())
            .flatten()
            .map(|content| content.lines().filter_map(parse_token_line).collect())
    } else {
        None
    };

    let mut filtered: Vec<String> = if is_cjkchar_only {
        filter_valid_hotwords(hotwords, valid_tokens.as_ref())
    } else {
        hotwords.to_vec()
    };

    if is_bpe {
        let bpe_path = model_dir.join("bpe.vocab");
        let bpe_chars = bpe_char_set(&bpe_path);
        if !bpe_chars.is_empty() {
            filtered = filter_bpe_chars(&filtered, &bpe_chars);
        }
    }

    if filtered.is_empty() {
        return None;
    }

    let needs_cjk_split = modeling_unit.contains("cjkchar");
    let lines: Vec<String> = filtered
        .iter()
        .map(|hw| {
            let (word, weight) = parse_hotword_entry(hw);
            let cleaned: String = word.chars().filter(|c| !c.is_ascii_punctuation()).collect();
            format_hotword_line(&cleaned, weight, needs_cjk_split, is_bpe)
        })
        .collect();

    Some(lines.join("\n").into_bytes())
}

// ---------------------------------------------------------------------------
// 热词同音替换(`asr_common.hotword_replace`)
// ---------------------------------------------------------------------------

/// 把识别文本里与热词表「同音异字」的片段替换回热词本字。
///
/// 逐个热词(先按 [`parse_hotword_entry`] 剥掉 `|weight` 后缀)按其字符长度
/// 在文本上开等长滑动窗口:窗口拼音(`crate::store::pinyin_of`,与
/// `matcher.rs` 学生同音判断同一口径)等于热词拼音、但窗口原文与热词本字不同
/// 才替换——只做「等长 + 全拼音相同」的保守匹配,不做模糊/编辑距离匹配,
/// 避免把本就正确的文字改错。命中后跳过整个匹配片段继续扫描(不与已替换区域
/// 重叠再匹配);多个热词按字符数从长到短依次处理,让更长的热词优先吃到匹配
/// 片段,短热词不会抢先切碎本该属于长热词的区间。热词列表为空、或没有一个
/// 热词命中时原样返回。
pub(crate) fn replace_hotword_homophones(text: &str, hotwords: &[String]) -> String {
    let mut entries: Vec<(Vec<char>, String)> = hotwords
        .iter()
        .filter_map(|hw| {
            let (word, _weight) = parse_hotword_entry(hw);
            let word = word.trim();
            if word.is_empty() {
                return None;
            }
            let pinyin = crate::store::pinyin_of(word);
            if pinyin.is_empty() {
                return None;
            }
            Some((word.chars().collect::<Vec<char>>(), pinyin))
        })
        .collect();
    if entries.is_empty() {
        return text.to_string();
    }
    // 长词优先,避免短热词先一步切碎本该属于长热词的片段。
    entries.sort_by_key(|(chars, _)| std::cmp::Reverse(chars.len()));

    let mut chars: Vec<char> = text.chars().collect();
    for (hw_chars, hw_pinyin) in &entries {
        let len = hw_chars.len();
        if len == 0 || len > chars.len() {
            continue;
        }
        let mut i = 0;
        while i + len <= chars.len() {
            let window = &chars[i..i + len];
            if window != hw_chars.as_slice() {
                let window_str: String = window.iter().collect();
                if crate::store::pinyin_of(&window_str) == *hw_pinyin {
                    chars.splice(i..i + len, hw_chars.iter().cloned());
                    i += len; // 跳过刚替换的片段,不重叠再匹配
                    continue;
                }
            }
            i += 1;
        }
    }
    chars.into_iter().collect()
}

// ---------------------------------------------------------------------------
// Tests(纯函数;不加载模型)
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pcm_conversion_roundtrips_scale() {
        // 0, 最大正, 最小负。
        let bytes = [0x00, 0x00, 0xFF, 0x7F, 0x00, 0x80];
        let f = pcm_i16le_to_f32(&bytes);
        assert_eq!(f.len(), 3);
        assert!((f[0] - 0.0).abs() < 1e-6);
        assert!((f[1] - 32767.0 / 32768.0).abs() < 1e-6);
        assert!((f[2] + 1.0).abs() < 1e-6);
    }

    #[test]
    fn pcm_conversion_drops_odd_trailing_byte() {
        let f = pcm_i16le_to_f32(&[0x00, 0x00, 0x01]);
        assert_eq!(f.len(), 1);
    }

    #[test]
    fn append_text_cumulative_semantics() {
        let mut acc = String::new();
        append_text(&mut acc, "今天");
        assert_eq!(acc, "今天");
        append_text(&mut acc, "  ");
        assert_eq!(acc, "今天");
        append_text(&mut acc, "张浩没有交作业");
        assert_eq!(acc, "今天 张浩没有交作业");
    }

    // ── reveal_steps / offline_reveal_growth(`stream_simulate` 揭示助手)──

    #[test]
    fn reveal_steps_progressive_prefixes() {
        assert_eq!(
            reveal_steps("今天天气好"),
            vec!["今", "今天", "今天天", "今天天气", "今天天气好"]
        );
    }

    #[test]
    fn reveal_steps_empty_text_has_no_partials() {
        assert!(reveal_steps("").is_empty());
    }

    #[test]
    fn reveal_steps_single_char_is_one_step() {
        assert_eq!(reveal_steps("好"), vec!["好".to_string()]);
    }

    #[test]
    fn offline_reveal_growth_is_delta_since_last_confirmed() {
        assert_eq!(offline_reveal_growth("今天天气好", "今天"), "天气好");
        assert_eq!(offline_reveal_growth("今天天气好", ""), "今天天气好");
        assert_eq!(offline_reveal_growth("今天", "今天"), "");
    }

    #[test]
    fn offline_reveal_growth_reveals_from_divergence_point_when_prefix_changes() {
        // 标点模型对已确认前缀做了回溯性调整(如把句末的逗号改成句号)时,
        // 公共前缀会在分歧点截断,只重新揭示分歧点之后的内容。
        assert_eq!(offline_reveal_growth("AB", "AC"), "B");
    }

    #[test]
    fn emit_offline_final_reveals_growth_then_commits_when_simulated() {
        let (tx, mut rx) = mpsc::channel::<AsrEvent>(16);
        let sink = EventSink {
            sink: tx,
            punct: None,
            hotword_replace: false,
            hotwords: Vec::new(),
        };
        let mut last_confirmed = String::new();
        emit_offline_final("你好", &mut last_confirmed, true, &sink);

        match rx.try_recv().unwrap() {
            AsrEvent::Partial(t) => assert_eq!(t, "你"),
            other => panic!("unexpected {other:?}"),
        }
        match rx.try_recv().unwrap() {
            AsrEvent::Partial(t) => assert_eq!(t, "你好"),
            other => panic!("unexpected {other:?}"),
        }
        match rx.try_recv().unwrap() {
            AsrEvent::Final(t) => assert_eq!(t, "你好"),
            other => panic!("unexpected {other:?}"),
        }
        assert!(rx.try_recv().is_err());
        assert_eq!(last_confirmed, "你好");

        // 下一句只揭示新增部分,不重播已确认的"你好"。
        emit_offline_final("你好 天气不错", &mut last_confirmed, true, &sink);
        match rx.try_recv().unwrap() {
            AsrEvent::Partial(t) => assert_eq!(t, " "),
            other => panic!("unexpected {other:?}"),
        }
    }

    #[test]
    fn emit_offline_final_sends_final_directly_when_not_simulated() {
        let (tx, mut rx) = mpsc::channel::<AsrEvent>(16);
        let sink = EventSink {
            sink: tx,
            punct: None,
            hotword_replace: false,
            hotwords: Vec::new(),
        };
        let mut last_confirmed = String::new();
        emit_offline_final("你好", &mut last_confirmed, false, &sink);
        match rx.try_recv().unwrap() {
            AsrEvent::Final(t) => assert_eq!(t, "你好"),
            other => panic!("unexpected {other:?}"),
        }
        assert!(rx.try_recv().is_err());
    }

    #[test]
    fn event_sink_without_punct_passes_events_through_unchanged() {
        // `punct: None`(标点模型未下载,或当前 kind 自带标点)时,`EventSink`
        // 必须是纯透传——不改文本、不吞事件、不 panic。
        let (tx, mut rx) = mpsc::channel::<AsrEvent>(4);
        let sink = EventSink {
            sink: tx,
            punct: None,
            hotword_replace: false,
            hotwords: Vec::new(),
        };
        sink.blocking_send(AsrEvent::Final("你好".to_string()))
            .unwrap();
        sink.blocking_send(AsrEvent::Partial("你".to_string()))
            .unwrap();
        match rx.try_recv().unwrap() {
            AsrEvent::Final(t) => assert_eq!(t, "你好"),
            other => panic!("unexpected {other:?}"),
        }
        match rx.try_recv().unwrap() {
            AsrEvent::Partial(t) => assert_eq!(t, "你"),
            other => panic!("unexpected {other:?}"),
        }
    }

    #[test]
    fn load_punct_processor_skips_kinds_with_builtin_punctuation() {
        // FunASR-Nano 自带标点:即便传了一个(不存在的)标点模型路径,也不该
        // 尝试加载——不能提前判定"文件不存在"就返回 None,必须是"根本没碰"。
        let tmp = tempfile::tempdir().unwrap();
        let mut build = test_build(ModelKind::FunasrNano, tmp.path());
        build.punct_model_path = Some(PathBuf::from("/nonexistent/model.int8.onnx"));
        assert!(load_punct_processor(&build).is_none());
    }

    #[test]
    fn load_punct_processor_none_when_path_missing() {
        // 无内置标点的 kind,但压根没配置标点模型路径 → None,不报错。
        let tmp = tempfile::tempdir().unwrap();
        let build = test_build(ModelKind::SenseVoice, tmp.path());
        assert!(build.punct_model_path.is_none());
        assert!(load_punct_processor(&build).is_none());
    }

    #[test]
    fn load_punct_processor_off_mode_skips_even_when_model_present() {
        // punctuation_mode == "off":用户已明确关闭标点恢复,即使标点模型路径
        // 已配置也不该尝试加载——校验必须在触碰文件之前就短路返回 None。
        let tmp = tempfile::tempdir().unwrap();
        let mut build = test_build(ModelKind::SenseVoice, tmp.path());
        build.punct_model_path = Some(PathBuf::from("/nonexistent/model.int8.onnx"));
        build.punctuation_mode = "off".to_string();
        assert!(load_punct_processor(&build).is_none());
    }

    #[test]
    fn load_punct_processor_auto_mode_is_default() {
        // "auto" 是 test_build 与 AsrCommon 的默认值,与旧行为(按下载状态 +
        // 内置标点判定)保持一致,不因新增的 punctuation_mode 字段而提前短路。
        let tmp = tempfile::tempdir().unwrap();
        let build = test_build(ModelKind::SenseVoice, tmp.path());
        assert_eq!(build.punctuation_mode, "auto");
        assert!(load_punct_processor(&build).is_none()); // 路径未配置,仍是 None
    }

    #[test]
    fn defaults_match_reference_registry() {
        let d = AsrDefaults::default();
        assert_eq!(d.num_threads, 2);
        assert_eq!(d.provider, "cpu");
        let v = VadParams::default();
        assert!((v.threshold - 0.5).abs() < f32::EPSILON);
        assert!((v.min_silence_duration - 0.2).abs() < f32::EPSILON);
        assert!((v.max_speech_duration - 10.0).abs() < f32::EPSILON);
        assert_eq!(v.num_threads, 2);
        assert_eq!(v.provider, "cpu");
    }

    #[test]
    fn parse_hotword_weight_and_clamp() {
        assert_eq!(parse_hotword_entry("作业").0, "作业");
        assert!((parse_hotword_entry("作业").1 - 4.0).abs() < f32::EPSILON);
        let (w, s) = parse_hotword_entry("Claude Code|10");
        assert_eq!(w, "Claude Code");
        assert!((s - 10.0).abs() < f32::EPSILON);
        assert!((parse_hotword_entry("x|99").1 - 10.0).abs() < f32::EPSILON);
        assert!((parse_hotword_entry("x|0").1 - 1.0).abs() < f32::EPSILON);
    }

    #[test]
    fn funasr_hotwords_comma_joined_stripping_weight() {
        assert_eq!(
            build_funasr_hotwords(&["张浩|8".into(), "作业".into(), "OpenAI".into()]).as_deref(),
            Some("张浩,作业,OpenAI")
        );
        assert_eq!(build_funasr_hotwords(&[]), None);
    }

    #[test]
    fn cjk_split_and_line_format() {
        assert_eq!(split_cjk_hotword("流式输出"), "流 式 输 出");
        assert_eq!(split_cjk_hotword("流式AI"), "流 式 AI");
        assert_eq!(split_cjk_hotword("Claude Code"), "Claude Code");
        // cjkchar+bpe:CJK 拆字 + 大写(对 CJK 无影响)。
        assert_eq!(
            format_hotword_line("流式输出", 4.0, true, true),
            "流 式 输 出 :4"
        );
        // 纯 bpe:整词大写。
        assert_eq!(
            format_hotword_line("Claude Code", 6.0, false, true),
            "CLAUDE CODE :6"
        );
    }

    // ── replace_hotword_homophones(热词同音替换)──────────────────────

    #[test]
    fn replaces_single_homophone_occurrence() {
        let hw = vec!["张浩".to_string()];
        assert_eq!(replace_hotword_homophones("今天张昊没交作业", &hw), "今天张浩没交作业");
        assert_eq!(replace_hotword_homophones("今天张好没交作业", &hw), "今天张浩没交作业");
    }

    #[test]
    fn leaves_correct_and_unrelated_text_unchanged() {
        let hw = vec!["张浩".to_string()];
        // 已经是热词本字:不应被"修正"成一样的东西之外还动到别处。
        assert_eq!(replace_hotword_homophones("今天张浩来了", &hw), "今天张浩来了");
        // 无关词(拼音不同):原样不动。
        assert_eq!(replace_hotword_homophones("今天李明来了", &hw), "今天李明来了");
    }

    #[test]
    fn empty_hotwords_is_identity() {
        assert_eq!(replace_hotword_homophones("今天张昊没交作业", &[]), "今天张昊没交作业");
    }

    #[test]
    fn strips_weight_suffix_before_matching() {
        let hw = vec!["张浩|8".to_string()];
        assert_eq!(replace_hotword_homophones("今天张昊没交作业", &hw), "今天张浩没交作业");
    }

    #[test]
    fn replaces_multiple_occurrences_non_overlapping() {
        let hw = vec!["张浩".to_string()];
        assert_eq!(
            replace_hotword_homophones("张昊和张好都没交作业", &hw),
            "张浩和张浩都没交作业"
        );
    }

    #[test]
    fn longer_hotword_takes_precedence_over_shorter() {
        // "张浩阳"(3字同音)与"张浩"(2字)都启用时,更长的热词先吃到匹配,
        // 不被"张浩"抢先切成"张浩"+"阳"。
        let hw = vec!["张浩".to_string(), "张浩阳".to_string()];
        assert_eq!(replace_hotword_homophones("张昊阳来了", &hw), "张浩阳来了");
    }

    #[test]
    fn event_sink_replaces_homophones_before_punctuation() {
        // 顺序钉子:热词替换在标点恢复之前跑(见 blocking_send 文档)——
        // 这里 punct: None,只验证 hotword_replace 独立生效;顺序本身由
        // blocking_send 实现顺序保证,不需要真实标点模型即可覆盖替换步骤。
        let (tx, mut rx) = mpsc::channel::<AsrEvent>(4);
        let sink = EventSink {
            sink: tx,
            punct: None,
            hotword_replace: true,
            hotwords: vec!["张浩".to_string()],
        };
        sink.blocking_send(AsrEvent::Final("张昊来了".to_string()))
            .unwrap();
        match rx.try_recv().unwrap() {
            AsrEvent::Final(t) => assert_eq!(t, "张浩来了"),
            other => panic!("unexpected {other:?}"),
        }
    }

    #[test]
    fn event_sink_skips_replacement_when_disabled() {
        let (tx, mut rx) = mpsc::channel::<AsrEvent>(4);
        let sink = EventSink {
            sink: tx,
            punct: None,
            hotword_replace: false,
            hotwords: vec!["张浩".to_string()],
        };
        sink.blocking_send(AsrEvent::Final("张昊来了".to_string()))
            .unwrap();
        match rx.try_recv().unwrap() {
            AsrEvent::Final(t) => assert_eq!(t, "张昊来了"),
            other => panic!("unexpected {other:?}"),
        }
    }

    // ── 参数组装保真(registry 默认值回归钉子)───────────────────

    fn test_build(kind: ModelKind, dir: &Path) -> WorkerBuild {
        WorkerBuild {
            kind,
            model_dir: dir.to_path_buf(),
            vad_model_path: None,
            punct_model_path: None,
            punctuation_mode: "auto".to_string(),
            hotword_replace: true,
            stream_simulate: true,
            defaults: AsrDefaults::default(),
            vad: VadParams::default(),
            sense_voice: SenseVoiceParams::default(),
            funasr: FunasrParams::default(),
            qwen3: Qwen3Params::default(),
            zipformer: ZipformerParams::default(),
            hotwords: Vec::new(),
        }
    }

    #[test]
    fn funasr_params_defaults_match_reference_registry() {
        // registry.json:146-153 的 default_config。
        let p = FunasrParams::default();
        assert_eq!(p.system_prompt, "You are a helpful assistant.");
        assert_eq!(p.user_prompt, "语音转写：");
        assert_eq!(p.max_new_tokens, 512);
        assert!((p.temperature - 1e-6).abs() < f32::EPSILON);
        assert!((p.top_p - 0.8).abs() < f32::EPSILON);
        assert_eq!(p.seed, 42);
        assert!(p.itn);
        assert_eq!(p.language, "auto");
    }

    #[test]
    fn sense_voice_params_defaults_match_reference_registry() {
        let p = SenseVoiceParams::default();
        assert!(p.use_itn);
        assert_eq!(p.language, "auto");
    }

    #[test]
    fn qwen3_params_defaults_match_reference_registry() {
        // registry.json:224-253 的 default_config。
        let p = Qwen3Params::default();
        assert_eq!(p.max_total_len, 512);
        assert_eq!(p.max_new_tokens, 128);
        assert!((p.temperature - 1e-6).abs() < f32::EPSILON);
        assert!((p.top_p - 0.8).abs() < f32::EPSILON);
        assert_eq!(p.seed, 42);
    }

    #[test]
    fn zipformer_params_defaults_match_reference_registry() {
        // registry.json:184-188 的 default_config + 束宽/建模单元(online.rs)。
        let r = ZipformerParams::default();
        assert_eq!(r.max_active_paths, 16);
        assert_eq!(r.modeling_unit, "cjkchar+bpe");
        assert!(r.enable_endpoint);
        assert!((r.rule1_min_trailing_silence - 2.4).abs() < f32::EPSILON);
        assert!((r.rule2_min_trailing_silence - 0.8).abs() < f32::EPSILON);
        assert!((r.rule3_min_utterance_length - 20.0).abs() < f32::EPSILON);
    }

    #[test]
    fn funasr_assembled_config_carries_reference_prompt_defaults() {
        // 组装(不加载模型)需要必备文件存在:放假文件即可。
        let tmp = tempfile::tempdir().unwrap();
        for f in [
            "encoder_adaptor.int8.onnx",
            "llm.int8.onnx",
            "embedding.int8.onnx",
        ] {
            std::fs::write(tmp.path().join(f), b"x").unwrap();
        }
        std::fs::create_dir(tmp.path().join("Qwen3-0.6B")).unwrap();

        let cfg = assemble_offline_config(&test_build(ModelKind::FunasrNano, tmp.path())).unwrap();
        let f = &cfg.model_config.funasr_nano;
        assert_eq!(
            f.system_prompt.as_deref(),
            Some("You are a helpful assistant.")
        );
        assert_eq!(f.user_prompt.as_deref(), Some("语音转写："));
        assert_eq!(f.language.as_deref(), Some("auto"));
        // 顺带钉住其余 registry 默认(funasr_nano.rs:58-63 / registry.json:148-153)。
        assert_eq!(f.max_new_tokens, 512);
        assert_eq!(f.itn, 1);
        assert_eq!(f.seed, 42);
        assert_eq!(cfg.model_config.model_type.as_deref(), Some("funasr_nano"));
        assert_eq!(cfg.model_config.num_threads, 2);
        assert_eq!(cfg.model_config.provider.as_deref(), Some("cpu"));
    }

    #[test]
    fn funasr_assembled_config_honors_param_overrides() {
        // 驱动非默认值:关 ITN、改提示词/采样/线程,验证它们进入 sherpa 配置。
        let tmp = tempfile::tempdir().unwrap();
        for f in [
            "encoder_adaptor.int8.onnx",
            "llm.int8.onnx",
            "embedding.int8.onnx",
        ] {
            std::fs::write(tmp.path().join(f), b"x").unwrap();
        }
        std::fs::create_dir(tmp.path().join("Qwen3-0.6B")).unwrap();
        let mut build = test_build(ModelKind::FunasrNano, tmp.path());
        build.funasr = FunasrParams {
            system_prompt: "SYS".into(),
            user_prompt: "转写:".into(),
            max_new_tokens: 256,
            temperature: 0.3,
            top_p: 0.5,
            seed: 7,
            itn: false,
            language: "zh".into(),
        };
        build.defaults = AsrDefaults {
            num_threads: 6,
            provider: "coreml".into(),
        };
        let cfg = assemble_offline_config(&build).unwrap();
        let f = &cfg.model_config.funasr_nano;
        assert_eq!(f.system_prompt.as_deref(), Some("SYS"));
        assert_eq!(f.user_prompt.as_deref(), Some("转写:"));
        assert_eq!(f.max_new_tokens, 256);
        assert_eq!(f.seed, 7);
        assert_eq!(f.itn, 0); // 关 ITN → 0
        assert_eq!(f.language.as_deref(), Some("zh"));
        assert_eq!(cfg.model_config.num_threads, 6);
        assert_eq!(cfg.model_config.provider.as_deref(), Some("coreml"));
    }

    #[test]
    fn qwen3_assembled_config_honors_param_overrides() {
        let tmp = tempfile::tempdir().unwrap();
        for f in [
            "conv_frontend.onnx",
            "encoder.int8.onnx",
            "decoder.int8.onnx",
        ] {
            std::fs::write(tmp.path().join(f), b"x").unwrap();
        }
        std::fs::create_dir(tmp.path().join("tokenizer")).unwrap();
        let mut build = test_build(ModelKind::Qwen3Asr, tmp.path());
        build.qwen3 = Qwen3Params {
            max_total_len: 1024,
            max_new_tokens: 64,
            temperature: 0.2,
            top_p: 0.6,
            seed: 9,
        };
        let cfg = assemble_offline_config(&build).unwrap();
        let q = &cfg.model_config.qwen3_asr;
        assert_eq!(q.max_total_len, 1024);
        assert_eq!(q.max_new_tokens, 64);
        assert_eq!(q.seed, 9);
    }

    #[test]
    fn zipformer_assembled_config_carries_reference_endpoint_rules() {
        // 在线组装不要求文件存在(缺失路径为 None,由 create 时报错)。
        let cfg =
            assemble_online_config(&test_build(ModelKind::Zipformer, Path::new("/nonexistent")));
        assert!(cfg.enable_endpoint);
        assert!((cfg.rule1_min_trailing_silence - 2.4).abs() < f32::EPSILON);
        assert!((cfg.rule2_min_trailing_silence - 0.8).abs() < f32::EPSILON);
        assert!((cfg.rule3_min_utterance_length - 20.0).abs() < f32::EPSILON);
        assert_eq!(cfg.max_active_paths, 16);
        // 无热词 → greedy_search(online.rs:64-66)。
        assert_eq!(cfg.decoding_method.as_deref(), Some("greedy_search"));
        assert_eq!(cfg.model_config.num_threads, 2);
        assert_eq!(cfg.model_config.provider.as_deref(), Some("cpu"));
    }

    #[test]
    fn zipformer_assembled_config_honors_param_overrides() {
        let mut build = test_build(ModelKind::Zipformer, Path::new("/nonexistent"));
        build.zipformer = ZipformerParams {
            max_active_paths: 8,
            modeling_unit: "cjkchar".into(),
            enable_endpoint: false,
            rule1_min_trailing_silence: 3.0,
            rule2_min_trailing_silence: 1.2,
            rule3_min_utterance_length: 30.0,
        };
        let cfg = assemble_online_config(&build);
        assert!(!cfg.enable_endpoint);
        assert!((cfg.rule1_min_trailing_silence - 3.0).abs() < f32::EPSILON);
        assert!((cfg.rule2_min_trailing_silence - 1.2).abs() < f32::EPSILON);
        assert!((cfg.rule3_min_utterance_length - 30.0).abs() < f32::EPSILON);
        assert_eq!(cfg.max_active_paths, 8);
    }

    #[test]
    fn zipformer_zh_assembled_config_resolves_reference_filenames() {
        // 纯中文款文件名与双语款不同(encoder.int8.onnx / decoder.onnx /
        // joiner.int8.onnx,无 bpe.vocab)。
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("encoder.int8.onnx"), b"x").unwrap();
        std::fs::write(tmp.path().join("decoder.onnx"), b"x").unwrap();
        std::fs::write(tmp.path().join("joiner.int8.onnx"), b"x").unwrap();
        std::fs::write(tmp.path().join("tokens.txt"), b"x").unwrap();
        let cfg = assemble_online_config(&test_build(ModelKind::ZipformerZh, tmp.path()));
        assert!(cfg.model_config.transducer.encoder.unwrap().ends_with("encoder.int8.onnx"));
        assert!(cfg.model_config.transducer.decoder.unwrap().ends_with("decoder.onnx"));
        assert!(cfg.model_config.transducer.joiner.unwrap().ends_with("joiner.int8.onnx"));
        // endpoint 规则同样来自共用的 ZipformerParams。
        assert!(cfg.enable_endpoint);
        assert_eq!(cfg.max_active_paths, 16);
    }

    #[test]
    fn zipformer_zh_forces_cjkchar_even_if_shared_config_still_says_bpe() {
        // 两个 Zipformer 变体共用同一份 ZipformerParams;若用户先用过双语款,
        // modeling_unit 可能残留 "cjkchar+bpe",但纯中文款目录里没有
        // bpe.vocab —— 断言此时强制退回纯 cjkchar,且不产出 bpe_vocab。
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("tokens.txt"), "<blk> 0\n张 1\n浩 2\n").unwrap();
        let mut build = test_build(ModelKind::ZipformerZh, tmp.path());
        build.zipformer.modeling_unit = "cjkchar+bpe".to_string();
        build.hotwords = vec!["张浩|8".to_string()];
        let cfg = assemble_online_config(&build);
        assert_eq!(cfg.model_config.modeling_unit.as_deref(), Some("cjkchar"));
        assert!(cfg.model_config.bpe_vocab.is_none());
        assert_eq!(cfg.decoding_method.as_deref(), Some("modified_beam_search"));
    }

    #[test]
    fn sense_voice_assembled_config_matches_reference_defaults() {
        // registry.json:113-120:use_itn:true, language:"auto"。
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("model.int8.onnx"), b"x").unwrap();
        std::fs::write(tmp.path().join("tokens.txt"), b"x").unwrap();
        let cfg = assemble_offline_config(&test_build(ModelKind::SenseVoice, tmp.path())).unwrap();
        let s = &cfg.model_config.sense_voice;
        assert!(s.use_itn);
        assert_eq!(s.language.as_deref(), Some("auto"));
        assert_eq!(cfg.model_config.model_type.as_deref(), Some("sense_voice"));
    }

    #[test]
    fn sense_voice_assembled_config_honors_param_overrides() {
        // 关 ITN + 固定语言 zh。
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("model.int8.onnx"), b"x").unwrap();
        std::fs::write(tmp.path().join("tokens.txt"), b"x").unwrap();
        let mut build = test_build(ModelKind::SenseVoice, tmp.path());
        build.sense_voice = SenseVoiceParams {
            use_itn: false,
            language: "zh".into(),
        };
        let cfg = assemble_offline_config(&build).unwrap();
        let s = &cfg.model_config.sense_voice;
        assert!(!s.use_itn);
        assert_eq!(s.language.as_deref(), Some("zh"));
    }

    #[test]
    fn online_hotwords_buf_empty_is_none() {
        let dir = std::path::Path::new("/nonexistent");
        assert!(build_online_hotwords_buf(&[], "cjkchar+bpe", dir).is_none());
    }

    #[test]
    fn online_hotwords_buf_builds_lines_for_cjkchar_bpe() {
        // 无 bpe.vocab(目录不存在)→ 不做 bpe 字符过滤,直接成行。
        let dir = std::path::Path::new("/nonexistent");
        let buf = build_online_hotwords_buf(&["张浩|8".into()], "cjkchar+bpe", dir).unwrap();
        assert_eq!(String::from_utf8(buf).unwrap(), "张 浩 :8");
    }

    #[test]
    fn bpe_char_filter_drops_unencodable() {
        let mut chars = HashSet::new();
        for c in "abcdefghijklmnopqrstuvwxyz".chars() {
            chars.insert(c);
        }
        // "hello" 全是 a-z,可编码;"wor5d" 里的 '5' 不是标点(不会被剥),
        // 是 ascii_graphic 且非字母且不在 bpe 集合 → 整词被剔除。
        let kept = filter_bpe_chars(&["hello".into(), "wor5d".into()], &chars);
        assert_eq!(kept, vec!["hello".to_string()]);
    }

    // ── 真实端到端(需下载 SenseVoice + silero-vad,需 macOS `say`)──────────
    //
    // 手测(不随 `cargo test` 默认跑,加 `#[ignore]`):
    //   cargo test --lib -- --ignored --nocapture sense_voice_e2e
    // 流程:真实下载器拉 SenseVoice(158MB)与 silero-vad 到临时 app-data →
    // `say` 合成 "今天张浩没有交作业" → afconvert 转 16k/mono/s16le wav →
    // 按 100ms 块流经 LocalAsr → 断言累计 Final 含 "作业"。

    use crate::models;

    struct NoopSink;
    impl crate::models::ProgressSink for NoopSink {
        fn progress(&self, _id: &str, _received: u64, _total: Option<u64>) {}
        fn done(&self, _id: &str) {}
        fn error(&self, _id: &str, _msg: &str) {}
    }

    /// 从 canonical WAV 里取出 `data` chunk 的原始字节(i16le PCM)。
    fn wav_data_chunk(bytes: &[u8]) -> Vec<u8> {
        assert!(bytes.len() > 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WAVE");
        let mut i = 12;
        while i + 8 <= bytes.len() {
            let id = &bytes[i..i + 4];
            let size = u32::from_le_bytes([bytes[i + 4], bytes[i + 5], bytes[i + 6], bytes[i + 7]])
                as usize;
            let start = i + 8;
            if id == b"data" {
                let end = (start + size).min(bytes.len());
                return bytes[start..end].to_vec();
            }
            i = start + size + (size & 1); // chunks 2 字节对齐
        }
        panic!("WAV 里没有 data chunk");
    }

    #[tokio::test]
    #[ignore = "需网络下载模型 + macOS say;手动 --ignored 运行"]
    async fn sense_voice_e2e_recognizes_zuoye() {
        use std::process::Command;
        use std::sync::Arc;
        use tokio_util::sync::CancellationToken;

        // 0) 环境自检:没有 `say` 就明确报错(不静默跳过)。
        assert!(
            Command::new("say").arg("-v?").output().is_ok()
                || Command::new("which")
                    .arg("say")
                    .output()
                    .map(|o| o.status.success())
                    .unwrap_or(false),
            "本机没有 `say`,无法合成测试音频"
        );

        let tmp = tempfile::tempdir().unwrap();
        let app_data = tmp.path();

        // 1) 真实下载 SenseVoice(经本仓下载器,顺带验证 .part→.tmp→rename 流程)。
        let info = models::find_by_kind(ModelKind::SenseVoice).unwrap();
        let progress = Arc::new(models::DownloadProgress::default());
        let sink: Arc<dyn models::ProgressSink> = Arc::new(NoopSink);
        models::run_download(app_data, info, progress, sink, CancellationToken::new())
            .await
            .expect("下载 SenseVoice 失败");
        assert_eq!(
            models::status(app_data, info.id),
            models::ModelStatus::Downloaded
        );

        // 2) 下载 silero-vad(裸 .onnx,直接拉到约定路径)以走真实 VAD 分段。
        let vad_path = models::vad_model_path(app_data);
        std::fs::create_dir_all(vad_path.parent().unwrap()).unwrap();
        let vad_url =
            "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx";
        let vad_bytes = reqwest::get(vad_url)
            .await
            .expect("拉 silero-vad")
            .bytes()
            .await
            .unwrap();
        std::fs::write(&vad_path, &vad_bytes).unwrap();
        assert!(vad_path.exists());

        // 3) 合成中文语音 → 16k/mono/s16le wav。
        let aiff = tmp.path().join("t.aiff");
        let wav = tmp.path().join("t.wav");
        let say_ok = Command::new("say")
            .args(["-v", "Tingting", "今天张浩没有交作业", "-o"])
            .arg(&aiff)
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        assert!(say_ok, "say 合成失败(试试 -v Tingting/Meijia 是否已安装)");
        let conv_ok = Command::new("afconvert")
            .args(["-f", "WAVE", "-d", "LEI16@16000", "-c", "1"])
            .arg(&aiff)
            .arg(&wav)
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        assert!(conv_ok, "afconvert 转码失败");

        let pcm = wav_data_chunk(&std::fs::read(&wav).unwrap());
        assert!(!pcm.is_empty(), "转码后 PCM 为空");

        // 4) 按 100ms(=1600 样本=3200 字节)块流经 LocalAsr。
        let engine = LocalAsr::new(ModelKind::SenseVoice, models::model_dir(app_data, info.id))
            .unwrap()
            .with_vad_model(&vad_path);
        let (audio_tx, audio_rx) = mpsc::channel::<Vec<u8>>(64);
        let (evt_tx, mut evt_rx) = mpsc::channel::<AsrEvent>(64);

        let stream_task =
            tokio::spawn(async move { engine.stream(audio_rx, vec![], evt_tx).await });

        for chunk in pcm.chunks(3200) {
            audio_tx.send(chunk.to_vec()).await.unwrap();
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        }
        drop(audio_tx); // 关闭 → 触发 finish 收尾

        let mut last_final = String::new();
        let mut partials = 0usize;
        while let Some(ev) = evt_rx.recv().await {
            match ev {
                AsrEvent::Final(t) => last_final = t,
                AsrEvent::Partial(_) => partials += 1,
                AsrEvent::Error(m) => panic!("引擎报错: {m}"),
            }
        }
        stream_task.await.unwrap().expect("stream 应 Ok");

        eprintln!("[e2e] SenseVoice 识别结果 = {last_final:?}(partial 次数={partials})");
        assert!(
            last_final.contains("作业"),
            "识别文本应含 '作业',实际: {last_final:?}"
        );
    }

    // 真实端到端(Zipformer 流式)——补齐"Zipformer 未在真机模型上
    // 验证"缺口。流式模型不用 silero-vad(自带 endpoint 判停),故无需下 VAD。
    //   cargo test --lib -- --ignored --nocapture zipformer_e2e
    // 流程:真实下载器拉 Zipformer 双语模型(~150MB)→ `say` 合成中文 →
    // afconvert 转 16k/mono/s16le → 按 200ms 块流经 LocalAsr(在线路径)→
    // 断言累计 Final 含关键词。
    #[tokio::test]
    #[ignore = "需网络下载 150MB 模型 + macOS say;手动 --ignored 运行"]
    async fn zipformer_e2e_recognizes_zhang_hao() {
        use std::process::Command;
        use std::sync::Arc;
        use tokio_util::sync::CancellationToken;

        assert!(
            Command::new("which")
                .arg("say")
                .output()
                .map(|o| o.status.success())
                .unwrap_or(false),
            "本机没有 `say`,无法合成测试音频"
        );

        let tmp = tempfile::tempdir().unwrap();
        let app_data = tmp.path();

        // 1) 真实下载 Zipformer(经本仓下载器)。
        let info = models::find_by_kind(ModelKind::Zipformer).unwrap();
        let progress = Arc::new(models::DownloadProgress::default());
        let sink: Arc<dyn models::ProgressSink> = Arc::new(NoopSink);
        models::run_download(app_data, info, progress, sink, CancellationToken::new())
            .await
            .expect("下载 Zipformer 失败");
        assert_eq!(
            models::status(app_data, info.id),
            models::ModelStatus::Downloaded
        );

        // 2) 合成中文语音 → 16k/mono/s16le wav。
        let aiff = tmp.path().join("z.aiff");
        let wav = tmp.path().join("z.wav");
        let say_ok = Command::new("say")
            .args(["-v", "Tingting", "今天张浩没有交作业", "-o"])
            .arg(&aiff)
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        assert!(say_ok, "say 合成失败");
        let conv_ok = Command::new("afconvert")
            .args(["-f", "WAVE", "-d", "LEI16@16000", "-c", "1"])
            .arg(&aiff)
            .arg(&wav)
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        assert!(conv_ok, "afconvert 转码失败");
        let pcm = wav_data_chunk(&std::fs::read(&wav).unwrap());
        assert!(!pcm.is_empty(), "转码后 PCM 为空");

        // 3) 按 200ms(=3200 样本=6400 字节)块流经 LocalAsr(在线流式)。
        let engine =
            LocalAsr::new(ModelKind::Zipformer, models::model_dir(app_data, info.id)).unwrap();
        let (audio_tx, audio_rx) = mpsc::channel::<Vec<u8>>(64);
        let (evt_tx, mut evt_rx) = mpsc::channel::<AsrEvent>(64);
        let stream_task =
            tokio::spawn(async move { engine.stream(audio_rx, vec![], evt_tx).await });
        for chunk in pcm.chunks(6400) {
            audio_tx.send(chunk.to_vec()).await.unwrap();
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        }
        drop(audio_tx);

        let mut last_final = String::new();
        let mut partials = 0usize;
        while let Some(ev) = evt_rx.recv().await {
            match ev {
                AsrEvent::Final(t) => last_final = t,
                AsrEvent::Partial(_) => partials += 1,
                AsrEvent::Error(m) => panic!("引擎报错: {m}"),
            }
        }
        stream_task.await.unwrap().expect("stream 应 Ok");

        eprintln!("[e2e] Zipformer 识别结果 = {last_final:?}(partial 次数={partials})");
        assert!(!last_final.is_empty(), "Zipformer 应产出非空识别文本");
        assert!(
            last_final.contains("作业") || last_final.contains("张浩") || last_final.contains("交"),
            "识别文本应含预期关键词(作业/张浩/交),实际: {last_final:?}"
        );
    }
}
