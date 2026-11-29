//! Opt-in acceptance: real public model download, local ONNX inference, and removal.
//! No paid APIs or user credentials. Downloads roughly 160 MiB; uses a temporary store.
#![cfg(feature = "local-asr")]
use classmemo_ai::AiService;
use classmemo_core::Store;
use serde_json::{json, Value};
use std::{sync::Arc, time::Duration};

async fn wait(ai: &AiService, id: &str) -> Value {
    for _ in 0..1200 {
        let tasks = ai.dispatch("tasks.list", json!({})).await.unwrap();
        let task = tasks
            .as_array()
            .unwrap()
            .iter()
            .find(|t| t["id"] == id)
            .unwrap()
            .clone();
        if ["completed", "failed", "cancelled"].contains(&task["status"].as_str().unwrap()) {
            return task;
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
    panic!("native acceptance task exceeded ten minutes");
}

#[tokio::test]
#[ignore = "Downloads a real public SenseVoice model and runs ONNX inference"]
async fn installs_transcribes_official_audio_and_removes_model() {
    let directory = tempfile::tempdir().unwrap();
    let store = Arc::new(Store::open(directory.path()).unwrap());
    let ai = AiService::new(
        store.clone(),
        Arc::new(|event| {
            if event["type"] == "task.updated" {
                eprintln!(
                    "{} {} {}",
                    event["task"]["kind"], event["task"]["status"], event["task"]["message"]
                );
            }
        }),
    )
    .unwrap();
    let id = "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8";
    let installed = ai
        .dispatch("models.install", json!({"id":id}))
        .await
        .unwrap();
    let installed = wait(&ai, installed["id"].as_str().unwrap()).await;
    assert_eq!(installed["status"], "completed", "{installed}");
    let model = directory.path().join("models").join(id);
    assert!(model.join("model.int8.onnx").is_file());
    let attachment = store
        .import_attachment(&model.join("test_wavs/zh.wav"))
        .unwrap();
    ai.dispatch("providers.save",json!({"profile":{"id":"native","name":"Native acceptance","location":"local","protocol":"sherpa-onnx","capabilities":["asr"],"defaults":["asr"],"model":"sense_voice","modelPath":model,"language":"zh","enabled":true}})).await.unwrap();
    let transcript = ai
        .dispatch("audio.import", json!({"attachmentId":attachment["id"]}))
        .await
        .unwrap();
    let transcript = wait(&ai, transcript["id"].as_str().unwrap()).await;
    assert_eq!(transcript["status"], "completed", "{transcript}");
    let text = transcript["result"]["transcript"].as_str().unwrap();
    eprintln!("Official Chinese fixture transcript: {text}");
    assert!(text.chars().count() > 10);
    ai.dispatch("models.remove", json!({"id":id}))
        .await
        .unwrap();
    assert!(!model.exists());
    assert!(store
        .resolve_attachment(attachment["id"].as_str().unwrap())
        .unwrap()
        .exists());
}
