mod fn_listener;
use anyhow::{Context, Result};
use classmemo_ai::AiService;
use classmemo_core::Store;
use serde_json::{json, Value};
use std::{path::PathBuf, sync::Arc};
use tokio::{io::{AsyncReadExt, AsyncWriteExt}, sync::{mpsc, Semaphore}, task::JoinSet};

const MAX_FRAME: usize = 8 * 1024 * 1024;
const CORE_METHODS: &[&str] = &[
    "system.info", "workspace.summary", "workspace.demo", "workspace.backup",
    "entity.list", "entity.get", "entity.put", "entity.delete", "entity.restore", "entity.batch",
    "attachments.import", "attachments.list", "records.confirm", "sync.status", "sync.configure",
    "sync.run", "sync.conflicts", "sync.resolve", "internal.attachmentPath", "internal.importRecording", "internal.importPhoto", "internal.stageRestore",
];
const AI_METHODS: &[&str] = &[
    "providers.list", "providers.save", "providers.delete", "providers.test", "providers.models",
    "models.catalog", "models.install", "models.remove", "audio.start", "audio.stop", "audio.status",
    "audio.import", "tts.speak", "tts.stop", "records.organize", "questions.recognize", "assessments.review",
    "students.summarize", "ai.complete", "ai.usage", "tasks.list", "tasks.cancel",
];

fn error(id: Value, code: i32, message: impl Into<String>) -> Value {
    json!({"jsonrpc":"2.0","id":id,"error":{"code":code,"message":message.into()}})
}

fn dispatch_frame(
    frame: &[u8], store: Arc<Store>, ai: Arc<Result<AiService, String>>, output: mpsc::UnboundedSender<Value>,
    permits: Arc<Semaphore>, jobs: &mut JoinSet<()>,
) {
    let request: Value = match serde_json::from_slice(frame) {
        Ok(value) => value,
        Err(_) => { let _ = output.send(error(Value::Null, -32700, "请求不是有效的 JSON。")); return; }
    };
    let id = request.get("id").cloned().unwrap_or(Value::Null);
    if request["jsonrpc"] != "2.0" || !id.is_string() || !request["method"].is_string() {
        let _ = output.send(error(Value::Null, -32600, "请求格式无效。")); return;
    }
    let method = request["method"].as_str().unwrap().to_owned();
    let source_window = request["sourceWindow"].as_u64();
    let params = request.get("params").cloned().unwrap_or_else(|| json!({}));
    if !params.is_object() { let _ = output.send(error(id, -32602, "请求参数必须是对象。")); return; }
    let workstation_write = method == "entity.batch" && params["workstationWrite"] == true;
    let is_core = CORE_METHODS.contains(&method.as_str());
    if !is_core && !AI_METHODS.contains(&method.as_str()) {
        let _ = output.send(error(id, -32601, "不支持此操作。")); return;
    }
    // Stop/cancel/status must remain responsive while expensive requests fill the queue.
    let control = ["audio.stop", "audio.status", "tts.stop", "tasks.cancel", "tasks.list", "sync.status"].contains(&method.as_str());
    let permit = if control { None } else {
        match permits.try_acquire_owned() {
            Ok(permit) => Some(permit),
            Err(_) => { let _ = output.send(error(id, -32005, "正在处理的任务较多，请稍后重试。")); return; }
        }
    };
    jobs.spawn(async move {
        let _permit = permit;
        let result: Result<Value> = if is_core {
            let method = method.clone();
            let ai = ai.clone();
            tokio::task::spawn_blocking(move || {
                if method == "internal.attachmentPath" {
                    let id = params["id"].as_str().context("附件 ID 无效。")?;
                    let path = store.resolve_attachment(id)?;
                    return Ok(json!(path.to_str().context("附件路径编码不受支持。")?));
                }
                let mut result = store.dispatch(&method, params)?;
                if method == "system.info" {
                    result["aiAvailable"] = json!(ai.is_ok());
                    if let Err(message) = ai.as_ref() { result["aiError"] = json!(message); }
                }
                Ok(result)
            }).await.context("数据任务意外结束。 ").and_then(|value| value)
        } else {
            match ai.as_ref() {
                Ok(service) => service.dispatch(&method, params).await,
                Err(message) => Err(anyhow::anyhow!("模型服务暂不可用：{message}。本地数据仍可正常使用。")),
            }
        };
        let response = match result {
            Ok(result) => {
                let imported = matches!(method.as_str(), "internal.importRecording" | "internal.importPhoto") && result["state"] == "saved";
                if imported || ["entity.put", "entity.delete", "entity.restore", "entity.batch", "records.confirm", "workspace.demo", "sync.run", "sync.resolve"].contains(&method.as_str()) {
                    let mut event = json!({"type":"entity.changed"});
                    if method == "sync.run" {
                        event["receivedChanges"] = json!(result["receivedChanges"].as_u64().unwrap_or(0));
                    } else if let Some(window) = source_window {
                        event["sourceWindow"] = json!(window);
                        if workstation_write { event["workstationWrite"] = json!(true); }
                    }
                    let _ = output.send(json!({"jsonrpc":"2.0","method":"event","params":event}));
                }
                json!({"jsonrpc":"2.0","id":id,"result":result})
            }
            Err(failure) => {
                let message = failure.to_string();
                let code = if message.to_lowercase().contains("revision") || message.to_lowercase().contains("conflict") { -32009 } else { -32000 };
                error(id, code, message)
            }
        };
        let _ = output.send(response);
    });
}

async fn serve() -> Result<()> {
    let mut args = std::env::args().skip(1);
    let mut directory = std::env::var_os("CLASSMEMO_DATA_DIR").map(PathBuf::from);
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--watch-fn" => return fn_listener::listen(args.any(|arg| arg == "--request-permission")),
            "--version" => { println!("classmemo-worker {}", env!("CARGO_PKG_VERSION")); return Ok(()); }
            "--data-dir" => { directory = args.next().map(PathBuf::from); }
            _ => anyhow::bail!("Unknown argument: {arg}"),
        }
    }
    let directory = directory.context("请通过 Electron 启动，或指定 --data-dir。")?;
    let store = Arc::new(Store::open(directory)?);
    let (output, mut messages) = mpsc::unbounded_channel::<Value>();
    let writer = tokio::spawn(async move {
        let mut stdout = tokio::io::BufWriter::new(tokio::io::stdout());
        while let Some(message) = messages.recv().await {
            let mut line = serde_json::to_vec(&message)?;
            line.push(b'\n'); stdout.write_all(&line).await?; stdout.flush().await?;
        }
        Ok::<(), anyhow::Error>(())
    });
    let events = output.clone();
    let ai = Arc::new(AiService::new(store.clone(), Arc::new(move |mut event| {
        if event["type"] == "entity.changed" { event["localTask"] = json!(true); }
        let _ = events.send(json!({"jsonrpc":"2.0","method":"event","params":event}));
    })).map_err(|failure| failure.to_string()));
    // Reads are short blocking-pool jobs. Reserve enough slots for initial panels;
    // inference has its own two-task/one-native-model limits in AiService.
    let permits = Arc::new(Semaphore::new(32));
    let mut jobs = JoinSet::new();
    let mut stdin = tokio::io::stdin();
    let mut input = [0u8; 8192];
    let mut frame = Vec::with_capacity(8192);
    let mut dropping = false;
    loop {
        let count = stdin.read(&mut input).await?;
        if count == 0 { break; }
        for &byte in &input[..count] {
            if byte == b'\n' {
                if !dropping && !frame.is_empty() { dispatch_frame(&frame, store.clone(), ai.clone(), output.clone(), permits.clone(), &mut jobs); }
                frame.clear(); dropping = false;
            } else if !dropping {
                if frame.len() >= MAX_FRAME {
                    frame.clear(); dropping = true;
                    let _ = output.send(error(Value::Null, -32600, "请求过大，请通过附件导入。"));
                } else { frame.push(byte); }
            }
        }
        while let Some(result) = jobs.try_join_next() { if result.is_err() { eprintln!("request task terminated unexpectedly"); } }
    }
    if !dropping && !frame.is_empty() { dispatch_frame(&frame, store.clone(), ai.clone(), output.clone(), permits.clone(), &mut jobs); }
    while let Some(result) = jobs.join_next().await { if result.is_err() { eprintln!("request task terminated unexpectedly"); } }
    if let Ok(service) = ai.as_ref() { let _ = service.dispatch("audio.stop", json!({})).await; }
    drop(ai); drop(output);
    // Background jobs may retain an event sender. Flush responses without letting
    // a long model download keep a detached desktop worker alive forever.
    let _ = tokio::time::timeout(std::time::Duration::from_secs(2), writer).await;
    Ok(())
}

#[tokio::main(worker_threads = 2)]
async fn main() {
    if let Err(error) = serve().await { eprintln!("ClassMemo worker: {error}"); std::process::exit(1); }
}
