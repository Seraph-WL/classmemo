//! Counters live only in local SQLite metadata. No prompts, models, keys or students.
use crate::{meta, set_meta, Store};
use anyhow::Result;
use serde::{Deserialize, Serialize};

const KEY: &str = "model_token_usage";
#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TokenUsage {
    pub requests: u64,
    pub unreported: u64,
    pub input: u64,
    pub output: u64,
    pub cached: u64,
    pub cache_write: u64,
}

impl Store {
    pub fn model_usage(&self) -> Result<TokenUsage> {
        let c = self.connection()?;
        Ok(meta(&c, KEY)?
            .map(|s| serde_json::from_str(&s))
            .transpose()?
            .unwrap_or_default())
    }

    pub fn count_model_tokens(&self, change: TokenUsage) -> Result<TokenUsage> {
        let c = self.connection()?;
        let transaction = c.unchecked_transaction()?;
        let usage: TokenUsage = meta(&transaction, KEY)?
            .map(|s| serde_json::from_str(&s))
            .transpose()?
            .unwrap_or_default();
        let add = |a: u64, b: u64| a.saturating_add(b).min(9_007_199_254_740_991);
        let next = TokenUsage {
            requests: add(usage.requests, change.requests),
            unreported: add(usage.unreported, change.unreported),
            input: add(usage.input, change.input),
            output: add(usage.output, change.output),
            cached: add(usage.cached, change.cached),
            cache_write: add(usage.cache_write, change.cache_write),
        };
        set_meta(&transaction, KEY, &serde_json::to_string(&next)?)?;
        transaction.commit()?;
        Ok(next)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn usage_persists_locally_without_entities_or_portable_counters() {
        let directory = tempfile::tempdir().unwrap();
        let source = directory.path().join("source");
        let backup = directory.path().join("copy");
        let store = Store::open(&source).unwrap();
        let delta = TokenUsage {
            requests: 1,
            input: 17,
            cached: 5,
            output: 3,
            ..Default::default()
        };
        store.count_model_tokens(delta).unwrap();
        let count = store.count_model_tokens(delta).unwrap();
        assert_eq!((count.input, count.cached, count.output), (34, 10, 6));
        drop(store);
        let reopened = Store::open(source).unwrap();
        assert_eq!(reopened.model_usage().unwrap(), count);
        assert_eq!(
            reopened
                .dispatch("entity.list", serde_json::json!({}))
                .unwrap()["total"],
            0
        );
        reopened
            .dispatch("workspace.backup", serde_json::json!({"path":backup}))
            .unwrap();
        assert_eq!(
            Store::open(backup).unwrap().model_usage().unwrap(),
            TokenUsage::default()
        );
    }
}
