//! Legacy SQLite is opened read-only, copied through SQLite's online backup
//! API, then mapped using stable source/table/row identifiers.
use crate::{attachments, entities, private_permissions, validation, Store};
use anyhow::{bail, Context, Result};
use rusqlite::{params, types::ValueRef, Connection, DatabaseName, OpenFlags, OptionalExtension};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::{collections::BTreeSet, fs, io::Read, path::Path};
use uuid::Uuid;

fn rows(c: &Connection, table: &str) -> Result<Vec<Value>> {
    let present: bool = c.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name=?1)",
        [table],
        |r| r.get(0),
    )?;
    if !present {
        return Ok(Vec::new());
    }
    let mut statement = c.prepare(&format!("SELECT * FROM \"{table}\" ORDER BY id"))?;
    // The membership table has a composite key, handled separately below.
    let columns: Vec<String> = statement
        .column_names()
        .iter()
        .map(|s| s.to_string())
        .collect();
    let mapped = statement.query_map([], |r| {
        let mut data = Map::new();
        for (i, key) in columns.iter().enumerate() {
            let value = match r.get_ref(i)? {
                ValueRef::Null => Value::Null,
                ValueRef::Integer(v) => json!(v),
                ValueRef::Real(v) => json!(v),
                ValueRef::Text(v) => json!(String::from_utf8_lossy(v)),
                ValueRef::Blob(v) => {
                    use base64::Engine;
                    json!(base64::engine::general_purpose::STANDARD.encode(v))
                }
            };
            data.insert(key.clone(), value);
        }
        Ok(Value::Object(data))
    })?;
    Ok(mapped.collect::<rusqlite::Result<Vec<_>>>()?)
}
fn s(v: &Value, key: &str) -> String {
    v[key].as_str().unwrap_or("").to_string()
}
fn old_id(v: &Value) -> Option<String> {
    match v {
        Value::Number(n) => Some(n.to_string()),
        Value::String(s) if !s.is_empty() => Some(s.clone()),
        _ => None,
    }
}
fn mapped(source: &str, table: &str, id: &Value) -> Option<String> {
    old_id(id).map(|id| {
        Uuid::new_v5(
            &Uuid::NAMESPACE_URL,
            format!("classmemo:legacy:{source}:{table}:{id}").as_bytes(),
        )
        .to_string()
    })
}
fn assign(data: &mut Value, key: &str, value: Option<String>) {
    if let Some(v) = value {
        data[key] = json!(v);
    }
}
fn hash(path: &Path) -> Result<String> {
    let mut file = fs::File::open(path)?;
    let mut h = Sha256::new();
    let mut buf = [0; 64 * 1024];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(hex::encode(h.finalize()))
}

impl Store {
    pub(crate) fn import_legacy(&self, path: &Path) -> Result<Value> {
        let canonical = fs::canonicalize(path).context("Cannot open selected legacy database")?;
        if !canonical.is_file() {
            bail!("Invalid params: legacy database must be a file");
        }
        let old = Connection::open_with_flags(
            &canonical,
            OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )
        .context("Cannot read legacy SQLite database")?;
        old.execute_batch("PRAGMA query_only=ON;")?;
        for table in ["classes", "students", "raw_records"] {
            let exists: bool = old.query_row(
                "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name=?1)",
                [table],
                |r| r.get(0),
            )?;
            if !exists {
                bail!("Selected SQLite file is not a supported ClassMemo legacy database (missing {table})");
            }
        }
        let temp = self
            .data_dir()
            .join("legacy-backups")
            .join(format!("{}.sqlite", Uuid::new_v4()));
        old.backup(DatabaseName::Main, &temp, None)?;
        private_permissions(&temp, false)?;
        drop(old);
        let fingerprint = hash(&temp)?;
        let backup = self
            .data_dir()
            .join("legacy-backups")
            .join(format!("{fingerprint}.sqlite"));
        if backup.exists() {
            fs::remove_file(&temp)?;
        } else {
            fs::rename(&temp, &backup)?;
        }
        let old = Connection::open_with_flags(
            &backup,
            OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )?;
        let classes = rows(&old, "classes")?;
        let students = rows(&old, "students")?;
        let aliases = rows(&old, "aliases")?;
        let records = rows(&old, "raw_records")?;
        let events = rows(&old, "events")?;
        let todos = rows(&old, "todos")?;
        let candidates = rows(&old, "candidates")?;
        let mut memberships = Vec::<(Value, Value)>::new();
        let membership_table:bool=old.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='student_classes')",[],|r|r.get(0))?;
        if membership_table {
            let mut statement = old.prepare(
                "SELECT student_id,class_id FROM student_classes ORDER BY student_id,class_id",
            )?;
            for row in statement.query_map([], |r| {
                Ok((json!(r.get::<_, i64>(0)?), json!(r.get::<_, i64>(1)?)))
            })? {
                memberships.push(row?);
            }
        }
        let mut connection = self.connection()?;
        let tx = connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let canonical_string = canonical.to_string_lossy().to_string();
        let source:Option<String>=tx.query_row("SELECT source_id FROM legacy_sources WHERE canonical_path=?1 OR snapshot_hash=?2 ORDER BY canonical_path=?1 DESC LIMIT 1",params![canonical_string,fingerprint],|r|r.get(0)).optional()?;
        let source = source.unwrap_or_else(|| {
            Uuid::new_v5(
                &Uuid::NAMESPACE_URL,
                format!("classmemo:legacy-source:{fingerprint}").as_bytes(),
            )
            .to_string()
        });
        tx.execute("INSERT INTO legacy_sources(source_id,canonical_path,snapshot_hash) VALUES(?1,?2,?3) ON CONFLICT(source_id) DO UPDATE SET snapshot_hash=excluded.snapshot_hash",params![source,canonical_string,fingerprint])?;
        let mut imported = 0;
        let mut skipped = 0;
        let mut warnings = Vec::new();
        let mut save = |table: &str, old: &Value, kind: &str, data: Value| -> Result<()> {
            let legacy = old_id(&old["id"])
                .ok_or_else(|| anyhow::anyhow!("Legacy row has no stable identifier"))?;
            let already:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM legacy_imports WHERE source_id=?1 AND table_name=?2 AND legacy_id=?3)",params![source,table,legacy],|r|r.get(0))?;
            if already {
                skipped += 1;
                return Ok(());
            }
            validation::entity(kind, &data)?;
            let id = mapped(&source, table, &old["id"]).unwrap();
            // Relationship existence is intentionally deferred: tombstoned local
            // profiles and old dangling nullable FKs remain historical evidence.
            entities::create_change(&tx, &self.device_id, &id, kind, data, None, None, vec![])?;
            tx.execute("INSERT INTO legacy_imports(source_id,table_name,legacy_id,entity_id) VALUES(?1,?2,?3,?4)",params![source,table,legacy,id])?;
            imported += 1;
            Ok(())
        };
        for old in &classes {
            let name = s(old, "name");
            save(
                "classes",
                old,
                "class",
                json!({"name":if name.trim().is_empty(){"未命名旧班级".to_string()}else{name},"note":s(old,"note"),"archived":old["archived"].as_i64().unwrap_or(0)!=0,"legacyCreatedAt":s(old,"created_at")}),
            )?;
        }
        for old in &students {
            let class_ids: BTreeSet<String> = memberships
                .iter()
                .filter(|(student, _)| student == &old["id"])
                .filter_map(|(_, class)| mapped(&source, "classes", class))
                .collect();
            let alias_rows: Vec<_> = aliases
                .iter()
                .filter(|alias| alias["student_id"] == old["id"])
                .collect();
            let alias_names: Vec<_> = alias_rows.iter().map(|a| s(a, "alias")).collect();
            let name = s(old, "name");
            save(
                "students",
                old,
                "student",
                json!({"name":if name.trim().is_empty(){"未命名旧学生".to_string()}else{name},"classIds":class_ids,"aliases":alias_names,"note":s(old,"note"),"focused":old["focused"].as_i64().unwrap_or(0)!=0,"summary":s(old,"summary_text"),"summaryAt":s(old,"summary_at"),"pinyin":s(old,"pinyin"),"legacyAliases":alias_rows.iter().map(|a|json!({"id":a["id"],"alias":a["alias"],"kind":a["kind"]})).collect::<Vec<_>>(),"legacyCreatedAt":s(old,"created_at")}),
            )?;
        }
        for old in &records {
            let status = s(old, "status");
            let source_name = s(old, "source");
            let student_ids: BTreeSet<String> = events
                .iter()
                .filter(|e| e["record_id"] == old["id"])
                .filter_map(|e| mapped(&source, "students", &e["student_id"]))
                .collect();
            let mut data = json!({"text":s(old,"raw_text"),"source":if source_name=="voice"{"recording"}else{"text"},"status":if status=="confirmed"{"confirmed"}else if status=="discarded"{"draft"}else{"pending"},"studentIds":student_ids,"legacyStatus":status,"legacySource":source_name,"legacyAsrEngine":s(old,"asr_engine"),"legacyCreatedAt":s(old,"created_at")});
            assign(
                &mut data,
                "classId",
                mapped(&source, "classes", &old["class_id"]),
            );
            let preserved:Vec<_>=candidates.iter().filter(|candidate|candidate["first_record_id"]==old["id"]).map(|candidate|{let mut entry=json!({"id":mapped(&source,"candidates",&candidate["id"]),"name":s(candidate,"name"),"status":s(candidate,"status")});assign(&mut entry,"classId",mapped(&source,"classes",&candidate["class_id"]));assign(&mut entry,"linkedStudentId",mapped(&source,"students",&candidate["linked_student_id"]));entry}).collect();
            data["legacyCandidates"] = json!(preserved);
            if let Some(audio) = old["audio_path"].as_str().filter(|s| !s.is_empty()) {
                let parent = canonical.parent().unwrap();
                let input = Path::new(audio);
                let input = if input.is_absolute() {
                    input.to_path_buf()
                } else {
                    parent.join(input)
                };
                let authorized = fs::canonicalize(&input)
                    .ok()
                    .filter(|p| p.starts_with(parent) && p.is_file());
                let existing:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM legacy_imports WHERE source_id=?1 AND table_name='raw_records' AND legacy_id=?2)",params![source,old_id(&old["id"]).unwrap_or_default()],|r|r.get(0))?;
                if !existing {
                    if let Some(input) = authorized {
                        match attachments::import(&tx, self.data_dir(), &input) {
                            Ok(a) => data["attachmentId"] = a["id"].clone(),
                            Err(_) => warnings
                                .push(format!("旧记录 {} 的音频未能复制，原文已保留", old["id"])),
                        }
                    } else {
                        warnings.push(format!(
                            "旧记录 {} 的音频不在所选数据库目录内或已不存在，原文已保留",
                            old["id"]
                        ));
                    }
                }
                data["legacyAudioName"] = json!(Path::new(audio)
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or("audio"));
            }
            save("raw_records", old, "record", data)?;
        }
        for old in &events {
            let mut data = json!({"summary":if s(old,"summary").trim().is_empty(){"旧观察（原摘要为空）".into()}else{s(old,"summary")},"tags":serde_json::from_str::<Value>(&s(old,"tags")).ok().filter(|v|v.as_array().is_some_and(|a|a.iter().all(Value::is_string))).unwrap_or(json!([])),"severity":match s(old,"severity").as_str(){"low"=>"low","high"=>"high",_=>"mid"},"sentiment":match s(old,"sentiment").as_str(){"positive"=>"positive","negative"=>"negative",_=>"neutral"},"occurredAt":s(old,"occurred_at")});
            assign(
                &mut data,
                "recordId",
                mapped(&source, "raw_records", &old["record_id"]),
            );
            assign(
                &mut data,
                "studentId",
                mapped(&source, "students", &old["student_id"]),
            );
            if let Some(n) = old["candidate_name"].as_str() {
                data["candidateName"] = json!(n);
            }
            if let Some(record) = records.iter().find(|r| r["id"] == old["record_id"]) {
                assign(
                    &mut data,
                    "classId",
                    mapped(&source, "classes", &record["class_id"]),
                );
            }
            save("events", old, "event", data)?;
        }
        for old in &todos {
            let mut data = json!({"content":if s(old,"content").trim().is_empty(){"旧待办（原内容为空）".into()}else{s(old,"content")},"done":old["done"].as_i64().unwrap_or(0)!=0,"legacyCreatedAt":s(old,"created_at")});
            assign(
                &mut data,
                "studentId",
                mapped(&source, "students", &old["student_id"]),
            );
            assign(
                &mut data,
                "eventId",
                mapped(&source, "events", &old["event_id"]),
            );
            if let Some(due) = old["due_at"].as_str() {
                data["dueAt"] = json!(due);
            }
            if let Some(event) = events.iter().find(|e| e["id"] == old["event_id"]) {
                if let Some(record) = records.iter().find(|r| r["id"] == event["record_id"]) {
                    assign(
                        &mut data,
                        "classId",
                        mapped(&source, "classes", &record["class_id"]),
                    );
                }
            }
            save("todos", old, "todo", data)?;
        }
        tx.commit()?;
        Ok(
            json!({"imported":imported,"skipped":skipped,"preservedCandidates":candidates.len(),"backupPath":backup,"warnings":warnings}),
        )
    }
}
