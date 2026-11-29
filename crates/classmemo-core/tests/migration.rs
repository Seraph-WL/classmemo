use classmemo_core::Store;
use rusqlite::Connection;
use serde_json::{json, Value};
fn call(s: &Store, m: &str, p: Value) -> Value {
    s.dispatch(m, p).unwrap()
}

#[test]
fn read_only_legacy_import_preserves_relationships_and_is_idempotent() {
    let legacy = tempfile::tempdir().unwrap();
    let path = legacy.path().join("legacy.sqlite");
    {
        let c = Connection::open(&path).unwrap();
        c.execute_batch(r#"
        CREATE TABLE classes(id INTEGER PRIMARY KEY,name TEXT,note TEXT,archived INTEGER,created_at TEXT);
        CREATE TABLE students(id INTEGER PRIMARY KEY,name TEXT,pinyin TEXT,note TEXT,focused INTEGER,created_at TEXT,summary_text TEXT,summary_at TEXT);
        CREATE TABLE student_classes(student_id INTEGER,class_id INTEGER,created_at TEXT);
        CREATE TABLE aliases(id INTEGER PRIMARY KEY,student_id INTEGER,alias TEXT,kind TEXT);
        CREATE TABLE raw_records(id INTEGER PRIMARY KEY,class_id INTEGER,source TEXT,raw_text TEXT,audio_path TEXT,asr_engine TEXT,status TEXT,created_at TEXT);
        CREATE TABLE events(id INTEGER PRIMARY KEY,record_id INTEGER,student_id INTEGER,candidate_name TEXT,summary TEXT,tags TEXT,severity TEXT,sentiment TEXT,occurred_at TEXT);
        CREATE TABLE todos(id INTEGER PRIMARY KEY,student_id INTEGER,event_id INTEGER,content TEXT,due_at TEXT,done INTEGER,created_at TEXT);
        CREATE TABLE candidates(id INTEGER PRIMARY KEY,name TEXT,class_id INTEGER,status TEXT,linked_student_id INTEGER,first_record_id INTEGER);
        INSERT INTO classes VALUES(1,'一班','原备注',0,'2026-01-01'),(2,'二班','',0,'2026-01-01');
        INSERT INTO students VALUES(3,'张浩','zhanghao','档案',1,'2026-01-01','历史学情摘要','2026-02-01');
        INSERT INTO student_classes VALUES(3,1,'2026-01-01'),(3,2,'2026-01-01');
        INSERT INTO aliases VALUES(4,3,'小浩','nickname');
        INSERT INTO raw_records VALUES(5,1,'voice','完全保留的原始文字',NULL,'local','pending','2026-02-01');
        INSERT INTO events VALUES(6,5,3,NULL,'观察','["作业","历史自定义"]','mid','positive','2026-02-01');
        INSERT INTO todos VALUES(7,3,6,'跟进事项','2026-03-01',0,'2026-02-01');
        INSERT INTO candidates VALUES(8,'待确认学生',1,'pending',NULL,5);
        "#).unwrap();
    }
    let before = std::fs::read(&path).unwrap();
    let d = tempfile::tempdir().unwrap();
    let s = Store::open(d.path()).unwrap();
    let first = call(&s, "workspace.importLegacy", json!({"path":path}));
    assert_eq!(first["imported"], 6);
    let second = call(&s, "workspace.importLegacy", json!({"path":path}));
    assert_eq!(second["imported"], 0);
    assert_eq!(std::fs::read(&path).unwrap(), before);
    let st = call(&s, "entity.list", json!({"kind":"student"}))["items"][0].clone();
    assert_eq!(st["data"]["classIds"].as_array().unwrap().len(), 2);
    assert_eq!(st["data"]["aliases"], json!(["小浩"]));
    assert_eq!(st["data"]["summary"], "历史学情摘要");
    let record = call(&s, "entity.list", json!({"kind":"record"}))["items"][0].clone();
    assert_eq!(record["data"]["text"], "完全保留的原始文字");
    assert_eq!(record["data"]["legacyCandidates"][0]["name"], "待确认学生");
    let ev = call(
        &s,
        "entity.list",
        json!({"kind":"event","studentId":st["id"]}),
    )["items"][0]
        .clone();
    assert_eq!(ev["data"]["recordId"], record["id"]);
    assert_eq!(ev["data"]["tags"], json!(["作业", "历史自定义"]));
    for tag in ["作业", "历史自定义"] {
        let filtered = call(&s, "entity.list", json!({"kind":"event","studentId":st["id"],"filters":{"recordId":record["id"],"observationTag":tag}}));
        assert_eq!(filtered["total"], 1);
        assert_eq!(filtered["items"][0]["id"], ev["id"]);
        let records = call(&s, "entity.list", json!({"kind":"record","studentId":st["id"],"filters":{"observationTag":tag}}));
        assert_eq!(records["items"][0]["id"], record["id"]);
    }
    assert_eq!(call(&s, "entity.list", json!({"kind":"record","filters":{"observationTag":"自定义"}}))["total"], 0);
    let todo = call(&s, "entity.list", json!({"kind":"todo"}))["items"][0].clone();
    assert_eq!(todo["data"]["eventId"], ev["id"]);
    let moved = legacy.path().join("copied.sqlite");
    std::fs::copy(&path, &moved).unwrap();
    assert_eq!(
        call(&s, "workspace.importLegacy", json!({"path":moved}))["imported"],
        0
    );
}

#[test]
fn backup_contains_business_data_and_attachments_without_credentials() {
    let d = tempfile::tempdir().unwrap();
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
    let restored = Store::open(&dest).unwrap();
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
