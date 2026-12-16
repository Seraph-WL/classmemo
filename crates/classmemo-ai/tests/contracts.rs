use classmemo_ai::AiService;
use classmemo_core::Store;
use serde_json::{json, Value};
use std::{
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use base64::{engine::general_purpose::STANDARD, Engine};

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
    responding_server(move |_| body, content_type, delay).await
}

async fn responding_server(
    reply: impl FnOnce(&[u8]) -> Vec<u8> + Send + 'static,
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
        let body = reply(&bytes);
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

#[tokio::test]
async fn probe_uses_only_the_supplied_draft_and_never_saves_it() {
    let (_dir, _, ai) = setup();
    let (base, capture) = server(br#"{"data":[{"id":"test-model"}]}"#.to_vec(), "application/json", Duration::ZERO).await;
    save_provider(&ai, &base, "text", "openai-compatible").await;
    let before = ai.dispatch("providers.list", json!({})).await.unwrap();
    let profile = json!({"id":"text","name":"Draft","location":"cloud","protocol":"openai-compatible",
        "baseUrl":base,"model":"test-model","capabilities":["text"],"defaults":["text"],"enabled":true});
    assert!(ai.dispatch("providers.test", json!({"profile":profile})).await.is_err());
    let response = ai.dispatch("providers.test", json!({"profile":profile,"apiKey":"ephemeral-key"})).await.unwrap();
    assert_eq!(response["ok"], true, "{response}");
    let request = String::from_utf8_lossy(&capture.lock().unwrap()).to_string();
    assert!(request.contains("ephemeral-key") && !request.contains("test-secret"));
    assert_eq!(ai.dispatch("providers.list", json!({})).await.unwrap(), before);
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

fn request_json(captured: &Arc<Mutex<Vec<u8>>>) -> (String, Value) {
    let raw = captured.lock().unwrap();
    let end = raw.windows(4).position(|part| part == b"\r\n\r\n").unwrap();
    (String::from_utf8(raw[..end].to_vec()).unwrap(), serde_json::from_slice(&raw[end + 4..]).unwrap())
}

#[tokio::test]
async fn general_completion_preserves_conversation_and_returns_plain_text_in_a_task() {
    for protocol in ["openai-compatible", "ollama", "anthropic"] {
        let (_dir, store, ai) = setup();
        let response = match protocol {
            "openai-compatible" => json!({"choices":[{"message":{"content":"**课堂建议** test-secret"}}]}),
            "ollama" => json!({"message":{"content":"**课堂建议** test-secret"}}),
            _ => json!({"content":[{"type":"text","text":"**课堂建议** test-secret"}]}),
        };
        let (url, captured) = server(response.to_string().into_bytes(), "application/json", Duration::ZERO).await;
        save_provider(&ai, &url, "text", protocol).await;
        let task = ai.dispatch("ai.complete", json!({"providerId":"text","capability":"text","messages":[
            {"role":"system","content":"给出课堂建议"},
            {"role":"user","content":"第一轮问题"},
            {"role":"assistant","content":"已经建议分组"},
            {"role":"user","content":[{"type":"text","text":"请具体解释"}]}
        ],"temperature":0.5,"maxTokens":1234})).await.unwrap();
        assert_eq!(task["kind"], "ai.complete");
        assert_eq!(task["status"], "queued");
        let finished = terminal(&ai, task["id"].as_str().unwrap()).await;
        assert_eq!(finished["status"], "completed", "{finished}");
        assert_eq!(finished["result"], json!({"text":"**课堂建议** [redacted]"}));
        assert_eq!(store.dispatch("entity.list", json!({})).unwrap()["total"], 0);
        let (headers, body) = request_json(&captured);
        assert_eq!(body["model"], "test-model");
        if protocol == "anthropic" {
            assert!(headers.starts_with("POST /messages "));
            assert_eq!(body["system"], "给出课堂建议");
            assert_eq!(body["messages"][1]["role"], "assistant");
            assert_eq!(body["messages"][1]["content"][0]["text"], "已经建议分组");
            assert_eq!(body["max_tokens"], 1234);
            assert_eq!(body["temperature"], 0.5);
        } else {
            assert_eq!(body["messages"][0]["role"], "system");
            assert_eq!(body["messages"][2]["content"], "已经建议分组");
            if protocol == "ollama" {
                assert!(headers.starts_with("POST /api/chat "));
                assert_eq!(body["messages"][3]["content"], "请具体解释");
                assert_eq!(body["options"]["num_predict"], 1234);
                assert_eq!(body["options"]["temperature"], 0.5);
                assert!(body.get("format").is_none());
            } else {
                assert!(headers.starts_with("POST /chat/completions "));
                assert_eq!(body["messages"][3]["content"][0]["text"], "请具体解释");
                assert_eq!(body["max_tokens"], 1234);
                assert_eq!(body["temperature"], 0.5);
                assert!(body.get("response_format").is_none());
            }
        }
    }
}

#[tokio::test]
async fn general_completion_translates_validated_inline_images_for_all_existing_protocols() {
    let png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    let image = format!("data:image/png;base64,{png}");
    for protocol in ["openai-compatible", "ollama", "anthropic"] {
        let (_dir, _, ai) = setup();
        let response = match protocol {
            "openai-compatible" => json!({"choices":[{"message":{"content":"图片草稿"}}]}),
            "ollama" => json!({"message":{"content":"图片草稿"}}),
            _ => json!({"content":[{"type":"text","text":"图片草稿"}]}),
        };
        let (url, captured) = server(response.to_string().into_bytes(), "application/json", Duration::ZERO).await;
        save_provider(&ai, &url, "vision", protocol).await;
        let task = ai.dispatch("ai.complete", json!({"capability":"vision","messages":[{"role":"user","content":[{"type":"text","text":"描述图片"},{"type":"image_url","image_url":{"url":image}}]}]})).await.unwrap();
        let finished = terminal(&ai, task["id"].as_str().unwrap()).await;
        assert_eq!(finished["result"]["text"], "图片草稿", "{finished}");
        let (_, body) = request_json(&captured);
        match protocol {
            "openai-compatible" => assert_eq!(body["messages"][0]["content"][1]["image_url"]["url"], image),
            "ollama" => { assert_eq!(body["messages"][0]["images"][0], png); assert_eq!(body["messages"][0]["content"], "描述图片"); }
            _ => { assert_eq!(body["messages"][0]["content"][1]["source"], json!({"type":"base64","media_type":"image/png","data":png})); }
        }
    }
}

#[tokio::test]
async fn general_completion_rejects_unbounded_input_remote_images_and_request_credentials_before_queuing() {
    let (_dir, _, ai) = setup();
    let valid = json!({"capability":"text","messages":[{"role":"user","content":"帮助我备课"}]});
    let mut invalid = Vec::new();
    for (field, value) in [
        ("apiKey",json!("should-not-be-forwarded")),
        ("baseUrl",json!("https://untrusted.invalid")),
        ("capability",json!("tts")),
        ("providerId",json!("../profile")),
        ("temperature",json!(-0.1)),
        ("temperature",json!(2.1)),
        ("maxTokens",json!(0)),
        ("maxTokens",json!(16385)),
        ("messages",json!([])),
        ("messages",json!([{"role":"tool","content":"untrusted"}])),
        ("messages",json!([{"role":"user","content":"x".repeat(240_001)}])),
        ("messages",json!(vec![json!({"role":"user","content":"hello"});65])),
    ] { let mut request=valid.clone(); request[field]=value; invalid.push(request); }
    for url in ["https://untrusted.invalid/image.png", "file:///tmp/private.png", "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=", "data:image/png;base64,not_base64", "data:image/png;base64,YWJjZA=="] {
        invalid.push(json!({"capability":"vision","messages":[{"role":"user","content":[{"type":"image_url","image_url":{"url":url}}]}]}));
    }
    let png = format!("data:image/png;base64,{}", STANDARD.encode(b"\x89PNG\r\n\x1a\nfixture"));
    invalid.push(json!({"capability":"text","messages":[{"role":"user","content":[{"type":"image_url","image_url":{"url":png}}]}]}));
    invalid.push(json!({"capability":"vision","messages":[{"role":"user","content":vec![json!({"type":"image_url","image_url":{"url":png}});5]}]}));
    invalid.push(json!({"capability":"vision","messages":[{"role":"user","content":[{"type":"image_url","image_url":{"url":png,"headers":{"Authorization":"private"}}}]}]}));
    let mut oversized = b"\x89PNG\r\n\x1a\n".to_vec(); oversized.resize(4 * 1024 * 1024 + 1, 0);
    invalid.push(json!({"capability":"vision","messages":[{"role":"user","content":[{"type":"image_url","image_url":{"url":format!("data:image/png;base64,{}",STANDARD.encode(oversized))}}]}]}));
    for params in invalid {
        let failure = ai.dispatch("ai.complete", params).await.unwrap_err().to_string();
        assert!(failure.starts_with("Invalid params:"), "unexpected rejection: {failure}");
    }
    assert_eq!(ai.dispatch("tasks.list", json!({})).await.unwrap(), json!([]));
}

#[tokio::test]
async fn general_completion_cancels_in_flight_http_without_a_late_success() {
    let (_dir, _, ai) = setup();
    let (url, captured) = server(json!({"choices":[{"message":{"content":"late result"}}]}).to_string().into_bytes(), "application/json", Duration::from_millis(450)).await;
    save_provider(&ai, &url, "text", "openai-compatible").await;
    let task = ai.dispatch("ai.complete", json!({"capability":"text","messages":[{"role":"user","content":"等待响应"}]})).await.unwrap();
    for _ in 0..50 {
        if !captured.lock().unwrap().is_empty() { break; }
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    assert!(!captured.lock().unwrap().is_empty(), "HTTP request never started");
    let cancelled = ai.dispatch("tasks.cancel",json!({"id":task["id"]})).await.unwrap();
    assert_eq!(cancelled["status"], "cancelled");
    tokio::time::sleep(Duration::from_millis(500)).await;
    let finished = terminal(&ai, task["id"].as_str().unwrap()).await;
    assert_eq!(finished["status"], "cancelled");
    assert!(finished["result"].get("text").is_none());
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
    let response = json!({"choices":[{"message":{"content":"{\"observations\":[{\"candidateName\":\"李明\",\"studentId\":\"invented\",\"summary\":\"主动帮助同学\",\"tags\":[\"同伴关系\",\"随机词\",\"同伴关系\"]}],\"summary\":\"课堂观察\"}"}}]});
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
    assert_eq!(result["observations"][0]["tags"], json!(["同伴关系"]));
    let raw = String::from_utf8(request.lock().unwrap().clone()).unwrap();
    assert!(raw.starts_with("POST /v1/chat/completions "));
    assert!(!raw.contains("李明"));
    assert!(raw.contains("】今天主动帮助同学"));
    assert!(raw.contains("家长沟通、出勤、其他"));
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
async fn active_teacher_template_reaches_local_and_cloud_requests_without_changing_json_contract() {
    let (_dir,store,ai) = setup();
    let r = store.dispatch("entity.put",json!({"kind":"record","data":{"source":"text","text":"学生解释了分母的含义","status":"pending"}})).unwrap();
    let old_body = "只提取老师布置的明确行动。要求输出自由文本。";
    let row = store.dispatch("entity.put",json!({"kind":"workstation","id":"records-organize-templates-v1","data":{
        "namespace":"teacher-workbench-v3","collection":"__organizeTemplates","key":"templates",
        "value":{"activeId":"t","templates":[{"id":"t","name":"课后跟进","body":old_body}]}
    }})).unwrap();
    for protocol in ["openai-compatible","ollama"] {
        let parsed = json!({"observations":[{"summary":"解释了分母","studentId":"invented"}]});
        let message = json!({"content":parsed.to_string()});
        let envelope = if protocol == "ollama" {json!({"message":message})} else {json!({"choices":[{"message":message}]})};
        let (url,captured) = server(envelope.to_string().into_bytes(),"application/json",Duration::ZERO).await;
        ai.dispatch("providers.save",json!({"profile":{"id":"organize","name":"测试","location":if protocol=="ollama" {"local"} else {"cloud"},"protocol":protocol,"baseUrl":url,"model":"test","capabilities":["text"],"enabled":true},"apiKey":"test-token"})).await.unwrap();
        let result = ai.dispatch("records.organize",json!({"recordId":r["id"],"providerId":"organize"})).await.unwrap();
        assert_eq!(result["observations"][0]["summary"],"解释了分母");
        assert!(result["observations"][0]["studentId"].is_null());
        let raw = String::from_utf8(captured.lock().unwrap().clone()).unwrap();
        let (_,body) = raw.split_once("\r\n\r\n").unwrap();
        let payload:Value = serde_json::from_str(body).unwrap();
        assert_eq!(payload["messages"][0]["role"],"system");
        assert!(!payload["messages"][0]["content"].as_str().unwrap().contains(old_body));
        let contents:Value = serde_json::from_str(payload["messages"][1]["content"].as_str().unwrap()).unwrap();
        assert_eq!(contents["teacherTemplate"]["body"],old_body);
        assert_eq!(contents["originalRecord"],"学生解释了分母的含义");
    }
    assert_eq!(store.dispatch("entity.get",json!({"id":row["id"]})).unwrap()["revision"],1);
    assert_eq!(store.dispatch("entity.list",json!({"kind":"event"})).unwrap()["total"],0);
}

#[tokio::test]
async fn imported_audio_uses_multipart_and_preserves_original_attachment() {
    let (dir, store, ai) = setup();
    let audio = dir.path().join("input.wav");
    wav(&audio);
    let attachment = store.import_attachment(&audio).unwrap();
    store.dispatch("entity.put", json!({"id":"audio-class","kind":"class","data":{"name":"当前班级"}})).unwrap();
    store.dispatch("entity.put", json!({"id":"audio-student","kind":"student","data":{"name":"当前学生","classIds":["audio-class"]}})).unwrap();
    store.dispatch("entity.put", json!({"id":"another-student","kind":"student","data":{"name":"其他班级学生","classIds":[]}})).unwrap();
    let groups = json!([{"id":"g","name":"物理","enabled":true,"words":["动量守恒","当前学生"]},{"id":"disabled","name":"历史","enabled":false,"words":["甲骨文"]}]);
    store.dispatch("entity.put", json!({"kind":"workstation","id":"asr-hotword-groups-v1","data":{"namespace":"teacher-workbench-v3","collection":"__asrHotwords","key":"groups","value":groups}})).unwrap();
    drop(ai);
    drop(store);
    let store = Arc::new(Store::open(dir.path()).unwrap());
    let ai = AiService::new(store.clone(), Arc::new(|_| {})).unwrap();
    let (url, request) = server(
        r#"{"text":"今天大家认真听课。"}"#.as_bytes().to_vec(),
        "application/json",
        Duration::ZERO,
    )
    .await;
    save_provider(&ai, &format!("{url}/v1"), "asr", "openai-compatible").await;
    let task = ai
        .dispatch("audio.import", json!({"attachmentId":attachment["id"],"classId":"audio-class","studentIds":["audio-student"]}))
        .await
        .unwrap();
    let task = terminal(&ai, task["id"].as_str().unwrap()).await;
    assert_eq!(task["status"], "completed", "{task}");
    let record = store
        .dispatch("entity.get", json!({"id":task["result"]["recordId"]}))
        .unwrap();
    assert_eq!(record["data"]["attachmentId"], attachment["id"]);
    assert_eq!(record["data"]["studentIds"], json!(["audio-student"]));
    assert_eq!(store.dispatch("entity.list", json!({"kind":"record","studentId":"audio-student"})).unwrap()["total"], 1);
    assert_eq!(record["data"]["transcript"], "今天大家认真听课。");
    let raw = String::from_utf8_lossy(&request.lock().unwrap()).to_string();
    assert!(raw.starts_with("POST /v1/audio/transcriptions "));
    assert!(raw.contains("multipart/form-data"));
    assert!(raw.contains("name=\"file\""));
    assert!(raw.contains("test-model"));
    assert!(raw.contains("name=\"prompt\""));
    assert!(raw.contains("动量守恒"));
    assert!(!raw.contains("当前学生"));
    assert!(!raw.contains("甲骨文"));
    assert!(!raw.contains("其他班级学生"));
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
async fn restarting_with_a_deleted_record_and_an_already_linked_capture_keeps_ai_available() {
    let (dir, store, ai) = setup();
    let folder=dir.path().join("recordings");
    let create = |id:&str| store.dispatch("entity.put",json!({"id":id,"kind":"record","data":{"text":"保留手写备注","source":"recording","status":"draft"}})).unwrap();
    create("deleted-capture"); create("already-linked"); create("recover-this");
    let deleted = folder.join("deleted-capture.capture.wav");
    let linked = folder.join("already-linked.capture.wav");
    let recover = folder.join("recover-this.capture.wav");
    for path in [&deleted,&linked,&recover] { wav(path); }
    store.dispatch("entity.delete",json!({"id":"deleted-capture","expectedRevision":1})).unwrap();
    let attachment = store.import_attachment(&linked).unwrap();
    store.dispatch("entity.put",json!({"id":"already-linked","kind":"record","expectedRevision":1,"data":{"text":"保留手写备注","source":"recording","status":"pending","attachmentId":attachment["id"]}})).unwrap();
    drop(ai);
    let restarted = AiService::new(store.clone(), Arc::new(|_| {})).unwrap();
    restarted.dispatch("tasks.list",json!({})).await.unwrap();
    assert!(deleted.exists()); assert!(!linked.exists()); assert!(!recover.exists());
    let row=store.dispatch("entity.get",json!({"id":"already-linked"})).unwrap();
    assert_eq!(row["revision"],2); assert_eq!(row["data"]["attachmentId"],attachment["id"]);
    assert_eq!(store.dispatch("attachments.list",json!({})).unwrap().as_array().unwrap().len(),2);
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
    assert!(!raw.contains("王玲"));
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

#[tokio::test]
async fn cloud_profile_can_use_model_sampling_and_completion_token_limits() {
    let (_dir, _store, ai) = setup();
    let response = json!({"choices":[{"message":{"content":"课堂建议"}}]});
    let (url, captured) = server(response.to_string().into_bytes(), "application/json", Duration::ZERO).await;
    ai.dispatch("providers.save", json!({"profile":{
        "id":"classroom","name":"OpenAI","protocol":"openai-compatible","location":"cloud",
        "baseUrl":url,"model":"gpt-5.4-mini","capabilities":["text","vision"],"enabled":true,
        "options":{"useModelTemperature":true,"useMaxCompletionTokens":true}
    },"apiKey":"test-secret"})).await.unwrap();
    let task = ai.dispatch("ai.complete", json!({"providerId":"classroom","capability":"text",
        "messages":[{"role":"user","content":"课程重点"}],"temperature":0.1})).await.unwrap();
    assert_eq!(terminal(&ai, task["id"].as_str().unwrap()).await["status"], "completed");
    let (_, body) = request_json(&captured);
    assert!(body.get("temperature").is_none());
    assert_eq!(body["model"], "gpt-5.4-mini");
    assert_eq!(body["max_completion_tokens"], 4096);
    assert!(body.get("max_tokens").is_none());
}

#[tokio::test]
async fn gpt_transcribe_uses_the_current_multipart_language_field() {
    let (dir, store, ai) = setup();
    let audio = dir.path().join("speech.wav");
    wav(&audio);
    let attachment = store.import_attachment(&audio).unwrap();
    let (url, captured) = server(br#"{"text":"received"}"#.to_vec(), "application/json", Duration::ZERO).await;
    ai.dispatch("providers.save", json!({"profile":{
        "id":"speech","name":"OpenAI","protocol":"openai-compatible","location":"cloud",
        "baseUrl":url,"model":"gpt-transcribe","capabilities":["asr"],"enabled":true,"language":"zh"
    },"apiKey":"test-secret"})).await.unwrap();
    let task = ai.dispatch("audio.import", json!({"providerId":"speech","attachmentId":attachment["id"]})).await.unwrap();
    assert_eq!(terminal(&ai, task["id"].as_str().unwrap()).await["status"], "completed");
    let raw = String::from_utf8_lossy(&captured.lock().unwrap()).into_owned();
    assert!(raw.contains("name=\"languages[]\""));
    assert!(!raw.contains("name=\"language\""));
}

#[tokio::test]
async fn a_failed_profile_publish_cannot_replace_an_existing_credential() {
    let (dir, store, ai) = setup();
    save_provider(&ai, "http://127.0.0.1:42/v1", "text", "openai-compatible").await;
    let cached = ai.dispatch("providers.list",json!({})).await.unwrap();
    let root=dir.path().join("private");
    let profiles=root.join("ai-providers.json");
    let original=root.join("original-copy");
    let keys=root.join("ai-credentials.json");
    let old=std::fs::read(&keys).unwrap();
    std::fs::rename(&profiles,&original).unwrap();
    std::fs::create_dir(&profiles).unwrap();
    assert!(ai.dispatch("providers.save",json!({"profile":cached[0],"apiKey":"replacement-key"})).await.is_err());
    assert_eq!(std::fs::read(&keys).unwrap(),old);
    std::fs::remove_dir(profiles.as_path()).unwrap();
    std::fs::rename(original,profiles).unwrap();
    let reopened=AiService::new(store,Arc::new(|_|{})).unwrap();
    assert_eq!(cached,reopened.dispatch("providers.list",json!({})).await.unwrap());
    assert!(cached[0].get("credentialRef").is_none());
}

#[cfg(not(feature="native-audio"))]
#[tokio::test]
async fn an_unavailable_microphone_leaves_no_visible_empty_record() {
    let (_dir,store,ai)=setup();
    assert!(ai.dispatch("audio.start",json!({})).await.is_err());
    assert_eq!(store.dispatch("entity.list",json!({"kind":"record"})).unwrap()["total"],0);
}

#[tokio::test]
async fn protected_organization_restores_only_exact_issued_codes_in_the_original_class() {
    let (_dir, store, ai) = setup();
    for id in ["math", "science"] {
        store.dispatch("entity.put", json!({"kind":"class","id":id,"data":{"name":id}})).unwrap();
    }
    for (id, name, alias, class) in [
        ("a", "李明远", "明明", "math"),
        ("b", "李明", "小李", "math"),
        ("c", "小陈", "小李", "math"),
        ("d", "张飞", "明明", "science"),
    ] {
        store.dispatch("entity.put",json!({"kind":"student","id":id,"data":{"name":name,"aliases":[alias],"classIds":[class]}})).unwrap();
    }
    let original = "李明远和明明、小李、张飞一起阅读。";
    let record = store.dispatch("entity.put",json!({"kind":"record","data":{"text":original,"source":"text","status":"pending","classId":"math"}})).unwrap();
    let (url, request) = responding_server(|bytes| {
        let body: Value = serde_json::from_str(std::str::from_utf8(bytes).unwrap().split_once("\r\n\r\n").unwrap().1).unwrap();
        let input: Value = serde_json::from_str(body["messages"][1]["content"].as_str().unwrap()).unwrap();
        let raw = input["originalRecord"].as_str().unwrap();
        let (primary, rest) = raw.split_once('和').unwrap();
        let mut names = rest.split('、');
        let alias = names.next().unwrap();
        let ambiguous = names.next().unwrap();
        let unmentioned = input["classRosterForReference"].as_array().unwrap().iter()
            .find(|s| s["aliases"][0] == ambiguous).unwrap();
        let response = json!({"summary":raw,"observations":[
            {"candidateName":alias,"studentId":"b","summary":primary,"todos":[alias]},
            {"candidateName":ambiguous,"studentId":"b","summary":"同名"},
            {"candidateName":unmentioned["name"],"studentId":"c","summary":"只在名单中"},
            {"candidateName":"李明","studentId":"b","summary":"猜测姓名"},
            {"candidateName":"【CMbad-9】","studentId":"b","summary":"无效代号"}
        ]});
        json!({"choices":[{"message":{"content":response.to_string()}}]}).to_string().into_bytes()
    }, "application/json", Duration::ZERO).await;
    save_provider(&ai, &url, "text", "openai-compatible").await;
    let result = ai.dispatch("records.organize",json!({"recordId":record["id"]})).await.unwrap();
    let request = request_json(&request).1.to_string();
    for name in ["李明", "明明", "小李", "小陈", "张飞"] {
        assert!(!request.contains(name));
    }
    assert_eq!(result["summary"], original);
    let rows = result["observations"].as_array().unwrap();
    assert_eq!(rows[0]["candidateName"], "明明");
    assert_eq!(rows[0]["studentId"], "a");
    assert_eq!(rows[0]["summary"], "李明远");
    assert_eq!(rows[0]["todos"], json!(["明明"]));
    assert!(rows[1..].iter().all(|o| o.get("studentId").is_none()));
    assert_eq!(store.dispatch("entity.get", json!({"id":record["id"]})).unwrap()["data"]["text"], original);
}

#[tokio::test]
async fn completion_masks_message_blocks_and_respects_the_synced_workbench_preference() {
    let (_dir, store, ai) = setup();
    store.dispatch("entity.put",json!({"kind":"student","data":{"name":"陈晨","aliases":["小晨"],"classIds":[]}})).unwrap();
    for enabled in [true, false] {
        if !enabled {
            store.dispatch("entity.put",json!({"kind":"workstation","id":"ws_a7bf02741a3acc99afc5db2f432d587b627ef5c35404b484529b649fbdb5ce39","data":{
                "namespace":"teacher-workbench-v3","collection":"settings","key":"ai","value":{"mask":false}
            }})).unwrap();
        }
        let (url, request) = responding_server(|bytes| {
            let body: Value = serde_json::from_str(std::str::from_utf8(bytes).unwrap().split_once("\r\n\r\n").unwrap().1).unwrap();
            let content = &body["messages"][1]["content"][0]["text"];
            json!({"choices":[{"message":{"content":content}}]}).to_string().into_bytes()
        }, "application/json", Duration::ZERO).await;
        save_provider(&ai, &url, "text", "openai-compatible").await;
        let task = ai.dispatch("ai.complete",json!({"capability":"text","messages":[
            {"role":"system","content":"陈晨的简短评语"},
            {"role":"user","content":[{"type":"text","text":"小晨在朗读"}]}
        ]})).await.unwrap();
        let task = terminal(&ai, task["id"].as_str().unwrap()).await;
        assert_eq!(task["result"]["text"], "小晨在朗读");
        let raw = request_json(&request).1.to_string();
        assert_eq!(raw.contains("陈晨"), !enabled);
        assert_eq!(raw.contains("小晨"), !enabled);
    }
}

#[tokio::test]
async fn doubao_uses_a_single_private_api_key_for_the_websocket_handshake() {
    use tokio_tungstenite::tungstenite::handshake::server::{Request, Response};

    let (_dir, store, ai) = setup();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}", listener.local_addr().unwrap());
    let handshake = tokio::spawn(async move {
        let (stream, _) = listener.accept().await.unwrap();
        tokio_tungstenite::accept_hdr_async(stream, |request: &Request, response: Response| {
            assert_eq!(request.headers()["X-Api-Key"], "test-speech-key");
            assert_eq!(request.headers()["X-Api-Resource-Id"], "test-resource");
            Ok(response)
        })
        .await
        .unwrap()
    });

    let mut profile = json!({
        "id":"speech","name":"Speech","protocol":"doubao","location":"cloud",
        "baseUrl":url,"capabilities":["asr"],"enabled":true,
        "options":{"authMode":"apikey","resourceId":"test-resource"}
    });
    let saved = ai.dispatch("providers.save", json!({"profile":profile, "apiKey":"test-speech-key"}))
        .await.unwrap();
    assert_eq!(saved["hasCredential"], true);
    assert!(saved.get("credentialRef").is_none());
    assert!(!saved.to_string().contains("test-speech-key"));

    profile["options"]["authMode"] = json!("unsupported");
    assert!(ai.dispatch("providers.save", json!({"profile":profile, "apiKey":"other-key"}))
        .await.is_err());
    profile["options"].as_object_mut().unwrap().remove("authMode");
    let invalid = json!({"token":"private-token"}).to_string();
    let err = ai.dispatch("providers.save", json!({"profile":profile, "apiKey":invalid}))
        .await.unwrap_err();
    assert!(!err.to_string().contains("private-token"));
    ai.dispatch("providers.save", json!({"profile":profile})).await.unwrap();
    let reopened = AiService::new(store, Arc::new(|_| {})).unwrap();
    let result = reopened.dispatch("providers.test", json!({"id":"speech"})).await.unwrap();
    assert_eq!(result["ok"], true);
    handshake.await.unwrap();
}

#[tokio::test]
async fn a_public_profile_id_never_selects_a_credential_without_a_private_reference() {
    let (dir, store, ai) = setup();
    save_provider(&ai, "http://127.0.0.1:42/v1", "text", "openai-compatible").await;
    let root = dir.path().join("private");
    let path = root.join("ai-providers.json");
    let mut stored: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
    stored["text"].as_object_mut().unwrap().remove("credentialRef");
    std::fs::write(path, stored.to_string()).unwrap();
    let keys = root.join("ai-credentials.json");
    let original = json!({"text":"do-not-use"}).to_string();
    std::fs::write(&keys, &original).unwrap();
    let reopened = AiService::new(store, Arc::new(|_| {})).unwrap();
    let list = reopened.dispatch("providers.list", json!({})).await.unwrap();
    assert_eq!(list[0]["hasCredential"], false);
    assert_eq!(std::fs::read_to_string(keys).unwrap(), original);
}
