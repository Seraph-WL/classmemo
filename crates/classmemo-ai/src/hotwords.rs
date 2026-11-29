use crate::{optional, AiService};
use anyhow::{bail, Result};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashSet;

#[derive(Deserialize)]
struct Group {
    enabled: bool,
    words: Vec<String>,
}

impl AiService {
    pub(crate) fn transcription_hotwords(&self, record: &Value) -> Result<Vec<String>> {
        let data = &record["data"];
        let students = if let Some(class) = optional(data, "classId") {
            self.entities("student", Some(class), None)?
        } else {
            let mut students = Vec::new();
            for id in data["studentIds"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
            {
                let student = self.inner.store.dispatch("entity.get", json!({"id":id}))?;
                if student["kind"] == "student" && student["deletedAt"].is_null() {
                    students.push(student);
                }
            }
            students
        };

        let config = self
            .inner
            .store
            .dispatch("entity.get", json!({"id":"asr-hotword-groups-v1"}))?;
        let groups: Vec<Group> = if config.is_null() || !config["deletedAt"].is_null() {
            serde_json::from_str(include_str!(
                "../../../packages/shared/src/asr-hotwords-defaults.json"
            ))?
        } else {
            if config["kind"] != "workstation" || config["data"]["collection"] != "__asrHotwords" {
                bail!("工作空间热词配置类型有误");
            }
            serde_json::from_value(config["data"]["value"].clone())?
        };
        let names = students
            .iter()
            .filter_map(|s| optional(&s["data"], "name"))
            .map(str::to_owned);
        let enabled = groups
            .into_iter()
            .filter(|g| g.enabled)
            .flat_map(|g| g.words);
        let mut seen = HashSet::new();
        Ok(names
            .chain(enabled)
            .map(|w| w.trim().to_owned())
            .filter(|w| !w.is_empty() && seen.insert(w.clone()))
            .collect())
    }
}
