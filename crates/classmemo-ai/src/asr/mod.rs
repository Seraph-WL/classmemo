//! ASR (自动语音识别) 引擎抽象。
//!
//! 每种后端(当前仅豆包流式)实现 [`AsrEngine`],消费约定的音频块
//! (16kHz / mono / i16le,~100ms 一块,经 mpsc 到达;通道关闭表示音频结束),
//! 通过 sink 吐出 [`AsrEvent`]。命令层负责把录音器和引擎接线,本模块
//! 不涉及 Tauri command。

pub mod doubao;
#[cfg(feature = "local-asr")]
pub mod local;
#[cfg(feature = "local-asr")]
pub mod punct;

/// 引擎向应用层吐出的统一事件。
/// - `Partial`:**未确认尾部**(当前假设去掉已确认前缀),显示时拼接在 `Final` 之后。
/// - `Final`:**累计已确认全文**(全量替换语义,承载到目前为止的全部确认文本)。
/// - `Error`:网络/协议错误的可读描述;引擎在返回 `Err` 之前必定先发此事件。
#[derive(Debug, Clone)]
pub enum AsrEvent {
    Partial(String),
    Final(String),
    Error(String),
}

/// ASR 引擎:消费音频块直到通道关闭,经 sink 吐出事件。
#[async_trait::async_trait]
pub trait AsrEngine: Send + Sync {
    /// 消费 16k/mono/i16le 音频块直到通道关闭,经 sink 吐出事件。
    async fn stream(
        &self,
        audio_rx: tokio::sync::mpsc::Receiver<Vec<u8>>,
        hotwords: Vec<String>,
        sink: tokio::sync::mpsc::Sender<AsrEvent>,
    ) -> anyhow::Result<()>;
}
