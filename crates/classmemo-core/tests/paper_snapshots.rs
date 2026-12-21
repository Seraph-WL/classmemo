use classmemo_core::Store;
use serde_json::json;

#[test]
fn bank_references_freeze_the_whole_question_at_insert_time() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let q =
        json!({"type":"single","stem":"原题","options":["甲","乙"],"answer":"甲","reviewed":true});
    store
        .dispatch(
            "entity.put",
            json!({"id":"source","kind":"question","data":q}),
        )
        .unwrap();
    store.dispatch("entity.put", json!({"id":"published","kind":"paper","data":{"title":"练习","items":[{"questionId":"source","points":3}]}})).unwrap();
    store.dispatch("entity.put",json!({"id":"source","kind":"question","data":{"type":"fill","stem":"改后","answer":"乙"}})).unwrap();
    let stored = store
        .dispatch("entity.get", json!({"id":"published"}))
        .unwrap();
    assert_eq!(stored["data"]["items"][0]["question"], q);
    assert_eq!(stored["data"]["items"][0]["points"], 3);
}
