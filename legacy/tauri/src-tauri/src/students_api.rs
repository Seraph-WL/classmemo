//! 学生管理命令层(班级/学生/档案)。薄命令 + 一个可测的 `load_profile`。

use crate::store::{aliases, classes, records, students, Alias, Event, RawRecord, Student, Todo};
use rusqlite::Connection;
use serde::Serialize;
use std::collections::HashSet;
use tauri::Manager;

#[derive(Debug, Serialize)]
pub struct StudentProfileDto {
    pub student: Student,
    /// 该生所属的全部班级(多对多)。
    pub classes: Vec<crate::store::Class>,
    pub aliases: Vec<Alias>,
    /// 跨该生所有班级合并的时间线。
    pub events: Vec<Event>,
    pub todos: Vec<Todo>,
    pub records: Vec<RawRecord>,
    /// record_id → 班级名,时间线每行据此打「班级标签」(跨班合并)。
    pub record_class_names: std::collections::HashMap<i64, String>,
    /// 该生已存的 AI 学情小结正文(持久化;空串=从未生成)。
    pub summary_text: String,
    /// 学情小结的生成时刻(本地 ISO;空串=从未生成)。档案页据此显示
    /// 「更新于 X」。
    pub summary_at: String,
    /// 派生「需留意」信号(拆分自"重点关注",让单看学生也知道为何会被
    /// 今日页浮现)。与 dashboard 自动死规则同口径(过期未完成待办数 / 近 14 天
    /// 负面数 / 近 14 天是否有高严重度),但作用域是这一名学生。前端据此在档案
    /// 页顶部显示一条派生提示,不改学生的手动 `focused` 状态。
    pub overdue_count: i64,
    pub neg_14d: i64,
    pub high_14d: bool,
}

/// 聚合学生档案(标签/别名 + 时间线 + 待办 + 原始记录)。纯函数,可测。
/// 时间线合并该生**所有班级**的事件,每行按来源记录的班级打标签。
pub fn load_profile(conn: &Connection, id: i64) -> rusqlite::Result<Option<StudentProfileDto>> {
    let Some(student) = students::get_student(conn, id)? else {
        return Ok(None);
    };
    let classes = students::list_student_classes(conn, id)?;
    let records = records::list_records_for_student(conn, id)?;
    // 每条原始记录的班级名(时间线跨班合并时,每行按其来源记录的班级打标签)。
    let mut record_class_names = std::collections::HashMap::new();
    for r in &records {
        if let Some(cid) = r.class_id {
            if let Some(c) = classes::get_class(conn, cid)? {
                record_class_names.insert(r.id, c.name);
            }
        }
    }
    let (summary_text, summary_at) = students::get_student_summary(conn, id)?;

    // 派生「需留意」信号,与 dashboard 自动死规则同口径、作用域到本生:
    // ① 过期未完成待办数(due_at 兼容仅日期/带时间,同 compute_today_overview);
    // ② 近 14 天负面数;③ 近 14 天是否有高严重度。SUM/MAX 在零行时返回 NULL,
    // 用 Option 兜底 0。
    let overdue_count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM todos
         WHERE done=0 AND student_id=?1 AND due_at IS NOT NULL
           AND (CASE WHEN length(due_at)<=10 THEN due_at || ' 23:59' ELSE due_at END)
               < strftime('%Y-%m-%d %H:%M','now','localtime')",
        [id],
        |r| r.get(0),
    )?;
    let (neg_14d, high_i): (i64, i64) = conn.query_row(
        "SELECT SUM(CASE WHEN sentiment='negative' THEN 1 ELSE 0 END),
                MAX(CASE WHEN severity='high' THEN 1 ELSE 0 END)
         FROM events
         WHERE student_id=?1 AND occurred_at >= date('now','-14 day','localtime')",
        [id],
        |r| Ok((r.get::<_, Option<i64>>(0)?.unwrap_or(0), r.get::<_, Option<i64>>(1)?.unwrap_or(0))),
    )?;

    Ok(Some(StudentProfileDto {
        classes,
        aliases: aliases::list_aliases(conn, id)?,
        events: records::list_events_for_student(conn, id)?,
        todos: records::list_todos_for_student(conn, id)?,
        record_class_names,
        records,
        student,
        summary_text,
        summary_at,
        overdue_count,
        neg_14d,
        high_14d: high_i != 0,
    }))
}

fn lock(app: &tauri::AppHandle) -> tauri::State<'_, crate::store::Db> {
    app.state::<crate::store::Db>()
}

#[derive(Debug, Serialize)]
pub struct ImportResult {
    pub added: usize,
    pub skipped: usize,
}

/// 解析整列粘贴:按行切,多列(TSV)取第一列,trim,去空行,去重保序。
pub fn parse_roster_paste(text: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for line in text.lines() {
        let first = line.split('\t').next().unwrap_or("").trim();
        if first.is_empty() {
            continue;
        }
        if !out.iter().any(|n| n == first) {
            out.push(first.to_string());
        }
    }
    out
}

/// 批量建档:已在该班同名的跳过(可安全重复粘贴),其余事务化插入(自动拼音)。
pub fn import_names(conn: &mut Connection, class_id: i64, names: &[String]) -> rusqlite::Result<ImportResult> {
    let existing: HashSet<String> = students::list_students(conn, Some(class_id), None)?
        .into_iter()
        .map(|s| s.name)
        .collect();
    let tx = conn.transaction()?;
    let mut added = 0;
    let mut skipped = 0;
    for name in names {
        if existing.contains(name) {
            skipped += 1;
            continue;
        }
        students::create_student(&tx, class_id, name, "")?;
        added += 1;
    }
    tx.commit()?;
    Ok(ImportResult { added, skipped })
}

#[tauri::command]
pub fn import_roster(app: tauri::AppHandle, class_id: i64, text: String) -> Result<ImportResult, String> {
    let names = parse_roster_paste(&text);
    if names.is_empty() {
        return Err("没有解析到任何姓名".into());
    }
    let db = lock(&app);
    let mut conn = db.0.lock().unwrap();
    import_names(&mut conn, class_id, &names).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn list_students(app: tauri::AppHandle, class_id: Option<i64>, query: Option<String>) -> Result<Vec<Student>, String> {
    let db = lock(&app);
    let conn = db.0.lock().unwrap();
    students::list_students(&conn, class_id, query.as_deref()).map_err(|e| e.to_string())
}

/// 学生 + 其别名(学生页用):`class_id` 给定则只列该班成员(走成员
/// JOIN),缺省(`None`)列全库(跨班——学生页跨班列表天然贴合
/// 全局模型)。
#[derive(Debug, Serialize)]
pub struct StudentWithAliases {
    pub student: Student,
    pub aliases: Vec<String>,
}

#[tauri::command]
pub fn list_students_with_aliases(app: tauri::AppHandle, class_id: Option<i64>) -> Result<Vec<StudentWithAliases>, String> {
    let db = lock(&app);
    let conn = db.0.lock().unwrap();
    let list = students::list_students(&conn, class_id, None).map_err(|e| e.to_string())?;
    let mut out = Vec::with_capacity(list.len());
    for s in list {
        let al = aliases::list_aliases(&conn, s.id)
            .map_err(|e| e.to_string())?
            .into_iter()
            .map(|a| a.alias)
            .collect();
        out.push(StudentWithAliases { student: s, aliases: al });
    }
    Ok(out)
}

#[tauri::command]
pub fn update_student(app: tauri::AppHandle, id: i64, name: String, note: String) -> Result<(), String> {
    let db = lock(&app);
    let conn = db.0.lock().unwrap();
    students::update_student(&conn, id, name.trim(), &note).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn set_student_focused(app: tauri::AppHandle, id: i64, focused: bool) -> Result<(), String> {
    let db = lock(&app);
    let conn = db.0.lock().unwrap();
    students::set_student_focused(&conn, id, focused).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn add_alias(app: tauri::AppHandle, student_id: i64, alias: String, kind: String) -> Result<i64, String> {
    let db = lock(&app);
    let conn = db.0.lock().unwrap();
    aliases::add_alias(&conn, student_id, alias.trim(), &kind).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_alias(app: tauri::AppHandle, id: i64) -> Result<(), String> {
    let db = lock(&app);
    let conn = db.0.lock().unwrap();
    aliases::delete_alias(&conn, id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_student_profile(app: tauri::AppHandle, id: i64) -> Result<StudentProfileDto, String> {
    let db = lock(&app);
    let conn = db.0.lock().unwrap();
    load_profile(&conn, id).map_err(|e| e.to_string())?.ok_or_else(|| "学生不存在".into())
}

#[tauri::command]
pub fn update_class(app: tauri::AppHandle, id: i64, name: String, note: String) -> Result<(), String> {
    let db = lock(&app);
    let conn = db.0.lock().unwrap();
    classes::update_class(&conn, id, name.trim(), &note).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn archive_class(app: tauri::AppHandle, id: i64, archived: bool) -> Result<(), String> {
    let db = lock(&app);
    let conn = db.0.lock().unwrap();
    classes::set_class_archived(&conn, id, archived).map_err(|e| e.to_string())
}

/// 把已有学生加入某班(档案页手动「加入班级」= 跨班关联)。
#[tauri::command]
pub fn add_student_to_class(app: tauri::AppHandle, student_id: i64, class_id: i64) -> Result<(), String> {
    let db = lock(&app);
    let conn = db.0.lock().unwrap();
    students::add_student_to_class(&conn, student_id, class_id).map_err(|e| e.to_string())
}

/// 把学生移出某班(不删学生,其它班关系与全局档案保留)。
#[tauri::command]
pub fn remove_student_from_class(app: tauri::AppHandle, student_id: i64, class_id: i64) -> Result<(), String> {
    let db = lock(&app);
    let conn = db.0.lock().unwrap();
    students::remove_student_from_class(&conn, student_id, class_id).map_err(|e| e.to_string())
}

/// 删全局学生 + 名下所有数据(右键菜单「删除学生」,**不可逆**——二次确认
/// 弹窗在前端做,本命令只管删干净)。级联/事务原子见 `students::delete_student`。
#[tauri::command]
pub fn delete_student(app: tauri::AppHandle, id: i64) -> Result<(), String> {
    let db = lock(&app);
    let mut conn = db.0.lock().unwrap();
    students::delete_student(&mut conn, id).map_err(|e| e.to_string())?;
    log::info!("[classmemo] delete_student 完成(student={id})");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::{aliases, classes, open_in_memory, records, students};

    // 档案页派生「需留意」信号(过期待办数 / 近14天负面数 / 近14天是否
    // 有高严重度)与今日页自动死规则同口径。这条测试给 load_profile 那三段 SQL
    // 兜底——它们是对 dashboard::compute_today_overview 的"复制改 scope",逐字一致
    // 靠人工保证,这里坐实一次行为,防止将来一侧改口径而另一侧静默漂移。
    #[test]
    fn load_profile_reports_derived_focus_signals() {
        let conn = open_in_memory().unwrap();
        let cid = classes::create_class(&conn, "三1班", "").unwrap();
        let sid = students::create_student(&conn, cid, "张浩", "").unwrap();
        let today: String = conn
            .query_row("SELECT date('now','localtime')", [], |r| r.get(0))
            .unwrap();
        let rid = records::insert_raw_record(
            &conn, Some(cid), records::SOURCE_TEXT, "r", None, "", records::REC_CONFIRMED,
        )
        .unwrap();
        // 近 14 天:两条负面(其一 high)。
        for (sev, sent) in [("mid", "negative"), ("high", "negative")] {
            records::insert_event(
                &conn,
                &records::NewEvent {
                    record_id: rid,
                    student_id: Some(sid),
                    candidate_name: None,
                    summary: "s".into(),
                    tags: vec![],
                    severity: sev.into(),
                    sentiment: sent.into(),
                    occurred_at: today.clone(),
                },
            )
            .unwrap();
        }
        // 一条过期未完成待办(仅日期 → 当天 23:59 前不算过期,2000 年必过期)。
        records::insert_todo(
            &conn,
            &records::NewTodo {
                student_id: Some(sid),
                event_id: None,
                content: "补作业".into(),
                due_at: Some("2000-01-01".into()),
            },
        )
        .unwrap();

        let dto = load_profile(&conn, sid).unwrap().unwrap();
        assert_eq!(dto.overdue_count, 1);
        assert_eq!(dto.neg_14d, 2);
        assert!(dto.high_14d);

        // 无任何信号的学生:三项归零(SUM/MAX 零行 NULL → 兜底 0)。
        let sid2 = students::create_student(&conn, cid, "李四", "").unwrap();
        let dto2 = load_profile(&conn, sid2).unwrap().unwrap();
        assert_eq!(dto2.overdue_count, 0);
        assert_eq!(dto2.neg_14d, 0);
        assert!(!dto2.high_14d);
    }

    #[test]
    fn load_profile_aggregates_everything() {
        let conn = open_in_memory().unwrap();
        let cid = classes::create_class(&conn, "三2班", "").unwrap();
        let sid = students::create_student(&conn, cid, "张浩", "").unwrap();
        aliases::add_alias(&conn, sid, "小浩", crate::store::ALIAS_NICKNAME).unwrap();
        let rid = records::insert_raw_record(&conn, Some(cid), "voice", "原话", None, "doubao", "confirmed").unwrap();
        let eid = records::insert_event(&conn, &records::NewEvent {
            record_id: rid, student_id: Some(sid), candidate_name: None,
            summary: "未交作业".into(), tags: vec![], severity: "mid".into(),
            sentiment: "negative".into(), occurred_at: "2026-07-12".into(),
        }).unwrap();
        records::insert_todo(&conn, &records::NewTodo { student_id: Some(sid), event_id: Some(eid), content: "跟进".into(), due_at: None }).unwrap();

        let p = load_profile(&conn, sid).unwrap().unwrap();
        assert_eq!(p.student.name, "张浩");
        assert_eq!(p.classes.len(), 1);
        assert_eq!(p.classes[0].name, "三2班");
        assert_eq!(p.aliases.len(), 1);
        assert_eq!(p.events.len(), 1);
        assert_eq!(p.todos.len(), 1);
        assert_eq!(p.records.len(), 1);
        // 时间线每行的班级标签来自其来源记录的班级(跨班合并)。
        assert_eq!(p.record_class_names.get(&rid).map(String::as_str), Some("三2班"));
        assert!(load_profile(&conn, 999).unwrap().is_none());
    }

    #[test]
    fn load_profile_merges_timeline_across_classes_with_per_row_class_labels() {
        // 头号验证点:该生跨两班的事件要在同一份档案时间线上
        // 合并出现,且 record_class_names 按各自来源记录标出正确的班级名
        // (不是笼统的单一 class_name)。
        let conn = open_in_memory().unwrap();
        let c1 = classes::create_class(&conn, "一班", "").unwrap();
        let c2 = classes::create_class(&conn, "二班", "").unwrap();
        let sid = students::create_student(&conn, c1, "王芳", "").unwrap();
        students::add_student_to_class(&conn, sid, c2).unwrap();

        let rid1 = records::insert_raw_record(&conn, Some(c1), "text", "一班记录", None, "", "confirmed").unwrap();
        let rid2 = records::insert_raw_record(&conn, Some(c2), "text", "二班记录", None, "", "confirmed").unwrap();
        records::insert_event(&conn, &records::NewEvent {
            record_id: rid1, student_id: Some(sid), candidate_name: None,
            summary: "一班事件".into(), tags: vec![], severity: "low".into(),
            sentiment: "neutral".into(), occurred_at: "2026-07-01".into(),
        }).unwrap();
        records::insert_event(&conn, &records::NewEvent {
            record_id: rid2, student_id: Some(sid), candidate_name: None,
            summary: "二班事件".into(), tags: vec![], severity: "low".into(),
            sentiment: "neutral".into(), occurred_at: "2026-07-05".into(),
        }).unwrap();

        let p = load_profile(&conn, sid).unwrap().unwrap();
        assert_eq!(p.classes.len(), 2);
        assert_eq!(p.events.len(), 2, "两班事件应合并在同一份档案时间线上");
        assert_eq!(p.records.len(), 2);
        assert_eq!(p.record_class_names.get(&rid1).map(String::as_str), Some("一班"));
        assert_eq!(p.record_class_names.get(&rid2).map(String::as_str), Some("二班"));
    }

    #[test]
    fn parse_roster_paste_handles_lines_tabs_dedup_and_blanks() {
        // Excel 整列粘贴:按行切,多列取第一列,去空行,去重保序。
        let text = "张浩\n王一诺\t三2班\n\n李明\n张浩\r\n  赵六  ";
        assert_eq!(
            parse_roster_paste(text),
            vec!["张浩".to_string(), "王一诺".into(), "李明".into(), "赵六".into()]
        );
        assert!(parse_roster_paste("   \n\t\n").is_empty());
    }

    #[test]
    fn import_names_adds_new_and_skips_existing() {
        let mut conn = open_in_memory().unwrap();
        let cid = classes::create_class(&conn, "三2班", "").unwrap();
        students::create_student(&conn, cid, "张浩", "").unwrap(); // 已存在
        let r = import_names(&mut conn, cid, &["张浩".into(), "王一诺".into(), "李明".into()]).unwrap();
        assert_eq!(r.added, 2);
        assert_eq!(r.skipped, 1);
        assert_eq!(students::list_students(&conn, Some(cid), None).unwrap().len(), 3);
    }
}
