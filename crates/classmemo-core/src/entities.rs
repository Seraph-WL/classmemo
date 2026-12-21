use crate::{now, validation, Entity, SyncChange};
use anyhow::{bail, Result};
use rusqlite::{params, params_from_iter, types::Value as SqlValue, Connection, OptionalExtension};
use serde_json::{json, Value};
use uuid::Uuid;

pub fn row(r: &rusqlite::Row<'_>) -> rusqlite::Result<Entity> {
    let raw: String = r.get(2)?;
    let data = serde_json::from_str(&raw).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(2, rusqlite::types::Type::Text, Box::new(e))
    })?;
    Ok(Entity {
        id: r.get(0)?,
        kind: r.get(1)?,
        data,
        revision: r.get(3)?,
        updated_at: r.get(4)?,
        deleted_at: r.get(5)?,
        change_id: r.get(6)?,
        device_id: r.get(7)?,
    })
}
const COLUMNS: &str = "id,kind,data,revision,updated_at,deleted_at,change_id,device_id";
// A saved observation can be confirmed even before it is linked to a student.
pub(crate) const EFFECTIVE_STATUS_SQL: &str = "CASE
    WHEN kind='record' AND json_extract(data,'$.status')='draft'
         AND json_array_length(data,'$.observationDraft.observations')>0 THEN 'pending'
    ELSE json_extract(data,'$.status') END";
pub fn get(c: &Connection, id: &str) -> Result<Option<Entity>> {
    validation::id(id)?;
    Ok(c.query_row(
        &format!("SELECT {COLUMNS} FROM entities WHERE id=?1"),
        [id],
        row,
    )
    .optional()?)
}
pub fn list(c: &Connection, p: &Value) -> Result<Value> {
    let mut conditions = vec!["1=1".to_string()];
    let mut values: Vec<SqlValue> = Vec::new();
    if p["filters"]["deleted"] == true {
        conditions.push("deleted_at IS NOT NULL".into());
    } else if p["filters"]["deleted"] == false || !p["includeDeleted"].as_bool().unwrap_or(false) {
        conditions.push("deleted_at IS NULL".into());
    }
    if let Some(kind) = p.get("kind").filter(|v| !v.is_null()) {
        let kind = kind
            .as_str()
            .ok_or_else(|| anyhow::anyhow!("Invalid params: kind must be a string"))?;
        if !crate::ENTITY_KINDS.contains(&kind) {
            bail!("Invalid params: unsupported entity kind");
        }
        conditions.push("kind=?".into());
        values.push(kind.to_string().into());
    }
    if let Some(kinds) = p.get("kinds") {
        let kinds = kinds
            .as_array()
            .ok_or_else(|| anyhow::anyhow!("Invalid params: expected kinds array"))?;
        if kinds.is_empty() || kinds.len() > crate::ENTITY_KINDS.len() {
            bail!("Invalid params: invalid number of entity kinds");
        }
        for kind in kinds {
            let kind = kind
                .as_str()
                .filter(|k| crate::ENTITY_KINDS.contains(k))
                .ok_or_else(|| anyhow::anyhow!("Invalid params: unsupported entity kind"))?;
            values.push(kind.to_string().into());
        }
        conditions.push(format!("kind IN ({})", vec!["?"; kinds.len()].join(",")));
    }
    for (key, relation) in [("classId", "class"), ("studentId", "student")] {
        if let Some(value) = p.get(key).filter(|v| !v.is_null()) {
            let value = value
                .as_str()
                .ok_or_else(|| anyhow::anyhow!("Invalid params: {key} must be a string"))?;
            validation::id(value)?;
            if relation == "student" {
                conditions.push("(id IN (SELECT entity_id FROM entity_links WHERE relation='student' AND target_id=?) OR (kind='record' AND id IN (SELECT json_extract(data,'$.recordId') FROM entities WHERE kind='event' AND deleted_at IS NULL AND json_extract(data,'$.studentId')=?)))".into());
                values.push(value.to_string().into());
                values.push(value.to_string().into());
            } else {
                conditions.push("id IN (SELECT entity_id FROM entity_links WHERE relation='class' AND target_id=?)".into());
                values.push(value.to_string().into());
            }
        }
    }
    if let Some(query) = p.get("query").filter(|v| !v.is_null()) {
        let query = query
            .as_str()
            .ok_or_else(|| anyhow::anyhow!("Invalid params: query must be text"))?;
        if query.len() > 1000 {
            bail!("Invalid params: search query is too long");
        }
        if !query.trim().is_empty() {
            conditions.push("search_text LIKE ? ESCAPE '\\'".into());
            values.push(
                format!(
                    "%{}%",
                    query
                        .trim()
                        .to_lowercase()
                        .replace('\\', "\\\\")
                        .replace('%', "\\%")
                        .replace('_', "\\_")
                )
                .into(),
            );
        }
    }
    if let Some(filters) = p.get("filters").filter(|v| !v.is_null()) {
        let filters = filters
            .as_object()
            .ok_or_else(|| anyhow::anyhow!("Invalid params: filters must be an object"))?;
        for (field, value) in filters {
            let (sql, bound) = match field.as_str() {
                "deleted" => {
                    if !value.is_null() && !value.is_boolean() {
                        bail!("Invalid params: deleted filter must be boolean");
                    }
                    continue;
                }
                "done" | "focused" | "reviewed" => {
                    if value.is_null() {
                        continue;
                    }
                    let flag = value.as_bool().ok_or_else(|| {
                        anyhow::anyhow!("Invalid params: {field} filter must be boolean")
                    })?;
                    (
                        format!("json_extract(data,'$.{field}')=?"),
                        SqlValue::Integer(i64::from(flag)),
                    )
                }
                "observationTag" => {
                    let tag = value
                        .as_str()
                        .filter(|s| !s.trim().is_empty())
                        .ok_or_else(|| {
                            anyhow::anyhow!("Invalid params: observationTag must be text")
                        })?;
                    let sql = match p["kind"].as_str() {
                        Some("event") => "EXISTS (SELECT 1 FROM json_each(entities.data,'$.tags') tag WHERE tag.value=?)".to_owned(),
                        Some("record") => {
                            let student_condition = if let Some(student) = p["studentId"].as_str() {
                                values.push(student.to_string().into());
                                "AND json_extract(e.data,'$.studentId')=?"
                            } else {
                                ""
                            };
                            format!("id IN (SELECT json_extract(e.data,'$.recordId') FROM entities e, json_each(e.data,'$.tags') tag WHERE e.kind='event' AND e.deleted_at IS NULL {student_condition} AND tag.value=?)")
                        }
                        _ => bail!("Invalid params: observationTag requires event or record kind"),
                    };
                    (sql, SqlValue::Text(tag.into()))
                }
                "lessonPlansOnly" => {
                    match value.as_bool() {
                        Some(true) => (
                            "kind='lesson' AND NOT (json_extract(data,'$.upstream.namespace') IS ? AND json_extract(data,'$.upstream.collection') IS 'changes')".into(),
                            SqlValue::Text("teacher-workbench-v3".into()),
                        ),
                        Some(false) => continue,
                        None => bail!("Invalid params: lessonPlansOnly filter must be boolean"),
                    }
                }
                "homeworkId" => {
                    let id = value.as_str().filter(|s| !s.is_empty()).ok_or_else(|| {
                        anyhow::anyhow!("Invalid params: homeworkId must be text")
                    })?;
                    ("kind='workstation' AND json_extract(data,'$.collection')='__hwStatus' AND json_extract(data,'$.value.aid')=?".into(), SqlValue::Text(id.into()))
                }
                "collection" | "subject" | "status" => {
                    if value.is_null() {
                        continue;
                    }
                    let text = value
                        .as_str()
                        .filter(|s| !s.is_empty() && s.len() <= 100)
                        .ok_or_else(|| {
                            anyhow::anyhow!("Invalid params: {field} filter must be text")
                        })?;
                    let condition = if field == "status" && matches!(text, "draft" | "pending") {
                        format!("{EFFECTIVE_STATUS_SQL}=?")
                    } else {
                        format!("json_extract(data,'$.{field}')=?")
                    };
                    (condition, SqlValue::Text(text.into()))
                }
                "date" | "dateFrom" | "dateTo" => {
                    if value.is_null() {
                        continue;
                    }
                    let date = value.as_str().ok_or_else(|| {
                        anyhow::anyhow!("Invalid params: {field} filter must be YYYY-MM-DD")
                    })?;
                    if date.len() != 10
                        || chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d").is_err()
                    {
                        bail!("Invalid params: {field} filter must be YYYY-MM-DD");
                    }
                    let operator = match field.as_str() {
                        "dateFrom" => ">=",
                        "dateTo" => "<=",
                        _ => "=",
                    };
                    (
                        format!("json_extract(data,'$.date'){operator}?"),
                        SqlValue::Text(date.into()),
                    )
                }
                "assessmentId" | "paperId" | "recordId" => {
                    if value.is_null() {
                        continue;
                    }
                    let id = value.as_str().ok_or_else(|| {
                        anyhow::anyhow!("Invalid params: {field} filter must be an identifier")
                    })?;
                    validation::id(id)?;
                    let relation = match field.as_str() {
                        "recordId" => "record",
                        "assessmentId" => "assessment",
                        _ => "paper",
                    };
                    (format!("id IN (SELECT entity_id FROM entity_links WHERE relation='{relation}' AND target_id=?)"),SqlValue::Text(id.into()))
                }
                _ => bail!("Invalid params: unsupported list filter"),
            };
            conditions.push(sql);
            values.push(bound);
        }
    }
    let pagination = |key: &str, default: u64| -> Result<u64> {
        match p.get(key) {
            None | Some(Value::Null) => Ok(default),
            Some(v) => v.as_u64().ok_or_else(|| {
                anyhow::anyhow!("Invalid params: {key} must be a non-negative integer")
            }),
        }
    };
    let limit = pagination("limit", 100)?.min(500);
    let offset = pagination("offset", 0)?.min(i64::MAX as u64);
    let condition = conditions.join(" AND ");
    let total: i64 = c.query_row(
        &format!("SELECT COUNT(*) FROM entities WHERE {condition}"),
        params_from_iter(values.iter()),
        |r| r.get(0),
    )?;
    values.push((limit as i64).into());
    values.push((offset as i64).into());
    let order = match p.get("orderBy") {
        None | Some(Value::Null) => "updated_at DESC,id ASC",
        Some(value) if value == "studentTimeline" && p["studentId"].is_string() => {
            "COALESCE(julianday(json_extract(data,'$.occurredAt')),julianday(updated_at)) DESC,updated_at DESC,id ASC"
        }
        Some(value) if value == "dueAt" && p["kind"] == "todo" => {
            "julianday(json_extract(data,'$.dueAt')) ASC NULLS LAST,updated_at DESC,id ASC"
        }
        _ => bail!("Invalid params: unsupported sort order"),
    };
    let mut stmt = c.prepare(&format!(
        "SELECT {COLUMNS} FROM entities WHERE {condition} ORDER BY {order} LIMIT ? OFFSET ?"
    ))?;
    let items = stmt
        .query_map(params_from_iter(values.iter()), row)?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(json!({"items":items,"total":total}))
}

pub fn expected(p: &Value, current: Option<&Entity>) -> Result<()> {
    if let Some(v) = p.get("expectedRevision").filter(|v| !v.is_null()) {
        let revision = v.as_u64().ok_or_else(|| {
            anyhow::anyhow!("Invalid params: expectedRevision must be a non-negative integer")
        })?;
        let actual = current.map(|e| e.revision).unwrap_or(0);
        if revision != actual {
            bail!("Revision conflict: expected {revision}, current {actual}; reload before saving");
        }
    }
    Ok(())
}
pub fn put(c: &Connection, device: &str, p: &Value) -> Result<Entity> {
    let kind = validation::required_str(p, "kind")?;
    let mut data = p
        .get("data")
        .ok_or_else(|| anyhow::anyhow!("Invalid params: data is required"))?
        .clone();
    validation::entity(kind, &data)?;
    let id = match p.get("id").filter(|v| !v.is_null()) {
        Some(v) => v
            .as_str()
            .ok_or_else(|| anyhow::anyhow!("Invalid params: id must be a string"))?
            .to_string(),
        None => Uuid::new_v4().to_string(),
    };
    validation::id(&id)?;
    let previous = get(c, &id)?;
    expected(p, previous.as_ref())?;
    if let Some(e) = &previous {
        if e.kind != kind {
            bail!("Invalid params: entity kind cannot be changed");
        }
        if e.deleted_at.is_some() {
            bail!("Entity is deleted; restore it before editing");
        }
    }
    validation::references(c, kind, &data, previous.as_ref())?;
    // Take the snapshot in the same transaction as the paper. Clients that
    // supply their own edited snapshots never get overwritten by the bank.
    if kind == "paper" {
        for item in data["items"].as_array_mut().into_iter().flatten() {
            if item.get("question").is_none() {
                let id = validation::required_str(item, "questionId")?;
                let source = get(c, id)?.ok_or_else(|| anyhow::anyhow!("题库原题不存在"))?;
                item["question"] = source.data;
                item["bankSnapshot"] = Value::Bool(true);
            }
        }
        validation::entity(kind, &data)?;
    }
    create_change(c, device, &id, kind, data, None, previous.as_ref(), vec![])
}
pub fn create_change(
    c: &Connection,
    device: &str,
    id: &str,
    kind: &str,
    data: Value,
    deleted_at: Option<String>,
    previous: Option<&Entity>,
    resolved: Vec<String>,
) -> Result<Entity> {
    let e = Entity {
        id: id.into(),
        kind: kind.into(),
        data,
        revision: previous.map_or(1, |e| e.revision + 1),
        updated_at: now(),
        deleted_at,
        change_id: Uuid::new_v4().to_string(),
        device_id: device.into(),
    };
    let change = SyncChange {
        schema_version: 1,
        change_id: e.change_id.clone(),
        device_id: device.into(),
        entity: e.clone(),
        base_change_id: previous.map(|e| e.change_id.clone()),
        resolved_change_ids: resolved,
    };
    c.execute("INSERT INTO changes(change_id,entity_id,device_id,base_change_id,payload,uploaded) VALUES(?1,?2,?3,?4,?5,0)",params![change.change_id,e.id,device,change.base_change_id,serde_json::to_string(&change)?])?;
    write(c, &e)?;
    c.execute(
        "UPDATE conflicts SET local_payload=?1 WHERE entity_id=?2",
        params![serde_json::to_string(&e)?, e.id],
    )?;
    Ok(e)
}
pub fn write(c: &Connection, e: &Entity) -> Result<()> {
    let raw = serde_json::to_string(&e.data)?;
    let mut search = Vec::new();
    collect_text(&e.data, &mut search);
    c.execute("INSERT INTO entities(id,kind,data,revision,updated_at,deleted_at,change_id,device_id,search_text) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9) ON CONFLICT(id) DO UPDATE SET kind=excluded.kind,data=excluded.data,revision=excluded.revision,updated_at=excluded.updated_at,deleted_at=excluded.deleted_at,change_id=excluded.change_id,device_id=excluded.device_id,search_text=excluded.search_text",params![e.id,e.kind,raw,e.revision,e.updated_at,e.deleted_at,e.change_id,e.device_id,search.join(" ").to_lowercase()])?;
    c.execute("DELETE FROM entity_links WHERE entity_id=?1", [&e.id])?;
    for (key, relation) in [
        ("classId", "class"),
        ("studentId", "student"),
        ("recordId", "record"),
        ("eventId", "event"),
        ("paperId", "paper"),
        ("assessmentId", "assessment"),
    ] {
        if let Some(s) = e.data[key].as_str() {
            link(c, &e.id, relation, s)?;
        }
    }
    for (key, relation) in [("classIds", "class"), ("studentIds", "student")] {
        if let Some(a) = e.data[key].as_array() {
            for s in a.iter().filter_map(Value::as_str) {
                link(c, &e.id, relation, s)?;
            }
        }
    }
    if e.kind == "attendance" {
        if let Some(o) = e.data["students"].as_object() {
            for s in o.keys() {
                link(c, &e.id, "student", s)?;
            }
        }
    }
    Ok(())
}
fn collect_text(v: &Value, out: &mut Vec<String>) {
    match v {
        Value::String(s) => out.push(s.clone()),
        Value::Array(a) => {
            for v in a {
                collect_text(v, out)
            }
        }
        Value::Object(o) => {
            for v in o.values() {
                collect_text(v, out)
            }
        }
        _ => {}
    }
}
fn link(c: &Connection, e: &str, relation: &str, target: &str) -> Result<()> {
    c.execute(
        "INSERT OR IGNORE INTO entity_links(entity_id,relation,target_id) VALUES(?1,?2,?3)",
        [e, relation, target],
    )?;
    Ok(())
}
pub fn set_deleted(c: &Connection, device: &str, p: &Value, deleted: bool) -> Result<Entity> {
    let id = validation::required_str(p, "id")?;
    let e = get(c, id)?.ok_or_else(|| anyhow::anyhow!("Entity not found"))?;
    expected(p, Some(&e))?;
    if e.deleted_at.is_some() == deleted {
        return Ok(e);
    }
    create_change(
        c,
        device,
        id,
        &e.kind,
        e.data.clone(),
        if deleted { Some(now()) } else { None },
        Some(&e),
        vec![],
    )
}
pub fn batch(c: &Connection, device: &str, p: &Value) -> Result<Value> {
    let ops = p["operations"]
        .as_array()
        .ok_or_else(|| anyhow::anyhow!("Invalid params: operations must be an array"))?;
    if ops.len() > crate::MAX_ENTITY_BATCH_OPERATIONS {
        bail!("Invalid params: batch exceeds 10000 operations");
    }
    if serde_json::to_vec(p)?.len() > crate::MAX_ENTITY_BATCH_BYTES {
        bail!("Invalid params: batch exceeds 7 MiB");
    }
    if let Some(guards) = p.get("preconditions") {
        let guards = guards
            .as_array()
            .filter(|v| v.len() <= crate::MAX_ENTITY_BATCH_OPERATIONS)
            .ok_or_else(|| anyhow::anyhow!("Invalid params: invalid batch preconditions"))?;
        for guard in guards {
            let current = get(c, validation::required_str(guard, "id")?)?;
            if guard.get("changeId").and_then(Value::as_str)
                != current.as_ref().map(|e| e.change_id.as_str())
            {
                bail!("Revision conflict: a prerequisite changed");
            }
        }
    }
    let mut results = Vec::new();
    for op in ops {
        let method = validation::required_str(op, "method")?;
        let params = &op["params"];
        if !params.is_object() {
            bail!("Invalid params: operation params must be an object");
        }
        let e = match method {
            "entity.put" => put(c, device, params)?,
            "entity.delete" => set_deleted(c, device, params, true)?,
            "entity.restore" => set_deleted(c, device, params, false)?,
            _ => bail!("Invalid params: batch only accepts entity.put/delete/restore"),
        };
        results.push(e);
    }
    let result = json!({"results":results});
    // Entity metadata expands each input operation. Reject while the enclosing
    // transaction can still roll back, rather than commit an unreadable RPC reply.
    if serde_json::to_vec(&result)?.len() > crate::MAX_ENTITY_BATCH_BYTES {
        bail!("Invalid params: batch result exceeds 7 MiB; reduce the batch size");
    }
    Ok(result)
}
