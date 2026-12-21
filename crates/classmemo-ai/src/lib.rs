mod asr;
mod capture;
mod completion;
mod diagnostics;
mod hotwords;
mod media;
mod models;
mod names;
mod providers;
mod tasks;
mod transport;
mod workflows;

use anyhow::{anyhow, bail, Context, Result};
use providers::{Registry, SelectedProvider};
use serde_json::{json, Value};
use std::{
    future::Future,
    path::Path,
    sync::{Arc, Mutex},
    time::Duration,
};
use tasks::{Control, Emit, Tasks};
use tokio::sync::{Mutex as AsyncMutex, Semaphore};

#[derive(Clone)]
pub struct AiService {
    inner: Arc<Inner>,
}
struct Inner {
    store: Arc<classmemo_core::Store>,
    registry: Arc<Mutex<Registry>>,
    tasks: Arc<Tasks>,
    emit: Emit,
    client: reqwest::Client,
    capacity: Arc<Semaphore>,
    local_capacity: Arc<Semaphore>,
    recording: AsyncMutex<Option<Recording>>,
    speech: Mutex<Option<String>>,
}
struct Recording {
    id: String,
    provider_id: Option<String>,
    capture: capture::Capture,
}

impl AiService {
    pub fn new(store: Arc<classmemo_core::Store>, emit: Emit) -> Result<Self> {
        let registry = Arc::new(Mutex::new(Registry::open(store.data_dir())?));
        let private_registry = registry.clone();
        let safe_emit: Emit = Arc::new(move |mut event| {
            if let Ok(registry) = private_registry.lock() {
                registry.redact_value(&mut event);
            } else {
                return;
            }
            emit(event);
        });
        let service = Self {
            inner: Arc::new(Inner {
                store,
                registry,
                tasks: Arc::new(Tasks::new(safe_emit.clone())),
                emit: safe_emit,
                client: reqwest::Client::builder()
                    .connect_timeout(Duration::from_secs(15))
                    .timeout(Duration::from_secs(180))
                    .redirect(reqwest::redirect::Policy::none())
                    .build()?,
                capacity: Arc::new(Semaphore::new(2)),
                local_capacity: Arc::new(Semaphore::new(1)),
                recording: AsyncMutex::new(None),
                speech: Mutex::new(None),
            }),
        };
        if let Err(error) = service.recover_recordings() {
            (service.inner.emit)(json!({"type":"audio.state","state":"recovery-error","error":error.to_string()}));
        }
        Ok(service)
    }
    pub async fn dispatch(&self, method: &str, params: Value) -> Result<Value> {
        self.sanitize_result(self.dispatch_inner(method, params).await)
    }
    async fn dispatch_inner(&self, method: &str, params: Value) -> Result<Value> {
        match method {
            "providers.list" => Ok(self
                .inner
                .registry
                .lock()
                .map_err(|_| anyhow!("模型配置锁不可用"))?
                .list()),
            "providers.save" => self
                .inner
                .registry
                .lock()
                .map_err(|_| anyhow!("模型配置锁不可用"))?
                .save(&params),
            "providers.delete" => self
                .inner
                .registry
                .lock()
                .map_err(|_| anyhow!("模型配置锁不可用"))?
                .delete(required(&params, "id")?),
            "providers.models" => {
                let provider = self.provider(required(&params, "id")?)?;
                transport::list_models(&self.inner.client, &provider).await
            }
            "providers.test" if params.get("profile").is_some() => {
                let draft = SelectedProvider::draft(&params)?;
                let local = draft.profile.location == "local";
                // Failure bodies can echo a temporary secret unknown to the registry.
                let message = match tokio::time::timeout(
                    std::time::Duration::from_secs(12), self.test_provider(draft)
                ).await {
                    Ok(Ok(value)) if value["ok"] == true => return Ok(value),
                    Err(_) => {
                        (self.inner.emit)(diagnostics::ModelFault::timeout().event());
                        "连接超时，请检查网络或稍后重试。"
                    }
                    _ if local => "无法连接本机服务，请检查 Ollama 是否已启动。",
                    _ => "连接失败，请检查网络、API Key 和服务访问权限。",
                };
                Ok(json!({"ok":false, "message":message}))
            }
            "providers.test" => {
                let provider = self.provider(required(&params, "id")?)?;
                self.test_provider(provider).await
            }
            "models.catalog" => Ok(models::catalog(self.inner.store.data_dir())),
            "models.remove" => {
                models::remove(self.inner.store.data_dir(), required(&params, "id")?)
            }
            "models.install" => {
                let id = required(&params, "id")?.to_string();
                models::find(&id)?;
                let service = self.clone();
                self.spawn(
                    "models.install",
                    json!({"modelId":id}),
                    move |control| async move {
                        models::install(
                            service.inner.store.data_dir(),
                            &id,
                            service.inner.tasks.clone(),
                            control,
                        )
                        .await
                    },
                )
            }
            "tasks.list" => self.inner.tasks.list(),
            "tasks.cancel" => self.inner.tasks.cancel(required(&params, "id")?),
            "ai.usage" => Ok(json!(self.inner.store.model_usage()?)),
            "ai.complete" => {
                let mut request = completion::Request::parse(params)?;
                let provider = self.select(request.capability(), request.provider_id.as_deref())?;
                let service = self.clone();
                self.spawn("ai.complete", json!({}), move |control| async move {
                    let mut mask = service.name_mask()?;
                    request.protect(&mut mask)?;
                    let text = completion::complete(&service, &provider, &request).await?;
                    control.check()?;
                    Ok(json!({"text":mask.restore(&text)}))
                })
            }
            "audio.status" => {
                let recording = self.inner.recording.lock().await;
                if let Some(recording) = recording.as_ref() {
                    let (running, error) = recording.capture.status();
                    Ok(
                        json!({"state":if running{"recording"}else{"interrupted"},"recordId":recording.id,"error":error}),
                    )
                } else {
                    Ok(json!({"state":"idle"}))
                }
            }
            "audio.start" => self.start_recording(params).await,
            "audio.stop" => self.stop_recording(optional(&params, "recordId")).await,
            "audio.import" => {
                let attachment_id = required(&params, "attachmentId")?.to_string();
                self.inner.store.resolve_attachment(&attachment_id)?;
                let record = if params.get("recordId").is_some_and(|value| !value.is_null()) {
                    let record = self.entity(required(&params, "recordId")?, "record")?;
                    if record["data"]["attachmentId"] != attachment_id {
                        bail!("只能重新转写这条记录关联的原始音频");
                    }
                    record
                } else {
                    let record=self.inner.store.dispatch("entity.put",json!({"kind":"record","data":{"text":"","title":"导入录音","source":"import","status":"draft","attachmentId":attachment_id,"classId":params.get("classId"),"studentIds":params.get("studentIds"),"providerId":params.get("providerId")}}))?;
                    (self.inner.emit)(json!({"type":"entity.changed","entity":record}));
                    record
                };
                self.transcription_task(
                    required(&record, "id")?.to_string(),
                    attachment_id,
                    optional(&params, "providerId").map(str::to_string),
                )
            }
            "tts.speak" => self.speak(params).await,
            "tts.stop" => {
                if let Some(id) = self
                    .inner
                    .speech
                    .lock()
                    .map_err(|_| anyhow!("语音任务锁不可用"))?
                    .take()
                {
                    let _ = self.inner.tasks.cancel(&id);
                }
                (self.inner.emit)(json!({"type":"tts.stopped"}));
                Ok(json!({"stopped":true}))
            }
            "records.organize"
            | "questions.recognize"
            | "assessments.review"
            | "students.summarize" => {
                let service = self.clone();
                let method = method.to_string();
                let kind = method.clone();
                self.tracked(&kind, json!({}), move |control| async move {
                    service.workflow(&method, params, &control).await
                })
                .await
            }
            _ => bail!("method not found: {method}"),
        }
    }
    fn provider(&self, id: &str) -> Result<SelectedProvider> {
        self.inner
            .registry
            .lock()
            .map_err(|_| anyhow!("模型配置锁不可用"))?
            .get(id)
    }
    fn select(&self, capability: &str, id: Option<&str>) -> Result<SelectedProvider> {
        self.inner
            .registry
            .lock()
            .map_err(|_| anyhow!("模型配置锁不可用"))?
            .select(capability, id)
    }
    fn diagnose(&self, error: &anyhow::Error) {
        if let Some(fault) = error.downcast_ref::<diagnostics::ModelFault>() {
            (self.inner.emit)(fault.event());
        }
    }

    fn sanitize_result(&self, result: Result<Value>) -> Result<Value> {
        // The event redactor also takes the registry lock.
        if let Err(error) = &result {
            self.diagnose(error);
        }
        let registry = self
            .inner
            .registry
            .lock()
            .map_err(|_| anyhow!("模型配置锁不可用"))?;
        match result {
            Ok(mut value) => {
                registry.redact_value(&mut value);
                Ok(value)
            }
            Err(error) => Err(anyhow!(registry.redact(&error.to_string()))),
        }
    }
    async fn execute<F>(&self, control: Control, future: F) -> Result<Value>
    where
        F: Future<Output = Result<Value>>,
    {
        let result=async {
            let _permit=tokio::select! {biased;_=control.cancel.cancelled()=>bail!("任务已取消"),permit=self.inner.capacity.clone().acquire_owned()=>permit.context("任务执行器已关闭")?};
            self.inner.tasks.update(&control.id,0.02,"正在处理");
            tokio::select! {biased;_=control.cancel.cancelled()=>bail!("任务已取消，原始材料已保留"),result=future=>{control.check()?;result}}
        }.await;
        let result = self.sanitize_result(result);
        self.inner.tasks.finish(&control.id, &result);
        result
    }
    fn spawn<F, Fut>(&self, kind: &str, initial: Value, work: F) -> Result<Value>
    where
        F: FnOnce(Control) -> Fut + Send + 'static,
        Fut: Future<Output = Result<Value>> + Send + 'static,
    {
        let (task, control) = self.inner.tasks.create(kind, initial)?;
        let service = self.clone();
        let operation = work(control.clone());
        tokio::spawn(async move {
            let _ = service.execute(control, operation).await;
        });
        Ok(task)
    }
    async fn tracked<F, Fut>(&self, kind: &str, initial: Value, work: F) -> Result<Value>
    where
        F: FnOnce(Control) -> Fut,
        Fut: Future<Output = Result<Value>>,
    {
        let (_, control) = self.inner.tasks.create(kind, initial)?;
        let operation = work(control.clone());
        self.execute(control, operation).await
    }
    async fn start_recording(&self, params: Value) -> Result<Value> {
        let mut slot = self.inner.recording.lock().await;
        if slot.is_some() {
            bail!("已有录音正在进行，请先停止并保存");
        }
        let directory = self.inner.store.data_dir().join("recordings");
        providers::secure_dir(&directory)?;
        let record=self.inner.store.dispatch("entity.put",json!({"kind":"record","data":{"text":"","title":format!("语音记录 {}",chrono::Local::now().format("%m-%d %H:%M")),"source":"recording","status":"draft","classId":params.get("classId"),"studentIds":params.get("studentIds"),"providerId":params.get("providerId")}}))?;
        let id = required(&record, "id")?.to_string();
        let path = directory.join(format!("{id}.capture.wav"));
        (self.inner.emit)(json!({"type":"entity.changed","entity":record}));
        let on_error = {
            let emit = self.inner.emit.clone();
            let id = id.clone();
            Arc::new(move |error: String| {
                emit(
                    json!({"type":"audio.state","state":"interrupted","recordId":id,"error":error}),
                )
            }) as Arc<dyn Fn(String) + Send + Sync>
        };
        let output = path.clone();
        let started = tokio::task::spawn_blocking(move || capture::start(&output, on_error))
            .await.context("录音启动线程异常").and_then(|result| result);
        let capture = match started {
            Ok(capture) => capture,
            Err(error) => {
                let empty = match std::fs::metadata(&path) {
                    Ok(meta) => meta.is_file() && meta.len() <= 44,
                    Err(error) => error.kind() == std::io::ErrorKind::NotFound,
                };
                if empty && self.inner.store.dispatch("entity.delete",json!({"id":id,"expectedRevision":record["revision"]})).is_ok() {
                    if path.exists() { let _ = std::fs::remove_file(path); }
                    (self.inner.emit)(json!({"type":"entity.changed"}));
                }
                return Err(error);
            }
        };
        *slot = Some(Recording {
            id: id.clone(),
            provider_id: optional(&params, "providerId").map(str::to_string),
            capture,
        });
        (self.inner.emit)(json!({"type":"audio.state","state":"recording","recordId":id}));
        Ok(json!({"recordId":id,"state":"recording"}))
    }
    async fn stop_recording(&self, expected: Option<&str>) -> Result<Value> {
        let recording = {
            let mut slot = self.inner.recording.lock().await;
            if expected.is_some_and(|id| slot.as_ref().map(|r| r.id.as_str()) != Some(id)) {
                return Ok(json!({"stopped":false}));
            }
            slot.take().ok_or_else(|| anyhow!("当前没有进行中的录音"))?
        };
        let path = recording.capture.path.clone();
        let id = recording.id;
        let stopped = tokio::task::spawn_blocking(move || recording.capture.stop())
            .await
            .context("录音保存线程异常")?;
        if capture::recover_header(&path)? == 0 {
            // The recording draft may already contain teacher edits. Only discard the empty WAV.
            let _ = std::fs::remove_file(&path);
            (self.inner.emit)(json!({"type":"audio.state","state":"stopped","recordId":id}));
            return Ok(json!({"recordId":id,"state":"stopped",
                "warning":"录音已停止，未收到音频。请检查麦克风后重新录音。"}));
        }
        let attachment = self.inner.store.import_attachment(&path)?;
        let attachment_id = required(&attachment, "id")?.to_string();
        let duration = stopped.as_ref().copied().unwrap_or_else(|_| {
            hound::WavReader::open(&path)
                .map(|r| r.duration() as f64 / r.spec().sample_rate as f64)
                .unwrap_or(0.)
        });
        self.update_record(&id, |data| {
            data["attachmentId"] = json!(attachment_id);
            data["duration"] = json!(duration);
            if data["status"] != "confirmed" { data["status"] = json!("pending"); }
        })?;
        let _ = std::fs::remove_file(&path);
        let mut result = json!({"recordId":id,"state":"stopped","attachmentId":attachment_id});
        if duration > 0. && self.select("asr", recording.provider_id.as_deref()).is_ok() {
            let task = self.transcription_task(id.clone(), attachment_id, recording.provider_id)?;
            result["taskId"] = task["id"].clone();
        } else {
            result["message"] = json!("原始录音已保存。请配置 ASR 模型后导入此附件进行转写。");
        }
        if let Err(error) = stopped {
            result["warning"] = json!(error.to_string());
        }
        (self.inner.emit)(json!({"type":"audio.state","state":"stopped","recordId":id}));
        Ok(result)
    }
    fn recover_recordings(&self) -> Result<()> {
        let directory = self.inner.store.data_dir().join("recordings");
        providers::secure_dir(&directory)?;
        for entry in std::fs::read_dir(directory)? {
            let result = entry.map_err(anyhow::Error::from).and_then(|entry| self.recover_capture(&entry));
            if let Err(error) = result {
                (self.inner.emit)(json!({"type":"audio.state","state":"recovery-error","error":error.to_string()}));
            }
        }
        Ok(())
    }

    fn recover_capture(&self, entry: &std::fs::DirEntry) -> Result<()> {
        let filename = entry.file_name().to_string_lossy().into_owned();
        let Some(id) = filename.strip_suffix(".capture.wav") else { return Ok(()); };
        if !entry.file_type()?.is_file() || entry.metadata()?.len() <= 44 { return Ok(()); }
        let record = self.inner.store.dispatch("entity.get", json!({"id":id}))?;
        if record["kind"] != "record" || record["deletedAt"].is_string() { return Ok(()); }
        let path = entry.path();
        capture::recover_header(&path)?;
        if let Some(linked) = record["data"]["attachmentId"].as_str() {
            // A crash between linking and deleting the capture leaves a duplicate. A
            // different recording attached by the teacher must stay authoritative.
            if let Ok(blob) = self.inner.store.resolve_attachment(linked) {
                if capture::same_audio(&path, &blob)? { std::fs::remove_file(path)?; }
            }
            return Ok(());
        }
        let attachment = self.inner.store.import_attachment(&path)?;
        let mut data = record["data"].clone();
        data["attachmentId"] = attachment["id"].clone();
        if data["status"] != "confirmed" { data["status"] = json!("pending"); }
        let saved = self.inner.store.dispatch("entity.put",json!({"kind":"record","id":id,"data":data,
            "expectedRevision":record["revision"]}))?;
        std::fs::remove_file(path)?;
        (self.inner.emit)(json!({"type":"entity.changed","entity":saved}));
        (self.inner.emit)(json!({"type":"audio.state","state":"recovered","recordId":id,"message":"已恢复中断的录音原件，可继续转写"}));
        Ok(())
    }
    fn update_record(&self, id: &str, mut change: impl FnMut(&mut Value)) -> Result<Value> {
        for attempt in 0..3 {
            let record = self.entity(id, "record")?;
            let mut data = record["data"].clone();
            change(&mut data);
            match self.inner.store.dispatch(
                "entity.put",
                json!({"id":id,"kind":"record","data":data,"expectedRevision":record["revision"]}),
            ) {
                Ok(record) => {
                    (self.inner.emit)(json!({"type":"entity.changed","entity":record}));
                    return Ok(record);
                }
                Err(error) if attempt == 2 => return Err(error),
                Err(_) => {}
            }
        }
        bail!("记录被同时编辑，请重试；原始音频已保留")
    }
    fn transcription_task(
        &self,
        record_id: String,
        attachment_id: String,
        provider_id: Option<String>,
    ) -> Result<Value> {
        let service = self.clone();
        self.spawn(
            "audio.transcribe",
            json!({"recordId":record_id,"attachmentId":attachment_id}),
            move |control| async move {
                service
                    .transcribe(&record_id, &attachment_id, provider_id.as_deref(), &control)
                    .await
            },
        )
    }
    async fn transcribe(
        &self,
        record_id: &str,
        attachment_id: &str,
        provider_id: Option<&str>,
        control: &Control,
    ) -> Result<Value> {
        let provider = self.select("asr", provider_id)?;
        let path = self.inner.store.resolve_attachment(attachment_id)?;
        let record = self.entity(record_id, "record")?;
        let mut hotwords = self.transcription_hotwords(&record)?;
        if provider.profile.protocol != "sherpa-onnx" {
            let mut mask = self.name_mask()?;
            hotwords.retain(|word| mask.protect(word) == *word);
        }
        let mut source = media::AudioSource::open(&path, &control.cancel).await?;
        let duration = source.duration;
        let mut transcript = String::new();
        let mut seconds = 0.;
        loop {
            control.check()?;
            let (next, chunk) = source.next(control.cancel.clone()).await?;
            source = next;
            let Some(samples) = chunk else { break };
            self.inner.tasks.update(
                &control.id,
                (seconds / duration).min(0.94),
                "正在转写音频分段",
            );
            let text = match provider.profile.protocol.as_str() {
                "openai-compatible" => {
                    transport::transcribe(
                        &self.inner.client,
                        &provider,
                        media::wav_bytes(&samples)?,
                        &hotwords,
                    )
                    .await?
                }
                "doubao" | "sherpa-onnx" => {
                    self.transcribe_engine(&provider, &samples, &hotwords, record_id, control)
                        .await?
                }
                _ => bail!("此协议不支持 ASR 转写"),
            };
            control.check()?;
            let text = self
                .inner
                .registry
                .lock()
                .map_err(|_| anyhow!("模型配置锁不可用"))?
                .redact(&text);
            let previous = transcript.clone();
            if !transcript.is_empty() && !text.is_empty() {
                transcript.push('\n');
            }
            transcript.push_str(&text);
            self.update_record(record_id, |data| {
                let editable = data["text"].as_str().unwrap_or("");
                if data["status"] != "confirmed" && (editable.is_empty() || editable == previous) {
                    data["text"] = json!(transcript);
                }
                data["transcript"] = json!(transcript);
                if data["status"] != "confirmed" { data["status"] = json!("pending"); }
                data["duration"] = json!(duration);
                data["providerId"] = json!(provider.profile.id);
            })?;
            (self.inner.emit)(
                json!({"type":"audio.transcript","recordId":record_id,"text":transcript,"final":false}),
            );
            seconds += samples.len() as f64 / media::SAMPLE_RATE as f64;
        }
        if transcript.trim().is_empty() {
            bail!("未识别到语音内容，原始音频已保留。请检查录音音量、语言和模型。");
        }
        (self.inner.emit)(
            json!({"type":"audio.transcript","recordId":record_id,"text":transcript,"final":true}),
        );
        Ok(
            json!({"recordId":record_id,"attachmentId":attachment_id,"transcript":transcript,"duration":duration}),
        )
    }
    async fn transcribe_engine(
        &self,
        provider: &SelectedProvider,
        samples: &[i16],
        hotwords: &[String],
        record_id: &str,
        control: &Control,
    ) -> Result<String> {
        use asr::{AsrEngine, AsrEvent};
        let engine: Box<dyn AsrEngine> = if provider.profile.protocol == "doubao" {
            Box::new(asr::doubao::DoubaoAsr::new(doubao_params(provider)?))
        } else {
            #[cfg(not(feature = "local-asr"))]
            {
                bail!("此构建未启用内嵌 sherpa-onnx；请安装启用 local-asr 的版本，或配置本机兼容 ASR 服务。原始音频已保留。");
            }
            #[cfg(feature = "local-asr")]
            {
                let kind = models::ModelKind::from_asr_engine(provider.model()?)
                    .ok_or_else(|| anyhow!("未知本地 ASR 引擎"))?;
                let path = provider
                    .profile
                    .model_path
                    .as_deref()
                    .ok_or_else(|| anyhow!("请配置本地模型目录"))?;
                if !Path::new(path).is_dir() {
                    bail!("本地模型目录不存在，请安装模型后选择目录");
                }
                let params = asr::local::LocalParams {
                    defaults: Default::default(),
                    vad: Default::default(),
                    sense_voice: asr::local::SenseVoiceParams {
                        language: provider
                            .profile
                            .language
                            .clone()
                            .unwrap_or_else(|| "auto".into()),
                        ..Default::default()
                    },
                    funasr: Default::default(),
                    qwen3: Default::default(),
                    zipformer: Default::default(),
                    punctuation_mode: "auto".into(),
                    hotword_replace: false,
                    stream_simulate: false,
                };
                let mut engine = asr::local::LocalAsr::new(kind, path)?.with_params(params);
                if let Some(path) = provider
                    .profile
                    .options
                    .get("vadModelPath")
                    .and_then(Value::as_str)
                {
                    engine = engine.with_vad_model(path);
                }
                if let Some(path) = provider
                    .profile
                    .options
                    .get("punctuationModelPath")
                    .and_then(Value::as_str)
                {
                    engine = engine.with_punct_model(path);
                }
                Box::new(engine)
            }
        };
        let permit = self.inner.local_capacity.clone().acquire_owned().await?;
        let (audio_tx, audio_rx) = tokio::sync::mpsc::channel(8);
        let (event_tx, mut event_rx) = tokio::sync::mpsc::channel(16);
        let hotwords = hotwords.to_vec();
        // Native ONNX calls cannot abort mid-inference. Keep their permit until this bounded segment actually ends.
        let execution = tokio::spawn(async move {
            let _permit = permit;
            engine.stream(audio_rx, hotwords, event_tx).await
        });
        let samples = samples.to_vec();
        let cancel = control.cancel.clone();
        let feed = tokio::spawn(async move {
            for chunk in samples.chunks(3200) {
                if cancel.is_cancelled() {
                    break;
                }
                let bytes: Vec<u8> = chunk.iter().flat_map(|v| v.to_le_bytes()).collect();
                if audio_tx.send(bytes).await.is_err() {
                    break;
                }
            }
        });
        let mut text = String::new();
        let mut error = None;
        while let Some(event) = event_rx.recv().await {
            control.check()?;
            match event {
                AsrEvent::Final(value) => text = value,
                AsrEvent::Partial(value) => (self.inner.emit)(
                    json!({"type":"audio.transcript","recordId":record_id,"text":value,"partial":true}),
                ),
                AsrEvent::Error(value) => error = Some(value),
            }
        }
        let _ = feed.await;
        execution.await.context("ASR 引擎任务异常")??;
        if let Some(error) = error {
            bail!("{error}");
        }
        Ok(text)
    }
    async fn speak(&self, params: Value) -> Result<Value> {
        let text = required(&params, "text")?.to_string();
        if text.chars().count() > 8000 {
            bail!("单次语音合成最多 8000 字符，请分段处理");
        }
        let provider = self.select("tts", optional(&params, "providerId"))?;
        let voice = optional(&params, "voice")
            .map(str::to_string)
            .or_else(|| provider.profile.voice.clone());
        let service = self.clone();
        let task = self.spawn("tts.speak", json!({}), move |control| async move {
            let audio = match provider.profile.protocol.as_str() {
                "openai-compatible" => {
                    let text = service.name_mask()?.protect(&text);
                    transport::speech(&service.inner.client, &provider, &text, voice.as_deref())
                        .await?
                }
                "system-tts" => {
                    media::system_speech(&text, voice.as_deref(), &control.cancel).await?
                }
                _ => bail!("此协议不支持 TTS；本地可使用系统语音或本机兼容 TTS 服务"),
            };
            control.check()?;
            let directory = tempfile::tempdir()?;
            let path = directory.path().join("speech.wav");
            tokio::fs::write(&path, audio).await?;
            control.check()?;
            let attachment = service.inner.store.import_attachment(&path)?;
            (service.inner.emit)(json!({"type":"tts.ready","attachmentId":attachment["id"]}));
            Ok(json!({"attachmentId":attachment["id"],"playing":false}))
        })?;
        *self
            .inner
            .speech
            .lock()
            .map_err(|_| anyhow!("语音任务锁不可用"))? = Some(required(&task, "id")?.to_string());
        Ok(json!({"taskId":task["id"],"playing":false}))
    }
    async fn test_provider(&self, provider: SelectedProvider) -> Result<Value> {
        let result:Result<String>=async{match provider.profile.protocol.as_str(){
            "system-tts"=>{if !media::system_tts_available(){bail!("未发现可用的系统语音工具。Linux 请安装 espeak-ng，或配置本机 TTS 服务。");}Ok("系统语音工具可用；可执行语音合成验证所选声音".into())},
            "sherpa-onnx"=>{if !cfg!(feature="local-asr"){bail!("当前构建未启用 local-asr，请安装包含 sherpa-onnx 的版本");}models::ModelKind::from_asr_engine(provider.model()?).ok_or_else(||anyhow!("未知本地模型引擎"))?;let path=provider.profile.model_path.as_deref().ok_or_else(||anyhow!("请配置本地模型目录"))?;if !Path::new(path).is_dir(){bail!("本地模型目录不存在");}Ok("本地运行库已启用且目录存在；尚未验证模型推理，请用实际录音测试".into())},
            "doubao"=>{test_doubao(&provider).await?;Ok("豆包 WebSocket 握手成功；尚未执行语音推理".into())},
            _=>{transport::list_models(&self.inner.client,&provider).await?;Ok("服务连接成功，模型列表可读取；尚未执行模型推理".into())},
        }}.await;
        match result {
            Ok(message) => Ok(json!({"ok":true,"message":message})),
            Err(error) => {
                self.diagnose(&error);
                Ok(json!({"ok":false,"message":error.to_string()}))
            }
        }
    }
    fn entity(&self, id: &str, kind: &str) -> Result<Value> {
        let entity = self.inner.store.dispatch("entity.get", json!({"id":id}))?;
        if entity.is_null() || entity["kind"] != kind || entity["deletedAt"].as_str().is_some() {
            bail!("所选{kind}不存在或已删除");
        }
        Ok(entity)
    }
    fn entities(
        &self,
        kind: &str,
        class_id: Option<&str>,
        student_id: Option<&str>,
    ) -> Result<Vec<Value>> {
        let mut items = Vec::new();
        let mut offset = 0;
        loop {
            let result=self.inner.store.dispatch("entity.list",json!({"kind":kind,"classId":class_id,"studentId":student_id,"limit":500,"offset":offset}))?;
            let page = result["items"]
                .as_array()
                .ok_or_else(|| anyhow!("数据列表格式无效"))?;
            items.extend(page.iter().cloned());
            offset += page.len();
            if page.len() < 500 || offset >= result["total"].as_u64().unwrap_or(0) as usize {
                break;
            }
            if offset >= 10_000 {
                bail!("匹配范围过大，请先选择具体班级或学生");
            }
        }
        Ok(items)
    }
}
fn required<'a>(value: &'a Value, key: &str) -> Result<&'a str> {
    value
        .get(key)
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| anyhow!("invalid params: 缺少 {key}"))
}
fn optional<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value
        .get(key)
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
}
fn doubao_params(provider: &SelectedProvider) -> Result<asr::doubao::DoubaoParams> {
    use asr::doubao::*;
    let credential = provider
        .credential
        .as_deref()
        .ok_or_else(|| anyhow!("请配置豆包 API Key"))?;
    let mut request = DoubaoRequestConfig::default();
    if let Some(language) = &provider.profile.language {
        request.language = language.clone();
    }
    Ok(DoubaoParams {
        url: provider
            .profile
            .base_url
            .clone()
            .unwrap_or_else(|| DOUBAO_WS_URL.into()),
        resource_id: provider
            .profile
            .options
            .get("resourceId")
            .and_then(Value::as_str)
            .unwrap_or(DOUBAO_RESOURCE_ID)
            .into(),
        model_name: provider
            .profile
            .model
            .clone()
            .unwrap_or_else(|| MODEL_NAME.into()),
        model_version: provider
            .profile
            .options
            .get("modelVersion")
            .and_then(Value::as_str)
            .unwrap_or(MODEL_VERSION)
            .into(),
        api_key: credential.to_string(),
        request,
        custom_fields: vec![],
    })
}
async fn test_doubao(provider: &SelectedProvider) -> Result<()> {
    use tokio_tungstenite::tungstenite::{client::IntoClientRequest, http::HeaderValue};
    let params = doubao_params(provider)?;
    let mut request = params.url.into_client_request()?;
    let headers = request.headers_mut();
    headers.insert(
        "X-Api-Resource-Id",
        HeaderValue::from_str(&params.resource_id)?,
    );
    headers.insert(
        "X-Api-Connect-Id",
        HeaderValue::from_str(&uuid::Uuid::new_v4().to_string())?,
    );
    headers.insert("X-Api-Key", HeaderValue::from_str(&params.api_key)?);
    let (mut socket, _) = tokio::time::timeout(
        Duration::from_secs(15),
        tokio_tungstenite::connect_async(request),
    )
    .await
    .map_err(|_| anyhow!("豆包连接超时"))?
    .map_err(|_| anyhow!("豆包连接失败，请检查端点、凭据及网络"))?;
    let _ = socket.close(None).await;
    Ok(())
}
