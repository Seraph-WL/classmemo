use classmemo_core::Store;
use serde_json::{json, Value};
use std::fs;

#[test]
fn recording_import_preserves_context_and_never_replaces_or_resurrects_matching_records() {
    let dir = tempfile::tempdir().unwrap();
    let device = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let call = |method, p: Value| store.dispatch(method, p).unwrap();
    call("entity.put", json!({"kind":"class","id":"a","data":{"name":"一班"}}));
    call("entity.put", json!({"kind":"student","id":"s","data":{"name":"学生","classIds":["a"]}}));
    let path = device.path().join("周三课间.wav");
    fs::write(&path, b"recording contents").unwrap();
    let row = call("internal.importRecording", json!({"path":path,"classId":"a","studentId":"s"}));
    let id = &row["recordId"];
    assert_eq!(row["state"], "saved");
    let mut rec = call("entity.get", json!({"id":id}));
    assert_eq!(rec["data"]["title"], "周三课间.wav");
    assert_eq!(rec["data"]["studentIds"], json!(["s"]));
    assert_eq!(rec["data"]["classId"], "a");
    rec["data"]["title"] = json!("老师重新命名");
    call("entity.put", json!({"kind":"record","id":id,"data":rec["data"],"expectedRevision":1}));
    let moved = device.path().join("新文件名.wav");
    fs::rename(path, &moved).unwrap();
    let duplicate = call("internal.importRecording", json!({"path":moved}));
    assert_eq!(duplicate["state"], "existing");
    assert_eq!(&duplicate["recordId"], id);
    assert_eq!(call("entity.get", json!({"id":id}))["data"]["title"], "老师重新命名");
    assert_eq!(call("attachments.list", json!({})).as_array().unwrap().len(), 1);
    call("entity.delete", json!({"id":id,"expectedRevision":2}));
    assert_eq!(call("internal.importRecording", json!({"path":moved}))["state"], "trashed");
    assert_eq!(call("entity.list", json!({"kind":"record"}))["total"], 0);
}
