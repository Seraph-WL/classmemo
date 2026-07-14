//! aliases 表 CRUD。kind = nickname(昵称)| parent_title(家长称呼)。

use rusqlite::{Connection, Result};
use serde::{Deserialize, Serialize};

pub const ALIAS_NICKNAME: &str = "nickname";
pub const ALIAS_PARENT_TITLE: &str = "parent_title";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Alias {
    pub id: i64,
    pub student_id: i64,
    pub alias: String,
    pub kind: String,
}

pub fn add_alias(conn: &Connection, student_id: i64, alias: &str, kind: &str) -> Result<i64> {
    conn.execute(
        "INSERT INTO aliases(student_id, alias, kind) VALUES (?1, ?2, ?3)",
        rusqlite::params![student_id, alias, kind],
    )?;
    Ok(conn.last_insert_rowid())
}

pub fn list_aliases(conn: &Connection, student_id: i64) -> Result<Vec<Alias>> {
    let mut stmt = conn.prepare(
        "SELECT id, student_id, alias, kind FROM aliases WHERE student_id=?1 ORDER BY id",
    )?;
    let rows = stmt.query_map([student_id], |r| {
        Ok(Alias {
            id: r.get(0)?,
            student_id: r.get(1)?,
            alias: r.get(2)?,
            kind: r.get(3)?,
        })
    })?;
    rows.collect()
}

pub fn delete_alias(conn: &Connection, id: i64) -> Result<()> {
    conn.execute("DELETE FROM aliases WHERE id=?1", [id])?;
    Ok(())
}
