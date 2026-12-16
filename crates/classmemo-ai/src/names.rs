#[cfg(feature = "local-asr")]
pub fn pinyin_of(value: &str) -> String {
    use pinyin::ToPinyin;
    value
        .to_pinyin()
        .flatten()
        .map(|p| p.plain())
        .collect::<Vec<_>>()
        .join("")
}

/// Only an unambiguous exact name/alias within the selected class may attach an ID.
/// Homophones and model-proposed IDs remain suggestions until teacher confirmation.
pub fn match_student<'a>(candidate: &str, students: &'a [serde_json::Value]) -> Option<&'a str> {
    if candidate.trim().is_empty() {
        return None;
    }
    let matches: Vec<_> = students
        .iter()
        .filter(|s| {
            s["data"]["name"].as_str() == Some(candidate.trim())
                || s["data"]["aliases"]
                    .as_array()
                    .is_some_and(|a| a.iter().any(|v| v.as_str() == Some(candidate.trim())))
        })
        .collect();
    if matches.len() == 1 {
        matches[0]["id"].as_str()
    } else {
        None
    }
}

use crate::AiService;
use anyhow::Result;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;

/// One dictionary per request. Aliases have their own codes so we can verify
/// the exact spelling in the source, even when two students share an alias.
pub(crate) struct NameMask {
    enabled: bool,
    prefix: String,
    names: HashMap<char, Vec<String>>,
    codes: HashMap<String, String>,
    issued: HashMap<String, String>,
}

impl AiService {
    pub(crate) fn mask_enabled(&self) -> Result<bool> {
        // Same key as workstationId("extension", "settings", "ai").
        let hash = Sha256::digest(br#"["teacher-workbench-v3","extension","settings","ai"]"#);
        let row = self
            .inner
            .store
            .dispatch("entity.get", json!({"id":format!("ws_{hash:x}")}))?;
        Ok(!(row["deletedAt"].is_null()
            && row["kind"] == "workstation"
            && row["data"]["namespace"] == "teacher-workbench-v3"
            && row["data"]["collection"] == "settings"
            && row["data"]["key"] == "ai"
            && row["data"]["value"]["mask"] == false))
    }

    pub(crate) fn name_mask(&self) -> Result<NameMask> {
        let enabled = self.mask_enabled()?;
        let students = if enabled {
            self.entities("student", None, None)?
        } else {
            vec![]
        };
        Ok(NameMask::new(enabled, &students))
    }
}

impl NameMask {
    pub(crate) fn new(enabled: bool, students: &[Value]) -> Self {
        let mut names: HashMap<char, Vec<String>> = HashMap::new();
        if enabled {
            for student in students {
                let data = &student["data"];
                for name in std::iter::once(&data["name"])
                    .chain(data["aliases"].as_array().into_iter().flatten())
                    .filter_map(Value::as_str)
                    .map(str::trim)
                {
                    if let Some(first) = name.chars().next() {
                        names.entry(first).or_default().push(name.to_string());
                    }
                }
            }
            for choices in names.values_mut() {
                choices.sort_unstable_by_key(|s| std::cmp::Reverse(s.len()));
            }
        }
        Self {
            enabled,
            prefix: format!("【CM{}-", &uuid::Uuid::new_v4().simple().to_string()[..8]),
            names,
            codes: HashMap::new(),
            issued: HashMap::new(),
        }
    }

    pub(crate) fn protect(&mut self, text: &str) -> String {
        if self.names.is_empty() {
            return text.to_owned();
        }
        let mut output = String::new();
        let mut rest = text;
        while let Some(first) = rest.chars().next() {
            if let Some(name) = self
                .names
                .get(&first)
                .and_then(|names| names.iter().find(|name| rest.starts_with(name.as_str())))
            {
                let code = self.codes.entry(name.clone()).or_insert_with(|| {
                    let code = format!("{}{}】", self.prefix, self.issued.len() + 1);
                    self.issued.insert(code.clone(), name.clone());
                    code
                });
                output.push_str(code);
                rest = &rest[name.len()..];
            } else {
                output.push(first);
                rest = &rest[first.len_utf8()..];
            }
        }
        output
    }

    pub(crate) fn restore(&self, text: &str) -> String {
        let mut output = String::new();
        for part in text.split_inclusive('】') {
            if let Some(i) = part.rfind(&self.prefix) {
                if let Some(name) = self.issued.get(&part[i..]) {
                    output.push_str(&part[..i]);
                    output.push_str(name);
                    continue;
                }
            }
            output.push_str(part);
        }
        output
    }

    pub(crate) fn can_link(&self, candidate: &str, protected_source: &str) -> bool {
        !candidate.is_empty()
            && (!self.enabled || self.issued.contains_key(candidate))
            && protected_source.contains(candidate)
    }

    pub(crate) fn protect_data(&mut self, data: &mut Value) {
        if !self.enabled {
            return;
        }
        match data {
            Value::Object(fields) => {
                // Evidence may include a complete copy of the workbench row.
                for key in ["upstream", "studentId", "studentIds"] {
                    fields.remove(key);
                }
                for value in fields.values_mut() {
                    self.protect_data(value);
                }
            }
            Value::Array(items) => {
                for item in items {
                    self.protect_data(item);
                }
            }
            Value::String(text) => *text = self.protect(text),
            _ => {}
        }
    }

    pub(crate) fn restore_data(&self, data: &mut Value) {
        if self.issued.is_empty() {
            return;
        }
        match data {
            Value::Object(fields) => {
                for value in fields.values_mut() {
                    self.restore_data(value);
                }
            }
            Value::Array(items) => {
                for item in items {
                    self.restore_data(item);
                }
            }
            Value::String(text) => *text = self.restore(text),
            _ => {}
        }
    }
}
