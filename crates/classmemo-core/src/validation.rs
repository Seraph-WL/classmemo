use anyhow::{bail, Result};
use chrono::NaiveDate;
use rusqlite::Connection;
use serde_json::Value;

pub fn required_str<'a>(v: &'a Value, key: &str) -> Result<&'a str> {
    v.get(key)
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| anyhow::anyhow!("Invalid params: {key} must be a non-empty string"))
}
pub fn id(id: &str) -> Result<()> {
    if id.is_empty()
        || id.len() > 128
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        bail!("Invalid params: identifier contains unsupported characters");
    }
    Ok(())
}
fn text(d: &Value, key: &str, required: bool) -> Result<()> {
    match d.get(key) {
        Some(Value::String(s)) if s.len() <= 1_000_000 && (!required || !s.trim().is_empty()) => {
            Ok(())
        }
        None | Some(Value::Null) if !required => Ok(()),
        _ => bail!(
            "Invalid params: {key} must be {}text",
            if required { "non-empty " } else { "" }
        ),
    }
}
fn strings(d: &Value, key: &str, required: bool) -> Result<()> {
    match d.get(key) {
        Some(Value::Array(a))
            if a.len() <= 10000
                && a.iter()
                    .all(|x| x.as_str().is_some_and(|s| s.len() <= 10000)) =>
        {
            Ok(())
        }
        None | Some(Value::Null) if !required => Ok(()),
        _ => bail!("Invalid params: {key} must be an array of strings"),
    }
}
fn enumeration(d: &Value, key: &str, values: &[&str], required: bool) -> Result<()> {
    match d.get(key) {
        Some(Value::String(s)) if values.contains(&s.as_str()) => Ok(()),
        None | Some(Value::Null) if !required => Ok(()),
        _ => bail!("Invalid params: invalid {key}"),
    }
}
fn number(d: &Value, key: &str, required: bool, min: f64) -> Result<()> {
    match d.get(key) {
        Some(x) if x.as_f64().is_some_and(|v| v.is_finite() && v >= min) => Ok(()),
        None | Some(Value::Null) if !required => Ok(()),
        _ => bail!("Invalid params: {key} must be a number >= {min}"),
    }
}
fn boolean(d: &Value, key: &str, required: bool) -> Result<()> {
    match d.get(key) {
        Some(Value::Bool(_)) => Ok(()),
        None | Some(Value::Null) if !required => Ok(()),
        _ => bail!("Invalid params: {key} must be a boolean"),
    }
}
fn date(d: &Value, key: &str) -> Result<()> {
    let s = required_str(d, key)?;
    if s.len() != 10 || NaiveDate::parse_from_str(s, "%Y-%m-%d").is_err() {
        bail!("Invalid params: {key} must be YYYY-MM-DD");
    }
    Ok(())
}

fn normalized_field(key: &str) -> String {
    key.chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect::<String>()
        .to_ascii_lowercase()
}
fn credential_field(key: &str) -> bool {
    [
        "apikey",
        "apikeys",
        "password",
        "passwords",
        "secret",
        "secretkey",
        "privatekey",
        "secretaccesskey",
        "accesskey",
        "accesskeyid",
        "clientsecret",
        "passphrase",
        "authorization",
        "token",
        "accesstoken",
        "refreshtoken",
        "credential",
        "credentials",
    ]
    .contains(&normalized_field(key).as_str())
}
fn path_field(key: &str) -> bool {
    [
        "path",
        "audiopath",
        "filepath",
        "modelpath",
        "absolutepath",
        "localpath",
    ]
    .contains(&normalized_field(key).as_str())
}
fn local_path(text: &str) -> bool {
    let text = text.trim_start();
    text.starts_with('/')
        || text.starts_with("\\\\")
        || text.starts_with("~/")
        || text.starts_with("~\\")
        || text
            .get(..5)
            .is_some_and(|v| v.eq_ignore_ascii_case("file:"))
        || (text.as_bytes().first().is_some_and(u8::is_ascii_alphabetic)
            && text.as_bytes().get(1) == Some(&b':')
            && text.as_bytes().get(2).is_some_and(|c| *c == b'/' || *c == b'\\'))
}

fn safe_data(v: &Value, depth: usize, extension: bool) -> Result<()> {
    if depth > 32 {
        bail!("Invalid params: entity nesting is too deep");
    }
    match v {
        Value::Object(o) => {
            for (k, v) in o {
                if credential_field(k) {
                    bail!("Invalid params: credentials cannot be stored in business entities");
                }
                if path_field(k)
                    && !v.is_null()
                    && (extension || v.as_str().is_some_and(local_path))
                {
                    bail!("Invalid params: local paths cannot be stored in business entities");
                }
                safe_data(v, depth + 1, extension)?;
            }
        }
        Value::Array(a) => {
            for x in a {
                safe_data(x, depth + 1, extension)?;
            }
        }
        Value::String(text) if extension && local_path(text) => {
            bail!("Invalid params: local paths cannot be stored in workstation values");
        }
        _ => {}
    }
    Ok(())
}

pub fn entity(kind: &str, d: &Value) -> Result<()> {
    if !crate::ENTITY_KINDS.contains(&kind) {
        bail!("Invalid params: unsupported entity kind");
    }
    if !d.is_object() {
        bail!("Invalid params: entity data must be an object");
    }
    if serde_json::to_vec(d)?.len() > 2 * 1024 * 1024 {
        bail!("Invalid params: entity exceeds 2 MiB");
    }
    safe_data(d, 0, kind == "workstation")?;
    for key in [
        "classId",
        "studentId",
        "recordId",
        "eventId",
        "paperId",
        "assessmentId",
        "attachmentId",
    ] {
        if let Some(s) = d.get(key).filter(|v| !v.is_null()) {
            id(s.as_str()
                .ok_or_else(|| anyhow::anyhow!("Invalid params: {key} must be a string"))?)?;
        }
    }
    for key in [
        "classIds",
        "studentIds",
        "attachmentIds",
        "figureAttachmentIds",
        "answerFigureAttachmentIds",
        "summarySources",
        "wrongQuestionIds",
    ] {
        if let Some(a) = d.get(key).filter(|v| !v.is_null()) {
            for x in a
                .as_array()
                .ok_or_else(|| anyhow::anyhow!("Invalid params: {key} must be an array"))?
            {
                id(x.as_str().ok_or_else(|| {
                    anyhow::anyhow!("Invalid params: {key} values must be strings")
                })?)?;
            }
        }
    }
    match kind {
        "workstation" => {
            if d["namespace"] != "teacher-workbench-v3" {
                bail!("Invalid params: unsupported workstation namespace");
            }
            for (field, limit) in [("collection", 128), ("key", 512)] {
                let value = required_str(d, field)?;
                if value.len() > limit || credential_field(value) || path_field(value) {
                    bail!("Invalid params: invalid workstation {field}");
                }
            }
            if d.get("value").is_none() {
                bail!("Invalid params: workstation value is required");
            }
            if d.as_object().unwrap().keys().any(|key| {
                ![
                    "namespace",
                    "collection",
                    "key",
                    "value",
                    "classId",
                    "studentId",
                    "attachmentIds",
                ]
                .contains(&key.as_str())
            }) {
                bail!("Invalid params: unsupported workstation envelope field");
            }
        }
        "class" => {
            text(d, "name", true)?;
            boolean(d, "archived", false)?;
            number(d, "seatColumns", false, 1.0)?;
        }
        "student" => {
            text(d, "name", true)?;
            strings(d, "classIds", true)?;
            strings(d, "aliases", false)?;
            boolean(d, "focused", false)?;
            number(d, "seat", false, 0.0)?;
        }
        "record" => {
            if !d.get("text").is_some_and(Value::is_string) {
                bail!("Invalid params: text must be a string");
            }
            enumeration(d, "source", &["text", "recording", "import"], true)?;
            enumeration(d, "status", &["draft", "pending", "confirmed"], true)?;
            strings(d, "studentIds", false)?;
            number(d, "duration", false, 0.0)?;
        }
        "event" => {
            text(d, "summary", true)?;
            strings(d, "tags", false)?;
            enumeration(d, "severity", &["low", "mid", "high"], false)?;
            enumeration(d, "sentiment", &["positive", "neutral", "negative"], false)?;
        }
        "todo" => {
            text(d, "content", true)?;
            boolean(d, "done", true)?;
        }
        "question" => {
            text(d, "stem", true)?;
            if !d.get("answer").is_some_and(Value::is_string) {
                bail!("Invalid params: answer must be a string");
            }
            enumeration(
                d,
                "type",
                &["single", "multiple", "fill", "short", "essay"],
                true,
            )?;
            strings(d, "options", false)?;
            strings(d, "knowledgePoints", false)?;
            enumeration(d, "difficulty", &["easy", "medium", "hard"], false)?;
            boolean(d, "reviewed", false)?;
        }
        "paper" => {
            text(d, "title", true)?;
            let items = d
                .get("items")
                .and_then(Value::as_array)
                .ok_or_else(|| anyhow::anyhow!("Invalid params: items must be an array"))?;
            if items.len() > 1000 {
                bail!("Invalid params: too many paper items");
            }
            for item in items {
                id(required_str(item, "questionId")?)?;
                number(item, "points", true, 0.0)?;
                if let Some(q) = item.get("question") {
                    entity("question", q)?;
                }
            }
            number(d, "duration", false, 0.0)?;
        }
        "lesson" => {
            text(d, "title", true)?;
            date(d, "date")?;
            enumeration(d, "status", &["planned", "completed"], true)?;
        }
        "assessment" => {
            text(d, "title", true)?;
            date(d, "date")?;
            number(d, "maxScore", true, f64::MIN_POSITIVE)?;
        }
        "score" => {
            id(required_str(d, "assessmentId")?)?;
            id(required_str(d, "studentId")?)?;
            number(d, "score", true, 0.0)?;
            number(d, "maxScore", false, f64::MIN_POSITIVE)?;
            if let Some(max) = d["maxScore"].as_f64() {
                if d["score"].as_f64().unwrap() > max {
                    bail!("Invalid params: score exceeds maxScore");
                }
            }
            boolean(d, "reviewed", false)?;
        }
        "attendance" => {
            id(required_str(d, "classId")?)?;
            date(d, "date")?;
            let students = d["students"]
                .as_object()
                .ok_or_else(|| anyhow::anyhow!("Invalid params: students must be an object"))?;
            for (s, status) in students {
                id(s)?;
                if !status
                    .as_str()
                    .is_some_and(|v| ["present", "absent", "late", "leave"].contains(&v))
                {
                    bail!("Invalid params: invalid attendance status");
                }
            }
        }
        _ => unreachable!(),
    }
    for key in [
        "title",
        "note",
        "subject",
        "grade",
        "number",
        "summaryAt",
        "transcript",
        "providerId",
        "candidateName",
        "occurredAt",
        "dueAt",
        "comment",
        "explanation",
        "instructions",
        "objectives",
        "content",
        "startTime",
        "endTime",
    ] {
        if d.get(key).is_some() {
            text(d, key, false)?;
        }
    }
    Ok(())
}

pub fn references(c: &Connection, kind: &str, d: &Value, previous: Option<&crate::Entity>) -> Result<()> {
    let check = |id: &str, expected: &str| -> Result<()> {
        let e = crate::entities::get(c, id)?.ok_or_else(|| {
            anyhow::anyhow!("Invalid params: referenced {expected} does not exist")
        })?;
        if e.kind != expected || e.deleted_at.is_some() {
            bail!("Invalid params: referenced {expected} is unavailable");
        }
        Ok(())
    };
    for (key, target) in [
        ("classId", "class"),
        ("studentId", "student"),
        ("recordId", "record"),
        ("eventId", "event"),
        ("paperId", "paper"),
        ("assessmentId", "assessment"),
    ] {
        if let Some(s) = d[key].as_str() {
            check(s, target)?;
        }
    }
    let original_students: std::collections::HashSet<&str> = previous.filter(|e| e.kind == "record")
        .and_then(|e| e.data["studentIds"].as_array()).into_iter().flatten().filter_map(Value::as_str).collect();
    for (key, target) in [
        ("classIds", "class"),
        ("studentIds", "student"),
    ] {
        if let Some(a) = d[key].as_array() {
            for x in a {
                let id = x.as_str().unwrap();
                if key == "studentIds" && original_students.contains(id) { continue; }
                check(id, target)?;
            }
        }
    }
    if kind == "paper" {
        for item in d["items"].as_array().unwrap() {
            if item.get("question").is_none() {
                check(item["questionId"].as_str().unwrap(), "question")?;
            }
        }
    }
    if kind == "attendance" {
        for sid in d["students"].as_object().unwrap().keys() {
            check(sid, "student")?;
        }
    }
    let mut wrong: std::collections::HashSet<&str> = d["wrongQuestionIds"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect();
    if kind == "score" {
        let a = crate::entities::get(c, d["assessmentId"].as_str().unwrap())?.unwrap();
        let max = d["maxScore"]
            .as_f64()
            .or_else(|| a.data["maxScore"].as_f64())
            .unwrap();
        if d["score"].as_f64().unwrap() > max {
            bail!("Invalid params: score exceeds assessment maximum");
        }
        // A comment edit can keep existing selections after the paper is
        // removed. Never transfer that exception to another student or exam.
        if let Some(old) = previous.filter(|e| {
            e.kind == "score"
                && e.data["assessmentId"] == d["assessmentId"]
                && e.data["studentId"] == d["studentId"]
        }) {
            for id in old.data["wrongQuestionIds"].as_array().into_iter().flatten() {
                if let Some(id) = id.as_str() {
                    wrong.remove(id);
                }
            }
        }
        // A standalone answer key stores questions only inside its paper.
        // Resolve through the assessment, never a paper supplied on the score.
        if let Some(pid) = a.data["paperId"].as_str().filter(|_| !wrong.is_empty()) {
            if let Some(paper) = crate::entities::get(c, pid)?
                .filter(|p| p.kind == "paper" && p.deleted_at.is_none())
            {
                for item in paper.data["items"].as_array().into_iter().flatten() {
                    // A copied bank reference must not acquire standalone
                    // answer-key privileges after the source is deleted.
                    if item["question"].is_object() && item["bankSnapshot"] != true {
                        if let Some(id) = item["questionId"].as_str() {
                            wrong.remove(id);
                        }
                    }
                }
            }
        }
    }
    for id in wrong {
        check(id, "question")?;
    }
    Ok(())
}
