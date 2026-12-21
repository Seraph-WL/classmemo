use classmemo_core::TokenUsage;
use serde_json::{json, Value};

#[derive(Debug)]
pub(crate) struct ModelFault {
    code: &'static str,
    hint: &'static str,
    status: Option<u16>,
}
impl std::fmt::Display for ModelFault {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "[{}] {}", self.code, self.hint)?;
        if let Some(status) = self.status {
            write!(f, "（HTTP {status}）")?;
        }
        Ok(())
    }
}
impl std::error::Error for ModelFault {}

impl ModelFault {
    pub fn event(&self) -> Value {
        json!({"type":"model.diagnosis","code":self.code,"httpStatus":self.status})
    }
    pub fn timeout() -> Self {
        Self {
            code: "AI_TIMEOUT",
            hint: "模型服务请求超时，请稍后重试。",
            status: None,
        }
    }
    // Only inspect the bounded error envelope locally. Never return service text.
    pub fn classify(status: u16, data: &Value) -> Option<Self> {
        let e = data.get("error").unwrap_or(data);
        let message = [
            e.as_str(),
            e["code"].as_str(),
            e["type"].as_str(),
            e["message"].as_str(),
            e["msg"].as_str(),
        ]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase();
        let has = |terms: &[&str]| terms.iter().any(|s| message.contains(s));
        let (code, hint) = if status == 401
            || has(&[
                "invalid_api_key",
                "invalid api key",
                "invalidapikey",
                "authentication_error",
                "incorrect api key",
                "密钥错误",
                "鉴权失败",
            ]) {
            ("AI_KEY", "API Key 无效或已失效，请核对服务和密钥。")
        } else if status == 402
            || has(&[
                "insufficient_quota",
                "insufficient_balance",
                "insufficient balance",
                "arrearage",
                "accountoverdue",
                "billing_hard_limit",
                "credit balance",
                "余额不足",
                "欠费",
                "额度不足",
            ])
        {
            (
                "AI_BALANCE",
                "模型账户余额或可用额度不足，请查看服务商账户。",
            )
        } else if matches!(status, 408 | 504) || has(&["timeout", "timed out", "请求超时"]) {
            ("AI_TIMEOUT", "模型服务请求超时，请稍后重试。")
        } else if has(&[
            "not_activated",
            "not activated",
            "accessdenied",
            "not_open",
            "model_not_found",
            "modelnotopen",
            "未开通",
            "无权访问",
        ]) {
            (
                "AI_ACCESS",
                "模型未开通或没有访问权限，请核对模型名称和授权。",
            )
        } else if status == 429
            || has(&[
                "rate_limit",
                "ratelimit",
                "rate limit",
                "too many requests",
                "throttling",
                "限流",
            ])
        {
            ("AI_RATE", "请求过于频繁，请稍等片刻再试。")
        } else if matches!(status, 403 | 404) {
            (
                "AI_ACCESS",
                "模型未开通或没有访问权限，请核对接口和模型名称。",
            )
        } else {
            return None;
        };
        Some(Self {
            code,
            hint,
            status: Some(status),
        })
    }
}

pub fn usage(response: &Value) -> TokenUsage {
    let u = &response["usage"];
    let read = |candidates: &[&Value]| {
        candidates
            .iter()
            .find_map(|v| v.as_u64().filter(|n| *n <= 1_000_000_000))
    };
    let cached = read(&[
        &u["prompt_tokens_details"]["cached_tokens"],
        &u["prompt_cache_hit_tokens"],
        &u["input_tokens_details"]["cached_tokens"],
        &u["cache_read_input_tokens"],
    ]);
    let written = read(&[&u["cache_creation_input_tokens"]]);
    let input = read(&[
        &u["prompt_tokens"],
        &u["input_tokens"],
        &response["prompt_eval_count"],
    ]);
    let output = read(&[
        &u["completion_tokens"],
        &u["output_tokens"],
        &response["eval_count"],
    ]);
    // Anthropic reports reads/writes outside input. Other protocols include cache hits in input.
    let extra = if u.get("cache_read_input_tokens").is_some()
        || u.get("cache_creation_input_tokens").is_some()
    {
        cached.unwrap_or_default() + written.unwrap_or_default()
    } else {
        0
    };
    let total_input = input.unwrap_or_default() + extra;
    TokenUsage {
        requests: 1,
        unreported: u64::from(input.is_none() && output.is_none() && extra == 0),
        input: total_input,
        output: output.unwrap_or_default(),
        cached: cached.unwrap_or_default().min(total_input),
        cache_write: written.unwrap_or_default(),
    }
}

/// Only send switches supported by that protocol. Never forward arbitrary
/// options supplied by the renderer, and never expose a chain of thought.
pub fn thinking(
    body: &mut Value,
    protocol: &str,
    model: &str,
    enabled: bool,
) -> anyhow::Result<()> {
    let name = model.to_ascii_lowercase();
    match protocol {
        "ollama" => body["think"] = json!(enabled),
        "anthropic" => {
            body["thinking"] = if !enabled {
                json!({"type":"disabled"})
            } else if name.contains("4-6")
                || name.contains("4-7")
                || name.contains("4.6")
                || name.contains("4.7")
                || name.contains("-5")
            {
                json!({"type":"adaptive"})
            } else {
                let max = body["max_tokens"].as_u64().unwrap_or(4096);
                if max < 2048 {
                    body["max_tokens"] = json!(2048);
                }
                json!({"type":"enabled","budget_tokens":(max/2).clamp(1024,4096)})
            };
        }
        "openai-compatible" if name.contains("deepseek") => {
            body["thinking"] = json!({"type": if enabled {"enabled"} else {"disabled"}});
        }
        "openai-compatible" if name.contains("qwen") || name.contains("qwq") => {
            body["enable_thinking"] = json!(enabled);
        }
        "openai-compatible" if name.starts_with("gpt-5") => {
            body["reasoning_effort"] = json!(if enabled {
                "medium"
            } else if name.starts_with("gpt-5.") {
                "none"
            } else {
                "minimal"
            });
            if let Some(tokens) = body
                .as_object_mut()
                .and_then(|map| map.remove("max_tokens"))
            {
                body["max_completion_tokens"] = tokens;
            }
            if let Some(map) = body.as_object_mut() {
                map.remove("temperature");
            }
        }
        _ if enabled => {
            anyhow::bail!("这个模型未提供可识别的深度思考开关。请关闭深度思考或切换到支持的模型。")
        }
        _ => (),
    }
    if enabled {
        if let Some(map) = body.as_object_mut() {
            map.remove("temperature");
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn explicit_thinking_flags_are_protocol_specific() {
        for enabled in [false, true] {
            let mut value = json!({"temperature":0.5,"max_tokens":1024});
            thinking(&mut value, "openai-compatible", "qwen3", enabled).unwrap();
            assert_eq!(value["enable_thinking"], enabled);
            assert_eq!(value.get("temperature").is_none(), enabled);
            thinking(&mut value, "openai-compatible", "DeepSeek-chat", enabled).unwrap();
            assert_eq!(
                value["thinking"]["type"],
                if enabled { "enabled" } else { "disabled" }
            );
            thinking(&mut value, "ollama", "local", enabled).unwrap();
            assert_eq!(value["think"], enabled);
            thinking(&mut value, "anthropic", "claude-4", enabled).unwrap();
            assert_eq!(
                value["thinking"]["type"],
                if enabled { "enabled" } else { "disabled" }
            );
        }
        let mut generic = json!({});
        thinking(&mut generic, "openai-compatible", "other", false).unwrap();
        assert_eq!(generic, json!({}));
        assert!(thinking(&mut generic, "openai-compatible", "other", true).is_err());
    }
    #[test]
    fn fault_codes_do_not_expose_server_echoes() {
        for (status, detail, code) in [
            (401, "invalid_api_key", "AI_KEY"),
            (402, "", "AI_BALANCE"),
            (429, "insufficient_quota", "AI_BALANCE"),
            (403, "", "AI_ACCESS"),
            (400, "model_not_found", "AI_ACCESS"),
            (429, "throttling", "AI_RATE"),
            (504, "", "AI_TIMEOUT"),
        ] {
            let e = ModelFault::classify(
                status,
                &json!({"error":{"code":detail,"message":"sk-never-publish"}}),
            )
            .unwrap();
            assert_eq!(e.event()["code"], code);
            assert_eq!(e.event()["httpStatus"], status);
            assert!(!format!("{e} {:?}", e.event()).contains("sk-never-publish"));
        }
        assert!(ModelFault::classify(400, &Value::Null).is_none());
        assert_eq!(ModelFault::timeout().event()["code"], "AI_TIMEOUT");
    }
    #[test]
    fn count_cache_exactly_once() {
        for v in [
            json!({"prompt_tokens":90,"completion_tokens":10,"prompt_tokens_details":{"cached_tokens":60}}),
            json!({"prompt_tokens":90,"completion_tokens":10,"prompt_cache_hit_tokens":60}),
            json!({"input_tokens":20,"output_tokens":10,"cache_read_input_tokens":60,"cache_creation_input_tokens":10}),
        ] {
            let u = usage(&json!({"usage":v}));
            assert_eq!((u.input, u.output, u.cached, u.unreported), (90, 10, 60, 0));
        }
        let ollama = usage(&json!({"prompt_eval_count":8,"eval_count":2}));
        assert_eq!((ollama.input, ollama.output), (8, 2));
        assert_eq!(usage(&json!({"usage":{"prompt_tokens":-1}})).unreported, 1);
    }
}
