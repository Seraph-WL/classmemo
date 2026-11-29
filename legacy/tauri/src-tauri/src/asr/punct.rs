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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn new_missing_path_returns_err_not_panic() {
        // 不用 `unwrap_err`:`PunctuationProcessor`(Ok 分支)未实现 `Debug`
        // (内部包着 sherpa 的 `OfflinePunctuation`,该类型未提供 `Debug`),
        // 而 `unwrap_err` 要求 `T: Debug` 才能在 panic 分支打印 Ok 值。
        match PunctuationProcessor::new(Path::new("/nonexistent/path/model.int8.onnx")) {
            Err(err) => assert!(err.contains("不存在"), "{err}"),
            Ok(_) => panic!("expected Err for nonexistent model path"),
        }
    }

    // ── 真实端到端(需下载标点模型)──────────────────────────────────────
    //
    // 手测(不随 `cargo test` 默认跑,加 `#[ignore]`,同 `asr/local.rs` 的
    // `sense_voice_e2e_recognizes_zuoye`/`zipformer_e2e_recognizes_zhang_hao`
    // 手测模式):
    //   cargo test --lib -- --ignored --nocapture add_punctuation_adds_punctuation
    // 流程:真实下载器拉标点模型(约 20MB,经 `models::ensure_punct_model`)→
    // 加载 `PunctuationProcessor` → 对无标点文本跑真实推理 → 断言输出与输入
    // 不同(即确实补上了标点)。
    #[tokio::test]
    #[ignore = "需网络下载标点模型;手动 --ignored 运行"]
    async fn add_punctuation_adds_punctuation_to_plain_text() {
        let tmp = tempfile::tempdir().unwrap();
        let app_data = tmp.path();

        crate::models::ensure_punct_model(app_data, None)
            .await
            .expect("下载标点模型失败");
        let path = crate::models::punct_model_path(app_data);
        assert!(path.exists());

        let processor = PunctuationProcessor::new(&path).expect("加载标点模型失败");
        let input = "今天天气真好啊你吃饭了吗";
        let output = processor.add_punctuation(input);
        eprintln!("[punct e2e] 输入={input:?} 输出={output:?}");
        assert_ne!(output, input, "标点恢复后的文本应与无标点输入不同");
    }
}
