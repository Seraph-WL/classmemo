//! 版本化迁移:`PRAGMA user_version` 作版本闸。`MIGRATIONS[i]` 把 schema 从
//! 版本 `i` 升到 `i+1`;数组长度 = 最新版本号。每条建表用 `IF NOT EXISTS`,
//! 保证「已是最新版重复跑」零副作用(store 迁移必测)。

use rusqlite::Connection;

/// v0 -> v1:设计文档的 7 张表 + `student_classes` 关联表(共 8 张)
/// 与常用索引。时间戳统一存 ISO8601 TEXT;布尔存 0/1 INTEGER;tags 存 JSON
/// 字符串(events.tags)。外键语义取舍:学生全局唯一,删班级级联删
/// student_classes 成员行(不删学生);可空外键(record.class_id、event.student_id
/// 等)删父行时置 NULL(不误删候选/未匹配数据)。
const V1: &str = r#"
CREATE TABLE IF NOT EXISTS classes (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  note        TEXT NOT NULL DEFAULT '',
  archived    INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS students (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  pinyin      TEXT NOT NULL DEFAULT '',
  note        TEXT NOT NULL DEFAULT '',
  focused     INTEGER NOT NULL DEFAULT 0,
  focused_at  TEXT,
  created_at  TEXT NOT NULL
);
-- 学生↔班级 多对多成员关系。一个学生可属多个班级;删班级或
-- 删学生都级联删对应成员行。别名/事件/待办/候选仍以全局 student_id 关联。
CREATE TABLE IF NOT EXISTS student_classes (
  student_id  INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  class_id    INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  created_at  TEXT NOT NULL,
  PRIMARY KEY (student_id, class_id)
);
CREATE TABLE IF NOT EXISTS aliases (
  id          INTEGER PRIMARY KEY,
  student_id  INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  alias       TEXT NOT NULL,
  kind        TEXT NOT NULL DEFAULT 'nickname'
);
CREATE TABLE IF NOT EXISTS raw_records (
  id          INTEGER PRIMARY KEY,
  class_id    INTEGER REFERENCES classes(id) ON DELETE SET NULL,
  source      TEXT NOT NULL,
  raw_text    TEXT NOT NULL,
  audio_path  TEXT,
  asr_engine  TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'pending',
  created_at  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
  id             INTEGER PRIMARY KEY,
  record_id      INTEGER NOT NULL REFERENCES raw_records(id) ON DELETE CASCADE,
  student_id     INTEGER REFERENCES students(id) ON DELETE SET NULL,
  candidate_name TEXT,
  summary        TEXT NOT NULL,
  tags           TEXT NOT NULL DEFAULT '[]',
  severity       TEXT NOT NULL DEFAULT 'mid',
  sentiment      TEXT NOT NULL DEFAULT 'neutral',
  occurred_at    TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS todos (
  id          INTEGER PRIMARY KEY,
  student_id  INTEGER REFERENCES students(id) ON DELETE SET NULL,
  event_id    INTEGER REFERENCES events(id) ON DELETE SET NULL,
  content     TEXT NOT NULL,
  due_at      TEXT,
  done        INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS candidates (
  id                INTEGER PRIMARY KEY,
  name              TEXT NOT NULL,
  class_id          INTEGER REFERENCES classes(id) ON DELETE SET NULL,
  status            TEXT NOT NULL DEFAULT 'pending',
  linked_student_id INTEGER REFERENCES students(id) ON DELETE SET NULL,
  first_record_id   INTEGER NOT NULL REFERENCES raw_records(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_student_classes_class   ON student_classes(class_id);
CREATE INDEX IF NOT EXISTS idx_student_classes_student ON student_classes(student_id);
CREATE INDEX IF NOT EXISTS idx_students_pinyin    ON students(pinyin);
CREATE INDEX IF NOT EXISTS idx_aliases_student    ON aliases(student_id);
CREATE INDEX IF NOT EXISTS idx_records_status     ON raw_records(status);
CREATE INDEX IF NOT EXISTS idx_events_student     ON events(student_id);
CREATE INDEX IF NOT EXISTS idx_events_record      ON events(record_id);
CREATE INDEX IF NOT EXISTS idx_todos_student      ON todos(student_id);
CREATE INDEX IF NOT EXISTS idx_candidates_status  ON candidates(status);
"#;

/// v1 -> v2:学生「AI 学情小结」持久化(真机验收反馈:小结点一次生成一次、
/// 切走就没了,体验不好——改为存库,下次打开档案自动显示)。两列各带
/// `NOT NULL DEFAULT ''`,老库升级时既有行自动补空串;`summary_at` 存生成
/// 时刻的本地 ISO 字符串(空串=从未生成)。ALTER 不用 IF NOT EXISTS,靠
/// `user_version` 闸保证只跑一次(见 [`migrate`])。
const V2: &str = r#"
ALTER TABLE students ADD COLUMN summary_text TEXT NOT NULL DEFAULT '';
ALTER TABLE students ADD COLUMN summary_at   TEXT NOT NULL DEFAULT '';
"#;

/// 迁移脚本表。`MIGRATIONS[0]` = v0->v1(七表 + student_classes,共 8 张);
/// `MIGRATIONS[1]` = v1->v2(students 学情小结两列)。后续版本按顺序追加,
/// 不改历史脚本。
pub const MIGRATIONS: &[&str] = &[V1, V2];

/// 把连接迁到最新版本。从当前 `user_version` 起,逐条执行到 `MIGRATIONS.len()`。
pub fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    let mut version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    while (version as usize) < MIGRATIONS.len() {
        conn.execute_batch(MIGRATIONS[version as usize])?;
        version += 1;
        // user_version 不接受参数绑定,值来自本地常量(无注入面),格式化进 SQL。
        conn.execute_batch(&format!("PRAGMA user_version = {version};"))?;
    }
    Ok(())
}
