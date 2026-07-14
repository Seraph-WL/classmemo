//! raw_records / events / todos / candidates 的 CRUD。原文永远先落库
//! (`insert_raw_record` status=pending),此后失败只影响解析,原文在待整理
//! 可重来。events.tags 以 JSON 字符串存,读写经 serde_json。

use rusqlite::{Connection, OptionalExtension, Result};
use serde::{Deserialize, Serialize};

pub const REC_PENDING: &str = "pending";
pub const REC_CONFIRMED: &str = "confirmed";
pub const REC_INBOX: &str = "inbox";
pub const REC_DISCARDED: &str = "discarded";
pub const SOURCE_VOICE: &str = "voice";
pub const SOURCE_TEXT: &str = "text";
/// 手动记一条:老师绕开文字/语音→LLM→确认页,直接给学生记一条
/// 学情事件时落的 raw_record.source。与 confirm() 写 SOURCE_TEXT/VOICE 并列,
/// 但落库即 REC_CONFIRMED(不经解析/确认两步)。
pub const SOURCE_MANUAL: &str = "manual";
pub const CAND_PENDING: &str = "pending";
pub const CAND_LINKED: &str = "linked";
pub const CAND_IGNORED: &str = "ignored";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct RawRecord {
    pub id: i64,
    pub class_id: Option<i64>,
    pub source: String,
    pub raw_text: String,
    pub audio_path: Option<String>,
    pub asr_engine: String,
    pub status: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Event {
    pub id: i64,
    pub record_id: i64,
    pub student_id: Option<i64>,
    pub candidate_name: Option<String>,
    pub summary: String,
    pub tags: Vec<String>,
    pub severity: String,
    pub sentiment: String,
    pub occurred_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Todo {
    pub id: i64,
    pub student_id: Option<i64>,
    pub event_id: Option<i64>,
    pub content: String,
    pub due_at: Option<String>,
    pub done: bool,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Candidate {
    pub id: i64,
    pub name: String,
    pub class_id: Option<i64>,
    pub status: String,
    pub linked_student_id: Option<i64>,
    pub first_record_id: i64,
}

/// 新事件入参(避免超长参数表)。
#[derive(Debug, Clone)]
pub struct NewEvent {
    pub record_id: i64,
    pub student_id: Option<i64>,
    pub candidate_name: Option<String>,
    pub summary: String,
    pub tags: Vec<String>,
    pub severity: String,
    pub sentiment: String,
    pub occurred_at: String,
}

/// 新待办入参。
#[derive(Debug, Clone)]
pub struct NewTodo {
    pub student_id: Option<i64>,
    pub event_id: Option<i64>,
    pub content: String,
    pub due_at: Option<String>,
}

// ── raw_records ──────────────────────────────────────────────────────────

pub fn insert_raw_record(
    conn: &Connection,
    class_id: Option<i64>,
    source: &str,
    raw_text: &str,
    audio_path: Option<&str>,
    asr_engine: &str,
    status: &str,
) -> Result<i64> {
    conn.execute(
        "INSERT INTO raw_records(class_id, source, raw_text, audio_path, asr_engine, status, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, datetime('now','localtime'))",
        rusqlite::params![class_id, source, raw_text, audio_path, asr_engine, status],
    )?;
    Ok(conn.last_insert_rowid())
}

pub fn set_record_status(conn: &Connection, id: i64, status: &str) -> Result<()> {
    conn.execute(
        "UPDATE raw_records SET status=?2 WHERE id=?1",
        rusqlite::params![id, status],
    )?;
    Ok(())
}

pub fn get_raw_record(conn: &Connection, id: i64) -> Result<Option<RawRecord>> {
    conn.query_row(
        "SELECT id, class_id, source, raw_text, audio_path, asr_engine, status, created_at
         FROM raw_records WHERE id=?1",
        [id],
        row_to_record,
    )
    .optional()
}

pub fn list_records_by_status(conn: &Connection, status: &str) -> Result<Vec<RawRecord>> {
    let mut stmt = conn.prepare(
        "SELECT id, class_id, source, raw_text, audio_path, asr_engine, status, created_at
         FROM raw_records WHERE status=?1 ORDER BY created_at DESC, id DESC",
    )?;
    let rows = stmt.query_map([status], row_to_record)?;
    rows.collect()
}

/// 列出所有「未了结」原始记录(inbox 解析失败/存档 + pending 确认中或孤儿),
/// 供待整理页兜底显示——避免卡 pending 的记录在 UI 上「消失」(原文未丢)。
pub fn list_unresolved_records(conn: &Connection) -> Result<Vec<RawRecord>> {
    let mut stmt = conn.prepare(
        "SELECT id, class_id, source, raw_text, audio_path, asr_engine, status, created_at
         FROM raw_records WHERE status IN ('inbox', 'pending') ORDER BY id DESC",
    )?;
    let rows = stmt.query_map([], row_to_record)?;
    rows.collect()
}

fn row_to_record(r: &rusqlite::Row) -> Result<RawRecord> {
    Ok(RawRecord {
        id: r.get(0)?,
        class_id: r.get(1)?,
        source: r.get(2)?,
        raw_text: r.get(3)?,
        audio_path: r.get(4)?,
        asr_engine: r.get(5)?,
        status: r.get(6)?,
        created_at: r.get(7)?,
    })
}

// ── events ─────────────────────────────────────────────────────────────

pub fn insert_event(conn: &Connection, e: &NewEvent) -> Result<i64> {
    let tags_json = serde_json::to_string(&e.tags).unwrap_or_else(|_| "[]".into());
    conn.execute(
        "INSERT INTO events(record_id, student_id, candidate_name, summary, tags, severity, sentiment, occurred_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        rusqlite::params![
            e.record_id, e.student_id, e.candidate_name, e.summary, tags_json,
            e.severity, e.sentiment, e.occurred_at
        ],
    )?;
    Ok(conn.last_insert_rowid())
}

pub fn list_events_for_student(conn: &Connection, student_id: i64) -> Result<Vec<Event>> {
    let mut stmt = conn.prepare(
        "SELECT id, record_id, student_id, candidate_name, summary, tags, severity, sentiment, occurred_at
         FROM events WHERE student_id=?1 ORDER BY occurred_at DESC, id DESC",
    )?;
    let rows = stmt.query_map([student_id], row_to_event)?;
    rows.collect()
}

pub fn list_events_for_record(conn: &Connection, record_id: i64) -> Result<Vec<Event>> {
    let mut stmt = conn.prepare(
        "SELECT id, record_id, student_id, candidate_name, summary, tags, severity, sentiment, occurred_at
         FROM events WHERE record_id=?1 ORDER BY id",
    )?;
    let rows = stmt.query_map([record_id], row_to_event)?;
    rows.collect()
}

/// 今日正向事件(今日页「正向表现」)。
pub fn list_positive_events_today(conn: &Connection) -> Result<Vec<Event>> {
    let mut stmt = conn.prepare(
        "SELECT id, record_id, student_id, candidate_name, summary, tags, severity, sentiment, occurred_at
         FROM events WHERE sentiment='positive' AND date(occurred_at)=date('now','localtime')
         ORDER BY id DESC",
    )?;
    let rows = stmt.query_map([], row_to_event)?;
    rows.collect()
}

/// 该生名下有事件的原始记录(学生档案「原始记录展开」用)。
pub fn list_records_for_student(conn: &Connection, student_id: i64) -> Result<Vec<RawRecord>> {
    let mut stmt = conn.prepare(
        "SELECT DISTINCT r.id, r.class_id, r.source, r.raw_text, r.audio_path, r.asr_engine, r.status, r.created_at
         FROM raw_records r JOIN events e ON e.record_id = r.id
         WHERE e.student_id = ?1 ORDER BY r.created_at DESC",
    )?;
    let rows = stmt.query_map([student_id], row_to_record)?;
    rows.collect()
}

/// 改已落库事件的内容(D:已保存数据可编辑,同 `update_todo`/`update_student`
/// 的思路——存库后不该再改不动)。`tags` 按 `insert_event` 同款 JSON 序列化
/// 写入。`record_id`/`student_id`/`candidate_name` 不在这里改——绑定关系走
/// 候选关联/切班等既有命令,编辑只动事件自身的展示字段(摘要/标签/严重度/
/// 情感/发生时间)。
pub fn update_event(
    conn: &Connection,
    id: i64,
    summary: &str,
    severity: &str,
    sentiment: &str,
    tags: &[String],
    occurred_at: &str,
) -> Result<()> {
    let tags_json = serde_json::to_string(tags).unwrap_or_else(|_| "[]".into());
    conn.execute(
        "UPDATE events SET summary=?2, tags=?3, severity=?4, sentiment=?5, occurred_at=?6 WHERE id=?1",
        rusqlite::params![id, summary, tags_json, severity, sentiment, occurred_at],
    )?;
    Ok(())
}

fn row_to_event(r: &rusqlite::Row) -> Result<Event> {
    let tags_json: String = r.get(5)?;
    Ok(Event {
        id: r.get(0)?,
        record_id: r.get(1)?,
        student_id: r.get(2)?,
        candidate_name: r.get(3)?,
        summary: r.get(4)?,
        tags: serde_json::from_str(&tags_json).unwrap_or_default(),
        severity: r.get(6)?,
        sentiment: r.get(7)?,
        occurred_at: r.get(8)?,
    })
}

// ── todos ────────────────────────────────────────────────────────────────

pub fn insert_todo(conn: &Connection, t: &NewTodo) -> Result<i64> {
    conn.execute(
        "INSERT INTO todos(student_id, event_id, content, due_at, done, created_at)
         VALUES (?1, ?2, ?3, ?4, 0, datetime('now','localtime'))",
        rusqlite::params![t.student_id, t.event_id, t.content, t.due_at],
    )?;
    Ok(conn.last_insert_rowid())
}

pub fn set_todo_done(conn: &Connection, id: i64, done: bool) -> Result<()> {
    conn.execute(
        "UPDATE todos SET done=?2 WHERE id=?1",
        rusqlite::params![id, done as i64],
    )?;
    Ok(())
}

/// 改已落库待办的内容/截止日(D:确认页存库前可改,存库后一直改不了——
/// 真机反馈修复)。`done` 走 `set_todo_done`,不在本函数职责内。
pub fn update_todo(conn: &Connection, id: i64, content: &str, due_at: Option<&str>) -> Result<()> {
    conn.execute(
        "UPDATE todos SET content=?2, due_at=?3 WHERE id=?1",
        rusqlite::params![id, content, due_at],
    )?;
    Ok(())
}

pub fn list_todos_for_student(conn: &Connection, student_id: i64) -> Result<Vec<Todo>> {
    let mut stmt = conn.prepare(
        "SELECT id, student_id, event_id, content, due_at, done, created_at
         FROM todos WHERE student_id=?1 ORDER BY done, due_at",
    )?;
    let rows = stmt.query_map([student_id], row_to_todo)?;
    rows.collect()
}

pub fn list_open_todos(conn: &Connection) -> Result<Vec<Todo>> {
    let mut stmt = conn.prepare(
        "SELECT id, student_id, event_id, content, due_at, done, created_at
         FROM todos WHERE done=0 ORDER BY due_at",
    )?;
    let rows = stmt.query_map([], row_to_todo)?;
    rows.collect()
}

fn row_to_todo(r: &rusqlite::Row) -> Result<Todo> {
    Ok(Todo {
        id: r.get(0)?,
        student_id: r.get(1)?,
        event_id: r.get(2)?,
        content: r.get(3)?,
        due_at: r.get(4)?,
        done: r.get::<_, i64>(5)? != 0,
        created_at: r.get(6)?,
    })
}

/// 删单条事件 + 它名下的待办(**不可逆**,事务原子——右键菜单「删除事件」)。
/// `todos.event_id` 是 `ON DELETE SET NULL`(避免误删父行时连带清掉不
/// 相关的待办),但删事件是一次明确的"这条记录不要了",不能满足于把
/// `todos.event_id` 留成 NULL 孤儿(待办会脱离上下文、莫名其妙留在待办列表
/// 里)——同 `students::delete_student` 的理由,显式先删子行再删父行。
/// 二次确认弹窗在前端做。
pub fn delete_event(conn: &mut Connection, id: i64) -> Result<()> {
    let tx = conn.transaction()?;
    tx.execute("DELETE FROM todos WHERE event_id=?1", [id])?;
    tx.execute("DELETE FROM events WHERE id=?1", [id])?;
    tx.commit()
}

// ── candidates ─────────────────────────────────────────────────────────

pub fn insert_candidate(
    conn: &Connection,
    name: &str,
    class_id: Option<i64>,
    first_record_id: i64,
) -> Result<i64> {
    conn.execute(
        "INSERT INTO candidates(name, class_id, status, first_record_id)
         VALUES (?1, ?2, 'pending', ?3)",
        rusqlite::params![name, class_id, first_record_id],
    )?;
    Ok(conn.last_insert_rowid())
}

pub fn list_candidates_by_status(conn: &Connection, status: &str) -> Result<Vec<Candidate>> {
    let mut stmt = conn.prepare(
        "SELECT id, name, class_id, status, linked_student_id, first_record_id
         FROM candidates WHERE status=?1 ORDER BY id DESC",
    )?;
    let rows = stmt.query_map([status], |r| {
        Ok(Candidate {
            id: r.get(0)?,
            name: r.get(1)?,
            class_id: r.get(2)?,
            status: r.get(3)?,
            linked_student_id: r.get(4)?,
            first_record_id: r.get(5)?,
        })
    })?;
    rows.collect()
}

pub fn resolve_candidate(
    conn: &Connection,
    id: i64,
    status: &str,
    linked_student_id: Option<i64>,
) -> Result<()> {
    conn.execute(
        "UPDATE candidates SET status=?2, linked_student_id=?3 WHERE id=?1",
        rusqlite::params![id, status, linked_student_id],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use crate::store::records::*;
    use crate::store::{classes, open_in_memory, students};

    fn seed(conn: &rusqlite::Connection) -> (i64, i64) {
        let cid = classes::create_class(conn, "c", "").unwrap();
        let sid = students::create_student(conn, cid, "张浩", "").unwrap();
        (cid, sid)
    }

    #[test]
    fn raw_record_insert_status_and_query() {
        let conn = open_in_memory().unwrap();
        let (cid, _) = seed(&conn);
        let rid = insert_raw_record(
            &conn, Some(cid), SOURCE_VOICE, "今天张浩没交作业", None, "doubao", REC_PENDING,
        )
        .unwrap();
        assert_eq!(list_records_by_status(&conn, REC_PENDING).unwrap().len(), 1);
        set_record_status(&conn, rid, REC_INBOX).unwrap();
        assert!(list_records_by_status(&conn, REC_PENDING).unwrap().is_empty());
        assert_eq!(list_records_by_status(&conn, REC_INBOX).unwrap().len(), 1);
        assert_eq!(get_raw_record(&conn, rid).unwrap().unwrap().raw_text, "今天张浩没交作业");
    }

    #[test]
    fn event_tags_roundtrip_as_json() {
        let conn = open_in_memory().unwrap();
        let (cid, sid) = seed(&conn);
        let rid = insert_raw_record(&conn, Some(cid), SOURCE_TEXT, "r", None, "", REC_PENDING).unwrap();
        let eid = insert_event(&conn, &NewEvent {
            record_id: rid,
            student_id: Some(sid),
            candidate_name: None,
            summary: "未交作业".into(),
            tags: vec!["作业异常".into(), "家长反馈".into()],
            severity: "mid".into(),
            sentiment: "negative".into(),
            occurred_at: "2026-07-12".into(),
        })
        .unwrap();
        let evs = list_events_for_student(&conn, sid).unwrap();
        assert_eq!(evs.len(), 1);
        assert_eq!(evs[0].id, eid);
        assert_eq!(evs[0].tags, vec!["作业异常".to_string(), "家长反馈".to_string()]);
        assert_eq!(list_events_for_record(&conn, rid).unwrap().len(), 1);
    }

    #[test]
    fn todo_insert_and_done_toggle() {
        let conn = open_in_memory().unwrap();
        let (_, sid) = seed(&conn);
        let tid = insert_todo(&conn, &NewTodo {
            student_id: Some(sid),
            event_id: None,
            content: "课后跟进".into(),
            due_at: Some("2026-07-13".into()),
        })
        .unwrap();
        assert_eq!(list_open_todos(&conn).unwrap().len(), 1);
        set_todo_done(&conn, tid, true).unwrap();
        assert!(list_open_todos(&conn).unwrap().is_empty());
        assert_eq!(list_todos_for_student(&conn, sid).unwrap().len(), 1);
    }

    #[test]
    fn todo_update_changes_content_and_due_at() {
        // D:已保存待办的内容/截止日可编辑(真机反馈——确认页存库前能改,
        // 存库后改不了)。
        let conn = open_in_memory().unwrap();
        let (_, sid) = seed(&conn);
        let tid = insert_todo(&conn, &NewTodo {
            student_id: Some(sid),
            event_id: None,
            content: "旧内容".into(),
            due_at: Some("2026-07-13".into()),
        })
        .unwrap();
        update_todo(&conn, tid, "新内容", Some("2026-07-20")).unwrap();
        let t = list_todos_for_student(&conn, sid).unwrap().into_iter().find(|t| t.id == tid).unwrap();
        assert_eq!(t.content, "新内容");
        assert_eq!(t.due_at, Some("2026-07-20".to_string()));

        // 截止日也能清空为 None。
        update_todo(&conn, tid, "新内容", None).unwrap();
        let t = list_todos_for_student(&conn, sid).unwrap().into_iter().find(|t| t.id == tid).unwrap();
        assert_eq!(t.due_at, None);
    }

    #[test]
    fn update_event_changes_content_fields_but_not_binding() {
        // D:已保存事件可编辑(同 update_todo)。改摘要/标签/严重度/情感/发生
        // 时间;record_id/student_id 不受影响(update_event 不碰绑定关系)。
        let conn = open_in_memory().unwrap();
        let (cid, sid) = seed(&conn);
        let rid = insert_raw_record(&conn, Some(cid), SOURCE_TEXT, "r", None, "", REC_PENDING).unwrap();
        let eid = insert_event(&conn, &NewEvent {
            record_id: rid,
            student_id: Some(sid),
            candidate_name: None,
            summary: "旧摘要".into(),
            tags: vec!["旧标签".into()],
            severity: "low".into(),
            sentiment: "neutral".into(),
            occurred_at: "2026-07-01".into(),
        })
        .unwrap();

        update_event(
            &conn, eid, "新摘要", "high", "negative",
            &["新标签".into(), "作业异常".into()], "2026-07-13",
        )
        .unwrap();

        let ev = list_events_for_record(&conn, rid).unwrap().into_iter().find(|e| e.id == eid).unwrap();
        assert_eq!(ev.summary, "新摘要");
        assert_eq!(ev.severity, "high");
        assert_eq!(ev.sentiment, "negative");
        assert_eq!(ev.occurred_at, "2026-07-13");
        assert_eq!(ev.tags, vec!["新标签".to_string(), "作业异常".to_string()]);
        // 绑定关系原样保留。
        assert_eq!(ev.record_id, rid);
        assert_eq!(ev.student_id, Some(sid));
    }

    #[test]
    fn delete_event_removes_event_and_its_todos_but_not_other_events_or_todos() {
        // 右键菜单「删除事件」的后端契约:删这条事件连带它名下的待办,不
        // 影响同一学生/同一记录下的其它事件与待办。
        let conn = open_in_memory().unwrap();
        let (cid, sid) = seed(&conn);
        let rid = insert_raw_record(&conn, Some(cid), SOURCE_TEXT, "r", None, "", REC_PENDING).unwrap();
        let eid_target = insert_event(&conn, &NewEvent {
            record_id: rid, student_id: Some(sid), candidate_name: None,
            summary: "要删的事件".into(), tags: vec![], severity: "mid".into(),
            sentiment: "negative".into(), occurred_at: "2026-07-12".into(),
        })
        .unwrap();
        let eid_other = insert_event(&conn, &NewEvent {
            record_id: rid, student_id: Some(sid), candidate_name: None,
            summary: "别的事件".into(), tags: vec![], severity: "low".into(),
            sentiment: "neutral".into(), occurred_at: "2026-07-12".into(),
        })
        .unwrap();
        insert_todo(&conn, &NewTodo {
            student_id: Some(sid), event_id: Some(eid_target), content: "该随事件删掉".into(), due_at: None,
        })
        .unwrap();
        let other_todo = insert_todo(&conn, &NewTodo {
            student_id: Some(sid), event_id: Some(eid_other), content: "不该被删".into(), due_at: None,
        })
        .unwrap();

        let mut conn = conn;
        delete_event(&mut conn, eid_target).unwrap();

        // 目标事件没了,同记录的另一条事件还在。
        let remaining = list_events_for_record(&conn, rid).unwrap();
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0].id, eid_other);
        // 挂在目标事件下的待办随事件一并清掉,挂在别的事件下的待办不受影响。
        let todos = list_todos_for_student(&conn, sid).unwrap();
        assert_eq!(todos.len(), 1);
        assert_eq!(todos[0].id, other_todo);
    }

    #[test]
    fn candidate_insert_and_resolve() {
        let conn = open_in_memory().unwrap();
        let (cid, sid) = seed(&conn);
        let rid = insert_raw_record(&conn, Some(cid), SOURCE_TEXT, "r", None, "", REC_PENDING).unwrap();
        let candid = insert_candidate(&conn, "李明", Some(cid), rid).unwrap();
        assert_eq!(list_candidates_by_status(&conn, CAND_PENDING).unwrap().len(), 1);
        resolve_candidate(&conn, candid, CAND_LINKED, Some(sid)).unwrap();
        assert!(list_candidates_by_status(&conn, CAND_PENDING).unwrap().is_empty());
        let linked = list_candidates_by_status(&conn, CAND_LINKED).unwrap();
        assert_eq!(linked.len(), 1);
        // 读回 linked_student_id,防止 status/linked_student_id 参数错位的回归。
        assert_eq!(linked[0].id, candid);
        assert_eq!(linked[0].linked_student_id, Some(sid));
    }

    #[test]
    fn candidate_ignore_clears_link_and_leaves_pending() {
        let conn = open_in_memory().unwrap();
        let (cid, _) = seed(&conn);
        let rid = insert_raw_record(&conn, Some(cid), SOURCE_TEXT, "r", None, "", REC_PENDING).unwrap();
        let candid = insert_candidate(&conn, "无名氏", Some(cid), rid).unwrap();
        assert_eq!(list_candidates_by_status(&conn, CAND_PENDING).unwrap().len(), 1);

        resolve_candidate(&conn, candid, CAND_IGNORED, None).unwrap();

        let ignored = list_candidates_by_status(&conn, CAND_IGNORED).unwrap();
        assert_eq!(ignored.len(), 1);
        assert_eq!(ignored[0].id, candid);
        assert_eq!(ignored[0].status, CAND_IGNORED);
        assert_eq!(ignored[0].linked_student_id, None);
        assert!(list_candidates_by_status(&conn, CAND_PENDING).unwrap().is_empty());
    }

    #[test]
    fn cross_class_event_timeline_merges_by_global_student_id() {
        // 头号验证点:同一全局学生加入两个班后,两班各自
        // 记录里提到 ta 的事件要在同一条时间线上合并出现。
        let conn = open_in_memory().unwrap();
        let c1 = classes::create_class(&conn, "一班", "").unwrap();
        let c2 = classes::create_class(&conn, "二班", "").unwrap();
        let sid = students::create_student(&conn, c1, "王芳", "").unwrap();
        students::add_student_to_class(&conn, sid, c2).unwrap();

        let rid1 = insert_raw_record(&conn, Some(c1), SOURCE_TEXT, "一班记录", None, "", REC_PENDING).unwrap();
        let rid2 = insert_raw_record(&conn, Some(c2), SOURCE_TEXT, "二班记录", None, "", REC_PENDING).unwrap();

        insert_event(&conn, &NewEvent {
            record_id: rid1,
            student_id: Some(sid),
            candidate_name: None,
            summary: "一班事件".into(),
            tags: vec![],
            severity: "low".into(),
            sentiment: "neutral".into(),
            occurred_at: "2026-07-01".into(),
        })
        .unwrap();
        insert_event(&conn, &NewEvent {
            record_id: rid2,
            student_id: Some(sid),
            candidate_name: None,
            summary: "二班事件".into(),
            tags: vec![],
            severity: "low".into(),
            sentiment: "neutral".into(),
            occurred_at: "2026-07-05".into(),
        })
        .unwrap();

        let timeline = list_events_for_student(&conn, sid).unwrap();
        assert_eq!(timeline.len(), 2);
        // ORDER BY occurred_at DESC:较新的一班二班事件都合并出现,且顺序正确。
        assert_eq!(timeline[0].occurred_at, "2026-07-05");
        assert_eq!(timeline[0].summary, "二班事件");
        assert_eq!(timeline[1].occurred_at, "2026-07-01");
        assert_eq!(timeline[1].summary, "一班事件");
    }

    #[test]
    fn raw_record_confirmed_and_discarded_transitions() {
        let conn = open_in_memory().unwrap();
        let (cid, _) = seed(&conn);
        let rid_confirmed =
            insert_raw_record(&conn, Some(cid), SOURCE_TEXT, "确认这条", None, "", REC_PENDING).unwrap();
        let rid_discarded =
            insert_raw_record(&conn, Some(cid), SOURCE_TEXT, "丢弃这条", None, "", REC_PENDING).unwrap();
        assert_eq!(list_records_by_status(&conn, REC_PENDING).unwrap().len(), 2);

        set_record_status(&conn, rid_confirmed, REC_CONFIRMED).unwrap();
        set_record_status(&conn, rid_discarded, REC_DISCARDED).unwrap();

        assert_eq!(get_raw_record(&conn, rid_confirmed).unwrap().unwrap().status, REC_CONFIRMED);
        assert_eq!(get_raw_record(&conn, rid_discarded).unwrap().unwrap().status, REC_DISCARDED);

        assert!(list_records_by_status(&conn, REC_PENDING).unwrap().is_empty());
        let confirmed = list_records_by_status(&conn, REC_CONFIRMED).unwrap();
        assert_eq!(confirmed.len(), 1);
        assert_eq!(confirmed[0].id, rid_confirmed);
        let discarded = list_records_by_status(&conn, REC_DISCARDED).unwrap();
        assert_eq!(discarded.len(), 1);
        assert_eq!(discarded[0].id, rid_discarded);
    }

    #[test]
    fn list_unresolved_records_includes_inbox_and_pending_but_not_confirmed_or_discarded() {
        // 修「孤儿 pending」:重解析/确认中断后卡在 pending 的记录,原文未丢,
        // 待整理页要能兜底列出——不能只看 inbox。
        let conn = open_in_memory().unwrap();
        let (cid, _) = seed(&conn);
        let rid_inbox =
            insert_raw_record(&conn, Some(cid), SOURCE_TEXT, "解析失败", None, "", REC_INBOX).unwrap();
        let rid_pending =
            insert_raw_record(&conn, Some(cid), SOURCE_TEXT, "卡在确认中", None, "", REC_PENDING).unwrap();
        let rid_confirmed =
            insert_raw_record(&conn, Some(cid), SOURCE_TEXT, "已确认", None, "", REC_CONFIRMED).unwrap();
        let rid_discarded =
            insert_raw_record(&conn, Some(cid), SOURCE_TEXT, "已忽略", None, "", REC_DISCARDED).unwrap();

        let unresolved = list_unresolved_records(&conn).unwrap();
        let ids: Vec<i64> = unresolved.iter().map(|r| r.id).collect();
        assert_eq!(unresolved.len(), 2);
        assert!(ids.contains(&rid_inbox));
        assert!(ids.contains(&rid_pending));
        assert!(!ids.contains(&rid_confirmed));
        assert!(!ids.contains(&rid_discarded));

        // 状态字段随记录带出,供前端区分文案。
        let pending_row = unresolved.iter().find(|r| r.id == rid_pending).unwrap();
        assert_eq!(pending_row.status, REC_PENDING);
        let inbox_row = unresolved.iter().find(|r| r.id == rid_inbox).unwrap();
        assert_eq!(inbox_row.status, REC_INBOX);
    }
}
