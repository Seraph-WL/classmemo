use anyhow::{anyhow, bail, Context, Result};
use hound::{SampleFormat, WavReader, WavSpec, WavWriter};
use std::{
    fs::File,
    io::{BufReader, Cursor},
    path::{Path, PathBuf},
    process::Stdio,
};
use tokio::io::AsyncWriteExt;
use tokio_util::sync::CancellationToken;

pub const SAMPLE_RATE: u32 = 16_000;
pub const SEGMENT_SECONDS: u32 = 60;
const MAX_SECONDS: f64 = 10_800.;

pub struct AudioSource {
    reader: WavReader<BufReader<File>>,
    _temporary: Option<tempfile::TempDir>,
    rate: u32,
    channels: u16,
    bits: u16,
    float: bool,
    phase: u32,
    previous: f32,
    pub duration: f64,
}

impl AudioSource {
    pub async fn open(path: &Path, cancel: &CancellationToken) -> Result<Self> {
        if let Ok(reader) = WavReader::open(path) {
            return Self::from_reader(reader, None);
        }
        let temporary = tempfile::tempdir().context("无法创建音频处理临时目录")?;
        let output = temporary.path().join("decoded.wav");
        let executable=std::env::var_os("CLASSMEMO_FFMPEG").map(PathBuf::from).or_else(|| executable("ffmpeg"))
            .ok_or_else(||anyhow!("此音频格式需要 FFmpeg 解码。请安装 FFmpeg 或使用包含解码器的桌面安装包；也可以导入 PCM WAV。原始附件已保留。"))?;
        let mut process = tokio::process::Command::new(executable);
        process
            .args(["-nostdin", "-v", "error", "-y", "-i"])
            .arg(path)
            .args([
                "-vn",
                "-ac",
                "1",
                "-ar",
                "16000",
                "-t",
                "10801",
                "-c:a",
                "pcm_s16le",
            ])
            .arg(&output)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .kill_on_drop(true);
        let status = tokio::select! {
            _=cancel.cancelled()=>bail!("音频解码已取消，原始附件已保留"),
            status=process.status()=>status.context("无法启动 FFmpeg；请检查解码器安装")?,
        };
        if !status.success() {
            bail!("音频解码失败，文件可能损坏或格式不受支持；原始附件已保留");
        }
        let reader = WavReader::open(&output).context("FFmpeg 没有生成有效 PCM WAV")?;
        Self::from_reader(reader, Some(temporary))
    }

    fn from_reader(
        reader: WavReader<BufReader<File>>,
        temporary: Option<tempfile::TempDir>,
    ) -> Result<Self> {
        let spec = reader.spec();
        if spec.channels == 0 || spec.channels > 8 || !(8000..=192000).contains(&spec.sample_rate) {
            bail!("音频采样参数不受支持；请转换为 16 kHz 单声道 PCM WAV");
        }
        let duration = reader.duration() as f64 / spec.sample_rate as f64;
        if duration > MAX_SECONDS {
            bail!("单次录音最长支持 3 小时，请分段导入；完整原始附件已保留");
        }
        if duration <= 0. {
            bail!("音频为空，原始附件已保留");
        }
        Ok(Self {
            reader,
            _temporary: temporary,
            rate: spec.sample_rate,
            channels: spec.channels,
            bits: spec.bits_per_sample,
            float: spec.sample_format == SampleFormat::Float,
            phase: 0,
            previous: 0.,
            duration,
        })
    }

    pub async fn next(mut self, cancel: CancellationToken) -> Result<(Self, Option<Vec<i16>>)> {
        tokio::task::spawn_blocking(move || {
            let limit = (SAMPLE_RATE * SEGMENT_SECONDS) as usize;
            let mut out = Vec::with_capacity(limit);
            let mut frames = 0usize;
            while out.len() < limit {
                if frames % 4096 == 0 && cancel.is_cancelled() {
                    bail!("音频处理已取消");
                }
                let mut sum = 0.;
                for channel in 0..self.channels {
                    let sample = if self.float {
                        self.reader
                            .samples::<f32>()
                            .next()
                            .transpose()
                            .context("WAV 浮点样本损坏")?
                    } else {
                        self.reader
                            .samples::<i32>()
                            .next()
                            .transpose()
                            .context("WAV PCM 样本损坏")?
                            .map(|v| v as f32 / (1u64 << (self.bits - 1)) as f32)
                    };
                    match sample {
                        Some(value) => sum += value,
                        None if channel == 0 => {
                            return Ok((self, if out.is_empty() { None } else { Some(out) }))
                        }
                        None => bail!("WAV 声道数据不完整"),
                    }
                }
                let current = sum / self.channels as f32;
                self.phase += SAMPLE_RATE;
                while self.phase >= self.rate {
                    self.phase -= self.rate;
                    let weight = (1. - self.phase as f32 / SAMPLE_RATE as f32).clamp(0., 1.);
                    let value = self.previous + (current - self.previous) * weight;
                    out.push((value.clamp(-1., 1.) * 32767.).round() as i16);
                }
                self.previous = current;
                frames += 1;
            }
            Ok((self, Some(out)))
        })
        .await
        .context("音频处理线程异常")?
    }
}

pub fn wav_bytes(samples: &[i16]) -> Result<Vec<u8>> {
    let mut cursor = Cursor::new(Vec::with_capacity(samples.len() * 2 + 44));
    {
        let mut writer = WavWriter::new(
            &mut cursor,
            WavSpec {
                channels: 1,
                sample_rate: SAMPLE_RATE,
                bits_per_sample: 16,
                sample_format: SampleFormat::Int,
            },
        )?;
        for sample in samples {
            writer.write_sample(*sample)?;
        }
        writer.finalize()?;
    }
    Ok(cursor.into_inner())
}

pub fn executable(name: &str) -> Option<PathBuf> {
    std::env::var_os("PATH").and_then(|paths| {
        std::env::split_paths(&paths)
            .map(|p| p.join(name))
            .find(|p| p.is_file())
    })
}

pub fn system_tts_available() -> bool {
    if cfg!(target_os = "macos") {
        executable("say").is_some()
    } else if cfg!(target_os = "windows") {
        executable("powershell.exe").is_some()
    } else {
        executable("espeak-ng")
            .or_else(|| executable("espeak"))
            .is_some()
    }
}

pub async fn system_speech(
    text: &str,
    voice: Option<&str>,
    cancel: &CancellationToken,
) -> Result<Vec<u8>> {
    let temporary = tempfile::tempdir()?;
    let output = temporary.path().join("speech.wav");
    let mut command;
    if cfg!(target_os = "macos") {
        command = tokio::process::Command::new(
            executable("say").ok_or_else(|| anyhow!("系统语音工具 say 不可用"))?,
        );
        command.args(["-o"]).arg(&output).args([
            "--file-format=WAVE",
            "--data-format=LEI16@22050",
            "-f",
            "-",
        ]);
        if let Some(voice) = voice {
            command.arg("-v").arg(voice);
        }
    } else if cfg!(target_os = "windows") {
        let script = temporary.path().join("speak.ps1");
        std::fs::write(&script,"param([string]$OutputPath,[string]$Voice)\n$ErrorActionPreference='Stop'\nAdd-Type -AssemblyName System.Speech\n$s=New-Object System.Speech.Synthesis.SpeechSynthesizer\ntry { if($Voice) {$s.SelectVoice($Voice)}; $s.SetOutputToWaveFile($OutputPath); $s.Speak([Console]::In.ReadToEnd()) } finally {$s.Dispose()}\n")?;
        command = tokio::process::Command::new(
            executable("powershell.exe").ok_or_else(|| anyhow!("Windows 系统语音工具不可用"))?,
        );
        command
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
            ])
            .arg(script)
            .arg(&output)
            .arg(voice.unwrap_or(""));
    } else {
        command=tokio::process::Command::new(executable("espeak-ng").or_else(||executable("espeak")).ok_or_else(||anyhow!("未找到本地语音合成工具。Linux 请安装 espeak-ng；也可配置本机 OpenAI-compatible TTS 服务。"))?);
        command.arg("-w").arg(&output).arg("--stdin");
        if let Some(voice) = voice {
            command.arg("-v").arg(voice);
        }
    }
    command
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    let mut child = command.spawn().context("无法启动本地语音合成工具")?;
    let mut stdin = child
        .stdin
        .take()
        .ok_or_else(|| anyhow!("无法向系统语音工具发送文本"))?;
    stdin.write_all(text.as_bytes()).await?;
    drop(stdin);
    let status = tokio::select! {
        _=cancel.cancelled()=>bail!("语音合成已取消"),
        result=child.wait()=>result?,
    };
    if !status.success() {
        bail!("系统语音合成失败，请检查所选声音是否已安装");
    }
    let data = tokio::fs::read(output).await?;
    if WavReader::new(Cursor::new(&data)).is_err() {
        bail!("本地语音工具未生成有效 WAV");
    }
    Ok(data)
}
