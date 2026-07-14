//! students 表 CRUD。建档时用 [`crate::store::pinyin_of`] 自动写拼音。

use rusqlite::{Connection, OptionalExtension, Result};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Student {
    pub id: i64,
    pub name: String,
    pub pinyin: String,
    pub note: String,
    pub focused: bool,
    pub focused_at: Option<String>,
    pub created_at: String,
}

/// 建档 = 建全局学生 + 写一条 student_classes 成员行。同名不去重:
/// 不同班的两个「张三」是两条独立全局记录(跨班身份合并是后续手动动作)。
pub fn create_student(conn: &Connection, class_id: i64, name: &str, note: &str) -> Result<i64> {
    let py = crate::store::pinyin_of(name);
    conn.execute(
        "INSERT INTO students(name, pinyin, note, focused, created_at)
         VALUES (?1, ?2, ?3, 0, datetime('now','localtime'))",
        rusqlite::params![name, py, note],
    )?;
    let id = conn.last_insert_rowid();
    add_student_to_class(conn, id, class_id)?;
    Ok(id)
}

/// 把已有全局学生加入某班(幂等)。跨班「加入班级 / 关联」手动动作的落点。
pub fn add_student_to_class(conn: &Connection, student_id: i64, class_id: i64) -> Result<()> {
    conn.execute(
        "INSERT OR IGNORE INTO student_classes(student_id, class_id, created_at)
         VALUES (?1, ?2, datetime('now','localtime'))",
        rusqlite::params![student_id, class_id],
    )?;
    Ok(())
}

/// 把学生移出某班(不删学生本身,其它班成员关系与全局档案保留)。
pub fn remove_student_from_class(conn: &Connection, student_id: i64, class_id: i64) -> Result<()> {
    conn.execute(
        "DELETE FROM student_classes WHERE student_id=?1 AND class_id=?2",
        rusqlite::params![student_id, class_id],
    )?;
    Ok(())
}

/// 列出某学生所属的全部班级(档案页头部 + 跨班展示)。
pub fn list_student_classes(conn: &Connection, student_id: i64) -> Result<Vec<crate::store::Class>> {
    let mut stmt = conn.prepare(
        "SELECT c.id, c.name, c.note, c.archived, c.created_at
         FROM classes c JOIN student_classes sc ON sc.class_id = c.id
         WHERE sc.student_id = ?1 ORDER BY c.id",
    )?;
    let rows = stmt.query_map([student_id], |r| {
        Ok(crate::store::Class {
            id: r.get(0)?,
            name: r.get(1)?,
            note: r.get(2)?,
            archived: r.get::<_, i64>(3)? != 0,
            created_at: r.get(4)?,
        })
    })?;
    rows.collect()
}

/// 按班级(可选,走 student_classes JOIN 取成员)+ 姓名/拼音 LIKE(可选)过滤。
/// class_id=None 时列全库学生(跨班)。别名匹配放命令层/前端
/// (学生页把整份名单拉下来做即时筛选,见 `lib/pinyinFilter.ts`)。
pub fn list_students(
    conn: &Connection,
    class_id: Option<i64>,
    query: Option<&str>,
) -> Result<Vec<Student>> {
    let mut sql = String::from(if class_id.is_some() {
        "SELECT s.id, s.name, s.pinyin, s.note, s.focused, s.focused_at, s.created_at
         FROM students s JOIN student_classes sc ON sc.student_id = s.id WHERE 1=1"
    } else {
        "SELECT s.id, s.name, s.pinyin, s.note, s.focused, s.focused_at, s.created_at
         FROM students s WHERE 1=1"
    });
    let mut params: Vec<Box<dyn rusqlite::ToSql>> = Vec::new();
    if let Some(cid) = class_id {
        sql.push_str(" AND sc.class_id = ?");
        params.push(Box::new(cid));
    }
    if let Some(q) = query {
        let like = format!("%{}%", q.trim());
        sql.push_str(" AND (s.name LIKE ? OR s.pinyin LIKE ?)");
        params.push(Box::new(like.clone()));
        params.push(Box::new(like));
    }
    sql.push_str(" ORDER BY s.pinyin, s.id");
    let mut stmt = conn.prepare(&sql)?;
    let refs: Vec<&dyn rusqlite::ToSql> = params.iter().map(|b| b.as_ref()).collect();
    let rows = stmt.query_map(refs.as_slice(), row_to_student)?;
    rows.collect()
}

pub fn get_student(conn: &Connection, id: i64) -> Result<Option<Student>> {
    conn.query_row(
        "SELECT id, name, pinyin, note, focused, focused_at, created_at
         FROM students WHERE id=?1",
        [id],
        row_to_student,
    )
    .optional()
}

/// 改名时同步重算拼音(保持 pinyin 与 name 一致)。
pub fn update_student(conn: &Connection, id: i64, name: &str, note: &str) -> Result<()> {
    let py = crate::store::pinyin_of(name);
    conn.execute(
        "UPDATE students SET name=?2, pinyin=?3, note=?4 WHERE id=?1",
        rusqlite::params![id, name, py, note],
    )?;
    Ok(())
}

pub fn set_student_focused(conn: &Connection, id: i64, focused: bool) -> Result<()> {
    if focused {
        conn.execute(
            "UPDATE students SET focused=1, focused_at=datetime('now','localtime') WHERE id=?1",
            [id],
        )?;
    } else {
        conn.execute("UPDATE students SET focused=0, focused_at=NULL WHERE id=?1", [id])?;
    }
    Ok(())
}

/// 存该生最新一次的 AI「学情小结」+ 生成时刻(小结持久化,真机
/// 反馈「点一次生成一次、切走就没了」)。只写 v2 迁移新增的两列,不碰
/// `Student` 结构与既有 SELECT——读取走 [`get_student_summary`],由档案聚合
/// (`students_api::load_profile`)单独查出后放进 DTO 顶层字段。
pub fn save_student_summary(conn: &Connection, id: i64, text: &str) -> Result<()> {
    conn.execute(
        "UPDATE students SET summary_text=?2, summary_at=datetime('now','localtime') WHERE id=?1",
        rusqlite::params![id, text],
    )?;
    Ok(())
}

/// 读该生已存的学情小结 `(summary_text, summary_at)`。均为空串表示从未生成
/// (v2 迁移给老库既有行补的默认值)。学生不存在时返回两空串(调用方
/// `load_profile` 已先校验学生存在)。
pub fn get_student_summary(conn: &Connection, id: i64) -> Result<(String, String)> {
    conn.query_row(
        "SELECT summary_text, summary_at FROM students WHERE id=?1",
        [id],
        |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
    )
    .optional()
    .map(|o| o.unwrap_or_default())
}

/// 删全局学生 + 名下所有数据(**不可逆**,事务原子——右键菜单「删除学生」)。
/// 外键语义下 student_classes/aliases 是 `ON DELETE CASCADE`,但
/// events/todos/candidates.linked_student_id 是 `ON DELETE SET NULL`(那套
/// 取舍是为了"删父行不误删候选/未匹配数据");删学生是一次明确的"清空这
/// 个人的一切",不能满足于把 events.student_id/todos.student_id 留成 NULL
/// 孤儿(那样它们会留在库里、且不再挂在任何人名下,今日页/搜索等处平白
/// 多出查无此人的残留)。本函数在一个事务里显式处理**全部**指向该学生的
/// 外键引用,顺序保证不撞 FK(先子行、后父行):
/// 1. 该生名下的 todos(含仅通过 `event_id` 挂在其事件下、但自身
///    `student_id` 为 NULL 的待办——今天的写入路径不会产生这种记录,这里
///    防御性地一并处理,避免将来写法变化时漏删);
/// 2. 该生名下的 events;
/// 3. aliases 与 student_classes 成员行(FK 本身已是 CASCADE,这里显式删
///    是为了不依赖 SQLite 的内部执行顺序、且这份函数本身自解释、不必读
///    schema 才知道会删哪些表);
/// 4. candidates 里 `linked_student_id = id` 的引用——不满足于置空(那样会
///    留下 `status='linked'` 但 `linked_student_id=NULL` 的脏状态),改回
///    `pending` 让老师之后能重新关联到别的学生;
/// 5. 最后删 students 行本身。
///
/// 二次确认弹窗在前端做——本函数只负责"删得干净、删得对"。
pub fn delete_student(conn: &mut Connection, id: i64) -> Result<()> {
    let tx = conn.transaction()?;
    tx.execute(
        "DELETE FROM todos WHERE student_id=?1
           OR event_id IN (SELECT id FROM events WHERE student_id=?1)",
        [id],
    )?;
    tx.execute("DELETE FROM events WHERE student_id=?1", [id])?;
    tx.execute("DELETE FROM aliases WHERE student_id=?1", [id])?;
    tx.execute("DELETE FROM student_classes WHERE student_id=?1", [id])?;
    tx.execute(
        "UPDATE candidates SET status='pending', linked_student_id=NULL WHERE linked_student_id=?1",
        [id],
    )?;
    tx.execute("DELETE FROM students WHERE id=?1", [id])?;
    tx.commit()
}

/// 批量按 id 取学生,返回 `id → Student` 映射(替代今日页 dashboard
/// 循环里逐个 `get_student` 的 N+1,一次 `IN (...)` 查询取回,调用方按原有顺序
/// 查表保序)。空输入不发查询、返回空 map;缺失的 id 不出现在 map 里(调用方
/// 自行跳过)。
pub fn get_students_by_ids(
    conn: &Connection,
    ids: &[i64],
) -> Result<std::collections::HashMap<i64, Student>> {
    if ids.is_empty() {
        return Ok(std::collections::HashMap::new());
    }
    let placeholders = vec!["?"; ids.len()].join(",");
    let sql = format!(
        "SELECT id, name, pinyin, note, focused, focused_at, created_at
         FROM students WHERE id IN ({placeholders})"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(rusqlite::params_from_iter(ids.iter()), row_to_student)?;
    let mut map = std::collections::HashMap::with_capacity(ids.len());
    for r in rows {
        let s = r?;
        map.insert(s.id, s);
    }
    Ok(map)
}

fn row_to_student(r: &rusqlite::Row) -> Result<Student> {
    Ok(Student {
        id: r.get(0)?,
        name: r.get(1)?,
        pinyin: r.get(2)?,
        note: r.get(3)?,
        focused: r.get::<_, i64>(4)? != 0,
        focused_at: r.get(5)?,
        created_at: r.get(6)?,
    })
}

#[cfg(test)]
mod tests {
    use crate::store::{aliases, classes, open_in_memory, records, students};

    #[test]
    fn create_student_autofills_pinyin_and_adds_membership() {
        let conn = open_in_memory().unwrap();
        let cid = classes::create_class(&conn, "三年级英语2班", "").unwrap();
        let sid = students::create_student(&conn, cid, "张浩", "备注").unwrap();
        let s = students::get_student(&conn, sid).unwrap().unwrap();
        assert_eq!(s.name, "张浩");
        assert_eq!(s.pinyin, "zhanghao"); // 建档自动拼音
        assert!(!s.focused);
        assert!(s.focused_at.is_none());
        // 建档同时写入 student_classes 成员行。
        let classes = students::list_student_classes(&conn, sid).unwrap();
        assert_eq!(classes.len(), 1);
        assert_eq!(classes[0].id, cid);
    }

    #[test]
    fn student_summary_defaults_empty_then_roundtrips() {
        // 新建学生小结默认两空串(v2 迁移的列默认值);save 后读回
        // 正文 + 非空生成时刻。
        let conn = open_in_memory().unwrap();
        let cid = classes::create_class(&conn, "c", "").unwrap();
        let sid = students::create_student(&conn, cid, "张浩", "").unwrap();
        let (text0, at0) = students::get_student_summary(&conn, sid).unwrap();
        assert_eq!(text0, "");
        assert_eq!(at0, "");
        students::save_student_summary(&conn, sid, "亮点突出,建议多点名互动。").unwrap();
        let (text1, at1) = students::get_student_summary(&conn, sid).unwrap();
        assert_eq!(text1, "亮点突出,建议多点名互动。");
        assert!(!at1.is_empty(), "存过应带生成时刻");
    }

    #[test]
    fn student_can_join_and_leave_multiple_classes() {
        let conn = open_in_memory().unwrap();
        let c1 = classes::create_class(&conn, "三2班", "").unwrap();
        let c2 = classes::create_class(&conn, "三1班", "").unwrap();
        let sid = students::create_student(&conn, c1, "张浩", "").unwrap();
        students::add_student_to_class(&conn, sid, c2).unwrap();
        assert_eq!(students::list_student_classes(&conn, sid).unwrap().len(), 2);
        // 两个班的成员名单都含这名学生(同一条全局记录)。
        assert!(students::list_students(&conn, Some(c1), None).unwrap().iter().any(|s| s.id == sid));
        assert!(students::list_students(&conn, Some(c2), None).unwrap().iter().any(|s| s.id == sid));
        students::remove_student_from_class(&conn, sid, c2).unwrap();
        assert_eq!(students::list_student_classes(&conn, sid).unwrap().len(), 1);
    }

    #[test]
    fn set_focused_toggles_and_stamps() {
        let conn = open_in_memory().unwrap();
        let cid = classes::create_class(&conn, "c", "").unwrap();
        let sid = students::create_student(&conn, cid, "王一诺", "").unwrap();
        students::set_student_focused(&conn, sid, true).unwrap();
        let s = students::get_student(&conn, sid).unwrap().unwrap();
        assert!(s.focused);
        assert!(s.focused_at.is_some()); // 标记时打时间戳
        students::set_student_focused(&conn, sid, false).unwrap();
        let s = students::get_student(&conn, sid).unwrap().unwrap();
        assert!(!s.focused);
        assert!(s.focused_at.is_none()); // 取消清时间戳
    }

    #[test]
    fn list_students_filters_by_class_and_query() {
        let conn = open_in_memory().unwrap();
        let c1 = classes::create_class(&conn, "c1", "").unwrap();
        let c2 = classes::create_class(&conn, "c2", "").unwrap();
        students::create_student(&conn, c1, "张浩", "").unwrap();
        students::create_student(&conn, c2, "李明", "").unwrap();
        assert_eq!(students::list_students(&conn, Some(c1), None).unwrap().len(), 1);
        assert_eq!(students::list_students(&conn, None, None).unwrap().len(), 2);
        // 拼音 LIKE:输入 "zhang" 命中张浩。
        let hit = students::list_students(&conn, None, Some("zhang")).unwrap();
        assert_eq!(hit.len(), 1);
        assert_eq!(hit[0].name, "张浩");
    }

    #[test]
    fn delete_class_cascades_membership_but_keeps_global_student() {
        // foreign_keys=ON 验证:删班级级联清 student_classes 成员行,但全局学生保留
        // (跨班档案不因某班解散而消失)。
        let conn = open_in_memory().unwrap();
        let cid = classes::create_class(&conn, "待删班", "").unwrap();
        let sid = students::create_student(&conn, cid, "张浩", "").unwrap();
        assert_eq!(students::list_student_classes(&conn, sid).unwrap().len(), 1);
        // 无 hard-delete CRUD(只归档),用裸 SQL 删班级触发 CASCADE。
        conn.execute("DELETE FROM classes WHERE id=?1", [cid]).unwrap();
        assert!(students::list_student_classes(&conn, sid).unwrap().is_empty());
        // 全局学生仍在(get_student 命中)。
        assert!(students::get_student(&conn, sid).unwrap().is_some());
    }

    #[test]
    fn delete_student_cascades_membership_and_aliases() {
        // foreign_keys=ON 验证:删全局学生级联清成员行 + 别名。
        let conn = open_in_memory().unwrap();
        let cid = classes::create_class(&conn, "c", "").unwrap();
        let sid = students::create_student(&conn, cid, "王一诺", "").unwrap();
        aliases::add_alias(&conn, sid, "诺诺", crate::store::ALIAS_NICKNAME).unwrap();
        conn.execute("DELETE FROM students WHERE id=?1", [sid]).unwrap();
        let members: i64 = conn
            .query_row("SELECT COUNT(*) FROM student_classes WHERE student_id=?1", [sid], |r| r.get(0))
            .unwrap();
        assert_eq!(members, 0, "删学生应级联清成员行");
        assert!(aliases::list_aliases(&conn, sid).unwrap().is_empty(), "删学生应级联清别名");
    }

    #[test]
    fn update_student_and_class_recompute_and_persist() {
        // update_student 改名重算拼音;update_class 改名/备注落库。
        let conn = open_in_memory().unwrap();
        let cid = classes::create_class(&conn, "旧班名", "旧备注").unwrap();
        let sid = students::create_student(&conn, cid, "张浩", "旧").unwrap();
        students::update_student(&conn, sid, "李明", "新备注").unwrap();
        let s = students::get_student(&conn, sid).unwrap().unwrap();
        assert_eq!(s.name, "李明");
        assert_eq!(s.pinyin, "liming"); // 改名同步重算拼音
        assert_eq!(s.note, "新备注");
        classes::update_class(&conn, cid, "新班名", "新备注").unwrap();
        let c = classes::get_class(&conn, cid).unwrap().unwrap();
        assert_eq!(c.name, "新班名");
        assert_eq!(c.note, "新备注");
    }

    #[test]
    fn set_class_archived_hides_from_default_list() {
        // 归档班级默认不出现在 list_classes(false),include_archived=true 才可见。
        let conn = open_in_memory().unwrap();
        let cid = classes::create_class(&conn, "归档班", "").unwrap();
        classes::set_class_archived(&conn, cid, true).unwrap();
        assert!(classes::list_classes(&conn, false).unwrap().iter().all(|c| c.id != cid));
        assert!(classes::list_classes(&conn, true).unwrap().iter().any(|c| c.id == cid));
        assert!(classes::get_class(&conn, cid).unwrap().unwrap().archived);
    }

    #[test]
    fn add_student_to_class_is_idempotent() {
        // 重复入班不报错、不产生重复成员行(INSERT OR IGNORE + 复合主键)。
        let conn = open_in_memory().unwrap();
        let cid = classes::create_class(&conn, "c", "").unwrap();
        let sid = students::create_student(&conn, cid, "张浩", "").unwrap();
        students::add_student_to_class(&conn, sid, cid).unwrap();
        students::add_student_to_class(&conn, sid, cid).unwrap();
        assert_eq!(students::list_student_classes(&conn, sid).unwrap().len(), 1);
    }

    #[test]
    fn delete_student_removes_all_owned_data_and_resets_linked_candidate() {
        // 右键菜单「删除学生」的后端契约:建一个"最脏"的学生——有事件、有
        // (挂事件 + 不挂事件两种)待办、有别名、跨两个班的成员行、且被一个
        // 候选 linked——删除后全部清干净、无残留、且不因外键失败(foreign_keys
        // ON,漏处理任何一处引用都会在这里炸出来)。
        let mut conn = open_in_memory().unwrap();
        let c1 = classes::create_class(&conn, "一班", "").unwrap();
        let c2 = classes::create_class(&conn, "二班", "").unwrap();
        let sid = students::create_student(&conn, c1, "张浩", "").unwrap();
        students::add_student_to_class(&conn, sid, c2).unwrap(); // 跨班成员
        aliases::add_alias(&conn, sid, "小浩", crate::store::ALIAS_NICKNAME).unwrap();

        let rid = records::insert_raw_record(
            &conn, Some(c1), "text", "张浩没交作业", None, "", "confirmed",
        )
        .unwrap();
        let eid = records::insert_event(
            &conn,
            &records::NewEvent {
                record_id: rid,
                student_id: Some(sid),
                candidate_name: None,
                summary: "未交作业".into(),
                tags: vec!["作业异常".into()],
                severity: "mid".into(),
                sentiment: "negative".into(),
                occurred_at: "2026-07-12".into(),
            },
        )
        .unwrap();
        // 挂在事件下的待办 + 一条独立(临时加的、不挂事件)的待办。
        records::insert_todo(
            &conn,
            &records::NewTodo {
                student_id: Some(sid),
                event_id: Some(eid),
                content: "跟进作业".into(),
                due_at: None,
            },
        )
        .unwrap();
        records::insert_todo(
            &conn,
            &records::NewTodo {
                student_id: Some(sid),
                event_id: None,
                content: "临时待办".into(),
                due_at: None,
            },
        )
        .unwrap();

        // 一个已 link 到这个学生的候选(模拟历史关联)。
        let candid = records::insert_candidate(&conn, "张浩", Some(c1), rid).unwrap();
        records::resolve_candidate(&conn, candid, crate::store::CAND_LINKED, Some(sid)).unwrap();

        students::delete_student(&mut conn, sid).unwrap();

        // students 行没了。
        assert!(students::get_student(&conn, sid).unwrap().is_none());
        // student_classes / aliases 全清(两个班的成员行都要清)。
        assert!(students::list_student_classes(&conn, sid).unwrap().is_empty());
        assert!(aliases::list_aliases(&conn, sid).unwrap().is_empty());
        // events / todos 全清——是真删掉,不是留了 student_id=NULL 的孤儿。
        assert!(records::list_events_for_student(&conn, sid).unwrap().is_empty());
        assert!(records::list_todos_for_student(&conn, sid).unwrap().is_empty());
        assert_eq!(records::list_events_for_record(&conn, rid).unwrap().len(), 0);
        let orphan_todos: i64 = conn
            .query_row("SELECT COUNT(*) FROM todos WHERE event_id=?1", [eid], |r| r.get(0))
            .unwrap();
        assert_eq!(orphan_todos, 0, "挂在该生事件下的待办应随事件一并清掉");

        // candidates 引用被清空且状态回退为 pending,不留"linked 但
        // linked_student_id=NULL"的脏状态。
        let pending = records::list_candidates_by_status(&conn, crate::store::CAND_PENDING).unwrap();
        assert!(pending.iter().any(|c| c.id == candid && c.linked_student_id.is_none()));
        assert!(records::list_candidates_by_status(&conn, crate::store::CAND_LINKED)
            .unwrap()
            .is_empty());
    }

    #[test]
    fn aliases_add_list_delete() {
        let conn = open_in_memory().unwrap();
        let cid = classes::create_class(&conn, "c", "").unwrap();
        let sid = students::create_student(&conn, cid, "王一诺", "").unwrap();
        let aid = aliases::add_alias(&conn, sid, "一诺妈妈", crate::store::ALIAS_PARENT_TITLE).unwrap();
        aliases::add_alias(&conn, sid, "诺诺", crate::store::ALIAS_NICKNAME).unwrap();
        assert_eq!(aliases::list_aliases(&conn, sid).unwrap().len(), 2);
        aliases::delete_alias(&conn, aid).unwrap();
        assert_eq!(aliases::list_aliases(&conn, sid).unwrap().len(), 1);
    }
}
