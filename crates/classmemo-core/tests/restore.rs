use classmemo_core::Store;
use rusqlite::Connection;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::fs;
use tempfile::tempdir;

#[test]
fn staging_checks_a_portable_copy_without_reusing_credentials_or_mutating_either_source() {
    let d = tempdir().unwrap();
    let source = Store::open(d.path().join("source")).unwrap();
    let live = Store::open(d.path().join("live")).unwrap();
    let backup = d.path().join("backup");
    let stage = d.path().join("stage");
    let f = d.path().join("test.txt");
    fs::write(&f, "test data").unwrap();
    source.dispatch("workspace.demo", json!({})).unwrap();
    let attachment = source.import_attachment(&f).unwrap();
    source.import_attachment(&f).unwrap();
    source
        .dispatch("workspace.backup", json!({"path":backup}))
        .unwrap();
    fs::create_dir(backup.join("private")).unwrap();
    fs::write(backup.join("private/ai-credentials.json"), "ignored").unwrap();
    let db = backup.join("classmemo.sqlite");
    let before = fs::read(&db).unwrap();
    let input = json!({"path":backup, "destination":stage});
    let preview = live
        .dispatch("internal.stageRestore", input.clone())
        .unwrap();
    assert_eq!(preview["counts"]["class"], 1);
    assert_eq!(preview["counts"]["student"], 1);
    assert_eq!(preview["attachments"], 2);
    assert_eq!(fs::read(&db).unwrap(), before);
    assert!(!stage.join("private/ai-credentials.json").exists());
    assert!(live.dispatch("internal.stageRestore", input).is_err());
    assert_eq!(
        live.dispatch("workspace.summary", json!({})).unwrap()["counts"]["class"],
        0
    );
    fs::remove_dir_all(backup).unwrap();
    let restored = Store::open(stage).unwrap();
    let id = |s: &Store| s.dispatch("system.info", json!({})).unwrap()["deviceId"].clone();
    assert_ne!(id(&source), id(&restored));
    assert_ne!(id(&live), id(&restored));
    let status = restored.dispatch("sync.status", json!({})).unwrap();
    assert_eq!(status["enabled"], false);
    assert!(status["pending"].as_u64().unwrap() > 0);
    let path = restored
        .resolve_attachment(attachment["id"].as_str().unwrap())
        .unwrap();
    assert_eq!(fs::read_to_string(path).unwrap(), "test data");
}

#[test]
fn rejects_incomplete_mismatched_or_foreign_backups_and_cleans_staging_directory() {
    let d = tempdir().unwrap();
    let s = Store::open(d.path().join("source")).unwrap();
    let backup = d.path().join("backup");
    let stage = d.path().join("stage");
    let f = d.path().join("test.txt");
    fs::write(&f, "1234").unwrap();
    let a = s.import_attachment(&f).unwrap();
    let input = json!({"path":backup, "destination":stage});
    let reject = || {
        assert!(s.dispatch("internal.stageRestore", input.clone()).is_err());
        assert!(!stage.exists());
    };
    reject();
    s.dispatch("workspace.backup", json!({"path":backup}))
        .unwrap();
    let manifest = backup.join("backup.json");
    let valid: Value = serde_json::from_slice(&fs::read(&manifest).unwrap()).unwrap();
    let db = backup.join("classmemo.sqlite");
    let hash = || hex::encode(Sha256::digest(fs::read(&db).unwrap()));
    assert_eq!(valid["schemaVersion"], 1);
    assert_eq!(valid["databaseSha256"], hash());
    for (key, invalid) in [
        ("database", json!("../source/classmemo.sqlite")),
        ("schemaVersion", json!(0)),
        ("schemaVersion", json!(2)),
        ("createdAt", json!("yesterday")),
        ("credentialsIncluded", json!(true)),
        ("attachmentCount", json!(0)),
        ("databaseSha256", json!("wrong")),
        ("databaseSha256", json!("0".repeat(64))),
    ] {
        let mut bad = valid.clone();
        bad[key] = invalid;
        fs::write(&manifest, bad.to_string()).unwrap();
        reject();
    }
    let mut incomplete = valid.clone();
    incomplete.as_object_mut().unwrap().remove("databaseSha256");
    fs::write(&manifest, incomplete.to_string()).unwrap();
    reject();
    fs::write(&manifest, valid.to_string()).unwrap();
    let blob = backup
        .join("attachments")
        .join(a["sha256"].as_str().unwrap());
    fs::write(&blob, "5678").unwrap();
    reject();
    fs::remove_file(&blob).unwrap();
    reject();
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(&f, &blob).unwrap();
        reject();
        fs::remove_file(&blob).unwrap();
    }
    fs::write(&blob, "1234").unwrap();
    let reject_with_matching_hash = || {
        let mut altered = valid.clone();
        altered["databaseSha256"] = json!(hash());
        fs::write(&manifest, altered.to_string()).unwrap();
        reject();
    };
    Connection::open(&db)
        .unwrap()
        .execute_batch("DROP TABLE changes")
        .unwrap();
    reject_with_matching_hash();
    fs::write(&db, "not a database").unwrap();
    reject_with_matching_hash();
}

#[test]
fn refuses_to_export_records_whose_attachments_were_not_synced() {
    let d = tempdir().unwrap();
    let live = Store::open(d.path().join("live")).unwrap();
    let backup = d.path().join("backup");
    live.dispatch("entity.put", json!({"kind":"record","data":{
        "title":"待同步","source":"import","status":"draft","text":"","attachmentId":"missing-file"
    }})).unwrap();
    let err = live
        .dispatch("workspace.backup", json!({"path":backup}))
        .unwrap_err();
    assert!(err.to_string().contains("同步附件"));
    assert!(!backup.exists());
}

#[test]
fn backup_contains_business_data_and_attachments_without_credentials() {
    let call = |store: &Store, method: &str, params| store.dispatch(method, params).unwrap();
    let d = tempdir().unwrap();
    let s = Store::open(d.path().join("data")).unwrap();
    call(
        &s,
        "entity.put",
        json!({"kind":"class","data":{"name":"可恢复班级"}}),
    );
    call(
        &s,
        "sync.configure",
        json!({"config":{"enabled":false,"backend":"webdav","endpoint":"https://example.com/dav","username":"teacher","password":"super-secret","passphrase":"encryption-secret"}}),
    );
    let f = d.path().join("text.txt");
    std::fs::write(&f, "attachment contents").unwrap();
    let a = s.import_attachment(&f).unwrap();
    let dest = d.path().join("backup");
    let result = call(&s, "workspace.backup", json!({"path":dest}));
    assert!(result["path"].is_string());
    assert!(s
        .dispatch("workspace.backup", json!({"path":dest}))
        .is_err());
    assert!(!dest.join("private").exists());
    let stage = d.path().join("stage");
    call(
        &s,
        "internal.stageRestore",
        json!({"path":dest, "destination":stage}),
    );
    let restored = Store::open(stage).unwrap();
    assert_eq!(
        call(&restored, "entity.list", json!({"kind":"class"}))["items"][0]["data"]["name"],
        "可恢复班级"
    );
    assert!(restored
        .resolve_attachment(a["id"].as_str().unwrap())
        .unwrap()
        .exists());
    assert_eq!(call(&restored, "sync.status", json!({}))["enabled"], false);
    let bytes = std::fs::read(dest.join("classmemo.sqlite")).unwrap();
    let text = String::from_utf8_lossy(&bytes);
    assert!(!text.contains("super-secret"));
    assert!(!text.contains("encryption-secret"));
}

#[test]
fn independent_tables_remain_in_the_source_and_stay_out_of_portable_copies() {
    let dir = tempdir().unwrap();
    let root = dir.path().join("live");
    let backup = dir.path().join("backup");
    let stage = dir.path().join("stage");
    let original = root.join("classmemo.sqlite");
    let db = backup.join("classmemo.sqlite");
    let manifest = backup.join("backup.json");
    let create_extra = |path: &std::path::Path| {
        Connection::open(path)
            .unwrap()
            .execute_batch(
                r#"CREATE TABLE "other""table" (note TEXT PRIMARY KEY);
               CREATE INDEX extra_index ON "other""table"(note);
               INSERT INTO "other""table" VALUES ('private-note');"#,
            )
            .unwrap();
    };
    let check_extra = |path: &std::path::Path| {
        let content: String = Connection::open(path)
            .unwrap()
            .query_row(r#"SELECT note FROM "other""table""#, [], |row| row.get(0))
            .unwrap();
        assert_eq!(content, "private-note");
    };
    let check_clean = |path: &std::path::Path| {
        let bytes = fs::read(path).unwrap();
        assert!(!String::from_utf8_lossy(&bytes).contains("private-note"));
    };
    Store::open(&root)
        .unwrap()
        .dispatch("workspace.demo", json!({}))
        .unwrap();
    create_extra(&original);
    let live = Store::open(&root).unwrap();
    live.dispatch("workspace.backup", json!({"path":backup}))
        .unwrap();
    check_extra(&original);
    check_clean(&db);

    // A verified snapshot can itself contain an independent table.
    create_extra(&db);
    let mut info: Value = serde_json::from_slice(&fs::read(&manifest).unwrap()).unwrap();
    info["databaseSha256"] = json!(hex::encode(Sha256::digest(fs::read(&db).unwrap())));
    fs::write(&manifest, info.to_string()).unwrap();
    let input = json!({"path":backup, "destination":stage});
    let preview = live.dispatch("internal.stageRestore", input).unwrap();
    assert_eq!(preview["counts"]["class"], 1);
    check_extra(&db);
    check_clean(&stage.join("classmemo.sqlite"));
}

#[test]
fn forbids_unexpected_active_schema_objects_even_in_a_correctly_hashed_backup() {
    for sql in [
        "CREATE TRIGGER unexpected AFTER DELETE ON meta BEGIN DELETE FROM entities; END;",
        "CREATE VIEW unexpected AS SELECT * FROM entities",
        "CREATE INDEX unexpected ON meta(value)",
        "CREATE TABLE unexpected(id TEXT REFERENCES entities(id) ON DELETE CASCADE)",
    ] {
        let dir = tempdir().unwrap();
        let store = Store::open(dir.path().join("live")).unwrap();
        let backup = dir.path().join("backup");
        let stage = dir.path().join("stage");
        store
            .dispatch("workspace.backup", json!({"path":backup}))
            .unwrap();
        let db = backup.join("classmemo.sqlite");
        Connection::open(&db).unwrap().execute_batch(sql).unwrap();
        let manifest = backup.join("backup.json");
        let mut info: Value = serde_json::from_slice(&fs::read(&manifest).unwrap()).unwrap();
        info["databaseSha256"] = json!(hex::encode(Sha256::digest(fs::read(&db).unwrap())));
        fs::write(&manifest, info.to_string()).unwrap();
        let input = json!({"path":backup, "destination":stage});
        assert!(store.dispatch("internal.stageRestore", input).is_err());
        assert!(!stage.exists());
    }
}
