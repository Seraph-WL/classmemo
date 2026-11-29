//! 本地 ASR 模型下载管理(Rust 底座,无 UI)。
//!
//! 注册表数据(四个模型的下载 URL / 归档格式 / 解压后期望的文件布局 / 体积),
//! 详见每个 [`ModelInfo`] 构造处的引用注释。下载 + 解压逻辑提供以下能力:
//! - 落盘用 `<id>.part` 中转,完成后解压到 `<id>.tmp/` 再原子 `rename` 到最终目录
//!   (边下载边写磁盘,避免大模型——如 948MB 的 FunASR-Nano——撑爆内存);
//!   解压/校验/rename 这些重同步 IO 在 `spawn_blocking` 阻塞线程池执行,不占
//!   tokio 工作线程;
//! - 断点续传:`.part` 已存在时用 `Range: bytes=<len>-` 续传,服务端回 206 才
//!   续,否则从零重来;服务端回 416(Range 越界)且 `.part` 非空时,视 `.part`
//!   为完整归档、直接进入解压(覆盖"上次下载完成但解压失败"后的重试);
//! - 下载可取消(`CancellationToken`),取消会删除 `.part`;
//! - 进度事件节流(≤4/s),经 [`ProgressSink`] 抽象——生产实现包一层
//!   `AppHandle::emit`,测试用记录器实现,不需要真实 Tauri 环境。
//!
//! 事件契约(终态事件恰好一次):[`run_download`] 只发 progress,终态统一由
//! [`run_download_and_report`] 收口——`Ok` 恰好发一次 `model:download-done`,
//! [`DownloadError::Failed`] 恰好发一次 `model:download-error`,
//! [`DownloadError::Cancelled`](用户主动取消)什么都不发。任何 IO 失败路径都
//! 走同一个出口,不存在"静默失败前端毫无感知"的分支。
//!
//! 并发契约:`download_model` 的查重与占位(reservation)在同一把锁的临界区里
//! 完成——先在 [`Downloads`] 表里登记(含取消令牌),之后才 spawn 下载任务,
//! 同 id 的并发调用恰好一个能通过;任务结束时按 per-download 的 generation
//! 摘除自己的表项,绝不会误摘后来者的活句柄。

use crate::config;
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, Manager};
use tokio_util::sync::CancellationToken;

// ---------------------------------------------------------------------------
// 注册表
// ---------------------------------------------------------------------------

/// 五个本地 ASR 模型的引擎类型。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ModelKind {
    SenseVoice,
    Zipformer,
    ZipformerZh,
    FunasrNano,
    Qwen3Asr,
}

impl ModelKind {
    /// 把 `config.asr_engine` 的字符串取值映射到本地引擎种类。这些字符串与
    /// 本枚举的 `snake_case` 序列化一一对应(见 `#[serde(rename_all)]`),也就是
    /// `config::ASR_ENGINE_VALUES` 里除 `"doubao"` 外的五个值。非本地取值
    /// (如 `"doubao"`)或未知值返回 `None`,由调用方决定回退到在线引擎还是报错。
    pub fn from_asr_engine(engine: &str) -> Option<ModelKind> {
        match engine {
            "sense_voice" => Some(ModelKind::SenseVoice),
            "zipformer" => Some(ModelKind::Zipformer),
            "zipformer_zh" => Some(ModelKind::ZipformerZh),
            "funasr_nano" => Some(ModelKind::FunasrNano),
            "qwen3_asr" => Some(ModelKind::Qwen3Asr),
            _ => None,
        }
    }

    /// 该本地引擎解码输出是否已经自带标点。FunASR-Nano/Qwen3-ASR 走 LLM 解码,
    /// 输出本身带标点;SenseVoice/Zipformer/ZipformerZh 是纯转写(transducer/
    /// CTC 类)模型,输出无标点。`false` 的三种在标点模型已下载时会经
    /// `asr::punct::PunctuationProcessor` 补一遍标点(见 `asr/local.rs`
    /// `LocalAsr::with_punct_model`),`true` 的两种保持不变(不重复处理)。
    pub fn has_builtin_punctuation(self) -> bool {
        matches!(self, ModelKind::FunasrNano | ModelKind::Qwen3Asr)
    }
}

/// 按引擎种类查注册表条目(每种本地引擎在注册表里恰有一个模型)。
pub fn find_by_kind(kind: ModelKind) -> Option<&'static ModelInfo> {
    registry().iter().find(|m| m.kind == kind)
}

/// 归档格式。四个模型的下载 URL 均以 `.tar.bz2` 结尾(见下方 registry 构造),
/// 因此目前只有一个变体;理论上归档格式还可能有 `.tar.gz`/`.tgz`
/// 与"非归档单文件"两种,本任务四个模型都用不到,未实现(避免为用不到的
/// 路径搬运未经测试覆盖的代码)。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ArchiveKind {
    TarBz2,
}

/// 注册表条目:一个可下载模型的静态元数据。
///
/// 相对最初给出的字段集,新增了 `expected_files`——`status()` 靠它判定
/// "已下载"(即对 `model_files`
/// 各值做 `model_dir.join(filename).exists()` 的检查),原始的字面结构体没有
/// 列出这个字段,但没有它 `status()` 无法工作,故按端口需要补充。
#[derive(Debug, Clone)]
pub struct ModelInfo {
    pub id: &'static str,
    pub display_name: &'static str,
    pub kind: ModelKind,
    /// 解压后预期体积,单位字节(原始数据以"近似 MB"为单位,这里换算成字节)。
    pub size_bytes: u64,
    pub urls: Vec<String>,
    pub archive: ArchiveKind,
    /// 解压后、相对模型目录的期望文件/目录相对路径列表(对应各模型的
    /// `model_files` 各值,顺序无关紧要)。
    pub expected_files: &'static [&'static str],
}

const MB: u64 = 1024 * 1024;

fn build_registry() -> Vec<ModelInfo> {
    vec![
        // SenseVoice 多语言。
        ModelInfo {
            id: "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8",
            display_name: "SenseVoice 多语言",
            kind: ModelKind::SenseVoice,
            size_bytes: 158 * MB,
            urls: vec![
                "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09.tar.bz2".to_string(),
            ],
            archive: ArchiveKind::TarBz2,
            expected_files: &["model.int8.onnx", "tokens.txt"],
        },
        // Zipformer 流式中英双语。
        ModelInfo {
            id: "sherpa-onnx-streaming-zipformer-zh-en",
            display_name: "Zipformer 流式中英双语",
            kind: ModelKind::Zipformer,
            size_bytes: 150 * MB,
            urls: vec![
                "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20.tar.bz2".to_string(),
            ],
            archive: ArchiveKind::TarBz2,
            expected_files: &[
                "encoder-epoch-99-avg-1.int8.onnx",
                "decoder-epoch-99-avg-1.onnx",
                "joiner-epoch-99-avg-1.int8.onnx",
                "tokens.txt",
                "bpe.vocab",
            ],
        },
        // Zipformer 流式中文(纯中文,无 bpe.vocab)。
        ModelInfo {
            id: "sherpa-onnx-streaming-zipformer-zh-int8",
            display_name: "Zipformer 流式中文",
            kind: ModelKind::ZipformerZh,
            size_bytes: 160 * MB,
            urls: vec![
                "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-streaming-zipformer-zh-int8-2025-06-30.tar.bz2".to_string(),
            ],
            archive: ArchiveKind::TarBz2,
            expected_files: &[
                "encoder.int8.onnx",
                "decoder.onnx",
                "joiner.int8.onnx",
                "tokens.txt",
            ],
        },
        // FunASR-Nano 中英日三语。
        // "tokenizer" 期望的相对路径是 "Qwen3-0.6B"(一个目录,不是单个文件)。
        ModelInfo {
            id: "sherpa-onnx-funasr-nano-zh-en-ja-int8",
            display_name: "FunASR-Nano 中英日三语",
            kind: ModelKind::FunasrNano,
            size_bytes: 948 * MB,
            urls: vec![
                "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-funasr-nano-int8-2025-12-30.tar.bz2".to_string(),
            ],
            archive: ArchiveKind::TarBz2,
            expected_files: &[
                "encoder_adaptor.int8.onnx",
                "llm.int8.onnx",
                "embedding.int8.onnx",
                "Qwen3-0.6B",
            ],
        },
        // Qwen3 ASR 多语言。
        // "tokenizer" 期望的相对路径就叫 "tokenizer"(一个目录)。
        ModelInfo {
            id: "sherpa-onnx-qwen3-asr-0.6B-int8",
            display_name: "Qwen3 ASR 多语言",
            kind: ModelKind::Qwen3Asr,
            size_bytes: 938 * MB,
            urls: vec![
                "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25.tar.bz2".to_string(),
            ],
            archive: ArchiveKind::TarBz2,
            expected_files: &[
                "conv_frontend.onnx",
                "encoder.int8.onnx",
                "decoder.int8.onnx",
                "tokenizer",
            ],
        },
    ]
}

/// 编译期静态注册表(首次访问时惰性构建;`Vec<String>` 字段无法写成 `const`
/// 数组字面量,故用 `OnceLock` 存住并借出 `'static` 切片)。
pub fn registry() -> &'static [ModelInfo] {
    static REGISTRY: std::sync::OnceLock<Vec<ModelInfo>> = std::sync::OnceLock::new();
    REGISTRY.get_or_init(build_registry)
}

/// 按 id 查找注册表条目;未知 id 返回 `None`。
pub fn find(id: &str) -> Option<&'static ModelInfo> {
    registry().iter().find(|m| m.id == id)
}

// ---------------------------------------------------------------------------
// URL 改写(模型下载源——官方 / 国内镜像 / 自定义前缀)。
// ---------------------------------------------------------------------------

/// HuggingFace 官方 host 前缀(本仓四模型 + VAD 当前均未使用该 host——见
/// [`build_registry`]/[`SILERO_VAD_URL`],四者清一色是 GitHub release 资产;
/// 这条映射是为将来注册表可能新增 HuggingFace 来源的模型预留,同时满足
/// "HuggingFace→hf-mirror.com"这一明确的映射要求)。
const HF_HOST_PREFIX: &str = "https://huggingface.co/";
/// hf-mirror.com 是 HuggingFace 在国内最广泛使用、`huggingface_hub`
/// 官方文档推荐的镜像站,path 与官方站一一对应,故只需替换 host 前缀。
const HF_MIRROR_PREFIX: &str = "https://hf-mirror.com/";
/// GitHub release 资产 host 前缀(本仓四模型 + VAD 实际使用的下载源——见
/// [`build_registry`]/[`SILERO_VAD_URL`],逐一核对均为
/// `https://github.com/k2-fsa/sherpa-onnx/releases/download/...`)。
const GITHUB_HOST_PREFIX: &str = "https://github.com/";
/// GitHub 反代前缀(gh-proxy.com,`hunshcn/gh-proxy` 开源项目提供的公共实例):
/// 用法是把完整原始 URL 整个拼在这个前缀后面,如
/// `https://gh-proxy.com/https://github.com/...`。选型说明:实现时机
/// (2026-07-10)以 `curl -I` 实测验证过——`https://gh-proxy.com/`
/// 本身返回 200,且用它代理本仓 `SILERO_VAD_URL` 的真实地址
/// (`curl -IL https://gh-proxy.com/https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx`)
/// 同样返回 200——即验证过**确实工作**,不是道听途说的"应该能用"。历史上
/// 更常见的 `mirror.ghproxy.com` 前缀在 2025 年底已随 ghproxy 主站迁移到
/// `gh-proxy.org` 而不再可靠,故未采用;若这个公共实例未来失效,"自定义前缀"
/// 选项是用户侧的兜底(见 [`rewrite_url`] 的 `custom` 分支)。
const GH_PROXY_PREFIX: &str = "https://gh-proxy.com/";

/// 按当前"下载源"配置改写一个下载 URL。纯函数,不发网络请求,便于单测。
///
/// - `"official"`(默认,含任何未知取值——不识别的 source 不该悄悄表现成
///   别的行为,原样直连最安全):原样返回。
/// - `"mirror"`:host 映射表——
///   - HuggingFace(`https://huggingface.co/...`)→ 替换成 hf-mirror.com,
///     路径原样保留(path-preserving,只换 host);
///   - GitHub release 资产(`https://github.com/...`)→ 整个原始 URL 前面
///     拼一段 `gh-proxy.com` 反代前缀(见 [`GH_PROXY_PREFIX`] 顶部注释的
///     实测验证说明);
///   - 其余 host(映射表没有把握覆盖的服务)→ 原样返回,不瞎猜一个可能根本
///     不存在的镜像域名。
/// - `"custom"`:`custom_prefix` 与原始 URL 完整拼接(`{custom_prefix}{url}`),
///   与 GitHub 镜像走同一种"整段 URL 前面加前缀"的形状,行为对用户可预期
///   (前缀通常形如某个自建反代的 `"https://my-proxy.example/"`)。空前缀会
///   拼出原 URL 本身(等价"custom 选了但没填",不在这里报错——UI 层负责
///   提示用户填写,纯函数只管字符串拼接)。
///
/// 调用时机:仅在**发起下载的那一刻**(`download_model`/`retry_vad_download`
/// 两个 Tauri command)读取配置调用本函数,改写后的 URL 随下载任务一起
/// spawn;这意味着切换下载源只影响**下一次**新发起的下载,已经在下载中的
/// 任务此刻已经把 URL 解析定死、不会被追溯性地改变(下载核心 `run_download`/
/// `ensure_vad_from` 本身对 URL 来源无感,仍然只是"给一个 URL 就去下"——
/// 这也是为什么全部既有的下载器单测完全不需要改动)。
///
/// 跨源续传(一行说明):上一次下载失败/取消后残留的
/// `.part` 文件本身不记录"是用哪个下载源写的";如果用户在下次重试**前**
/// 切换了下载源,`run_download` 会照常拿新源改写出的 URL 对旧 `.part` 发
/// `Range` 续传请求,继续往同一个文件后面追加字节。这在实践中是安全的:
/// 官方源与镜像/自定义反代理应是同一份字节内容的转发,即便某次极端情况下
/// 两侧字节确实不一致,解压阶段的 `expected_files` 存在性校验会让这个损坏
/// 的归档在解压/校验失败时保留 `.part`(供下次再重试),绝不会把这种半成品
/// 当作"已下载"放进最终模型目录——安全边界由解压 + 校验兜底,不需要在
/// `run_download` 里专门跟踪"这个 `.part` 是哪个源写的"。
pub fn rewrite_url(url: &str, source: &str, custom_prefix: &str) -> String {
    match source {
        config::DOWNLOAD_SOURCE_CUSTOM => format!("{custom_prefix}{url}"),
        config::DOWNLOAD_SOURCE_MIRROR => {
            if let Some(rest) = url.strip_prefix(HF_HOST_PREFIX) {
                format!("{HF_MIRROR_PREFIX}{rest}")
            } else if url.starts_with(GITHUB_HOST_PREFIX) {
                format!("{GH_PROXY_PREFIX}{url}")
            } else {
                url.to_string()
            }
        }
        _ => url.to_string(),
    }
}

fn models_root(app_data: &Path) -> PathBuf {
    app_data.join("models")
}

/// 模型解压后的最终目录:`<app_data>/models/<id>/`。
pub fn model_dir(app_data: &Path, id: &str) -> PathBuf {
    models_root(app_data).join(id)
}

/// silero-vad 基础模型的约定 id / 文件名 / 下载地址。本仓不把它塞进用户可见的
/// 四模型 `registry()`(那有 `len()==4` 断言),而是走一条**专用小下载函数**
/// [`ensure_vad`]——离线本地引擎(SenseVoice/FunASR/Qwen3)存在此文件时启用
/// VAD 分段,缺失则退化整段解码。这样既不破坏 registry 断言、也不必给一个 2MB
/// 的基础设施件走完整的 registry/UI 三态流程(设计稿仅要求一行说明)。
pub const SILERO_VAD_ID: &str = "silero-vad";
pub const SILERO_VAD_FILE: &str = "silero_vad.onnx";
/// silero-vad 裸 `.onnx`(非归档)下载地址。
pub const SILERO_VAD_URL: &str =
    "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx";
/// 近似体积(~2MB)。仅供前端展示预估大小用,不参与下载/校验逻辑,同
/// [`PUNCT_MODEL_SIZE_BYTES`]。
pub const SILERO_VAD_SIZE_BYTES: u64 = 2 * MB;

/// silero-vad 模型文件的约定路径:`<app_data>/models/silero-vad/silero_vad.onnx`。
pub fn vad_model_path(app_data: &Path) -> PathBuf {
    model_dir(app_data, SILERO_VAD_ID).join(SILERO_VAD_FILE)
}

/// silero-vad 是否已就位(不含"下载中"——同标点模型,内存态"下载中"没有为
/// VAD 单独维护一张表;前端靠监听 `model:download-progress`/`-done`/`-error`
/// (`model_id = SILERO_VAD_ID`)三个事件自行维护"下载中"这一临时态,见
/// [`get_vad_model_status`])。
pub fn vad_model_status(app_data: &Path) -> ModelStatus {
    if is_present(&model_dir(app_data, SILERO_VAD_ID), &[SILERO_VAD_FILE]) {
        ModelStatus::Downloaded
    } else {
        ModelStatus::NotDownloaded
    }
}

/// 确保 silero-vad 基础模型就位(单文件裸 `.onnx`,非归档,约 2MB)。已存在则
/// 幂等直接返回 `Ok`(并补发一次 `done` 终态,见 [`ensure_vad_inner`])。下载
/// 先落**每次调用唯一**的临时文件再原子 `rename`,避免留下半成品被误当
/// "已就位",也避免并发调用互相截断(见 [`unique_vad_part_name`])。用户下载
/// 任一**离线**本地模型时由 [`download_model`] 附带触发,设置页「重试」按钮经
/// [`retry_vad_download`] 单独触发(best-effort:失败返回 `Err` 供调用方记录,
/// 离线引擎会退化为整段解码而非硬失败)。进度/终态经可选 [`ProgressSink`] 以
/// `SILERO_VAD_ID` 上报。
///
/// 生产两处调用方([`download_model`]/[`retry_vad_download`])需要按「模型
/// 下载源」设置([`crate::config::DOWNLOAD_SOURCE_VALUES`])先改写
/// [`SILERO_VAD_URL`] 再下载,因此直接调用 [`ensure_vad_from`] 传入改写后的
/// 地址,不经本函数。本函数保留作为「默认官方地址」场景的测试专用便捷封装
/// (见 `ensure_vad_is_idempotent_when_present`/`ensure_vad_when_already_present_emits_done`);
/// 非 `test` 构建下允许其暂未被引用,避免 dead_code 警告。
#[cfg_attr(not(test), allow(dead_code))]
pub async fn ensure_vad(
    app_data: &Path,
    sink: Option<Arc<dyn ProgressSink>>,
) -> Result<(), String> {
    ensure_vad_from(app_data, SILERO_VAD_URL, sink).await
}

/// [`ensure_vad`] 的可注入下载地址版本。生产([`download_model`]/
/// [`retry_vad_download`])按「模型下载源」设置改写 [`SILERO_VAD_URL`] 后传入
/// 此函数;单测直接传本地 HTTP 桩地址,以覆盖并发/失败清理路径。
async fn ensure_vad_from(
    app_data: &Path,
    url: &str,
    sink: Option<Arc<dyn ProgressSink>>,
) -> Result<(), String> {
    let result = ensure_vad_inner(app_data, url, sink.as_deref()).await;
    if let (Err(msg), Some(s)) = (&result, &sink) {
        s.error(SILERO_VAD_ID, msg);
    }
    result
}

/// 每次调用生成一个进程内唯一的 VAD 临时文件名(`silero_vad.onnx.part-<pid>-<seq>`)。
///
/// [`ensure_vad`] 可能并发运行:设置页「重试」按钮([`retry_vad_download`])与
/// 另一离线模型下载的附带触发([`download_model`])各自 spawn,互不知晓。旧实现
/// 用固定的 `silero_vad.onnx.part`,两个写入者会 `File::create` 同一路径互相截断、
/// 交错写入,先完成者把**损坏**文件 rename 进最终位置——而最终文件一旦存在,
/// 后续 ensure_vad 全部幂等早退,永远不会自愈。唯一临时名让双方各写各的完整
/// 文件,`rename`(同目录、原子)后到者覆盖先到者:两份都是刚下完的合法完整
/// 文件,last-writer-wins 是安全的。`<pid>` 区分进程、`<seq>`(进程内原子递增)
/// 区分同进程内的并发调用,无需引入 uuid 依赖。
fn unique_vad_part_name() -> String {
    static SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let seq = SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    format!("{SILERO_VAD_FILE}.part-{}-{seq}", std::process::id())
}

/// 启动清扫孤儿 VAD 唯一临时文件。
///
/// 场景:上次运行时 app 被强杀/断电/系统更新重启,[`ensure_vad_inner`] 正在
/// 写的唯一临时文件(见 [`unique_vad_part_name`])没能走到 `rename` 那一步就
/// 留在了磁盘上——正常运行时的失败路径会 best-effort 删除**本次调用**的
/// 临时文件(见 `ensure_vad_inner` 的 `Err` 分支),但进程被硬杀连那段清理
/// 代码都跑不到,之后也没有任何 in-flight 任务知道该去删它,只能靠下次启动
/// 扫一遍。
///
/// 安全边界:只扫 `model_dir(app_data, SILERO_VAD_ID)` 这一个子目录(即
/// `<app_data>/models/silero-vad/`),只删文件名以 `"{SILERO_VAD_FILE}.part-"`
/// 开头的条目——绝不触碰主模型的可续传 `<id>.part`/`<id>.tmp`(见
/// [`part_path`]/[`tmp_dir_path`]),那两者直接挂在 `models_root(app_data)`
/// 下(即 `<app_data>/models/`),目录层级与本函数扫的子目录不同,天然碰不到。
/// 忽略一切 IO 错误(目录不存在——从未下载过 VAD——或权限问题都不该阻断
/// 应用启动)。
pub fn cleanup_orphan_vad_temp_files(app_data: &Path) {
    let dir = model_dir(app_data, SILERO_VAD_ID);
    let prefix = format!("{SILERO_VAD_FILE}.part-");
    let Ok(entries) = std::fs::read_dir(&dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name) = name.to_str() else {
            continue;
        };
        if name.starts_with(&prefix) {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

async fn ensure_vad_inner(
    app_data: &Path,
    url: &str,
    sink: Option<&dyn ProgressSink>,
) -> Result<(), String> {
    let final_path = vad_model_path(app_data);
    if final_path.exists() {
        // 幂等早退同样要补一个 `done` 终态:并发场景下另一路 ensure_vad 可能
        // 刚把文件就位,而 UI 可能还停留在「正在附带下载…」——不发 done 它
        // 就永远解除不了。
        if let Some(s) = sink {
            s.done(SILERO_VAD_ID);
        }
        return Ok(());
    }
    let dir = model_dir(app_data, SILERO_VAD_ID);
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|e| format!("创建 VAD 目录失败: {e}"))?;
    let part = dir.join(unique_vad_part_name());

    let (received, total) = match download_to_part(&part, url, SILERO_VAD_ID, "VAD", sink).await {
        Ok(v) => v,
        Err(e) => {
            // 只清理**本次调用**的唯一临时文件(best-effort),不会误伤并发
            // 中的其它写入者。
            let _ = tokio::fs::remove_file(&part).await;
            return Err(e);
        }
    };
    if let Err(e) = tokio::fs::rename(&part, &final_path).await {
        let _ = tokio::fs::remove_file(&part).await;
        return Err(format!("VAD rename 失败: {e}"));
    }
    if let Some(s) = sink {
        s.progress(SILERO_VAD_ID, received, total);
        s.done(SILERO_VAD_ID);
    }
    Ok(())
}

/// 把裸文件从 `url` 流式下载到 `part`(调用方负责失败时清理该文件)。
/// 返回 `(收到的字节数, Content-Length)` 供最终一次进度上报。`model_id` 是
/// 上报进度事件用的 id(如 [`SILERO_VAD_ID`]/[`PUNCT_MODEL_ID`]),`label`
/// 只用于拼错误信息里的人类可读名字(如 "VAD"/"标点模型")。二者分开是因为
/// 现有单测(`ensure_vad_failure_cleans_up_temp_and_reports_error`)按错误
/// 文案里含 "VAD" 断言,拆开互不影响。原是 `download_vad_to`
/// (硬编码 VAD 专用文案),标点模型下载([`ensure_punct_model_inner`])
/// 复用同一份下载循环,故按 `model_id`/`label` 参数化。
async fn download_to_part(
    part: &Path,
    url: &str,
    model_id: &str,
    label: &str,
    sink: Option<&dyn ProgressSink>,
) -> Result<(u64, Option<u64>), String> {
    let response = reqwest::Client::new()
        .get(url)
        .send()
        .await
        .map_err(|e| format!("下载 {label} 失败: {e}"))?;
    if !response.status().is_success() {
        return Err(format!("下载 {label} 失败: HTTP {}", response.status()));
    }
    let total = response.content_length();
    let mut received: u64 = 0;
    use futures_util::StreamExt;
    use tokio::io::AsyncWriteExt;
    let mut file = tokio::fs::File::create(part)
        .await
        .map_err(|e| format!("打开 {label} .part 失败: {e}"))?;
    let mut stream = response.bytes_stream();
    let mut last_emit = Instant::now();
    while let Some(chunk) = stream.next().await {
        let bytes = chunk.map_err(|e| format!("{label} 下载中断: {e}"))?;
        file.write_all(&bytes)
            .await
            .map_err(|e| format!("写入 {label} .part 失败: {e}"))?;
        received += bytes.len() as u64;
        if let Some(s) = sink {
            if last_emit.elapsed() >= PROGRESS_THROTTLE {
                s.progress(model_id, received, total);
                last_emit = Instant::now();
            }
        }
    }
    file.flush()
        .await
        .map_err(|e| format!("刷新 {label} .part 失败: {e}"))?;
    Ok((received, total))
}

fn part_path(app_data: &Path, id: &str) -> PathBuf {
    models_root(app_data).join(format!("{id}.part"))
}

fn tmp_dir_path(app_data: &Path, id: &str) -> PathBuf {
    models_root(app_data).join(format!("{id}.tmp"))
}

// ---------------------------------------------------------------------------
// 标点恢复模型(CT-Transformer):同 silero-vad,专用小下载函数,不进
// registry()。
// ---------------------------------------------------------------------------

/// 标点恢复(CT-Transformer 中英文)模型的约定 id / 文件名 / 下载地址。同
/// silero-vad(见 [`SILERO_VAD_ID`] 顶部注释),不塞进用户可见的五模型
/// `registry()`(那有 `len()==5` 断言),而是走一条**专用小下载函数**
/// [`ensure_punct_model`]——本地离线转写引擎(SenseVoice/Zipformer/
/// ZipformerZh,见 [`ModelKind::has_builtin_punctuation`])输出没有标点,
/// 此文件就位时经 `asr::punct::PunctuationProcessor` 补一遍标点(见
/// `asr/local.rs` 的 `LocalAsr::with_punct_model`),缺失则保持原样、不报错、
/// 不阻塞识别。与 VAD 不同的是下载源是一个 `.tar.bz2` 归档(而非裸
/// `.onnx`),故复用 [`unpack_archive`]/[`flatten_single_subdir`] 而不是直接
/// rename 下载产物。
pub const PUNCT_MODEL_ID: &str = "sherpa-onnx-punct-ct-transformer-zh-en-vocab272727-2024-04-12";
pub const PUNCT_MODEL_FILE: &str = "model.int8.onnx";
/// 标点模型 `.tar.bz2` 归档下载地址。
pub const PUNCT_MODEL_URL: &str = "https://github.com/k2-fsa/sherpa-onnx/releases/download/punctuation-models/sherpa-onnx-punct-ct-transformer-zh-en-vocab272727-2024-04-12-int8.tar.bz2";
/// 解压后近似体积(~20MB)。仅供前端展示预估大小用,不参与下载/校验逻辑。
pub const PUNCT_MODEL_SIZE_BYTES: u64 = 20 * MB;

/// 标点模型解压后的目录:`<app_data>/models/<PUNCT_MODEL_ID>/`。
pub fn punct_model_dir(app_data: &Path) -> PathBuf {
    model_dir(app_data, PUNCT_MODEL_ID)
}

/// 标点模型文件的约定路径:`<app_data>/models/<PUNCT_MODEL_ID>/model.int8.onnx`。
pub fn punct_model_path(app_data: &Path) -> PathBuf {
    punct_model_dir(app_data).join(PUNCT_MODEL_FILE)
}

/// 标点模型是否已就位(不含"下载中"——同 VAD,内存态"下载中"没有为标点模型
/// 单独维护一张表;前端与 VAD 一样,靠监听 `model:download-progress`/
/// `model:download-done`/`model:download-error`(`model_id = PUNCT_MODEL_ID`)
/// 三个事件自行维护"下载中"这一临时态,见 [`get_punct_model_status`])。
pub fn punct_model_status(app_data: &Path) -> ModelStatus {
    if is_present(&punct_model_dir(app_data), &[PUNCT_MODEL_FILE]) {
        ModelStatus::Downloaded
    } else {
        ModelStatus::NotDownloaded
    }
}

/// 确保标点模型就位(`.tar.bz2` 归档,解压后单个模型文件,约 20MB)。已存在
/// 则幂等直接返回 `Ok`(并补发一次 `done` 终态,同 [`ensure_vad_inner`])。
/// 由 [`download_punct_model`] command 独立触发——不像 VAD 那样附带在其它
/// 模型下载里自动触发,标点恢复是"下载了就生效"的独立能力,用户在设置页
/// 单独点击下载。非 `test` 构建下允许其暂未被引用,避免 dead_code 警告(生产
/// 调用方 [`download_punct_model`] 按「模型下载源」改写地址后直接调用
/// [`ensure_punct_model_from`],不经本函数,同 [`ensure_vad`] 的情形)。
#[cfg_attr(not(test), allow(dead_code))]
pub async fn ensure_punct_model(
    app_data: &Path,
    sink: Option<Arc<dyn ProgressSink>>,
) -> Result<(), String> {
    ensure_punct_model_from(app_data, PUNCT_MODEL_URL, sink).await
}

/// [`ensure_punct_model`] 的可注入下载地址版本,同 [`ensure_vad_from`]。
async fn ensure_punct_model_from(
    app_data: &Path,
    url: &str,
    sink: Option<Arc<dyn ProgressSink>>,
) -> Result<(), String> {
    let result = ensure_punct_model_inner(app_data, url, sink.as_deref()).await;
    if let (Err(msg), Some(s)) = (&result, &sink) {
        s.error(PUNCT_MODEL_ID, msg);
    }
    result
}

/// 每次调用生成一个进程内唯一的标点模型归档临时文件名。理由同
/// [`unique_vad_part_name`]:避免两次并发调用(如用户连续点击下载按钮)
/// 互相截断同一个临时文件——[`download_to_part`] 不支持续传,唯一临时名
/// 让每次调用各写各的完整文件,任一方 rename 覆盖都不会产生半成品。
fn unique_punct_part_name() -> String {
    static SEQ: AtomicU64 = AtomicU64::new(0);
    let seq = SEQ.fetch_add(1, Ordering::Relaxed);
    format!("{PUNCT_MODEL_ID}.tar.bz2.part-{}-{seq}", std::process::id())
}

async fn ensure_punct_model_inner(
    app_data: &Path,
    url: &str,
    sink: Option<&dyn ProgressSink>,
) -> Result<(), String> {
    let final_path = punct_model_path(app_data);
    if final_path.exists() {
        if let Some(s) = sink {
            s.done(PUNCT_MODEL_ID);
        }
        return Ok(());
    }
    let root = models_root(app_data);
    tokio::fs::create_dir_all(&root)
        .await
        .map_err(|e| format!("创建 models 目录失败: {e}"))?;
    let part = root.join(unique_punct_part_name());

    let (received, total) =
        match download_to_part(&part, url, PUNCT_MODEL_ID, "标点模型", sink).await {
            Ok(v) => v,
            Err(e) => {
                // 只清理**本次调用**的唯一临时文件(best-effort),不会误伤
                // 并发中的其它写入者。
                let _ = tokio::fs::remove_file(&part).await;
                return Err(e);
            }
        };

    // 解压/校验/rename 同 `run_download`:重同步 IO,挪到阻塞线程池执行,
    // 不占 tokio 工作线程。
    let tmp_dir = tmp_dir_path(app_data, PUNCT_MODEL_ID);
    let final_dir = punct_model_dir(app_data);
    let part_for_unpack = part.clone();
    let unpack_result: Result<(), String> = tokio::task::spawn_blocking(move || {
        if tmp_dir.exists() {
            std::fs::remove_dir_all(&tmp_dir).map_err(|e| format!("清理临时目录失败: {e}"))?;
        }
        std::fs::create_dir_all(&tmp_dir).map_err(|e| format!("创建临时目录失败: {e}"))?;
        if let Err(e) = unpack_archive(&part_for_unpack, &tmp_dir, ArchiveKind::TarBz2) {
            let _ = std::fs::remove_dir_all(&tmp_dir);
            return Err(format!("解压失败: {e}"));
        }
        flatten_single_subdir(&tmp_dir);
        if !is_present(&tmp_dir, &[PUNCT_MODEL_FILE]) {
            let _ = std::fs::remove_dir_all(&tmp_dir);
            return Err("标点模型下载完成但文件校验失败".to_string());
        }
        if final_dir.exists() {
            std::fs::remove_dir_all(&final_dir).map_err(|e| format!("清理旧目录失败: {e}"))?;
        }
        std::fs::rename(&tmp_dir, &final_dir).map_err(|e| format!("改名到最终目录失败: {e}"))?;
        let _ = std::fs::remove_file(&part_for_unpack);
        Ok(())
    })
    .await
    .map_err(|e| format!("解压任务异常: {e}"))
    .and_then(|inner| inner);

    if let Err(e) = unpack_result {
        // 下载已支持不了续传(见 unique_punct_part_name 文档),留着这个
        // `.part` 没有意义,清掉以免在 models_root 下堆积垃圾。
        let _ = tokio::fs::remove_file(&part).await;
        return Err(e);
    }

    if let Some(s) = sink {
        s.progress(PUNCT_MODEL_ID, received, total);
        s.done(PUNCT_MODEL_ID);
    }
    Ok(())
}

/// 纯状态判定(不含"下载中"——那部分由 [`Downloads`] 内存态跟踪)。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ModelStatus {
    NotDownloaded,
    Downloaded,
}

/// 期望文件/目录是否都已就绪。抽成独立函数(不依赖注册表查找),供
/// `status()`(经 id 查注册表)和下载器(已经手握 `&ModelInfo`,单测里会用
/// 注册表之外的临时 `ModelInfo` 跑本地 HTTP 桩)共用。
fn is_present(dir: &Path, expected_files: &[&str]) -> bool {
    expected_files.iter().all(|f| dir.join(f).exists())
}

/// 未知 id 视为未下载(不 panic)。已知 id:期望文件全部存在于模型目录下才算
/// 已下载。
pub fn status(app_data: &Path, id: &str) -> ModelStatus {
    let Some(info) = find(id) else {
        return ModelStatus::NotDownloaded;
    };
    let dir = model_dir(app_data, id);
    if is_present(&dir, info.expected_files) {
        ModelStatus::Downloaded
    } else {
        ModelStatus::NotDownloaded
    }
}

// ---------------------------------------------------------------------------
// 进度上报抽象:生产走 AppHandle::emit,测试走记录器,互不依赖。
// ---------------------------------------------------------------------------

pub trait ProgressSink: Send + Sync {
    fn progress(&self, model_id: &str, received: u64, total: Option<u64>);
    fn done(&self, model_id: &str);
    fn error(&self, model_id: &str, message: &str);
}

/// 生产实现:包一层 `AppHandle::emit`,事件名/字段见模块文档。
pub struct TauriProgressSink(pub AppHandle);

impl ProgressSink for TauriProgressSink {
    fn progress(&self, model_id: &str, received: u64, total: Option<u64>) {
        let _ = self.0.emit(
            "model:download-progress",
            serde_json::json!({ "model_id": model_id, "received": received, "total": total }),
        );
    }
    fn done(&self, model_id: &str) {
        let _ = self.0.emit(
            "model:download-done",
            serde_json::json!({ "model_id": model_id }),
        );
    }
    fn error(&self, model_id: &str, message: &str) {
        let _ = self.0.emit(
            "model:download-error",
            serde_json::json!({ "model_id": model_id, "message": message }),
        );
    }
}

/// 进度事件节流窗口:≤4 次/秒。
const PROGRESS_THROTTLE: Duration = Duration::from_millis(250);

// ---------------------------------------------------------------------------
// 内存态下载表:managed state,供 command 层查询/取消。
// ---------------------------------------------------------------------------

/// 某个模型当下的下载进度快照,原子存取,供 `list_models` 即时读取而不必等待
/// 下一次(节流后的)事件。
#[derive(Default)]
pub struct DownloadProgress {
    received: AtomicU64,
    /// `u64::MAX` 表示"总大小未知"(服务端没给 `Content-Length`)。
    total: AtomicU64,
}

impl DownloadProgress {
    fn set(&self, received: u64, total: Option<u64>) {
        self.received.store(received, Ordering::SeqCst);
        self.total
            .store(total.unwrap_or(u64::MAX), Ordering::SeqCst);
    }
    pub fn snapshot(&self) -> (u64, Option<u64>) {
        let r = self.received.load(Ordering::SeqCst);
        let t = self.total.load(Ordering::SeqCst);
        (r, if t == u64::MAX { None } else { Some(t) })
    }
}

/// 每次下载分配一个全局递增的 generation。任务结束的自清理拿它做"这还是不是
/// 我的表项"的判据——绝不会把后来者刚登记的活句柄误摘掉。
static NEXT_GENERATION: AtomicU64 = AtomicU64::new(1);

struct DownloadHandle {
    /// spawn 之后补登(check-and-reserve 时任务还没起,先占位 `None`);
    /// `cancel_download` 会把它 take 走用于等待任务退出。
    join: Option<tauri::async_runtime::JoinHandle<()>>,
    cancel: CancellationToken,
    /// 任务完全退出(含 `.part` 清理与表项自摘)后触发。`cancel_download`
    /// 等它,保证返回 Ok 时清理确已完成——即使 join 还没来得及补登。
    finished: CancellationToken,
    progress: Arc<DownloadProgress>,
    generation: u64,
}

/// managed state:`app.manage(Downloads::default())`。内部是 `Arc`,可以
/// clone 进下载任务里,任务结束时自摘表项,不需要绕道 `AppHandle::state`。
#[derive(Default, Clone)]
pub struct Downloads(Arc<Mutex<HashMap<String, DownloadHandle>>>);

/// 按 generation 摘除表项:只有还"属于自己"的条目才摘,防止一个迟到的旧任务
/// 清理时误伤同 id 的新下载。
fn release_download(downloads: &Downloads, id: &str, generation: u64) {
    let mut map = downloads.0.lock().unwrap();
    if map.get(id).is_some_and(|h| h.generation == generation) {
        map.remove(id);
    }
}

// ---------------------------------------------------------------------------
// 下载器核心(不碰 Tauri —— 单测直接调用)。
// ---------------------------------------------------------------------------

/// 下载终态。`Cancelled` 是用户主动取消,不算错误、不上报 error 事件;
/// `Failed` 是真实失败,由 [`run_download_and_report`] 恰好上报一次
/// `model:download-error`。
#[derive(Debug)]
pub enum DownloadError {
    Cancelled,
    Failed(String),
}

/// 下载 + 解压一个模型。成功后 `model_dir(app_data, info.id)` 下能找到全部
/// `expected_files`;失败/取消时不会留下一个"看起来已下载"的半成品目录
/// (解压先落在 `<id>.tmp/`,校验通过才 `rename` 到最终目录)。
///
/// 本函数只发 progress 事件;done/error 终态事件统一由
/// [`run_download_and_report`] 收口(保证恰好一次,任何失败路径都不静默)。
///
/// 取消:`cancel` 被触发时,尽快结束下载并删除 `.part`,返回
/// [`DownloadError::Cancelled`]。其它失败(网络中断/解压失败/文件校验失败):
/// 返回 [`DownloadError::Failed`],并保留 `.part`(如果已经写到磁盘)以便下次
/// 续传——只有取消才主动丢弃 `.part`。`.part` 已完整但解压失败的重试场景:
/// 续传请求 `Range: bytes=<全长>-` 会得到 416,此时直接把 `.part` 当完整归档
/// 再走一遍解压,而不是硬失败。
pub async fn run_download(
    app_data: &Path,
    info: &ModelInfo,
    progress: Arc<DownloadProgress>,
    sink: Arc<dyn ProgressSink>,
    cancel: CancellationToken,
) -> Result<(), DownloadError> {
    // 防御性短路:已下载则直接成功,幂等。注意:这里直接用
    // `info.expected_files` 而不是调用公开的 `status()`——后者要经注册表按
    // id 反查,`info` 本身未必来自注册表(单测会构造指向本地 HTTP 桩的
    // 临时 `ModelInfo`)。
    if is_present(&model_dir(app_data, info.id), info.expected_files) {
        return Ok(());
    }

    let root = models_root(app_data);
    tokio::fs::create_dir_all(&root)
        .await
        .map_err(|e| DownloadError::Failed(format!("创建 models 目录失败: {e}")))?;
    let part = part_path(app_data, info.id);

    let url = info
        .urls
        .first()
        .ok_or_else(|| DownloadError::Failed(format!("模型 {} 没有下载地址", info.id)))?;

    let existing_len = tokio::fs::metadata(&part)
        .await
        .map(|m| m.len())
        .unwrap_or(0);

    let client = reqwest::Client::new();
    let mut request = client.get(url);
    if existing_len > 0 {
        request = request.header("Range", format!("bytes={existing_len}-"));
    }

    let response = request
        .send()
        .await
        .map_err(|e| DownloadError::Failed(format!("下载失败: {e}")))?;
    let http_status = response.status();

    if existing_len > 0 && http_status == reqwest::StatusCode::RANGE_NOT_SATISFIABLE {
        // 416:我们请求的起点已在文件末尾之后 → `.part` 已经是完整归档。
        // 典型场景:上次下载全量完成、但解压/校验环节失败,`.part` 被保留;
        // 重试时不必重下,直接进入下方解压。
        progress.set(existing_len, Some(existing_len));
        sink.progress(info.id, existing_len, Some(existing_len));
    } else {
        if !http_status.is_success() {
            return Err(DownloadError::Failed(format!(
                "下载失败: HTTP {http_status}"
            )));
        }

        let resumed = existing_len > 0 && http_status == reqwest::StatusCode::PARTIAL_CONTENT;
        let mut received: u64 = if resumed { existing_len } else { 0 };
        let total: Option<u64> = if resumed {
            response.content_length().map(|len| existing_len + len)
        } else {
            response.content_length()
        };

        let mut file = if resumed {
            tokio::fs::OpenOptions::new().append(true).open(&part).await
        } else {
            tokio::fs::File::create(&part).await
        }
        .map_err(|e| DownloadError::Failed(format!("打开 .part 文件失败: {e}")))?;

        progress.set(received, total);
        sink.progress(info.id, received, total);
        let mut last_emit = Instant::now();

        {
            use futures_util::StreamExt;
            use tokio::io::AsyncWriteExt;

            let mut stream = response.bytes_stream();
            loop {
                tokio::select! {
                    _ = cancel.cancelled() => {
                        drop(file);
                        let _ = tokio::fs::remove_file(&part).await;
                        return Err(DownloadError::Cancelled);
                    }
                    chunk = stream.next() => {
                        match chunk {
                            None => break,
                            Some(Err(e)) => {
                                return Err(DownloadError::Failed(format!("下载中断: {e}")));
                            }
                            Some(Ok(bytes)) => {
                                file.write_all(&bytes)
                                    .await
                                    .map_err(|e| DownloadError::Failed(format!("写入 .part 失败: {e}")))?;
                                received += bytes.len() as u64;
                                progress.set(received, total);
                                if last_emit.elapsed() >= PROGRESS_THROTTLE {
                                    sink.progress(info.id, received, total);
                                    last_emit = Instant::now();
                                }
                            }
                        }
                    }
                }
            }
            file.flush()
                .await
                .map_err(|e| DownloadError::Failed(format!("刷新 .part 失败: {e}")))?;
        }
        // 节流不吞最后一条:下载确实完成时再无条件发一次,前端能看到 100%。
        sink.progress(info.id, received, total);

        if let Some(t) = total {
            if received != t {
                return Err(DownloadError::Failed(format!(
                    "下载不完整: 收到 {received} / {t} 字节"
                )));
            }
        }
    }

    // 解压/校验/rename 是重同步 IO + CPU(bzip2 解码近 1GB 归档要数十秒),
    // 挪到阻塞线程池执行,不占 tokio 工作线程。
    let tmp_dir = tmp_dir_path(app_data, info.id);
    let final_dir = model_dir(app_data, info.id);
    let part_for_unpack = part.clone();
    let archive_kind = info.archive;
    let expected = info.expected_files;
    let model_id = info.id;
    tokio::task::spawn_blocking(move || -> Result<(), DownloadError> {
        if tmp_dir.exists() {
            std::fs::remove_dir_all(&tmp_dir)
                .map_err(|e| DownloadError::Failed(format!("清理临时目录失败: {e}")))?;
        }
        std::fs::create_dir_all(&tmp_dir)
            .map_err(|e| DownloadError::Failed(format!("创建临时目录失败: {e}")))?;

        if let Err(e) = unpack_archive(&part_for_unpack, &tmp_dir, archive_kind) {
            let _ = std::fs::remove_dir_all(&tmp_dir);
            // 保留 .part:失败可能是暂时性的(磁盘满等);若 .part 已完整,
            // 重试会拿到 416 并直接再走一次解压(见上方 416 分支)。
            return Err(DownloadError::Failed(format!("解压失败: {e}")));
        }
        flatten_single_subdir(&tmp_dir);

        if !is_present(&tmp_dir, expected) {
            let _ = std::fs::remove_dir_all(&tmp_dir);
            return Err(DownloadError::Failed(format!(
                "模型 {model_id} 下载完成但文件校验失败"
            )));
        }

        if final_dir.exists() {
            std::fs::remove_dir_all(&final_dir)
                .map_err(|e| DownloadError::Failed(format!("清理旧目录失败: {e}")))?;
        }
        std::fs::rename(&tmp_dir, &final_dir)
            .map_err(|e| DownloadError::Failed(format!("改名到最终目录失败: {e}")))?;
        let _ = std::fs::remove_file(&part_for_unpack);
        Ok(())
    })
    .await
    .map_err(|e| DownloadError::Failed(format!("解压任务异常: {e}")))??;

    Ok(())
}

/// [`run_download`] 的终态收口:`Ok` 恰好发一次 done,`Failed` 恰好发一次
/// error(带信息),`Cancelled` 什么都不发(取消是调用方主动动作)。生产的
/// 下载任务与测试都走这一个出口,不存在双发或漏发终态事件的路径。
pub async fn run_download_and_report(
    app_data: &Path,
    info: &ModelInfo,
    progress: Arc<DownloadProgress>,
    sink: Arc<dyn ProgressSink>,
    cancel: CancellationToken,
) -> Result<(), DownloadError> {
    let result = run_download(app_data, info, progress, sink.clone(), cancel).await;
    match &result {
        Ok(()) => sink.done(info.id),
        Err(DownloadError::Cancelled) => {}
        Err(DownloadError::Failed(message)) => sink.error(info.id, message),
    }
    result
}

/// check-and-reserve + spawn:在**同一把锁的临界区**里完成查重(是否在下载/
/// 是否已下载)与占位登记,然后才起下载任务——同 id 的并发调用恰好一个能
/// 通过,不存在"两个都通过校验、各起一个任务抢写同一个 .part"的窗口。
///
/// JoinHandle 在 spawn 之后补登进占位条目(按 generation 核对,任务若已
/// 闪电式结束并自摘,补登自然落空)。任务退出路径(成功/失败/取消)统一:
/// 先按 generation 自摘表项,再触发 `finished`。
fn start_download(
    downloads: &Downloads,
    app_data: PathBuf,
    info: ModelInfo,
    sink: Arc<dyn ProgressSink>,
) -> Result<(), String> {
    let generation = NEXT_GENERATION.fetch_add(1, Ordering::SeqCst);
    let cancel = CancellationToken::new();
    let finished = CancellationToken::new();
    let progress = Arc::new(DownloadProgress::default());
    let model_id = info.id;

    {
        let mut map = downloads.0.lock().unwrap();
        let current = if is_present(&model_dir(&app_data, info.id), info.expected_files) {
            ModelStatus::Downloaded
        } else {
            ModelStatus::NotDownloaded
        };
        validate_download_start(info.id, map.contains_key(info.id), current)?;
        map.insert(
            info.id.to_string(),
            DownloadHandle {
                join: None,
                cancel: cancel.clone(),
                finished: finished.clone(),
                progress: progress.clone(),
                generation,
            },
        );
    }

    let task_downloads = downloads.clone();
    let join = tauri::async_runtime::spawn(async move {
        let _ = run_download_and_report(&app_data, &info, progress, sink, cancel).await;
        release_download(&task_downloads, info.id, generation);
        finished.cancel();
    });

    if let Some(handle) = downloads.0.lock().unwrap().get_mut(model_id) {
        if handle.generation == generation {
            handle.join = Some(join);
        }
    }
    Ok(())
}

/// 取消一个在下载中的模型并等待其完全退出(含 `.part` 清理与表项自摘)。
/// 返回 `Ok` 时 `.part` 已不在磁盘上、`Downloads` 表里也没有残留句柄。
async fn cancel_download_inner(downloads: &Downloads, id: &str) -> Result<(), String> {
    let (cancel, finished, join) = {
        let mut map = downloads.0.lock().unwrap();
        let Some(handle) = map.get_mut(id) else {
            return Err(format!("模型 {id} 当前没有在下载"));
        };
        (
            handle.cancel.clone(),
            handle.finished.clone(),
            handle.join.take(),
        )
    };
    cancel.cancel();
    if let Some(join) = join {
        let _ = join.await;
    }
    // 任务退出前先自摘表项、后触发 finished;若 join 还没补登(极小窗口),
    // 单等 finished 同样能等到清理完成。
    finished.cancelled().await;
    Ok(())
}

// ---------------------------------------------------------------------------
// Command 层校验(纯函数,便于不起 Tauri/tokio 环境单测)。
// ---------------------------------------------------------------------------

fn validate_download_start(
    id: &str,
    already_downloading: bool,
    current_status: ModelStatus,
) -> Result<(), String> {
    if already_downloading {
        return Err(format!("模型 {id} 正在下载中"));
    }
    if current_status == ModelStatus::Downloaded {
        return Err(format!("模型 {id} 已下载"));
    }
    Ok(())
}

fn validate_delete(id: &str, active_asr_engine: &str, downloading: bool) -> Result<(), String> {
    if downloading {
        // 下载任务的收尾是 <id>.tmp → <id> 的 rename;此刻放行删除会和它
        // 赛跑,刚删完的目录可能立刻被"复活"。必须先取消下载。
        return Err(format!("模型 {id} 正在下载,请先取消下载"));
    }
    if active_asr_engine == id {
        return Err(format!(
            "模型 {id} 正在被当前 ASR 引擎使用,请先切换引擎再删除"
        ));
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Tauri commands
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
pub struct ModelStatusDto {
    pub id: String,
    pub display_name: String,
    pub kind: ModelKind,
    pub size_bytes: u64,
    /// `"not_downloaded"` | `"downloaded"` | `"downloading"`。
    pub state: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub received: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total: Option<u64>,
}

#[tauri::command]
pub fn list_models(
    app: AppHandle,
    downloads: tauri::State<Downloads>,
) -> Result<Vec<ModelStatusDto>, String> {
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let map = downloads.0.lock().unwrap();
    Ok(registry()
        .iter()
        .map(|info| {
            if let Some(handle) = map.get(info.id) {
                let (received, total) = handle.progress.snapshot();
                ModelStatusDto {
                    id: info.id.to_string(),
                    display_name: info.display_name.to_string(),
                    kind: info.kind,
                    size_bytes: info.size_bytes,
                    state: "downloading".to_string(),
                    received: Some(received),
                    total,
                }
            } else {
                let state = match status(&data_dir, info.id) {
                    ModelStatus::Downloaded => "downloaded",
                    ModelStatus::NotDownloaded => "not_downloaded",
                };
                ModelStatusDto {
                    id: info.id.to_string(),
                    display_name: info.display_name.to_string(),
                    kind: info.kind,
                    size_bytes: info.size_bytes,
                    state: state.to_string(),
                    received: None,
                    total: None,
                }
            }
        })
        .collect())
}

#[tauri::command]
pub fn download_model(
    app: AppHandle,
    state: tauri::State<crate::AppState>,
    downloads: tauri::State<Downloads>,
    id: String,
) -> Result<(), String> {
    let mut info = find(&id).ok_or_else(|| format!("未知模型: {id}"))?.clone();
    // 下载源改写:在**发起下载的这一刻**读取当前配置改写 URL,
    // 只影响本次新发起的下载——切换下载源不会追溯性地影响已在下载中的任务
    // (见 `rewrite_url` 顶部文档"调用时机"一节)。
    let (source, mirror_prefix, punctuation_mode) = {
        let cfg = state.config.read().unwrap();
        (
            cfg.download_source.clone(),
            cfg.download_mirror_prefix.clone(),
            cfg.asr_common.punctuation_mode.clone(),
        )
    };
    info.urls = info
        .urls
        .iter()
        .map(|u| rewrite_url(u, &source, &mirror_prefix))
        .collect();
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let sink: Arc<dyn ProgressSink> = Arc::new(TauriProgressSink(app.clone()));
    start_download(&downloads, data_dir.clone(), info.clone(), sink)?;

    // 离线本地模型(SenseVoice/FunASR/Qwen3)依赖 silero-vad 做语义分段:首次
    // 下载任一离线模型时附带把 VAD 组件拉齐(若缺失)。Zipformer 是流式模型、
    // 用自带 endpoint 判停,不需要 VAD,故不触发。best-effort:失败只记录,
    // 不影响主模型下载(离线引擎缺 VAD 会退化为整段解码)。
    if matches!(
        info.kind,
        ModelKind::SenseVoice | ModelKind::FunasrNano | ModelKind::Qwen3Asr
    ) {
        let vad_url = rewrite_url(SILERO_VAD_URL, &source, &mirror_prefix);
        let vad_sink: Arc<dyn ProgressSink> = Arc::new(TauriProgressSink(app.clone()));
        let vad_data_dir = data_dir.clone();
        tauri::async_runtime::spawn(async move {
            if let Err(e) = ensure_vad_from(&vad_data_dir, &vad_url, Some(vad_sink)).await {
                log::warn!(
                    "[classmemo] silero-vad 附带下载失败(离线本地模型将退化为整段解码): {e}"
                );
            }
        });
    }

    // 无内置标点的本地模型(SenseVoice/Zipformer/ZipformerZh,见
    // `ModelKind::has_builtin_punctuation`)输出没有标点:首次下载这类模型时,
    // 同上面的 VAD 一样附带把标点恢复模型拉齐(若缺失)——两者是同一种
    // "主模型需要的基础能力,按需自动补齐,用户无需单独点下载"的语义,只是
    // 触发条件按能力而非引擎种类划分:SenseVoice 会同时触发 VAD 与标点,
    // Zipformer/ZipformerZh 只触发标点,FunASR/Qwen3 只触发 VAD。
    // best-effort:失败只记录,不影响主模型下载(缺标点模型时识别结果保持
    // 无标点,不阻塞识别)。仅在「标点符号」开关未关闭(punctuation_mode != "off")
    // 时才附带下载——关闭标点时不拉这个 ~20MB 模型。
    if !info.kind.has_builtin_punctuation() && punctuation_mode != "off" {
        let punct_url = rewrite_url(PUNCT_MODEL_URL, &source, &mirror_prefix);
        let punct_sink: Arc<dyn ProgressSink> = Arc::new(TauriProgressSink(app));
        tauri::async_runtime::spawn(async move {
            if let Err(e) = ensure_punct_model_from(&data_dir, &punct_url, Some(punct_sink)).await
            {
                log::warn!("[classmemo] 标点模型附带下载失败(将保持无标点输出): {e}");
            }
        });
    }
    Ok(())
}

/// 单独重试 silero-vad 下载(设置页「VAD 断句组件下载失败」通知的重试按钮)。
/// 与 [`download_model`] 内联触发的附带下载走同一个 [`ensure_vad_from`](按当前
/// 「模型下载源」改写地址后传入),但不挂在任何主模型下载上——此时用户往往
/// 已经下载完主模型、只是这 ~2MB 的 VAD 失败了,
/// 重新调用 `download_model(主模型 id)` 会被 `validate_download_start` 拒绝
/// (`已下载` / `正在下载中`),故需要这个不依赖主模型状态的独立入口。
/// best-effort,同 `download_model`:失败只经 `model:download-error`(
/// `model_id = "silero-vad"`)上报,不影响已下载的本地引擎继续退化为整段解码。
#[tauri::command]
pub fn retry_vad_download(
    app: AppHandle,
    state: tauri::State<crate::AppState>,
) -> Result<(), String> {
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    // 同 `download_model`:发起重试的这一刻按当前下载源改写 URL。
    let vad_url = {
        let cfg = state.config.read().unwrap();
        rewrite_url(
            SILERO_VAD_URL,
            &cfg.download_source,
            &cfg.download_mirror_prefix,
        )
    };
    let sink: Arc<dyn ProgressSink> = Arc::new(TauriProgressSink(app));
    tauri::async_runtime::spawn(async move {
        if let Err(e) = ensure_vad_from(&data_dir, &vad_url, Some(sink)).await {
            log::warn!("[classmemo] silero-vad 重试下载失败: {e}");
        }
    });
    Ok(())
}

/// silero-vad 的磁盘状态 DTO。同 [`PunctModelStatusDto`]:不含"下载中",
/// 前端靠监听下载进度/完成/失败事件自行维护这一临时态。
#[derive(Debug, Clone, Serialize)]
pub struct VadModelStatusDto {
    /// `"not_downloaded"` | `"downloaded"`。
    pub state: String,
    /// 近似体积(字节),即 [`SILERO_VAD_SIZE_BYTES`]——供下载卡片展示预估
    /// 大小,与 [`PunctModelStatusDto::size_bytes`] 同用途。
    pub size_bytes: u64,
}

/// 查询 silero-vad 是否已下载(设置页"基础模型"分组下 VAD 卡片用来渲染
/// 初始状态/应用重启后的状态,同 [`get_punct_model_status`])。
#[tauri::command]
pub fn get_vad_model_status(app: AppHandle) -> Result<VadModelStatusDto, String> {
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let state = match vad_model_status(&data_dir) {
        ModelStatus::Downloaded => "downloaded",
        ModelStatus::NotDownloaded => "not_downloaded",
    };
    Ok(VadModelStatusDto {
        state: state.to_string(),
        size_bytes: SILERO_VAD_SIZE_BYTES,
    })
}

/// 删除已下载的 silero-vad(设置页"基础模型"分组下 VAD 卡片的删除按钮)。同
/// [`delete_punct_model`]:VAD 不进 [`registry`]、不是可选中的识别引擎,也不进
/// `Downloads` 下载中表,故无需 [`validate_delete`] 的"当前引擎"/"下载中"校验
/// ——前端只在 `state == "downloaded"` 时才渲染删除按钮。幂等:目录本就不存在
/// 也返回 `Ok`。删除后依赖 VAD 分段的离线本地引擎(SenseVoice/FunASR/Qwen3)
/// 会退化为整段解码,直到下次下载主模型或点"重新下载"补齐。
#[tauri::command]
pub fn delete_vad_model(app: AppHandle) -> Result<(), String> {
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let dir = model_dir(&data_dir, SILERO_VAD_ID);
    if dir.exists() {
        std::fs::remove_dir_all(&dir).map_err(|e| format!("删除 VAD 模型失败: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
pub async fn cancel_download(
    downloads: tauri::State<'_, Downloads>,
    id: String,
) -> Result<(), String> {
    cancel_download_inner(&downloads, &id).await
}

/// 标点模型的磁盘状态 DTO。不含"下载中"——见 [`get_punct_model_status`]
/// 文档,前端靠监听下载进度/完成/失败事件自行维护这一临时态。
#[derive(Debug, Clone, Serialize)]
pub struct PunctModelStatusDto {
    /// `"not_downloaded"` | `"downloaded"`。
    pub state: String,
    /// 解压后近似体积(字节),即 [`PUNCT_MODEL_SIZE_BYTES`]——供下载卡片
    /// 展示预估大小,与 [`ModelStatusDto::size_bytes`] 同用途。
    pub size_bytes: u64,
}

/// 查询标点模型是否已下载(设置页「标点恢复」下载卡片用来渲染初始状态/
/// 应用重启后的状态)。
#[tauri::command]
pub fn get_punct_model_status(app: AppHandle) -> Result<PunctModelStatusDto, String> {
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let state = match punct_model_status(&data_dir) {
        ModelStatus::Downloaded => "downloaded",
        ModelStatus::NotDownloaded => "not_downloaded",
    };
    Ok(PunctModelStatusDto {
        state: state.to_string(),
        size_bytes: PUNCT_MODEL_SIZE_BYTES,
    })
}

/// 触发标点模型下载(设置页「标点恢复」下载卡片的下载按钮)。同
/// [`retry_vad_download`]:按当前「模型下载源」设置改写 [`PUNCT_MODEL_URL`]
/// 后调用 [`ensure_punct_model_from`],best-effort——失败只经
/// `model:download-error`(`model_id = PUNCT_MODEL_ID`)上报,不返回 Err
/// 阻塞调用方(下载在后台 task 里跑,本 command 本身总是立即 `Ok`)。
#[tauri::command]
pub fn download_punct_model(
    app: AppHandle,
    state: tauri::State<crate::AppState>,
) -> Result<(), String> {
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let url = {
        let cfg = state.config.read().unwrap();
        rewrite_url(
            PUNCT_MODEL_URL,
            &cfg.download_source,
            &cfg.download_mirror_prefix,
        )
    };
    let sink: Arc<dyn ProgressSink> = Arc::new(TauriProgressSink(app));
    tauri::async_runtime::spawn(async move {
        if let Err(e) = ensure_punct_model_from(&data_dir, &url, Some(sink)).await {
            log::warn!("[classmemo] 标点模型下载失败: {e}");
        }
    });
    Ok(())
}

#[tauri::command]
pub fn delete_model(
    app: AppHandle,
    state: tauri::State<crate::AppState>,
    downloads: tauri::State<Downloads>,
    id: String,
) -> Result<(), String> {
    let info = find(&id).ok_or_else(|| format!("未知模型: {id}"))?;
    let downloading = downloads.0.lock().unwrap().contains_key(&id);
    {
        let cfg = state.config.read().unwrap();
        validate_delete(&id, &cfg.asr_engine, downloading)?;
    }
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let dir = model_dir(&data_dir, info.id);
    if dir.exists() {
        std::fs::remove_dir_all(&dir).map_err(|e| format!("删除模型失败: {e}"))?;
    }
    // 级联清理该模型的下载残留(尽力而为):.part(含"已损坏且长度等于
    // 全长、416 直解压反复失败"的僵死件)与 .tmp。此刻没有 in-flight 下载
    // (上面已校验拒绝),不存在与下载任务抢文件的竞态。
    let _ = std::fs::remove_file(part_path(&data_dir, info.id));
    let _ = std::fs::remove_dir_all(tmp_dir_path(&data_dir, info.id));
    Ok(())
}

/// 删除已下载的标点模型(设置页「标点恢复」下载卡片的删除按钮)。同
/// [`delete_model`],但标点模型不进 [`registry`]、不是可选中的识别引擎,
/// 也不进 `Downloads` 下载中表(`download_punct_model` 走独立的一次性
/// spawn,不注册进那张表),故无需 [`validate_delete`] 的"当前引擎"/"下载中"
/// 校验——前端只在 `state == "downloaded"` 时才渲染删除按钮,天然避开了跟
/// 下载中任务抢文件的竞态。幂等:目录本就不存在也返回 `Ok`。
#[tauri::command]
pub fn delete_punct_model(app: AppHandle) -> Result<(), String> {
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let dir = punct_model_dir(&data_dir);
    if dir.exists() {
        std::fs::remove_dir_all(&dir).map_err(|e| format!("删除标点模型失败: {e}"))?;
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// 解压辅助。
// ---------------------------------------------------------------------------

/// 解压归档到 `dest`。从磁盘上的 `.part` 文件读(`std::fs::File`),
/// 而不是先整体读进内存。
fn unpack_archive(archive_path: &Path, dest: &Path, kind: ArchiveKind) -> std::io::Result<()> {
    let file = std::fs::File::open(archive_path)?;
    match kind {
        ArchiveKind::TarBz2 => {
            let decoder = bzip2::read::BzDecoder::new(file);
            let mut archive = tar::Archive::new(decoder);
            archive.unpack(dest)
        }
    }
}

/// 若解压出的目录里只有单独一层子目录,把其内容提上来展平。
fn flatten_single_subdir(dir: &Path) {
    let entries: Vec<_> = std::fs::read_dir(dir)
        .ok()
        .map(|rd| rd.filter_map(|e| e.ok()).collect())
        .unwrap_or_default();

    if entries.len() == 1 && entries[0].path().is_dir() {
        let subdir = &entries[0].path();
        if let Ok(sub_entries) = std::fs::read_dir(subdir) {
            for entry in sub_entries.filter_map(|e| e.ok()) {
                let dest = dir.join(entry.file_name());
                let _ = std::fs::rename(entry.path(), dest);
            }
        }
        let _ = std::fs::remove_dir(subdir);
    }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    // ── 注册表:纯函数 ──────────────────────────────────────────────────

    #[test]
    fn registry_has_exactly_five_models() {
        assert_eq!(registry().len(), 5);
        let kinds: Vec<ModelKind> = registry().iter().map(|m| m.kind).collect();
        assert!(kinds.contains(&ModelKind::SenseVoice));
        assert!(kinds.contains(&ModelKind::Zipformer));
        assert!(kinds.contains(&ModelKind::ZipformerZh));
        assert!(kinds.contains(&ModelKind::FunasrNano));
        assert!(kinds.contains(&ModelKind::Qwen3Asr));
    }

    #[test]
    fn has_builtin_punctuation_matches_expected_kinds() {
        // FunASR-Nano/Qwen3-ASR 走 LLM 解码,输出自带标点;其余三个纯转写
        // 模型(SenseVoice/Zipformer/ZipformerZh)输出无标点,需要标点模型
        // 补一遍(见 `ModelKind::has_builtin_punctuation` 文档)。
        assert!(!ModelKind::SenseVoice.has_builtin_punctuation());
        assert!(!ModelKind::Zipformer.has_builtin_punctuation());
        assert!(!ModelKind::ZipformerZh.has_builtin_punctuation());
        assert!(ModelKind::FunasrNano.has_builtin_punctuation());
        assert!(ModelKind::Qwen3Asr.has_builtin_punctuation());
    }

    // ── rewrite_url(模型下载源) ─────────────────────────────────────────

    #[test]
    fn rewrite_url_official_is_passthrough() {
        let url = "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/x.tar.bz2";
        assert_eq!(rewrite_url(url, config::DOWNLOAD_SOURCE_OFFICIAL, ""), url);
        // 未知 source 同样原样直连,不会悄悄表现成某种镜像。
        assert_eq!(rewrite_url(url, "bogus", ""), url);
        assert_eq!(rewrite_url(url, "", ""), url);
    }

    #[test]
    fn rewrite_url_mirror_maps_huggingface_host_preserving_path() {
        let url = "https://huggingface.co/some-org/some-model/resolve/main/model.onnx";
        assert_eq!(
            rewrite_url(url, config::DOWNLOAD_SOURCE_MIRROR, ""),
            "https://hf-mirror.com/some-org/some-model/resolve/main/model.onnx"
        );
    }

    #[test]
    fn rewrite_url_mirror_maps_github_release_with_proxy_prefix() {
        let url =
            "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx";
        assert_eq!(
            rewrite_url(url, config::DOWNLOAD_SOURCE_MIRROR, ""),
            format!("https://gh-proxy.com/{url}")
        );
    }

    #[test]
    fn rewrite_url_mirror_leaves_unrecognized_hosts_untouched() {
        // 映射表没把握覆盖的服务:原样返回,不瞎猜一个可能不存在的镜像域名。
        let url = "https://example.com/some/asset.bin";
        assert_eq!(rewrite_url(url, config::DOWNLOAD_SOURCE_MIRROR, ""), url);
    }

    #[test]
    fn rewrite_url_custom_prefixes_full_original_url() {
        let url = "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/x.tar.bz2";
        assert_eq!(
            rewrite_url(
                url,
                config::DOWNLOAD_SOURCE_CUSTOM,
                "https://my-proxy.example/"
            ),
            format!("https://my-proxy.example/{url}")
        );
        // 自定义前缀同样适用于任意 host(不像 mirror 分支挑 host)。
        let hf_url = "https://huggingface.co/some-org/some-model/resolve/main/model.onnx";
        assert_eq!(
            rewrite_url(
                hf_url,
                config::DOWNLOAD_SOURCE_CUSTOM,
                "https://my-proxy.example/"
            ),
            format!("https://my-proxy.example/{hf_url}")
        );
        // 空前缀:等价"custom 选了但没填",拼出原 URL 本身,不 panic、不报错。
        assert_eq!(rewrite_url(url, config::DOWNLOAD_SOURCE_CUSTOM, ""), url);
    }

    #[test]
    fn rewrite_url_mirror_covers_all_registry_urls_and_vad() {
        // 四模型 + VAD 当前全部是 GitHub release 资产(见 build_registry/
        // SILERO_VAD_URL 顶部注释),mirror 模式下都应该走 gh-proxy 前缀。
        let mut urls: Vec<&str> = registry()
            .iter()
            .flat_map(|m| m.urls.iter())
            .map(String::as_str)
            .collect();
        urls.push(SILERO_VAD_URL);
        for url in urls {
            let rewritten = rewrite_url(url, config::DOWNLOAD_SOURCE_MIRROR, "");
            assert_eq!(rewritten, format!("https://gh-proxy.com/{url}"), "{url}");
        }
    }

    #[tokio::test]
    async fn ensure_vad_is_idempotent_when_present() {
        // VAD 已就位 → 幂等:不触网、直接 Ok、文件内容不变。
        let dir = tempfile::tempdir().unwrap();
        let app_data = dir.path();
        let vad = vad_model_path(app_data);
        std::fs::create_dir_all(vad.parent().unwrap()).unwrap();
        std::fs::write(&vad, b"fake-vad").unwrap();
        ensure_vad(app_data, None).await.unwrap();
        assert_eq!(std::fs::read(&vad).unwrap(), b"fake-vad");
    }

    #[test]
    fn vad_model_status_not_downloaded_when_missing() {
        let tmp = tempfile::tempdir().unwrap();
        assert_eq!(vad_model_status(tmp.path()), ModelStatus::NotDownloaded);
    }

    #[test]
    fn vad_model_status_downloaded_when_file_present() {
        let tmp = tempfile::tempdir().unwrap();
        let path = vad_model_path(tmp.path());
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, b"fake-vad").unwrap();
        assert_eq!(vad_model_status(tmp.path()), ModelStatus::Downloaded);
    }

    #[test]
    fn vad_part_names_are_unique_per_invocation() {
        // 并发安全的根基:每次调用得到不同的临时文件名(pid + 进程内递增序号),
        // 两路并发 ensure_vad 各写各的文件,不再互相截断(详见函数文档)。
        let a = unique_vad_part_name();
        let b = unique_vad_part_name();
        assert_ne!(a, b);
        let prefix = format!("{SILERO_VAD_FILE}.part-{}-", std::process::id());
        assert!(a.starts_with(&prefix), "{a}");
        assert!(b.starts_with(&prefix), "{b}");
    }

    #[test]
    fn cleanup_orphan_vad_temp_files_removes_only_vad_part_pattern() {
        let dir = tempfile::tempdir().unwrap();
        let app_data = dir.path();
        let vad_dir = model_dir(app_data, SILERO_VAD_ID);
        std::fs::create_dir_all(&vad_dir).unwrap();
        // 两个孤儿唯一临时文件(不同 pid/seq,模拟两次被强杀的运行)。
        std::fs::write(vad_dir.join(format!("{SILERO_VAD_FILE}.part-111-0")), b"x").unwrap();
        std::fs::write(vad_dir.join(format!("{SILERO_VAD_FILE}.part-222-3")), b"x").unwrap();
        // 已就位的正式 VAD 文件——不该被误删。
        std::fs::write(vad_dir.join(SILERO_VAD_FILE), b"real-vad").unwrap();
        // 主模型可续传的 .part / .tmp,挂在 models_root 下(层级不同),必须
        // 完全不受影响。
        std::fs::write(models_root(app_data).join("some-id.part"), b"y").unwrap();
        std::fs::create_dir_all(models_root(app_data).join("some-id.tmp")).unwrap();

        cleanup_orphan_vad_temp_files(app_data);

        let remaining: Vec<String> = std::fs::read_dir(&vad_dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(remaining, vec![SILERO_VAD_FILE.to_string()]);
        assert!(models_root(app_data).join("some-id.part").exists());
        assert!(models_root(app_data).join("some-id.tmp").exists());
    }

    #[test]
    fn cleanup_orphan_vad_temp_files_missing_dir_is_noop() {
        let dir = tempfile::tempdir().unwrap();
        // silero-vad 子目录压根不存在(从未下载过)——不该 panic。
        cleanup_orphan_vad_temp_files(dir.path());
    }

    #[tokio::test]
    async fn ensure_vad_when_already_present_emits_done() {
        // 幂等早退也要发 done:并发场景下另一路可能刚把文件就位,而 UI 还停在
        // 「正在附带下载…」,不发 done 它永远解除不了。不触网(文件已存在)。
        let dir = tempfile::tempdir().unwrap();
        let app_data = dir.path();
        let vad = vad_model_path(app_data);
        std::fs::create_dir_all(vad.parent().unwrap()).unwrap();
        std::fs::write(&vad, b"fake-vad").unwrap();
        let sink = Arc::new(RecordingSink::default());
        ensure_vad(app_data, Some(sink.clone() as Arc<dyn ProgressSink>))
            .await
            .unwrap();
        let events = sink.0.lock().unwrap();
        assert!(matches!(events.as_slice(), [Event::Done]), "{events:?}");
    }

    #[tokio::test]
    async fn concurrent_ensure_vad_is_corruption_free() {
        // 「重试」按钮(retry_vad_download)+ 另一离线模型的附带下载可能同时
        // 触发 ensure_vad。两路各从自己的桩下载(分块 + 每块延时,保证时间上
        // 重叠),写同一个 app_data:唯一临时名保证互不截断,最终文件必须
        // 逐字节完整;双方都以 done 收尾、零 error;临时文件不残留(先到方被
        // rename 消耗,后到方 rename 覆盖先到方,内容相同,last-writer-wins)。
        let body = incompressible_payload(64 * 1024);
        let s1 = stub_server::spawn(body.clone(), Some(Duration::from_millis(3)), None, false);
        let s2 = stub_server::spawn(body.clone(), Some(Duration::from_millis(3)), None, false);
        let dir = tempfile::tempdir().unwrap();
        let app_data = dir.path();
        let url1 = format!("http://127.0.0.1:{}/vad.onnx", s1.port);
        let url2 = format!("http://127.0.0.1:{}/vad.onnx", s2.port);
        let sink1 = Arc::new(RecordingSink::default());
        let sink2 = Arc::new(RecordingSink::default());
        let (r1, r2) = tokio::join!(
            ensure_vad_from(
                app_data,
                &url1,
                Some(sink1.clone() as Arc<dyn ProgressSink>)
            ),
            ensure_vad_from(
                app_data,
                &url2,
                Some(sink2.clone() as Arc<dyn ProgressSink>)
            ),
        );
        r1.unwrap();
        r2.unwrap();
        assert_eq!(std::fs::read(vad_model_path(app_data)).unwrap(), body);
        for sink in [&sink1, &sink2] {
            let events = sink.0.lock().unwrap();
            assert!(matches!(events.last(), Some(Event::Done)), "{events:?}");
            assert!(
                !events.iter().any(|e| matches!(e, Event::Error(_))),
                "{events:?}"
            );
        }
        let leftovers: Vec<String> = std::fs::read_dir(model_dir(app_data, SILERO_VAD_ID))
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .filter(|n| n != SILERO_VAD_FILE)
            .collect();
        assert!(leftovers.is_empty(), "{leftovers:?}");
    }

    #[tokio::test]
    async fn ensure_vad_failure_cleans_up_temp_and_reports_error() {
        // 传输中途断连 → Err:本次调用的唯一临时文件被清掉(不残留半成品),
        // error 经 sink 上报,最终文件不存在(保持可重试)。
        let body = incompressible_payload(64 * 1024);
        let server = stub_server::spawn(body, None, Some(1024), false);
        let dir = tempfile::tempdir().unwrap();
        let app_data = dir.path();
        let url = format!("http://127.0.0.1:{}/vad.onnx", server.port);
        let sink = Arc::new(RecordingSink::default());
        let err = ensure_vad_from(app_data, &url, Some(sink.clone() as Arc<dyn ProgressSink>))
            .await
            .unwrap_err();
        assert!(err.contains("VAD"), "{err}");
        assert!(!vad_model_path(app_data).exists());
        let leftovers: Vec<String> = std::fs::read_dir(model_dir(app_data, SILERO_VAD_ID))
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert!(leftovers.is_empty(), "{leftovers:?}");
        let events = sink.0.lock().unwrap();
        assert!(matches!(events.last(), Some(Event::Error(_))), "{events:?}");
    }

    // ── 标点模型:磁盘状态 ──────────────────────────────────────────────

    #[test]
    fn punct_model_status_not_downloaded_when_missing() {
        let tmp = tempfile::tempdir().unwrap();
        assert_eq!(punct_model_status(tmp.path()), ModelStatus::NotDownloaded);
    }

    #[test]
    fn punct_model_status_downloaded_when_file_present() {
        let tmp = tempfile::tempdir().unwrap();
        let path = punct_model_path(tmp.path());
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, b"fake-punct-model").unwrap();
        assert_eq!(punct_model_status(tmp.path()), ModelStatus::Downloaded);
    }

    #[test]
    fn punct_part_names_are_unique_per_invocation() {
        let a = unique_punct_part_name();
        let b = unique_punct_part_name();
        assert_ne!(a, b);
        let prefix = format!("{PUNCT_MODEL_ID}.tar.bz2.part-{}-", std::process::id());
        assert!(a.starts_with(&prefix), "{a}");
        assert!(b.starts_with(&prefix), "{b}");
    }

    // ── ensure_punct_model:本地 HTTP 桩集成测试 ─────────────────────────

    #[tokio::test]
    async fn ensure_punct_model_is_idempotent_when_present() {
        // 已就位 → 幂等:不触网、直接 Ok、文件内容不变。
        let dir = tempfile::tempdir().unwrap();
        let app_data = dir.path();
        let path = punct_model_path(app_data);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, b"fake-punct-model").unwrap();
        ensure_punct_model(app_data, None).await.unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"fake-punct-model");
    }

    #[tokio::test]
    async fn ensure_punct_model_when_already_present_emits_done() {
        let dir = tempfile::tempdir().unwrap();
        let app_data = dir.path();
        let path = punct_model_path(app_data);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, b"fake-punct-model").unwrap();
        let sink = Arc::new(RecordingSink::default());
        ensure_punct_model(app_data, Some(sink.clone() as Arc<dyn ProgressSink>))
            .await
            .unwrap();
        let events = sink.0.lock().unwrap();
        assert!(matches!(events.as_slice(), [Event::Done]), "{events:?}");
    }

    #[tokio::test]
    async fn ensure_punct_model_downloads_and_unpacks_archive() {
        // 归档形状同真实发布物:单层子目录(`flatten_single_subdir` 应把它
        // 展平)套一个模型文件。
        let archive = make_tar_bz2(&[(
            "sherpa-onnx-punct-ct-transformer-zh-en-vocab272727-2024-04-12/model.int8.onnx",
            b"fake-punct-weights",
        )]);
        let server = stub_server::spawn(archive, None, None, false);
        let dir = tempfile::tempdir().unwrap();
        let app_data = dir.path();
        let url = format!("http://127.0.0.1:{}/punct.tar.bz2", server.port);
        let sink = Arc::new(RecordingSink::default());
        ensure_punct_model_from(app_data, &url, Some(sink.clone() as Arc<dyn ProgressSink>))
            .await
            .unwrap();

        assert_eq!(
            std::fs::read(punct_model_path(app_data)).unwrap(),
            b"fake-punct-weights"
        );
        // 唯一临时归档文件与解压用的 .tmp 目录均不残留。
        let leftovers: Vec<String> = std::fs::read_dir(models_root(app_data))
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .filter(|n| n != PUNCT_MODEL_ID)
            .collect();
        assert!(leftovers.is_empty(), "{leftovers:?}");

        let events = sink.0.lock().unwrap();
        assert!(matches!(events.last(), Some(Event::Done)), "{events:?}");
        assert!(!events.iter().any(|e| matches!(e, Event::Error(_))));
    }

    #[tokio::test]
    async fn ensure_punct_model_failure_cleans_up_temp_and_reports_error() {
        let body = incompressible_payload(64 * 1024);
        let server = stub_server::spawn(body, None, Some(1024), false);
        let dir = tempfile::tempdir().unwrap();
        let app_data = dir.path();
        let url = format!("http://127.0.0.1:{}/punct.tar.bz2", server.port);
        let sink = Arc::new(RecordingSink::default());
        let err = ensure_punct_model_from(app_data, &url, Some(sink.clone() as Arc<dyn ProgressSink>))
            .await
            .unwrap_err();
        assert!(err.contains("标点模型"), "{err}");
        assert!(!punct_model_path(app_data).exists());
        let leftovers: Vec<String> = std::fs::read_dir(models_root(app_data))
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert!(leftovers.is_empty(), "{leftovers:?}");
        let events = sink.0.lock().unwrap();
        assert!(matches!(events.last(), Some(Event::Error(_))), "{events:?}");
    }

    #[test]
    fn find_unknown_id_returns_none() {
        assert!(find("does-not-exist").is_none());
    }

    #[test]
    fn find_known_id_returns_matching_entry() {
        let info = find("sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8").unwrap();
        assert_eq!(info.kind, ModelKind::SenseVoice);
        assert_eq!(info.size_bytes, 158 * MB);
        assert_eq!(info.archive, ArchiveKind::TarBz2);
        assert!(info.urls[0].ends_with(".tar.bz2"));
    }

    #[test]
    fn model_dir_layout_is_app_data_models_id() {
        let root = Path::new("/tmp/app-data");
        assert_eq!(
            model_dir(root, "some-id"),
            PathBuf::from("/tmp/app-data/models/some-id")
        );
    }

    #[test]
    fn status_not_downloaded_when_dir_missing() {
        let tmp = tempfile::tempdir().unwrap();
        assert_eq!(
            status(tmp.path(), "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8"),
            ModelStatus::NotDownloaded
        );
    }

    #[test]
    fn status_not_downloaded_for_unknown_id() {
        let tmp = tempfile::tempdir().unwrap();
        assert_eq!(status(tmp.path(), "nope"), ModelStatus::NotDownloaded);
    }

    #[test]
    fn status_not_downloaded_when_partially_present() {
        let tmp = tempfile::tempdir().unwrap();
        let id = "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8";
        let dir = model_dir(tmp.path(), id);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("model.int8.onnx"), b"x").unwrap();
        // 缺 tokens.txt。
        assert_eq!(status(tmp.path(), id), ModelStatus::NotDownloaded);
    }

    #[test]
    fn status_downloaded_when_all_expected_files_present() {
        let tmp = tempfile::tempdir().unwrap();
        let id = "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8";
        let dir = model_dir(tmp.path(), id);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("model.int8.onnx"), b"x").unwrap();
        std::fs::write(dir.join("tokens.txt"), b"x").unwrap();
        assert_eq!(status(tmp.path(), id), ModelStatus::Downloaded);
    }

    #[test]
    fn status_downloaded_supports_directory_shaped_expected_entries() {
        // FunASR-Nano 的 "tokenizer" 期望条目是目录("Qwen3-0.6B"),不是文件。
        let tmp = tempfile::tempdir().unwrap();
        let id = "sherpa-onnx-funasr-nano-zh-en-ja-int8";
        let dir = model_dir(tmp.path(), id);
        std::fs::create_dir_all(dir.join("Qwen3-0.6B")).unwrap();
        std::fs::write(dir.join("encoder_adaptor.int8.onnx"), b"x").unwrap();
        std::fs::write(dir.join("llm.int8.onnx"), b"x").unwrap();
        std::fs::write(dir.join("embedding.int8.onnx"), b"x").unwrap();
        assert_eq!(status(tmp.path(), id), ModelStatus::Downloaded);
    }

    // ── Command 校验:纯函数 ────────────────────────────────────────────

    #[test]
    fn validate_download_start_rejects_already_downloading() {
        let err = validate_download_start("id", true, ModelStatus::NotDownloaded).unwrap_err();
        assert!(err.contains("正在下载中"));
    }

    #[test]
    fn validate_download_start_rejects_already_downloaded() {
        let err = validate_download_start("id", false, ModelStatus::Downloaded).unwrap_err();
        assert!(err.contains("已下载"));
    }

    #[test]
    fn validate_download_start_allows_fresh_download() {
        assert!(validate_download_start("id", false, ModelStatus::NotDownloaded).is_ok());
    }

    #[test]
    fn validate_delete_rejects_active_engine() {
        let err = validate_delete("sense-voice", "sense-voice", false).unwrap_err();
        assert!(err.contains("正在被当前"));
    }

    #[test]
    fn validate_delete_rejects_in_flight_download() {
        let err = validate_delete("sense-voice", "doubao", true).unwrap_err();
        assert!(err.contains("请先取消下载"));
    }

    #[test]
    fn validate_delete_allows_inactive_model() {
        assert!(validate_delete("sense-voice", "doubao", false).is_ok());
    }

    // ── 下载表:generation 守卫 ─────────────────────────────────────────

    #[test]
    fn release_download_only_removes_own_generation() {
        let downloads = Downloads::default();
        downloads.0.lock().unwrap().insert(
            "m".to_string(),
            DownloadHandle {
                join: None,
                cancel: CancellationToken::new(),
                finished: CancellationToken::new(),
                progress: Arc::new(DownloadProgress::default()),
                generation: 7,
            },
        );

        // 陈旧 generation(6,模拟一个迟到的旧任务收尾)不许摘别人的活句柄。
        release_download(&downloads, "m", 6);
        assert!(downloads.0.lock().unwrap().contains_key("m"));

        // 自己的 generation 才能摘。
        release_download(&downloads, "m", 7);
        assert!(!downloads.0.lock().unwrap().contains_key("m"));
    }

    // ── flatten_single_subdir ───────────────────────────────────────────

    #[test]
    fn flatten_single_subdir_lifts_nested_contents() {
        let tmp = tempfile::tempdir().unwrap();
        let nested = tmp.path().join("only-child");
        std::fs::create_dir_all(&nested).unwrap();
        std::fs::write(nested.join("a.txt"), b"hi").unwrap();
        flatten_single_subdir(tmp.path());
        assert!(tmp.path().join("a.txt").exists());
        assert!(!nested.exists());
    }

    #[test]
    fn flatten_single_subdir_noop_when_multiple_entries() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("a.txt"), b"hi").unwrap();
        std::fs::create_dir_all(tmp.path().join("dir")).unwrap();
        flatten_single_subdir(tmp.path());
        assert!(tmp.path().join("a.txt").exists());
        assert!(tmp.path().join("dir").exists());
    }

    // ── 下载器:本地 HTTP 桩集成测试 ──────────────────────────────────

    /// 极简单线程 HTTP/1.1 桩,只服务一个固定 body;可选按小块 + 延时写出
    /// 来模拟慢速下载(测试进度节流/取消需要能在传输中途插手);可选提前
    /// 掐断连接来模拟网络中断(测试断点续传);可选对 Range 请求一律回 416
    /// (模拟 `.part` 已完整时续传起点越过文件末尾)。
    mod stub_server {
        use std::io::{Read, Write};
        use std::net::TcpListener;
        use std::sync::{Arc, Mutex};
        use std::time::Duration;

        pub struct StubServer {
            pub port: u16,
            /// 若客户端发了 `Range` 头,记录其 `bytes=` 之后的起始偏移。
            pub last_range_start: Arc<Mutex<Option<u64>>>,
        }

        /// `truncate_at`:若干时提前只写这么多字节就断连(模拟网络中断);
        /// `reject_range`:对带 Range 头的请求一律回 416(空 body)。
        pub fn spawn(
            body: Vec<u8>,
            chunk_delay: Option<Duration>,
            truncate_at: Option<usize>,
            reject_range: bool,
        ) -> StubServer {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let port = listener.local_addr().unwrap().port();
            let last_range_start = Arc::new(Mutex::new(None));
            let last_range_start2 = last_range_start.clone();
            std::thread::spawn(move || {
                // 最多服务 2 次请求(足够覆盖"首次 + 续传重试"这一场景),
                // 之后线程自然退出,不无限占用。
                for _ in 0..2 {
                    let Ok((mut stream, _)) = listener.accept() else {
                        break;
                    };
                    let range_start = read_range_start(&mut stream);
                    *last_range_start2.lock().unwrap() = range_start;
                    write_response(
                        &mut stream,
                        &body,
                        range_start,
                        chunk_delay,
                        truncate_at,
                        reject_range,
                    );
                }
            });
            StubServer {
                port,
                last_range_start,
            }
        }

        fn read_range_start(stream: &mut std::net::TcpStream) -> Option<u64> {
            let mut buf = Vec::new();
            let mut chunk = [0u8; 1024];
            for _ in 0..64 {
                let n = stream.read(&mut chunk).unwrap_or(0);
                if n == 0 {
                    break;
                }
                buf.extend_from_slice(&chunk[..n]);
                if buf.windows(4).any(|w| w == b"\r\n\r\n") {
                    break;
                }
            }
            let text = String::from_utf8_lossy(&buf);
            text.lines().find_map(|l| {
                let l = l.trim();
                let rest = l
                    .strip_prefix("Range:")
                    .or_else(|| l.strip_prefix("range:"))?;
                let rest = rest.trim();
                let rest = rest.strip_prefix("bytes=")?;
                let start = rest.split('-').next()?;
                start.parse::<u64>().ok()
            })
        }

        fn write_response(
            stream: &mut std::net::TcpStream,
            body: &[u8],
            range_start: Option<u64>,
            chunk_delay: Option<Duration>,
            truncate_at: Option<usize>,
            reject_range: bool,
        ) {
            if range_start.is_some() && reject_range {
                let header = "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                let _ = stream.write_all(header.as_bytes());
                return;
            }
            let (status_line, payload): (&str, &[u8]) = match range_start {
                Some(start) => {
                    let start = (start as usize).min(body.len());
                    ("206 Partial Content", &body[start..])
                }
                None => ("200 OK", body),
            };
            let header = format!(
                "HTTP/1.1 {status_line}\r\nContent-Length: {}\r\nAccept-Ranges: bytes\r\nConnection: close\r\n\r\n",
                payload.len()
            );
            if stream.write_all(header.as_bytes()).is_err() {
                return;
            }
            let to_send: &[u8] = match truncate_at {
                Some(n) if n < payload.len() => &payload[..n],
                _ => payload,
            };
            match chunk_delay {
                None => {
                    let _ = stream.write_all(to_send);
                }
                Some(d) => {
                    for chunk in to_send.chunks(4096) {
                        if stream.write_all(chunk).is_err() {
                            return;
                        }
                        let _ = stream.flush();
                        std::thread::sleep(d);
                    }
                }
            }
            // truncate_at 命中时提前返回,drop(stream) 会主动断开连接——
            // 客户端会看到"声明的 Content-Length 比实际收到的字节数多"。
        }
    }

    /// 测试用 ProgressSink:把每次调用记进 `Mutex<Vec<Event>>`,不需要
    /// AppHandle/真实 Tauri 环境。
    #[derive(Debug, Clone)]
    enum Event {
        Progress { received: u64, total: Option<u64> },
        Done,
        Error(String),
    }

    #[derive(Default)]
    struct RecordingSink(Mutex<Vec<Event>>);

    impl ProgressSink for RecordingSink {
        fn progress(&self, _model_id: &str, received: u64, total: Option<u64>) {
            self.0
                .lock()
                .unwrap()
                .push(Event::Progress { received, total });
        }
        fn done(&self, _model_id: &str) {
            self.0.lock().unwrap().push(Event::Done);
        }
        fn error(&self, _model_id: &str, message: &str) {
            self.0
                .lock()
                .unwrap()
                .push(Event::Error(message.to_string()));
        }
    }

    /// 生成一个内存里的 tar.bz2 归档,内含给定的 (相对路径, 内容) 列表。
    fn make_tar_bz2(files: &[(&str, &[u8])]) -> Vec<u8> {
        let mut tar_bytes = Vec::new();
        {
            let mut builder = tar::Builder::new(&mut tar_bytes);
            for (name, content) in files {
                let mut header = tar::Header::new_gnu();
                header.set_size(content.len() as u64);
                header.set_mode(0o644);
                header.set_cksum();
                builder.append_data(&mut header, name, *content).unwrap();
            }
            builder.finish().unwrap();
        }
        let mut compressed = Vec::new();
        {
            let mut encoder =
                bzip2::write::BzEncoder::new(&mut compressed, bzip2::Compression::fast());
            std::io::Write::write_all(&mut encoder, &tar_bytes).unwrap();
            encoder.finish().unwrap();
        }
        compressed
    }

    /// 生成一段 bzip2 压不下去的"伪随机"字节(xorshift,无需引入 rand
    /// 依赖)。节流/取消两个测试都要求归档体积能撑住"分块 + 每块间 sleep"
    /// 拖出的传输时长——如果像 `vec![7u8; N]` 这样全同字节,bzip2 会把它
    /// 压成几十字节,传输瞬间结束,测试就测不出节流/取消真的生效了没有。
    fn incompressible_payload(len: usize) -> Vec<u8> {
        let mut state: u64 = 0x9E3779B97F4A7C15;
        let mut out = Vec::with_capacity(len);
        for _ in 0..len {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            out.push((state & 0xff) as u8);
        }
        out
    }

    fn test_model_info(port: u16, expected_files: &'static [&'static str]) -> ModelInfo {
        ModelInfo {
            id: "test-model",
            display_name: "Test Model",
            kind: ModelKind::SenseVoice,
            size_bytes: 0,
            urls: vec![format!("http://127.0.0.1:{port}/model.tar.bz2")],
            archive: ArchiveKind::TarBz2,
            expected_files,
        }
    }

    #[tokio::test]
    async fn full_download_completes_and_unpacks_files() {
        let archive = make_tar_bz2(&[("a.onnx", b"hello-a"), ("b.txt", b"hello-b")]);
        let archive_len = archive.len() as u64;
        let server = stub_server::spawn(archive, None, None, false);
        let info = test_model_info(server.port, &["a.onnx", "b.txt"]);

        let tmp = tempfile::tempdir().unwrap();
        let progress = Arc::new(DownloadProgress::default());
        let sink = Arc::new(RecordingSink::default());
        let cancel = CancellationToken::new();

        run_download_and_report(tmp.path(), &info, progress.clone(), sink.clone(), cancel)
            .await
            .expect("download should succeed");

        let dir = model_dir(tmp.path(), info.id);
        assert_eq!(std::fs::read(dir.join("a.onnx")).unwrap(), b"hello-a");
        assert_eq!(std::fs::read(dir.join("b.txt")).unwrap(), b"hello-b");
        assert!(!part_path(tmp.path(), info.id).exists());
        // `status()` 是按 id 查*真实注册表*的公开函数,这里的 `info.id` 是
        // 指向本地 HTTP 桩的临时测试条目、并不在注册表里,所以直接校验期望
        // 文件是否就绪(即 `is_present` 的定义),而不是调用 `status()`。
        assert!(is_present(&dir, info.expected_files));

        let events = sink.0.lock().unwrap();
        // 终态事件恰好一次 done、零次 error。
        assert!(matches!(events.last(), Some(Event::Done)));
        assert_eq!(
            events.iter().filter(|e| matches!(e, Event::Done)).count(),
            1
        );
        assert!(!events.iter().any(|e| matches!(e, Event::Error(_))));
        // 真正读取 Progress 事件里的 received/total 值(不仅仅是匹配变体):
        // 最后一次 progress 上报必须是"全部收到 == 归档总长",否则前端进度
        // 条会停在 100% 之前。
        let last_progress = events
            .iter()
            .rev()
            .find_map(|e| match e {
                Event::Progress { received, total } => Some((*received, *total)),
                _ => None,
            })
            .expect("at least one progress event");
        assert_eq!(last_progress, (archive_len, Some(archive_len)));
    }

    #[tokio::test]
    async fn progress_events_are_throttled() {
        // ~64 次 4KB 写出、每次间隔 8ms:总传输时长约 0.5s,若不节流会有
        // 数十次 progress 调用;节流到 ≤4/s 后应显著更少。用不可压缩负载,
        // 避免 bzip2 把等值字节压成几十字节导致传输瞬间结束。
        let payload = incompressible_payload(64 * 4096);
        let archive = make_tar_bz2(&[("a.onnx", &payload)]);
        let server = stub_server::spawn(archive, Some(Duration::from_millis(8)), None, false);
        let info = test_model_info(server.port, &["a.onnx"]);

        let tmp = tempfile::tempdir().unwrap();
        let progress = Arc::new(DownloadProgress::default());
        let sink = Arc::new(RecordingSink::default());
        let cancel = CancellationToken::new();

        run_download(tmp.path(), &info, progress, sink.clone(), cancel)
            .await
            .expect("download should succeed");

        let events = sink.0.lock().unwrap();
        let progress_calls = events
            .iter()
            .filter(|e| matches!(e, Event::Progress { .. }))
            .count();
        // 节流窗口 250ms,传输约 500ms+,预期在个位数次;不节流的话至少是
        // 几十次(每个 TCP 读到的 chunk 一次)。宽松上界避免 CI 抖动误报。
        assert!(
            progress_calls <= 10,
            "expected throttled progress calls, got {progress_calls}"
        );
        assert!(
            progress_calls >= 2,
            "expected at least start + final progress calls, got {progress_calls}"
        );
    }

    #[tokio::test]
    async fn cancel_mid_download_removes_part_file_and_final_dir() {
        // 同上:不可压缩负载,保证 64 次分块 * 15ms 的传输节奏是真实的墙钟
        // 时间,取消才有机会真的落在"传输中途"。
        let payload = incompressible_payload(64 * 4096);
        let archive = make_tar_bz2(&[("a.onnx", &payload)]);
        let server = stub_server::spawn(archive, Some(Duration::from_millis(15)), None, false);
        let info = test_model_info(server.port, &["a.onnx"]);

        let tmp = tempfile::tempdir().unwrap();
        let progress = Arc::new(DownloadProgress::default());
        let sink = Arc::new(RecordingSink::default());
        let cancel = CancellationToken::new();

        let cancel2 = cancel.clone();
        let canceller = async move {
            tokio::time::sleep(Duration::from_millis(150)).await;
            cancel2.cancel();
        };

        let (result, _) = tokio::join!(
            run_download_and_report(tmp.path(), &info, progress.clone(), sink.clone(), cancel),
            canceller
        );

        assert!(matches!(result, Err(DownloadError::Cancelled)));
        assert!(!part_path(tmp.path(), info.id).exists());
        assert!(!model_dir(tmp.path(), info.id).exists());

        // 取消不上报任何终态事件(既不是 error 也不是 done)——取消是调用方
        // 主动动作,不是"出错",更不是"完成"。
        let events = sink.0.lock().unwrap();
        assert!(!events.iter().any(|e| matches!(e, Event::Error(_))));
        assert!(!events.iter().any(|e| matches!(e, Event::Done)));

        let (received, _) = progress.snapshot();
        assert!(
            received > 0,
            "expected some bytes to have been received before cancel"
        );
    }

    #[tokio::test]
    async fn interrupted_download_keeps_part_for_resume() {
        // 服务端分块慢速发送、发到一半断线,声明的 Content-Length 却是全长
        // ——制造一次"网络中断"(不是取消)。必须用"分块 + 延时"的渐进
        // 交付:若一次性写完半截立刻断连,内核/hyper 层面存在小概率竞态,
        // 连接错误会先于任何 body 字节浮出(实测偶发 partial_len == 0),
        // 渐进交付保证断连前早期分块必然已被消费落盘,测试才是确定性的。
        let payload = incompressible_payload(16 * 4096);
        let archive = make_tar_bz2(&[("a.onnx", &payload)]);
        let server = stub_server::spawn(
            archive.clone(),
            Some(Duration::from_millis(5)),
            Some(archive.len() / 2),
            false,
        );
        let info = test_model_info(server.port, &["a.onnx"]);

        let tmp = tempfile::tempdir().unwrap();
        let progress = Arc::new(DownloadProgress::default());
        let sink = Arc::new(RecordingSink::default());

        let result = run_download_and_report(
            tmp.path(),
            &info,
            progress,
            sink.clone(),
            CancellationToken::new(),
        )
        .await;
        assert!(matches!(result, Err(DownloadError::Failed(_))));

        let part = part_path(tmp.path(), info.id);
        assert!(
            part.exists(),
            ".part must survive a network interruption for resume"
        );
        let partial_len = std::fs::metadata(&part).unwrap().len();
        assert!(
            partial_len > 0 && (partial_len as usize) < archive.len(),
            "expected 0 < partial_len < {}, got {partial_len}",
            archive.len()
        );

        // 网络中断(区别于用户取消)必须恰好上报一次 error,带非空错误描述,
        // 且没有 done——这里读取 Error 的内容,而不仅仅确认变体出现过。
        let events = sink.0.lock().unwrap();
        let error_messages: Vec<&String> = events
            .iter()
            .filter_map(|e| match e {
                Event::Error(message) => Some(message),
                _ => None,
            })
            .collect();
        assert_eq!(error_messages.len(), 1, "exactly one error event");
        assert!(!error_messages[0].is_empty());
        assert!(!events.iter().any(|e| matches!(e, Event::Done)));
    }

    #[tokio::test]
    async fn resume_via_range_after_interruption_reassembles_original_bytes() {
        let payload = incompressible_payload(16 * 4096);
        let archive = make_tar_bz2(&[("a.onnx", &payload)]);

        // 第一台桩:分块慢速发到一半就断线(渐进交付,理由同上一个测试——
        // 保证 .part 里确定性地留下非空前缀)。
        let server1 = stub_server::spawn(
            archive.clone(),
            Some(Duration::from_millis(5)),
            Some(archive.len() / 2),
            false,
        );
        let info1 = test_model_info(server1.port, &["a.onnx"]);
        let tmp = tempfile::tempdir().unwrap();

        let result1 = run_download(
            tmp.path(),
            &info1,
            Arc::new(DownloadProgress::default()),
            Arc::new(RecordingSink::default()),
            CancellationToken::new(),
        )
        .await;
        assert!(
            matches!(result1, Err(DownloadError::Failed(_))),
            "first attempt should fail (truncated)"
        );
        // 第一次留下的 .part 是归档的非空真前缀(具体长度取决于断连时刻,
        // 不硬编码;续传断言以它为准)。
        let partial_len = std::fs::metadata(part_path(tmp.path(), info1.id))
            .unwrap()
            .len();
        assert!(
            partial_len > 0 && (partial_len as usize) < archive.len(),
            "expected 0 < partial_len < {}, got {partial_len}",
            archive.len()
        );

        // 第二台桩:同样的完整 body,支持 Range 续传。
        let server2 = stub_server::spawn(archive.clone(), None, None, false);
        let info2 = test_model_info(server2.port, &["a.onnx"]);

        let result2 = run_download(
            tmp.path(),
            &info2,
            Arc::new(DownloadProgress::default()),
            Arc::new(RecordingSink::default()),
            CancellationToken::new(),
        )
        .await;
        assert!(
            result2.is_ok(),
            "resumed attempt should succeed: {result2:?}"
        );

        // 服务端 2 应该确实收到了 Range 请求,起点等于第一次已下载的字节数。
        let range_start = *server2.last_range_start.lock().unwrap();
        assert_eq!(range_start, Some(partial_len));

        // 拼合后的文件必须与原始内容逐字节一致。
        let dir = model_dir(tmp.path(), info2.id);
        assert_eq!(std::fs::read(dir.join("a.onnx")).unwrap(), payload);
        assert!(!part_path(tmp.path(), info2.id).exists());
    }

    #[tokio::test]
    async fn corrupt_archive_reports_exactly_one_error_event() {
        // 服务端给的是一段根本不是 tar.bz2 的字节:下载环节成功、解压环节
        // 失败。终态必须恰好一次 error(不双发)、零次 done。
        let garbage = b"definitely not a tar.bz2 archive, unpack must fail".to_vec();
        let server = stub_server::spawn(garbage, None, None, false);
        let info = test_model_info(server.port, &["a.onnx"]);

        let tmp = tempfile::tempdir().unwrap();
        let sink = Arc::new(RecordingSink::default());
        let result = run_download_and_report(
            tmp.path(),
            &info,
            Arc::new(DownloadProgress::default()),
            sink.clone(),
            CancellationToken::new(),
        )
        .await;

        assert!(matches!(result, Err(DownloadError::Failed(_))));
        let events = sink.0.lock().unwrap();
        let error_count = events
            .iter()
            .filter(|e| matches!(e, Event::Error(_)))
            .count();
        let done_count = events.iter().filter(|e| matches!(e, Event::Done)).count();
        assert_eq!(
            error_count, 1,
            "exactly one download-error event, no double emission"
        );
        assert_eq!(done_count, 0);
        // 解压失败保留 .part(可能是暂时性失败;若已完整,重试走 416 直解压),
        // 最终目录不能出现。
        assert!(part_path(tmp.path(), info.id).exists());
        assert!(!model_dir(tmp.path(), info.id).exists());
    }

    #[tokio::test]
    async fn http_416_with_complete_part_skips_download_and_unpacks() {
        let archive = make_tar_bz2(&[("a.onnx", b"unpack me straight from part")]);
        // 预置完整 .part(模拟"上次下载完成但解压环节失败"后的重试)。
        let tmp = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(models_root(tmp.path())).unwrap();
        std::fs::write(part_path(tmp.path(), "test-model"), &archive).unwrap();

        // 桩对任何 Range 请求都回 416(bytes=<全长>- 已越过文件末尾)。
        let server = stub_server::spawn(archive.clone(), None, None, true);
        let info = test_model_info(server.port, &["a.onnx"]);

        let sink = Arc::new(RecordingSink::default());
        run_download_and_report(
            tmp.path(),
            &info,
            Arc::new(DownloadProgress::default()),
            sink.clone(),
            CancellationToken::new(),
        )
        .await
        .expect("416 with a complete .part should proceed straight to unpack");

        // 确认确实带着"从全长开始"的 Range 去请求过。
        let range_start = *server.last_range_start.lock().unwrap();
        assert_eq!(range_start, Some(archive.len() as u64));

        let dir = model_dir(tmp.path(), info.id);
        assert_eq!(
            std::fs::read(dir.join("a.onnx")).unwrap(),
            b"unpack me straight from part"
        );
        assert!(!part_path(tmp.path(), info.id).exists());
        let events = sink.0.lock().unwrap();
        assert!(matches!(events.last(), Some(Event::Done)));
    }

    // ── start_download / cancel:check-and-reserve 并发语义 ────────────

    #[tokio::test]
    async fn concurrent_download_starts_reserve_exactly_once() {
        let payload = incompressible_payload(64 * 4096);
        let archive = make_tar_bz2(&[("a.onnx", &payload)]);
        let server = stub_server::spawn(archive, Some(Duration::from_millis(15)), None, false);
        let info = test_model_info(server.port, &["a.onnx"]);

        let tmp = tempfile::tempdir().unwrap();
        let downloads = Downloads::default();
        let sink: Arc<dyn ProgressSink> = Arc::new(RecordingSink::default());

        // 两个线程同时对同一个 id 发起 start_download:check-and-reserve 在
        // 一把锁的临界区里完成,恰好一个赢得占位,另一个被"正在下载中"拒绝,
        // 不存在两个都通过校验、双任务抢写同一个 .part 的窗口。
        let mut threads = Vec::new();
        for _ in 0..2 {
            let d = downloads.clone();
            let path = tmp.path().to_path_buf();
            let i = info.clone();
            let s = sink.clone();
            threads.push(std::thread::spawn(move || start_download(&d, path, i, s)));
        }
        let results: Vec<Result<(), String>> =
            threads.into_iter().map(|t| t.join().unwrap()).collect();

        let ok_count = results.iter().filter(|r| r.is_ok()).count();
        assert_eq!(ok_count, 1, "exactly one start must win the reservation");
        let err = results
            .iter()
            .find_map(|r| r.as_ref().err())
            .expect("the loser must be rejected");
        assert!(err.contains("正在下载中"));
        assert_eq!(
            downloads.0.lock().unwrap().len(),
            1,
            "exactly one live handle, no orphan"
        );

        // 收尾取消:返回 Ok 时表项已自摘、.part 已清理——没有孤儿句柄,也
        // 没有被"另一个任务的收尾"误摘(generation 守卫)。
        cancel_download_inner(&downloads, info.id).await.unwrap();
        assert!(downloads.0.lock().unwrap().is_empty());
        assert!(!part_path(tmp.path(), info.id).exists());
    }

    #[tokio::test]
    async fn delete_is_refused_while_download_in_flight() {
        let payload = incompressible_payload(64 * 4096);
        let archive = make_tar_bz2(&[("a.onnx", &payload)]);
        let server = stub_server::spawn(archive, Some(Duration::from_millis(15)), None, false);
        let info = test_model_info(server.port, &["a.onnx"]);

        let tmp = tempfile::tempdir().unwrap();
        let downloads = Downloads::default();
        let sink: Arc<dyn ProgressSink> = Arc::new(RecordingSink::default());
        start_download(&downloads, tmp.path().to_path_buf(), info.clone(), sink).unwrap();

        // delete_model 命令的判定链:先查下载表,in-flight 必须拒绝(防止
        // 删除动作与 <id>.tmp → <id> 的原子 rename 赛跑,刚删完又被"复活")。
        let downloading = downloads.0.lock().unwrap().contains_key(info.id);
        assert!(downloading, "download must be in flight at this point");
        let err = validate_delete(info.id, "doubao", downloading).unwrap_err();
        assert!(err.contains("请先取消下载"));

        // 取消后(表项已摘)删除校验放行。
        cancel_download_inner(&downloads, info.id).await.unwrap();
        let downloading = downloads.0.lock().unwrap().contains_key(info.id);
        assert!(validate_delete(info.id, "doubao", downloading).is_ok());
    }

    #[tokio::test]
    async fn cancel_unknown_download_is_rejected() {
        let downloads = Downloads::default();
        let err = cancel_download_inner(&downloads, "nope").await.unwrap_err();
        assert!(err.contains("没有在下载"));
    }
}
