//! A restore always builds a separate, independently usable workspace. Electron
//! switches to that exact copy only after preview, confirmation and rollback backup.
use crate::{attachments, now, private_permissions, validation, workspace, Store};
use anyhow::{bail, ensure, Context, Result};
use rusqlite::{Connection, DatabaseName};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs::{self, File},
    io,
    path::{Path, PathBuf},
};
use uuid::Uuid;

const DB: &str = "classmemo.sqlite";
const BACKUP_VERSION: u64 = 1;
const RESET_SYNC: &str = "PRAGMA secure_delete=ON;
    DELETE FROM meta WHERE key IN ('device_id','last_synced_at','sync_delivery_namespace','model_token_usage');
    UPDATE changes SET uploaded=0;
    UPDATE attachments SET uploaded=0;";

fn database_hash(path: &Path) -> Result<String> {
    let mut digest = Sha256::new();
    io::copy(&mut File::open(path)?, &mut digest)?;
    Ok(hex::encode(digest.finalize()))
}

fn new_directory(dest: &Path, build: impl FnOnce() -> Result<Value>) -> Result<Value> {
    fs::create_dir(dest).context("无法新建目录，请检查保存位置和写入权限。")?;
    let result = private_permissions(dest, true).and_then(|_| build());
    if result.is_err() {
        let _ = fs::remove_dir_all(dest);
    }
    result
}

// Copy only declared blobs, validating the bytes on the destination. Multiple
// attachment IDs can refer to a single blob, but must all agree on its size.
fn copy_attachments(c: &Connection, src: &Path, dest: &Path) -> Result<usize> {
    ensure!(
        src.join("attachments")
            .symlink_metadata()
            .is_ok_and(|m| m.is_dir()),
        "附件目录缺失或无效。"
    );
    // A sync without blobs may have delivered the record before its attachment
    // metadata. A matching manifest count alone cannot detect this situation.
    // Lesson slides and frozen paper questions may be the only remaining
    // references to a figure after the teacher edits the original bank item.
    let missing = c.prepare(
        "WITH refs(id) AS (
            SELECT f.value FROM entities e, json_each(e.data,'$.attachmentId') f
            UNION ALL SELECT f.value FROM entities e, json_each(e.data,'$.attachmentIds') f
            UNION ALL SELECT f.value FROM entities e, json_each(e.data,'$.figureAttachmentIds') f
            UNION ALL SELECT f.value FROM entities e, json_each(e.data,'$.answerFigureAttachmentIds') f
            UNION ALL SELECT f.value FROM entities e, json_each(e.data,'$.slides') s,
                json_each(s.value,'$.figureIds') f WHERE e.kind='lesson' AND s.type='object'
            UNION ALL SELECT f.value FROM entities e, json_each(e.data,'$.slides') s,
                json_each(s.value,'$.teacherFigureIds') f WHERE e.kind='lesson' AND s.type='object'
            UNION ALL SELECT f.value FROM entities e, json_each(e.data,'$.items') i,
                json_each(i.value,'$.question.figureAttachmentIds') f WHERE e.kind='paper' AND i.type='object'
            UNION ALL SELECT f.value FROM entities e, json_each(e.data,'$.items') i,
                json_each(i.value,'$.question.answerFigureAttachmentIds') f WHERE e.kind='paper' AND i.type='object'
        ) SELECT 1 FROM refs WHERE id IS NOT NULL AND NOT EXISTS
          (SELECT 1 FROM attachments a WHERE a.id=refs.id) LIMIT 1",
    )?.exists([])?;
    ensure!(
        !missing,
        "教学记录引用的附件不完整，请在原设备同步附件后重新导出。"
    );
    let entries = attachments::metadata_manifest(c)?;
    let mut copied = HashMap::new();
    for entry in &entries {
        attachments::validate(entry).context("附件信息无效。")?;
        if let Some(size) = copied.insert(&entry.sha256, entry.size) {
            ensure!(size == entry.size, "附件大小不一致。");
            continue;
        }
        let source = attachments::blob_path(src, &entry.sha256);
        let target = attachments::blob_path(dest, &entry.sha256);
        ensure!(
            source
                .symlink_metadata()
                .is_ok_and(|m| m.is_file() && m.len() == entry.size),
            "附件缺失或大小错误，请检查文件是否完整。"
        );
        fs::copy(source, &target).context("无法复制附件，请检查磁盘空间。")?;
        private_permissions(&target, false)?;
        let (hash, size) = attachments::hash_file(&target)?;
        ensure!(
            hash == entry.sha256 && size == entry.size,
            "附件完整性校验失败。"
        );
    }
    Ok(entries.len())
}

impl Store {
    pub(crate) fn backup(&self, p: &Value) -> Result<Value> {
        let dest = match p.get("path").filter(|v| !v.is_null()) {
            Some(_) => PathBuf::from(validation::required_str(p, "path")?),
            None => self.data_dir().join("backups").join(format!(
                "classmemo-{}-{}",
                chrono::Utc::now().format("%Y%m%d-%H%M%S"),
                Uuid::new_v4()
            )),
        };
        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent)?;
        }
        new_directory(&dest, || {
            let database = dest.join(DB);
            self.connection()?
                .backup(DatabaseName::Main, &database, None)?;
            private_permissions(&database, false)?;
            let copy = Connection::open(&database)?;
            prepare_copy(&copy)?;
            let dir = dest.join("attachments");
            fs::create_dir(&dir)?;
            private_permissions(&dir, true)?;
            let count = copy_attachments(&copy, self.data_dir(), &dest)?;
            drop(copy);
            let manifest = dest.join("backup.json");
            let created_at = now();
            fs::write(
                &manifest,
                serde_json::to_vec_pretty(&json!({
                    "schemaVersion":BACKUP_VERSION, "createdAt":created_at, "database":DB, "databaseSha256":database_hash(&database)?,
                    "attachmentCount":count, "credentialsIncluded":false,
                }))?,
            )?;
            private_permissions(&manifest, false)?;
            Ok(json!({"path":dest,"createdAt":created_at,"attachments":count}))
        })
    }
}

// Only called on a private copy in a newly created backup or staging directory.
// Keep the live database and the selected backup untouched, including extra tables.
fn prepare_copy(c: &Connection) -> Result<()> {
    c.execute_batch("PRAGMA trusted_schema=OFF;")?;
    let extra_tables = crate::check_schema(c)?;
    let result: String = c.query_row("PRAGMA integrity_check(1)", [], |r| r.get(0))?;
    ensure!(
        result == "ok" && !c.prepare("PRAGMA foreign_key_check")?.exists([])?,
        "备份数据库不完整。"
    );
    c.execute_batch(RESET_SYNC)?;
    for table in extra_tables {
        let quoted = table.replace('"', "\"\"");
        c.execute(&format!("DROP TABLE main.\"{quoted}\""), [])?;
    }
    c.execute_batch("VACUUM;")?;
    Ok(())
}

pub(crate) fn stage_restore(p: &Value) -> Result<Value> {
    let src = Path::new(validation::required_str(p, "path")?);
    let dest = Path::new(validation::required_str(p, "destination")?);
    let manifest = src.join("backup.json");
    ensure!(
        src.symlink_metadata().is_ok_and(|m| m.is_dir())
            && manifest
                .symlink_metadata()
                .is_ok_and(|m| m.is_file() && m.len() <= 16384),
        "请选择包含 backup.json 的完整备份文件夹。"
    );
    let info: Value = serde_json::from_slice(&fs::read(manifest)?).context("无法读取备份清单。")?;
    ensure!(
        info["schemaVersion"] == BACKUP_VERSION
            && info["database"] == DB
            && info["credentialsIncluded"] == false,
        "备份版本或格式不受支持。"
    );
    let expected = info["databaseSha256"]
        .as_str()
        .filter(|hash| hash.len() == 64 && hash.bytes().all(|b| b.is_ascii_hexdigit()))
        .context("备份数据库校验值缺失或无效。")?;
    let created = info["createdAt"].as_str().context("备份缺少创建时间。")?;
    chrono::DateTime::parse_from_rfc3339(created).context("备份时间无效。")?;
    let count = info["attachmentCount"]
        .as_u64()
        .context("备份附件数量无效。")?;
    let database = src.join(DB);
    ensure!(
        database
            .symlink_metadata()
            .is_ok_and(|m| m.is_file() && m.len() > 0),
        "备份数据库缺失或无效。"
    );
    for suffix in ["-wal", "-journal"] {
        if src.join(format!("{DB}{suffix}")).try_exists()? {
            bail!("备份目录中有未合并的数据库日志，请选择完整导出的备份。");
        }
    }
    new_directory(dest, || {
        // Never let SQLite open the selected folder or its sidecars directly.
        let target = dest.join(DB);
        fs::copy(database, &target).context("无法复制备份数据库，请检查磁盘空间。")?;
        private_permissions(&target, false)?;
        ensure!(
            expected == database_hash(&target)?,
            "备份数据库校验失败，请重新复制备份。"
        );
        let copy = Connection::open(&target)?;
        prepare_copy(&copy).context("备份数据库损坏或版本不兼容。")?;
        drop(copy);
        let restored = Store::open(dest)?;
        let c = restored.connection()?;
        let copied = copy_attachments(&c, src, dest)?;
        ensure!(copied as u64 == count, "备份清单与数据库中的附件数量不符。");
        Ok(
            json!({"createdAt":created,"attachments":count,"counts":workspace::summary(&c)?["counts"]}),
        )
    })
}
