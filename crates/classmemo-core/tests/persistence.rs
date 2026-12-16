use classmemo_core::Store;
use serde_json::{json, Value};
use std::sync::Arc;

fn call(s: &Store, m: &str, p: Value) -> Value {
    s.dispatch(m, p).unwrap()
}

#[test]
fn empty_startup_and_offline_edits_survive_restart() {
    let dir = tempfile::tempdir().unwrap();
    let id;
    {
        let s = Store::open(dir.path()).unwrap();
        assert_eq!(call(&s, "entity.list", json!({}))["total"], 0);
        let c = call(
            &s,
            "entity.put",
            json!({"kind":"class","data":{"name":"三年级"}}),
        );
        id = c["id"].clone();
        assert_eq!(c["revision"], 1);
        assert!(s
            .dispatch(
                "entity.put",
                json!({"kind":"class","id":id,"expectedRevision":0,"data":{"name":"lost"}})
            )
            .is_err());
    }
    let s = Store::open(dir.path()).unwrap();
    assert_eq!(
        call(&s, "entity.get", json!({"id":id}))["data"]["name"],
        "三年级"
    );
    assert_eq!(call(&s, "sync.status", json!({}))["pending"], 1);
}

#[test]
fn invalid_entities_and_failed_batches_never_partially_write() {
    let dir = tempfile::tempdir().unwrap();
    let s = Store::open(dir.path()).unwrap();
    for (kind, data) in [
        ("class", json!({"name":"  "})),
        ("student", json!({"name":"x","classIds":"not-array"})),
        ("score", json!({"score":-1})),
        ("alien", json!({})),
    ] {
        assert!(s
            .dispatch("entity.put", json!({"kind":kind,"data":data}))
            .is_err());
    }
    let result = s.dispatch("entity.batch",json!({"operations":[
        {"method":"entity.put","params":{"kind":"class","id":"batch-class","data":{"name":"kept only if committed"}}},
        {"method":"entity.put","params":{"kind":"student","data":{"name":""}}}
    ]}));
    assert!(result.is_err());
    assert_eq!(call(&s, "entity.list", json!({}))["total"], 0);
    assert_eq!(call(&s, "sync.status", json!({}))["pending"], 0);
}

#[test]
fn concurrent_revision_checks_allow_exactly_one_writer() {
    let dir = tempfile::tempdir().unwrap();
    let s = Arc::new(Store::open(dir.path()).unwrap());
    let e = call(
        &s,
        "entity.put",
        json!({"kind":"class","data":{"name":"original"}}),
    );
    let threads:Vec<_>=(0..12).map(|n|{let s=s.clone(); let id=e["id"].clone();std::thread::spawn(move||s.dispatch("entity.put",json!({"kind":"class","id":id,"expectedRevision":1,"data":{"name":format!("winner {n}")}})).is_ok())}).collect();
    assert_eq!(
        threads
            .into_iter()
            .map(|t| usize::from(t.join().unwrap()))
            .sum::<usize>(),
        1
    );
    assert_eq!(call(&s, "entity.get", json!({"id":e["id"]}))["revision"], 2);
}

#[test]
fn relationship_search_pagination_and_tombstone_restore() {
    let d = tempfile::tempdir().unwrap();
    let s = Store::open(d.path()).unwrap();
    call(
        &s,
        "entity.put",
        json!({"kind":"class","id":"c","data":{"name":"Class"}}),
    );
    let student = call(
        &s,
        "entity.put",
        json!({"kind":"student","data":{"name":"张浩","aliases":["小浩"],"classIds":["c"]}}),
    );
    assert_eq!(
        call(
            &s,
            "entity.list",
            json!({"kind":"student","classId":"c","query":"小浩","limit":1})
        )["total"],
        1
    );
    assert_eq!(
        call(&s, "entity.list", json!({"kind":"student","offset":1}))["items"],
        json!([])
    );
    let deleted = call(
        &s,
        "entity.delete",
        json!({"id":student["id"],"expectedRevision":1}),
    );
    assert!(deleted["deletedAt"].is_string());
    assert_eq!(
        call(&s, "entity.list", json!({"kind":"student"}))["total"],
        0
    );
    assert_eq!(
        call(
            &s,
            "entity.list",
            json!({"kind":"student","includeDeleted":true})
        )["total"],
        1
    );
    let restored = call(
        &s,
        "entity.restore",
        json!({"id":student["id"],"expectedRevision":2}),
    );
    assert_eq!(restored["revision"], 3);
    assert!(restored["deletedAt"].is_null());
}

#[test]
fn confirming_without_a_class_uses_each_students_only_current_class() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let put = |kind, data| call(&store, "entity.put", json!({"kind":kind,"data":data}))["id"].clone();
    let a = put("class", json!({"name":"三班"}));
    let b = put("class", json!({"name":"四班"}));
    let past = put("class", json!({"name":"上学期","archived":true}));
    let only = put("student", json!({"name":"甲","classIds":[a,past]}));
    let shared = put("student", json!({"name":"乙","classIds":[a,b]}));
    let archive = |class: Option<&Value>| {
        let mut source = json!({"source":"text","status":"draft","text":"同学表现"});
        if let Some(id) = class { source["classId"] = id.clone(); }
        let id = put("record", source);
        call(&store, "records.confirm", json!({"recordId":id,"observations":[
            {"studentId":only,"summary":"独立完成","todos":["回访"]},
            {"studentId":shared,"summary":"主动提问","todos":["回复"]},
            {"candidateName":"尚未关联","summary":"小组发言","todos":["确认姓名"]}
        ]}))
    };
    let result = archive(None);
    for kind in ["todos", "events"] {
        assert_eq!(result[kind][0]["data"]["classId"], a);
        assert!(result[kind][1]["data"]["classId"].is_null());
        assert!(result[kind][2]["data"]["classId"].is_null());
    }
    assert_eq!(archive(Some(&a))["events"][1]["data"]["classId"], a);
}

#[test]
fn confirmation_is_atomic_preserves_raw_text_and_is_repeat_safe() {
    let d = tempfile::tempdir().unwrap();
    let s = Store::open(d.path()).unwrap();
    let r = call(
        &s,
        "entity.put",
        json!({"kind":"record","data":{"text":"原文永不丢失","source":"text","status":"pending","observationDraft":{"observations":[{"summary":"尚未确认的草案"}]}}}),
    );
    let p = json!({"recordId":r["id"],"observations":[{"candidateName":"同名同学","summary":"主动回答问题","todos":["跟进"]}]});
    assert!(s.dispatch("records.confirm",json!({"recordId":r["id"],"observations":[{"summary":"临时"},{"summary":""}]})).is_err());
    assert_eq!(call(&s,"entity.get",json!({"id":r["id"]}))["data"]["observationDraft"],r["data"]["observationDraft"]);
    let result = call(&s, "records.confirm", p.clone());
    assert!(result["record"]["data"].get("observationDraft").is_none());
    assert_eq!(result["events"].as_array().unwrap().len(), 1);
    assert_eq!(result["todos"].as_array().unwrap().len(), 1);
    assert_eq!(result["record"]["data"]["text"], "原文永不丢失");
    assert_eq!(result["record"]["data"]["status"], "confirmed");
    assert!(s.dispatch("records.confirm", p).is_err());
    assert_eq!(call(&s, "entity.list", json!({"kind":"event"}))["total"], 1);
}

#[test]
fn confirming_after_a_student_is_archived_preserves_the_original_relationship() {
    let d = tempfile::tempdir().unwrap();
    let s = Store::open(d.path()).unwrap();
    call(&s,"entity.put",json!({"id":"former","kind":"student","data":{"name":"已转班学生","classIds":[]}}));
    let r=call(&s,"entity.put",json!({"kind":"record","data":{"text":"同学完成展示","status":"pending","source":"text","studentIds":["former"]}}));
    call(&s,"entity.delete",json!({"id":"former","expectedRevision":1}));
    let invalid=json!({"recordId":r["id"],"observations":[{"summary":"新关联被归档的学生","studentId":"former"}]});
    assert!(s.dispatch("records.confirm",invalid).is_err());
    let saved=call(&s,"records.confirm",json!({"recordId":r["id"],"observations":[{"summary":"保留原始记录"}]}));
    assert_eq!(saved["record"]["data"]["studentIds"],json!(["former"]));
    assert_eq!(saved["events"].as_array().unwrap().len(),1);
}

#[test]
fn pending_observations_use_the_same_status_in_lists_and_summary() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let observations = json!({"observations":[{"summary":"主动回答问题"}]});
    for (id, status, draft) in [
        ("raw", "draft", Value::Null),
        ("empty", "draft", json!({"observations":[]})),
        ("prepared", "draft", observations.clone()),
        ("manual", "pending", Value::Null),
        ("archived", "confirmed", observations.clone()),
    ] {
        let mut data = json!({"text":id, "source":"text", "status":status});
        if !draft.is_null() {
            data["observationDraft"] = draft;
        }
        call(&store, "entity.put", json!({"kind":"record","id":id,"data":data}));
    }
    let list = |status, offset| call(&store, "entity.list",
        json!({"kind":"record","filters":{"status":status},"limit":1,"offset":offset}));
    let summary = || call(&store, "workspace.summary", json!({}))["pendingRecords"].clone();
    let first = list("pending", 0);
    let second = list("pending", 1);
    assert_eq!(first["total"], 2);
    assert_eq!(second["total"], summary());
    let mut ids = [first["items"][0]["id"].as_str().unwrap(), second["items"][0]["id"].as_str().unwrap()];
    ids.sort();
    assert_eq!(ids, ["manual", "prepared"]);
    assert_eq!(list("draft", 0)["total"], 2);
    assert_eq!(list("confirmed", 0)["items"][0]["id"], "archived");
    let prepared = call(&store, "entity.get", json!({"id":"prepared"}));
    assert_eq!(prepared["data"]["status"], "draft");
    assert_eq!(prepared["revision"], 1);

    call(&store, "records.confirm", json!({"recordId":"prepared","observations":observations["observations"]}));
    assert_eq!(summary(), 1);
    call(&store, "entity.delete", json!({"id":"manual"}));
    assert_eq!(summary(), 0);
    assert_eq!(list("pending", 0)["total"], 0);
}

#[test]
fn observation_tag_filter_matches_the_same_student_excludes_deleted_and_paginates() {
    let d = tempfile::tempdir().unwrap();
    let s = Store::open(d.path()).unwrap();
    let a = call(&s, "entity.put", json!({"kind":"student","data":{"name":"甲","classIds":[]}}));
    let b = call(&s, "entity.put", json!({"kind":"student","data":{"name":"乙","classIds":[]}}));
    let r = call(&s, "entity.put", json!({"kind":"record","data":{"text":"课堂记录","source":"text","status":"draft"}}));
    let observations = json!([
        {"summary":"同桌交流","studentId":a["id"],"tags":["同伴关系","原有标签"]},
        {"summary":"回答提问","studentId":b["id"],"tags":["课堂参与"]},
        {"summary":"小组讨论","tags":["课堂参与"]}
    ]);
    let confirmed = call(&s, "records.confirm", json!({"recordId":r["id"],"observations":observations}));
    let list = |kind: &str, student: &Value, tag: &str| call(&s,"entity.list",json!({"kind":kind,"studentId":student,"filters":{"observationTag":tag}}));
    assert_eq!(list("record",&a["id"],"课堂参与")["total"], 0);
    assert_eq!(list("record",&a["id"],"原有标签")["total"], 1);
    let page = call(&s,"entity.list",json!({"kind":"event","filters":{"observationTag":"课堂参与","recordId":r["id"]},"limit":1,"offset":1}));
    assert_eq!(page["total"], 2);
    assert_eq!(page["items"].as_array().unwrap().len(), 1);
    call(&s,"entity.delete",json!({"id":confirmed["events"][1]["id"]}));
    assert_eq!(list("record",&b["id"],"课堂参与")["total"], 0);
    assert_eq!(list("record",&Value::Null,"课堂参与")["total"], 1);
}

#[test]
fn attachment_bytes_are_copied_hashed_and_tampering_is_rejected() {
    let d = tempfile::tempdir().unwrap();
    let source = tempfile::tempdir().unwrap();
    let s = Store::open(d.path()).unwrap();
    let path = source.path().join("note.txt");
    std::fs::write(&path, b"teacher attachment").unwrap();
    let a = s.import_attachment(&path).unwrap();
    assert_eq!(a["size"], 18);
    std::fs::remove_file(path).unwrap();
    let copy = s.resolve_attachment(a["id"].as_str().unwrap()).unwrap();
    assert_eq!(std::fs::read(&copy).unwrap(), b"teacher attachment");
    assert!(s.resolve_attachment("../../etc/passwd").is_err());
    std::fs::write(copy, b"tampered").unwrap();
    assert!(s.resolve_attachment(a["id"].as_str().unwrap()).is_err());
}

#[test]
fn demo_is_explicit_removable_and_does_not_remove_user_entities() {
    let d = tempfile::tempdir().unwrap();
    let s = Store::open(d.path()).unwrap();
    let user = call(
        &s,
        "entity.put",
        json!({"kind":"class","data":{"name":"real class"}}),
    );
    call(&s, "workspace.demo", json!({}));
    assert!(
        call(&s, "entity.list", json!({}))["total"]
            .as_u64()
            .unwrap()
            > 1
    );
    call(&s, "workspace.demo", json!({"remove":true}));
    assert_eq!(call(&s, "entity.list", json!({}))["total"], 1);
    assert!(call(&s, "entity.get", json!({"id":user["id"]}))["deletedAt"].is_null());
}

#[test]
fn business_filters_apply_before_pagination_and_total_count() {
    let d = tempfile::tempdir().unwrap();
    let s = Store::open(d.path()).unwrap();
    for (date, status) in [
        ("2026-11-28", "planned"),
        ("2026-11-29", "planned"),
        ("2026-11-30", "completed"),
        ("2026-12-01", "planned"),
    ] {
        call(
            &s,
            "entity.put",
            json!({"kind":"lesson","data":{"title":"课程","date":date,"status":status}}),
        );
    }
    let result = call(
        &s,
        "entity.list",
        json!({"kind":"lesson","filters":{"status":"planned","dateFrom":"2026-11-29","dateTo":"2026-11-30"},"limit":1,"offset":1}),
    );
    assert_eq!(result["total"], 1);
    assert_eq!(result["items"], json!([]));
    assert_eq!(
        call(
            &s,
            "entity.list",
            json!({"kind":"lesson","filters":{"date":"2026-11-30"}})
        )["items"][0]["data"]["status"],
        "completed"
    );
    for done in [true, false] {
        call(
            &s,
            "entity.put",
            json!({"kind":"todo","data":{"content":"follow up","done":done}}),
        );
    }
    assert_eq!(
        call(
            &s,
            "entity.list",
            json!({"kind":"todo","filters":{"done":false}})
        )["total"],
        1
    );
    call(&s, "entity.put", json!({"kind":"lesson","data":{"title":"临时调课","date":"2026-11-30","status":"planned","upstream":{"namespace":"teacher-workbench-v3","collection":"changes"}}}));
    let plans = call(&s, "entity.list", json!({"kind":"lesson","filters":{"date":"2026-11-30","lessonPlansOnly":true},"limit":1}));
    assert_eq!(plans["total"], 1);
    assert_eq!(plans["items"][0]["data"]["title"], "课程");
    for due in ["2026-12-03", "2026-12-01T00:00:00+08:00"] {
        call(&s, "entity.put", json!({"kind":"todo","data":{"content":"有截止日期","done":false,"dueAt":due}}));
    }
    let first = call(&s, "entity.list", json!({"kind":"todo","filters":{"done":false},"orderBy":"dueAt","limit":1}));
    assert_eq!(first["total"], 3);
    assert_eq!(first["items"][0]["data"]["dueAt"], "2026-12-01T00:00:00+08:00");
    let last = call(&s, "entity.list", json!({"kind":"todo","filters":{"done":false},"orderBy":"dueAt","offset":2}));
    assert!(last["items"][0]["data"].get("dueAt").is_none());
    assert!(s
        .dispatch("entity.list", json!({"filters":{"dateFrom":"not-a-date"}}))
        .is_err());
    assert!(s
        .dispatch(
            "entity.list",
            json!({"filters":{"sql":"DROP TABLE entities"}})
        )
        .is_err());
}

#[test]
fn paper_candidates_include_only_reviewed_questions_before_pagination() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    for reviewed in [json!(false), json!(true), json!(true)] {
        call(&store, "entity.put", json!({"kind":"question","data":{"stem":"题目","type":"short","answer":"答案","reviewed":reviewed}}));
    }
    let result = call(&store, "entity.list", json!({"kind":"question","filters":{"reviewed":true},"limit":1,"offset":1}));
    assert_eq!(result["total"], 2);
    assert_eq!(result["items"].as_array().unwrap().len(), 1);
    assert_eq!(result["items"][0]["data"]["reviewed"], true);
    assert!(store.dispatch("entity.list", json!({"filters":{"reviewed":"true"}})).is_err());
}

#[test]
fn recycle_bin_has_an_accurate_total_before_pagination() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    for index in 0..5 {
        let entity = call(&store, "entity.put", json!({"kind":"class","data":{"name":format!("Class {index}")}}));
        if index < 3 { call(&store, "entity.delete", json!({"id":entity["id"]})); }
    }
    let deleted = call(&store, "entity.list", json!({"filters":{"deleted":true},"limit":1,"offset":1}));
    assert_eq!(deleted["total"], 3);
    assert_eq!(deleted["items"].as_array().unwrap().len(), 1);
    assert!(deleted["items"][0]["deletedAt"].is_string());
    assert_eq!(call(&store, "entity.list", json!({"includeDeleted":true,"filters":{"deleted":false}}))["total"], 2);
    assert!(store.dispatch("entity.list", json!({"filters":{"deleted":"yes"}})).is_err());
}

#[test]
fn refuses_foreign_or_unversioned_databases_without_initializing_them() {
    for version in [0, 1, 2] {
        let d = tempfile::tempdir().unwrap();
        let db = d.path().join("classmemo.sqlite");
        rusqlite::Connection::open(&db).unwrap().execute_batch(&format!(
            "CREATE TABLE unrelated(value TEXT); INSERT INTO unrelated VALUES ('keep'); PRAGMA user_version={version};"
        )).unwrap();
        let original = std::fs::read(&db).unwrap();
        assert!(Store::open(d.path()).is_err());
        assert_eq!(std::fs::read(&db).unwrap(), original);
        assert!(!d.path().join("private").exists());
        assert!(!d.path().join("attachments").exists());
    }
}
