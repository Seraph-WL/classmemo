use crate::providers::SelectedProvider;
use anyhow::{anyhow, bail, Context, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use futures_util::StreamExt;
use serde_json::{json, Value};

pub struct ImageInput {
    pub mime: String,
    pub bytes: Vec<u8>,
}

pub fn request_error(error: reqwest::Error) -> anyhow::Error {
    if error.is_timeout() {
        crate::diagnostics::ModelFault::timeout().into()
    } else if error.is_connect() {
        anyhow!("无法连接模型服务，请检查服务地址和网络")
    } else {
        anyhow!("模型服务请求失败，请检查配置和服务状态")
    }
}

pub async fn bytes(response: reqwest::Response, limit: usize) -> Result<Vec<u8>> {
    let status = response.status();
    if !status.is_success() {
        let mut response = response;
        let mut envelope = Vec::new();
        while let Ok(Some(chunk)) = response.chunk().await {
            if envelope.len() + chunk.len() > 16_384 {
                break;
            }
            envelope.extend_from_slice(&chunk);
        }
        let data = serde_json::from_slice(&envelope).unwrap_or(Value::Null);
        if let Some(fault) = crate::diagnostics::ModelFault::classify(status.as_u16(), &data) {
            return Err(fault.into());
        }
        let message = match status.as_u16() {
            401 | 403 => "模型服务鉴权失败，请检查凭据和权限",
            404 => "模型服务接口或模型不存在，请检查 URL 和模型 ID",
            413 => "模型服务拒绝了过大的输入",
            429 => "模型服务请求过于频繁或额度不足，请稍后重试",
            500..=599 => "模型服务暂时不可用，请稍后重试",
            _ => "模型服务拒绝了请求，请检查配置与输入",
        };
        // Never surface upstream error bodies: services can echo request credentials.
        bail!("{message}（HTTP {}）", status.as_u16());
    }
    if response
        .content_length()
        .is_some_and(|length| length > limit as u64)
    {
        bail!("模型响应超过大小限制");
    }
    let mut stream = response.bytes_stream();
    let mut body = Vec::new();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(request_error)?;
        if body.len().saturating_add(chunk.len()) > limit {
            bail!("模型响应超过大小限制");
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

async fn json_response(response: reqwest::Response) -> Result<Value> {
    let value: Value = serde_json::from_slice(&bytes(response, 4 * 1024 * 1024).await?)
        .context("模型服务未返回有效 JSON")?;
    if !value["error"].is_null() {
        if let Some(fault) = crate::diagnostics::ModelFault::classify(200, &value) {
            return Err(fault.into());
        }
        bail!("模型服务返回错误，请检查服务配置和输入");
    }
    Ok(value)
}

pub async fn complete(
    service: &crate::AiService,
    provider: &SelectedProvider,
    instruction: &str,
    content: &str,
    image: Option<&ImageInput>,
) -> Result<Value> {
    if content.len() > 240_000 {
        bail!("输入内容过长，请分段处理（每次最多 240 KB）");
    }
    let model = provider.model()?;
    let max_tokens = provider
        .profile
        .options
        .get("maxTokens")
        .and_then(Value::as_u64)
        .unwrap_or(4096)
        .clamp(256, 16384);
    let (route, body) = match provider.profile.protocol.as_str() {
        "openai-compatible" => {
            let user = if let Some(image) = image {
                json!([{"type":"text","text":content},{"type":"image_url","image_url":{"url":format!("data:{};base64,{}", image.mime, STANDARD.encode(&image.bytes))}}])
            } else {
                json!(content)
            };
            let mut body = json!({"model":model,"messages":[{"role":"system","content":instruction},{"role":"user","content":user}],"temperature":0.1});
            // Some compatible model servers reject response_format; opt in explicitly.
            if provider
                .profile
                .options
                .get("jsonMode")
                .and_then(Value::as_bool)
                == Some(true)
            {
                body["response_format"] = json!({"type":"json_object"});
            }
            ("chat/completions", body)
        }
        "ollama" => {
            let mut user = json!({"role":"user","content":content});
            if let Some(image) = image {
                user["images"] = json!([STANDARD.encode(&image.bytes)]);
            }
            (
                "api/chat",
                json!({"model":model,"stream":false,"format":"json","messages":[{"role":"system","content":instruction},user],"options":{"temperature":0.1,"num_predict":max_tokens}}),
            )
        }
        "anthropic" => {
            let mut blocks = vec![json!({"type":"text","text":content})];
            if let Some(image) = image {
                blocks.push(json!({"type":"image","source":{"type":"base64","media_type":image.mime,"data":STANDARD.encode(&image.bytes)}}));
            }
            (
                "messages",
                json!({"model":model,"system":instruction,"max_tokens":max_tokens,"messages":[{"role":"user","content":blocks}]}),
            )
        }
        _ => bail!("此协议不支持文本或视觉任务"),
    };
    parse_structured(&completion_text(service, provider, route, body).await?)
}

pub(crate) async fn completion_text(
    service: &crate::AiService,
    provider: &SelectedProvider,
    route: &str,
    mut body: Value,
) -> Result<String> {
    // Some compatible endpoints require the model's own sampling parameters.
    if provider.profile.options.get("useModelTemperature").and_then(Value::as_bool) == Some(true) {
        if let Some(fields) = body.as_object_mut() {
            fields.remove("temperature");
        }
    }
    let response = provider
        .authorize(service.inner.client.post(provider.endpoint(route)?))
        .json(&body)
        .send()
        .await
        .map_err(request_error)?;
    let response = json_response(response).await?;
    if let Ok(usage) = service
        .inner
        .store
        .count_model_tokens(crate::diagnostics::usage(&response))
    {
        (service.inner.emit)(json!({"type":"model.usage","usage":usage}));
    }
    let text = match provider.profile.protocol.as_str() {
        "openai-compatible" => response
            .pointer("/choices/0/message/content")
            .and_then(Value::as_str)
            .map(str::to_string),
        "ollama" => response
            .pointer("/message/content")
            .and_then(Value::as_str)
            .map(str::to_string),
        "anthropic" => response["content"].as_array().map(|blocks| {
            blocks
                .iter()
                .filter_map(|b| b["text"].as_str())
                .collect::<Vec<_>>()
                .join("\n")
        }),
        _ => None,
    }
    .filter(|text| !text.trim().is_empty())
    .ok_or_else(|| anyhow!("模型未返回文本内容；原始内容已保留"))?;
    Ok(text)
}

fn parse_structured(text: &str) -> Result<Value> {
    let trimmed = text.trim();
    if let Ok(value) = serde_json::from_str(trimmed) {
        return Ok(value);
    }
    let fenced = trimmed
        .strip_prefix("```json")
        .or_else(|| trimmed.strip_prefix("```"));
    if let Some(text) = fenced.and_then(|s| s.trim().strip_suffix("```")) {
        if let Ok(value) = serde_json::from_str(text.trim()) {
            return Ok(value);
        }
    }
    // A provider may include a short explanatory prefix. Only accept one complete object.
    if let (Some(start), Some(end)) = (trimmed.find('{'), trimmed.rfind('}')) {
        if start < end {
            if let Ok(value) = serde_json::from_str(&trimmed[start..=end]) {
                return Ok(value);
            }
        }
    }
    bail!("模型没有返回符合要求的结构化 JSON，请重试或更换模型；原始内容已保留")
}

pub async fn transcribe(
    client: &reqwest::Client,
    provider: &SelectedProvider,
    wav: Vec<u8>,
    hotwords: &[String],
) -> Result<String> {
    let mut form = reqwest::multipart::Form::new()
        .text("model", provider.model()?.to_string())
        .text("response_format", "json")
        .part(
            "file",
            reqwest::multipart::Part::bytes(wav)
                .file_name("recording.wav")
                .mime_str("audio/wav")?,
        );
    if let Some(language) = provider
        .profile
        .language
        .as_deref()
        .filter(|l| !l.is_empty() && *l != "auto")
    {
        let field = if provider.model()? == "gpt-transcribe" { "languages[]" } else { "language" };
        form = form.text(field, language.to_string());
    }
    if !hotwords.is_empty() {
        form = form.text("prompt", hotwords.join("、"));
    }
    let response = provider
        .authorize(client.post(provider.endpoint("audio/transcriptions")?))
        .multipart(form)
        .send()
        .await
        .map_err(request_error)?;
    let response = json_response(response).await?;
    response["text"]
        .as_str()
        .map(|s| s.trim().to_string())
        .ok_or_else(|| anyhow!("转写接口响应缺少 text 字段"))
}

pub async fn speech(
    client: &reqwest::Client,
    provider: &SelectedProvider,
    text: &str,
    voice: Option<&str>,
) -> Result<Vec<u8>> {
    let voice = voice
        .or(provider.profile.voice.as_deref())
        .filter(|s| !s.is_empty())
        .unwrap_or("alloy");
    let response = provider
        .authorize(client.post(provider.endpoint("audio/speech")?))
        .json(
            &json!({"model":provider.model()?,"input":text,"voice":voice,"response_format":"wav"}),
        )
        .send()
        .await
        .map_err(request_error)?;
    let body = bytes(response, 64 * 1024 * 1024).await?;
    if hound::WavReader::new(std::io::Cursor::new(&body)).is_err() {
        bail!("TTS 服务没有返回有效 WAV 音频，请检查服务的 WAV 输出支持");
    }
    Ok(body)
}

pub async fn list_models(client: &reqwest::Client, provider: &SelectedProvider) -> Result<Value> {
    let route = match provider.profile.protocol.as_str() {
        "ollama" => "api/tags",
        "openai-compatible" | "anthropic" => "models",
        "sherpa-onnx" => {
            return Ok(
                json!({"models":["sense_voice","zipformer","zipformer_zh","funasr_nano","qwen3_asr"]}),
            )
        }
        "system-tts" => return Ok(json!({"models":["system-default"]})),
        "doubao" => return Ok(json!({"models":["bigmodel"],"source":"protocol-supported"})),
        _ => bail!("此协议不支持模型列表"),
    };
    let response = provider
        .authorize(client.get(provider.endpoint(route)?))
        .send()
        .await
        .map_err(request_error)?;
    let body = json_response(response).await?;
    let items = if provider.profile.protocol == "ollama" {
        body["models"].as_array()
    } else {
        body["data"].as_array()
    }
    .ok_or_else(|| anyhow!("模型列表格式无效"))?;
    let models: Vec<_> = items
        .iter()
        .filter_map(|m| {
            m[if provider.profile.protocol == "ollama" {
                "name"
            } else {
                "id"
            }]
            .as_str()
        })
        .collect();
    Ok(json!({"models":models}))
}
