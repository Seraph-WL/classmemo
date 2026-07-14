//! classes 表 CRUD。

use rusqlite::{Connection, OptionalExtension, Result};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Class {
    pub id: i64,
    pub name: String,
    pub note: String,
    pub archived: bool,
    pub created_at: String,
}

pub fn create_class(conn: &Connection, name: &str, note: &str) -> Result<i64> {
    conn.execute(
        "INSERT INTO classes(name, note, archived, created_at)
         VALUES (?1, ?2, 0, datetime('now','localtime'))",
        rusqlite::params![name, note],
    )?;
    Ok(conn.last_insert_rowid())
}

pub fn list_classes(conn: &Connection, include_archived: bool) -> Result<Vec<Class>> {
    let sql = if include_archived {
        "SELECT id, name, note, archived, created_at FROM classes ORDER BY id"
    } else {
        "SELECT id, name, note, archived, created_at FROM classes WHERE archived=0 ORDER BY id"
    };
    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map([], row_to_class)?;
    rows.collect()
}

pub fn get_class(conn: &Connection, id: i64) -> Result<Option<Class>> {
    conn.query_row(
        "SELECT id, name, note, archived, created_at FROM classes WHERE id=?1",
        [id],
        row_to_class,
    )
    .optional()
}

pub fn update_class(conn: &Connection, id: i64, name: &str, note: &str) -> Result<()> {
    conn.execute(
        "UPDATE classes SET name=?2, note=?3 WHERE id=?1",
        rusqlite::params![id, name, note],
    )?;
    Ok(())
}

pub fn set_class_archived(conn: &Connection, id: i64, archived: bool) -> Result<()> {
    conn.execute(
        "UPDATE classes SET archived=?2 WHERE id=?1",
        rusqlite::params![id, archived as i64],
    )?;
    Ok(())
}

fn row_to_class(r: &rusqlite::Row) -> Result<Class> {
    Ok(Class {
        id: r.get(0)?,
        name: r.get(1)?,
        note: r.get(2)?,
        archived: r.get::<_, i64>(3)? != 0,
        created_at: r.get(4)?,
    })
}
