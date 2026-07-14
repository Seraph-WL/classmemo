use crate::audio::{f32_to_i16le, resample_linear, to_mono};
use anyhow::Result;
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use tokio::sync::mpsc::Sender;

#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum RecState {
    Idle,
    Recording,
}

pub struct Recorder {
    state: RecState,
}
impl Recorder {
    pub fn new() -> Self {
        Self {
            state: RecState::Idle,
        }
    }
    pub fn state(&self) -> RecState {
        self.state
    }
    pub fn begin(&mut self) -> Result<(), String> {
        if self.state == RecState::Recording {
            return Err("already recording".into());
        }
        self.state = RecState::Recording;
        Ok(())
    }
    pub fn end(&mut self) -> Result<(), String> {
        if self.state == RecState::Idle {
            return Err("not recording".into());
        }
        self.state = RecState::Idle;
        Ok(())
    }
}

/// 采集句柄:drop 即停止采集。
/// cpal::Stream 在 macOS 上 !Send,因此流只存活在专属采集线程内,
/// 句柄本身只持有 stop 通道 + JoinHandle,可安全放入 tauri 管理的状态。
///
/// 额外持有一个 `captured_bytes` 累加器(采集回调每产出一个
/// 分块就 +=其字节数),供 `session::stop_recording` 在 drop 句柄前读取本段实际
/// 采集到的音频量,判定「极短误触」。计数器随句柄创建/销毁,天然按段隔离,
/// 无需显式复位。
pub struct CaptureHandle {
    stop_tx: std::sync::mpsc::Sender<()>,
    join: Option<std::thread::JoinHandle<()>>,
    captured_bytes: Arc<AtomicUsize>,
}

impl CaptureHandle {
    /// 本段已采集音频的累计字节数(16kHz 单声道 i16 小端,见采集回调)。
    pub fn captured_bytes(&self) -> usize {
        self.captured_bytes.load(Ordering::Relaxed)
    }
}

impl Drop for CaptureHandle {
    fn drop(&mut self) {
        let _ = self.stop_tx.send(());
        if let Some(join) = self.join.take() {
            let _ = join.join();
        }
    }
}

pub fn start_capture(chunk_tx: Sender<Vec<u8>>) -> Result<CaptureHandle> {
    let (stop_tx, stop_rx) = std::sync::mpsc::channel::<()>();
    let (setup_tx, setup_rx) = std::sync::mpsc::channel::<std::result::Result<(), String>>();
    // 采集字节累加器:回调线程持一份 clone 累加,句柄持一份供 stop 时读取。
    // (计数器留在 recorder.rs、经句柄暴露,故 start_capture 签名不变——
    // permissions.rs 等既有调用方无需改动。)
    let captured_bytes = Arc::new(AtomicUsize::new(0));
    let captured_cb = captured_bytes.clone();
    let join = std::thread::spawn(move || {
        // 流在本线程创建、播放、销毁,绝不跨线程移动。
        let stream = match build_and_play_stream(chunk_tx, captured_cb) {
            Ok(s) => s,
            Err(e) => {
                let _ = setup_tx.send(Err(e.to_string()));
                return;
            }
        };
        let _ = setup_tx.send(Ok(()));
        // 收到停止信号或句柄被 drop(通道断开)即退出并销毁流。
        let _ = stop_rx.recv();
        drop(stream);
    });
    // 10s:macOS 首次运行的麦克风权限弹窗/慢驱动可能让 setup 超过 3s。
    match setup_rx.recv_timeout(std::time::Duration::from_secs(10)) {
        Ok(Ok(())) => Ok(CaptureHandle {
            stop_tx,
            join: Some(join),
            captured_bytes,
        }),
        Ok(Err(e)) => {
            let _ = join.join(); // 线程已在出错后返回,快速回收
            Err(anyhow::anyhow!(e))
        }
        // 超时路径自愈,不 join(join 会同样阻塞在被卡住的 OS 调用上):
        // stop_tx 只在 Ok 分支移入 CaptureHandle,本分支随 Err 返回被 drop,
        // 通道仅剩的 Sender 消失。被卡住的 OS 调用一旦返回:
        //  - setup 失败 → 线程发送 Err(接收端已 drop,忽略)后直接 return;
        //  - setup 成功 → 线程发送 Ok 后 stop_rx.recv() 立即得到 Disconnected,
        //    drop(stream) 并退出。
        // 因此线程泄漏时长以被阻塞的 OS 调用为上界,不会无限存活。
        Err(_) => Err(anyhow::anyhow!("capture setup timed out")),
    }
}

fn build_and_play_stream(
    chunk_tx: Sender<Vec<u8>>,
    captured_bytes: Arc<AtomicUsize>,
) -> Result<cpal::Stream> {
    let device = cpal::default_host()
        .default_input_device()
        .ok_or_else(|| anyhow::anyhow!("no input device"))?;
    let cfg = device.default_input_config()?;
    let sr = cfg.sample_rate().0;
    let ch = cfg.channels();
    let mut buf: Vec<f32> = Vec::new();
    let frames_per_chunk = (sr / 10) as usize; // 100ms(按源采样率)
    let stream = device.build_input_stream(
        &cfg.into(),
        move |data: &[f32], _: &cpal::InputCallbackInfo| {
            buf.extend_from_slice(data);
            while buf.len() >= frames_per_chunk * ch as usize {
                let take: Vec<f32> = buf.drain(..frames_per_chunk * ch as usize).collect();
                let mono = to_mono(&take, ch);
                let rs = resample_linear(&mono, sr, 16000);
                let pcm = f32_to_i16le(&rs);
                // 统计实际产出的 16kHz 单声道 i16 字节数
                // (无论 try_send 是否因背压丢弃,音频都已采到),供 stop 判定误触。
                captured_bytes.fetch_add(pcm.len(), Ordering::Relaxed);
                let _ = chunk_tx.try_send(pcm);
            }
        },
        |e| log::warn!("[classmemo] 音频采集回调错误: {e}"),
        None,
    )?;
    stream.play()?;
    Ok(stream)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn toggle_lifecycle() {
        let mut r = Recorder::new();
        assert!(matches!(r.state(), RecState::Idle));
        r.begin().unwrap();
        assert!(matches!(r.state(), RecState::Recording));
        assert!(r.begin().is_err()); // 重复开始报错
        r.end().unwrap();
        assert!(matches!(r.state(), RecState::Idle));
        assert!(r.end().is_err()); // 空停报错
    }
    #[test]
    fn capture_handle_is_send_and_sync() {
        fn assert_send<T: Send>() {}
        fn assert_sync<T: Sync>() {}
        assert_send::<CaptureHandle>();
        assert_sync::<CaptureHandle>();
    }
}
