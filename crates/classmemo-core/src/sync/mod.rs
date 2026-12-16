mod codec;
mod transport;

use crate::{
    attachments::{self, Attachment},
    entities, meta, now, private_permissions, set_meta, validation, Entity, Store, SyncChange,
};
use anyhow::{bail, Result};
use codec::Codec;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    io::Write,
    path::Path,
};
use transport::Remote;
use uuid::Uuid;

pub struct Runtime {
    pub status: &'static str,
    pub error: Option<String>,
    pub last_synced_at: Option<String>,
}
impl Default for Runtime {
    fn default() -> Self {
        Self {
            status: "idle",
            error: None,
            last_synced_at: None,
        }
    }
}
pub fn load_config(root: &Path) -> Result<Value> {
    let path = root.join("private").join("sync.json");
    if path.exists() {
        let config: Value = serde_json::from_slice(&fs::read(path)?)
            .map_err(|_| anyhow::anyhow!("Local sync configuration is damaged"))?;
        validate_config(&config)?;
        Ok(config)
    } else {
        Ok(default_config())
    }
}
pub fn default_config() -> Value {
    json!({"enabled":false,"backend":"webdav","endpoint":"","prefix":"classmemo","syncAttachments":true})
}

fn preserve_damaged_config(root: &Path) -> Result<()> {
    let original = root.join("private").join("sync.json");
    if !original.exists() || load_config(root).is_ok() {
        return Ok(());
    }
    let recovery = root
        .join("private")
        .join(format!("sync-damaged-{}.json", Uuid::new_v4()));
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut source = fs::File::open(&original).map_err(|_| {
        anyhow::anyhow!(
            "Cannot preserve the damaged sync configuration; the original file was not replaced"
        )
    })?;
    let mut output = options.open(&recovery)?;
    std::io::copy(&mut source, &mut output)?;
    output.sync_all()?;
    private_permissions(&recovery, false)?;
    Ok(())
}
fn validate_config(c: &Value) -> Result<()> {
    if !c["enabled"].is_boolean()
        || !c["backend"]
            .as_str()
            .is_some_and(|v| ["webdav", "s3"].contains(&v))
    {
        bail!("Invalid params: sync requires enabled and a supported backend");
    }
    for field in [
        "endpoint",
        "username",
        "password",
        "bucket",
        "region",
        "accessKeyId",
        "secretAccessKey",
        "prefix",
        "passphrase",
    ] {
        if let Some(v) = c.get(field) {
            if !v.is_string() || v.as_str().unwrap().len() > 8192 {
                bail!("Invalid params: invalid sync {field}");
            }
        }
    }
    if let Some(v) = c.get("syncAttachments") {
        if !v.is_boolean() {
            bail!("Invalid params: syncAttachments must be boolean");
        }
    }
    let endpoint = c["endpoint"].as_str().unwrap_or("");
    if !endpoint.is_empty() {
        let url = url::Url::parse(endpoint)
            .map_err(|_| anyhow::anyhow!("Invalid params: sync endpoint must be an HTTP(S) URL"))?;
        if !["http", "https"].contains(&url.scheme())
            || url.host_str().is_none()
            || url.password().is_some()
            || !url.username().is_empty()
            || url.query().is_some()
            || url.fragment().is_some()
        {
            bail!("Invalid params: sync URL must not contain credentials, query, or fragment");
        }
        if url.scheme() == "http"
            && !url
                .host_str()
                .is_some_and(|h| h == "localhost" || h == "127.0.0.1" || h == "[::1]" || h == "::1")
        {
            bail!("Invalid params: remote sync requires HTTPS; HTTP is supported for localhost testing only");
        }
    }
    if c["enabled"] == true && endpoint.is_empty() {
        bail!("Invalid params: an endpoint is required to enable sync");
    }
    let prefix = c["prefix"].as_str().unwrap_or("").trim_matches('/');
    if prefix
        .split('/')
        .any(|p| p == "." || p == ".." || p.contains('\\') || p.chars().any(char::is_control))
    {
        bail!("Invalid params: invalid storage prefix");
    }
    if c["backend"] == "s3" && c["enabled"] == true {
        let bucket = c["bucket"].as_str().unwrap_or("");
        if bucket.is_empty()
            || !bucket
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b".-_".contains(&b))
        {
            bail!("Invalid params: a valid S3 bucket is required");
        }
        if c["accessKeyId"].as_str().unwrap_or("").is_empty()
            || c["secretAccessKey"].as_str().unwrap_or("").is_empty()
        {
            bail!("Invalid params: S3 access credentials are required");
        }
    }
    Ok(())
}
const SECRET_FIELDS: [&str; 4] = ["password", "accessKeyId", "secretAccessKey", "passphrase"];

fn endpoint(config: &Value) -> String {
    config["endpoint"].as_str().and_then(|url| url::Url::parse(url).ok())
        .map(|url| url.as_str().trim_end_matches('/').to_owned()).unwrap_or_default()
}

fn namespace(config: &Value) -> String {
    use sha2::{Digest, Sha256};
    let account = if config["backend"] == "webdav" { &config["username"] } else { &config["bucket"] };
    let identity = json!([config["backend"], endpoint(config), account.as_str().unwrap_or(""),
        config["prefix"].as_str().unwrap_or("").trim_matches('/')]);
    hex::encode(Sha256::digest(identity.to_string().as_bytes()))
}

fn manifest() -> Value {
    json!({"protocol":"classmemo-sync","schemaVersion":1,"format":"immutable-changes"})
}

fn require_empty_namespace(remote: &Remote) -> Result<()> {
    for prefix in ["changes/", "attachments/", "blobs/"] {
        if !remote.list(prefix)?.is_empty() {
            bail!("此同步位置已有数据但缺少清单。请恢复原清单，或使用新的空前缀。");
        }
    }
    Ok(())
}

fn redact(c: &Value) -> Value {
    let mut out = c.clone();
    out.as_object_mut().unwrap().remove("targetSecrets");
    for key in ["password", "secretAccessKey", "accessKeyId", "passphrase"] {
        out.as_object_mut().unwrap().remove(key);
    }
    out["hasCredential"] = json!(
        !c["password"].as_str().unwrap_or("").is_empty()
            || !c["secretAccessKey"].as_str().unwrap_or("").is_empty()
    );
    out["hasPassphrase"] = json!(!c["passphrase"].as_str().unwrap_or("").is_empty());
    out
}

impl Store {
    pub(crate) fn sync_status(&self) -> Result<Value> {
        let config = self
            .sync_config
            .lock()
            .map_err(|_| anyhow::anyhow!("Sync settings lock unavailable"))?;
        let runtime = self
            .sync_runtime
            .lock()
            .map_err(|_| anyhow::anyhow!("Sync status lock unavailable"))?;
        self.status_for(&config, &runtime)
    }

    fn status_for(&self, config: &Value, runtime: &Runtime) -> Result<Value> {
        let c = self.connection()?;
        let changes: i64 =
            c.query_row("SELECT COUNT(*) FROM changes WHERE uploaded=0", [], |r| {
                r.get(0)
            })?;
        let attachments: i64 = if config["syncAttachments"].as_bool().unwrap_or(true) {
            c.query_row(
                "SELECT COUNT(*) FROM attachments WHERE uploaded=0",
                [],
                |r| r.get(0),
            )?
        } else {
            0
        };
        let conflicts: i64 = c.query_row("SELECT COUNT(*) FROM conflicts", [], |r| r.get(0))?;
        let mut result = json!({"enabled":config["enabled"],"status":runtime.status,"deviceId":self.device_id,"pending":changes+attachments,"conflicts":conflicts,"config":redact(config)});
        if let Some(last) = &runtime.last_synced_at {
            result["lastSyncedAt"] = json!(last);
        }
        if let Some(error) = &runtime.error {
            result["error"] = json!(error);
        }
        Ok(result)
    }
    pub(crate) fn configure_sync(&self, p: &Value) -> Result<Value> {
        let _gate = self
            .sync_gate
            .try_lock()
            .map_err(|_| anyhow::anyhow!("Sync is running; wait before changing its settings"))?;
        let incoming = p["config"]
            .as_object()
            .ok_or_else(|| anyhow::anyhow!("Invalid params: config must be an object"))?;
        let previous = self.sync_config.lock()
            .map_err(|_| anyhow::anyhow!("Sync settings lock unavailable"))?.clone();
        let mut updated = previous.clone();
        for key in [
            "enabled",
            "backend",
            "endpoint",
            "username",
            "password",
            "bucket",
            "region",
            "accessKeyId",
            "secretAccessKey",
            "prefix",
            "passphrase",
            "syncAttachments",
        ] {
            if let Some(value) = incoming.get(key) {
                if !value.is_null() {
                    updated[key] = value.clone();
                }
            }
        }
        if incoming.get("clearCredentials") == Some(&json!(true)) {
            for key in ["password", "accessKeyId", "secretAccessKey"] {
                updated.as_object_mut().unwrap().remove(key);
            }
        }
        if incoming.get("clearPassphrase") == Some(&json!(true)) {
            updated.as_object_mut().unwrap().remove("passphrase");
        }
        let old_key = namespace(&previous);
        let new_key = namespace(&updated);
        let remote_changed = old_key != new_key;
        let mut history = previous["targetSecrets"].as_object().cloned().unwrap_or_default();
        if !endpoint(&previous).is_empty() {
            let saved: serde_json::Map<_,_> = SECRET_FIELDS.iter().filter_map(|&field|
                previous.get(field).map(|value| (field.to_string(), value.clone()))).collect();
            history.insert(old_key, Value::Object(saved));
        }
        let remembered = history.get(&new_key);
        let account_changed = endpoint(&updated) != endpoint(&previous) || previous["backend"] != updated["backend"] ||
            (updated["backend"] == "webdav" && previous["username"] != updated["username"]);
        if remote_changed {
            for field in SECRET_FIELDS {
                let clear_flag = if field == "passphrase" { "clearPassphrase" } else { "clearCredentials" };
                if incoming.get(field).is_some_and(|value| !value.is_null()) || incoming.get(clear_flag) == Some(&json!(true)) { continue; }
                if let Some(saved) = remembered {
                    updated.as_object_mut().unwrap().remove(field);
                    if let Some(value) = saved.get(field) { updated[field] = value.clone(); }
                } else if account_changed && field != "passphrase" {
                    updated.as_object_mut().unwrap().remove(field);
                }
            }
        }
        validate_config(&updated)?;
        let passphrase = updated["passphrase"].as_str().unwrap_or("");
        let explicitly_forgot = updated["enabled"] == false && (incoming.get("clearPassphrase") == Some(&json!(true)) || incoming.get("passphrase") == Some(&json!("")));
        if !explicitly_forgot && remembered.is_some_and(|old| old["passphrase"].as_str().unwrap_or("") != passphrase) {
            let remote = Remote::new(&updated)?;
            if let Some(bytes) = remote.get("manifest.json", 8 * 1024 * 1024)? {
                let verified = Codec::new(passphrase).decode("manifest.json", &bytes).ok()
                    .and_then(|plain| serde_json::from_slice::<Value>(&plain).ok());
                if verified != Some(manifest()) {
                    bail!("新口令无法读取现有同步数据。原设置已保留。更换口令请使用新的空前缀。");
                }
            } else {
                let was_synced = !remote_changed && meta(&*self.connection()?, "last_synced_at")?.is_some();
                if was_synced { bail!("此同步位置的清单缺失。原设置已保留。"); }
                require_empty_namespace(&remote)?;
            }
        }
        // The active target is already held in this private file's top-level fields.
        history.remove(&new_key);
        updated["targetSecrets"] = Value::Object(history);
        preserve_damaged_config(self.data_dir())?;
        let private_dir = self.data_dir().join("private");
        let mut staged = tempfile::NamedTempFile::new_in(&private_dir)?;
        serde_json::to_writer(&mut staged, &updated)?;
        staged.flush()?;
        staged.as_file().sync_all()?;

        let mut active = self.sync_config.lock()
            .map_err(|_| anyhow::anyhow!("Sync settings lock unavailable"))?;
        let mut runtime = self.sync_runtime.lock()
            .map_err(|_| anyhow::anyhow!("Sync status lock unavailable"))?;
        if remote_changed { self.prepare_destination(&new_key)?; }
        let saved_runtime = Runtime {
            status: "idle",
            error: None,
            last_synced_at: if remote_changed { None } else { runtime.last_synced_at.clone() },
        };
        let status = self.status_for(&updated, &saved_runtime)?;
        // Publication makes the destination eligible for automatic uploads, including after
        // restart. Finish all fallible database work first. If publication itself fails,
        // sync_once will prepare the still-active destination before any network operation.
        staged.persist(private_dir.join("sync.json"))?;
        *active = updated;
        *runtime = saved_runtime;
        Ok(status)
    }

    fn prepare_destination(&self, key: &str) -> Result<bool> {
        let mut c = self.connection()?;
        if meta(&c, "sync_delivery_namespace")?.as_deref() == Some(key) { return Ok(false); }
        let tx = c.transaction()?;
        tx.execute_batch("UPDATE changes SET uploaded=0; UPDATE attachments SET uploaded=0; DELETE FROM meta WHERE key='last_synced_at';")?;
        set_meta(&tx, "sync_delivery_namespace", key)?;
        tx.commit()?;
        Ok(true)
    }
    pub(crate) fn sync_conflicts(&self) -> Result<Value> {
        let c = self.connection()?;
        let mut statement=c.prepare("SELECT id,entity_id,local_payload,remote_payload,created_at FROM conflicts ORDER BY created_at,id")?;
        let rows = statement.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, String>(4)?,
            ))
        })?;
        let mut out = Vec::new();
        for row in rows {
            let (id, entity, local, remote, created) = row?;
            out.push(json!({"id":id,"entityId":entity,"local":serde_json::from_str::<Value>(&local)?,"remote":serde_json::from_str::<Value>(&remote)?,"createdAt":created}));
        }
        Ok(json!(out))
    }
    pub(crate) fn resolve_conflict(&self, p: &Value) -> Result<Value> {
        let id = validation::required_str(p, "id")?;
        let choice = validation::required_str(p, "choice")?;
        if !["local", "remote"].contains(&choice) {
            bail!("Invalid params: conflict choice must be local or remote");
        }
        let mut c = self.connection()?;
        let tx = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let row: Option<(String, String)> = tx
            .query_row(
                "SELECT entity_id,remote_payload FROM conflicts WHERE id=?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let (entity_id, remote) =
            row.ok_or_else(|| anyhow::anyhow!("Conflict not found; it may already be resolved"))?;
        let remote: Entity = serde_json::from_str(&remote)?;
        let local = entities::get(&tx, &entity_id)?
            .ok_or_else(|| anyhow::anyhow!("Conflict entity is unavailable"))?;
        if let Some(expected) = p.get("expectedChangeId") {
            if expected.as_str() != Some(local.change_id.as_str()) {
                bail!("此内容刚在本机更新。请保留需要的文字，重新打开比较后再处理。");
            }
        }
        entities::expected(p, Some(&local))?;
        let chosen = if choice == "local" { &local } else { &remote };
        let custom = p.get("data").filter(|v| !v.is_null());
        let data = custom.unwrap_or(&chosen.data).clone();
        validation::entity(&chosen.kind, &data)?;
        let deleted = if custom.is_some() {
            None
        } else {
            chosen.deleted_at.clone()
        };
        if deleted.is_none() {
            validation::references(&tx, &chosen.kind, &data, Some(chosen))?;
        }
        let mut revision_parent = local.clone();
        revision_parent.revision = local.revision.max(remote.revision);
        let entity = entities::create_change(
            &tx,
            &self.device_id,
            &entity_id,
            &local.kind,
            data,
            deleted,
            Some(&revision_parent),
            vec![remote.change_id.clone()],
        )?;
        reconcile(&tx, &entity_id)?;
        tx.commit()?;
        Ok(serde_json::to_value(entity)?)
    }
    pub(crate) fn run_sync(&self) -> Result<Value> {
        let _gate = match self.sync_gate.try_lock() {
            Ok(g) => g,
            Err(_) => return self.sync_status(),
        };
        let config = self
            .sync_config
            .lock()
            .map_err(|_| anyhow::anyhow!("Sync settings lock unavailable"))?
            .clone();
        if config["enabled"] != true {
            return self.sync_status();
        }
        {
            let mut state = self
                .sync_runtime
                .lock()
                .map_err(|_| anyhow::anyhow!("Sync status lock unavailable"))?;
            state.status = "syncing";
            state.error = None;
        }
        let mut received = 0;
        let result = self.sync_once(&config, &mut received);
        let mut state = self
            .sync_runtime
            .lock()
            .map_err(|_| anyhow::anyhow!("Sync status lock unavailable"))?;
        match result {
            Ok(()) => {
                let last = now();
                {
                    let c = self.connection()?;
                    set_meta(&c, "last_synced_at", &last)?;
                }
                state.status = "idle";
                state.last_synced_at = Some(last);
                state.error = None;
            }
            Err(error) => {
                state.status = "error";
                state.error = Some(error.to_string());
            }
        }
        drop(state);
        let mut status = self.sync_status()?;
        status["receivedChanges"] = serde_json::json!(received);
        Ok(status)
    }
    fn sync_once(&self, config: &Value, received: &mut usize) -> Result<()> {
        validate_config(config)?;
        if self.prepare_destination(&namespace(config))? {
            self.sync_runtime.lock().map_err(|_| anyhow::anyhow!("Sync status lock unavailable"))?.last_synced_at = None;
        }
        let remote = Remote::new(config)?;
        let codec = Codec::new(config["passphrase"].as_str().unwrap_or(""));
        remote.ensure_layout()?;
        let manifest = manifest();
        put_verified(
            &remote,
            &codec,
            "manifest.json",
            &serde_json::to_vec(&manifest)?,
            true,
        )?;
        let known: BTreeSet<String> = {
            let c = self.connection()?;
            let mut statement = c.prepare("SELECT change_id FROM changes")?;
            let rows = statement
                .query_map([], |r| r.get::<_, String>(0))?
                .collect::<rusqlite::Result<BTreeSet<_>>>()?;
            rows
        };
        let mut incoming = Vec::new();
        for key in remote.list("changes/")? {
            let id = object_id(&key, "changes/", ".json")?;
            if known.contains(id) {
                continue;
            }
            let encoded = remote
                .get(&key, 8 * 1024 * 1024)?
                .ok_or_else(|| anyhow::anyhow!("Remote change disappeared; retry sync"))?;
            let plain = codec.decode(&key, &encoded)?;
            let change: SyncChange = serde_json::from_slice(&plain)
                .map_err(|_| anyhow::anyhow!("Remote change has an invalid schema"))?;
            validate_change(&change, id)?;
            incoming.push(change);
        }
        if !incoming.is_empty() {
            let mut c = self.connection()?;
            let tx = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            ingest(&tx, &incoming)?;
            tx.commit()?;
            *received = incoming.len();
        }
        let pending: Vec<(String, String)> = {
            let c = self.connection()?;
            let mut statement =
                c.prepare("SELECT change_id,payload FROM changes WHERE uploaded=0 ORDER BY rowid")?;
            let rows = statement
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            rows
        };
        for (id, payload) in pending {
            let key = format!("changes/{id}.json");
            put_verified(&remote, &codec, &key, payload.as_bytes(), true)?;
            let c = self.connection()?;
            c.execute("UPDATE changes SET uploaded=1 WHERE change_id=?1", [id])?;
        }
        if config["syncAttachments"].as_bool().unwrap_or(true) {
            let pending = {
                let c = self.connection()?;
                attachments::pending(&c)?
            };
            for a in pending {
                let path = self.resolve_attachment(&a.id)?;
                let bytes = fs::read(path)?;
                let blob = format!("blobs/{}.bin", a.sha256);
                put_verified(&remote, &codec, &blob, &bytes, false)?;
                let key = format!("attachments/{}.json", a.id);
                put_verified(&remote, &codec, &key, &serde_json::to_vec(&a)?, true)?;
                let c = self.connection()?;
                c.execute("UPDATE attachments SET uploaded=1 WHERE id=?1", [&a.id])?;
            }
            for key in remote.list("attachments/")? {
                let id = object_id(&key, "attachments/", ".json")?;
                let existing = {
                    let c = self.connection()?;
                    attachments::get(&c, id)?
                };
                if existing.is_some() && self.resolve_attachment(id).is_ok() {
                    continue;
                }
                let encoded = remote
                    .get(&key, 1024 * 1024)?
                    .ok_or_else(|| anyhow::anyhow!("Remote attachment metadata disappeared"))?;
                let plain = codec.decode(&key, &encoded)?;
                let a: Attachment = serde_json::from_slice(&plain)
                    .map_err(|_| anyhow::anyhow!("Invalid remote attachment metadata"))?;
                attachments::validate(&a)?;
                if a.id != id {
                    bail!("Remote attachment identifier mismatch");
                }
                if existing
                    .as_ref()
                    .is_some_and(|old| old.sha256 != a.sha256 || old.size != a.size)
                {
                    bail!("Remote attachment ID was reused with different content");
                }
                let blob = format!("blobs/{}.bin", a.sha256);
                let bytes = remote.get(&blob, 360 * 1024 * 1024)?.ok_or_else(|| {
                    anyhow::anyhow!("Remote attachment bytes are missing; retry sync")
                })?;
                let bytes = codec.decode(&blob, &bytes)?;
                attachments::write_download(self.data_dir(), &a, &bytes)?;
                if existing.is_none() {
                    let c = self.connection()?;
                    attachments::insert(&c, &a, true)?;
                }
                // A previous run may have committed the entity but failed to fetch its file.
                *received += 1;
            }
        }
        Ok(())
    }
}

fn object_id<'a>(key: &'a str, prefix: &str, suffix: &str) -> Result<&'a str> {
    let id = key
        .strip_prefix(prefix)
        .and_then(|s| s.strip_suffix(suffix))
        .ok_or_else(|| anyhow::anyhow!("Unexpected object in remote sync namespace"))?;
    validation::id(id)?;
    Ok(id)
}
fn put_verified(
    remote: &Remote,
    codec: &Codec,
    key: &str,
    plain: &[u8],
    json_content: bool,
) -> Result<()> {
    // Check before encrypting; immutable objects can be verified after a lost
    // PUT response without consuming a fresh nonce or replacing any content.
    let compare = |encoded: &[u8]| -> Result<()> {
        let existing = codec.decode(key, encoded)?;
        let equal = if json_content {
            serde_json::from_slice::<Value>(&existing)? == serde_json::from_slice::<Value>(plain)?
        } else {
            existing == plain
        };
        if !equal {
            bail!("Remote immutable object has conflicting content");
        }
        Ok(())
    };
    let max = if json_content {
        8 * 1024 * 1024
    } else {
        360 * 1024 * 1024
    };
    if let Some(existing) = remote.get(key, max)? {
        return compare(&existing);
    }
    if key == "manifest.json" { require_empty_namespace(remote)?; }
    let encoded = codec.encode(key, plain)?;
    if !remote.put(key, encoded)? {
        let existing = remote
            .get(key, max)?
            .ok_or_else(|| anyhow::anyhow!("Remote object changed during creation; retry sync"))?;
        compare(&existing)?;
    }
    Ok(())
}
fn validate_change(change: &SyncChange, id: &str) -> Result<()> {
    if change.schema_version != 1
        || change.change_id != id
        || change.entity.change_id != id
        || change.device_id != change.entity.device_id
        || change.entity.revision == 0
        || change.entity.revision > i64::MAX as u64
    {
        bail!("Invalid remote change identity or version");
    }
    validation::id(id)?;
    validation::id(&change.device_id)?;
    validation::id(&change.entity.id)?;
    validation::entity(&change.entity.kind, &change.entity.data)?;
    if chrono::DateTime::parse_from_rfc3339(&change.entity.updated_at).is_err() {
        bail!("Invalid remote timestamp");
    }
    if let Some(t) = &change.entity.deleted_at {
        if chrono::DateTime::parse_from_rfc3339(t).is_err() {
            bail!("Invalid remote tombstone timestamp");
        }
    }
    if change.resolved_change_ids.len() > 512 {
        bail!("Too many resolution parents");
    }
    for parent in change
        .base_change_id
        .iter()
        .chain(change.resolved_change_ids.iter())
    {
        validation::id(parent)?;
        if parent == id {
            bail!("Remote change cannot be its own ancestor");
        }
    }
    Ok(())
}
fn ingest(c: &Connection, incoming: &[SyncChange]) -> Result<()> {
    let mut ids = BTreeSet::new();
    for change in incoming {
        let payload = serde_json::to_string(change)?;
        if let Some(existing) = c
            .query_row(
                "SELECT payload FROM changes WHERE change_id=?1",
                [&change.change_id],
                |r| r.get::<_, String>(0),
            )
            .optional()?
        {
            if serde_json::from_str::<Value>(&existing)? != serde_json::from_str::<Value>(&payload)?
            {
                bail!("A change ID was reused with different content");
            }
            continue;
        }
        if let Some(current) = entities::get(c, &change.entity.id)? {
            if current.kind != change.entity.kind {
                bail!("Remote entity kind changed unexpectedly");
            }
        }
        c.execute("INSERT INTO changes(change_id,entity_id,device_id,base_change_id,payload,uploaded) VALUES(?1,?2,?3,?4,?5,1)",params![change.change_id,change.entity.id,change.device_id,change.base_change_id,payload])?;
        ids.insert(change.entity.id.clone());
    }
    for change in incoming {
        for parent in change
            .base_change_id
            .iter()
            .chain(change.resolved_change_ids.iter())
        {
            let raw: Option<String> = c
                .query_row(
                    "SELECT payload FROM changes WHERE change_id=?1",
                    [parent],
                    |r| r.get(0),
                )
                .optional()?;
            let parent: SyncChange = serde_json::from_str(&raw.ok_or_else(|| {
                anyhow::anyhow!(
                    "Remote history is incomplete; retry sync after other devices finish uploading"
                )
            })?)?;
            if parent.entity.id != change.entity.id
                || parent.entity.kind != change.entity.kind
                || parent.entity.revision >= change.entity.revision
            {
                bail!("Remote change ancestry is invalid");
            }
        }
        if change.base_change_id.is_none() && change.entity.revision != 1 {
            bail!("Remote initial change must have revision 1");
        }
    }
    for id in ids {
        reconcile(c, &id)?;
    }
    Ok(())
}
fn changes_for(c: &Connection, id: &str) -> Result<BTreeMap<String, SyncChange>> {
    let mut statement = c.prepare("SELECT payload FROM changes WHERE entity_id=?1")?;
    let mut out = BTreeMap::new();
    for raw in statement.query_map([id], |r| r.get::<_, String>(0))? {
        let change: SyncChange = serde_json::from_str(&raw?)?;
        out.insert(change.change_id.clone(), change);
    }
    Ok(out)
}
fn ancestor(older: &str, newer: &str, changes: &BTreeMap<String, SyncChange>) -> bool {
    let mut stack = vec![newer.to_string()];
    let mut seen = BTreeSet::new();
    while let Some(id) = stack.pop() {
        if id == older {
            return true;
        }
        if !seen.insert(id.clone()) {
            continue;
        }
        if let Some(change) = changes.get(&id) {
            stack.extend(
                change
                    .base_change_id
                    .iter()
                    .chain(change.resolved_change_ids.iter())
                    .cloned(),
            );
        }
    }
    false
}
fn reconcile(c: &Connection, id: &str) -> Result<()> {
    let changes = changes_for(c, id)?;
    let mut heads: BTreeSet<String> = changes.keys().cloned().collect();
    for change in changes.values() {
        for parent in change
            .base_change_id
            .iter()
            .chain(change.resolved_change_ids.iter())
        {
            heads.remove(parent);
        }
    }
    if heads.is_empty() {
        bail!("Remote history contains no valid head");
    }
    let current = entities::get(c, id)?;
    let chosen = if let Some(local) = &current {
        if heads.contains(&local.change_id) {
            local.change_id.clone()
        } else {
            heads
                .iter()
                .find(|head| ancestor(&local.change_id, head, &changes))
                .cloned()
                .unwrap_or_else(|| heads.first().unwrap().clone())
        }
    } else {
        heads.first().unwrap().clone()
    };
    let entity = &changes[&chosen].entity;
    entities::write(c, entity)?;
    let old_dates: BTreeMap<String, String> = {
        let mut statement =
            c.prepare("SELECT remote_change_id,created_at FROM conflicts WHERE entity_id=?1")?;
        let rows = statement
            .query_map([id], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<rusqlite::Result<BTreeMap<_, _>>>()?;
        rows
    };
    c.execute("DELETE FROM conflicts WHERE entity_id=?1", [id])?;
    for head in heads {
        if head == chosen {
            continue;
        }
        let remote = &changes[&head].entity;
        let conflict_id = Uuid::new_v5(
            &Uuid::NAMESPACE_URL,
            format!("classmemo:conflict:{id}:{head}").as_bytes(),
        )
        .to_string();
        let created = old_dates.get(&head).cloned().unwrap_or_else(now);
        c.execute("INSERT INTO conflicts(id,entity_id,local_payload,remote_payload,remote_change_id,created_at) VALUES(?1,?2,?3,?4,?5,?6)",params![conflict_id,id,serde_json::to_string(entity)?,serde_json::to_string(remote)?,head,created])?;
    }
    Ok(())
}
