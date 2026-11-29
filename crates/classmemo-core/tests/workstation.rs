use classmemo_core::Store;
use serde_json::{json, Value};

fn data(value: Value) -> Value {
    json!({"namespace":"teacher-workbench-v3","collection":"homework","key":"hw-1","value":value})
}

#[test]
fn workstation_preserves_latex_and_answer_labels_without_interpreting_them_as_paths() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let value = data(json!({"formula":"\\frac{1}{2}","answer":"A: 解析","ordinaryKey":true}));
    let saved = store.dispatch("entity.put",json!({"kind":"workstation","data":value})).unwrap();
    assert_eq!(saved["data"],value);
}

#[test]
fn workstation_values_keep_links_revisions_and_tombstones_after_reopen() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    store
        .dispatch(
            "entity.put",
            json!({"id":"class-a","kind":"class","data":{"name":"一班"}}),
        )
        .unwrap();
    store.dispatch("entity.put", json!({"id":"student-a","kind":"student","data":{"name":"小明","classIds":["class-a"]}})).unwrap();
    let mut value = data(
        json!({"title":"周末练习","flags":[true,null,4.5],"key":true,"nested":{"futureField":{"enabled":false}}}),
    );
    value["classId"] = json!("class-a");
    value["studentId"] = json!("student-a");
    value["attachmentIds"] = json!(["picture-a"]);
    let first = store
        .dispatch(
            "entity.put",
            json!({"id":"work-a","kind":"workstation","data":value}),
        )
        .unwrap();
    assert_eq!(first["revision"], 1);
    assert_eq!(
        store
            .dispatch(
                "entity.list",
                json!({"kind":"workstation","classId":"class-a","studentId":"student-a"})
            )
            .unwrap()["total"],
        1
    );
    let mut updated = value.clone();
    updated["value"]["title"] = json!("修订后的练习");
    let second = store
        .dispatch(
            "entity.put",
            json!({"id":"work-a","kind":"workstation","expectedRevision":1,"data":updated}),
        )
        .unwrap();
    assert_eq!(second["revision"], 2);
    assert!(store
        .dispatch(
            "entity.put",
            json!({"id":"work-a","kind":"workstation","expectedRevision":1,"data":value})
        )
        .is_err());
    store
        .dispatch("entity.delete", json!({"id":"work-a","expectedRevision":2}))
        .unwrap();
    drop(store);
    let store = Store::open(dir.path()).unwrap();
    assert_eq!(
        store
            .dispatch("entity.list", json!({"kind":"workstation"}))
            .unwrap()["total"],
        0
    );
    let restored = store
        .dispatch(
            "entity.restore",
            json!({"id":"work-a","expectedRevision":3}),
        )
        .unwrap();
    assert_eq!(restored["revision"], 4);
    assert_eq!(restored["data"], updated);
    assert_eq!(
        store.dispatch("sync.status", json!({})).unwrap()["pending"],
        6
    );
}

#[test]
fn workstation_rejects_credentials_paths_and_malformed_envelopes_atomically() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    // This valid write makes unsupported-kind rejection insufficient to pass the test.
    store
        .dispatch(
            "entity.put",
            json!({"kind":"workstation","data":data(Value::Null)}),
        )
        .unwrap();
    let mut invalid = vec![
        data(json!({"nested":[{"API-Key":"should-not-sync"}]})),
        data(json!({"credentials":{"value":"private"}})),
        data(json!({"token":"private"})),
        data(json!({"media":"file:///home/teacher/photo.png"})),
        data(json!({"nested":["C:\\Users\\teacher\\photo.png"]})),
        data(json!({"filePath":"../private/model.bin"})),
        data(json!({"image":"/home/teacher/photo.png"})),
        data(json!({"image":"\\\\server\\share\\photo.png"})),
    ];
    for (field, value) in [
        ("namespace", json!("other-app")),
        ("collection", json!("apiKey")),
        ("collection", json!("")),
        ("key", json!("modelPath")),
        ("key", json!("x".repeat(513))),
        ("attachmentIds", json!(["../photo"])),
        ("classId", json!("missing-class")),
        ("extra", json!(true)),
    ] {
        let mut candidate = data(json!({"title":"课后练习"}));
        candidate[field] = value;
        invalid.push(candidate);
    }
    let mut missing = data(json!(1));
    missing.as_object_mut().unwrap().remove("value");
    invalid.push(missing);
    for invalid_data in invalid {
        assert!(store.dispatch("entity.batch", json!({"operations":[
            {"method":"entity.put","params":{"kind":"class","data":{"name":"must rollback"}}},
            {"method":"entity.put","params":{"kind":"workstation","data":invalid_data}}
        ]})).is_err(), "unsafe extension accepted");
    }
    assert_eq!(
        store.dispatch("entity.list", json!({})).unwrap()["total"],
        1
    );
    assert_eq!(
        store.dispatch("sync.status", json!({})).unwrap()["pending"],
        1
    );
}

#[test]
fn large_batches_are_bounded_and_a_late_revision_conflict_rolls_back_every_write() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let operations: Vec<_> = (0..1200).map(|n| json!({"method":"entity.put","params":{"id":format!("item-{n}"),"kind":"class","data":{"name":format!("班级{n}")}}})).collect();
    let result = store
        .dispatch("entity.batch", json!({"operations":operations}))
        .unwrap();
    assert_eq!(result["results"].as_array().unwrap().len(), 1200);
    let mut changes: Vec<_> = (0..1200).map(|n| json!({"method":"entity.put","params":{"id":format!("item-{n}"),"kind":"class","expectedRevision":1,"data":{"name":"changed"}}})).collect();
    changes[1199]["params"]["expectedRevision"] = json!(0);
    assert!(store
        .dispatch("entity.batch", json!({"operations":changes}))
        .is_err());
    assert_eq!(
        store
            .dispatch("entity.get", json!({"id":"item-0"}))
            .unwrap()["data"]["name"],
        "班级0"
    );
    assert_eq!(
        store.dispatch("sync.status", json!({})).unwrap()["pending"],
        1200
    );
    let too_many = vec![json!({"method":"entity.delete","params":{"id":"item-0"}}); 10_001];
    assert!(store
        .dispatch("entity.batch", json!({"operations":too_many}))
        .is_err());
    let oversized = vec![
        json!({"method":"entity.put","params":{"kind":"class","data":{"name":"large","note":"x".repeat(950_000)}}});
        8
    ];
    assert!(store
        .dispatch("entity.batch", json!({"operations":oversized}))
        .is_err());
    assert_eq!(
        store.dispatch("entity.list", json!({})).unwrap()["total"],
        1200
    );
    assert_eq!(
        store.dispatch("sync.status", json!({})).unwrap()["pending"],
        1200
    );
}

#[test]
fn batch_response_size_is_checked_before_committing_and_does_not_break_the_rpc_reader() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let params = json!({"operations":(0..10_000).map(|n| json!({"method":"entity.put","params":{"id":format!("large-result-{n}"),"kind":"class","data":{"name":"x".repeat(600)}}})).collect::<Vec<_>>()});
    assert!(serde_json::to_vec(&params).unwrap().len() < 7 * 1024 * 1024);
    assert!(store.dispatch("entity.batch", params).is_err());
    assert_eq!(store.dispatch("entity.list", json!({})).unwrap()["total"], 0);
    assert_eq!(store.dispatch("sync.status", json!({})).unwrap()["pending"], 0);
}
