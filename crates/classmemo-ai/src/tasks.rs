use anyhow::{anyhow, bail, Result};
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    sync::{Arc, Mutex},
};
use tokio_util::sync::CancellationToken;

pub type Emit = Arc<dyn Fn(Value) + Send + Sync>;

struct Entry {
    task: Value,
    cancel: CancellationToken,
}
pub struct Tasks {
    entries: Mutex<BTreeMap<String, Entry>>,
    emit: Emit,
}
#[derive(Clone)]
pub struct Control {
    pub id: String,
    pub cancel: CancellationToken,
}

impl Tasks {
    pub fn new(emit: Emit) -> Self {
        Self {
            entries: Mutex::new(BTreeMap::new()),
            emit,
        }
    }

    pub fn create(&self, kind: &str, initial_result: Value) -> Result<(Value, Control)> {
        let mut entries = self
            .entries
            .lock()
            .map_err(|_| anyhow!("任务状态锁不可用"))?;
        if entries.values().filter(|e| !terminal(&e.task)).count() >= 32 {
            bail!("处理任务过多，请等待部分任务完成");
        }
        if entries.len() >= 200 {
            let oldest = entries
                .iter()
                .filter(|(_, e)| terminal(&e.task))
                .min_by_key(|(_, e)| e.task["createdAt"].as_str())
                .map(|(id, _)| id.clone());
            if let Some(id) = oldest {
                entries.remove(&id);
            }
        }
        let id = uuid::Uuid::new_v4().to_string();
        let now = chrono::Utc::now().to_rfc3339();
        let task = json!({"id":id,"kind":kind,"status":"queued","progress":0,"createdAt":now,"updatedAt":now,"result":initial_result});
        let cancel = CancellationToken::new();
        entries.insert(
            id.clone(),
            Entry {
                task: task.clone(),
                cancel: cancel.clone(),
            },
        );
        drop(entries);
        (self.emit)(json!({"type":"task.updated","task":task}));
        Ok((task, Control { id, cancel }))
    }

    pub fn update(&self, id: &str, progress: f64, message: &str) {
        let task = {
            let Ok(mut entries) = self.entries.lock() else {
                return;
            };
            let Some(entry) = entries.get_mut(id) else {
                return;
            };
            if terminal(&entry.task) {
                return;
            }
            entry.task["status"] = json!("running");
            entry.task["progress"] = json!(progress.clamp(0., 0.99));
            entry.task["message"] = json!(message);
            entry.task["updatedAt"] = json!(chrono::Utc::now().to_rfc3339());
            entry.task.clone()
        };
        (self.emit)(json!({"type":"task.updated","task":task}));
    }

    pub fn finish(&self, id: &str, result: &Result<Value>) {
        let task = {
            let Ok(mut entries) = self.entries.lock() else {
                return;
            };
            let Some(entry) = entries.get_mut(id) else {
                return;
            };
            if terminal(&entry.task) {
                return;
            }
            if entry.cancel.is_cancelled() {
                entry.task["status"] = json!("cancelled");
            } else {
                match result {
                    Ok(value) => {
                        entry.task["status"] = json!("completed");
                        entry.task["progress"] = json!(1);
                        entry.task["result"] = value.clone();
                        entry.task["message"] = json!("处理完成");
                    }
                    Err(error) => {
                        entry.task["status"] = json!("failed");
                        entry.task["error"] = json!(error.to_string());
                        entry.task["message"] = json!("处理失败，原始材料已保留");
                    }
                }
            }
            entry.task["updatedAt"] = json!(chrono::Utc::now().to_rfc3339());
            entry.task.clone()
        };
        (self.emit)(json!({"type":"task.updated","task":task}));
    }

    pub fn list(&self) -> Result<Value> {
        let entries = self
            .entries
            .lock()
            .map_err(|_| anyhow!("任务状态锁不可用"))?;
        let mut tasks: Vec<_> = entries.values().map(|e| e.task.clone()).collect();
        tasks.sort_by(|a, b| b["createdAt"].as_str().cmp(&a["createdAt"].as_str()));
        Ok(json!(tasks))
    }

    pub fn cancel(&self, id: &str) -> Result<Value> {
        let task = {
            let mut entries = self
                .entries
                .lock()
                .map_err(|_| anyhow!("任务状态锁不可用"))?;
            let entry = entries.get_mut(id).ok_or_else(|| anyhow!("任务不存在"))?;
            if !terminal(&entry.task) {
                entry.cancel.cancel();
                entry.task["status"] = json!("cancelled");
                entry.task["message"] = json!("已取消，原始材料已保留");
                entry.task["updatedAt"] = json!(chrono::Utc::now().to_rfc3339());
            }
            entry.task.clone()
        };
        (self.emit)(json!({"type":"task.updated","task":task}));
        Ok(task)
    }
}

fn terminal(task: &Value) -> bool {
    matches!(
        task["status"].as_str(),
        Some("completed" | "failed" | "cancelled")
    )
}

impl Control {
    pub fn check(&self) -> Result<()> {
        if self.cancel.is_cancelled() {
            bail!("任务已取消，原始材料已保留");
        }
        Ok(())
    }
}
