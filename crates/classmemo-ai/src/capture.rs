#[cfg(feature = "native-audio")]
use anyhow::Context;
use anyhow::{anyhow, bail, Result};
use std::{
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    thread::JoinHandle,
};

pub struct Capture {
    stopped: Arc<AtomicBool>,
    running: Arc<AtomicBool>,
    issue: Arc<Mutex<Option<String>>>,
    join: Option<JoinHandle<Result<f64>>>,
    pub path: PathBuf,
}

impl Capture {
    pub fn status(&self) -> (bool, Option<String>) {
        (
            self.running.load(Ordering::Acquire),
            self.issue.lock().ok().and_then(|e| e.clone()),
        )
    }
    pub fn stop(mut self) -> Result<f64> {
        self.stopped.store(true, Ordering::Release);
        self.join
            .take()
            .ok_or_else(|| anyhow!("录音已停止"))?
            .join()
            .map_err(|_| anyhow!("录音线程异常，原始音频文件仍已保留"))?
    }
}

impl Drop for Capture {
    fn drop(&mut self) {
        self.stopped.store(true, Ordering::Release);
    }
}

#[cfg(not(feature = "native-audio"))]
pub fn start(_path: &Path, _on_error: Arc<dyn Fn(String) + Send + Sync>) -> Result<Capture> {
    bail!("此构建未包含原生录音模块。请安装带 native-audio 功能的桌面版本；当前仍可导入已有音频。")
}

#[cfg(feature = "native-audio")]
pub fn start(path: &Path, on_error: Arc<dyn Fn(String) + Send + Sync>) -> Result<Capture> {
    use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
    use std::sync::mpsc;
    use std::time::{Duration, Instant};
    let stopped = Arc::new(AtomicBool::new(false));
    let running = Arc::new(AtomicBool::new(false));
    let issue = Arc::new(Mutex::new(None));
    let thread_stop = stopped.clone();
    let thread_running = running.clone();
    let thread_issue = issue.clone();
    let output = path.to_path_buf();
    let (ready_tx, ready_rx) = mpsc::sync_channel(1);
    let join = std::thread::Builder::new()
        .name("classmemo-microphone".into())
        .spawn(move || {
            let result = (|| -> Result<f64> {
                let device = cpal::default_host()
                    .default_input_device()
                    .ok_or_else(|| anyhow!("未检测到麦克风，请连接设备并授权麦克风访问"))?;
                let config = device
                    .default_input_config()
                    .context("无法读取麦克风设置，请检查系统权限")?;
                let rate = config.sample_rate().0;
                let channels = config.channels();
                let sample_format = config.sample_format();
                if rate == 0 || channels == 0 {
                    bail!("麦克风采样参数无效");
                }
                let (audio_tx, audio_rx) = mpsc::sync_channel::<Vec<i16>>(128);
                let failure = {
                    let issue = thread_issue.clone();
                    let stop = thread_stop.clone();
                    let emit = on_error.clone();
                    Arc::new(move |message: String| {
                        if let Ok(mut slot) = issue.lock() {
                            if slot.is_none() {
                                *slot = Some(message.clone());
                                emit(message);
                            }
                        }
                        stop.store(true, Ordering::Release);
                    })
                };
                let make_error = {
                    let failure = failure.clone();
                    move |_error: cpal::StreamError| {
                        failure("麦克风采集中断，已采集音频保留；请停止录音后检查设备".into())
                    }
                };
                let config: cpal::StreamConfig = config.into();
                let stream = match sample_format {
                    cpal::SampleFormat::F32 => build::<f32>(
                        &device,
                        &config,
                        channels,
                        audio_tx,
                        failure.clone(),
                        make_error,
                    ),
                    cpal::SampleFormat::I16 => build::<i16>(
                        &device,
                        &config,
                        channels,
                        audio_tx,
                        failure.clone(),
                        make_error,
                    ),
                    cpal::SampleFormat::U16 => build::<u16>(
                        &device,
                        &config,
                        channels,
                        audio_tx,
                        failure.clone(),
                        make_error,
                    ),
                    cpal::SampleFormat::I32 => build::<i32>(
                        &device,
                        &config,
                        channels,
                        audio_tx,
                        failure.clone(),
                        make_error,
                    ),
                    cpal::SampleFormat::F64 => build::<f64>(
                        &device,
                        &config,
                        channels,
                        audio_tx,
                        failure.clone(),
                        make_error,
                    ),
                    _ => {
                        return Err(anyhow!(
                            "麦克风采样格式不受支持，请在系统设置中选择标准 PCM 设备"
                        ))
                    }
                }
                .context("无法打开麦克风，请检查设备和系统麦克风权限")?;
                let mut writer = CapturePcm::with_limit(
                    &output, rate, classmemo_core::MAX_ATTACHMENT_BYTES,
                )?;
                writer.writer.flush()?;
                stream.play().context("无法开始麦克风采集")?;
                thread_running.store(true, Ordering::Release);
                if ready_tx.send(Ok(())).is_err() {
                    thread_stop.store(true, Ordering::Release);
                }
                let mut flush = Instant::now();
                while !thread_stop.load(Ordering::Acquire) {
                    match audio_rx.recv_timeout(Duration::from_millis(100)) {
                        Ok(block) => {
                            if writer.append(&block)? {
                                failure("录音已达到单段大小上限（约 139 分钟），已停止采集并保留原始音频；请保存后开始新录音".into());
                            }
                        }
                        Err(mpsc::RecvTimeoutError::Timeout) => {}
                        Err(mpsc::RecvTimeoutError::Disconnected) => break,
                    }
                    if flush.elapsed() > Duration::from_secs(1) {
                        writer.writer.flush()?;
                        flush = Instant::now();
                    }
                }
                drop(stream);
                for block in audio_rx.try_iter() {
                    writer.append(&block)?;
                }
                writer.finish()
            })();
            thread_running.store(false, Ordering::Release);
            if let Err(error) = &result {
                let message = error.to_string();
                let _ = ready_tx.send(Err(message.clone()));
                if let Ok(mut issue) = thread_issue.lock() {
                    *issue = Some(message.clone());
                }
                on_error(message);
            }
            result
        })?;
    match ready_rx.recv_timeout(std::time::Duration::from_secs(10)) {
        Ok(Ok(())) => Ok(Capture {
            stopped,
            running,
            issue,
            join: Some(join),
            path: path.to_path_buf(),
        }),
        Ok(Err(message)) => {
            stopped.store(true, Ordering::Release);
            Err(anyhow!(message))
        }
        Err(_) => {
            stopped.store(true, Ordering::Release);
            bail!("打开麦克风超时，请检查系统权限后重试")
        }
    }
}

#[cfg(feature = "native-audio")]
fn build<T>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    channels: u16,
    sender: std::sync::mpsc::SyncSender<Vec<i16>>,
    failure: Arc<dyn Fn(String) + Send + Sync>,
    error: impl FnMut(cpal::StreamError) + Send + 'static,
) -> std::result::Result<cpal::Stream, cpal::BuildStreamError>
where
    T: cpal::SizedSample,
    f32: cpal::FromSample<T>,
{
    use cpal::traits::DeviceTrait;
    device.build_input_stream(
        config,
        move |data: &[T], _: &cpal::InputCallbackInfo| {
            let mono: Vec<i16> = data
                .chunks_exact(channels as usize)
                .map(|frame| {
                    let sample =
                        frame.iter().map(|s| s.to_sample::<f32>()).sum::<f32>() / channels as f32;
                    (sample.clamp(-1., 1.) * 32767.).round() as i16
                })
                .collect();
            if sender.try_send(mono).is_err() {
                failure("磁盘写入速度不足或录音队列中断，已停止采集以保留现有音频".into());
            }
        },
        error,
        None,
    )
}

pub fn same_audio(left: &Path, right: &Path) -> Result<bool> {
    use std::io::Read;
    let mut a = std::io::BufReader::new(std::fs::File::open(left)?);
    let mut b = std::io::BufReader::new(std::fs::File::open(right)?);
    let len = a.get_ref().metadata()?.len();
    if len != b.get_ref().metadata()?.len() { return Ok(false); }
    let (mut x, mut y) = ([0; 8192], [0; 8192]);
    loop {
        let n = a.read(&mut x)?;
        if n == 0 { return Ok(true); }
        b.read_exact(&mut y[..n])?;
        if x[..n] != y[..n] { return Ok(false); }
    }
}

/// Recording files are 16-bit PCM with a canonical 44-byte header. Recover bytes
/// written since the last header checkpoint and return the number of complete samples.
pub fn recover_header(path: &Path) -> Result<u64> {
    use std::io::{Read, Seek, SeekFrom, Write};
    let mut file = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(path)?;
    let length = file.metadata()?.len();
    if length < 44 || length > u32::MAX as u64 {
        bail!("录音恢复文件大小无效");
    }
    let mut header = [0u8; 44];
    file.read_exact(&mut header)?;
    if &header[0..4] != b"RIFF" || &header[8..12] != b"WAVE" || &header[36..40] != b"data" {
        bail!("录音恢复文件格式无效");
    }
    let data = ((length - 44) / 2) * 2;
    file.set_len(data + 44)?;
    file.seek(SeekFrom::Start(4))?;
    file.write_all(&((data + 36) as u32).to_le_bytes())?;
    file.seek(SeekFrom::Start(40))?;
    file.write_all(&(data as u32).to_le_bytes())?;
    file.sync_all()?;
    Ok(data / 2)
}

// Disk output is exercised separately from a physical microphone, so limits
// and resampling can be verified on every build host.
#[cfg(any(feature = "native-audio", test))]
struct CapturePcm {
    writer: hound::WavWriter<std::io::BufWriter<std::fs::File>>,
    samples: u64,
    rate: u32,
    max_samples: u64,
    phase: u32,
    weighted: f64,
}
#[cfg(any(feature = "native-audio", test))]
impl CapturePcm {
    fn with_limit(path: &Path, rate: u32, bytes: u64) -> Result<Self> {
        if !(8_000..=192_000).contains(&rate) || bytes < 46 {
            bail!("录音采样参数或文件大小上限无效");
        }
        Ok(Self {
            writer: hound::WavWriter::create(
                path,
                hound::WavSpec {
                    channels: 1,
                    sample_rate: crate::media::SAMPLE_RATE,
                    bits_per_sample: 16,
                    sample_format: hound::SampleFormat::Int,
                },
            )?,
            samples: 0,
            rate,
            max_samples: (bytes - 44) / 2,
            phase: 0,
            weighted: 0.,
        })
    }
    fn append(&mut self, block: &[i16]) -> Result<bool> {
        for sample in block {
            // Integrate each input sample over the output sampling interval.
            // Keeping rational phase across callbacks prevents 44.1 kHz drift
            // and averages rather than discarding samples when downsampling.
            let mut remaining = crate::media::SAMPLE_RATE;
            while remaining > 0 {
                if self.samples >= self.max_samples {
                    return Ok(true);
                }
                let weight = remaining.min(self.rate - self.phase);
                self.weighted += *sample as f64 * weight as f64;
                self.phase += weight;
                remaining -= weight;
                if self.phase == self.rate {
                    self.writer.write_sample(
                        (self.weighted / self.rate as f64)
                            .round()
                            .clamp(i16::MIN as f64, i16::MAX as f64) as i16,
                    )?;
                    self.samples += 1;
                    self.phase = 0;
                    self.weighted = 0.;
                }
            }
        }
        Ok(self.samples >= self.max_samples)
    }
    fn finish(self) -> Result<f64> {
        self.writer.finalize()?;
        Ok(self.samples as f64 / crate::media::SAMPLE_RATE as f64)
    }
}

#[cfg(test)]
mod capture_tests {
    use super::*;

    #[tokio::test]
    async fn stopping_before_the_first_sample_keeps_teacher_edits_and_returns_to_idle() {
        let directory = tempfile::tempdir().unwrap();
        let store = Arc::new(classmemo_core::Store::open(directory.path()).unwrap());
        let events = Arc::new(Mutex::new(Vec::new()));
        let received = events.clone();
        let ai = crate::AiService::new(store.clone(), Arc::new(move |event| {
            received.lock().unwrap().push(event);
        })).unwrap();
        for interrupted in [false, true] {
            let record = store.dispatch("entity.put", serde_json::json!({
                "kind":"record","data":{"source":"recording","status":"draft","text":""}
            })).unwrap();
            let id = record["id"].as_str().unwrap();
            let path = directory.path().join("recordings").join(format!("{id}.capture.wav"));
            let pcm = CapturePcm::with_limit(&path, 16_000, 1024).unwrap();
            let capture = Capture {
                stopped: Arc::new(AtomicBool::new(false)),
                running: Arc::new(AtomicBool::new(!interrupted)),
                issue: Arc::new(Mutex::new(interrupted.then(|| "麦克风已断开".to_owned()))),
                path: path.clone(),
                join: Some(std::thread::spawn(move || {
                    let duration = pcm.finish()?;
                    if interrupted { bail!("麦克风已断开"); }
                    Ok(duration)
                })),
            };
            *ai.inner.recording.lock().await = Some(crate::Recording {
                id: id.to_owned(), provider_id: None, capture
            });
            let edited = store.dispatch("entity.put", serde_json::json!({
                "kind":"record","id":id,"expectedRevision":record["revision"],
                "data":{"source":"recording","status":"draft","text":"老师手写的课堂观察"}
            })).unwrap();
            let result = ai.dispatch("audio.stop", serde_json::json!({"recordId":id})).await.unwrap();
            assert_eq!(result["state"], "stopped");
            assert!(result["warning"].as_str().is_some_and(|text| text.contains("未收到音频")));
            assert!(result.get("attachmentId").is_none());
            assert!(result.get("taskId").is_none());
            assert_eq!(ai.dispatch("audio.status", serde_json::json!({})).await.unwrap()["state"], "idle");
            assert!(events.lock().unwrap().iter().any(|event| event["type"] == "audio.state"
                && event["state"] == "stopped" && event["recordId"] == id));
            assert_eq!(store.dispatch("entity.get", serde_json::json!({"id":id})).unwrap(), edited);
            assert!(store.dispatch("attachments.list", serde_json::json!({})).unwrap().as_array().unwrap().is_empty());
            assert!(!path.exists());
        }
    }

    #[test]
    fn capture_resamples_to_16k_without_drift_across_callback_boundaries() {
        let directory = tempfile::tempdir().unwrap();
        for rate in [8_000, 16_000, 44_100, 48_000, 96_000] {
            let path = directory.path().join(format!("{rate}.wav"));
            let mut capture = CapturePcm::with_limit(&path, rate, 1_000_000).unwrap();
            let audio = vec![1_000i16; rate as usize];
            for block in audio.chunks(137) {
                assert!(!capture.append(block).unwrap());
            }
            assert_eq!(capture.finish().unwrap(), 1.0);
            let mut reader = hound::WavReader::open(path).unwrap();
            assert_eq!(reader.spec().sample_rate, 16_000);
            let samples: Vec<_> = reader.samples::<i16>().collect::<Result<_, _>>().unwrap();
            assert_eq!(samples.len(), 16_000);
            assert!(samples.iter().all(|sample| *sample == 1_000));
        }
    }

    #[test]
    fn attachment_byte_limit_includes_header_and_cannot_overflow_on_queue_drain() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("limited.wav");
        let mut capture = CapturePcm::with_limit(&path, 48_000, 44 + 2 * 10).unwrap();
        assert!(capture.append(&[1_000; 1_000]).unwrap());
        assert!(capture.append(&[2_000; 1_000]).unwrap());
        capture.finish().unwrap();
        assert_eq!(std::fs::metadata(&path).unwrap().len(), 64);
        let reader = hound::WavReader::open(path).unwrap();
        assert_eq!(reader.duration(), 10);
    }
}
