use classmemo_ai::AiService;
use classmemo_core::Store;
use serde_json::{json, Value};
use std::{
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

fn setup() -> (tempfile::TempDir, Arc<Store>, AiService) {
    let dir = tempfile::tempdir().unwrap();
    let store = Arc::new(Store::open(dir.path()).unwrap());
    let ai = AiService::new(store.clone(), Arc::new(|_| {})).unwrap();
    (dir, store, ai)
}

async fn server(
    body: Vec<u8>,
    content_type: &'static str,
    delay: Duration,
) -> (String, Arc<Mutex<Vec<u8>>>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let request = Arc::new(Mutex::new(Vec::new()));
    let capture = request.clone();
    tokio::spawn(async move {
        let (mut stream, _) = listener.accept().await.unwrap();
        let mut bytes = Vec::new();
        let mut block = [0; 8192];
        loop {
            let n = stream.read(&mut block).await.unwrap_or(0);
            if n == 0 {
                break;
            }
            bytes.extend_from_slice(&block[..n]);
            if let Some(end) = bytes.windows(4).position(|w| w == b"\r\n\r\n") {
                let headers = String::from_utf8_lossy(&bytes[..end]).to_lowercase();
                let len = headers
                    .lines()
                    .find_map(|line| {
                        line.strip_prefix("content-length:")
                            .and_then(|x| x.trim().parse::<usize>().ok())
                    })
                    .unwrap_or(0);
                if bytes.len() >= end + 4 + len {
                    break;
                }
            }
        }
        *capture.lock().unwrap() = bytes;
        tokio::time::sleep(delay).await;
        let header = format!("HTTP/1.1 200 OK\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
        let _ = stream.write_all(header.as_bytes()).await;
        let _ = stream.write_all(&body).await;
    });
    (url, request)
}

async fn save_provider(ai: &AiService, base: &str, capability: &str, protocol: &str) {
    ai.dispatch("providers.save", json!({"profile":{"id":capability,"name":"Test provider","location":"local","protocol":protocol,"baseUrl":base,"model":"test-model","capabilities":[capability],"defaults":[capability],"enabled":true},"apiKey":"test-secret"})).await.unwrap();
}

fn wav(path: &std::path::Path) {
    let mut w = hound::WavWriter::create(
        path,
        hound::WavSpec {
            channels: 1,
            sample_rate: 16000,
            bits_per_sample: 16,
            sample_format: hound::SampleFormat::Int,
        },
    )
    .unwrap();
    for _ in 0..1600 {
        w.write_sample(0i16).unwrap();
    }
    w.finalize().unwrap();
}

async fn terminal(ai: &AiService, id: &str) -> Value {
    for _ in 0..100 {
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
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    panic!("task did not finish");
}

#[tokio::test]
async fn credentials_stay_private_and_survive_profile_edits() {
    let (dir, store, ai) = setup();
    save_provider(&ai, "http://127.0.0.1:42/v1", "text", "openai-compatible").await;
    let profile = ai.dispatch("providers.list", json!({})).await.unwrap();
    assert!(!profile.to_string().contains("test-secret"));
    assert_eq!(profile[0]["hasCredential"], true);
    ai.dispatch("providers.save", json!({"profile":profile[0]}))
        .await
        .unwrap();
    let reopened = AiService::new(store, Arc::new(|_| {})).unwrap();
    assert_eq!(
        reopened
            .dispatch("providers.list", json!({}))
            .await
            .unwrap()[0]["hasCredential"],
        true
    );
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            std::fs::metadata(dir.path().join("private/ai-credentials.json"))
                .unwrap()
                .permissions()
                .mode()
                & 0o777,
            0o600
        );
    }
}

#[tokio::test]
async fn text_organizing_uses_real_request_and_never_confirms_ambiguous_students() {
    let (_dir, store, ai) = setup();
    for _ in 0..2 {
        store
            .dispatch(
                "entity.put",
                json!({"kind":"student","data":{"name":"李明","classIds":[]}}),
            )
            .unwrap();
    }
    let record = store.dispatch("entity.put",json!({"kind":"record","data":{"text":"李明今天主动帮助同学","source":"text","status":"pending"}})).unwrap();
    let response = json!({"choices":[{"message":{"content":"{\"observations\":[{\"candidateName\":\"李明\",\"studentId\":\"invented\",\"summary\":\"主动帮助同学\"}],\"summary\":\"课堂观察\"}"}}]});
    let (url, request) = server(
        response.to_string().into_bytes(),
        "application/json",
        Duration::ZERO,
    )
    .await;
    save_provider(&ai, &format!("{url}/v1"), "text", "openai-compatible").await;
    let result = ai
        .dispatch("records.organize", json!({"recordId":record["id"]}))
        .await
        .unwrap();
    assert!(
        result["observations"][0].get("studentId").is_none()
            || result["observations"][0]["studentId"].is_null()
    );
    assert_eq!(result["observations"][0]["candidateName"], "李明");
    let raw = String::from_utf8(request.lock().unwrap().clone()).unwrap();
    assert!(raw.starts_with("POST /v1/chat/completions "));
    assert!(raw.contains("李明今天主动帮助同学"));
    assert_eq!(
        store
            .dispatch("entity.get", json!({"id":record["id"]}))
            .unwrap()["data"]["status"],
        "pending"
    );
    assert_eq!(
        store
            .dispatch("entity.list", json!({"kind":"event"}))
            .unwrap()["total"],
        0
    );
}

#[tokio::test]
async fn imported_audio_uses_multipart_and_preserves_original_attachment() {
    let (dir, store, ai) = setup();
    let audio = dir.path().join("input.wav");
    wav(&audio);
    let attachment = store.import_attachment(&audio).unwrap();
    let (url, request) = server(
        r#"{"text":"今天大家认真听课。"}"#.as_bytes().to_vec(),
        "application/json",
        Duration::ZERO,
    )
    .await;
    save_provider(&ai, &format!("{url}/v1"), "asr", "openai-compatible").await;
    let task = ai
        .dispatch("audio.import", json!({"attachmentId":attachment["id"]}))
        .await
        .unwrap();
    let task = terminal(&ai, task["id"].as_str().unwrap()).await;
    assert_eq!(task["status"], "completed", "{task}");
    let record = store
        .dispatch("entity.get", json!({"id":task["result"]["recordId"]}))
        .unwrap();
    assert_eq!(record["data"]["attachmentId"], attachment["id"]);
    assert_eq!(record["data"]["transcript"], "今天大家认真听课。");
    let raw = String::from_utf8_lossy(&request.lock().unwrap()).to_string();
    assert!(raw.starts_with("POST /v1/audio/transcriptions "));
    assert!(raw.contains("multipart/form-data"));
    assert!(raw.contains("name=\"file\""));
    assert!(raw.contains("test-model"));
    assert!(store
        .resolve_attachment(attachment["id"].as_str().unwrap())
        .unwrap()
        .exists());
}

#[tokio::test]
async fn retry_transcription_updates_the_same_record_and_rejects_other_sources() {
    let (dir, store, ai) = setup();
    let path = dir.path().join("retry.wav");
    wav(&path);
    let attachment = store.import_attachment(&path).unwrap();
    let record = store.dispatch("entity.put", json!({"kind":"record","data":{"title":"原来的录音","source":"recording","status":"pending","text":"教师已经校对的正文","transcript":"第一次部分转写","attachmentId":attachment["id"]}})).unwrap();
    let (url, _) = server(br#"{"text":"complete retry transcript"}"#.to_vec(), "application/json", Duration::ZERO).await;
    save_provider(&ai, &format!("{url}/v1"), "asr", "openai-compatible").await;
    let task = ai.dispatch("audio.import", json!({"attachmentId":attachment["id"],"recordId":record["id"]})).await.unwrap();
    let task = terminal(&ai, task["id"].as_str().unwrap()).await;
    assert_eq!(task["status"], "completed", "{task}");
    assert_eq!(task["result"]["recordId"], record["id"]);
    let saved = store.dispatch("entity.get", json!({"id":record["id"]})).unwrap();
    assert_eq!(saved["data"]["text"], "教师已经校对的正文");
    assert_eq!(saved["data"]["transcript"], "complete retry transcript");
    assert_eq!(saved["data"]["source"], "recording");
    assert_eq!(saved["data"]["title"], "原来的录音");
    assert_eq!(store.dispatch("entity.list", json!({"kind":"record"})).unwrap()["total"], 1);

    let other_path = dir.path().join("different.wav");
    std::fs::write(&other_path, b"a different original").unwrap();
    let other = store.import_attachment(&other_path).unwrap();
    assert!(ai.dispatch("audio.import", json!({"attachmentId":other["id"],"recordId":record["id"]})).await.is_err());
    let class = store.dispatch("entity.put", json!({"kind":"class","data":{"name":"七年级"}})).unwrap();
    assert!(ai.dispatch("audio.import", json!({"attachmentId":attachment["id"],"recordId":class["id"]})).await.is_err());
    store.dispatch("entity.delete", json!({"id":record["id"],"expectedRevision":saved["revision"]})).unwrap();
    assert!(ai.dispatch("audio.import", json!({"attachmentId":attachment["id"],"recordId":record["id"]})).await.is_err());
}

#[tokio::test]
async fn unconfigured_asr_fails_without_losing_the_imported_record() {
    let (dir, store, ai) = setup();
    let path = dir.path().join("input.wav");
    wav(&path);
    let attachment = store.import_attachment(&path).unwrap();
    let task = ai
        .dispatch("audio.import", json!({"attachmentId":attachment["id"]}))
        .await
        .unwrap();
    let task = terminal(&ai, task["id"].as_str().unwrap()).await;
    assert_eq!(task["status"], "failed");
    let record = store
        .dispatch("entity.get", json!({"id":task["result"]["recordId"]}))
        .unwrap();
    assert_eq!(record["data"]["attachmentId"], attachment["id"]);
    assert_eq!(record["data"]["text"], "");
    assert!(task["error"].as_str().unwrap().contains("ASR"));
}

#[tokio::test]
async fn cancelling_inflight_transcription_cannot_later_complete_or_overwrite_text() {
    let (dir, store, ai) = setup();
    let path = dir.path().join("input.wav");
    wav(&path);
    let attachment = store.import_attachment(&path).unwrap();
    let (url, request) = server(
        br#"{"text":"late result"}"#.to_vec(),
        "application/json",
        Duration::from_millis(300),
    )
    .await;
    save_provider(&ai, &format!("{url}/v1"), "asr", "openai-compatible").await;
    let task = ai
        .dispatch("audio.import", json!({"attachmentId":attachment["id"]}))
        .await
        .unwrap();
    for _ in 0..100 {
        if !request.lock().unwrap().is_empty() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    ai.dispatch("tasks.cancel", json!({"id":task["id"]}))
        .await
        .unwrap();
    tokio::time::sleep(Duration::from_millis(400)).await;
    let final_task = terminal(&ai, task["id"].as_str().unwrap()).await;
    assert_eq!(final_task["status"], "cancelled");
    let record = store
        .dispatch("entity.get", json!({"id":task["result"]["recordId"]}))
        .unwrap();
    assert_eq!(record["data"]["text"], "");
    assert_eq!(record["data"]["attachmentId"], attachment["id"]);
}

#[tokio::test]
async fn vision_recognition_sends_the_image_and_returns_unreviewed_drafts() {
    let (dir, store, ai) = setup();
    let image = dir.path().join("question.png");
    std::fs::write(&image, b"\x89PNG\r\n\x1a\nfixture").unwrap();
    let attachment = store.import_attachment(&image).unwrap();
    let response = json!({"message":{"content":"{\"questions\":[{\"stem\":\"1+1=?\",\"answer\":\"2\",\"type\":\"short\",\"reviewed\":true}]}"}});
    let (url, request) = server(
        response.to_string().into_bytes(),
        "application/json",
        Duration::ZERO,
    )
    .await;
    save_provider(&ai, &url, "vision", "ollama").await;
    let result = ai
        .dispatch(
            "questions.recognize",
            json!({"attachmentId":attachment["id"]}),
        )
        .await
        .unwrap();
    assert_eq!(result["questions"][0]["reviewed"], false);
    assert_eq!(result["questions"][0]["attachmentIds"][0], attachment["id"]);
    assert_eq!(
        store
            .dispatch("entity.list", json!({"kind":"question"}))
            .unwrap()["total"],
        0
    );
    let raw = String::from_utf8(request.lock().unwrap().clone()).unwrap();
    assert!(raw.starts_with("POST /api/chat "));
    assert!(raw.contains("\"images\":[\"iVBOR"));
}

#[tokio::test]
async fn late_transcription_cannot_reopen_a_teacher_confirmed_record() {
    let (dir, store, ai) = setup();
    let path = dir.path().join("confirmation-race.wav");
    wav(&path);
    let attachment = store.import_attachment(&path).unwrap();
    let (url, request) = server(br#"{"text":"late ASR segment"}"#.to_vec(), "application/json", Duration::from_millis(300)).await;
    save_provider(&ai, &format!("{url}/v1"), "asr", "openai-compatible").await;
    let task = ai.dispatch("audio.import", json!({"attachmentId":attachment["id"]})).await.unwrap();
    for _ in 0..100 {
        if !request.lock().unwrap().is_empty() { break; }
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    assert!(!request.lock().unwrap().is_empty());
    let record_id = task["result"]["recordId"].clone();
    let mut record = store.dispatch("entity.get", json!({"id":record_id})).unwrap();
    record["data"]["text"] = json!("教师已核对的原文");
    let saved = store.dispatch("entity.put", json!({"kind":"record","id":record_id,"data":record["data"],"expectedRevision":record["revision"]})).unwrap();
    let confirmation = json!({"recordId":record_id,"expectedRevision":saved["revision"],"observations":[{"summary":"教师确认的观察","todos":["一次跟进"]}]});
    store.dispatch("records.confirm", confirmation.clone()).unwrap();
    assert_eq!(terminal(&ai, task["id"].as_str().unwrap()).await["status"], "completed");
    let current = store.dispatch("entity.get", json!({"id":record_id})).unwrap();
    assert_eq!(current["data"]["status"], "confirmed");
    assert_eq!(current["data"]["text"], "教师已核对的原文");
    assert_eq!(current["data"]["transcript"], "late ASR segment");
    assert!(store.dispatch("records.confirm", json!({"recordId":record_id,"observations":[{"summary":"不应重复"}]})).is_err());
    assert_eq!(store.dispatch("entity.list", json!({"kind":"event"})).unwrap()["total"], 1);
}

#[tokio::test]
async fn remote_tts_saves_real_wav_and_reports_an_attachment() {
    let (dir, store, ai) = setup();
    let path = dir.path().join("response.wav");
    wav(&path);
    let (url, request) = server(std::fs::read(path).unwrap(), "audio/wav", Duration::ZERO).await;
    save_provider(&ai, &format!("{url}/v1"), "tts", "openai-compatible").await;
    let result = ai
        .dispatch("tts.speak", json!({"text":"请认真听课","voice":"alloy"}))
        .await
        .unwrap();
    let task = terminal(&ai, result["taskId"].as_str().unwrap()).await;
    assert_eq!(task["status"], "completed", "{task}");
    let path = store
        .resolve_attachment(task["result"]["attachmentId"].as_str().unwrap())
        .unwrap();
    assert!(hound::WavReader::open(path).is_ok());
    let raw = String::from_utf8(request.lock().unwrap().clone()).unwrap();
    assert!(raw.starts_with("POST /v1/audio/speech "));
    assert!(raw.contains("请认真听课"));
}

#[tokio::test]
async fn upstream_echoed_credential_never_enters_saved_transcript() {
    let (dir, store, ai) = setup();
    let path = dir.path().join("input.wav");
    wav(&path);
    let attachment = store.import_attachment(&path).unwrap();
    let (url, _) = server(
        json!({"text":"test-secret"}).to_string().into_bytes(),
        "application/json",
        Duration::ZERO,
    )
    .await;
    save_provider(&ai, &format!("{url}/v1"), "asr", "openai-compatible").await;
    let task = ai
        .dispatch("audio.import", json!({"attachmentId":attachment["id"]}))
        .await
        .unwrap();
    let task = terminal(&ai, task["id"].as_str().unwrap()).await;
    let record = store
        .dispatch("entity.get", json!({"id":task["result"]["recordId"]}))
        .unwrap();
    assert!(
        !record.to_string().contains("test-secret"),
        "credential entered syncable record: {record}"
    );
}

#[tokio::test]
async fn restart_recovers_unfinalized_capture_without_losing_manual_text() {
    let (dir, store, ai) = setup();
    let record=store.dispatch("entity.put",json!({"kind":"record","data":{"text":"教师已写的备注","source":"recording","status":"draft"}})).unwrap();
    let path = dir
        .path()
        .join("recordings")
        .join(format!("{}.capture.wav", record["id"].as_str().unwrap()));
    wav(&path);
    let mut bytes = std::fs::read(&path).unwrap();
    bytes[4..8].copy_from_slice(&36u32.to_le_bytes());
    bytes[40..44].copy_from_slice(&0u32.to_le_bytes());
    std::fs::write(&path, &bytes).unwrap();
    drop(ai);
    let _restarted = AiService::new(store.clone(), Arc::new(|_| {})).unwrap();
    let saved = store
        .dispatch("entity.get", json!({"id":record["id"]}))
        .unwrap();
    assert_eq!(saved["data"]["text"], "教师已写的备注");
    assert_eq!(saved["data"]["status"], "pending");
    let audio = store
        .resolve_attachment(saved["data"]["attachmentId"].as_str().unwrap())
        .unwrap();
    assert_eq!(hound::WavReader::open(audio).unwrap().duration(), 1600);
    assert!(!path.exists());
}

#[tokio::test]
async fn anthropic_summary_uses_only_actual_student_sources() {
    let (_dir, store, ai) = setup();
    let student = store
        .dispatch(
            "entity.put",
            json!({"kind":"student","data":{"name":"王玲","classIds":[]}}),
        )
        .unwrap();
    let event=store.dispatch("entity.put",json!({"kind":"event","data":{"studentId":student["id"],"summary":"11月29日主动回答了一道数学题"}})).unwrap();
    let content =
        json!({"summary":"11月29日，王玲主动回答了数学题。","sources":[event["id"]]}).to_string();
    let (url, request) = server(
        json!({"content":[{"type":"text","text":content}]})
            .to_string()
            .into_bytes(),
        "application/json",
        Duration::ZERO,
    )
    .await;
    save_provider(&ai, &format!("{url}/v1"), "text", "anthropic").await;
    let result = ai
        .dispatch("students.summarize", json!({"studentId":student["id"]}))
        .await
        .unwrap();
    assert_eq!(result["sources"], json!([event["id"]]));
    let raw = String::from_utf8(request.lock().unwrap().clone()).unwrap();
    assert!(raw.starts_with("POST /v1/messages "));
    assert!(raw.to_lowercase().contains("x-api-key: test-secret"));
    assert!(raw.contains("主动回答了一道数学题"));
    assert!(store
        .dispatch("entity.get", json!({"id":student["id"]}))
        .unwrap()["data"]
        .get("summary")
        .is_none());
}

#[tokio::test]
async fn unknown_summary_sources_are_rejected_without_saving() {
    let (_dir, store, ai) = setup();
    let student = store
        .dispatch(
            "entity.put",
            json!({"kind":"student","data":{"name":"王玲","classIds":[]}}),
        )
        .unwrap();
    store
        .dispatch(
            "entity.put",
            json!({"kind":"event","data":{"studentId":student["id"],"summary":"完成作业"}}),
        )
        .unwrap();
    let (url,_)=server(json!({"choices":[{"message":{"content":"{\"summary\":\"无来源结论\",\"sources\":[\"invented\"]}"}}]}).to_string().into_bytes(),"application/json",Duration::ZERO).await;
    save_provider(&ai, &format!("{url}/v1"), "text", "openai-compatible").await;
    assert!(ai
        .dispatch("students.summarize", json!({"studentId":student["id"]}))
        .await
        .is_err());
    assert!(store
        .dispatch("entity.get", json!({"id":student["id"]}))
        .unwrap()["data"]
        .get("summary")
        .is_none());
}

#[tokio::test]
async fn assessment_review_validates_paper_points_and_never_saves_a_score() {
    let (dir, store, ai) = setup();
    let image = dir.path().join("answer.png");
    std::fs::write(&image, b"\x89PNG\r\n\x1a\nfixture").unwrap();
    let attachment = store.import_attachment(&image).unwrap();
    let question = store
        .dispatch(
            "entity.put",
            json!({"kind":"question","data":{"stem":"1+1=?","type":"short","answer":"2"}}),
        )
        .unwrap();
    let paper=store.dispatch("entity.put",json!({"kind":"paper","data":{"title":"课堂练习","items":[{"questionId":question["id"],"points":5}]}})).unwrap();
    let content=json!({"score":3,"maxScore":100,"comment":"答案需核对","wrongQuestionIds":[question["id"]],"suggestions":["复核第二步计算"]}).to_string();
    let (url, request) = server(
        json!({"choices":[{"message":{"content":content}}]})
            .to_string()
            .into_bytes(),
        "application/json",
        Duration::ZERO,
    )
    .await;
    save_provider(&ai, &format!("{url}/v1"), "vision", "openai-compatible").await;
    let result = ai
        .dispatch(
            "assessments.review",
            json!({"paperId":paper["id"],"attachmentId":attachment["id"]}),
        )
        .await
        .unwrap();
    assert_eq!(result["maxScore"], 5.0);
    assert_eq!(result["reviewed"], false);
    assert_eq!(
        store
            .dispatch("entity.list", json!({"kind":"score"}))
            .unwrap()["total"],
        0
    );
    let raw = String::from_utf8(request.lock().unwrap().clone()).unwrap();
    assert!(raw.contains("data:image/png;base64,"));
    assert!(raw.contains("1+1=?"));
}
