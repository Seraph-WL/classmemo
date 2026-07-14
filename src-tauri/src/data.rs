//! 数据与隐私页的三个动作:导出备份 / 导入备份 / 一键清空全部数据。三个都是
//! best-effort 命令,核心逻辑拆成不依赖 `tauri::State`/`AppHandle` 的纯函数
//! (`_core`/`validate_backup_file` 后缀),用临时目录 + `store::open_in_memory`
//! 单测,命令层只负责持锁、取路径、把错误转成字符串。
//!
//! 导入策略(热替换连接,不需要重启应用):`store::Db` 的唯一连接本来就锁在
//! `Mutex` 后面——命令层拿到锁之后,完全可以把里面的 `Connection` 直接换成
//! 另一个已经打开好的连接,不必像"写文件 + 提示用户重启"那样绕远路。具体
//! 步骤见 [`import_data_core`] 文档。

use crate::store::Db;
use crate::AppState;
use rusqlite::{Connection, OpenFlags};
use std::path::Path;

/// 本应用数据库的全部业务表(镜像 `store/migrations.rs` 的 V1 建表脚本),
/// 导入校验与一键清空都以这份列表为准——只在一个地方维护,不会两处各写一份
/// 慢慢漂移。
const DATA_TABLES: [&str; 8] = [
    "classes",
    "students",
    "student_classes",
    "aliases",
    "raw_records",
    "events",
    "todos",
    "candidates",
];

/// 判定一份文件是否是本应用能接受的数据备份:只读打开 + 检查全部业务表是否
/// 齐全。只读打开本身不会立刻验证文件格式——SQLite 是惰性的,真正触发"文件
/// 头对不对"的检查是下面第一次执行查询的时候——所以校验就顺着第一次
/// `sqlite_master` 查询的报错文案说明"不是有效的 SQLite 数据库"。全程只读,
/// 不会在原文件旁边留下任何副作用,校验失败也绝不影响调用方已经打开的活库。
fn validate_backup_file(src: &Path) -> Result<(), String> {
    if !src.is_file() {
        return Err("文件不存在".to_string());
    }
    let conn = Connection::open_with_flags(src, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| format!("无法打开该文件:{e}"))?;
    for table in DATA_TABLES {
        let exists: bool = conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name=?1)",
                [table],
                |r| r.get(0),
            )
            .map_err(|e| format!("读取该文件失败(不是有效的 SQLite 数据库,或文件已损坏):{e}"))?;
        if !exists {
            return Err(format!("该文件不是有效的学情速记数据备份(缺少 {table} 表)"));
        }
    }
    Ok(())
}

/// 导出核心逻辑:`VACUUM INTO` 一步产出一份内部无碎片、事务一致的独立快照
/// 文件——比"手动 checkpoint + `fs::copy`"更简单也更安全(整个操作在同一个
/// 数据库连接上完成,不会被并发写入撞见"拷贝到一半"的中间状态)。目标路径
/// 若已存在(用户选择覆盖原有备份文件)必须先删除:`VACUUM INTO` 遇到已存在
/// 的目标文件会直接报错退出,不会像 `fs::copy` 那样静默覆盖。
fn export_data_core(conn: &Connection, dest: &Path) -> Result<(), String> {
    if dest.exists() {
        std::fs::remove_file(dest).map_err(|e| format!("无法覆盖已存在的目标文件:{e}"))?;
    }
    conn.execute("VACUUM INTO ?1", [dest.to_string_lossy().as_ref()])
        .map_err(|e| format!("导出失败:{e}"))?;
    Ok(())
}

/// 导出当前数据库为一份独立备份文件。`dest_path` 由前端的原生"保存文件"
/// 对话框选出。
#[tauri::command]
pub fn export_data(db: tauri::State<Db>, dest_path: String) -> Result<(), String> {
    let conn = db.0.lock().unwrap();
    export_data_core(&conn, Path::new(&dest_path))
}

/// 导入核心逻辑,四步,每一步失败都不会碰坏活库:
/// 1. 只读校验来源文件(见 [`validate_backup_file`]);原文件全程不会被写入。
/// 2. 把来源文件复制到 `<config_dir>` 下一个不与 `classmemo.db` 同名的临时
///    文件——复制失败时活库连字节都没被碰过。
/// 3. 对着这份临时文件调用 `store::open`(内部会跑 `migrate`,把旧版本的
///    备份升级到当前 schema,同时这一步本身也是"这份文件真的能当数据库打开"
///    的再次确认);打开/迁移失败同样只清理临时文件,活库不受影响。
/// 4. 加锁后把 `Db` 里的旧连接换成刚打开好的新连接——旧连接在被替换的那一刻
///    被 drop,释放对 `classmemo.db` 文件的占用——然后把临时文件 `rename`
///    到 `classmemo.db`(与临时文件同目录,同一文件系统上的 rename 是原子
///    操作)。此时新连接早已可用,应用**当次运行内立即生效,不需要重启**;
///    `rename` 本身极小概率失败(如跨设备),那时当前进程用的新连接依旧正常
///    工作,只是磁盘上文件名还没跟着换过来——返回一条明确报错提示用户重启后
///    重试,而不是假装什么都没发生。
fn import_data_core(db: &Db, config_dir: &Path, src: &Path) -> Result<(), String> {
    validate_backup_file(src)?;
    let live_path = config_dir.join("classmemo.db");
    let tmp_path = config_dir.join(".classmemo.db.importing");
    std::fs::copy(src, &tmp_path).map_err(|e| format!("导入失败(复制备份文件出错):{e}"))?;
    let new_conn = match crate::store::open(&tmp_path) {
        Ok(c) => c,
        Err(e) => {
            let _ = std::fs::remove_file(&tmp_path);
            return Err(format!("导入失败(备份文件无法作为数据库打开):{e}"));
        }
    };
    let mut guard = db.0.lock().unwrap();
    let old_conn = std::mem::replace(&mut *guard, new_conn);
    drop(old_conn);
    if let Err(e) = std::fs::rename(&tmp_path, &live_path) {
        return Err(format!(
            "导入的数据本次运行已生效,但落盘时出错,请重启应用后重试:{e}"
        ));
    }
    Ok(())
}

/// 导入一份数据备份文件,替换当前数据库。`src_path` 由前端的原生"打开文件"
/// 对话框选出。校验/替换细节见 [`import_data_core`]。
#[tauri::command]
pub fn import_data(db: tauri::State<Db>, state: tauri::State<AppState>, src_path: String) -> Result<(), String> {
    import_data_core(&db, &state.config_dir, Path::new(&src_path))
}

/// 清空核心逻辑:一个事务里按"先子表后父表"的顺序清空全部业务表——schema
/// 与连接本身都不动(只 `DELETE` 行,不 `DROP TABLE`、不删数据库文件),清完
/// 之后 `classmemo.db` 仍是一份结构完整、随时可继续写入的空库。
fn clear_all_data_core(conn: &mut Connection) -> Result<(), String> {
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    for table in [
        "todos",
        "events",
        "candidates",
        "aliases",
        "student_classes",
        "raw_records",
        "students",
        "classes",
    ] {
        tx.execute(&format!("DELETE FROM {table}"), [])
            .map_err(|e| format!("清空 {table} 表失败:{e}"))?;
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

/// 一键清空全部课堂记录数据(学生/班级/事件/待办/别名/原始转写全部清空),
/// 不可逆——二次确认在前端做。
#[tauri::command]
pub fn clear_all_data(db: tauri::State<Db>) -> Result<(), String> {
    let mut conn = db.0.lock().unwrap();
    clear_all_data_core(&mut conn)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store;

    fn seed(conn: &Connection) {
        conn.execute("INSERT INTO classes(id, name, created_at) VALUES (1,'c','t')", [])
            .unwrap();
        conn.execute("INSERT INTO students(id, name, created_at) VALUES (1,'s','t')", [])
            .unwrap();
        conn.execute(
            "INSERT INTO student_classes(student_id, class_id, created_at) VALUES (1,1,'t')",
            [],
        )
        .unwrap();
        conn.execute("INSERT INTO aliases(student_id, alias, kind) VALUES (1,'小名','nickname')", [])
            .unwrap();
        conn.execute(
            "INSERT INTO raw_records(id, source, raw_text, created_at) VALUES (1,'text','r','t')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO events(id, record_id, student_id, summary, occurred_at) VALUES (1,1,1,'s','t')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO todos(student_id, event_id, content, created_at) VALUES (1,1,'todo','t')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO candidates(name, class_id, first_record_id) VALUES ('张三',1,1)",
            [],
        )
        .unwrap();
    }

    fn row_count(conn: &Connection, table: &str) -> i64 {
        conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))
            .unwrap()
    }

    // ── clear_all_data_core ──────────────────────────────────────────────

    #[test]
    fn clear_all_data_empties_every_table() {
        let mut conn = store::open_in_memory().unwrap();
        seed(&conn);
        for t in DATA_TABLES {
            assert!(row_count(&conn, t) > 0, "seed 应让 {t} 非空");
        }
        clear_all_data_core(&mut conn).unwrap();
        for t in DATA_TABLES {
            assert_eq!(row_count(&conn, t), 0, "{t} 清空后应为空");
        }
    }

    #[test]
    fn clear_all_data_keeps_schema_and_connection_usable() {
        let mut conn = store::open_in_memory().unwrap();
        seed(&conn);
        clear_all_data_core(&mut conn).unwrap();
        let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
        assert_eq!(version, store::schema_version(), "清空不应改动 schema 版本");
        // 连接必须仍可写入——不是"清完表就报废"的一次性连接。
        conn.execute("INSERT INTO classes(id, name, created_at) VALUES (2,'new','t')", [])
            .unwrap();
        assert_eq!(row_count(&conn, "classes"), 1);
    }

    // ── validate_backup_file ─────────────────────────────────────────────

    #[test]
    fn validate_backup_file_rejects_missing_file() {
        let dir = tempfile::tempdir().unwrap();
        let err = validate_backup_file(&dir.path().join("nope.db")).unwrap_err();
        assert!(err.contains("不存在"), "{err}");
    }

    #[test]
    fn validate_backup_file_rejects_non_sqlite_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("not-a-db.txt");
        std::fs::write(&path, b"hello world, not a database").unwrap();
        let err = validate_backup_file(&path).unwrap_err();
        assert!(err.contains("不是有效的 SQLite 数据库"), "{err}");
    }

    #[test]
    fn validate_backup_file_rejects_sqlite_file_missing_expected_tables() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("wrong-schema.db");
        {
            let conn = Connection::open(&path).unwrap();
            conn.execute("CREATE TABLE foo(id INTEGER PRIMARY KEY)", []).unwrap();
        }
        let err = validate_backup_file(&path).unwrap_err();
        assert!(err.contains("不是有效的学情速记数据备份"), "{err}");
    }

    #[test]
    fn validate_backup_file_accepts_real_backup() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("real.db");
        store::open(&path).unwrap();
        validate_backup_file(&path).unwrap();
    }

    // ── export_data_core ─────────────────────────────────────────────────

    #[test]
    fn export_data_core_produces_readable_snapshot_with_data() {
        let conn = store::open_in_memory().unwrap();
        seed(&conn);
        let dir = tempfile::tempdir().unwrap();
        let dest = dir.path().join("backup.db");
        export_data_core(&conn, &dest).unwrap();
        assert!(dest.exists());
        let exported = Connection::open(&dest).unwrap();
        assert_eq!(row_count(&exported, "students"), 1);
        assert_eq!(row_count(&exported, "events"), 1);
    }

    #[test]
    fn export_data_core_overwrites_existing_destination() {
        let conn = store::open_in_memory().unwrap();
        seed(&conn);
        let dir = tempfile::tempdir().unwrap();
        let dest = dir.path().join("backup.db");
        std::fs::write(&dest, b"stale placeholder content").unwrap();
        export_data_core(&conn, &dest).unwrap();
        let exported = Connection::open(&dest).unwrap();
        assert_eq!(row_count(&exported, "students"), 1);
    }

    // ── import_data_core ─────────────────────────────────────────────────

    fn make_live_db(config_dir: &Path) -> Db {
        let conn = store::open(&config_dir.join("classmemo.db")).unwrap();
        Db(std::sync::Mutex::new(conn))
    }

    #[test]
    fn import_data_core_swaps_connection_and_promotes_file() {
        let config_dir = tempfile::tempdir().unwrap();
        let db = make_live_db(config_dir.path());
        {
            let conn = db.0.lock().unwrap();
            conn.execute("INSERT INTO classes(id, name, created_at) VALUES (1,'原有班级','t')", [])
                .unwrap();
        }

        let src_dir = tempfile::tempdir().unwrap();
        let src_path = src_dir.path().join("backup.db");
        {
            let conn = store::open(&src_path).unwrap();
            conn.execute("INSERT INTO classes(id, name, created_at) VALUES (9,'导入的班级','t')", [])
                .unwrap();
        }

        import_data_core(&db, config_dir.path(), &src_path).unwrap();

        // 当次运行内立即可见——不需要重启。
        {
            let conn = db.0.lock().unwrap();
            let name: String = conn
                .query_row("SELECT name FROM classes WHERE id=9", [], |r| r.get(0))
                .unwrap();
            assert_eq!(name, "导入的班级");
        }

        // 磁盘上的 classmemo.db 也已经被替换成导入内容(不是残留旧文件)。
        let reopened = Connection::open(config_dir.path().join("classmemo.db")).unwrap();
        let name: String = reopened
            .query_row("SELECT name FROM classes WHERE id=9", [], |r| r.get(0))
            .unwrap();
        assert_eq!(name, "导入的班级");
        assert!(
            !config_dir.path().join(".classmemo.db.importing").exists(),
            "临时文件应已被 rename 走"
        );
    }

    #[test]
    fn import_data_core_rejects_invalid_file_without_touching_live_db() {
        let config_dir = tempfile::tempdir().unwrap();
        let db = make_live_db(config_dir.path());
        {
            let conn = db.0.lock().unwrap();
            conn.execute("INSERT INTO classes(id, name, created_at) VALUES (1,'原有班级','t')", [])
                .unwrap();
        }

        let bad_path = config_dir.path().join("bad.db");
        std::fs::write(&bad_path, b"not a database").unwrap();

        let err = import_data_core(&db, config_dir.path(), &bad_path).unwrap_err();
        assert!(err.contains("不是有效的 SQLite 数据库"), "{err}");

        // 活库完全没被碰过。
        let conn = db.0.lock().unwrap();
        let name: String = conn
            .query_row("SELECT name FROM classes WHERE id=1", [], |r| r.get(0))
            .unwrap();
        assert_eq!(name, "原有班级");
    }
}
