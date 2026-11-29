//! 本地 SQLite 数据层。唯一一份连接由 [`Db`] 托管(单写者铁律),
//! 命令层锁住后调用本模块的纯 CRUD 函数(`fn(conn, ...)`,不碰 Tauri,便于
//! 用 `open_in_memory()` 单测)。

use rusqlite::Connection;
use std::path::Path;
use std::sync::Mutex;

pub mod aliases;
pub mod classes;
pub mod migrations;
pub mod pinyin;
pub mod records;
pub mod students;

pub use aliases::{Alias, ALIAS_NICKNAME, ALIAS_PARENT_TITLE};
pub use classes::Class;
pub use migrations::migrate;
pub use pinyin::pinyin_of;
pub use records::{
    Candidate, Event, NewEvent, NewTodo, RawRecord, Todo, CAND_IGNORED, CAND_LINKED, CAND_PENDING,
    REC_CONFIRMED, REC_DISCARDED, REC_INBOX, REC_PENDING, SOURCE_MANUAL, SOURCE_TEXT, SOURCE_VOICE,
};
pub use students::Student;

/// 托管状态:唯一 SQLite 连接。`app.manage(Db(Mutex::new(conn)))`,命令层
/// `state.0.lock()` 后调用 CRUD 函数。
pub struct Db(pub Mutex<Connection>);

/// 最新 schema 版本(= 迁移脚本条数)。
pub fn schema_version() -> i64 {
    migrations::MIGRATIONS.len() as i64
}

/// 打开磁盘库并迁到最新版。
pub fn open(path: &Path) -> rusqlite::Result<Connection> {
    let conn = Connection::open(path)?;
    init_pragmas(&conn)?;
    migrate(&conn)?;
    Ok(conn)
}

/// 打开内存库并迁到最新版(单测用)。
pub fn open_in_memory() -> rusqlite::Result<Connection> {
    let conn = Connection::open_in_memory()?;
    init_pragmas(&conn)?;
    migrate(&conn)?;
    Ok(conn)
}

/// 显式打开外键约束(默认关闭,需要显式开启才能生效)。
fn init_pragmas(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch("PRAGMA foreign_keys = ON;")?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrate_sets_user_version_to_latest() {
        let conn = open_in_memory().unwrap();
        let v: i64 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(v, schema_version());
    }

    #[test]
    fn migrate_is_idempotent() {
        // 已是最新版再跑一次:不报错、版本不变(重复跑幂等)。
        let conn = open_in_memory().unwrap();
        migrate(&conn).unwrap();
        let v: i64 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(v, schema_version());
    }

    #[test]
    fn v1_creates_all_eight_tables() {
        let conn = open_in_memory().unwrap();
        let mut stmt = conn
            .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
            .unwrap();
        let tables: Vec<String> = stmt
            .query_map([], |r| r.get::<_, String>(0))
            .unwrap()
            .filter_map(Result::ok)
            .collect();
        // 七表 + student_classes 关联表。
        for t in [
            "classes", "students", "student_classes", "aliases", "raw_records", "events", "todos",
            "candidates",
        ] {
            assert!(tables.contains(&t.to_string()), "缺表 {t}: {tables:?}");
        }
    }

    #[test]
    fn students_table_is_global_without_class_id() {
        // 学生全局唯一,students 不再有 class_id;班级归属挪到 student_classes。
        let conn = open_in_memory().unwrap();
        let mut stmt = conn.prepare("PRAGMA table_info(students)").unwrap();
        let cols: Vec<String> = stmt
            .query_map([], |r| r.get::<_, String>(1))
            .unwrap()
            .filter_map(Result::ok)
            .collect();
        for c in ["name", "pinyin", "focused", "focused_at", "created_at"] {
            assert!(cols.contains(&c.to_string()), "students 缺列 {c}: {cols:?}");
        }
        assert!(!cols.contains(&"class_id".to_string()), "students 不应再有 class_id: {cols:?}");
    }

    #[test]
    fn student_classes_join_table_has_membership_columns() {
        let conn = open_in_memory().unwrap();
        let mut stmt = conn.prepare("PRAGMA table_info(student_classes)").unwrap();
        let cols: Vec<String> = stmt
            .query_map([], |r| r.get::<_, String>(1))
            .unwrap()
            .filter_map(Result::ok)
            .collect();
        for c in ["student_id", "class_id", "created_at"] {
            assert!(cols.contains(&c.to_string()), "student_classes 缺列 {c}: {cols:?}");
        }
    }

    #[test]
    fn events_defaults_tags_empty_json_and_valid_enums() {
        // tags 默认 '[]'、severity 默认 'mid'、sentiment 默认 'neutral'。
        let conn = open_in_memory().unwrap();
        conn.execute("INSERT INTO classes(name, created_at) VALUES ('c', 't')", [])
            .unwrap();
        conn.execute(
            "INSERT INTO raw_records(source, raw_text, created_at) VALUES ('text', 'r', 't')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO events(record_id, summary, occurred_at) VALUES (1, 's', 't')",
            [],
        )
        .unwrap();
        let (tags, sev, sen): (String, String, String) = conn
            .query_row(
                "SELECT tags, severity, sentiment FROM events WHERE id = 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!(tags, "[]");
        assert_eq!(sev, "mid");
        assert_eq!(sen, "neutral");
    }

    #[test]
    fn v1_creates_expected_indexes() {
        // student_classes 两个方向各建索引;pinyin 供搜索。
        let conn = open_in_memory().unwrap();
        let mut stmt = conn
            .prepare("SELECT name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%'")
            .unwrap();
        let idx: Vec<String> = stmt
            .query_map([], |r| r.get::<_, String>(0))
            .unwrap()
            .filter_map(Result::ok)
            .collect();
        for i in [
            "idx_student_classes_class",
            "idx_student_classes_student",
            "idx_students_pinyin",
            "idx_aliases_student",
            "idx_records_status",
            "idx_events_student",
            "idx_events_record",
            "idx_todos_student",
            "idx_candidates_status",
        ] {
            assert!(idx.contains(&i.to_string()), "缺索引 {i}: {idx:?}");
        }
    }

    #[test]
    fn student_classes_composite_primary_key() {
        // PRIMARY KEY(student_id, class_id):两列 pk 序号均非 0。
        let conn = open_in_memory().unwrap();
        let mut stmt = conn.prepare("PRAGMA table_info(student_classes)").unwrap();
        // (name, pk) 对;pk>0 表示主键成员。
        let pk_cols: Vec<String> = stmt
            .query_map([], |r| Ok((r.get::<_, String>(1)?, r.get::<_, i64>(5)?)))
            .unwrap()
            .filter_map(Result::ok)
            .filter(|(_, pk)| *pk > 0)
            .map(|(name, _)| name)
            .collect();
        assert_eq!(pk_cols.len(), 2, "student_classes 应为二列复合主键: {pk_cols:?}");
        assert!(pk_cols.contains(&"student_id".to_string()), "PK 缺 student_id: {pk_cols:?}");
        assert!(pk_cols.contains(&"class_id".to_string()), "PK 缺 class_id: {pk_cols:?}");
    }

    #[test]
    fn student_classes_cascades_to_students_and_classes() {
        // 两个外键均 ON DELETE CASCADE(删班级/删学生都清成员行)。
        let conn = open_in_memory().unwrap();
        let mut stmt = conn.prepare("PRAGMA foreign_key_list(student_classes)").unwrap();
        // (table, on_delete)
        let fks: Vec<(String, String)> = stmt
            .query_map([], |r| Ok((r.get::<_, String>(2)?, r.get::<_, String>(6)?)))
            .unwrap()
            .filter_map(Result::ok)
            .collect();
        assert_eq!(fks.len(), 2, "student_classes 应有两个外键: {fks:?}");
        for parent in ["students", "classes"] {
            let fk = fks.iter().find(|(t, _)| t == parent);
            assert!(fk.is_some(), "缺到 {parent} 的外键: {fks:?}");
            assert_eq!(fk.unwrap().1, "CASCADE", "{parent} 外键应 ON DELETE CASCADE: {fks:?}");
        }
    }

    #[test]
    fn class_delete_cascades_membership_but_keeps_student() {
        // 删班级级联删 student_classes 成员行,但不删学生(全局)。
        let conn = open_in_memory().unwrap();
        conn.execute("INSERT INTO classes(id, name, created_at) VALUES (1, 'c', 't')", [])
            .unwrap();
        conn.execute("INSERT INTO students(id, name, created_at) VALUES (1, 's', 't')", [])
            .unwrap();
        conn.execute(
            "INSERT INTO student_classes(student_id, class_id, created_at) VALUES (1, 1, 't')",
            [],
        )
        .unwrap();
        conn.execute("DELETE FROM classes WHERE id = 1", []).unwrap();
        let members: i64 = conn
            .query_row("SELECT COUNT(*) FROM student_classes", [], |r| r.get(0))
            .unwrap();
        let students: i64 = conn
            .query_row("SELECT COUNT(*) FROM students", [], |r| r.get(0))
            .unwrap();
        assert_eq!(members, 0, "删班级应级联删成员行");
        assert_eq!(students, 1, "删班级不应删全局学生");
    }
}
