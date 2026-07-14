//! AI 模型设置:单一 OpenAI 兼容客户端 + 服务商预设表 + 生成
//! 参数请求体组装。所有可以脱离网络验证的逻辑——请求体形状 / 预设表 / Ollama
//! 探活地址推导——都拆成纯函数并配单测(见下方 `tests`),真正发网络请求的
//! 只有 [`LlmClient::chat`],它在 `lib.rs::test_llm_connection` 命令里被调用。
//!
//! 服务商 ↔ Rust 侧 id 的映射:各 base_url 与
//! `config::LlmSettings.provider` / `model_per_provider` 的 key 完全一致。

use serde::{Deserialize, Serialize};
use std::time::Duration;

/// 生成参数——本产品新增字段(此前
/// 未暴露 temperature/top_p/max_tokens,前端用「本产品新增」chip 标注并收进
/// 折叠,默认收起)。三个字段都是 `Option`:`None` 时 [`build_request_body`]
/// 不写入该 JSON key(留给服务商自己的默认值),`max_tokens` 额外把 `Some(0)`
/// 也当作「不设上限」一并省略。
///
/// 默认值(temperature 0.2 / top_p 1.0 /
/// max_tokens 1024)——与设计稿 `settings.html` 界面上显示的 0.9 / 2048 不同,
/// 这是刻意的选择而非笔误:top_p=1.0 是"不做截断"的中性默认(比设计稿
/// 调过的 0.9 更保守/更少变量去解释),max_tokens=1024 对课堂口述整理成结构化
/// 事件这种输出量级也绰绰有余(设计稿正文自己也写"一堂课的口述通常 512 就够")。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct LlmParams {
    pub temperature: Option<f32>,
    pub top_p: Option<f32>,
    pub max_tokens: Option<u32>,
}

impl Default for LlmParams {
    fn default() -> Self {
        Self {
            temperature: Some(0.2),
            top_p: Some(1.0),
            max_tokens: Some(1024),
        }
    }
}

/// 服务商预设表。`id` 是
/// `config::LlmSettings.provider` / `model_per_provider` 的 key。派生
/// `Serialize` 是因为这张表本身就是 `list_llm_providers` 命令(lib.rs)的返回值
/// ——前端渲染服务商 pill 网格 / Base URL 只读展示 / Ollama 免 Key 提示直接读
/// 这份数据,不在 TS 里另起一份可能漂移的手抄副本。
#[derive(Debug, Clone, Copy, Serialize)]
pub struct ProviderPreset {
    pub id: &'static str,
    pub name: &'static str,
    /// OpenAI 兼容 base_url,不带尾部 `/chat/completions`(`LlmClient::chat`
    /// 自己拼接)。仅「自定义」为空串——那一项改读
    /// `LlmSettings.base_url_custom`(见 [`resolve_base_url`])。
    pub base_url: &'static str,
    pub default_model: &'static str,
    /// 本地 Ollama 默认无需 Key(其余 6 个都需要)。
    pub needs_key: bool,
}

pub const PROVIDER_PRESETS: &[ProviderPreset] = &[
    ProviderPreset {
        id: "deepseek",
        name: "DeepSeek",
        base_url: "https://api.deepseek.com/v1",
        default_model: "deepseek-chat",
        needs_key: true,
    },
    ProviderPreset {
        id: "tongyi",
        name: "通义千问",
        base_url: "https://dashscope.aliyuncs.com/compatible-mode/v1",
        default_model: "qwen-plus",
        needs_key: true,
    },
    ProviderPreset {
        id: "doubao",
        name: "豆包 · 方舟",
        base_url: "https://ark.cn-beijing.volces.com/api/v3",
        default_model: "doubao-1.5-pro-32k",
        needs_key: true,
    },
    ProviderPreset {
        id: "kimi",
        name: "Kimi",
        base_url: "https://api.moonshot.cn/v1",
        default_model: "moonshot-v1-8k",
        needs_key: true,
    },
    ProviderPreset {
        id: "siliconflow",
        name: "硅基流动",
        base_url: "https://api.siliconflow.cn/v1",
        default_model: "deepseek-ai/DeepSeek-V3",
        needs_key: true,
    },
    ProviderPreset {
        id: "openai",
        name: "OpenAI",
        base_url: "https://api.openai.com/v1",
        default_model: "gpt-4.1-mini",
        needs_key: true,
    },
    ProviderPreset {
        id: "anthropic",
        name: "Anthropic",
        base_url: "https://api.anthropic.com/v1",
        default_model: "claude-3-5-haiku-latest",
        needs_key: true,
    },
    ProviderPreset {
        id: "gemini",
        name: "Google Gemini",
        base_url: "https://generativelanguage.googleapis.com/v1beta/openai",
        default_model: "gemini-2.5-flash-lite",
        needs_key: true,
    },
    ProviderPreset {
        id: "openrouter",
        name: "OpenRouter",
        base_url: "https://openrouter.ai/api/v1",
        default_model: "openai/gpt-4o-mini",
        needs_key: true,
    },
    ProviderPreset {
        id: "ollama",
        name: "Ollama 本地",
        base_url: "http://localhost:11434/v1",
        default_model: "qwen2.5:7b",
        needs_key: false,
    },
    ProviderPreset {
        id: "custom",
        name: "自定义",
        base_url: "",
        default_model: "",
        needs_key: true,
    },
];

/// 纯函数:返回预设表(便于单测按长度/字段断言,无需知道内部常量名)。
pub fn provider_presets() -> &'static [ProviderPreset] {
    PROVIDER_PRESETS
}

pub fn find_provider(id: &str) -> Option<&'static ProviderPreset> {
    PROVIDER_PRESETS.iter().find(|p| p.id == id)
}

pub fn is_valid_provider(id: &str) -> bool {
    find_provider(id).is_some()
}

/// 该服务商 Key 的密钥 kind:`llm_key_<provider>`(config.json 里存于
/// `LlmSettings::key_per_provider`,从钥匙串迁回)。
pub fn key_name(provider: &str) -> String {
    format!("llm_key_{provider}")
}

/// 解析实际请求要用的 base_url:「自定义」读 `base_url_custom`,其余 6 个读
/// 预设表(忽略传入的 `base_url_custom`,固定服务商不可被自定义 URL 覆盖)。
/// 未知 provider id 视同自定义,兜底用 `base_url_custom`。
pub fn resolve_base_url(provider: &str, base_url_custom: &str) -> String {
    match find_provider(provider) {
        Some(p) if p.id != "custom" => p.base_url.to_string(),
        _ => base_url_custom.trim().to_string(),
    }
}

/// 由 base_url 幂等拼出 OpenAI 兼容 `/chat/completions` 端点。
/// 约定 base_url 是根地址(如 `.../v1`),但很多人习惯直接贴完整端点
/// (如 `.../v1/chat/completions`)——先去掉末尾可能已有的 `/chat/completions`
/// (及尾斜杠)再拼,两种写法都得到正确的单份路径,避免双份 `/chat/completions`
/// 导致的 404(真机验收发现自定义 provider 贴完整端点时中招)。
pub fn chat_completions_url(base_url: &str) -> String {
    let base = base_url.trim().trim_end_matches('/');
    let base = base
        .strip_suffix("/chat/completions")
        .unwrap_or(base)
        .trim_end_matches('/');
    format!("{base}/chat/completions")
}

/// Ollama 本地探活地址:GET `<root>/api/tags`。`base_url` 通常形如
/// `http://localhost:11434/v1`(OpenAI 兼容前缀),但 Ollama 原生的
/// `/api/tags` 挂在根路径下、不带 `/v1`——去掉末尾的 `/v1`(若有)后再拼接,
/// 这样自定义的 Ollama 兼容地址也能探活到正确路径。
pub fn ollama_tags_url(base_url: &str) -> String {
    let root = base_url.trim_end_matches('/');
    let root = root.strip_suffix("/v1").unwrap_or(root);
    format!("{root}/api/tags")
}

/// `test_llm_connection` 命令里 Ollama 探活失败时的错误消息前缀(用 `:`
/// 分隔机器可读 token 和人话文案)。前端据此判断展示安装引导卡而非通用错误
/// pill,而不是用脆弱的中文子串匹配——见 `LlmTab.tsx`。
pub const OLLAMA_NOT_FOUND: &str = "ollama_not_found";

/// 组装 [`OLLAMA_NOT_FOUND`] 错误消息(`lib.rs` 和这里的单测共用,避免两处
/// 文案漂移)。
pub fn ollama_not_found_message() -> String {
    format!("{OLLAMA_NOT_FOUND}:未检测到本地 Ollama,请先安装并启动后再试")
}

/// 组装 OpenAI 兼容 `/chat/completions` 请求体(纯函数,便于单测,不发网络)。
/// - `system` 为空/全空白时不生成 system message(测试连接用的极小 ping 省略
///   system,模板真正接入解析时才会带上)。
/// - 三个生成参数仅 `Some` 且「有意义」时写入:`max_tokens` 额外要求 > 0
///   (`Some(0)` 视为未设置,原则是"params included only when
///   Some/meaningful"）。
pub fn build_request_body(
    model: &str,
    system: &str,
    user: &str,
    params: &LlmParams,
) -> serde_json::Value {
    let mut messages = Vec::new();
    if !system.trim().is_empty() {
        messages.push(serde_json::json!({ "role": "system", "content": system }));
    }
    messages.push(serde_json::json!({ "role": "user", "content": user }));

    let mut body = serde_json::json!({ "model": model, "messages": messages });
    let map = body.as_object_mut().expect("body 构造时已是 object");
    if let Some(t) = params.temperature {
        map.insert("temperature".into(), serde_json::json!(t));
    }
    if let Some(p) = params.top_p {
        map.insert("top_p".into(), serde_json::json!(p));
    }
    if let Some(m) = params.max_tokens {
        if m > 0 {
            map.insert("max_tokens".into(), serde_json::json!(m));
        }
    }
    body
}

/// `test_llm_connection` 命令成功时的返回体(即
/// `Result<TestResult { ok, latency_ms, message }, String>`)。失败一律走
/// `Err(String)`——Ollama 探活失败带 [`OLLAMA_NOT_FOUND`] 前缀,其余失败
/// (网络错误/401 等)直接是 [`LlmClient::chat`] 折叠出的中文消息。
#[derive(Debug, Clone, Serialize)]
pub struct LlmTestResult {
    pub ok: bool,
    pub latency_ms: u64,
    pub message: String,
}

/// 单一 OpenAI 兼容客户端。`base_url` 不带尾部
/// `/chat/completions`(`chat` 自己拼接);`api_key` 为 `None`/空串时不带
/// `Authorization` 头(本地 Ollama 场景)。
pub struct LlmClient {
    pub base_url: String,
    pub api_key: Option<String>,
    pub model: String,
}

impl LlmClient {
    pub fn new(
        base_url: impl Into<String>,
        api_key: Option<String>,
        model: impl Into<String>,
    ) -> Self {
        Self {
            base_url: base_url.into(),
            api_key,
            model: model.into(),
        }
    }

    /// 发一次 chat completion。成功返回 `choices[0].message.content`；
    /// 失败(网络错误 / 非 2xx / 响应形状不对)一律折叠成中文 `Err` 消息，
    /// `test_llm_connection` 直接把这条消息透传给前端展示。
    pub async fn chat(
        &self,
        system: &str,
        user: &str,
        params: &LlmParams,
    ) -> Result<String, String> {
        let url = chat_completions_url(&self.base_url);
        let body = build_request_body(&self.model, system, user, params);
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(20))
            .build()
            .map_err(|e| format!("创建 HTTP 客户端失败: {e}"))?;
        let mut req = client.post(&url).json(&body);
        if let Some(key) = self.api_key.as_deref() {
            if !key.trim().is_empty() {
                req = req.bearer_auth(key.trim());
            }
        }
        // 连接层失败(DNS/连接/超时/TLS 等)折叠成**不含 URL/技术细节**的中文
        // 友好提示——真机验收反馈:原先把 reqwest 的 `error sending request for
        // url (...)` 连同完整端点直接抛给老师看,既看不懂又疑似泄露内部地址。
        // 原始错误只写日志供排查,不进 UI。按 timeout/connect 分类给不同指引。
        let resp = req.send().await.map_err(|e| {
            log::warn!("[classmemo] LLM 请求失败: {e}");
            if e.is_timeout() {
                "连接超时:AI 服务响应过慢,请稍后重试,或在设置里检查网络与服务商地址".to_string()
            } else if e.is_connect() {
                "无法连接 AI 服务:请检查网络,或在设置里确认服务商地址是否正确".to_string()
            } else {
                "请求 AI 服务失败:请检查网络与设置后重试".to_string()
            }
        })?;
        let status = resp.status();
        if !status.is_success() {
            // 非 2xx:折叠成**友好中文 + 状态码**,不把服务商返回的原始
            // JSON body 拼进 UI(真机反馈:404 时整条 `{"error":...}` 甩到 toast
            // 里又长又看不懂、还撑破样式)。原始 body 只写日志供排查。
            let text = resp.text().await.unwrap_or_default();
            if !text.is_empty() {
                log::warn!("[classmemo] LLM HTTP {status} body: {text}");
            }
            let hint = match status.as_u16() {
                401 | 403 => "API Key 无效或无权限,请检查设置里的密钥",
                404 => "接口地址不对,请检查设置里的服务商地址",
                429 => "请求过于频繁,请稍后再试",
                s if s >= 500 => "AI 服务暂时不可用,请稍后再试",
                _ => "AI 服务返回错误,请检查设置",
            };
            // 只取状态码数字(status 的 Display 会带标准英文原因短语,如
            // "404 Not Found",与"减少英文噪声"的初衷相悖)。
            return Err(format!("{hint}(HTTP {})", status.as_u16()));
        }
        let value: serde_json::Value = resp
            .json()
            .await
            .map_err(|e| format!("解析响应失败: {e}"))?;
        value["choices"][0]["message"]["content"]
            .as_str()
            .map(|s| s.to_string())
            .ok_or_else(|| "响应缺少 choices[0].message.content 字段".to_string())
    }
}

/// 当前 LLM 服务商配置是否可用(模型非空 + 除 ollama 外 Key 非空)。取原始
/// 字段而非 `AppConfig`,保持本模块与 `config` 模块的既有单向依赖(`config`
/// 依赖 `llm`,反过来不依赖)。热词兜底纠错(`correct_hotwords`)靠它短路
/// ——明知未配置就不必再白跑一次注定失败的请求。
pub fn is_llm_configured(provider: &str, model: &str, api_key: Option<&str>) -> bool {
    if model.trim().is_empty() {
        return false;
    }
    if provider == "ollama" {
        return true;
    }
    api_key.map(|k| !k.trim().is_empty()).unwrap_or(false)
}

/// 热词 LLM 兜底纠错的一次最佳努力调用:仅要求模型按热词表修正同音/近音
/// 错误(见 [`crate::hotwords::build_hotword_correction_prompt`])。任何失败
/// (网络错误 / 超时 / 空响应)一律回落原文——兜底纠错本身绝不能成为丢失
/// 已识别文本的风险点。调用方应先用
/// [`crate::hotwords::should_correct_hotwords`] 判断是否要走这一步。
pub async fn correct_hotwords(
    client: &LlmClient,
    params: &LlmParams,
    hotwords: &[String],
    raw_text: &str,
) -> String {
    if hotwords.is_empty() || raw_text.trim().is_empty() {
        return raw_text.to_string();
    }
    let prompt = crate::hotwords::build_hotword_correction_prompt(hotwords, raw_text);
    match client.chat("", &prompt, params).await {
        Ok(corrected) if !corrected.trim().is_empty() => corrected,
        _ => raw_text.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn provider_presets_cover_all_and_match_brief_urls() {
        let presets = provider_presets();
        assert_eq!(presets.len(), 11);
        assert_eq!(
            find_provider("deepseek").unwrap().base_url,
            "https://api.deepseek.com/v1"
        );
        assert_eq!(
            find_provider("tongyi").unwrap().base_url,
            "https://dashscope.aliyuncs.com/compatible-mode/v1"
        );
        assert_eq!(
            find_provider("doubao").unwrap().base_url,
            "https://ark.cn-beijing.volces.com/api/v3"
        );
        assert_eq!(
            find_provider("kimi").unwrap().base_url,
            "https://api.moonshot.cn/v1"
        );
        assert_eq!(
            find_provider("siliconflow").unwrap().base_url,
            "https://api.siliconflow.cn/v1"
        );
        assert_eq!(
            find_provider("ollama").unwrap().base_url,
            "http://localhost:11434/v1"
        );
        assert!(!find_provider("ollama").unwrap().needs_key);
        assert_eq!(
            find_provider("openai").unwrap().base_url,
            "https://api.openai.com/v1"
        );
        assert_eq!(
            find_provider("anthropic").unwrap().base_url,
            "https://api.anthropic.com/v1"
        );
        assert_eq!(
            find_provider("gemini").unwrap().base_url,
            "https://generativelanguage.googleapis.com/v1beta/openai"
        );
        assert_eq!(
            find_provider("openrouter").unwrap().base_url,
            "https://openrouter.ai/api/v1"
        );
        assert_eq!(find_provider("custom").unwrap().base_url, "");
        assert!(find_provider("unknown").is_none());
        assert!(is_valid_provider("kimi"));
        assert!(!is_valid_provider("unknown"));
    }

    #[test]
    fn key_name_is_namespaced_per_provider() {
        assert_eq!(key_name("deepseek"), "llm_key_deepseek");
        assert_eq!(key_name("custom"), "llm_key_custom");
    }

    #[test]
    fn resolve_base_url_uses_preset_except_for_custom() {
        assert_eq!(
            resolve_base_url("deepseek", "https://ignored"),
            "https://api.deepseek.com/v1"
        );
        assert_eq!(
            resolve_base_url("custom", "https://my-proxy.example/v1"),
            "https://my-proxy.example/v1"
        );
        assert_eq!(
            resolve_base_url("unknown", "https://fallback"),
            "https://fallback"
        );
    }

    #[test]
    fn ollama_tags_url_strips_v1_suffix() {
        assert_eq!(
            ollama_tags_url("http://localhost:11434/v1"),
            "http://localhost:11434/api/tags"
        );
        assert_eq!(
            ollama_tags_url("http://localhost:11434/v1/"),
            "http://localhost:11434/api/tags"
        );
        assert_eq!(
            ollama_tags_url("http://localhost:11434"),
            "http://localhost:11434/api/tags"
        );
    }

    #[test]
    fn chat_completions_url_is_idempotent() {
        // 根地址(约定写法)→ 追加单份路径。
        assert_eq!(
            chat_completions_url("https://api.deepseek.com/v1"),
            "https://api.deepseek.com/v1/chat/completions"
        );
        // 用户贴了完整端点(真机验收中招的情形)→ 不再双份。
        assert_eq!(
            chat_completions_url("https://api.aicodemirror.com/api/codex/backend-api/codex/v1/chat/completions"),
            "https://api.aicodemirror.com/api/codex/backend-api/codex/v1/chat/completions"
        );
        // 尾斜杠 / 端点带尾斜杠都归一。
        assert_eq!(
            chat_completions_url("https://x.com/v1/"),
            "https://x.com/v1/chat/completions"
        );
        assert_eq!(
            chat_completions_url("https://x.com/v1/chat/completions/"),
            "https://x.com/v1/chat/completions"
        );
    }

    #[test]
    fn ollama_not_found_message_carries_stable_prefix() {
        let msg = ollama_not_found_message();
        assert!(msg.starts_with(OLLAMA_NOT_FOUND));
        assert!(msg.contains("未检测到本地 Ollama"));
    }

    #[test]
    fn request_body_default_params_all_present() {
        let params = LlmParams::default();
        let body = build_request_body("deepseek-chat", "你是助手", "你好", &params);
        assert_eq!(body["model"], "deepseek-chat");
        assert_eq!(body["messages"][0]["role"], "system");
        assert_eq!(body["messages"][0]["content"], "你是助手");
        assert_eq!(body["messages"][1]["role"], "user");
        assert_eq!(body["messages"][1]["content"], "你好");
        assert!((body["temperature"].as_f64().unwrap() - 0.2).abs() < 1e-6);
        assert!((body["top_p"].as_f64().unwrap() - 1.0).abs() < 1e-6);
        assert_eq!(body["max_tokens"], 1024);
    }

    #[test]
    fn request_body_omits_system_when_empty_or_blank() {
        let params = LlmParams::default();
        let body = build_request_body("m", "", "ping", &params);
        assert_eq!(body["messages"].as_array().unwrap().len(), 1);
        assert_eq!(body["messages"][0]["role"], "user");
        let body2 = build_request_body("m", "   ", "ping", &params);
        assert_eq!(body2["messages"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn request_body_omits_none_and_zero_params() {
        let params = LlmParams {
            temperature: None,
            top_p: None,
            max_tokens: Some(0),
        };
        let body = build_request_body("m", "", "ping", &params);
        assert!(body.get("temperature").is_none());
        assert!(body.get("top_p").is_none());
        assert!(body.get("max_tokens").is_none());
    }

    #[test]
    fn request_body_partial_params_write_only_present_ones() {
        let params = LlmParams {
            temperature: Some(0.9),
            top_p: None,
            max_tokens: Some(256),
        };
        let body = build_request_body("m", "sys", "u", &params);
        assert!((body["temperature"].as_f64().unwrap() - 0.9).abs() < 1e-6);
        assert!(body.get("top_p").is_none());
        assert_eq!(body["max_tokens"], 256);
    }

    // ── LlmClient::chat 的 http 测试桩(「连接测试用 http 测试桩」)──
    //
    // models.rs::tests::stub_server 是为下载语义定制的(Range 头解析/分块
    // 写/截断/416),状态行只有 200/206/416 三种且 body 是字节流——chat
    // 需要的是任意状态行 + JSON body + 捕获请求报文(断言 Authorization 头),
    // 抽取复用要给它加一串与下载无关的参数、还得动它现有的 5 处调用点。
    // 按任务指示("若抽取过于侵入,允许在 llm.rs 里复制一个最小桩,注明"),
    // 这里复制一个 ~40 行的最小副本:监听一次请求,读完头 + Content-Length
    // 指定的 body,原样记录报文,回写指定状态行 + JSON body。

    use std::io::{Read as _, Write as _};
    use std::net::TcpListener;
    use std::sync::{Arc, Mutex};

    /// 返回 (端口, 捕获到的完整请求报文)。服务一次请求后线程自然退出。
    fn spawn_chat_stub(status_line: &'static str, body: &'static str) -> (u16, Arc<Mutex<String>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let captured = Arc::new(Mutex::new(String::new()));
        let captured2 = captured.clone();
        std::thread::spawn(move || {
            let Ok((mut stream, _)) = listener.accept() else {
                return;
            };
            let mut buf = Vec::new();
            let mut chunk = [0u8; 1024];
            // 读到头部结束,再按 Content-Length 补齐 body。
            let mut header_end = None;
            for _ in 0..64 {
                let n = stream.read(&mut chunk).unwrap_or(0);
                if n == 0 {
                    break;
                }
                buf.extend_from_slice(&chunk[..n]);
                if header_end.is_none() {
                    header_end = buf.windows(4).position(|w| w == b"\r\n\r\n").map(|p| p + 4);
                }
                if let Some(he) = header_end {
                    let text = String::from_utf8_lossy(&buf[..he]);
                    let content_len = text
                        .lines()
                        .find_map(|l| {
                            let (k, v) = l.split_once(':')?;
                            k.trim()
                                .eq_ignore_ascii_case("content-length")
                                .then(|| v.trim().parse::<usize>().ok())?
                        })
                        .unwrap_or(0);
                    if buf.len() >= he + content_len {
                        break;
                    }
                }
            }
            *captured2.lock().unwrap() = String::from_utf8_lossy(&buf).to_string();
            let resp = format!(
                "HTTP/1.1 {status_line}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            let _ = stream.write_all(resp.as_bytes());
        });
        (port, captured)
    }

    #[tokio::test]
    async fn chat_success_extracts_content_and_sends_auth_and_body() {
        let (port, captured) = spawn_chat_stub(
            "200 OK",
            r#"{"choices":[{"message":{"role":"assistant","content":"pong"}}]}"#,
        );
        let client = LlmClient::new(
            format!("http://127.0.0.1:{port}/v1"),
            Some("sk-test-secret".into()),
            "deepseek-chat",
        );
        let started = std::time::Instant::now();
        let out = client.chat("", "ping", &LlmParams::default()).await;
        let latency = started.elapsed();
        assert_eq!(out.unwrap(), "pong");
        // 本地回环往返,耗时应在秒级以内(sanity,防止误连了 20s 超时路径)。
        assert!(latency < Duration::from_secs(5));
        let req = captured.lock().unwrap().clone();
        assert!(
            req.starts_with("POST /v1/chat/completions HTTP/1.1"),
            "请求行不对: {req}"
        );
        assert!(
            req.contains("authorization: Bearer sk-test-secret")
                || req.contains("Authorization: Bearer sk-test-secret"),
            "缺 Authorization 头: {req}"
        );
        assert!(req.contains(r#""model":"deepseek-chat""#));
        assert!(req.contains(r#""content":"ping""#));
    }

    #[tokio::test]
    async fn chat_without_api_key_omits_authorization_header() {
        // Ollama 等免 Key 服务商:api_key 为 None 时,请求报文里不能出现
        // Authorization 头(哪怕是空值)——此前只有失败路径的桩测试顺带传了
        // None,没有一条测试专门断言"无 Key 时报文里完全没有这个头"。
        let (port, captured) = spawn_chat_stub(
            "200 OK",
            r#"{"choices":[{"message":{"role":"assistant","content":"pong"}}]}"#,
        );
        let client = LlmClient::new(format!("http://127.0.0.1:{port}"), None, "m");
        let out = client.chat("", "ping", &LlmParams::default()).await;
        assert_eq!(out.unwrap(), "pong");
        let req = captured.lock().unwrap().clone();
        assert!(
            !req.to_lowercase().contains("authorization"),
            "api_key 为 None 时请求报文不该含 Authorization 头: {req}"
        );
    }

    #[tokio::test]
    async fn chat_401_error_carries_key_hint_and_never_leaks_key() {
        let (port, _captured) = spawn_chat_stub("401 Unauthorized", r#"{"error":"invalid token"}"#);
        let client = LlmClient::new(
            format!("http://127.0.0.1:{port}/v1"),
            Some("sk-super-secret".into()),
            "m",
        );
        let err = client
            .chat("", "ping", &LlmParams::default())
            .await
            .unwrap_err();
        assert!(err.contains("401"), "缺状态码: {err}");
        assert!(err.contains("API Key"), "缺 Key 提示: {err}");
        // 错误串只由友好文案 + 状态码组成,绝不能把请求侧的密钥拼进去。
        assert!(!err.contains("sk-super-secret"), "错误串泄漏了密钥: {err}");
    }

    #[tokio::test]
    async fn chat_malformed_json_body_is_a_graceful_error() {
        let (port, _captured) = spawn_chat_stub("200 OK", "not-json{{{");
        let client = LlmClient::new(format!("http://127.0.0.1:{port}"), None, "m");
        let err = client
            .chat("", "ping", &LlmParams::default())
            .await
            .unwrap_err();
        assert!(
            err.contains("解析响应失败"),
            "非 JSON body 应折叠为解析错误: {err}"
        );
    }

    #[tokio::test]
    async fn chat_valid_json_missing_choices_is_a_graceful_error() {
        let (port, _captured) = spawn_chat_stub("200 OK", r#"{"object":"chat.completion"}"#);
        let client = LlmClient::new(format!("http://127.0.0.1:{port}"), None, "m");
        let err = client
            .chat("", "ping", &LlmParams::default())
            .await
            .unwrap_err();
        assert!(
            err.contains("choices[0].message.content"),
            "缺字段应指明字段路径: {err}"
        );
    }

    #[tokio::test]
    async fn chat_non_200_is_friendly_and_never_leaks_body_or_key() {
        // 非 2xx 折叠成友好中文 + 状态码,**不**把服务商原始
        // body(可能又长又含内部信息)甩进 UI 错误串——原始 body 只写日志。
        let (port, _captured) =
            spawn_chat_stub("500 Internal Server Error", r#"{"error":"upstream boom"}"#);
        let client = LlmClient::new(
            format!("http://127.0.0.1:{port}/v1"),
            Some("sk-super-secret".into()),
            "m",
        );
        let err = client
            .chat("", "ping", &LlmParams::default())
            .await
            .unwrap_err();
        assert!(err.contains("HTTP 500"), "缺状态码: {err}");
        assert!(
            !err.contains("upstream boom"),
            "原始响应 body 不该甩进 UI 错误串: {err}"
        );
        assert!(
            !err.contains("请检查 API Key"),
            "500 不该给 Key 提示: {err}"
        );
        assert!(!err.contains("sk-super-secret"), "错误串泄漏了密钥: {err}");
    }

    // ── is_llm_configured ────────────────────────────────────────────────

    #[test]
    fn llm_configured_requires_model() {
        assert!(!is_llm_configured("deepseek", "", Some("sk-x")));
        assert!(!is_llm_configured("deepseek", "   ", Some("sk-x")));
    }

    #[test]
    fn llm_configured_requires_key_except_ollama() {
        assert!(!is_llm_configured("deepseek", "deepseek-chat", None));
        assert!(!is_llm_configured("deepseek", "deepseek-chat", Some("")));
        assert!(is_llm_configured("deepseek", "deepseek-chat", Some("sk-x")));
        assert!(is_llm_configured("ollama", "qwen2.5:7b", None));
        assert!(is_llm_configured("ollama", "qwen2.5:7b", Some("")));
    }

    // ── correct_hotwords ─────────────────────────────────────────────────

    #[tokio::test]
    async fn correct_hotwords_returns_llm_output_on_success() {
        let (port, captured) = spawn_chat_stub(
            "200 OK",
            r#"{"choices":[{"message":{"role":"assistant","content":"张浩今天读了绘本"}}]}"#,
        );
        let client = LlmClient::new(format!("http://127.0.0.1:{port}"), None, "m");
        let hotwords = vec!["张浩".to_string(), "绘本".to_string()];
        let out = correct_hotwords(&client, &LlmParams::default(), &hotwords, "章浩今天读了会本").await;
        assert_eq!(out, "张浩今天读了绘本");
        let req = captured.lock().unwrap().clone();
        assert!(req.contains("章浩今天读了会本"), "{req}");
        assert!(req.contains("张浩"), "{req}");
    }

    #[tokio::test]
    async fn correct_hotwords_falls_back_to_raw_text_on_http_error() {
        let (port, _captured) = spawn_chat_stub("500 Internal Server Error", r#"{"error":"boom"}"#);
        let client = LlmClient::new(format!("http://127.0.0.1:{port}"), None, "m");
        let hotwords = vec!["张浩".to_string()];
        let out = correct_hotwords(&client, &LlmParams::default(), &hotwords, "章浩来了").await;
        assert_eq!(out, "章浩来了");
    }

    #[tokio::test]
    async fn correct_hotwords_falls_back_to_raw_text_on_empty_response() {
        let (port, _captured) = spawn_chat_stub(
            "200 OK",
            r#"{"choices":[{"message":{"role":"assistant","content":"   "}}]}"#,
        );
        let client = LlmClient::new(format!("http://127.0.0.1:{port}"), None, "m");
        let hotwords = vec!["张浩".to_string()];
        let out = correct_hotwords(&client, &LlmParams::default(), &hotwords, "章浩来了").await;
        assert_eq!(out, "章浩来了");
    }

    #[tokio::test]
    async fn correct_hotwords_skips_network_call_when_no_hotwords() {
        // 无热词表时直接短路回原文,不发请求(用一个不监听的端口断言:若真的
        // 发了请求,`chat` 会返回连接失败错误,但这里断言的是函数直接返回
        // 原文而不是把连接失败折叠成的错误消息)。
        let client = LlmClient::new("http://127.0.0.1:1", None, "m");
        let out = correct_hotwords(&client, &LlmParams::default(), &[], "原样文本").await;
        assert_eq!(out, "原样文本");
    }
}
