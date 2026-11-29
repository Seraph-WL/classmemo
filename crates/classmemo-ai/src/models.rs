use crate::{
    tasks::{Control, Tasks},
    transport::request_error,
};
use anyhow::{anyhow, bail, Context, Result};
use futures_util::StreamExt;
use serde_json::{json, Value};
use std::{
    path::{Component, Path},
    sync::Arc,
};
use tokio::io::AsyncWriteExt;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ModelKind {
    SenseVoice,
    Zipformer,
    ZipformerZh,
    FunasrNano,
    Qwen3Asr,
}
impl ModelKind {
    pub fn from_asr_engine(value: &str) -> Option<Self> {
        match value {
            "sense_voice" => Some(Self::SenseVoice),
            "zipformer" => Some(Self::Zipformer),
            "zipformer_zh" => Some(Self::ZipformerZh),
            "funasr_nano" => Some(Self::FunasrNano),
            "qwen3_asr" => Some(Self::Qwen3Asr),
            _ => None,
        }
    }
    #[cfg(feature = "local-asr")]
    pub fn has_builtin_punctuation(self) -> bool {
        matches!(self, Self::FunasrNano | Self::Qwen3Asr)
    }
}
pub struct Descriptor {
    pub id: &'static str,
    pub name: &'static str,
    pub kind: &'static str,
    pub size: u64,
    pub url: &'static str,
    pub files: &'static [&'static str],
}
const CATALOG:&[Descriptor]=&[
    Descriptor{id:"sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8",name:"SenseVoice 多语言",kind:"sense_voice",size:158*1024*1024,url:"https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09.tar.bz2",files:&["model.int8.onnx","tokens.txt"]},
    Descriptor{id:"sherpa-onnx-streaming-zipformer-zh-en",name:"Zipformer 流式中英双语",kind:"zipformer",size:150*1024*1024,url:"https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20.tar.bz2",files:&["encoder-epoch-99-avg-1.int8.onnx","decoder-epoch-99-avg-1.onnx","joiner-epoch-99-avg-1.int8.onnx","tokens.txt","bpe.vocab"]},
    Descriptor{id:"sherpa-onnx-streaming-zipformer-zh-int8",name:"Zipformer 流式中文",kind:"zipformer_zh",size:160*1024*1024,url:"https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-streaming-zipformer-zh-int8-2025-06-30.tar.bz2",files:&["encoder.int8.onnx","decoder.onnx","joiner.int8.onnx","tokens.txt"]},
    Descriptor{id:"sherpa-onnx-funasr-nano-zh-en-ja-int8",name:"FunASR-Nano 中英日",kind:"funasr_nano",size:948*1024*1024,url:"https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-funasr-nano-int8-2025-12-30.tar.bz2",files:&["encoder_adaptor.int8.onnx","llm.int8.onnx","embedding.int8.onnx","Qwen3-0.6B"]},
    Descriptor{id:"sherpa-onnx-qwen3-asr-0.6B-int8",name:"Qwen3 ASR 多语言",kind:"qwen3_asr",size:938*1024*1024,url:"https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25.tar.bz2",files:&["conv_frontend.onnx","encoder.int8.onnx","decoder.int8.onnx","tokenizer"]},
];
pub fn find(id: &str) -> Result<&'static Descriptor> {
    CATALOG
        .iter()
        .find(|m| m.id == id)
        .ok_or_else(|| anyhow!("未知模型 ID；只能管理目录中列出的模型"))
}
pub fn catalog(root: &Path) -> Value {
    json!(CATALOG.iter().map(|d| {
        let directory=root.join("models").join(d.id);
        let installed=d.files.iter().all(|f|directory.join(f).exists());
        json!({"id":d.id,"name":d.name,"kind":d.kind,"engine":d.kind,"description":format!("{} 本地语音识别模型",d.name),"available":cfg!(feature="local-asr"),"reason":if cfg!(feature="local-asr"){None}else{Some("此构建未启用 local-asr；请使用含 sherpa-onnx 的安装包或本机兼容 ASR 服务。")},"protocol":"sherpa-onnx","capabilities":["asr"],"location":"local","sizeBytes":d.size,"downloadUrl":d.url,"installed":installed,"supported":cfg!(feature="local-asr"),"status":if installed{"installed"}else{"not-installed"},"modelPath":if installed{Some(directory.to_string_lossy().into_owned())}else{None},"message":if cfg!(feature="local-asr"){None}else{Some("此构建未启用内嵌 sherpa-onnx。请安装启用 local-asr 的桌面构建，或使用本机兼容 ASR 服务。")}})
    }).collect::<Vec<_>>())
}

pub fn remove(root: &Path, id: &str) -> Result<Value> {
    let descriptor = find(id)?;
    let directory = root.join("models").join(descriptor.id);
    if directory.exists() {
        std::fs::remove_dir_all(directory)?;
    }
    Ok(json!({"removed":true,"id":id}))
}

pub async fn install(root: &Path, id: &str, tasks: Arc<Tasks>, control: Control) -> Result<Value> {
    let descriptor = find(id)?;
    if !cfg!(feature = "local-asr") {
        bail!("此构建未包含 sherpa-onnx 运行库；请安装启用 local-asr 的版本后下载模型");
    }
    let models = root.join("models");
    std::fs::create_dir_all(&models)?;
    let destination = models.join(id);
    if destination.exists() {
        bail!("模型目录已存在；请先移除后重新安装");
    }
    let temporary = tempfile::tempdir_in(&models)?;
    let archive = temporary.path().join("model.tar.bz2");
    // Model downloads have no credentials and may follow GitHub's signed asset redirect.
    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(20))
        .timeout(std::time::Duration::from_secs(3600))
        .build()?;
    let response = client
        .get(descriptor.url)
        .send()
        .await
        .map_err(request_error)?;
    if !response.status().is_success() {
        bail!(
            "模型下载失败（HTTP {}），请检查网络后重试",
            response.status().as_u16()
        );
    }
    let total = response.content_length();
    if total.is_some_and(|s| s > 2 * 1024 * 1024 * 1024) {
        bail!("模型下载超过 2 GB 安全限制");
    }
    let mut stream = response.bytes_stream();
    let mut file = tokio::fs::File::create(&archive).await?;
    let mut received = 0u64;
    let mut last = 0u64;
    use sha2::Digest;
    let mut hash = sha2::Sha256::new();
    while let Some(chunk) = stream.next().await {
        control.check()?;
        let chunk = chunk.map_err(request_error)?;
        received += chunk.len() as u64;
        if received > 2 * 1024 * 1024 * 1024 {
            bail!("模型下载超过 2 GB 安全限制");
        }
        hash.update(&chunk);
        file.write_all(&chunk).await?;
        if received - last > 1024 * 1024 {
            tasks.update(
                &control.id,
                total.map_or(0.2, |t| received as f64 / t as f64 * 0.8),
                &format!("正在下载：{} MB", received / 1024 / 1024),
            );
            last = received;
        }
    }
    file.sync_all().await?;
    drop(file);
    let checksum = format!("{:x}", hash.finalize());
    tasks.update(&control.id, 0.85, "正在校验并安装模型");
    let cancel = control.cancel.clone();
    let extracted = temporary.path().join("unpacked");
    let extract_path = extracted.clone();
    // Keep the staging directory alive inside the blocking extraction task. If the
    // async caller is cancelled, the task checks its token and then drops it safely.
    let _temporary = tokio::task::spawn_blocking(move || -> Result<tempfile::TempDir> {
        std::fs::create_dir_all(&extract_path)?;
        let archive = std::fs::File::open(archive)?;
        let mut archive = tar::Archive::new(bzip2::read::BzDecoder::new(archive));
        let mut expanded = 0u64;
        for entry in archive.entries()? {
            if cancel.is_cancelled() {
                bail!("模型安装已取消");
            }
            let mut entry = entry?;
            let kind = entry.header().entry_type();
            if !kind.is_file() && !kind.is_dir() {
                bail!("模型归档包含不支持的链接或特殊文件");
            }
            let path = entry.path()?.into_owned();
            if path.components().any(|c| {
                matches!(
                    c,
                    Component::ParentDir | Component::RootDir | Component::Prefix(_)
                )
            }) {
                bail!("模型归档包含越界路径");
            }
            expanded = expanded
                .checked_add(entry.size())
                .ok_or_else(|| anyhow!("模型归档大小无效"))?;
            if expanded > 6 * 1024 * 1024 * 1024 {
                bail!("解压后的模型超过 6 GB 限制");
            }
            if !entry.unpack_in(&extract_path)? {
                bail!("模型归档路径无效");
            }
        }
        Ok(temporary)
    })
    .await
    .context("模型解压线程异常")??;
    control.check()?;
    let source = if descriptor.files.iter().all(|f| extracted.join(f).exists()) {
        extracted.clone()
    } else {
        std::fs::read_dir(&extracted)?
            .filter_map(|e| e.ok())
            .map(|e| e.path())
            .find(|p| p.is_dir() && descriptor.files.iter().all(|f| p.join(f).exists()))
            .ok_or_else(|| anyhow!("下载文件缺少模型必需文件，尚未安装"))?
    };
    std::fs::write(
        source.join("classmemo-install.json"),
        serde_json::to_vec_pretty(
            &json!({"id":id,"source":descriptor.url,"archiveSha256":checksum,"installedAt":chrono::Utc::now().to_rfc3339()}),
        )?,
    )?;
    control.check()?;
    std::fs::rename(source, &destination)?;
    Ok(json!({"id":id,"modelPath":destination,"installed":true,"sha256":checksum}))
}
