//! Local-first business data. Entity writes and their immutable change objects
//! commit together. Network requests never hold the SQLite mutex.
mod attachments;
mod backup;
mod entities;
mod sync;
mod token_usage;
pub use token_usage::TokenUsage;
mod validation;
mod workspace;

use anyhow::{bail, ensure, Context, Result};
use chrono::{SecondsFormat, Utc};
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard},
    time::Duration,
};
use uuid::Uuid;

pub const ENTITY_KINDS: &[&str] = &[
    "class",
    "student",
    "record",
    "event",
    "todo",
    "question",
    "paper",
    "lesson",
    "assessment",
    "score",
    "attendance",
    "workstation",
];

/// Workbench imports commit as one transaction; the byte limit leaves room for
/// the JSON-RPC envelope inside the worker's 8 MiB frame limit.
pub const MAX_ENTITY_BATCH_OPERATIONS: usize = 10_000;
pub const MAX_ENTITY_BATCH_BYTES: usize = 7 * 1024 * 1024;

/// Shared ceiling for files that can be safely imported and synchronized.
pub const MAX_ATTACHMENT_BYTES: u64 = attachments::MAX_ATTACHMENT;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Entity {
    pub id: String,
    pub kind: String,
    pub data: Value,
    pub revision: u64,
    pub updated_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub deleted_at: Option<String>,
    pub change_id: String,
    pub device_id: String,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncChange {
    pub schema_version: u32,
    pub change_id: String,
    pub device_id: String,
    pub entity: Entity,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_change_id: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub resolved_change_ids: Vec<String>,
}

// Require the current tables and indexes exactly. Independent, unused tables
// may exist on disk, but never allow hooks or extra indexes on business tables.
fn check_schema(c: &Connection) -> Result<Vec<String>> {
    const INVALID: &str = "工作空间数据库结构或版本不受支持，请选择当前版本创建的工作空间。";
    let version: i64 = c.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    ensure!(version == 1, INVALID);
    let reference = Connection::open_in_memory()?;
    reference.execute_batch(include_str!("schema.sql"))?;
    let mut expected = reference
        .prepare("SELECT sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*'")?
        .query_map([], |row| row.get::<_, String>(0))?
        .collect::<rusqlite::Result<std::collections::BTreeSet<_>>>()?;
    let mut extra_tables = Vec::new();
    let mut stmt = c.prepare(
        "SELECT type, tbl_name, sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' ORDER BY type='table' DESC",
    )?;
    let mut rows = stmt.query([])?;
    while let Some(row) = rows.next()? {
        let sql: String = row.get(2)?;
        if expected.remove(&sql) {
            continue;
        }
        let table: String = row.get(1)?;
        match row.get::<_, String>(0)?.as_str() {
            "table" if sql.starts_with("CREATE TABLE ") => {
                ensure!(
                    !c.prepare("SELECT 1 FROM pragma_foreign_key_list(?)")?.exists([&table])?,
                    INVALID
                );
                extra_tables.push(table);
            }
            "index" if extra_tables.contains(&table) => {}
            _ => bail!(INVALID),
        }
    }
    ensure!(expected.is_empty(), INVALID);
    Ok(extra_tables)
}

pub struct Store {
    root: PathBuf,
    pub(crate) conn: Mutex<Connection>,
    pub(crate) device_id: String,
    pub(crate) sync_gate: Mutex<()>,
    pub(crate) sync_config: Mutex<Value>,
    pub(crate) sync_runtime: Mutex<sync::Runtime>,
}
impl Store {
    pub fn open(data_dir: impl AsRef<Path>) -> Result<Self> {
        let root = data_dir.as_ref().to_path_buf();
        fs::create_dir_all(&root).context("Cannot create workspace directory")?;
        let db = root.join("classmemo.sqlite");
        let new_database = !db.try_exists()?;
        let conn = Connection::open(&db).context("Cannot open workspace database")?;
        conn.busy_timeout(Duration::from_secs(5))?;
        conn.execute_batch("PRAGMA trusted_schema=OFF;")?;
        if new_database {
            let tx = conn.unchecked_transaction()?;
            tx.execute_batch(include_str!("schema.sql"))?;
            tx.commit()?;
        } else {
            // Never initialize or upgrade a different database in place.
            check_schema(&conn)?;
        }
        private_permissions(&root, true)?;
        private_permissions(&db, false)?;
        for folder in ["attachments", "private"] {
            let p = root.join(folder);
            fs::create_dir_all(&p)?;
            private_permissions(&p, true)?;
        }
        conn.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON;")?;
        let device_id = match meta(&conn, "device_id")? {
            Some(v) => v,
            None => {
                let v = Uuid::new_v4().to_string();
                set_meta(&conn, "device_id", &v)?;
                v
            }
        };
        // Synchronization is optional: damaged credentials or settings must
        // never prevent the teacher from opening their local business data.
        // Keep the original file in place until an explicit settings save can
        // preserve it in a private recovery copy.
        let (config, config_error) = match sync::load_config(&root) {
            Ok(config) => (config, None),
            Err(_) => (
                sync::default_config(),
                Some("Local sync configuration is damaged or unreadable; synchronization is disabled. The original file is retained. Save sync settings to repair the configuration while keeping a private recovery copy.".to_string()),
            ),
        };
        let last = meta(&conn, "last_synced_at")?;
        Ok(Self {
            root,
            conn: Mutex::new(conn),
            device_id,
            sync_gate: Mutex::new(()),
            sync_config: Mutex::new(config),
            sync_runtime: Mutex::new(sync::Runtime {
                last_synced_at: last,
                status: if config_error.is_some() {
                    "error"
                } else {
                    "idle"
                },
                error: config_error,
                ..Default::default()
            }),
        })
    }
    pub fn data_dir(&self) -> &Path {
        &self.root
    }
    pub(crate) fn connection(&self) -> Result<MutexGuard<'_, Connection>> {
        self.conn
            .lock()
            .map_err(|_| anyhow::anyhow!("Workspace database lock is unavailable"))
    }
    pub fn dispatch(&self, method: &str, params: Value) -> Result<Value> {
        if !params.is_object() {
            bail!("Invalid params: expected an object");
        }
        match method {
            "system.info" => Ok(
                json!({"version":env!("CARGO_PKG_VERSION"),"databaseSchemaVersion":1,"syncSchemaVersion":1,"deviceId":self.device_id,"platform":std::env::consts::OS}),
            ),
            "sync.status" => self.sync_status(),
            "sync.configure" => self.configure_sync(&params),
            "sync.run" => self.run_sync(),
            "sync.conflicts" => self.sync_conflicts(),
            "sync.resolve" => self.resolve_conflict(&params),
            "attachments.import" => {
                self.import_attachment(Path::new(validation::required_str(&params, "path")?))
            }
            "internal.importRecording" | "internal.importPhoto" => {
                let mut connection = self.connection()?;
                attachments::import_record_file(&mut connection, &self.root, &self.device_id, &params, method == "internal.importPhoto")
            }
            "attachments.list" => {
                let c = self.connection()?;
                attachments::list(&c, &params)
            }
            "workspace.backup" => self.backup(&params),
            "internal.stageRestore" => backup::stage_restore(&params),
            "entity.get" => {
                let c = self.connection()?;
                Ok(serde_json::to_value(entities::get(
                    &c,
                    validation::required_str(&params, "id")?,
                )?)?)
            }
            "entity.list" => {
                let c = self.connection()?;
                entities::list(&c, &params)
            }
            "workspace.summary" => {
                let c = self.connection()?;
                workspace::summary(&c)
            }
            "entity.put" | "entity.delete" | "entity.restore" | "entity.batch"
            | "records.confirm" | "workspace.demo" => {
                let mut c = self.connection()?;
                let tx = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
                let result = match method {
                    "entity.put" => {
                        serde_json::to_value(entities::put(&tx, &self.device_id, &params)?)?
                    }
                    "entity.delete" => serde_json::to_value(entities::set_deleted(
                        &tx,
                        &self.device_id,
                        &params,
                        true,
                    )?)?,
                    "entity.restore" => serde_json::to_value(entities::set_deleted(
                        &tx,
                        &self.device_id,
                        &params,
                        false,
                    )?)?,
                    "entity.batch" => entities::batch(&tx, &self.device_id, &params)?,
                    "records.confirm" => workspace::confirm(&tx, &self.device_id, &params)?,
                    "workspace.demo" => workspace::demo(&tx, &self.device_id, &params)?,
                    _ => unreachable!(),
                };
                tx.commit()?;
                Ok(result)
            }
            _ => bail!("Method not found: {method}"),
        }
    }
    pub fn resolve_attachment(&self, id: &str) -> Result<PathBuf> {
        let c = self.connection()?;
        attachments::resolve(&c, &self.root, id)
    }
    pub fn import_attachment(&self, path: &Path) -> Result<Value> {
        let c = self.connection()?;
        attachments::import(&c, &self.root, path)
    }
}
pub(crate) fn now() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}
pub(crate) fn meta(c: &Connection, key: &str) -> Result<Option<String>> {
    Ok(
        c.query_row("SELECT value FROM meta WHERE key=?1", [key], |r| r.get(0))
            .optional()?,
    )
}
pub(crate) fn set_meta(c: &Connection, key: &str, value: &str) -> Result<()> {
    c.execute("INSERT INTO meta(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",[key,value])?;
    Ok(())
}
pub(crate) fn private_permissions(path: &Path, directory: bool) -> Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(
            path,
            fs::Permissions::from_mode(if directory { 0o700 } else { 0o600 }),
        )?;
    }
    #[cfg(not(unix))]
    {
        let _ = (path, directory);
    }
    Ok(())
}
