use crate::{attachments, entities, now, private_permissions, validation, Store};
use anyhow::{bail, Context, Result};
use rusqlite::{Connection, DatabaseName};
use serde_json::{json, Map, Value};
use std::{collections::BTreeSet, fs, path::PathBuf};
use uuid::Uuid;

pub fn summary(c: &Connection) -> Result<Value> {
    let mut counts = Map::new();
    for kind in crate::ENTITY_KINDS {
        let count: i64 = c.query_row(
            "SELECT COUNT(*) FROM entities WHERE kind=?1 AND deleted_at IS NULL",
            [kind],
            |r| r.get(0),
        )?;
        counts.insert((*kind).into(), json!(count));
    }
    let pending: i64 = c.query_row(
        &format!("SELECT COUNT(*) FROM entities WHERE kind='record' AND deleted_at IS NULL AND {}='pending'", entities::EFFECTIVE_STATUS_SQL),
        [],
        |r| r.get(0),
    )?;
    let todos:i64=c.query_row("SELECT COUNT(*) FROM entities WHERE kind='todo' AND deleted_at IS NULL AND json_extract(data,'$.done')=0",[],|r|r.get(0))?;
    Ok(json!({"counts":counts,"pendingRecords":pending,"openTodos":todos}))
}
pub fn confirm(c: &Connection, device: &str, p: &Value) -> Result<Value> {
    let id = validation::required_str(p, "recordId")?;
    let original = entities::get(c, id)?.ok_or_else(|| anyhow::anyhow!("Record not found"))?;
    if original.kind != "record" || original.deleted_at.is_some() {
        bail!("Invalid params: record is unavailable");
    }
    if original.data["status"] == "confirmed" {
        bail!("Record is already confirmed; edit its events instead of confirming twice");
    }
    entities::expected(p, Some(&original))?;
    let observations = p["observations"]
        .as_array()
        .ok_or_else(|| anyhow::anyhow!("Invalid params: observations must be an array"))?;
    if observations.is_empty() || observations.len() > 500 {
        bail!("Invalid params: confirmation needs 1 to 500 observations");
    }
    let mut events = Vec::new();
    let mut todos = Vec::new();
    let mut students: BTreeSet<String> = original.data["studentIds"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(str::to_string)
        .collect();
    for observation in observations {
        let mut data = json!({"recordId":id,"summary":validation::required_str(observation,"summary")?,"tags":observation.get("tags").cloned().unwrap_or(json!([])),"sentiment":observation.get("sentiment").cloned().unwrap_or(json!("neutral")),"severity":observation.get("severity").cloned().unwrap_or(json!("mid")),"occurredAt":now()});
        if let Some(class) = original.data.get("classId").filter(|v| !v.is_null()) {
            data["classId"] = class.clone();
        } else if let Some(student) = observation["studentId"].as_str() {
            let only_class: Option<String> = c.query_row(
                "SELECT CASE WHEN COUNT(DISTINCT class.id) = 1 THEN MIN(class.id) END
                 FROM entities student JOIN json_each(student.data, '$.classIds') membership
                 JOIN entities class ON class.id = membership.value
                 WHERE student.id = ?1 AND student.kind = 'student' AND student.deleted_at IS NULL
                   AND class.kind = 'class' AND class.deleted_at IS NULL
                   AND COALESCE(json_extract(class.data,'$.archived'),0)=0",
                [student],
                |row| row.get(0),
            )?;
            if let Some(id) = only_class {
                data["classId"] = json!(id);
            }
        }
        for key in ["studentId", "candidateName"] {
            if let Some(value) = observation.get(key).filter(|v| !v.is_null()) {
                data[key] = value.clone();
            }
        }
        if let Some(s) = data["studentId"].as_str() {
            students.insert(s.to_string());
        }
        let event = entities::put(c, device, &json!({"kind":"event","data":data}))?;
        if let Some(items) = observation.get("todos").filter(|v| !v.is_null()) {
            let items = items
                .as_array()
                .ok_or_else(|| anyhow::anyhow!("Invalid params: todos must be an array"))?;
            if items.len() > 100 {
                bail!("Invalid params: too many follow-ups in one observation");
            }
            for content in items {
                let content = content
                    .as_str()
                    .filter(|s| !s.trim().is_empty())
                    .ok_or_else(|| {
                        anyhow::anyhow!("Invalid params: follow-up content cannot be empty")
                    })?;
                let mut todo = json!({"eventId":event.id,"content":content,"done":false});
                for key in ["studentId", "classId"] {
                    if let Some(value) = event.data.get(key) {
                        todo[key] = value.clone();
                    }
                }
                todos.push(entities::put(
                    c,
                    device,
                    &json!({"kind":"todo","data":todo}),
                )?);
            }
        }
        events.push(event);
    }
    let mut data = original.data.clone();
    data.as_object_mut().unwrap().remove("observationDraft");
    data["status"] = json!("confirmed");
    data["studentIds"] = json!(students);
    let record = entities::put(
        c,
        device,
        &json!({"id":id,"kind":"record","data":data,"expectedRevision":original.revision}),
    )?;
    Ok(json!({"events":events,"todos":todos,"record":record}))
}

pub fn demo(c: &Connection, device: &str, p: &Value) -> Result<Value> {
    if p["remove"].as_bool().unwrap_or(false) {
        let mut statement = c.prepare("SELECT entity_id FROM demo_entities")?;
        let ids = statement
            .query_map([], |r| r.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let mut removed = 0;
        for id in ids {
            if let Some(e) = entities::get(c, &id)? {
                if e.deleted_at.is_none() {
                    entities::set_deleted(c, device, &json!({"id":id}), true)?;
                    removed += 1;
                }
            }
        }
        return Ok(json!({"removed":removed,"summary":summary(c)?}));
    }
    let demo_id = |label: &str| {
        Uuid::new_v5(
            &Uuid::NAMESPACE_URL,
            format!("classmemo:explicit-demo:v1:{label}").as_bytes(),
        )
        .to_string()
    };
    let class = demo_id("class");
    let student = demo_id("student");
    let record = demo_id("record");
    let event = demo_id("event");
    let question = demo_id("question");
    let paper = demo_id("paper");
    let assessment = demo_id("assessment");
    let today = now()[..10].to_string();
    let records = vec![
        (
            "class",
            class.clone(),
            json!({"name":"演示 · 三年级一班","subject":"数学","grade":"三年级","note":"这是可整体移除的演示班级","seatColumns":6}),
        ),
        (
            "student",
            student.clone(),
            json!({"name":"林小禾（演示）","classIds":[class],"aliases":["小禾"],"number":"01","seat":1,"note":"示例学生"}),
        ),
        (
            "record",
            record.clone(),
            json!({"text":"今天小禾主动讲解了分数比较的方法。课后再了解她对应用题的思路。","title":"课堂观察（演示）","source":"text","status":"confirmed","classId":class,"studentIds":[student]}),
        ),
        (
            "event",
            event.clone(),
            json!({"recordId":record,"classId":class,"studentId":student,"summary":"主动分享分数比较的方法","tags":["课堂参与"],"sentiment":"positive","severity":"low","occurredAt":now()}),
        ),
        (
            "todo",
            demo_id("todo"),
            json!({"content":"课后了解应用题的解题思路（演示）","studentId":student,"classId":class,"eventId":event,"done":false}),
        ),
        (
            "question",
            question.clone(),
            json!({"stem":"比较 1/2 和 1/3 的大小，并说明理由。","type":"short","answer":"1/2 > 1/3。同一个整体平均分成的份数越少，每份越大。","subject":"数学","grade":"三年级","knowledgePoints":["分数比较"],"reviewed":true}),
        ),
        (
            "paper",
            paper.clone(),
            json!({"title":"分数小练习（演示）","subject":"数学","classId":class,"duration":10,"items":[{"questionId":question,"points":10}]}),
        ),
        (
            "lesson",
            demo_id("lesson"),
            json!({"title":"分数的初步认识（演示）","classId":class,"subject":"数学","date":today,"startTime":"09:00","endTime":"09:40","status":"planned","objectives":"通过图形理解分数"}),
        ),
        (
            "assessment",
            assessment.clone(),
            json!({"title":"分数小练习（演示）","classId":class,"paperId":paper,"date":today,"maxScore":10}),
        ),
        (
            "score",
            demo_id("score"),
            json!({"assessmentId":assessment,"studentId":student,"classId":class,"score":8,"maxScore":10,"comment":"示例成绩","reviewed":true}),
        ),
        (
            "attendance",
            demo_id("attendance"),
            json!({"classId":class,"date":today,"students":{(student):"present"}}),
        ),
    ];
    let mut created = 0;
    for (kind, id, data) in records {
        match entities::get(c, &id)? {
            Some(e) if e.deleted_at.is_none() => continue,
            Some(_) => {
                entities::set_deleted(c, device, &json!({"id":id}), false)?;
            }
            None => {
                entities::put(c, device, &json!({"id":id,"kind":kind,"data":data}))?;
            }
        }
        c.execute(
            "INSERT OR IGNORE INTO demo_entities(entity_id) VALUES(?1)",
            [id],
        )?;
        created += 1;
    }
    Ok(json!({"created":created,"summary":summary(c)?}))
}

impl Store {
    pub(crate) fn backup(&self, p: &Value) -> Result<Value> {
        let dest = match p.get("path").filter(|v| !v.is_null()) {
            Some(v) => PathBuf::from(v.as_str().filter(|v| !v.is_empty()).ok_or_else(|| {
                anyhow::anyhow!("Invalid params: path must be a non-empty string")
            })?),
            None => self.data_dir().join("backups").join(format!(
                "classmemo-{}-{}",
                chrono::Utc::now().format("%Y%m%d-%H%M%S"),
                Uuid::new_v4()
            )),
        };
        if dest.exists() {
            bail!("Backup destination already exists; existing files are never overwritten");
        }
        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::create_dir(&dest)?;
        private_permissions(&dest, true)?;
        let result = (|| -> Result<Value> {
            let c = self.connection()?;
            let database = dest.join("classmemo.sqlite");
            c.backup(DatabaseName::Main, &database, None)?;
            private_permissions(&database, false)?;
            let copy = Connection::open(&database)?;
            copy.execute_batch("PRAGMA secure_delete=ON; DELETE FROM meta WHERE key IN ('device_id','last_synced_at','sync_delivery_namespace'); UPDATE changes SET uploaded=0; UPDATE attachments SET uploaded=0; VACUUM;")?;
            drop(copy);
            let attachment_dir = dest.join("attachments");
            fs::create_dir(&attachment_dir)?;
            private_permissions(&attachment_dir, true)?;
            let manifest = attachments::metadata_manifest(&c)?;
            let mut copied = BTreeSet::new();
            for entry in manifest.as_array().unwrap() {
                let id = entry["id"].as_str().unwrap();
                let hash = entry["sha256"].as_str().unwrap();
                if copied.insert(hash.to_string()) {
                    let src = attachments::resolve(&c, self.data_dir(), id)?;
                    let out = attachment_dir.join(hash);
                    fs::copy(src, &out).context("Cannot copy backup attachment")?;
                    private_permissions(&out, false)?;
                }
            }
            let manifest_path = dest.join("backup.json");
            fs::write(
                &manifest_path,
                serde_json::to_vec_pretty(
                    &json!({"schemaVersion":1,"createdAt":now(),"database":"classmemo.sqlite","attachmentCount":manifest.as_array().unwrap().len(),"credentialsIncluded":false}),
                )?,
            )?;
            private_permissions(&manifest_path, false)?;
            Ok(
                json!({"path":dest,"createdAt":now(),"attachments":manifest.as_array().unwrap().len()}),
            )
        })();
        if result.is_err() {
            let _ = fs::remove_dir_all(&dest);
        }
        result
    }
}
