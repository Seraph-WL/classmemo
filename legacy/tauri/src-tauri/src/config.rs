use crate::asr::doubao::{
    DoubaoRequestConfig, AUTH_MODE_LEGACY, DOUBAO_RESOURCE_ID, DOUBAO_WS_URL, MODEL_NAME,
    MODEL_VERSION,
};
use crate::asr::local::{
    AsrDefaults, FunasrParams, Qwen3Params, SenseVoiceParams, VadParams, ZipformerParams,
};
use crate::hotwords::HotwordGroup;
use crate::llm::LlmParams;
use anyhow::Result;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;
use std::sync::RwLock;

pub const SECRET_DOUBAO_TOKEN: &str = "doubao_token";
/// 新版(单一 API Key)鉴权的密钥。仅当 `doubao_auth_mode == "apikey"` 时使用。
pub const SECRET_DOUBAO_API_KEY: &str = "doubao_api_key";

/// 应用配置,落盘到 `config.json`(含密钥字段)。
///
/// 密钥(豆包 Access Token / API Key、各 LLM 服务商 Key)与其余设置一同存
/// 在 `config.json` 里(此前
/// 自加的系统钥匙串在无签名分发策略下每次重建/更新都会弹密码,不可接受,
/// 已推翻)。`config::save` 落盘后在 Unix 下把文件权限设为 `0600`(仅当前
/// 用户可读),零 UX 成本的加固;Windows 依赖用户 profile 目录的 NTFS ACL。
///
/// `doubao_url` / `doubao_resource_id` / `doubao_model_name` / `doubao_model_version` /
/// `doubao_auth_mode` 五个字段的默认值取自
/// `default_doubao_url` / `default_doubao_resource_id` / `default_model_name` /
/// `default_doubao_model_version` / `default_auth_mode`(见 `asr::doubao` 里
/// 同名常量的移植说明)。旧版 `config.json`(没有这五个字段)靠容器级
/// `#[serde(default)]`(反序列化前先用 `AppConfig::default()` 填充缺失字段)
/// 继续正常加载,不会破坏兼容性。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct AppConfig {
    pub asr_engine: String,
    pub doubao_app_id: String,
    /// 录音键的 accelerator 字符串。默认 `"CmdOrCtrl+Shift+Space"`(旧格式,
    /// 沿用至今未改)。
    ///
    /// **解析交给 `hotkey::parse_hotkey_string`,支持左右修饰键与
    /// 纯修饰键组合**(如 `"AltRight+MetaRight"`、`"Fn"`)。向后兼容/迁移
    /// 规则(仅注释锁定,`config.rs` 本身不做任何迁移):
    /// 1. 本字段类型/默认值不变(仍是 `String` / `"CmdOrCtrl+Shift+Space"`),
    ///    `shortcut_open_panel` 同理(仍是 `String` / `"CmdOrCtrl+Shift+M"`)。
    /// 2. **无数据迁移**:旧值(`"CmdOrCtrl+Shift+Space"` 这类)靠
    ///    `parse_hotkey_string` 的向后兼容分支(`CmdOrCtrl`→macOS `MetaLeft`/
    ///    其它平台 `ControlLeft`、裸 `Shift`→`ShiftLeft`、`Space` 等)继续
    ///    解析,不重写 `config.json`(当前唯一用户为开发者本人)。
    /// 3. 新录制写**规范 sided token**(如 `"AltRight+MetaRight"`、`"Fn"`),
    ///    由 `recorder::key_to_token` 产出、`parse_hotkey_string` 读回;新旧
    ///    格式在同一份 config 里可共存,互不干扰。
    /// 4. 无法解析的历史值(理论上不该出现):`build_bindings` 跳过并告警,
    ///    对应快捷键当次不生效,用户重录即可——不 panic、不阻断
    ///    启动。
    pub shortcut_record: String,
    /// 录音键触发方式:`"toggle"`(点击切换,默认;Pressed 在 录音中/空闲
    /// 间切换)或 `"hold"`(按住说话;Pressed 开始、Released 停止)。由
    /// `shortcuts::set_trigger_mode` 命令写入并热重载——observe-only 引擎下
    /// 触发方式差异编译进绑定的 `HotkeyMode`,`reload_hotkey_bindings` 换上
    /// 新一批绑定后监听线程即读到新语义;没有 OS 级重新注册、也不存在旧版
    /// `on_shortcut` 闭包(整套注册体系已随引擎切换删除,见 `shortcuts.rs`
    /// 顶部文档)。
    pub shortcut_trigger_mode: String,
    /// 打开快记面板的全局快捷键。默认 `"CmdOrCtrl+Shift+M"`。触发时
    /// show + focus `panel` 窗口(由 keytap 引擎的 observe-only
    /// 监听线程派发 `HotkeyAction::OpenPanel` → `hotkey::listener::
    /// dispatch_open_panel`;旧的 OS 级注册函数 `shortcuts::register_all`
    /// 已在引擎切换时整体删除,见 `shortcuts.rs` 顶部文档)。
    pub shortcut_open_panel: String,
    /// 打开今日待办的全局快捷键(设计稿的第三个)。默认
    /// `"CmdOrCtrl+Shift+T"`。触发时 show + focus 主窗口并把它导航到"今日"
    /// 页(由 keytap 引擎派发 `HotkeyAction::OpenToday` →
    /// `hotkey::listener::dispatch_open_today`:先复用 `show_main_window`
    /// 找回主窗口,再广播 `nav:goto` 事件让 `Shell.tsx` 切到今日页——今日页
    /// 已是真实页面,不再是占位页)。
    pub shortcut_open_today: String,
    /// 豆包 WebSocket 端点。默认 [`DOUBAO_WS_URL`]。
    pub doubao_url: String,
    /// 豆包资源 ID。默认 [`DOUBAO_RESOURCE_ID`]。
    pub doubao_resource_id: String,
    /// 豆包模型名。默认 [`MODEL_NAME`]。
    pub doubao_model_name: String,
    /// 豆包模型版本。默认 [`MODEL_VERSION`]。
    pub doubao_model_version: String,
    /// 鉴权方式:`"legacy"`(App ID + Access Token,默认)或 `"apikey"`
    /// (单一 API Key)。
    pub doubao_auth_mode: String,
    /// 豆包传统版(legacy)鉴权的 Access Token(密钥)。密钥字段直存
    /// `config.json`(见结构体顶部说明),对应 kind [`SECRET_DOUBAO_TOKEN`];
    /// 经 [`AppConfig::secret`] / [`AppConfig::set_secret`] 按 kind 读写。空串
    /// 视为未配置。`get_config`/`reveal_secret` 的白名单与小眼睛回显交互见
    /// [`is_valid_secret_kind`]。
    pub doubao_access_token: String,
    /// 豆包新版(apikey)鉴权的 API Key(密钥),对应 kind
    /// [`SECRET_DOUBAO_API_KEY`]。空串视为未配置。仅当
    /// `doubao_auth_mode == "apikey"` 时使用。
    pub doubao_api_key: String,
    /// 主题:`"light"` | `"dark"` | `"auto"`(默认跟随系统,见 [`THEME_VALUES`])。
    /// 由 `set_theme` 命令写入,四个窗口经 `theme:changed` 事件同步。
    pub theme: String,
    /// 提示音效:录音开始/结束时是否播放提示音。默认开启。由
    /// `save_general_settings` 命令写入,前端监听 `recorder:state` 事件时读取
    /// 本字段(经 `settings:changed` 事件同步)决定是否播放——仅 BallWindow
    /// 接音效(避免与录音条双响),rationale 见 `src/lib/sound.ts`。不在 Rust
    /// 侧播放:提示音播放若挂在 `recording::lifecycle`/`session`
    /// 会碰到本任务禁止改动的 `session.rs`,故落地在前端,另见
    /// `windows/main/settings/GeneralTab.tsx` 顶部文档注释。
    pub play_sounds: bool,
    /// 显示悬浮球:关闭后隐藏 `ball` 窗口且不再随录音状态重新显示。默认开启。
    /// 由 `save_general_settings` 命令写入 + 立即隐藏/显示 `ball` 窗口;应用
    /// 启动时 `setup()` 据此决定是否隐藏(`tauri.conf.json` 里 `ball` 窗口
    /// 默认可见)。`PanelWindow.tsx` 的 show/hide-ball 协调逻辑必须在
    /// `show_ball == false` 时放弃"结束录音后重新显示悬浮球"这一步(见其
    /// `showBall()` 调用处的门控)。
    pub show_ball: bool,

    /// 模型下载源:`"official"`(默认,原始 host,见
    /// [`DOWNLOAD_SOURCE_VALUES`])| `"mirror"`(国内镜像映射表,见
    /// `models::rewrite_url` 的 host 映射:HuggingFace → hf-mirror.com,
    /// GitHub release 资产 → gh-proxy.com 反代前缀,其余 host 不认得就原样
    /// 直连,不瞎猜)| `"custom"`(`download_mirror_prefix` + 原始 URL 完整
    /// 拼接)。由 `save_download_source` 命令写入(`lib.rs`),
    /// `models::download_model`/`retry_vad_download` 在**发起下载的那一刻**
    /// 读取当前值改写 URL——只影响下一次下载,已在下载中的任务此刻已经把
    /// URL 解析定死,不受影响。
    pub download_source: String,
    /// 自定义下载源前缀,仅当 `download_source == "custom"` 时生效,直接
    /// 拼接在原始下载 URL 前面(如 `"https://my-proxy.example/"`)。默认空串
    /// (= 未配置,若误切到 custom 且留空,`rewrite_url` 会原样拼出原 URL,
    /// 等价未生效——不在这里强行校验非空,交由 UI 提示用户填写)。
    pub download_mirror_prefix: String,

    /// 关闭主窗口时的行为:`"tray"`(默认,收进托盘——`lib.rs`
    /// `on_window_event` 的 `CloseRequested` 分支 `prevent_close` + `hide`)
    /// 或 `"quit"`(直接退出,`AppHandle::exit(0)`)。由 `save_close_behavior`
    /// 命令写入;主窗口每次触发 `CloseRequested` 都实时读取本字段决定分支
    /// (见 `lib.rs::close_action_for`),不需要额外的运行时状态同步/重新注册。
    pub close_behavior: String,
    /// 自定义提示音效文件名:空串(默认)= 使用内置 WebAudio
    /// 合成音(`src/lib/sound.ts` 的 `beep`);非空时是 `<config_dir>/sounds/`
    /// 下的文件名(如 `"custom.wav"`),由 `set_custom_sound` 命令校验(扩展名
    /// wav/mp3、体积 ≤1MB,见 [`CUSTOM_SOUND_EXTENSIONS`]/[`CUSTOM_SOUND_MAX_BYTES`])
    /// 后拷贝落地 + 写入本字段;`clear_custom_sound` 清空本字段并删除文件。
    /// 前端经 `convertFileSrc` + asset protocol(`tauri.conf.json` 的
    /// `assetProtocol.scope` 限定到 `$APPCONFIG/sounds/*`)播放,加载/播放
    /// 失败一律回退内置合成音(不静默无提示)。
    pub custom_sound_file: String,

    // ── 逐模型识别参数(设计稿「高级参数」) ──
    // 全部为 serde-defaulted 子结构:旧 config.json 缺字段时逐字段回落到各结构的
    // Default。命令 `save_asr_params` 按 section 写入。
    /// 豆包高级参数(22 项)+ 音频协议。接入 first-frame 请求体(见 doubao.rs)。
    pub doubao_params: DoubaoRequestConfig,
    /// 豆包自定义请求字段(KV):最后合入请求体,可覆盖默认字段;用于新参数试用。
    pub doubao_custom_fields: Vec<(String, String)>,
    /// SenseVoice 逐模型参数(use_itn / language)。
    pub sense_voice_params: SenseVoiceParams,
    /// Zipformer 逐模型参数(束宽/建模单元/endpoint 三规则)。
    pub zipformer_params: ZipformerParams,
    /// FunASR-Nano 逐模型参数(提示词/采样/itn/language)。
    pub funasr_params: FunasrParams,
    /// Qwen3-ASR 逐模型参数(长度/采样)。
    pub qwen3_params: Qwen3Params,
    /// 通用参数(全部识别引擎共用,设计稿「通用参数 12 项」)。见 [`AsrCommon`]。
    pub asr_common: AsrCommon,

    // ── AI 模型(LLM provider + 参数 + 自定义 + 模板) ──
    /// 服务商 + 生成参数 + 自定义 Base URL + 解析模板 + 分商密钥。分商 Key 存
    /// 在 [`LlmSettings::key_per_provider`](kind `llm_key_<provider>`,见
    /// [`crate::llm::key_name`]);密钥随整份 `config.json` 落盘(Unix 下 `0600`),
    /// 因此 `get_config` 会把密钥序列化给前端——前端只在
    /// 设置页小眼睛回显时展示明文,其余视图不读这些字段。见 [`LlmSettings`]。
    pub llm: LlmSettings,

    // ── 热词库(组管理 + 注入 ASR) ──
    /// 热词组列表(设置→热词库 tab 管理)。默认 = [`crate::hotwords::seed_groups`]
    /// 的两个种子组(对齐设计稿 `#st-hot`「学科词汇」/「课堂用语」)。旧
    /// config.json(没有本字段)靠容器级 `#[serde(default)]` 补齐,同样落到
    /// 这两个种子组,不会是空列表。`save_hotword_groups` 命令整体替换
    /// (前端持有完整数组编辑后回传,与 `save_asr_params`/`save_llm_settings`
    /// 的"整段替换"策略一致)。`start_recording`(`session.rs`)读
    /// `hotwords::collect_enabled_words(&cfg.hotword_groups)` 注入引擎。
    pub hotword_groups: Vec<HotwordGroup>,
}

/// 通用参数(设计稿「通用参数 —— 全部识别引擎共用」,12 项)。
///
/// **plumbing 说明**:`num_threads` / `provider`(→ sherpa 线程数/推理后端)、
/// 4 个 `vad_*`(→ silero VAD 分段)、`punctuation_mode`(→ 是否对无内置标点
/// 的本地模型补标点,见 `asr/local.rs` 的 `load_punct_processor`)、
/// `hotword_replace`(→ 是否按热词表同音替换识别结果,见 `asr/local.rs` 的
/// `replace_hotword_homophones`)、`stream_simulate`(→ 离线模型是否模拟
/// 流式逐字揭示,见 `asr/local.rs` 的 `emit_offline_final`)与 `hotword_llm_mode`
/// (→ 引擎不支持热词时由 LLM 兜底纠正同音错误,见 `pipeline.rs` 的
/// `maybe_correct_hotwords`)共 10 项已接引擎。`rate` / `channel` 由录音采集层
/// 固定为 16k/mono(`recorder.rs`,禁止本任务改动)——这两项 UI 上标"固定"
/// 而非可编辑项,不是待办而是硬约束,永远不会开放编辑。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct AsrCommon {
    // 音频采样(录音采集层固定,展示用)
    pub rate: i64,
    pub channel: i64,
    // 识别强化
    /// 模拟流式(已接引擎):离线模型(SenseVoice/FunASR-Nano/Qwen3-ASR)每句
    /// 新增的最终文本先按字符逐步揭示成一串 `Partial` 事件再发 `Final`,观感
    /// 对齐 Zipformer 等流式模型;关闭时整句一次性上屏。流式模型本身已在
    /// 流式下发,不受此开关影响。见 `asr/local.rs` 的 `emit_offline_final`。
    pub stream_simulate: bool,
    /// 热词 LLM 兜底纠错:`"auto"` 仅在识别引擎原生不支持热词时纠错、
    /// `"off"` 永不纠错、`"on"` 只要热词表非空且已配置 LLM 就强制纠错。
    /// 决策见 `crate::hotwords::should_correct_hotwords`,实际调用见
    /// `pipeline.rs` 的 `maybe_correct_hotwords`(`parse_transcript` 命令里
    /// 原文落库前的一步,仅对语音识别产出的原文生效)。
    pub hotword_llm_mode: String,
    /// 热词替换(已接引擎):`Final` 文本里与热词同音但用字不同的片段,替换
    /// 回热词本字。见 `asr/local.rs` 的 `replace_hotword_homophones`。
    pub hotword_replace: bool,
    // 离线模型推理(全部已接引擎:num_threads/provider 直接消费,
    // punctuation_mode 见 `asr/local.rs` 的 `load_punct_processor`)
    pub num_threads: u32,
    pub provider: String,
    pub punctuation_mode: String,
    // VAD(全部已接引擎)
    pub vad_threshold: f32,
    pub vad_min_silence_duration: f32,
    pub vad_min_speech_duration: f32,
    pub vad_max_speech_duration: f32,
}

impl Default for AsrCommon {
    fn default() -> Self {
        Self {
            rate: 16000,
            channel: 1,
            stream_simulate: true,
            hotword_llm_mode: "auto".into(),
            hotword_replace: true,
            num_threads: 2,
            provider: "cpu".into(),
            // punctuation_mode 默认 "auto",防止标点恢复能力落地时和已持久化的
            // config.json 产生分歧。
            punctuation_mode: "auto".into(),
            vad_threshold: 0.5,
            vad_min_silence_duration: 0.2,
            vad_min_speech_duration: 0.2,
            vad_max_speech_duration: 10.0,
        }
    }
}

impl AsrCommon {
    /// 映射出本地引擎消费的通用推理参数(线程数 / 推理后端)。
    pub fn asr_defaults(&self) -> AsrDefaults {
        AsrDefaults {
            num_threads: self.num_threads,
            provider: self.provider.clone(),
        }
    }
    /// 映射出 VAD 分段参数(4 个阈值 + 复用线程数/后端)。
    pub fn vad_params(&self) -> VadParams {
        VadParams {
            threshold: self.vad_threshold,
            min_silence_duration: self.vad_min_silence_duration,
            min_speech_duration: self.vad_min_speech_duration,
            max_speech_duration: self.vad_max_speech_duration,
            num_threads: self.num_threads,
            provider: self.provider.clone(),
        }
    }
}
impl Default for AppConfig {
    fn default() -> Self {
        Self {
            asr_engine: "doubao".into(),
            doubao_app_id: String::new(),
            shortcut_record: "CmdOrCtrl+Shift+Space".into(),
            shortcut_trigger_mode: "toggle".into(),
            shortcut_open_panel: "CmdOrCtrl+Shift+M".into(),
            shortcut_open_today: "CmdOrCtrl+Shift+T".into(),
            doubao_url: DOUBAO_WS_URL.into(),
            doubao_resource_id: DOUBAO_RESOURCE_ID.into(),
            doubao_model_name: MODEL_NAME.into(),
            doubao_model_version: MODEL_VERSION.into(),
            doubao_auth_mode: AUTH_MODE_LEGACY.into(),
            doubao_access_token: String::new(),
            doubao_api_key: String::new(),
            theme: "auto".into(),
            play_sounds: true,
            show_ball: true,
            download_source: DOWNLOAD_SOURCE_OFFICIAL.into(),
            download_mirror_prefix: String::new(),
            close_behavior: CLOSE_BEHAVIOR_TRAY.into(),
            custom_sound_file: String::new(),
            doubao_params: DoubaoRequestConfig::default(),
            doubao_custom_fields: Vec::new(),
            sense_voice_params: SenseVoiceParams::default(),
            zipformer_params: ZipformerParams::default(),
            funasr_params: FunasrParams::default(),
            qwen3_params: Qwen3Params::default(),
            asr_common: AsrCommon::default(),
            llm: LlmSettings::default(),
            hotword_groups: crate::hotwords::seed_groups(),
        }
    }
}

impl AppConfig {
    /// 按 kind 读取密钥字段(密钥直存 config.json,替代旧钥匙串)。
    /// 返回明文;空串视为未配置 → `None`(与旧 `SecretStore::get` 的"未保存 =
    /// None"语义一致,`reveal_secret` 据此回落"未保存"、`*_key_status`
    /// 据 `is_some()` 判定是否已保存)。三类 kind:
    /// [`SECRET_DOUBAO_TOKEN`] / [`SECRET_DOUBAO_API_KEY`] / `llm_key_<provider>`。
    /// 调用方应先经 [`is_valid_secret_kind`] 白名单校验;未知 kind 一律 `None`。
    pub fn secret(&self, kind: &str) -> Option<String> {
        let v = if kind == SECRET_DOUBAO_TOKEN {
            self.doubao_access_token.as_str()
        } else if kind == SECRET_DOUBAO_API_KEY {
            self.doubao_api_key.as_str()
        } else if let Some(provider) = kind.strip_prefix("llm_key_") {
            self.llm
                .key_per_provider
                .get(provider)
                .map(String::as_str)
                .unwrap_or("")
        } else {
            return None;
        };
        (!v.is_empty()).then(|| v.to_string())
    }

    /// 按 kind 写入密钥字段(落盘由调用方经 [`persist_with_revert`] 完成)。
    /// 返回 `false` 表示 kind 不映射到任何密钥字段(白名单外/未知 provider);
    /// 调用方通常已先行校验,这里是防御性兜底,不静默把值写到别处。
    pub fn set_secret(&mut self, kind: &str, val: &str) -> bool {
        if kind == SECRET_DOUBAO_TOKEN {
            self.doubao_access_token = val.to_string();
        } else if kind == SECRET_DOUBAO_API_KEY {
            self.doubao_api_key = val.to_string();
        } else if let Some(provider) = kind.strip_prefix("llm_key_") {
            if !crate::llm::is_valid_provider(provider) {
                return false;
            }
            self.llm
                .key_per_provider
                .insert(provider.to_string(), val.to_string());
        } else {
            return false;
        }
        true
    }

    /// 返回一份剔除全部密钥字段的副本,供 `get_config` 下发给前端——恢复
    /// "配置下发不含密钥"不变式(config.json 直存密钥明文,
    /// 若把 `state.config` 原样 clone 给 `get_config`,`doubao_access_token` /
    /// `doubao_api_key` / `llm.key_per_provider` 会经 IPC 送进全部 4 个窗口的
    /// JS 堆;而前端从不读这些字段——TS 侧 `AppConfig`/`LlmSettings` 压根没
    /// 声明它们,密钥只经白名单命令 `reveal_secret` 的小眼睛回显按需取回)。
    /// 三类密钥各置空/清空:豆包两字段置空串,`key_per_provider` 整表清空
    /// (连"哪些服务商配了 Key"也不外泄)。仅剔值不改结构,前端反序列化不
    /// 受影响。内部读密钥的逻辑一律直读 `state.config`,不经本副本,故不受影响。
    pub fn redacted(&self) -> AppConfig {
        let mut c = self.clone();
        c.doubao_access_token.clear();
        c.doubao_api_key.clear();
        c.llm.key_per_provider.clear();
        c
    }
}

/// AI 模型设置。`provider` 取值 = [`crate::llm::PROVIDER_PRESETS`]
/// 的某个 `id`(默认 `"deepseek"`)。`model_per_provider` / `params_per_provider`
/// 按服务商分槶保存模型名与生成参数——切换服务商互不串扰、不丢配置
/// (参数也按服务商分槽,而非单份全局 `params`)。`model_per_provider` 默认按各
/// 预设的 `default_model` 填好;`params_per_provider` 默认**空 map**,读取一律
/// 走 [`LlmSettings::params_for`] 兜底到 [`LlmParams::default`]——这样新服务商
/// /旧配置永远拿得到默认值,又不用把各份相同默认值写进 config.json。
/// 迁移说明:早期落盘的全局 `params` 字段被 serde 静默忽略(pre-release,
/// 生成参数回落默认)。`base_url_custom`
/// 只在 `provider == "custom"` 时生效(见 [`crate::llm::resolve_base_url`])。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct LlmSettings {
    pub provider: String,
    pub model_per_provider: HashMap<String, String>,
    pub base_url_custom: String,
    pub params_per_provider: HashMap<String, LlmParams>,
    /// 分商 API Key(密钥),key = provider id,value = 明文 Key。空 map =
    /// 全部未配置;某 provider 缺项或值为空串均视为该商未配置。随整份
    /// `config.json` 落盘(Unix `0600`),经
    /// [`AppConfig::secret`]/[`AppConfig::set_secret`] 按 kind
    /// `llm_key_<provider>` 读写。默认空 map(不为各预设写空串,避免把空
    /// 密钥落进 config.json)。
    pub key_per_provider: HashMap<String, String>,
    /// 当前启用的解析模板 id(单选,供解析消费)。默认 `"classroom"`
    /// (= 内置「课堂观察」模板 id)。
    pub active_template_id: String,
    pub templates: Vec<Template>,
}

impl Default for LlmSettings {
    fn default() -> Self {
        let model_per_provider = crate::llm::provider_presets()
            .iter()
            .map(|p| (p.id.to_string(), p.default_model.to_string()))
            .collect();
        Self {
            provider: "deepseek".into(),
            model_per_provider,
            base_url_custom: String::new(),
            params_per_provider: HashMap::new(),
            key_per_provider: HashMap::new(),
            active_template_id: "classroom".into(),
            templates: default_templates(),
        }
    }
}

impl LlmSettings {
    /// 某服务商的生成参数:map 里没有(从未改过/旧配置)就回落
    /// [`LlmParams::default`](即 0.2/1.0/1024)。
    pub fn params_for(&self, provider: &str) -> LlmParams {
        self.params_per_provider
            .get(provider)
            .cloned()
            .unwrap_or_default()
    }
}

/// 解析模板:`body` 是喂给 LLM 的场景化指令,解析任务据 `active_template_id`
/// 选取一条消费(本任务只负责存 CRUD,不接解析逻辑)。`builtin` 的两条种子模板
/// 文案逐字抄自设计稿 `settings.html` `#tplList` 对应卡片的 `data-body`
/// 属性(课堂观察 / 家长沟通记录)。内置模板可编辑名称/正文,但不可删除
/// (`delete_template` 命令据 `builtin` 拒绝;设计稿里内置卡确实没有删除按钮,
/// 自定义卡才有——`tplEdit`/`tplDel` 两个函数的绑定差异)。
///
/// 容器级 `#[serde(default)]`:对齐
/// `AppConfig`/`AsrCommon` 等兄弟结构。动机是未来给 `Template` 加字段时的
/// 兼容性——没有本属性,旧 `config.json` 里已存的 `templates` 数组元素若缺
/// 新字段会导致该元素反序列化失败,进而让 `Vec<Template>` 整体失败,再往上
/// 冒泡到 `AppConfig` 反序列化失败;`load()` 的 `.ok().unwrap_or_default()`
/// 会把这次失败**静默吞掉并回落到 `AppConfig::default()`**——不是只丢
/// `templates` 字段,而是连同 `doubao_app_id`/`llm` 等用户已保存的其它全部
/// 配置一起被重置,对用户是灾难性的静默数据丢失。加上本属性后,`Template`
/// 缺字段的元素会各自补齐默认值,不会拖累整个反序列化链路。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(default)]
pub struct Template {
    pub id: String,
    pub name: String,
    pub body: String,
    pub builtin: bool,
}

fn default_templates() -> Vec<Template> {
    vec![
        Template {
            id: "classroom".into(),
            name: "课堂观察".into(),
            body: "你是老师的学情记录助手。把老师的口述拆分为独立事件:每条事件对应一名学生(或家长转述),提取行为摘要、标签、严重度和正负面倾向;出现时间安排时生成待办。语气客观,不评价学生人格。".into(),
            builtin: true,
        },
        Template {
            id: "parent_contact".into(),
            name: "家长沟通记录".into(),
            body: "老师在转述与家长的沟通。重点提取:家长反馈的问题、家长的诉求、老师做出的承诺,并为每个承诺生成待办。".into(),
            builtin: true,
        },
    ]
}

/// `save_template` 命令的纯逻辑部分(抽出便于单测):
/// - id 为空 → 新建:生成 uuid,`builtin` 强制 `false`,追加;
/// - id 命中已有模板 → 编辑:更新名称/正文,`builtin` 沿用已有值(客户端不可翻转
///   ——内置模板可编辑但不可"变成"自定义,反之亦然);
/// - **非空 id 未命中 → 拒绝**(原实现会拿客户端自带的 id 静默建新;新建必须走
///   空 id,不接受客户端指定 id,避免前端 bug/异常 payload 注入任意 id)。
pub fn upsert_template(templates: &mut Vec<Template>, mut t: Template) -> Result<(), String> {
    if t.id.trim().is_empty() {
        t.id = uuid::Uuid::new_v4().to_string();
        t.builtin = false;
        templates.push(t);
        return Ok(());
    }
    match templates.iter_mut().find(|x| x.id == t.id) {
        Some(slot) => {
            t.builtin = slot.builtin;
            *slot = t;
            Ok(())
        }
        None => Err(format!("模板不存在: {}", t.id)),
    }
}

/// `theme` 字段允许的三个取值,`set_theme` 命令据此校验。
pub const THEME_VALUES: [&str; 3] = ["light", "dark", "auto"];

/// 供 `set_theme` 命令校验入参;纯函数,便于单测(见下方 `theme_validation`)。
pub fn is_valid_theme(theme: &str) -> bool {
    THEME_VALUES.contains(&theme)
}

/// `download_source` 字段允许的三个取值。
pub const DOWNLOAD_SOURCE_OFFICIAL: &str = "official";
pub const DOWNLOAD_SOURCE_MIRROR: &str = "mirror";
pub const DOWNLOAD_SOURCE_CUSTOM: &str = "custom";
pub const DOWNLOAD_SOURCE_VALUES: [&str; 3] = [
    DOWNLOAD_SOURCE_OFFICIAL,
    DOWNLOAD_SOURCE_MIRROR,
    DOWNLOAD_SOURCE_CUSTOM,
];

/// 供 `save_download_source` 命令校验入参;纯函数,便于单测。
pub fn is_valid_download_source(source: &str) -> bool {
    DOWNLOAD_SOURCE_VALUES.contains(&source)
}

/// `close_behavior` 字段允许的两个取值。
pub const CLOSE_BEHAVIOR_TRAY: &str = "tray";
pub const CLOSE_BEHAVIOR_QUIT: &str = "quit";
pub const CLOSE_BEHAVIOR_VALUES: [&str; 2] = [CLOSE_BEHAVIOR_TRAY, CLOSE_BEHAVIOR_QUIT];

/// 供 `save_close_behavior` 命令校验入参;纯函数,便于单测。
pub fn is_valid_close_behavior(behavior: &str) -> bool {
    CLOSE_BEHAVIOR_VALUES.contains(&behavior)
}

/// 自定义提示音效允许的扩展名,大小写不敏感(校验前统一转
/// 小写比较)。
pub const CUSTOM_SOUND_EXTENSIONS: [&str; 2] = ["wav", "mp3"];
/// 自定义提示音效文件体积上限:1MB(与设计稿/plan 的 `≤1MB` 对齐)。
pub const CUSTOM_SOUND_MAX_BYTES: u64 = 1024 * 1024;

/// 供 `set_custom_sound` 命令校验扩展名;纯函数,便于单测。大小写不敏感——
/// `.WAV`/`.Mp3` 等变体均放行,校验前先转小写。
pub fn is_valid_sound_extension(ext: &str) -> bool {
    let lower = ext.to_ascii_lowercase();
    CUSTOM_SOUND_EXTENSIONS.contains(&lower.as_str())
}

/// 供 `set_custom_sound` 命令校验文件体积(`≤1MB`);纯函数,便于单测。
pub fn is_valid_sound_size(size_bytes: u64) -> bool {
    size_bytes <= CUSTOM_SOUND_MAX_BYTES
}

/// `shortcut_trigger_mode` 字段允许的两个取值,`shortcuts::set_trigger_mode`
/// 命令据此校验。
pub const TRIGGER_MODE_VALUES: [&str; 2] = ["toggle", "hold"];

/// 供 `shortcuts::set_trigger_mode` 命令校验入参;纯函数,便于单测。
pub fn is_valid_trigger_mode(mode: &str) -> bool {
    TRIGGER_MODE_VALUES.contains(&mode)
}

/// 豆包(在线)引擎标识。
pub const ASR_ENGINE_DOUBAO: &str = "doubao";

/// `asr_engine` 允许的取值:豆包(在线)+ 五个本地 sherpa-onnx 引擎。
/// 五个本地值(`sense_voice`/`zipformer`/`zipformer_zh`/`funasr_nano`/`qwen3_asr`)与
/// [`crate::models::ModelKind`] 的 `snake_case` 序列化一一对应,`session` 层据此
/// 分派本地引擎(见 `crate::models::ModelKind::from_asr_engine`)。
///
/// 校验入口(`is_valid_asr_engine`)由"设置→语音识别"切换引擎命令
/// (`set_asr_engine`)消费。
pub const ASR_ENGINE_VALUES: [&str; 6] = [
    ASR_ENGINE_DOUBAO,
    "sense_voice",
    "zipformer",
    "zipformer_zh",
    "funasr_nano",
    "qwen3_asr",
];

/// 校验 `asr_engine` 取值是否受支持。纯函数,便于单测。
pub fn is_valid_asr_engine(engine: &str) -> bool {
    ASR_ENGINE_VALUES.contains(&engine)
}

/// `reveal_secret` 命令(密钥回显小眼睛,`lib.rs`)的白名单校验:仅放行
/// 豆包两个密钥(`SECRET_DOUBAO_TOKEN`/`SECRET_DOUBAO_API_KEY`)+ 7 个已知
/// LLM 服务商各自的 `llm_key_<provider>`(`provider` 必须命中
/// [`crate::llm::is_valid_provider`])。拒绝其它任何取值——前端不能借这个
/// 守卫命令读到 config.json 里白名单之外的任意字段(纯粹拼错/伪造的 kind,
/// 或未来新增字段)。纯函数,便于单测;实际的密钥读取在
/// `lib.rs::reveal_secret_core`(经 [`AppConfig::secret`] 从 config.json
/// 读取;系统钥匙串已移除)。
pub fn is_valid_secret_kind(kind: &str) -> bool {
    if kind == SECRET_DOUBAO_TOKEN || kind == SECRET_DOUBAO_API_KEY {
        return true;
    }
    kind.strip_prefix("llm_key_")
        .map(crate::llm::is_valid_provider)
        .unwrap_or(false)
}

pub fn load(dir: &Path) -> AppConfig {
    std::fs::read_to_string(dir.join("config.json"))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}
pub fn save(dir: &Path, cfg: &AppConfig) -> Result<()> {
    std::fs::create_dir_all(dir)?;
    let path = dir.join("config.json");
    let tmp = dir.join("config.json.tmp");
    let data = serde_json::to_string_pretty(cfg)?;
    // 原子落盘:先写同目录临时文件、再 rename 覆盖正式文件(同一卷上
    // rename 是原子操作)——避免旧写法"直接 truncate+write"在写到一半时崩溃/
    // 断电,把 config.json(含密钥明文 + 全部设置)留成半截损坏文件。config 写入
    // 由命令层串行(AppState 写锁),固定临时名无并发竞争;残留的旧 tmp 由
    // truncate 覆盖。
    //
    // config.json 含密钥明文,Unix 下 0600(仅当前用户可读写)。
    // 权限落在**临时文件**上,rename 保留之——落盘全程不留 group/other 可读窗口。
    #[cfg(unix)]
    {
        use std::io::Write;
        use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
        // 临时文件首次创建即以 0600 出生(`open` 的 mode 只在创建新文件时生效)。
        let mut f = std::fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(&tmp)?;
        f.write_all(data.as_bytes())?;
        // 数据先真正落盘,再 rename 切换——否则 rename 可能先于数据持久化,
        // 崩溃后 config.json 指向一个内容还没落地的 inode。
        f.sync_all()?;
        // 兜底:若残留的旧 tmp 曾以更宽权限存在(open 的 mode 对既有文件不生效),
        // 显式拉回 0600。新建文件此处是幂等 no-op。
        std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600))?;
    }
    #[cfg(not(unix))]
    {
        std::fs::write(&tmp, &data)?;
    }
    // 原子替换。Rust 的 std::fs::rename 在 Windows 上也会覆盖既有目标。
    std::fs::rename(&tmp, &path)?;
    Ok(())
}

/// 统一的"改内存 → 落盘 → 失败则整体回滚"helper。
///
/// 收敛此前"先改内存、落盘失败只把错误透传给前端"的 7 个命令
/// (`set_asr_engine`/`save_asr_params`/`save_llm_settings`/`save_template`/
/// `delete_template`/`set_active_template`/`save_hotword_groups`,均在
/// `lib.rs`),使它们与 `persist_theme`/`persist_general_settings`
/// (`lib.rs`)、`persist_kind_accel`/`persist_trigger_mode`(`shortcuts.rs`)
/// 一致——内存与磁盘要么都是新值、要么都是旧值,不会出现"UI 提示保存失败,
/// 但内存里的 `AppConfig` 早已是新值"这种裂缝(那两处命令与本 helper 各自
/// 独立维护,没有强行合并——它们已有测试且字段少,合并收益不大,见
/// 顶部说明的"可选"取舍)。
///
/// 快照策略:克隆整份 `AppConfig`(而非只挑受影响的字段)。配置体量小,克隆
/// 开销可忽略,换来的是"新增字段/漏拷贝导致回滚不完整"这类 bug 从设计上
/// 不可能发生——比每个命令手写字段级回滚更省事也更安全。
///
/// `mutate` 的签名是 `FnOnce(&mut AppConfig) -> Result<T, String>`,而不是
/// 任务描述草稿里给的裸 `T`——这是刻意调整:7 个命令里有几个(`save_asr_params`
/// 的分区解析、`save_template`/`delete_template`/`set_active_template` 的
/// id 校验)的校验逻辑与"具体改哪个字段"天然耦合在一起(例如
/// `upsert_template` 本身就是"查找/校验/写入"一体的函数),没法在调用本
/// helper 之前干净地拆成"先校验、再传入一个绝不出错的 mutate"。允许
/// `mutate` 内部提前 `return Err(..)`,本函数据此在**校验失败时也整体回滚
/// 快照并直接返回 `Err`、且不触发任何落盘**——与这些命令改造前"校验失败 =
/// 零副作用"的语义完全一致;只有 `mutate` 返回 `Ok` 才会尝试 `save`,
/// `save` 失败才会在错误文案里追加"设置未更改"。
pub fn persist_with_revert<T, F>(
    cfg_lock: &RwLock<AppConfig>,
    dir: &Path,
    mutate: F,
) -> Result<T, String>
where
    F: FnOnce(&mut AppConfig) -> Result<T, String>,
{
    let mut cfg = cfg_lock.write().unwrap();
    let snapshot = cfg.clone();
    let value = match mutate(&mut cfg) {
        Ok(v) => v,
        Err(e) => {
            // mutate 校验失败:无论它内部有没有留下部分改动,一律用快照整体
            // 覆盖回去,保证不落盘、不留半改状态。
            *cfg = snapshot;
            return Err(e);
        }
    };
    if let Err(e) = save(dir, &cfg) {
        *cfg = snapshot;
        return Err(format!("保存失败,设置未更改: {e}"));
    }
    Ok(value)
}

// 密钥存储已从系统钥匙串(`SecretStore`/`KeyringStore`/`MemStore`
// + keyring crate)整体迁回 config.json 字段——见 [`AppConfig::secret`] /
// [`AppConfig::set_secret`],无签名分发下钥匙串每次更新弹密码不可接受。

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn load_missing_returns_default() {
        let dir = tempfile::tempdir().unwrap();
        let cfg = load(dir.path());
        assert_eq!(cfg.asr_engine, "doubao");
        assert_eq!(cfg.shortcut_record, "CmdOrCtrl+Shift+Space");
        // 触发方式默认点击切换,快记面板键默认组合。
        assert_eq!(cfg.shortcut_trigger_mode, "toggle");
        assert_eq!(cfg.shortcut_open_panel, "CmdOrCtrl+Shift+M");
        assert_eq!(cfg.shortcut_open_today, "CmdOrCtrl+Shift+T");
        assert_eq!(cfg.doubao_app_id, "");
        // 5 个豆包连接字段的默认值必须与 asr::doubao 里同名常量对齐。
        assert_eq!(cfg.doubao_url, DOUBAO_WS_URL);
        assert_eq!(cfg.doubao_resource_id, DOUBAO_RESOURCE_ID);
        assert_eq!(cfg.doubao_model_name, MODEL_NAME);
        assert_eq!(cfg.doubao_model_version, MODEL_VERSION);
        assert_eq!(cfg.doubao_auth_mode, AUTH_MODE_LEGACY);
        // 默认跟随系统。
        assert_eq!(cfg.theme, "auto");
        // 提示音效、悬浮球默认都开启。
        assert!(cfg.play_sounds);
        assert!(cfg.show_ball);
        // 下载源默认官方,自定义前缀默认空。
        assert_eq!(cfg.download_source, DOWNLOAD_SOURCE_OFFICIAL);
        assert_eq!(cfg.download_mirror_prefix, "");
        // 关闭行为默认收进托盘,自定义音效默认未设置。
        assert_eq!(cfg.close_behavior, CLOSE_BEHAVIOR_TRAY);
        assert_eq!(cfg.custom_sound_file, "");
    }
    #[test]
    fn old_config_json_without_new_fields_still_loads() {
        // 模拟早期版本落盘的旧 config.json(没有本次新增的 5 个豆包字段,也没有
        // 新增的 theme/play_sounds/show_ball 字段),容器级
        // #[serde(default)] 必须补齐为 AppConfig::default() 的值。
        let dir = tempfile::tempdir().unwrap();
        let legacy_json = r#"{"asr_engine":"doubao","doubao_app_id":"old-id","shortcut_record":"CmdOrCtrl+Shift+Space"}"#;
        std::fs::write(dir.path().join("config.json"), legacy_json).unwrap();
        let cfg = load(dir.path());
        assert_eq!(cfg.doubao_app_id, "old-id");
        assert_eq!(cfg.doubao_url, DOUBAO_WS_URL);
        assert_eq!(cfg.doubao_resource_id, DOUBAO_RESOURCE_ID);
        assert_eq!(cfg.doubao_model_name, MODEL_NAME);
        assert_eq!(cfg.doubao_model_version, MODEL_VERSION);
        assert_eq!(cfg.doubao_auth_mode, AUTH_MODE_LEGACY);
        assert_eq!(cfg.theme, "auto");
        assert!(cfg.play_sounds);
        assert!(cfg.show_ball);
        // 新增字段同样靠容器级 #[serde(default)] 补齐。
        assert_eq!(cfg.shortcut_trigger_mode, "toggle");
        assert_eq!(cfg.shortcut_open_panel, "CmdOrCtrl+Shift+M");
        assert_eq!(cfg.shortcut_open_today, "CmdOrCtrl+Shift+T");
        // 新增字段同样靠容器级 #[serde(default)] 补齐。
        assert_eq!(cfg.download_source, DOWNLOAD_SOURCE_OFFICIAL);
        assert_eq!(cfg.download_mirror_prefix, "");
        // 新增字段同样靠容器级 #[serde(default)] 补齐。
        assert_eq!(cfg.close_behavior, CLOSE_BEHAVIOR_TRAY);
        assert_eq!(cfg.custom_sound_file, "");
    }
    #[test]
    fn theme_validation() {
        assert!(is_valid_theme("light"));
        assert!(is_valid_theme("dark"));
        assert!(is_valid_theme("auto"));
        assert!(!is_valid_theme("system"));
        assert!(!is_valid_theme(""));
    }
    #[test]
    fn trigger_mode_validation() {
        assert!(is_valid_trigger_mode("toggle"));
        assert!(is_valid_trigger_mode("hold"));
        // 未知取值(含大小写变体)一律拒绝。
        assert!(!is_valid_trigger_mode("Toggle"));
        assert!(!is_valid_trigger_mode("HOLD"));
        assert!(!is_valid_trigger_mode(""));
    }
    #[test]
    fn download_source_validation() {
        assert!(is_valid_download_source("official"));
        assert!(is_valid_download_source("mirror"));
        assert!(is_valid_download_source("custom"));
        // 未知取值(含大小写变体)一律拒绝。
        assert!(!is_valid_download_source("Official"));
        assert!(!is_valid_download_source("hf-mirror"));
        assert!(!is_valid_download_source(""));
    }
    #[test]
    fn asr_engine_validation() {
        // 豆包 + 五个本地引擎受支持。
        assert!(is_valid_asr_engine("doubao"));
        assert!(is_valid_asr_engine("sense_voice"));
        assert!(is_valid_asr_engine("zipformer"));
        assert!(is_valid_asr_engine("zipformer_zh"));
        assert!(is_valid_asr_engine("funasr_nano"));
        assert!(is_valid_asr_engine("qwen3_asr"));
        // 未知取值一律拒绝(含驼峰/连字符变体)。
        assert!(!is_valid_asr_engine("SenseVoice"));
        assert!(!is_valid_asr_engine("sense-voice"));
        assert!(!is_valid_asr_engine(""));
    }
    #[test]
    fn save_then_load_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let mut cfg = AppConfig::default();
        cfg.doubao_app_id = "12345".into();
        cfg.doubao_auth_mode = "apikey".into();
        save(dir.path(), &cfg).unwrap();
        assert_eq!(load(dir.path()), cfg);
    }

    #[test]
    fn save_is_atomic_leaves_no_temp_and_overwrites_cleanly() {
        // 原子写——每次 save 后临时文件应已被 rename 掉、不残留;二次
        // save 覆盖后 load 得到新值(不因"直接 truncate 覆盖"而有半截风险)。
        let dir = tempfile::tempdir().unwrap();
        let mut cfg = AppConfig::default();
        cfg.doubao_app_id = "first".into();
        save(dir.path(), &cfg).unwrap();
        assert!(!dir.path().join("config.json.tmp").exists(), "save 后不应残留 .tmp");
        cfg.doubao_app_id = "second".into();
        save(dir.path(), &cfg).unwrap(); // 覆盖既有 config.json
        assert!(!dir.path().join("config.json.tmp").exists());
        assert_eq!(load(dir.path()).doubao_app_id, "second");
    }
    #[test]
    fn shortcuts_roundtrip() {
        // rebind/set_trigger_mode 落盘的四个字段——显式设为非默认值,验证
        // roundtrip 不悄悄回退到默认值。
        let dir = tempfile::tempdir().unwrap();
        let mut cfg = AppConfig::default();
        cfg.shortcut_record = "CmdOrCtrl+Shift+R".into();
        cfg.shortcut_trigger_mode = "hold".into();
        cfg.shortcut_open_panel = "CmdOrCtrl+Alt+M".into();
        cfg.shortcut_open_today = "CmdOrCtrl+Alt+T".into();
        save(dir.path(), &cfg).unwrap();
        let loaded = load(dir.path());
        assert_eq!(loaded.shortcut_record, "CmdOrCtrl+Shift+R");
        assert_eq!(loaded.shortcut_trigger_mode, "hold");
        assert_eq!(loaded.shortcut_open_panel, "CmdOrCtrl+Alt+M");
        assert_eq!(loaded.shortcut_open_today, "CmdOrCtrl+Alt+T");
        assert_eq!(loaded, cfg);
    }
    // ── accelerator 向后兼容/迁移规则 ───────────────────────────────────
    #[test]
    fn v023_default_accelerators_parse_under_new_engine() {
        // 默认值(旧格式)必须在新引擎下解析非空——否则升级后默认键失效。
        let cfg = AppConfig::default();
        assert!(crate::hotkey::parse_hotkey_string(&cfg.shortcut_record).is_some());
        assert!(crate::hotkey::parse_hotkey_string(&cfg.shortcut_open_panel).is_some());
        assert!(crate::hotkey::parse_hotkey_string(&cfg.shortcut_open_today).is_some());
    }

    #[test]
    fn v023_legacy_and_new_accelerator_formats_coexist() {
        // 旧 CmdOrCtrl 格式 + 新 sided 格式都能解析(升级后无需迁移数据)。
        assert!(crate::hotkey::parse_hotkey_string("CmdOrCtrl+Shift+Space").is_some());
        assert!(crate::hotkey::parse_hotkey_string("AltRight+MetaRight").is_some());
        assert!(crate::hotkey::parse_hotkey_string("Fn").is_some());
    }

    #[test]
    fn v023_config_with_new_sided_accelerator_round_trips_on_disk() {
        let dir = tempfile::tempdir().unwrap();
        let mut cfg = AppConfig::default();
        cfg.shortcut_record = "AltRight+MetaRight".into();
        save(dir.path(), &cfg).unwrap();
        assert_eq!(load(dir.path()).shortcut_record, "AltRight+MetaRight");
    }
    #[test]
    fn general_settings_roundtrip() {
        // save_general_settings(play_sounds, show_ball) 落盘的两个字段——
        // 显式设为非默认值(false),验证 roundtrip 不悄悄回退到默认值。
        let dir = tempfile::tempdir().unwrap();
        let mut cfg = AppConfig::default();
        cfg.play_sounds = false;
        cfg.show_ball = false;
        save(dir.path(), &cfg).unwrap();
        let loaded = load(dir.path());
        assert!(!loaded.play_sounds);
        assert!(!loaded.show_ball);
        assert_eq!(loaded, cfg);
    }
    #[test]
    fn download_source_save_then_load_roundtrip() {
        // save_download_source(source, mirror_prefix) 落盘的两个字段——显式设
        // 为非默认值,验证 roundtrip 不悄悄回退到默认值。
        let dir = tempfile::tempdir().unwrap();
        let mut cfg = AppConfig::default();
        cfg.download_source = DOWNLOAD_SOURCE_CUSTOM.into();
        cfg.download_mirror_prefix = "https://my-proxy.example/".into();
        save(dir.path(), &cfg).unwrap();
        let loaded = load(dir.path());
        assert_eq!(loaded.download_source, DOWNLOAD_SOURCE_CUSTOM);
        assert_eq!(loaded.download_mirror_prefix, "https://my-proxy.example/");
        assert_eq!(loaded, cfg);
    }
    // ── close_behavior ──────────────────────────────────────────────────
    #[test]
    fn close_behavior_validation() {
        assert!(is_valid_close_behavior("tray"));
        assert!(is_valid_close_behavior("quit"));
        // 未知取值(含大小写变体)一律拒绝。
        assert!(!is_valid_close_behavior("Quit"));
        assert!(!is_valid_close_behavior("minimize"));
        assert!(!is_valid_close_behavior(""));
    }
    #[test]
    fn close_behavior_save_then_load_roundtrip() {
        // save_close_behavior(behavior) 落盘的字段——显式设为非默认值,验证
        // roundtrip 不悄悄回退到默认值 "tray"。
        let dir = tempfile::tempdir().unwrap();
        let mut cfg = AppConfig::default();
        cfg.close_behavior = CLOSE_BEHAVIOR_QUIT.into();
        save(dir.path(), &cfg).unwrap();
        let loaded = load(dir.path());
        assert_eq!(loaded.close_behavior, CLOSE_BEHAVIOR_QUIT);
        assert_eq!(loaded, cfg);
    }
    // ── custom_sound_file ────────────────────────────────────────────────
    #[test]
    fn custom_sound_extension_validation() {
        assert!(is_valid_sound_extension("wav"));
        assert!(is_valid_sound_extension("mp3"));
        // 大小写不敏感。
        assert!(is_valid_sound_extension("WAV"));
        assert!(is_valid_sound_extension("Mp3"));
        // 未在白名单里的扩展名一律拒绝。
        assert!(!is_valid_sound_extension("ogg"));
        assert!(!is_valid_sound_extension("m4a"));
        assert!(!is_valid_sound_extension(""));
    }
    #[test]
    fn custom_sound_size_validation() {
        assert!(is_valid_sound_size(0));
        assert!(is_valid_sound_size(CUSTOM_SOUND_MAX_BYTES));
        assert!(!is_valid_sound_size(CUSTOM_SOUND_MAX_BYTES + 1));
    }
    #[test]
    fn custom_sound_file_save_then_load_roundtrip() {
        // set_custom_sound 落盘的字段——显式设为非默认值,验证 roundtrip 不
        // 悄悄回退到默认值(空串)。
        let dir = tempfile::tempdir().unwrap();
        let mut cfg = AppConfig::default();
        cfg.custom_sound_file = "custom.wav".into();
        save(dir.path(), &cfg).unwrap();
        let loaded = load(dir.path());
        assert_eq!(loaded.custom_sound_file, "custom.wav");
        assert_eq!(loaded, cfg);
    }
    #[test]
    fn secret_kind_whitelist_accepts_known_kinds() {
        assert!(is_valid_secret_kind(SECRET_DOUBAO_TOKEN));
        assert!(is_valid_secret_kind(SECRET_DOUBAO_API_KEY));
        // 各已知 LLM 服务商各自的 llm_key_<provider> 全部放行。
        for p in crate::llm::provider_presets() {
            assert!(is_valid_secret_kind(&crate::llm::key_name(p.id)));
        }
    }

    #[test]
    fn secret_kind_whitelist_rejects_unknown_kinds() {
        // 前缀对但服务商不在预设表里 → 仍然拒绝,不当成"合法只是没存"。
        assert!(!is_valid_secret_kind("llm_key_unknown"));
        assert!(!is_valid_secret_kind("llm_key_"));
        // 任意拼造的 kind、空字符串、貌似相关但不精确匹配的变体均拒绝。
        assert!(!is_valid_secret_kind("arbitrary_keyring_entry"));
        assert!(!is_valid_secret_kind(""));
        assert!(!is_valid_secret_kind("doubao_token_extra"));
        assert!(!is_valid_secret_kind("DOUBAO_TOKEN"));
    }

    #[test]
    fn secret_get_set_roundtrip_all_kinds() {
        // 密钥经 config 字段读写。三类 kind 各存各取、互不串扰。
        let mut cfg = AppConfig::default();
        // 默认全部未配置 → None。
        assert!(cfg.secret(SECRET_DOUBAO_TOKEN).is_none());
        assert!(cfg.secret(SECRET_DOUBAO_API_KEY).is_none());
        assert!(cfg.secret(&crate::llm::key_name("kimi")).is_none());

        assert!(cfg.set_secret(SECRET_DOUBAO_TOKEN, "tok-123"));
        assert!(cfg.set_secret(SECRET_DOUBAO_API_KEY, "vk-456"));
        assert!(cfg.set_secret(&crate::llm::key_name("kimi"), "sk-abc"));

        assert_eq!(cfg.secret(SECRET_DOUBAO_TOKEN).as_deref(), Some("tok-123"));
        assert_eq!(cfg.secret(SECRET_DOUBAO_API_KEY).as_deref(), Some("vk-456"));
        assert_eq!(
            cfg.secret(&crate::llm::key_name("kimi")).as_deref(),
            Some("sk-abc")
        );
        // 写入的确落在各自字段上。
        assert_eq!(cfg.doubao_access_token, "tok-123");
        assert_eq!(cfg.doubao_api_key, "vk-456");
        assert_eq!(cfg.llm.key_per_provider.get("kimi").unwrap(), "sk-abc");
    }

    #[test]
    fn secret_empty_string_reads_as_unset() {
        // 空串 = 未配置(与旧 keyring 的"无条目 = None"语义一致):写空串后
        // secret() 回 None,*_key_status 据此判定"未保存"。
        let mut cfg = AppConfig::default();
        assert!(cfg.set_secret(SECRET_DOUBAO_TOKEN, ""));
        assert!(cfg.secret(SECRET_DOUBAO_TOKEN).is_none());
    }

    #[test]
    fn set_secret_rejects_unknown_kind_and_provider() {
        let mut cfg = AppConfig::default();
        // 未知 kind / 未知 provider 一律不写、返回 false。
        assert!(!cfg.set_secret("arbitrary_entry", "x"));
        assert!(!cfg.set_secret("llm_key_unknown", "x"));
        assert!(cfg.llm.key_per_provider.is_empty());
        assert!(cfg.secret("arbitrary_entry").is_none());
    }

    #[cfg(unix)]
    #[test]
    fn save_sets_0600_permissions_on_unix() {
        // config.json 含密钥明文,Unix 下落盘即 0600(仅当前用户)。
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        save(dir.path(), &AppConfig::default()).unwrap();
        let mode = std::fs::metadata(dir.path().join("config.json"))
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(mode & 0o777, 0o600, "实际模式: {:o}", mode & 0o777);
        // 再存一次仍是 0600(覆盖"文件已存在"路径,mode 对既有文件不生效时
        // 靠 set_permissions 兜底)。
        save(dir.path(), &AppConfig::default()).unwrap();
        let mode2 = std::fs::metadata(dir.path().join("config.json"))
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(mode2 & 0o777, 0o600, "二次落盘实际模式: {:o}", mode2 & 0o777);
    }

    #[cfg(unix)]
    #[test]
    fn save_creates_file_0600_from_birth() {
        // Item 2:首次创建(此前磁盘上没有 config.json)就应是 0600,而不是
        // 靠落盘后的 set_permissions 补救——OpenOptions 的 mode(0o600) 保证
        // 创建瞬间就无 group/other 可读窗口。先断言文件确实不存在,再单次
        // save 后立即校验权限。
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.json");
        assert!(!path.exists(), "前置条件:config.json 不应预先存在");
        save(dir.path(), &AppConfig::default()).unwrap();
        let mode = std::fs::metadata(&path).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600, "首次创建即应 0600,实际: {:o}", mode & 0o777);
    }

    #[test]
    fn secret_survives_save_load_roundtrip() {
        // 密钥随整份 config.json 落盘并能读回(替代钥匙串)。
        let dir = tempfile::tempdir().unwrap();
        let mut cfg = AppConfig::default();
        cfg.set_secret(SECRET_DOUBAO_TOKEN, "tok-persist");
        cfg.set_secret(&crate::llm::key_name("deepseek"), "sk-persist");
        save(dir.path(), &cfg).unwrap();
        // 明文确实落在磁盘上的 config.json 里(不再进钥匙串)。
        let raw = std::fs::read_to_string(dir.path().join("config.json")).unwrap();
        assert!(raw.contains("tok-persist"));
        assert!(raw.contains("sk-persist"));
        let loaded = load(dir.path());
        assert_eq!(loaded.secret(SECRET_DOUBAO_TOKEN).as_deref(), Some("tok-persist"));
        assert_eq!(
            loaded.secret(&crate::llm::key_name("deepseek")).as_deref(),
            Some("sk-persist")
        );
        assert_eq!(loaded, cfg);
    }

    #[test]
    fn redacted_blanks_all_secret_fields() {
        // get_config 下发的副本必须剔除全部密钥,即便 stored config 里都存了
        // (恢复"配置下发不含密钥"不变式;config.json 直存明文)。
        let mut cfg = AppConfig::default();
        cfg.set_secret(SECRET_DOUBAO_TOKEN, "tok-secret");
        cfg.set_secret(SECRET_DOUBAO_API_KEY, "vk-secret");
        cfg.set_secret(&crate::llm::key_name("deepseek"), "sk-secret");
        cfg.set_secret(&crate::llm::key_name("kimi"), "sk-kimi");
        // 一个非密钥字段设成非默认值,验证 redacted 只剔密钥、不动其它配置。
        cfg.doubao_app_id = "app-123".into();

        let red = cfg.redacted();
        // 三类密钥全部剔除(豆包两字段置空串、key_per_provider 整表清空)。
        assert!(red.doubao_access_token.is_empty());
        assert!(red.doubao_api_key.is_empty());
        assert!(red.llm.key_per_provider.is_empty());
        assert!(red.secret(SECRET_DOUBAO_TOKEN).is_none());
        assert!(red.secret(SECRET_DOUBAO_API_KEY).is_none());
        assert!(red.secret(&crate::llm::key_name("deepseek")).is_none());
        // 非密钥字段原样保留。
        assert_eq!(red.doubao_app_id, "app-123");
        // 序列化产物里绝不含任何明文密钥。
        let json = serde_json::to_string(&red).unwrap();
        assert!(!json.contains("tok-secret"));
        assert!(!json.contains("vk-secret"));
        assert!(!json.contains("sk-secret"));
        assert!(!json.contains("sk-kimi"));
        // 原 config 不被修改(redacted 返回副本,不就地清空)。
        assert_eq!(cfg.secret(SECRET_DOUBAO_TOKEN).as_deref(), Some("tok-secret"));
        assert_eq!(
            cfg.secret(&crate::llm::key_name("deepseek")).as_deref(),
            Some("sk-secret")
        );
    }

    #[test]
    fn asr_params_defaults_match_matrix() {
        // 抽查各分区关键默认值 = 设计稿参数矩阵。
        let cfg = AppConfig::default();
        assert!(cfg.doubao_params.enable_nonstream); // 二遍识别默认开
        assert_eq!(cfg.doubao_params.result_type, "full");
        assert_eq!(cfg.doubao_params.ssd_version, "200");
        assert!(cfg.doubao_custom_fields.is_empty());
        assert!(cfg.sense_voice_params.use_itn);
        assert_eq!(cfg.sense_voice_params.language, "auto");
        assert_eq!(cfg.zipformer_params.max_active_paths, 16);
        assert_eq!(cfg.zipformer_params.modeling_unit, "cjkchar+bpe");
        assert_eq!(cfg.funasr_params.max_new_tokens, 512);
        assert!(cfg.funasr_params.itn);
        assert_eq!(cfg.qwen3_params.max_total_len, 512);
        assert_eq!(cfg.qwen3_params.max_new_tokens, 128);
        assert_eq!(cfg.asr_common.num_threads, 2);
        assert_eq!(cfg.asr_common.provider, "cpu");
        assert_eq!(cfg.asr_common.punctuation_mode, "auto");
        assert!((cfg.asr_common.vad_threshold - 0.5).abs() < f32::EPSILON);
    }

    #[test]
    fn asr_params_save_then_load_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let mut c = AppConfig::default();
        c.asr_engine = "sense_voice".into();
        c.doubao_params.enable_punc = false;
        c.doubao_params.language = "zh-CN".into();
        c.doubao_custom_fields
            .push(("vad_mode".into(), "semantic".into()));
        c.sense_voice_params.use_itn = false;
        c.zipformer_params.max_active_paths = 8;
        c.funasr_params.itn = false;
        c.qwen3_params.seed = 7;
        c.asr_common.num_threads = 8;
        c.asr_common.provider = "coreml".into();
        save(dir.path(), &c).unwrap();
        assert_eq!(load(dir.path()), c);
    }

    #[test]
    fn old_config_without_asr_params_backfills_defaults() {
        // 旧 config.json(无本节字段)→ 容器级 #[serde(default)] 补齐为默认。
        let dir = tempfile::tempdir().unwrap();
        let legacy = r#"{"asr_engine":"doubao","doubao_app_id":"x"}"#;
        std::fs::write(dir.path().join("config.json"), legacy).unwrap();
        let cfg = load(dir.path());
        assert_eq!(cfg.doubao_app_id, "x");
        assert!(cfg.doubao_params.enable_nonstream);
        assert_eq!(cfg.asr_common.num_threads, 2);
        assert_eq!(cfg.qwen3_params.max_new_tokens, 128);
        assert!(cfg.doubao_custom_fields.is_empty());
    }

    #[test]
    fn llm_settings_defaults_match_brief() {
        let cfg = AppConfig::default();
        assert_eq!(cfg.llm.provider, "deepseek");
        assert_eq!(
            cfg.llm.model_per_provider.get("deepseek").unwrap(),
            "deepseek-chat"
        );
        assert_eq!(
            cfg.llm.model_per_provider.get("tongyi").unwrap(),
            "qwen-plus"
        );
        assert_eq!(
            cfg.llm.model_per_provider.get("doubao").unwrap(),
            "doubao-1.5-pro-32k"
        );
        assert_eq!(
            cfg.llm.model_per_provider.get("kimi").unwrap(),
            "moonshot-v1-8k"
        );
        assert_eq!(
            cfg.llm.model_per_provider.get("siliconflow").unwrap(),
            "deepseek-ai/DeepSeek-V3"
        );
        assert_eq!(
            cfg.llm.model_per_provider.get("ollama").unwrap(),
            "qwen2.5:7b"
        );
        assert_eq!(cfg.llm.model_per_provider.get("custom").unwrap(), "");
        assert_eq!(cfg.llm.base_url_custom, "");
        // 参数分商保存:默认空 map,读取经 params_for 兜底
        // 到显式给定的数字(与设计稿画面上的 0.9/2048 不同,详见 llm.rs
        // 顶部文档注释里的取舍说明;这里锁住这个取值,防止日后被悄悄
        // "纠正"回设计稿数字)。
        assert!(cfg.llm.params_per_provider.is_empty());
        let p = cfg.llm.params_for("deepseek");
        assert!((p.temperature.unwrap() - 0.2).abs() < f32::EPSILON);
        assert!((p.top_p.unwrap() - 1.0).abs() < f32::EPSILON);
        assert_eq!(p.max_tokens, Some(1024));
        assert_eq!(cfg.llm.active_template_id, "classroom");
        assert_eq!(cfg.llm.templates.len(), 2);
        assert!(cfg.llm.templates[0].builtin);
        assert_eq!(cfg.llm.templates[0].id, "classroom");
        assert!(cfg.llm.templates[1].builtin);
        assert_eq!(cfg.llm.templates[1].id, "parent_contact");
    }

    #[test]
    fn llm_settings_save_then_load_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let mut cfg = AppConfig::default();
        cfg.llm.provider = "kimi".into();
        cfg.llm
            .model_per_provider
            .insert("kimi".into(), "moonshot-v1-32k".into());
        cfg.llm.base_url_custom = "https://proxy.example/v1".into();
        cfg.llm.params_per_provider.insert(
            "kimi".into(),
            LlmParams {
                temperature: Some(0.5),
                top_p: Some(1.0),
                max_tokens: None,
            },
        );
        cfg.llm.active_template_id = "parent_contact".into();
        cfg.llm.templates.push(Template {
            id: "hw".into(),
            name: "作业讲评".into(),
            body: "按题目归纳共性错误和易错点。".into(),
            builtin: false,
        });
        save(dir.path(), &cfg).unwrap();
        let loaded = load(dir.path());
        assert_eq!(loaded, cfg);
        // 分商读取:kimi 拿到显式存的参数,其他服务商兜底默认——无串扰。
        assert_eq!(loaded.llm.params_for("kimi").temperature, Some(0.5));
        assert_eq!(loaded.llm.params_for("kimi").max_tokens, None);
        assert_eq!(loaded.llm.params_for("deepseek").max_tokens, Some(1024));
    }

    #[test]
    fn old_config_without_llm_backfills_defaults() {
        // 旧 config.json(无 LLM 设置字段)→ 容器级 #[serde(default)] 补齐,
        // 内置模板照常种入,不会因为字段缺失变成空列表。
        let dir = tempfile::tempdir().unwrap();
        let legacy = r#"{"asr_engine":"doubao","doubao_app_id":"x"}"#;
        std::fs::write(dir.path().join("config.json"), legacy).unwrap();
        let cfg = load(dir.path());
        assert_eq!(cfg.llm.provider, "deepseek");
        assert_eq!(cfg.llm.templates.len(), 2);
        assert_eq!(cfg.llm.active_template_id, "classroom");
        assert_eq!(cfg.llm.params_for("deepseek").max_tokens, Some(1024));
    }

    #[test]
    fn legacy_global_llm_params_field_still_loads() {
        // 早期版本落盘的全局 `llm.params` 字段:serde 静默忽略未知字段,
        // 配置照常加载(provider 等其余字段不丢),生成参数回落默认——
        // pre-release 判定不做迁移。
        let dir = tempfile::tempdir().unwrap();
        let legacy = r#"{"llm":{"provider":"kimi","params":{"temperature":0.9,"top_p":0.5,"max_tokens":2048}}}"#;
        std::fs::write(dir.path().join("config.json"), legacy).unwrap();
        let cfg = load(dir.path());
        assert_eq!(cfg.llm.provider, "kimi");
        assert!(cfg.llm.params_per_provider.is_empty());
        assert_eq!(cfg.llm.params_for("kimi"), LlmParams::default());
    }

    #[test]
    fn upsert_template_empty_id_creates_with_uuid_and_builtin_false() {
        let mut templates = default_templates();
        let r = upsert_template(
            &mut templates,
            Template {
                id: "".into(),
                name: "作业讲评".into(),
                body: "按题目归纳共性错误。".into(),
                builtin: true, // 客户端硬塞 builtin=true 也会被强制翻回 false
            },
        );
        assert!(r.is_ok());
        assert_eq!(templates.len(), 3);
        let t = &templates[2];
        assert!(!t.id.is_empty());
        assert!(!t.builtin);
        assert_eq!(t.name, "作业讲评");
    }

    #[test]
    fn upsert_template_existing_id_updates_but_keeps_builtin() {
        let mut templates = default_templates();
        let r = upsert_template(
            &mut templates,
            Template {
                id: "classroom".into(),
                name: "课堂观察(改)".into(),
                body: "新正文".into(),
                builtin: false, // 客户端试图把内置翻成自定义 → 被忽略
            },
        );
        assert!(r.is_ok());
        assert_eq!(templates.len(), 2);
        assert_eq!(templates[0].name, "课堂观察(改)");
        assert_eq!(templates[0].body, "新正文");
        assert!(templates[0].builtin);
    }

    #[test]
    fn upsert_template_unknown_nonempty_id_is_rejected() {
        // 非空 id 未命中不再静默按客户端 id 建新,而是拒绝。
        let mut templates = default_templates();
        let r = upsert_template(
            &mut templates,
            Template {
                id: "made-up-id".into(),
                name: "x".into(),
                body: "y".into(),
                builtin: false,
            },
        );
        assert_eq!(r.unwrap_err(), "模板不存在: made-up-id");
        assert_eq!(templates.len(), 2);
    }

    #[test]
    fn hotword_groups_defaults_to_two_seed_groups() {
        let cfg = AppConfig::default();
        assert_eq!(cfg.hotword_groups.len(), 2);
        assert_eq!(cfg.hotword_groups[0].name, "学科词汇");
        assert_eq!(cfg.hotword_groups[0].words.len(), 6);
        assert!(cfg.hotword_groups[0].enabled);
        assert!(!cfg.hotword_groups[0].readonly);
        assert_eq!(cfg.hotword_groups[1].name, "课堂用语");
        assert_eq!(cfg.hotword_groups[1].words.len(), 3);
    }

    #[test]
    fn hotword_groups_save_then_load_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let mut cfg = AppConfig::default();
        cfg.hotword_groups.push(crate::hotwords::HotwordGroup {
            id: "custom-1".into(),
            name: "自建组".into(),
            enabled: false,
            words: vec!["张浩".into(), "小浩".into()],
            readonly: false,
        });
        cfg.hotword_groups[0].enabled = false;
        save(dir.path(), &cfg).unwrap();
        let loaded = load(dir.path());
        assert_eq!(loaded, cfg);
        assert_eq!(loaded.hotword_groups.len(), 3);
        assert!(!loaded.hotword_groups[0].enabled);
        assert_eq!(loaded.hotword_groups[2].name, "自建组");
    }

    #[test]
    fn old_config_without_hotwords_backfills_seed_groups() {
        // 旧 config.json(无热词库字段)→ 容器级 #[serde(default)] 补齐为两个
        // 种子组,不会悄悄变成空列表(否则老用户升级后引擎瞬间失去全部热词)。
        let dir = tempfile::tempdir().unwrap();
        let legacy = r#"{"asr_engine":"doubao","doubao_app_id":"x"}"#;
        std::fs::write(dir.path().join("config.json"), legacy).unwrap();
        let cfg = load(dir.path());
        assert_eq!(cfg.hotword_groups.len(), 2);
        assert_eq!(cfg.hotword_groups[0].name, "学科词汇");
    }

    #[test]
    fn asr_common_maps_to_engine_params() {
        let c = AsrCommon {
            num_threads: 5,
            provider: "coreml".into(),
            vad_threshold: 0.7,
            ..AsrCommon::default()
        };
        let d = c.asr_defaults();
        assert_eq!(d.num_threads, 5);
        assert_eq!(d.provider, "coreml");
        let v = c.vad_params();
        assert!((v.threshold - 0.7).abs() < f32::EPSILON);
        assert_eq!(v.num_threads, 5); // VAD 复用通用线程数/后端
        assert_eq!(v.provider, "coreml");
    }

    // ── persist_with_revert ──────────────────────────────────────────────

    /// 造一个"占了目录名的普通文件"——`save` 内部 `create_dir_all` 撞见
    /// 同名文件必然失败,以此制造"落盘失败"场景。镜像 `lib.rs`/`shortcuts.rs`
    /// 里的同名私有 helper。
    fn unwritable_config_dir(parent: &std::path::Path) -> std::path::PathBuf {
        let p = parent.join("occupied-by-a-file");
        std::fs::write(&p, b"x").unwrap();
        p
    }

    #[test]
    fn persist_with_revert_success_updates_memory_and_disk() {
        let dir = tempfile::tempdir().unwrap();
        let lock = RwLock::new(AppConfig::default());
        let result = persist_with_revert(&lock, dir.path(), |cfg| {
            cfg.doubao_app_id = "new-id".into();
            Ok::<i32, String>(42)
        });
        assert_eq!(result.unwrap(), 42);
        assert_eq!(lock.read().unwrap().doubao_app_id, "new-id");
        assert_eq!(load(dir.path()).doubao_app_id, "new-id");
    }

    #[test]
    fn persist_with_revert_save_failure_reverts_memory() {
        let dir = tempfile::tempdir().unwrap();
        let bad_dir = unwritable_config_dir(dir.path());
        let lock = RwLock::new(AppConfig::default());
        let before = lock.read().unwrap().clone();
        let err = persist_with_revert(&lock, &bad_dir, |cfg| {
            cfg.doubao_app_id = "should-not-stick".into();
            Ok::<(), String>(())
        })
        .unwrap_err();
        assert!(err.contains("未更改"), "错误文案要指明设置未更改: {err}");
        assert_eq!(*lock.read().unwrap(), before, "保存失败后内存必须整体回滚");
    }

    #[test]
    fn persist_with_revert_mutate_validation_error_skips_save_and_reverts() {
        // mutate 内部提前 Err(校验失败,例如未知取值)——不落盘、不留部分改动。
        let dir = tempfile::tempdir().unwrap();
        let lock = RwLock::new(AppConfig::default());
        let before = lock.read().unwrap().clone();
        let err = persist_with_revert(&lock, dir.path(), |cfg| {
            cfg.doubao_app_id = "partially-mutated".into();
            Err::<(), String>("校验失败".into())
        })
        .unwrap_err();
        assert_eq!(err, "校验失败");
        assert_eq!(*lock.read().unwrap(), before, "mutate 校验失败必须整体回滚");
        assert!(
            !dir.path().join("config.json").exists(),
            "mutate 校验失败不应触发任何落盘"
        );
    }

    // ── Template:容器级 #[serde(default)] ──────────────────────────────

    #[test]
    fn template_missing_future_field_still_loads_whole_config() {
        // 模拟"未来给 Template 加了一个新字段,但磁盘上还是旧格式"——
        // templates 数组里的元素缺这个假想字段,容器级 #[serde(default)]
        // 必须让 Template 自己补上默认值,而不是让整个 AppConfig 反序列化
        // 失败进而被 load() 静默重置成默认配置(见 Template 顶部文档)。
        let dir = tempfile::tempdir().unwrap();
        let legacy = r#"{
            "doubao_app_id": "keep-me",
            "llm": {
                "provider": "kimi",
                "templates": [
                    {"id": "classroom", "name": "课堂观察", "body": "旧正文"}
                ]
            }
        }"#;
        std::fs::write(dir.path().join("config.json"), legacy).unwrap();
        let cfg = load(dir.path());
        // 其它字段(包括同级的 llm.provider)没有因为 templates 元素缺字段
        // 而被牵连重置——这正是本测试要守住的行为。
        assert_eq!(cfg.doubao_app_id, "keep-me");
        assert_eq!(cfg.llm.provider, "kimi");
        assert_eq!(cfg.llm.templates.len(), 1);
        assert_eq!(cfg.llm.templates[0].id, "classroom");
        assert_eq!(cfg.llm.templates[0].name, "课堂观察");
        assert_eq!(cfg.llm.templates[0].body, "旧正文");
        // 缺失的 builtin 字段补齐为 Default(false)。
        assert!(!cfg.llm.templates[0].builtin);
    }

    #[test]
    fn template_default_matches_sibling_convention() {
        let t = Template::default();
        assert_eq!(t.id, "");
        assert_eq!(t.name, "");
        assert_eq!(t.body, "");
        assert!(!t.builtin);
    }
}
