use base64::{engine::general_purpose::STANDARD, Engine};
use classmemo_core::Store;
use serde_json::{json, Value};
use std::fs;

fn lesson(student: &str, teacher: &str) -> Value {
    json!({"id":"lesson-drawing","kind":"lesson","data":{
        "title":"几何","date":"2026-12-18","status":"planned",
        "segments":[{"name":"作图","minutes":5,"slideId":"slide1"}],
        "slides":[{"id":"slide1","title":"三角形","body":"连接两点","notes":"投影时请勿显示",
            "figureIds":[student],"teacherFigureIds":[teacher]}]
    }})
}

fn paper(student: &str, teacher: &str) -> Value {
    json!({"id":"paper-drawing","kind":"paper","data":{
        "title":"几何练习","items":[{"questionId":"first","points":5,"question":{
            "type":"short","stem":"连接两点","answer":"见图","reviewed":true,
            "figureAttachmentIds":[student],"answerFigureAttachmentIds":[teacher]
        }}]
    }})
}

#[test]
fn nested_figure_references_must_be_available_even_after_the_bank_source_is_removed() {
    for entity in [lesson, paper] {
        for missing in [0, 1] {
            let d = tempfile::tempdir().unwrap();
            let store = Store::open(d.path().join("source")).unwrap();
            let path = d.path().join("one.png");
            fs::write(&path, STANDARD.decode(BLACK).unwrap()).unwrap();
            let file = store.import_attachment(&path).unwrap();
            let mut ids = [file["id"].as_str().unwrap(); 2];
            ids[missing] = "not-yet-synced";
            store
                .dispatch("entity.put", entity(ids[0], ids[1]))
                .unwrap();
            let output = d.path().join("export");
            let error = store
                .dispatch("workspace.backup", json!({"path":output}))
                .unwrap_err();
            assert!(error.to_string().contains("附件不完整"), "{error}");
            assert!(!output.exists());
        }
    }
}

// Two distinct one-pixel PNGs let us verify that the public and private images
// are not swapped, lost or aliased after a backup and a restore to a new store.
const BLACK: &str =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC";
const WHITE: &str =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC";

#[test]
fn restore_preserves_the_two_layers_and_the_timer_binding() {
    let d = tempfile::tempdir().unwrap();
    let store = Store::open(d.path().join("source")).unwrap();
    let images = [("student.png", BLACK), ("teacher.png", WHITE)].map(|(filename, encoded)| {
        let path = d.path().join(filename);
        let bytes = STANDARD.decode(encoded).unwrap();
        fs::write(&path, &bytes).unwrap();
        let meta = store.import_attachment(&path).unwrap();
        (meta["id"].as_str().unwrap().to_string(), bytes)
    });
    let rows = [
        lesson(&images[0].0, &images[1].0),
        paper(&images[0].0, &images[1].0),
    ];
    for row in &rows {
        store.dispatch("entity.put", row.clone()).unwrap();
    }
    let backup = d.path().join("backup");
    let target = d.path().join("restored");
    store
        .dispatch("workspace.backup", json!({"path":backup}))
        .unwrap();
    let result = store
        .dispatch(
            "internal.stageRestore",
            json!({"path":backup,"destination":target}),
        )
        .unwrap();
    assert_eq!(result["attachments"], 2);
    let fresh = Store::open(target).unwrap();
    for row in rows {
        let saved = fresh
            .dispatch("entity.get", json!({"id":row["id"]}))
            .unwrap();
        assert_eq!(saved["data"], row["data"]);
    }
    for (id, bytes) in images {
        assert_eq!(
            fs::read(fresh.resolve_attachment(&id).unwrap()).unwrap(),
            bytes
        );
    }
}
