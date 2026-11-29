//! WebDAV RFC 4918 and path-style S3 ListObjectsV2/Signature Version 4.
use anyhow::{bail, Result};
use chrono::Utc;
use hmac::{Hmac, Mac};
use quick_xml::{events::Event, Reader};
use reqwest::{
    blocking::{Client, Response},
    Method, StatusCode,
};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{collections::BTreeSet, io::Read, time::Duration};
use url::Url;

pub struct Remote {
    client: Client,
    base: Url,
    prefix: String,
    s3: bool,
    bucket: String,
    region: String,
    username: String,
    password: String,
    access: String,
    secret: String,
}
fn value(c: &Value, key: &str) -> String {
    c[key].as_str().unwrap_or("").to_string()
}
pub fn encode(s: &str, slash: bool) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) || (slash && b == b'/') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}
fn hmac(key: &[u8], data: &str) -> Vec<u8> {
    let mut mac = <Hmac<Sha256> as Mac>::new_from_slice(key).expect("HMAC accepts any key size");
    mac.update(data.as_bytes());
    mac.finalize().into_bytes().to_vec()
}
impl Remote {
    pub fn new(config: &Value) -> Result<Self> {
        let mut base = Url::parse(config["endpoint"].as_str().unwrap_or(""))
            .map_err(|_| anyhow::anyhow!("Invalid sync endpoint"))?;
        if !base.path().ends_with('/') {
            base.set_path(&format!("{}/", base.path()));
        }
        let client = Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(45))
            .redirect(reqwest::redirect::Policy::none())
            .build()?;
        Ok(Self {
            client,
            base,
            prefix: value(config, "prefix").trim_matches('/').into(),
            s3: config["backend"] == "s3",
            bucket: value(config, "bucket"),
            region: config["region"]
                .as_str()
                .filter(|s| !s.is_empty())
                .unwrap_or("us-east-1")
                .into(),
            username: value(config, "username"),
            password: value(config, "password"),
            access: value(config, "accessKeyId"),
            secret: value(config, "secretAccessKey"),
        })
    }
    fn full_key(&self, key: &str) -> String {
        if self.prefix.is_empty() {
            key.into()
        } else {
            format!("{}/{key}", self.prefix)
        }
    }
    fn url(&self, key: &str) -> Result<Url> {
        let suffix = if self.s3 {
            format!(
                "{}/{}",
                encode(&self.bucket, false),
                encode(&self.full_key(key), true)
            )
        } else {
            encode(&self.full_key(key), true)
        };
        self.base
            .join(&suffix)
            .map_err(|_| anyhow::anyhow!("Invalid remote object path"))
    }
    fn request(
        &self,
        method: &str,
        url: Url,
        body: Vec<u8>,
        extra: &[(&str, &str)],
    ) -> Result<Response> {
        let method = Method::from_bytes(method.as_bytes())?;
        let mut request = self.client.request(method.clone(), url.clone());
        if self.s3 {
            let date = Utc::now().format("%Y%m%dT%H%M%SZ").to_string();
            let short = &date[..8];
            let payload_hash = hex::encode(Sha256::digest(&body));
            let host = match url.port() {
                Some(port) => format!("{}:{port}", url.host_str().unwrap()),
                None => url.host_str().unwrap().into(),
            };
            let mut pairs: Vec<_> = url
                .query_pairs()
                .map(|(k, v)| (encode(&k, false), encode(&v, false)))
                .collect();
            pairs.sort();
            let query = pairs
                .iter()
                .map(|(k, v)| format!("{k}={v}"))
                .collect::<Vec<_>>()
                .join("&");
            let canonical=format!("{}\n{}\n{}\nhost:{}\nx-amz-content-sha256:{}\nx-amz-date:{}\n\nhost;x-amz-content-sha256;x-amz-date\n{}",method.as_str(),url.path(),query,host,payload_hash,date,payload_hash);
            let scope = format!("{short}/{}/s3/aws4_request", self.region);
            let sign = format!(
                "AWS4-HMAC-SHA256\n{date}\n{scope}\n{}",
                hex::encode(Sha256::digest(canonical.as_bytes()))
            );
            let kdate = hmac(format!("AWS4{}", self.secret).as_bytes(), short);
            let kregion = hmac(&kdate, &self.region);
            let kservice = hmac(&kregion, "s3");
            let signing = hmac(&kservice, "aws4_request");
            let signature = hex::encode(hmac(&signing, &sign));
            request=request.header("x-amz-date",date).header("x-amz-content-sha256",payload_hash).header("Authorization",format!("AWS4-HMAC-SHA256 Credential={}/{scope},SignedHeaders=host;x-amz-content-sha256;x-amz-date,Signature={signature}",self.access));
        } else if !self.username.is_empty() || !self.password.is_empty() {
            request = request.basic_auth(&self.username, Some(&self.password));
        }
        for (k, v) in extra {
            request = request.header(*k, *v);
        }
        request = request.body(body);
        // Do not include response bodies, Authorization headers, or URLs with
        // authentication details in errors emitted over the worker protocol.
        request.send().map_err(|_| {
            anyhow::anyhow!("Sync transport unavailable; check endpoint, network, and certificate")
        })
    }
    fn bytes(response: Response, max: usize) -> Result<Vec<u8>> {
        if response
            .content_length()
            .is_some_and(|len| len > max as u64)
        {
            bail!("Remote object exceeds the supported size");
        }
        let mut bytes = Vec::new();
        response
            .take(max as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| anyhow::anyhow!("Remote response was interrupted"))?;
        if bytes.len() > max {
            bail!("Remote object exceeds the supported size");
        }
        Ok(bytes)
    }
    fn check(status: StatusCode) -> Result<()> {
        if !status.is_success() {
            bail!("Remote storage returned HTTP {}", status.as_u16());
        }
        Ok(())
    }
    pub fn ensure_layout(&self) -> Result<()> {
        if self.s3 {
            return Ok(());
        }
        let mut current = String::new();
        for part in self.prefix.split('/').filter(|s| !s.is_empty()) {
            current.push_str(part);
            current.push('/');
            let url = self.base.join(&encode(&current, true))?;
            let response = self.request("MKCOL", url, vec![], &[])?;
            if response.status() != StatusCode::METHOD_NOT_ALLOWED {
                Self::check(response.status())?;
            }
        }
        for dir in ["changes/", "attachments/", "blobs/"] {
            let response = self.request("MKCOL", self.url(dir)?, vec![], &[])?;
            if response.status() != StatusCode::METHOD_NOT_ALLOWED {
                Self::check(response.status())?;
            }
        }
        Ok(())
    }
    pub fn get(&self, key: &str, max: usize) -> Result<Option<Vec<u8>>> {
        let response = self.request("GET", self.url(key)?, vec![], &[])?;
        if response.status() == StatusCode::NOT_FOUND {
            return Ok(None);
        }
        Self::check(response.status())?;
        Ok(Some(Self::bytes(response, max)?))
    }
    pub fn put(&self, key: &str, bytes: Vec<u8>) -> Result<bool> {
        let response = self.request(
            "PUT",
            self.url(key)?,
            bytes,
            &[("If-None-Match", "*"), ("Content-Type", "application/json")],
        )?;
        if response.status() == StatusCode::PRECONDITION_FAILED
            || response.status() == StatusCode::CONFLICT
        {
            return Ok(false);
        }
        Self::check(response.status())?;
        Ok(true)
    }
    pub fn list(&self, prefix: &str) -> Result<Vec<String>> {
        let mut found = BTreeSet::new();
        let full = self.full_key(prefix);
        if self.s3 {
            let mut continuation: Option<String> = None;
            let mut tokens = BTreeSet::new();
            loop {
                let mut url = self
                    .base
                    .join(&format!("{}/", encode(&self.bucket, false)))?;
                {
                    let mut pairs = url.query_pairs_mut();
                    pairs
                        .append_pair("list-type", "2")
                        .append_pair("prefix", &full)
                        .append_pair("max-keys", "1000");
                    if let Some(token) = &continuation {
                        pairs.append_pair("continuation-token", token);
                    }
                }
                let response = self.request("GET", url, vec![], &[])?;
                Self::check(response.status())?;
                let raw = Self::bytes(response, 16 * 1024 * 1024)?;
                for key in xml_values(&raw, b"Key")? {
                    if let Some(relative) = key
                        .strip_prefix(if self.prefix.is_empty() {
                            ""
                        } else {
                            &self.prefix
                        })
                        .map(|s| s.trim_start_matches('/'))
                    {
                        if relative.starts_with(prefix) {
                            found.insert(relative.to_string());
                        }
                    }
                }
                if xml_values(&raw, b"IsTruncated")?
                    .first()
                    .is_some_and(|s| s == "true")
                {
                    let next = xml_values(&raw, b"NextContinuationToken")?
                        .into_iter()
                        .next()
                        .ok_or_else(|| {
                            anyhow::anyhow!("Truncated S3 listing has no continuation token")
                        })?;
                    if !tokens.insert(next.clone()) {
                        bail!("S3 listing repeated its continuation token");
                    }
                    continuation = Some(next);
                } else {
                    break;
                }
                if found.len() > 1_000_000 {
                    bail!("Remote workspace listing is too large");
                }
            }
        } else {
            let directory = self.url(prefix)?;
            let response=self.request("PROPFIND",directory.clone(),b"<?xml version=\"1.0\"?><d:propfind xmlns:d=\"DAV:\"><d:prop><d:resourcetype/></d:prop></d:propfind>".to_vec(),&[("Depth","1"),("Content-Type","application/xml")])?;
            if response.status() == StatusCode::NOT_FOUND {
                return Ok(Vec::new());
            }
            Self::check(response.status())?;
            let raw = Self::bytes(response, 32 * 1024 * 1024)?;
            for href in xml_values(&raw, b"href")? {
                let url = directory
                    .join(&href)
                    .map_err(|_| anyhow::anyhow!("Invalid WebDAV listing URL"))?;
                if url.origin() != directory.origin() {
                    bail!("WebDAV listing redirected to an unrelated origin");
                }
                if let Some(suffix) = url.path().strip_prefix(directory.path()) {
                    if suffix.is_empty() || suffix.contains('/') {
                        continue;
                    }
                    // Protocol-generated filenames are ASCII identifiers; encoded
                    // separators and arbitrary server-supplied paths are rejected.
                    if suffix
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
                    {
                        found.insert(format!("{prefix}{suffix}"));
                    }
                }
            }
        }
        Ok(found.into_iter().collect())
    }
}
fn xml_values(raw: &[u8], tag: &[u8]) -> Result<Vec<String>> {
    let mut reader = Reader::from_reader(raw);
    reader.config_mut().trim_text(true);
    let mut out = Vec::new();
    let mut target = false;
    let mut value = String::new();
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) if e.local_name().as_ref() == tag => {
                target = true;
                value.clear();
            }
            Ok(Event::Text(e)) if target => value.push_str(
                &e.unescape()
                    .map_err(|_| anyhow::anyhow!("Invalid XML text from storage"))?,
            ),
            Ok(Event::End(e)) if e.local_name().as_ref() == tag => {
                out.push(value.clone());
                target = false;
            }
            Ok(Event::Eof) => break,
            Err(_) => bail!("Invalid XML response from storage"),
            _ => {}
        }
    }
    Ok(out)
}
