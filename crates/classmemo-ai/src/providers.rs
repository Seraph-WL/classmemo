use anyhow::{anyhow, bail, Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    fs,
    io::Write,
    path::{Path, PathBuf},
};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    #[serde(default)]
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    credential_ref: Option<String>,
    pub name: String,
    pub location: String,
    pub protocol: String,
    pub capabilities: Vec<String>,
    #[serde(default)]
    pub base_url: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub model_path: Option<String>,
    #[serde(default)]
    pub voice: Option<String>,
    #[serde(default)]
    pub language: Option<String>,
    pub enabled: bool,
    #[serde(default)]
    pub defaults: Vec<String>,
    #[serde(default)]
    pub options: BTreeMap<String, Value>,
}

#[derive(Clone)]
pub struct SelectedProvider {
    pub profile: Profile,
    pub credential: Option<String>,
}

pub struct Registry {
    directory: PathBuf,
    profiles: BTreeMap<String, Profile>,
    credentials: BTreeMap<String, String>,
}

pub fn secure_dir(path: &Path) -> Result<()> {
    fs::create_dir_all(path)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o700))?;
    }
    Ok(())
}

fn atomic_private_json(path: &Path, value: &impl Serialize) -> Result<()> {
    let parent = path.parent().ok_or_else(|| anyhow!("配置目录无效"))?;
    let mut temp = tempfile::NamedTempFile::new_in(parent)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        temp.as_file()
            .set_permissions(fs::Permissions::from_mode(0o600))?;
    }
    serde_json::to_writer_pretty(temp.as_file_mut(), value)?;
    temp.flush()?;
    temp.as_file().sync_all()?;
    temp.persist(path)
        .map_err(|_| anyhow!("保存本机模型配置失败"))?;
    Ok(())
}

fn read_json<T: serde::de::DeserializeOwned + Default>(path: &Path) -> Result<T> {
    if !path.exists() {
        return Ok(T::default());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o600))?;
    }
    serde_json::from_slice(&fs::read(path)?).context("本机模型配置损坏；请保留配置文件后修复")
}

impl Registry {
    pub fn open(root: &Path) -> Result<Self> {
        let directory = root.join("private");
        secure_dir(&directory)?;
        let mut registry = Self {
            profiles: read_json(&directory.join("ai-providers.json"))?,
            credentials: read_json(&directory.join("ai-credentials.json"))?,
            directory,
        };
        registry.prune_credentials();
        Ok(registry)
    }

    pub fn list(&self) -> Value {
        Value::Array(self.profiles.values().map(|p| self.public(p)).collect())
    }

    fn credential(&self, profile: &Profile) -> Option<&String> {
        self.credentials.get(profile.credential_ref.as_ref()?)
    }

    fn public(&self, profile: &Profile) -> Value {
        let mut value = serde_json::to_value(profile).unwrap_or(Value::Null);
        value.as_object_mut().unwrap().remove("credentialRef");
        value["hasCredential"] = json!(self.credential(profile).is_some());
        value
    }

    pub fn save(&mut self, params: &Value) -> Result<Value> {
        let mut profile: Profile =
            serde_json::from_value(params["profile"].clone()).context("模型配置字段不完整")?;
        if profile.id.is_empty() {
            profile.id = uuid::Uuid::new_v4().to_string();
        }
        validate(&profile)?;
        // A profile points to a version of its credential. Staging a replacement
        // never modifies the credential used by the currently committed profile.
        profile.credential_ref = self.profiles.get(&profile.id)
            .and_then(|saved| saved.credential_ref.clone())
            .or_else(|| Some(uuid::Uuid::new_v4().to_string()));
        let mut credentials = self.credentials.clone();
        if params.get("clearCredential").and_then(Value::as_bool) == Some(true) {
            profile.credential_ref = Some(uuid::Uuid::new_v4().to_string());
        }
        if let Some(key) = params.get("apiKey").and_then(Value::as_str).map(str::trim).filter(|key| !key.is_empty()) {
            if key.len() > 8192 || key.contains(['\r','\n']) { bail!("凭据格式无效"); }
            let handle = uuid::Uuid::new_v4().to_string();
            credentials.insert(handle.clone(),key.to_string());
            profile.credential_ref = Some(handle);
        }
        let key = profile.credential_ref.as_ref().and_then(|id| credentials.get(id));
        validate_credential(&profile, key.map(String::as_str))?;
        let mut profiles = self.profiles.clone();
        for other in profiles.values_mut() {
            other.defaults.retain(|c| !profile.defaults.contains(c));
        }
        profiles.insert(profile.id.clone(), profile.clone());
        atomic_private_json(&self.directory.join("ai-credentials.json"), &credentials)?;
        if let Err(error) = atomic_private_json(&self.directory.join("ai-providers.json"), &profiles) {
            let _ = atomic_private_json(&self.directory.join("ai-credentials.json"), &self.credentials);
            return Err(error);
        }
        self.profiles = profiles;
        self.credentials = credentials;
        self.prune_credentials();
        Ok(self.public(&profile))
    }

    fn prune_credentials(&mut self) {
        let mut active = self.credentials.clone();
        // Missing references make it unsafe to decide which credentials are unused.
        let Some(refs) = self.profiles.values().map(|p| p.credential_ref.as_deref())
            .collect::<Option<std::collections::BTreeSet<_>>>() else { return; };
        active.retain(|handle, _| refs.contains(handle.as_str()));
        if active.len() != self.credentials.len() && atomic_private_json(&self.directory.join("ai-credentials.json"), &active).is_ok() {
            self.credentials = active;
        }
    }

    pub fn delete(&mut self, id: &str) -> Result<Value> {
        if !self.profiles.contains_key(id) { bail!("模型配置不存在"); }
        let mut profiles = self.profiles.clone();
        profiles.remove(id);
        atomic_private_json(&self.directory.join("ai-providers.json"), &profiles)?;
        self.profiles = profiles;
        self.prune_credentials();
        Ok(json!({"deleted":true}))
    }

    pub fn get(&self, id: &str) -> Result<SelectedProvider> {
        let profile = self
            .profiles
            .get(id)
            .ok_or_else(|| anyhow!("模型配置不存在"))?
            .clone();
        let credential = self.credential(&profile).cloned();
        validate_credential(&profile, credential.as_deref())?;
        Ok(SelectedProvider { credential, profile })
    }

    pub fn select(&self, capability: &str, id: Option<&str>) -> Result<SelectedProvider> {
        let label = capability.to_uppercase();
        if let Some(id) = id.filter(|x| !x.is_empty()) {
            let selected = self.get(id)?;
            if !selected.profile.enabled
                || !selected
                    .profile
                    .capabilities
                    .iter()
                    .any(|c| c == capability)
            {
                bail!("所选模型未启用或不支持 {label}");
            }
            return Ok(selected);
        }
        let candidates: Vec<_> = self
            .profiles
            .values()
            .filter(|p| p.enabled && p.capabilities.iter().any(|c| c == capability))
            .collect();
        if let Some(profile) = candidates
            .iter()
            .find(|p| p.defaults.iter().any(|c| c == capability))
            .or_else(|| {
                if candidates.len() == 1 {
                    candidates.first()
                } else {
                    None
                }
            })
        {
            return self.get(&profile.id);
        }
        if candidates.is_empty() {
            bail!("尚未配置 {label} 模型。原始内容已保留，请在模型中心配置后重试。");
        }
        bail!("存在多个 {label} 模型，请选择模型或设置此能力的默认模型")
    }

    pub fn redact(&self, text: &str) -> String {
        let mut result = text.to_string();
        for key in self.credentials.values() {
            if key.len() >= 4 {
                result = result.replace(key, "[redacted]");
            }
            if let Ok(value) = serde_json::from_str::<Value>(key) {
                if let Some(object) = value.as_object() {
                    for secret in object.values().filter_map(Value::as_str) {
                        if secret.len() >= 4 {
                            result = result.replace(secret, "[redacted]");
                        }
                    }
                }
            }
        }
        result
    }

    pub fn redact_value(&self, value: &mut Value) {
        match value {
            Value::String(text) => *text = self.redact(text),
            Value::Array(values) => values.iter_mut().for_each(|value| self.redact_value(value)),
            Value::Object(values) => values
                .values_mut()
                .for_each(|value| self.redact_value(value)),
            _ => {}
        }
    }
}

fn validate_credential(profile: &Profile, key: Option<&str>) -> Result<()> {
    if profile.protocol == "doubao"
        && (profile.options.get("authMode").is_some_and(|mode| mode != "apikey")
            || key.is_some_and(|key| key.trim_start().starts_with(['{', '['])))
    {
        bail!("豆包仅支持单一 API Key，请检查凭据与鉴权设置");
    }
    Ok(())
}

fn validate(profile: &Profile) -> Result<()> {
    if profile.name.trim().is_empty() || profile.name.len() > 200 {
        bail!("请填写有效模型名称");
    }
    if profile.id.len() > 100
        || !profile
            .id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        bail!("模型配置 ID 无效");
    }
    if !["local", "cloud"].contains(&profile.location.as_str()) {
        bail!("模型位置必须为 local 或 cloud");
    }
    let supported: &[&str] = match profile.protocol.as_str() {
        "openai-compatible" => &["asr", "tts", "text", "vision"],
        "ollama" | "anthropic" => &["text", "vision"],
        "doubao" | "sherpa-onnx" => &["asr"],
        "system-tts" => &["tts"],
        _ => bail!("不支持此模型协议"),
    };
    if profile.capabilities.is_empty()
        || profile
            .capabilities
            .iter()
            .any(|c| !supported.contains(&c.as_str()))
    {
        bail!("此协议不支持所选能力");
    }
    if profile
        .defaults
        .iter()
        .any(|c| !profile.capabilities.contains(c))
    {
        bail!("默认能力必须属于该模型支持的能力");
    }
    if ["sherpa-onnx", "system-tts"].contains(&profile.protocol.as_str())
        && profile.location != "local"
    {
        bail!("原生模型只能选择本地位置");
    }
    if let Some(base) = &profile.base_url {
        let url = reqwest::Url::parse(base).context("模型服务地址无效")?;
        let schemes = if profile.protocol == "doubao" {
            &["ws", "wss"][..]
        } else {
            &["http", "https"][..]
        };
        if !schemes.contains(&url.scheme())
            || url.host_str().is_none()
            || !url.username().is_empty()
            || url.password().is_some()
            || url.query().is_some()
            || url.fragment().is_some()
        {
            bail!("服务地址必须为无内嵌凭据、查询参数或片段的 HTTP(S)/WebSocket 地址");
        }
    }
    fn contains_secret(value: &Value) -> bool {
        match value {
            Value::Object(map) => map.iter().any(|(key, value)| {
                let key = key.to_lowercase().replace(['_', '-'], "");
                [
                    "apikey",
                    "token",
                    "accesstoken",
                    "accesskey",
                    "secret",
                    "secretkey",
                    "password",
                    "authorization",
                    "credential",
                    "credentials",
                ]
                .contains(&key.as_str())
                    || contains_secret(value)
            }),
            Value::Array(values) => values.iter().any(contains_secret),
            _ => false,
        }
    }
    if contains_secret(&json!(profile.options)) {
        bail!("请将凭据填写在专用 API Key 字段，不能放入公开 options");
    }
    Ok(())
}

impl SelectedProvider {
    /// Validate a draft in memory. Never look up credentials from an existing profile.
    pub(crate) fn draft(params: &Value) -> Result<Self> {
        let mut profile: Profile =
            serde_json::from_value(params["profile"].clone()).context("模型配置字段不完整")?;
        profile.credential_ref = None;
        validate(&profile)?;
        let key = params["apiKey"].as_str().map(str::trim).filter(|s| !s.is_empty());
        if profile.location == "cloud" && key.is_none() {
            bail!("请先填写 API Key");
        }
        if key.is_some_and(|s| s.len() > 8192 || s.contains(['\r', '\n'])) {
            bail!("凭据格式无效");
        }
        validate_credential(&profile, key)?;
        Ok(Self { profile, credential: key.map(str::to_owned) })
    }

    pub fn endpoint(&self, route: &str) -> Result<String> {
        let base = if let Some(base) = self.profile.base_url.as_deref() {
            base
        } else {
            match self.profile.protocol.as_str() {
                "ollama" => "http://127.0.0.1:11434",
                "anthropic" => "https://api.anthropic.com/v1",
                "openai-compatible" if self.profile.location == "cloud" => {
                    "https://api.openai.com/v1"
                }
                _ => return Err(anyhow!("请配置模型服务地址")),
            }
        };
        Ok(format!(
            "{}/{}",
            base.trim_end_matches('/'),
            route.trim_start_matches('/')
        ))
    }
    pub fn model(&self) -> Result<&str> {
        self.profile
            .model
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .ok_or_else(|| anyhow!("请配置模型 ID"))
    }
    pub fn authorize(&self, request: reqwest::RequestBuilder) -> reqwest::RequestBuilder {
        if self.profile.protocol == "anthropic" {
            let request = request.header(
                "anthropic-version",
                self.profile
                    .options
                    .get("apiVersion")
                    .and_then(Value::as_str)
                    .unwrap_or("2023-06-01"),
            );
            if let Some(key) = &self.credential {
                request.header("x-api-key", key)
            } else {
                request
            }
        } else if let Some(key) = &self.credential {
            request.bearer_auth(key)
        } else {
            request
        }
    }
}
