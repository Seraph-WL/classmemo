use crate::{now, private_permissions, validation};
use anyhow::{bail, Context, Result};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
};
use uuid::Uuid;

pub const MAX_ATTACHMENT: u64 = 256 * 1024 * 1024;
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Attachment {
    pub id: String,
    pub name: String,
    pub mime_type: String,
    pub size: u64,
    pub sha256: String,
    pub created_at: String,
}
fn row(r: &rusqlite::Row<'_>) -> rusqlite::Result<Attachment> {
    Ok(Attachment {
        id: r.get(0)?,
        name: r.get(1)?,
        mime_type: r.get(2)?,
        size: r.get(3)?,
        sha256: r.get(4)?,
        created_at: r.get(5)?,
    })
}
pub fn get(c: &Connection, id: &str) -> Result<Option<Attachment>> {
    validation::id(id)?;
    Ok(c.query_row(
        "SELECT id,name,mime_type,size,sha256,created_at FROM attachments WHERE id=?1",
        [id],
        row,
    )
    .optional()?)
}
pub fn list(c: &Connection, p: &Value) -> Result<Value> {
    let mut out = Vec::new();
    if let Some(ids) = p.get("ids").filter(|v| !v.is_null()) {
        let ids = ids
            .as_array()
            .ok_or_else(|| anyhow::anyhow!("Invalid params: ids must be an array"))?;
        if ids.len() > 1000 {
            bail!("Invalid params: at most 1000 attachment IDs");
        }
        for id in ids {
            let id = id
                .as_str()
                .ok_or_else(|| anyhow::anyhow!("Invalid params: attachment id must be a string"))?;
            if let Some(a) = get(c, id)? {
                out.push(a);
            }
        }
    } else {
        out = metadata_manifest(c)?;
    }
    Ok(serde_json::to_value(out)?)
}
pub fn hash_file(path: &Path) -> Result<(String, u64)> {
    let mut f = File::open(path)?;
    let mut h = Sha256::new();
    let mut count = 0;
    let mut buf = [0; 64 * 1024];
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        count += n as u64;
        if count > MAX_ATTACHMENT {
            bail!("Attachment exceeds 256 MiB");
        }
        h.update(&buf[..n]);
    }
    Ok((hex::encode(h.finalize()), count))
}
pub fn validate(a: &Attachment) -> Result<()> {
    validation::id(&a.id)?;
    if a.sha256.len() != 64
        || !a
            .sha256
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
    {
        bail!("Invalid attachment hash");
    }
    if a.size > MAX_ATTACHMENT || a.name.len() > 1024 || a.mime_type.len() > 256 {
        bail!("Invalid attachment metadata");
    }
    Ok(())
}
pub fn blob_path(root: &Path, hash: &str) -> PathBuf {
    root.join("attachments").join(hash)
}
pub fn resolve(c: &Connection, root: &Path, id: &str) -> Result<PathBuf> {
    let a = get(c, id)?.ok_or_else(|| anyhow::anyhow!("Attachment not found"))?;
    validate(&a)?;
    let path = blob_path(root, &a.sha256);
    if path
        .symlink_metadata()
        .is_ok_and(|m| m.file_type().is_symlink())
    {
        bail!("Invalid attachment storage path");
    }
    let (hash, size) =
        hash_file(&path).context("Attachment is not available locally; run sync to download it")?;
    if hash != a.sha256 || size != a.size {
        bail!("Attachment integrity check failed");
    }
    Ok(path)
}
pub fn import(c: &Connection, root: &Path, path: &Path) -> Result<Value> {
    let meta = fs::metadata(path).context("Cannot read selected attachment")?;
    if !meta.is_file() {
        bail!("Invalid params: attachment must be a regular file");
    }
    if meta.len() > MAX_ATTACHMENT {
        bail!("Attachment exceeds 256 MiB");
    }
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("attachment")
        .to_string();
    let tmp = root
        .join("attachments")
        .join(format!(".{}.part", Uuid::new_v4()));
    let result = (|| -> Result<Value> {
        let mut source = File::open(path)?;
        let mut target = OpenOptions::new().write(true).create_new(true).open(&tmp)?;
        private_permissions(&tmp, false)?;
        let mut h = Sha256::new();
        let mut count = 0u64;
        let mut buf = [0; 64 * 1024];
        loop {
            let n = source.read(&mut buf)?;
            if n == 0 {
                break;
            }
            count += n as u64;
            if count > MAX_ATTACHMENT {
                bail!("Attachment exceeds 256 MiB");
            }
            target.write_all(&buf[..n])?;
            h.update(&buf[..n]);
        }
        target.sync_all()?;
        drop(target);
        let hash = hex::encode(h.finalize());
        let target = blob_path(root, &hash);
        if target.exists() {
            let (existing, size) = hash_file(&target)?;
            if existing != hash || size != count {
                bail!("Stored attachment integrity check failed");
            }
            fs::remove_file(&tmp)?;
        } else {
            fs::rename(&tmp, &target)?;
        }
        let a = Attachment {
            id: Uuid::new_v4().to_string(),
            name,
            mime_type: mime_guess::from_path(path)
                .first_or_octet_stream()
                .to_string(),
            size: count,
            sha256: hash,
            created_at: now(),
        };
        insert(c, &a, false)?;
        Ok(serde_json::to_value(a)?)
    })();
    if tmp.exists() {
        let _ = fs::remove_file(tmp);
    }
    result
}
/// Save a chosen original and its draft in one transaction with no automatic processing.
pub fn import_record_file(c: &mut Connection, root: &Path, device: &str, p: &Value, photo: bool) -> Result<Value> {
    let path = Path::new(validation::required_str(p, "path")?);
    if fs::metadata(path)
        .context("Cannot read selected attachment")?
        .len()
        == 0
    {
        if photo { bail!("照片文件为空，请重新从手机复制原图。"); }
        bail!("录音文件为空，请先在录音笔上完成保存。");
    }
    if photo {
        let mut header = Vec::with_capacity(14);
        File::open(path)?.take(14).read_to_end(&mut header)?;
        let valid = match mime_guess::from_path(path).first_raw() {
            Some("image/png") => header.starts_with(b"\x89PNG\r\n\x1a\n"),
            Some("image/jpeg") => header.starts_with(&[0xff, 0xd8, 0xff]),
            Some("image/webp") => header.starts_with(b"RIFF") && header.get(8..12) == Some(b"WEBP"),
            Some("image/bmp") => header.len() >= 14 && header.starts_with(b"BM"),
            Some("image/gif") => header.starts_with(b"GIF87a") || header.starts_with(b"GIF89a"),
            _ => false,
        };
        if !valid { bail!("无法识别这张照片。请打开原图检查，或导出为 JPG、PNG 后再试。"); }
    }
    let tx = c.transaction()?;
    let file: Attachment = serde_json::from_value(import(&tx, root, path)?)?;
    let prefix = if photo { "photo" } else { "rec" };
    let id = format!("{prefix}_{}", file.sha256);
    // Match older imports too, even if the teacher renamed the record or filed it in another class.
    let prior = tx.query_row(
        "SELECT e.id, e.deleted_at FROM entities e WHERE e.kind='record' AND
         (e.id=? OR json_extract(e.data,'$.attachmentId') IN (SELECT id FROM attachments WHERE sha256=?))
         ORDER BY e.deleted_at IS NOT NULL LIMIT 1",
        params![id, file.sha256], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?)),
    ).optional()?;
    if let Some((record_id, deleted)) = prior {
        // Roll back the temporary attachment row; the verified blob is content-addressed.
        return Ok(
            json!({"name":file.name,"state":if deleted.is_some() {"trashed"} else {"existing"},"recordId":record_id}),
        );
    }
    let mut data = json!({"title":file.name,"text":"","source":"import","status":"draft","attachmentId":file.id});
    if photo {
        data["attachmentKind"] = json!("photo");
    }
    if let Ok(modified) = path.metadata().and_then(|m| m.modified()) {
        data["fileModifiedAt"] = json!(chrono::DateTime::<chrono::Utc>::from(modified)
            .to_rfc3339_opts(chrono::SecondsFormat::Millis, true));
    }
    if let Some(class) = p["classId"].as_str() {
        data["classId"] = json!(class);
    }
    if let Some(student) = p["studentId"].as_str() {
        data["studentIds"] = json!([student]);
    }
    crate::entities::put(
        &tx,
        device,
        &json!({"kind":"record","id":id,"expectedRevision":0,"data":data}),
    )?;
    tx.commit()?;
    Ok(json!({"name":file.name,"state":"saved","recordId":id,"attachmentId":file.id}))
}

pub fn insert(c: &Connection, a: &Attachment, uploaded: bool) -> Result<()> {
    validate(a)?;
    c.execute("INSERT INTO attachments(id,name,mime_type,size,sha256,created_at,uploaded) VALUES(?1,?2,?3,?4,?5,?6,?7)",params![a.id,a.name,a.mime_type,a.size,a.sha256,a.created_at,uploaded])?;
    Ok(())
}
pub fn pending(c: &Connection) -> Result<Vec<Attachment>> {
    let mut s = c.prepare(
        "SELECT id,name,mime_type,size,sha256,created_at FROM attachments WHERE uploaded=0",
    )?;
    let result = s
        .query_map([], row)?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(result)
}
pub fn write_download(root: &Path, a: &Attachment, bytes: &[u8]) -> Result<()> {
    validate(a)?;
    if bytes.len() as u64 != a.size || hex::encode(Sha256::digest(bytes)) != a.sha256 {
        bail!("Attachment integrity check failed");
    }
    let path = blob_path(root, &a.sha256);
    if path.exists() {
        let (hash, size) = hash_file(&path)?;
        if hash == a.sha256 && size == a.size {
            return Ok(());
        }
    }
    let tmp = root
        .join("attachments")
        .join(format!(".{}.part", Uuid::new_v4()));
    let result = (|| -> Result<()> {
        let mut f = OpenOptions::new().write(true).create_new(true).open(&tmp)?;
        private_permissions(&tmp, false)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        drop(f);
        fs::rename(&tmp, &path)?;
        Ok(())
    })();
    if tmp.exists() {
        let _ = fs::remove_file(tmp);
    }
    result
}
pub fn metadata_manifest(c: &Connection) -> Result<Vec<Attachment>> {
    let mut stmt = c.prepare("SELECT id,name,mime_type,size,sha256,created_at FROM attachments ORDER BY created_at DESC,id")?;
    let rows = stmt.query_map([], row)?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}
