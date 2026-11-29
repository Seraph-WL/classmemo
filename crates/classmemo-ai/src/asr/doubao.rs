// 架构说明:**协议实现**(二进制帧头构造、gzip 编解码、full-client-request
// JSON、服务端帧解析、utterances 的 definite 判定)封装在本文件,编排则是
// 本项目单一的 `AsrEngine::stream(audio_rx, hotwords, sink)` 接口:一个
// tokio::select! 循环同时"读音频块 → 发帧"和"读服务端帧 → 吐事件"。

use anyhow::{anyhow, Result};
use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use flate2::Compression;
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::mpsc::{Receiver, Sender};
use tokio_tungstenite::{
    connect_async,
    tungstenite::{client::IntoClientRequest, http::HeaderValue, Message},
};
use uuid::Uuid;

use super::{AsrEngine, AsrEvent};

// ---------------------------------------------------------------------------
// 连接常量(豆包默认值)
// ---------------------------------------------------------------------------

/// 豆包流式(seedasr sauc bigmodel)WebSocket 端点。
///
/// 公开给 `config.rs` 的 `AppConfig::default()` 引用,确保配置默认值与本模块
/// 协议实现里假设的默认值单一来源、不会漂移。
pub const DOUBAO_WS_URL: &str = "wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async";
/// 资源 ID。
pub const DOUBAO_RESOURCE_ID: &str = "volc.seedasr.sauc.duration";
/// 模型名 / 版本。
pub const MODEL_NAME: &str = "bigmodel";
pub const MODEL_VERSION: &str = "400";
/// 鉴权方式的默认值(旧版 App ID + Access Token)。
pub const AUTH_MODE_LEGACY: &str = "legacy";
/// 新版鉴权(单一 API Key)标识。本项目按需求文档命名为
/// `"apikey"`(见 [`AuthMode::ApiKey`])。
pub const AUTH_MODE_API_KEY: &str = "apikey";
const OPERATION: &str = "submit";
const RESULT_TYPE: &str = "full";
/// last-audio 帧发出后等待最终结果的空闲超时上界(秒),即 15s 提交等待窗口。
const FINAL_WAIT_TIMEOUT_SECS: u64 = 15;

/// 音频格式字段。
///
/// 计划文本原写 `"raw"`(编写时的推测);实测该端点应使用 `"pcm"`。二者指同一份
/// 16k/16bit/mono 裸 PCM 数据,只是 `audio.format` 字面量不同。真机联调时
/// 确认;仅当服务端拒绝时才改回 `"raw"`。
const AUDIO_FORMAT: &str = "pcm";

// ---------------------------------------------------------------------------
// 二进制协议(帧头 / 编码 / 解析)
// ---------------------------------------------------------------------------

/// 协议魔数字节(恒为 0x11):高 4 位是协议版本 1,低 4 位是头长度(单位 4 字节)。
const PROTOCOL_BYTE: u8 = 0x11;
/// 消息类型 0x01:full client request(首包 JSON 配置,gzip 压缩)。
const MSG_TYPE_FULL_REQUEST: u8 = 0x01;
/// 消息类型 0x02:audio-only(裸 PCM 音频块,不压缩)。
const MSG_TYPE_AUDIO_ONLY: u8 = 0x02;
/// 消息类型 0x09:服务端 ack。
const MSG_TYPE_ACK: u8 = 0x09;
/// 消息类型 0x0f:服务端错误。
const MSG_TYPE_ERROR: u8 = 0x0f;
/// audio-only 帧的"最后一包"标志位(写在 byte1 低 4 位 flags 上)。
const FLAG_LAST_AUDIO: u8 = 0x02;

/// 构造豆包 ASR 协议的 4 字节二进制帧头。
///
/// 布局:
/// - byte0:`PROTOCOL_BYTE`(0x11)—— 高 4 位协议版本、低 4 位头长。
/// - byte1:`(message_type << 4) | (flags & 0x0f)`。
/// - byte2:`(serialization << 4) | (compression & 0x0f)`。
/// - byte3:保留,恒 0x00。
fn build_header(message_type: u8, flags: u8, serialization: u8, compression: u8) -> [u8; 4] {
    [
        PROTOCOL_BYTE,
        (message_type << 4) | (flags & 0x0f),
        (serialization << 4) | (compression & 0x0f),
        0x00,
    ]
}

/// 编码 full client request(首包:JSON payload,gzip 压缩)。
fn encode_full_client_request(payload: &Value) -> Result<Vec<u8>> {
    let json_str = serde_json::to_string(payload)?;
    let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
    use std::io::Write;
    encoder.write_all(json_str.as_bytes())?;
    let gzipped = encoder.finish()?;

    // serialization=0x01(JSON),compression=0x01(gzip)
    let header = build_header(MSG_TYPE_FULL_REQUEST, 0x00, 0x01, 0x01);
    let payload_size = (gzipped.len() as u32).to_be_bytes();

    let mut result = Vec::with_capacity(4 + 4 + gzipped.len());
    result.extend_from_slice(&header);
    result.extend_from_slice(&payload_size);
    result.extend_from_slice(&gzipped);
    Ok(result)
}

/// 编码 audio-only 帧(裸 PCM,不压缩)。`is_last` 为真时置最后一包标志。
fn encode_audio_only_request(audio: &[u8], is_last: bool) -> Vec<u8> {
    let flags: u8 = if is_last { FLAG_LAST_AUDIO } else { 0x00 };
    let header = build_header(MSG_TYPE_AUDIO_ONLY, flags, 0x00, 0x00);
    let payload_size = (audio.len() as u32).to_be_bytes();

    let mut result = Vec::with_capacity(4 + 4 + audio.len());
    result.extend_from_slice(&header);
    result.extend_from_slice(&payload_size);
    result.extend_from_slice(audio);
    result
}

/// 解析一个二进制服务端响应帧。
pub(crate) fn parse_server_response(buffer: &[u8]) -> Option<Value> {
    if buffer.len() < 12 {
        return None;
    }

    let header_byte0 = buffer[0];
    let header_byte1 = buffer[1];
    let header_byte2 = buffer[2];
    let message_type = (header_byte1 >> 4) & 0x0f;
    let message_flags = header_byte1 & 0x0f;
    let mut offset = ((header_byte0 & 0x0f) as usize) * 4;

    // 错误帧
    if message_type == MSG_TYPE_ERROR {
        if buffer.len() < offset + 8 {
            return None;
        }
        let error_code = u32::from_be_bytes([
            buffer[offset],
            buffer[offset + 1],
            buffer[offset + 2],
            buffer[offset + 3],
        ]);
        offset += 4;
        let error_size = u32::from_be_bytes([
            buffer[offset],
            buffer[offset + 1],
            buffer[offset + 2],
            buffer[offset + 3],
        ]);
        offset += 4;

        if buffer.len() < offset + error_size as usize {
            return None;
        }

        let error_text = String::from_utf8_lossy(&buffer[offset..offset + error_size as usize])
            .trim()
            .to_string();

        return match serde_json::from_str::<Value>(&error_text) {
            Ok(mut parsed) => {
                if let Some(obj) = parsed.as_object_mut() {
                    obj.insert("code".to_string(), json!(error_code));
                }
                Some(parsed)
            }
            Err(_) => Some(json!({
                "code": error_code,
                "message": error_text,
            })),
        };
    }

    // ack 帧或带 flags 的帧都多跳 4 字节
    if message_type == MSG_TYPE_ACK || message_flags == 0x01 || message_flags == 0x03 {
        offset += 4;
    }

    if buffer.len() < offset + 4 {
        return None;
    }

    let payload_size = u32::from_be_bytes([
        buffer[offset],
        buffer[offset + 1],
        buffer[offset + 2],
        buffer[offset + 3],
    ]);
    offset += 4;

    if buffer.len() < offset + payload_size as usize {
        return None;
    }

    let compression = header_byte2 & 0x0f;
    let serialization = (header_byte2 >> 4) & 0x0f;
    let payload_data = &buffer[offset..offset + payload_size as usize];

    let payload = if compression == 0x01 {
        let mut decoder = GzDecoder::new(payload_data);
        let mut decompressed = Vec::new();
        use std::io::Read;
        if decoder.read_to_end(&mut decompressed).is_ok() {
            decompressed
        } else {
            payload_data.to_vec()
        }
    } else {
        payload_data.to_vec()
    };

    if serialization == 0x01 {
        let text = String::from_utf8_lossy(&payload).trim().to_string();
        if let Ok(parsed) = serde_json::from_str::<Value>(&text) {
            return Some(parsed);
        }
        // 尝试从文本里抠出 JSON
        if let Some(start) = text.find('{') {
            if let Some(end) = text.rfind('}') {
                if end > start {
                    if let Ok(parsed) = serde_json::from_str::<Value>(&text[start..=end]) {
                        return Some(parsed);
                    }
                }
            }
        }
        Some(json!({ "raw_text": text }))
    } else {
        Some(json!({
            "messageType": message_type,
            "messageFlags": message_flags,
            "raw_payload": format!("[{} bytes]", payload.len()),
        }))
    }
}

// ---------------------------------------------------------------------------
// 请求体构造 / 文本处理
// ---------------------------------------------------------------------------

/// 构造 full-client-request 的 JSON 请求体,只走本项目 `Vec<String>` 热词路径。
///
/// 热词机制:热词写入 `request.corpus.context`,值是一段
/// **JSON 字符串** `{"hotwords":[{"word":"..."}]}`。这是豆包 seedasr 协议对
/// 上下文热词的原生字段;本项目 trait 的 `hotwords: Vec<String>` 直接映射到此处。
///
/// `reqid`(uuid)通过 URL 的 `request_id` query 参数与 `X-Api-Connect-Id` 头
/// 传给服务端(见 [`DoubaoAsr::stream`]),这就是豆包用来标识本次请求的 id;
/// 同时也拼进 `user.uid` 以便日志关联。
/// 豆包识别请求的**全量参数**(设计稿「高级参数 22 项」)。字段名 / 默认值逐条
/// 对齐设计稿参数矩阵的 `doubao-streaming.default_config`,控件类型见
/// `web/src/settings/lib/model.ts` 的 `FIELD_META`。`model_name` / `model_version`
/// 属于「连接」常显组,不在此结构里(由 [`DoubaoParams`] 直接携带)。
///
/// 落盘:整体作为 `AppConfig::doubao_params` 的一个 serde-defaulted 子结构
/// (见 `config.rs`),`#[serde(default)]` 保证旧 `config.json` 缺字段时逐字段
/// 回落到下面的 [`Default`]——默认值即 registry 值,单一来源不漂移。
///
/// **默认值裁定(`enable_nonstream`)**:早期实现曾硬编码为 serde 默认
/// (`false`);但本任务的绑定源(设计稿参数矩阵 +
/// `registry.json` `default_config`)均为 `true`(二遍识别默认开)。按
/// "每个默认必须等于矩阵值"的原则,此处以矩阵/registry 为准取 `true`。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct DoubaoRequestConfig {
    // 文本处理
    pub enable_itn: bool,
    pub enable_punc: bool,
    pub enable_ddc: bool,
    pub output_zh_variant: String,
    // 识别行为
    pub enable_nonstream: bool,
    pub show_utterances: bool,
    pub result_type: String,
    pub language: String,
    // 断句与判停
    pub vad_segment_duration: i64,
    pub end_window_size: i64,
    pub force_to_speech_time: i64,
    // 首字加速
    pub enable_accelerate_text: bool,
    pub accelerate_score: i64,
    pub ssd_version: String,
    // 模型与热词表
    pub corpus_boosting_table_id: String,
    pub corpus_correct_table_id: String,
    // 音频与协议(一般无需改动)
    pub format: String,
    pub rate: i64,
    pub bits: i64,
    pub channel: i64,
    pub operation: String,
    pub sequence: i64,
}

impl Default for DoubaoRequestConfig {
    fn default() -> Self {
        Self {
            enable_itn: true,
            enable_punc: true,
            enable_ddc: true,
            output_zh_variant: "off".into(),
            enable_nonstream: true,
            show_utterances: true,
            result_type: RESULT_TYPE.into(),
            language: String::new(),
            vad_segment_duration: 3000,
            end_window_size: 800,
            force_to_speech_time: 1000,
            enable_accelerate_text: true,
            accelerate_score: 10,
            ssd_version: "200".into(),
            corpus_boosting_table_id: String::new(),
            corpus_correct_table_id: String::new(),
            format: AUDIO_FORMAT.into(),
            rate: 16000,
            bits: 16,
            channel: 1,
            operation: OPERATION.into(),
            sequence: 0,
        }
    }
}

/// 把一个自定义字段值解析为 JSON 字面量;解析失败(非合法 JSON)则原样当字符串。
/// 允许用户用「自定义请求字段」KV 编辑器试用官方新参数(数值/布尔/对象/字符串皆可)。
fn parse_custom_value(raw: &str) -> Value {
    let trimmed = raw.trim();
    serde_json::from_str::<Value>(trimmed).unwrap_or_else(|_| json!(raw))
}

pub(crate) fn build_api_request_body(
    hotwords: &[String],
    reqid: &str,
    model_name: &str,
    model_version: &str,
    cfg: &DoubaoRequestConfig,
    custom_fields: &[(String, String)],
) -> Value {
    let audio = json!({
        "format": cfg.format,
        "rate": cfg.rate,
        "bits": cfg.bits,
        "channel": cfg.channel,
    });

    let mut request = serde_json::Map::new();
    request.insert("model_name".to_string(), json!(model_name));
    request.insert("model_version".to_string(), json!(model_version));
    request.insert("operation".to_string(), json!(cfg.operation));
    request.insert("sequence".to_string(), json!(cfg.sequence));
    // language 留空 = 自动检测,此时不发该字段。
    let language = cfg.language.trim();
    if !language.is_empty() {
        request.insert("language".to_string(), json!(language));
    }
    request.insert("enable_itn".to_string(), json!(cfg.enable_itn));
    request.insert("enable_punc".to_string(), json!(cfg.enable_punc));
    request.insert("enable_ddc".to_string(), json!(cfg.enable_ddc));
    request.insert("show_utterances".to_string(), json!(cfg.show_utterances));
    request.insert("result_type".to_string(), json!(cfg.result_type));
    request.insert("end_window_size".to_string(), json!(cfg.end_window_size));
    request.insert(
        "force_to_speech_time".to_string(),
        json!(cfg.force_to_speech_time),
    );
    request.insert("accelerate_score".to_string(), json!(cfg.accelerate_score));
    request.insert(
        "vad_segment_duration".to_string(),
        json!(cfg.vad_segment_duration),
    );
    request.insert("enable_nonstream".to_string(), json!(cfg.enable_nonstream));
    request.insert(
        "enable_accelerate_text".to_string(),
        json!(cfg.enable_accelerate_text),
    );
    let ssd_version = cfg.ssd_version.trim();
    if !ssd_version.is_empty() {
        request.insert("ssd_version".to_string(), json!(ssd_version));
    }
    // "off" = 不转换繁体 → 省略该字段,服务端保持简体输出。
    let zh_variant = cfg.output_zh_variant.trim();
    if !zh_variant.is_empty() && zh_variant != "off" {
        request.insert("output_zh_variant".to_string(), json!(zh_variant));
    }

    // corpus:boosting/correct 词表 ID(非空才发) + 上下文热词(再序列化成字符串)。
    let mut corpus = serde_json::Map::new();
    let boosting = cfg.corpus_boosting_table_id.trim();
    if !boosting.is_empty() {
        corpus.insert("boosting_table_id".to_string(), json!(boosting));
    }
    let correct = cfg.corpus_correct_table_id.trim();
    if !correct.is_empty() {
        corpus.insert("correct_table_id".to_string(), json!(correct));
    }
    let context_hotwords: Vec<Value> = hotwords
        .iter()
        .map(|word| word.trim())
        .filter(|word| !word.is_empty())
        .map(|word| json!({ "word": word }))
        .collect();
    if !context_hotwords.is_empty() {
        // corpus.context 是一段被再序列化成字符串的 JSON。
        corpus.insert(
            "context".to_string(),
            json!(json!({ "hotwords": context_hotwords }).to_string()),
        );
    }
    if !corpus.is_empty() {
        request.insert("corpus".to_string(), Value::Object(corpus));
    }

    // 自定义请求字段:原样合入 request,**最后合并**因此可覆盖上面任意默认字段,
    // 用于官方新参数先行试用(值按 JSON 字面量解析,失败则当字符串)。空键跳过。
    for (key, val) in custom_fields {
        let key = key.trim();
        if key.is_empty() {
            continue;
        }
        request.insert(key.to_string(), parse_custom_value(val));
    }

    json!({
        "user": {
            "uid": format!("classmemo_{reqid}"),
            "did": "classmemo_electron",
            "platform": if cfg!(target_os = "macos") { "macOS/Tauri" } else { "Windows/Tauri" },
            "sdk_version": "0.1.0",
            "app_version": "0.1.0",
        },
        "audio": audio,
        "request": Value::Object(request),
    })
}

/// 清理 ASR 文本:去掉两个 CJK 字符之间的空白(手写扫描,等价于正则
/// `([一-龥])\s+([一-龥])` → `$1$2`),英文单词间的空格保留,不依赖新增的
/// `regex` crate。
fn clean_asr_text(text: &str) -> String {
    let is_cjk = |c: char| ('\u{4e00}'..='\u{9fa5}').contains(&c);
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < chars.len() {
        if chars[i].is_whitespace() {
            let start = i;
            let mut j = i;
            while j < chars.len() && chars[j].is_whitespace() {
                j += 1;
            }
            let prev_cjk = out.chars().last().map(is_cjk).unwrap_or(false);
            let next_cjk = chars.get(j).copied().map(is_cjk).unwrap_or(false);
            if !(prev_cjk && next_cjk) {
                // 非"CJK 之间"的空白原样保留
                for &c in &chars[start..j] {
                    out.push(c);
                }
            }
            i = j;
        } else {
            out.push(chars[i]);
            i += 1;
        }
    }
    out
}

/// 判断一段 raw_text 是否应忽略(空 / 等于 connect_id / 本身就是一个 UUID)。
fn is_ignorable_raw_text(text: &str, connect_id: &str) -> bool {
    let normalized = text.trim();
    if normalized.is_empty() || normalized == connect_id {
        return true;
    }
    Uuid::parse_str(normalized).is_ok()
}

/// 把网络/协议错误消息归一为可读中文提示。
fn normalize_error_message(error: &str) -> String {
    if error.contains("401") || error.contains("403") {
        return "ASR 鉴权失败,请检查 AppID / Token".to_string();
    }
    if error.contains("ENOTFOUND") || error.contains("ECONNREFUSED") {
        return "ASR 网络连接失败".to_string();
    }
    if error.contains("45000001") {
        return "ASR 请求参数无效".to_string();
    }
    if error.contains("45000081") {
        return "ASR 等包超时".to_string();
    }
    error.to_string()
}

// ---------------------------------------------------------------------------
// DoubaoAsr —— AsrEngine 实现
// ---------------------------------------------------------------------------

/// 豆包鉴权方式。
///
/// - `Legacy`:火山引擎旧版控制台的 App Key + Access Key 鉴权(`X-Api-App-Key` /
///   `X-Api-Access-Key` 请求头)。
/// - `ApiKey`:新版控制台的单一 API Key 鉴权(`X-Api-Key` 请求头,外加
///   `X-Api-Request-Id` / `X-Api-Sequence: -1`)。
///
/// 本项目按需求文档命名为 `"apikey"`,协议行为完全一致。
#[derive(Debug, Clone)]
pub enum AuthMode {
    Legacy { app_id: String, token: String },
    ApiKey(String),
}

/// 豆包连接参数:WebSocket 地址、资源 ID、模型名/版本、鉴权方式,外加识别请求
/// 的全量参数([`DoubaoRequestConfig`])与自定义请求字段。由 `session.rs` 从
/// `AppConfig`(含密钥字段)组装后传入 [`DoubaoAsr::new`]。
#[derive(Debug, Clone)]
pub struct DoubaoParams {
    pub url: String,
    pub resource_id: String,
    pub model_name: String,
    pub model_version: String,
    pub auth: AuthMode,
    /// 高级参数 22 项(设计稿「高级参数」),接入 first-frame 请求体。
    pub request: DoubaoRequestConfig,
    /// 自定义请求字段(KV),最后合入请求体,可覆盖默认字段。
    pub custom_fields: Vec<(String, String)>,
}

/// 豆包(字节跳动)流式 ASR 引擎,WebSocket 二进制协议。
/// 连接参数(端点 / 资源 ID / 模型名版本 / 鉴权方式)由调用方通过
/// [`DoubaoParams`] 注入。
pub struct DoubaoAsr {
    pub params: DoubaoParams,
}

impl DoubaoAsr {
    pub fn new(params: DoubaoParams) -> Self {
        Self { params }
    }
}

#[async_trait::async_trait]
impl AsrEngine for DoubaoAsr {
    async fn stream(
        &self,
        audio_rx: Receiver<Vec<u8>>,
        hotwords: Vec<String>,
        sink: Sender<AsrEvent>,
    ) -> Result<()> {
        // 统一错误出口:任何 Err 在返回前先经 sink 吐 AsrEvent::Error。
        let result = self.run(audio_rx, hotwords, &sink).await;
        if let Err(e) = &result {
            let _ = sink.send(AsrEvent::Error(e.to_string())).await;
        }
        result
    }
}

impl DoubaoAsr {
    /// 实际的连接 + 收发循环。出错即返回 Err(消息由 [`AsrEngine::stream`] 转成
    /// `AsrEvent::Error`)。
    async fn run(
        &self,
        mut audio_rx: Receiver<Vec<u8>>,
        hotwords: Vec<String>,
        sink: &Sender<AsrEvent>,
    ) -> Result<()> {
        // ---- 1. 建立 wss 连接(按鉴权方式选择请求头) ----
        let connect_id = Uuid::new_v4().to_string();
        let url = format!("{}?request_id={connect_id}", self.params.url);
        let mut request = url
            .into_client_request()
            .map_err(|e| anyhow!("构造 ASR WebSocket 请求失败: {e}"))?;
        {
            let headers = request.headers_mut();
            // 两种鉴权方式共同的头。
            headers.insert(
                "X-Api-Resource-Id",
                HeaderValue::from_str(&self.params.resource_id)?,
            );
            headers.insert("X-Api-Connect-Id", HeaderValue::from_str(&connect_id)?);
            match &self.params.auth {
                AuthMode::ApiKey(api_key) => {
                    // 新版控制台:单一 API Key。
                    headers.insert("X-Api-Key", HeaderValue::from_str(api_key)?);
                    headers.insert("X-Api-Request-Id", HeaderValue::from_str(&connect_id)?);
                    headers.insert("X-Api-Sequence", HeaderValue::from_static("-1"));
                }
                AuthMode::Legacy { app_id, token } => {
                    // 旧版控制台:App Key + Access Key。
                    headers.insert("X-Api-App-Key", HeaderValue::from_str(app_id)?);
                    headers.insert("X-Api-Access-Key", HeaderValue::from_str(token)?);
                }
            }
        }

        let (ws_stream, _resp) =
            match tokio::time::timeout(std::time::Duration::from_secs(10), connect_async(request))
                .await
            {
                Ok(Ok(pair)) => pair,
                Ok(Err(e)) => {
                    return Err(anyhow!(normalize_error_message(&format!(
                        "ASR WebSocket 连接失败: {e}"
                    ))))
                }
                Err(_) => return Err(anyhow!("ASR WebSocket 连接超时")),
            };

        let (mut write, mut read) = ws_stream.split();

        // ---- 2. 发送 full client request ----
        let body = build_api_request_body(
            &hotwords,
            &connect_id,
            &self.params.model_name,
            &self.params.model_version,
            &self.params.request,
            &self.params.custom_fields,
        );
        let init_frame = encode_full_client_request(&body)?;
        write
            .send(Message::Binary(init_frame.into()))
            .await
            .map_err(|e| anyhow!("发送 ASR 初始请求失败: {e}"))?;

        // ---- 3 & 4. 一个 select 循环:读音频→发帧,读服务端帧→吐事件 ----
        let mut audio_done = false; // 是否已发出 last-audio 帧(= committed)
        let mut last_final = String::new(); // 最近一次 Final 文本(替换语义,去重用)
        let mut latest_result = String::new(); // 最近一次非空的完整识别文本

        loop {
            tokio::select! {
                biased;
                // 音频块到达 → 封 audio-only 帧;通道关闭 → 发 last-audio 帧一次。
                maybe_chunk = audio_rx.recv(), if !audio_done => {
                    match maybe_chunk {
                        Some(chunk) => {
                            let frame = encode_audio_only_request(&chunk, false);
                            write.send(Message::Binary(frame.into())).await
                                .map_err(|e| anyhow!("发送音频帧失败: {e}"))?;
                        }
                        None => {
                            audio_done = true;
                            let frame = encode_audio_only_request(&[], true);
                            write.send(Message::Binary(frame.into())).await
                                .map_err(|e| anyhow!("发送结束帧失败: {e}"))?;
                        }
                    }
                }
                // 服务端帧。
                msg = read.next() => {
                    match msg {
                        Some(Ok(Message::Binary(data))) => {
                            if let Some(payload) = parse_server_response(data.as_ref()) {
                                // 错误码(20000000 / 0 视为成功状态码)。
                                if let Some(code) = payload.get("code").and_then(|v| v.as_u64()) {
                                    if code != 20000000 && code != 0 {
                                        let m = payload
                                            .get("message")
                                            .or_else(|| payload.get("msg"))
                                            .or_else(|| payload.get("error"))
                                            .and_then(|v| v.as_str())
                                            .map(|m| format!("ASR error {code}: {m}"))
                                            .unwrap_or_else(|| format!("ASR error code {code}"));
                                        return Err(anyhow!(normalize_error_message(&m)));
                                    }
                                }
                                // 结构化 result 帧。
                                if let Some(result) = payload.get("result") {
                                    emit_result(
                                        result, sink, &mut last_final, &mut latest_result, audio_done,
                                    ).await?;
                                } else if let Some(raw) =
                                    payload.get("raw_text").and_then(|v| v.as_str())
                                {
                                    // 兜底:非结构化 raw_text(show_utterances 关时才会走到)。
                                    let cleaned = clean_asr_text(raw.trim());
                                    if !cleaned.is_empty()
                                        && !is_ignorable_raw_text(&cleaned, &connect_id)
                                    {
                                        latest_result = cleaned.clone();
                                        if !audio_done && cleaned != last_final {
                                            sink.send(AsrEvent::Partial(cleaned)).await
                                                .map_err(|_| anyhow!("事件通道已关闭"))?;
                                        }
                                    }
                                }
                            }
                        }
                        Some(Ok(Message::Text(text))) => {
                            // 文本协议错误帧。
                            if let Ok(payload) = serde_json::from_str::<Value>(text.as_str()) {
                                if payload.get("type").and_then(|v| v.as_str()) == Some("error") {
                                    let m = payload
                                        .get("message")
                                        .or_else(|| payload.get("error").and_then(|e| e.get("message")))
                                        .and_then(|v| v.as_str())
                                        .unwrap_or("ASR 服务异常");
                                    return Err(anyhow!(normalize_error_message(m)));
                                }
                            }
                        }
                        Some(Ok(Message::Ping(p))) => {
                            let _ = write.send(Message::Pong(p)).await;
                        }
                        Some(Ok(Message::Close(_))) => break,
                        Some(Ok(_)) => {}
                        Some(Err(e)) => {
                            return Err(anyhow!(normalize_error_message(&e.to_string())));
                        }
                        None => break,
                    }
                }
                // last-audio 之后的空闲超时(15s 提交等待):
                // sleep 每轮循环重建,收到任一服务端帧即重置计时。
                _ = tokio::time::sleep(std::time::Duration::from_secs(FINAL_WAIT_TIMEOUT_SECS)),
                    if audio_done =>
                {
                    if !last_final.is_empty() {
                        // 已有 Final 下发:视为服务端交付完结果后静默,正常收尾。
                        break;
                    }
                    return Err(anyhow!("等待最终识别结果超时"));
                }
            }
        }

        // ---- 5. 收尾:服务端关闭后,若仍有未确认的完整文本,补一个 Final。 ----
        if !latest_result.is_empty() && latest_result != last_final {
            let _ = sink.send(AsrEvent::Final(latest_result)).await;
        }
        Ok(())
    }
}

/// 处理一个 result 帧,按 utterances 的 `definite` 判定吐 Final/Partial。
///
/// 事件语义(replace 模型,见 [`decide_events`]):
/// - `asr:final` = **累计已确认全文,全量替换语义**(前端直接替换 final 字符串)。
/// - `asr:partial` = **未确认尾部**(当前假设去掉已确认前缀;前端显示时拼在 final 之后)。
///
/// 本函数只负责从 JSON 抽字段并做文本清理,真正的"该发哪些事件"决策交给纯函数
/// [`decide_events`](testable without networking)。
async fn emit_result(
    result: &Value,
    sink: &Sender<AsrEvent>,
    last_final: &mut String,
    latest_result: &mut String,
    committed: bool,
) -> Result<()> {
    let result_text = clean_asr_text(
        result
            .get("text")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim(),
    );
    if !result_text.is_empty() {
        *latest_result = result_text.clone();
    }

    let utterances = result.get("utterances").and_then(|v| v.as_array());
    // 所有 definite=true utterance 的累计确认文本。
    let completed = clean_asr_text(&join_utterances(utterances, true));
    // 所有 definite=false utterance 拼接,作为无法可靠切分尾部时的兜底 partial。
    let streaming_partial = clean_asr_text(&join_utterances(utterances, false));

    let (events, new_last_final) = decide_events(
        &result_text,
        &completed,
        &streaming_partial,
        last_final,
        committed,
    );
    *last_final = new_last_final;
    for ev in events {
        sink.send(ev).await.map_err(|_| anyhow!("事件通道已关闭"))?;
    }
    Ok(())
}

/// 拼接 utterances 里 `definite` 命中(或未命中)`want_definite` 的文本。
fn join_utterances(utterances: Option<&Vec<Value>>, want_definite: bool) -> String {
    utterances
        .map(|arr| {
            arr.iter()
                .filter(|u| {
                    u.get("definite").and_then(|v| v.as_bool()).unwrap_or(false) == want_definite
                })
                .filter_map(|u| u.get("text").and_then(|v| v.as_str()).map(str::trim))
                .collect::<Vec<&str>>()
                .join("")
        })
        .unwrap_or_default()
}

/// 未确认尾部 = 当前完整假设去掉已确认前缀:
/// - 无确认文本 → 尾部就是整段假设;
/// - 假设以确认前缀开头 → 尾部是剩余部分;
/// - 否则(假设已被服务端改写,无法切分)→ 退回 streaming_partial(非 definite 拼接)。
fn compute_tail(result_text: &str, completed: &str, streaming_partial: &str) -> String {
    if completed.is_empty() {
        result_text.trim().to_string()
    } else if let Some(rest) = result_text.strip_prefix(completed) {
        rest.trim().to_string()
    } else {
        streaming_partial.trim().to_string()
    }
}

/// 纯逻辑:给定一帧的完整假设 `result_text`、累计确认 `completed`、兜底尾部
/// `streaming_partial`、上一次的 `last_final` 与是否已提交 `committed`,
/// 计算应下发的事件序列与新的 `last_final`。不触网、不碰 Tauri,便于单测。
///
/// - `asr:final` 承载**累计已确认全文**(替换语义),仅在其增长/变化时下发,避免重复。
/// - `asr:partial` 承载**未确认尾部**,已提交后不再下发(此时整段最新假设直接转正为 Final)。
fn decide_events(
    result_text: &str,
    completed: &str,
    streaming_partial: &str,
    last_final: &str,
    committed: bool,
) -> (Vec<AsrEvent>, String) {
    let mut events = Vec::new();
    let mut new_last_final = last_final.to_string();

    if committed {
        // 已提交(last-audio 已发):整段最新假设即为确认全文,全量替换,不再发 partial。
        if !result_text.is_empty() && result_text != last_final {
            new_last_final = result_text.to_string();
            events.push(AsrEvent::Final(result_text.to_string()));
        }
        return (events, new_last_final);
    }

    // Final:确认文本增长/变化即下发(替换语义 + 去重)。
    if !completed.is_empty() && completed != last_final {
        new_last_final = completed.to_string();
        events.push(AsrEvent::Final(completed.to_string()));
    }

    // Partial:未确认尾部,去掉已确认前缀后非空才发(空尾部不发)。
    let tail = compute_tail(result_text, completed, streaming_partial);
    if !tail.is_empty() {
        events.push(AsrEvent::Partial(tail));
    }

    (events, new_last_final)
}

// ---------------------------------------------------------------------------
// 单元测试:纯函数(帧头 / 编码 / 解析 / 请求体 / 文本清理)—— 不触网。
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    // ── 帧头(常量名用移植代码的真实命名) ──────────────────

    #[test]
    fn frame_header_is_4_bytes_and_versioned() {
        let h = build_header(MSG_TYPE_FULL_REQUEST, 0x00, 0x01, 0x01);
        assert_eq!(h.len(), 4);
        assert_eq!(h[0] >> 4, 0b0001); // 协议版本 1(与移植源一致)
    }

    #[test]
    fn last_audio_frame_sets_end_flag() {
        let h = build_header(MSG_TYPE_AUDIO_ONLY, FLAG_LAST_AUDIO, 0x00, 0x00);
        assert_eq!(h[1] & 0x0f, FLAG_LAST_AUDIO);
    }

    #[test]
    fn header_full_byte_layout() {
        // full request:type=0x01, ser=0x01(JSON), comp=0x01(gzip)
        let h = build_header(MSG_TYPE_FULL_REQUEST, 0x00, 0x01, 0x01);
        assert_eq!(h[0], 0x11); // 协议魔数
        assert_eq!(h[1], 0x10); // (0x01<<4)|0x00
        assert_eq!(h[2], 0x11); // (0x01<<4)|0x01
        assert_eq!(h[3], 0x00); // 保留
    }

    // ── audio-only 编码 ───────────────────────────────────────────────────

    #[test]
    fn audio_only_normal_frame() {
        let audio = vec![0u8; 100];
        let frame = encode_audio_only_request(&audio, false);
        assert_eq!(frame[0], 0x11);
        assert_eq!(frame[1], 0x20); // type=0x02, flags=0x00
        assert_eq!(frame[1] & 0x0f, 0x00); // 非最后一包
        let size = u32::from_be_bytes([frame[4], frame[5], frame[6], frame[7]]);
        assert_eq!(size, 100);
        assert_eq!(frame.len(), 4 + 4 + 100);
    }

    #[test]
    fn audio_only_last_frame_has_flag() {
        let frame = encode_audio_only_request(&[], true);
        assert_eq!(frame[1] & 0x0f, FLAG_LAST_AUDIO); // 最后一包标志
        let size = u32::from_be_bytes([frame[4], frame[5], frame[6], frame[7]]);
        assert_eq!(size, 0); // last-audio 载荷为空
    }

    // ── full client request 编码(header + 大端 size + gzip 载荷) ─────────

    #[test]
    fn full_request_has_header_and_size() {
        let payload = json!({"test": "hello"});
        let frame = encode_full_client_request(&payload).unwrap();
        assert!(frame.len() > 8);
        assert_eq!(frame[0], 0x11);
        let size = u32::from_be_bytes([frame[4], frame[5], frame[6], frame[7]]);
        assert_eq!(size as usize, frame.len() - 8);
    }

    // ── 解析:full request 帧 → gzip 解码 → JSON 往返 ─────────────────────

    #[test]
    fn parse_roundtrip_result_utterances() {
        let payload = json!({
            "result": {
                "text": "你好我是语音助手",
                "utterances": [
                    {"text": "你好", "definite": true},
                    {"text": "我是语音助手", "definite": false}
                ]
            }
        });
        let frame = encode_full_client_request(&payload).unwrap();
        let parsed = parse_server_response(&frame).expect("应能解析");
        let utt = parsed["result"]["utterances"].as_array().unwrap();
        assert_eq!(utt.len(), 2);
        assert_eq!(utt[0]["text"], "你好");
        assert_eq!(utt[0]["definite"], true);
        assert_eq!(utt[1]["definite"], false);
    }

    #[test]
    fn parse_buffer_too_short_is_none() {
        assert!(parse_server_response(&[0u8; 8]).is_none());
    }

    // ── 请求体:音频格式 / 采样率 / 热词进入 corpus.context ─────────────────

    #[test]
    fn request_body_audio_and_key_fields() {
        // 默认参数(DoubaoRequestConfig::default())下,音频与关键字段来自配置。
        let body = build_api_request_body(
            &[],
            "req-123",
            MODEL_NAME,
            MODEL_VERSION,
            &DoubaoRequestConfig::default(),
            &[],
        );
        assert_eq!(body["audio"]["format"], AUDIO_FORMAT);
        assert_eq!(body["audio"]["rate"], 16000);
        assert_eq!(body["audio"]["bits"], 16);
        assert_eq!(body["audio"]["channel"], 1);
        assert_eq!(body["request"]["model_name"], MODEL_NAME);
        assert_eq!(body["request"]["result_type"], RESULT_TYPE);
        assert_eq!(body["request"]["show_utterances"], true);
        // 默认值必须等于设计稿参数矩阵 / registry.json:enable_nonstream 默认「开」。
        assert_eq!(body["request"]["enable_nonstream"], true);
        assert_eq!(body["request"]["accelerate_score"], 10);
        assert_eq!(body["request"]["enable_accelerate_text"], true);
        assert_eq!(body["request"]["ssd_version"], "200");
        assert_eq!(body["request"]["vad_segment_duration"], 3000);
        assert_eq!(body["request"]["end_window_size"], 800);
        assert_eq!(body["request"]["force_to_speech_time"], 1000);
        assert_eq!(body["request"]["operation"], "submit");
        assert_eq!(body["request"]["sequence"], 0);
        // language 留空 → 不发;output_zh_variant=off → 不发。
        assert!(body["request"].get("language").is_none());
        assert!(body["request"].get("output_zh_variant").is_none());
        assert!(body["user"]["uid"].as_str().unwrap().contains("req-123"));
        // 无热词、无词表 → 不带 corpus
        assert!(body["request"].get("corpus").is_none());
    }

    #[test]
    fn request_body_hotwords_go_into_corpus_context() {
        let body = build_api_request_body(
            &["Claude".to_string(), " ".to_string(), "豆包".to_string()],
            "r",
            MODEL_NAME,
            MODEL_VERSION,
            &DoubaoRequestConfig::default(),
            &[],
        );
        let ctx_str = body["request"]["corpus"]["context"].as_str().unwrap();
        let ctx: Value = serde_json::from_str(ctx_str).unwrap();
        let hw = ctx["hotwords"].as_array().unwrap();
        assert_eq!(hw.len(), 2); // 空白热词被过滤
        assert_eq!(hw[0]["word"], "Claude");
        assert_eq!(hw[1]["word"], "豆包");
    }

    #[test]
    fn request_body_non_default_params_flow_through() {
        // 驱动非默认值:关标点、关 ITN、繁体、固定语言、增量、改判停/加速率、
        // SSD 100、词表 ID、改音频协议——逐一验证进入请求体。
        let cfg = DoubaoRequestConfig {
            enable_itn: false,
            enable_punc: false,
            enable_ddc: false,
            output_zh_variant: "tw".into(),
            enable_nonstream: false,
            show_utterances: false,
            result_type: "single".into(),
            language: "zh-CN".into(),
            vad_segment_duration: 1500,
            end_window_size: 500,
            force_to_speech_time: 600,
            enable_accelerate_text: false,
            accelerate_score: 3,
            ssd_version: "100".into(),
            corpus_boosting_table_id: "boost-1".into(),
            corpus_correct_table_id: "corr-2".into(),
            format: "wav".into(),
            rate: 8000,
            bits: 8,
            channel: 2,
            operation: "query".into(),
            sequence: 7,
        };
        let body = build_api_request_body(&[], "r", "m", "v", &cfg, &[]);
        assert_eq!(body["audio"]["format"], "wav");
        assert_eq!(body["audio"]["rate"], 8000);
        assert_eq!(body["audio"]["bits"], 8);
        assert_eq!(body["audio"]["channel"], 2);
        assert_eq!(body["request"]["enable_itn"], false);
        assert_eq!(body["request"]["enable_punc"], false);
        assert_eq!(body["request"]["enable_ddc"], false);
        assert_eq!(body["request"]["enable_nonstream"], false);
        assert_eq!(body["request"]["show_utterances"], false);
        assert_eq!(body["request"]["result_type"], "single");
        assert_eq!(body["request"]["language"], "zh-CN");
        assert_eq!(body["request"]["output_zh_variant"], "tw");
        assert_eq!(body["request"]["vad_segment_duration"], 1500);
        assert_eq!(body["request"]["end_window_size"], 500);
        assert_eq!(body["request"]["force_to_speech_time"], 600);
        assert_eq!(body["request"]["enable_accelerate_text"], false);
        assert_eq!(body["request"]["accelerate_score"], 3);
        assert_eq!(body["request"]["ssd_version"], "100");
        assert_eq!(body["request"]["operation"], "query");
        assert_eq!(body["request"]["sequence"], 7);
        assert_eq!(body["request"]["corpus"]["boosting_table_id"], "boost-1");
        assert_eq!(body["request"]["corpus"]["correct_table_id"], "corr-2");
    }

    #[test]
    fn request_body_custom_fields_merge_last_and_parse_json() {
        // 自定义字段:JSON 字面量按类型解析,非法 JSON 当字符串;可覆盖默认字段。
        let custom = vec![
            ("vad_mode".to_string(), "\"semantic\"".to_string()), // JSON 字符串
            ("some_num".to_string(), "42".to_string()),           // JSON 数字
            ("nested".to_string(), "{\"a\":1}".to_string()),      // JSON 对象
            ("free_text".to_string(), "not json".to_string()),    // 非法 JSON → 字符串
            ("result_type".to_string(), "\"single\"".to_string()), // 覆盖默认字段
            ("".to_string(), "ignored".to_string()),              // 空键跳过
        ];
        let body =
            build_api_request_body(&[], "r", "m", "v", &DoubaoRequestConfig::default(), &custom);
        assert_eq!(body["request"]["vad_mode"], "semantic");
        assert_eq!(body["request"]["some_num"], 42);
        assert_eq!(body["request"]["nested"]["a"], 1);
        assert_eq!(body["request"]["free_text"], "not json");
        // 合并在最后 → 覆盖默认 result_type("full")。
        assert_eq!(body["request"]["result_type"], "single");
        assert!(body["request"].get("").is_none());
    }

    #[test]
    fn doubao_request_config_default_matches_matrix() {
        let d = DoubaoRequestConfig::default();
        assert!(d.enable_itn && d.enable_punc && d.enable_ddc);
        assert_eq!(d.output_zh_variant, "off");
        assert!(d.enable_nonstream && d.show_utterances);
        assert_eq!(d.result_type, "full");
        assert_eq!(d.language, "");
        assert_eq!(d.vad_segment_duration, 3000);
        assert_eq!(d.end_window_size, 800);
        assert_eq!(d.force_to_speech_time, 1000);
        assert!(d.enable_accelerate_text);
        assert_eq!(d.accelerate_score, 10);
        assert_eq!(d.ssd_version, "200");
        assert_eq!(d.corpus_boosting_table_id, "");
        assert_eq!(d.corpus_correct_table_id, "");
        assert_eq!(d.format, "pcm");
        assert_eq!(d.rate, 16000);
        assert_eq!(d.bits, 16);
        assert_eq!(d.channel, 1);
        assert_eq!(d.operation, "submit");
        assert_eq!(d.sequence, 0);
    }

    // ── 文本清理:CJK 之间空格去除、英文空格保留 ────────────────────────

    #[test]
    fn clean_removes_spaces_between_cjk() {
        assert_eq!(clean_asr_text("语 音 输 入"), "语音输入");
    }

    #[test]
    fn clean_preserves_english_and_mixed() {
        assert_eq!(clean_asr_text("hello world"), "hello world");
        let out = clean_asr_text("使用 Claude Code 和 语 音 识 别");
        assert!(out.contains("Claude Code"));
        assert!(out.contains("语音识别"));
    }

    // ── raw_text 忽略判定 ────────────────────────────────────────────────

    #[test]
    fn ignorable_raw_text_cases() {
        assert!(is_ignorable_raw_text("", "conn"));
        assert!(is_ignorable_raw_text("   ", "conn"));
        assert!(is_ignorable_raw_text("conn", "conn"));
        assert!(is_ignorable_raw_text(
            "550e8400-e29b-41d4-a716-446655440000",
            "conn"
        ));
        assert!(!is_ignorable_raw_text("正常文本", "conn"));
    }

    // ── 错误消息归一 ─────────────────────────────────────────────────────

    #[test]
    fn normalize_error_messages() {
        assert!(normalize_error_message("HTTP 401").contains("鉴权失败"));
        assert!(normalize_error_message("ECONNREFUSED").contains("网络连接失败"));
        assert!(normalize_error_message("code 45000001").contains("参数无效"));
        assert_eq!(normalize_error_message("其它错误"), "其它错误");
    }

    // ── 事件决策(replace 模型):Final 累计替换、Partial 只含未确认尾部 ──────

    fn finals(events: &[AsrEvent]) -> Vec<String> {
        events
            .iter()
            .filter_map(|e| match e {
                AsrEvent::Final(t) => Some(t.clone()),
                _ => None,
            })
            .collect()
    }

    fn partials(events: &[AsrEvent]) -> Vec<String> {
        events
            .iter()
            .filter_map(|e| match e {
                AsrEvent::Partial(t) => Some(t.clone()),
                _ => None,
            })
            .collect()
    }

    /// 回归测试:多帧累计序列(definite 半句 → partial 追加尾部 → definite 整句),
    /// 断言 Final 为累计替换且无前缀重复,Partial 只含未确认尾部。
    #[test]
    fn cumulative_sequence_finals_replace_and_partials_are_stripped_tails() {
        // 每帧:(result_text, completed, streaming_partial, committed)
        let frames = [
            ("今天张浩没交作业", "今天张浩没交作业", "", false),
            (
                "今天张浩没交作业王一诺",
                "今天张浩没交作业",
                "王一诺",
                false,
            ),
            (
                "今天张浩没交作业王一诺",
                "今天张浩没交作业王一诺",
                "",
                false,
            ),
        ];

        let mut last_final = String::new();
        let mut all: Vec<AsrEvent> = Vec::new();
        for (rt, comp, sp, committed) in frames {
            let (events, nlf) = decide_events(rt, comp, sp, &last_final, committed);
            last_final = nlf;
            all.extend(events);
        }

        // Final 恰两次(半句 → 整句),累计替换:后者以前者为前缀且更长。
        let fs = finals(&all);
        assert_eq!(fs, vec!["今天张浩没交作业", "今天张浩没交作业王一诺"]);
        assert!(fs[1].starts_with(&fs[0]) && fs[1].len() > fs[0].len());
        // 无重复前缀:任何 Final 都不是把确认前缀拼两遍。
        assert!(!fs
            .iter()
            .any(|f| f.contains("今天张浩没交作业今天张浩没交作业")));

        // Partial 只在第二帧出现,且只含未确认尾部,不含已确认前缀。
        let ps = partials(&all);
        assert_eq!(ps, vec!["王一诺"]);
        assert!(ps.iter().all(|p| !p.starts_with("今天张浩没交作业")));

        // 末态 last_final = 完整确认全文。
        assert_eq!(last_final, "今天张浩没交作业王一诺");
    }

    /// 确认文本未变的帧不重复下发 Final(替换语义去重)。
    #[test]
    fn unchanged_completed_does_not_reemit_final() {
        let (events, nlf) = decide_events(
            "今天张浩没交作业啊",
            "今天张浩没交作业",
            "啊",
            "今天张浩没交作业",
            false,
        );
        assert!(finals(&events).is_empty()); // completed == last_final → 不发 Final
        assert_eq!(partials(&events), vec!["啊"]); // 只发尾部
        assert_eq!(nlf, "今天张浩没交作业");
    }

    /// 已提交帧:整段最新假设全量替换为 Final,不发 Partial。
    #[test]
    fn committed_frame_promotes_full_text_to_final_no_partial() {
        let (events, nlf) = decide_events(
            "今天张浩没交作业王一诺",
            "今天张浩没交作业",
            "王一诺",
            "今天张浩没交作业",
            true,
        );
        assert_eq!(finals(&events), vec!["今天张浩没交作业王一诺"]);
        assert!(partials(&events).is_empty());
        assert_eq!(nlf, "今天张浩没交作业王一诺");
    }

    /// 无确认文本时,尾部就是整段假设;假设被改写无法切分时退回 streaming_partial。
    #[test]
    fn compute_tail_handles_prefix_and_fallback() {
        assert_eq!(compute_tail("你好世界", "", ""), "你好世界");
        assert_eq!(compute_tail("你好世界啊", "你好世界", "啊"), "啊");
        // 假设不以确认前缀开头(服务端改写)→ 退回 streaming_partial
        assert_eq!(compute_tail("全新改写文本", "你好世界", "尾部"), "尾部");
    }

    /// empty partial 不下发(空尾部)。
    #[test]
    fn empty_tail_emits_no_partial() {
        let (events, _) = decide_events("今天张浩没交作业", "今天张浩没交作业", "", "", false);
        assert!(partials(&events).is_empty());
        assert_eq!(finals(&events), vec!["今天张浩没交作业"]);
    }
}
