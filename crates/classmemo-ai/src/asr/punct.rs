//! 标点恢复:CT-Transformer(sherpa-onnx `OfflinePunctuation`)封装。
//!
//! 标点恢复是锦上添花的能力,任何一步失败(模型缺失/创建失败/推理返回
//! 空)都只应退化为"不带标点",绝不 panic、绝不因为这一步失败而丢掉
//! 已经识别出的文字。
//!
//! 使用方(`asr/local.rs` 的 `LocalAsr`)只在标点模型已下载
//! (`models::punct_model_path` 文件存在)、当前 ASR 模型没有内置标点
//! (`ModelKind::has_builtin_punctuation() == false`)、且用户未关闭标点开关
//! (`asr_common.punctuation_mode != "off"`)时才构造本结构体,构造与调用都
//! 在专用推理 OS 线程上完成(sherpa `create`/`add_punctuation` 是同步阻塞
//! 调用,不能占用 tokio 工作线程)。

use sherpa_onnx::{OfflinePunctuation, OfflinePunctuationConfig, OfflinePunctuationModelConfig};
use std::path::Path;

/// 常驻的标点恢复器:构造一次,重复调用 [`add_punctuation`](Self::add_punctuation)。
pub struct PunctuationProcessor {
    inner: OfflinePunctuation,
}

impl PunctuationProcessor {
    /// `model_path` 是 CT-Transformer 标点模型文件的绝对路径(如
    /// [`crate::models::punct_model_path`] 指向的 `model.int8.onnx`)。
    ///
    /// 文件不存在或 sherpa 创建失败均返回 `Err`,不会 panic——调用方
    /// (`asr/local.rs`)将其视为"标点不可用",记录一条警告日志后继续走
    /// 无标点的识别路径,不影响识别本身。
    pub fn new(model_path: &Path) -> Result<Self, String> {
        if !model_path.exists() {
            return Err(format!("标点模型文件不存在: {}", model_path.display()));
        }
        let config = OfflinePunctuationConfig {
            model: OfflinePunctuationModelConfig {
                ct_transformer: model_path.to_str().map(str::to_string),
                ..Default::default()
            },
        };
        let inner =
            OfflinePunctuation::create(&config).ok_or_else(|| "创建标点恢复器失败".to_string())?;
        Ok(Self { inner })
    }

    /// 给 `text` 补一遍标点。任何失败(空文本、sherpa 内部返回 `None`)一律
    /// 原样返回输入,绝不 panic、绝不让上层因为标点这一步失败而丢识别结果。
    pub fn add_punctuation(&self, text: &str) -> String {
        if text.trim().is_empty() {
            return text.to_string();
        }
        self.inner
            .add_punctuation(text)
            .unwrap_or_else(|| text.to_string())
    }
}
