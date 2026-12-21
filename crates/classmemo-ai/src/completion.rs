//! Bounded, provider-selected completion requests from the workbench renderer.
//! The request carries conversation content, never transport settings or keys.
use crate::{providers::SelectedProvider, transport};
use anyhow::{bail, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

const MAX_TEXT_BYTES: usize = 240_000;
const MAX_IMAGE_BYTES: usize = 4 * 1024 * 1024;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Request {
    pub provider_id: Option<String>,
    capability: Capability,
    messages: Vec<Message>,
    temperature: Option<f64>,
    max_tokens: Option<u64>,
    deep_thinking: Option<bool>,
}

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Capability {
    Text,
    Vision,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Message {
    role: Role,
    content: Content,
}

#[derive(Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Role {
    System,
    User,
    Assistant,
}

#[derive(Deserialize, Serialize)]
#[serde(untagged)]
enum Content {
    Text(String),
    Blocks(Vec<Block>),
}

#[derive(Deserialize, Serialize)]
#[serde(tag = "type", deny_unknown_fields)]
enum Block {
    #[serde(rename = "text")]
    Text { text: String },
    #[serde(rename = "image_url")]
    Image { image_url: ImageUrl },
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct ImageUrl {
    url: String,
}

impl Request {
    pub fn protect(&mut self, mask: &mut crate::names::NameMask) -> Result<()> {
        for message in &mut self.messages {
            match &mut message.content {
                Content::Text(text) => *text = mask.protect(text),
                Content::Blocks(blocks) => {
                    for block in blocks {
                        if let Block::Text { text } = block {
                            *text = mask.protect(text);
                        }
                    }
                }
            }
        }
        self.validate()
    }

    pub fn parse(params: Value) -> Result<Self> {
        if serde_json::to_vec(&params)?.len() > 7 * 1024 * 1024 {
            bail!("Invalid params: completion request exceeds 7 MiB");
        }
        // Do not echo invalid values, URLs or credential-like extra fields.
        let request: Self = serde_json::from_value(params)
            .map_err(|_| anyhow::anyhow!("Invalid params: invalid completion request fields"))?;
        request.validate()?;
        Ok(request)
    }

    pub fn capability(&self) -> &'static str {
        match self.capability {
            Capability::Text => "text",
            Capability::Vision => "vision",
        }
    }

    fn validate(&self) -> Result<()> {
        if let Some(id) = &self.provider_id {
            if id.is_empty()
                || id.len() > 100
                || !id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
            {
                bail!("Invalid params: invalid completion providerId");
            }
        }
        if self.messages.is_empty() || self.messages.len() > 64 {
            bail!("Invalid params: completion requires 1 to 64 messages");
        }
        if self
            .temperature
            .is_some_and(|v| !v.is_finite() || !(0.0..=2.0).contains(&v))
        {
            bail!("Invalid params: temperature must be between 0 and 2");
        }
        if self.max_tokens.is_some_and(|v| !(1..=16384).contains(&v)) {
            bail!("Invalid params: maxTokens must be between 1 and 16384");
        }
        let mut text_bytes = 0usize;
        let mut image_bytes = 0usize;
        let mut image_count = 0usize;
        for message in &self.messages {
            let mut nonempty = false;
            match &message.content {
                Content::Text(text) => {
                    text_bytes += text.len();
                    nonempty = !text.trim().is_empty();
                }
                Content::Blocks(blocks) => {
                    if blocks.is_empty() || blocks.len() > 32 {
                        bail!("Invalid params: each message requires 1 to 32 content blocks");
                    }
                    for block in blocks {
                        match block {
                            Block::Text { text } => {
                                text_bytes += text.len();
                                nonempty |= !text.trim().is_empty();
                            }
                            Block::Image { image_url } => {
                                if self.capability != Capability::Vision
                                    || message.role == Role::System
                                {
                                    bail!("Invalid params: images require vision capability and a non-system message");
                                }
                                image_count += 1;
                                if image_count > 4 {
                                    bail!("Invalid params: at most 4 images are allowed");
                                }
                                image_bytes += image_url.validate()?;
                                if image_bytes > MAX_IMAGE_BYTES {
                                    bail!("Invalid params: image data exceeds 4 MiB in total");
                                }
                                nonempty = true;
                            }
                        }
                    }
                }
            }
            if !nonempty {
                bail!("Invalid params: message content must not be empty");
            }
            if text_bytes > MAX_TEXT_BYTES {
                bail!("Invalid params: completion text exceeds 240000 UTF-8 bytes");
            }
        }
        Ok(())
    }
}

impl ImageUrl {
    fn parts(&self) -> Result<(&str, &str)> {
        let (header, encoded) = self
            .url
            .split_once(',')
            .ok_or_else(|| anyhow::anyhow!("Invalid params: image must be a base64 data URL"))?;
        let mime = match header {
            "data:image/png;base64" => "image/png",
            "data:image/jpeg;base64" => "image/jpeg",
            "data:image/gif;base64" => "image/gif",
            "data:image/webp;base64" => "image/webp",
            _ => bail!("Invalid params: only inline PNG, JPEG, GIF and WebP images are allowed"),
        };
        Ok((mime, encoded))
    }
    fn validate(&self) -> Result<usize> {
        let (mime, encoded) = self.parts()?;
        if encoded.len() > MAX_IMAGE_BYTES.div_ceil(3) * 4 {
            bail!("Invalid params: each image must not exceed 4 MiB");
        }
        let bytes = STANDARD
            .decode(encoded)
            .map_err(|_| anyhow::anyhow!("Invalid params: image base64 is invalid"))?;
        if bytes.len() > MAX_IMAGE_BYTES {
            bail!("Invalid params: each image must not exceed 4 MiB");
        }
        let matches = match mime {
            "image/png" => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
            "image/jpeg" => bytes.starts_with(&[0xff, 0xd8, 0xff]),
            "image/gif" => bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a"),
            "image/webp" => bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP"),
            _ => false,
        };
        if !matches {
            bail!("Invalid params: image bytes do not match the declared MIME type");
        }
        Ok(bytes.len())
    }
}

impl Content {
    fn text(&self) -> String {
        match self {
            Self::Text(text) => text.clone(),
            Self::Blocks(blocks) => blocks
                .iter()
                .filter_map(|block| match block {
                    Block::Text { text } => Some(text.as_str()),
                    _ => None,
                })
                .collect::<Vec<_>>()
                .join("\n"),
        }
    }
    fn images(&self) -> Result<Vec<&str>> {
        match self {
            Self::Text(_) => Ok(vec![]),
            Self::Blocks(blocks) => blocks
                .iter()
                .filter_map(|block| match block {
                    Block::Image { image_url } => Some(image_url.parts().map(|(_, base64)| base64)),
                    _ => None,
                })
                .collect(),
        }
    }
    fn anthropic(&self) -> Result<Value> {
        match self {
            Self::Text(text) => Ok(json!([{"type":"text","text":text}])),
            Self::Blocks(blocks) => Ok(Value::Array(blocks.iter().map(|block| match block {
                Block::Text { text } => Ok(json!({"type":"text","text":text})),
                Block::Image { image_url } => {
                    let (mime, data) = image_url.parts()?;
                    Ok(json!({"type":"image","source":{"type":"base64","media_type":mime,"data":data}}))
                }
            }).collect::<Result<Vec<_>>>()?)),
        }
    }
}

pub(crate) async fn complete(
    service: &crate::AiService,
    provider: &SelectedProvider,
    request: &Request,
) -> Result<String> {
    let model = provider.model()?;
    let temperature = request.temperature.unwrap_or(0.2);
    let max_tokens = request.max_tokens.unwrap_or_else(|| {
        provider
            .profile
            .options
            .get("maxTokens")
            .and_then(Value::as_u64)
            .unwrap_or(4096)
            .clamp(256, 16384)
    });
    let (route, mut body) = match provider.profile.protocol.as_str() {
        "openai-compatible" => {
            let token_field = if provider.profile.options.get("useMaxCompletionTokens").and_then(Value::as_bool) == Some(true) {
                "max_completion_tokens"
            } else {
                "max_tokens"
            };
            ("chat/completions", json!({"model":model,"messages":request.messages,"temperature":temperature,(token_field):max_tokens}))
        }
        "ollama" => {
            let messages = request
                .messages
                .iter()
                .map(|message| {
                    let mut output = json!({"role":message.role,"content":message.content.text()});
                    let images = message.content.images()?;
                    if !images.is_empty() {
                        output["images"] = json!(images);
                    }
                    Ok(output)
                })
                .collect::<Result<Vec<_>>>()?;
            (
                "api/chat",
                json!({"model":model,"messages":messages,"stream":false,"options":{"temperature":temperature,"num_predict":max_tokens}}),
            )
        }
        "anthropic" => {
            let system = request
                .messages
                .iter()
                .filter(|message| message.role == Role::System)
                .map(|message| message.content.text())
                .collect::<Vec<_>>()
                .join("\n\n");
            let messages = request
                .messages
                .iter()
                .filter(|message| message.role != Role::System)
                .map(|message| {
                    Ok(json!({"role":message.role,"content":message.content.anthropic()?}))
                })
                .collect::<Result<Vec<_>>>()?;
            let mut body = json!({"model":model,"messages":messages,"temperature":temperature,"max_tokens":max_tokens});
            if !system.is_empty() {
                body["system"] = json!(system);
            }
            ("messages", body)
        }
        _ => bail!("此协议不支持文本或视觉任务"),
    };
    if let Some(enabled) = request.deep_thinking {
        crate::diagnostics::thinking(&mut body, &provider.profile.protocol, model, enabled)?;
    }
    transport::completion_text(service, provider, route, body).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vision_protocols_only_receive_the_flattened_pixels() {
        // A one-pixel opaque black PNG. The renderer handles masking and the
        // worker must not accept or resolve a second, original source field.
        let pixel = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
        let url = format!("data:image/png;base64,{pixel}");
        let mut params = json!({"capability":"vision","messages":[{"role":"user","content":[
            {"type":"image_url","image_url":{"url":url}}
        ]}]});
        let request = Request::parse(params.clone()).unwrap();
        let body = &request.messages[0].content;
        assert_eq!(body.images().unwrap(), vec![pixel]);
        assert_eq!(body.anthropic().unwrap()[0]["source"]["data"], pixel);
        assert_eq!(json!(body)[0]["image_url"]["url"], url);
        params["messages"][0]["content"][0]["image_url"]["original"] = json!("private");
        assert!(Request::parse(params.clone()).is_err());
        params["messages"][0]["content"][0]["image_url"] =
            json!({"url":"https://example.invalid/raw.png"});
        assert!(Request::parse(params).is_err());
    }
}
