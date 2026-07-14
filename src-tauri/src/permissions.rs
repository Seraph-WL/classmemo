//! 系统权限检测:麦克风(`AVCaptureDevice.authorizationStatusForMediaType:`)
//! 与辅助功能(`AXIsProcessTrusted()`)。用 objc2 的
//! `msg_send!`/`class!` 直接调 AVCaptureDevice 的类方法查询麦克风授权,
//! 辅助功能用 `extern "C" fn AXIsProcessTrusted() -> u8`(需要
//! `build.rs` 链接 `ApplicationServices`/`AVFoundation` framework)。
//!
//! Windows 分支:两项都直接返回 `Granted` 常量——Windows 没有
//! 等价的系统级 TCC 查询 API,真正的麦克风/快捷键权限交由
//! `getUserMedia`/`tauri-plugin-global-shortcut` 自身的系统弹窗处理,
//! 暂不做进一步适配。

use serde::Serialize;

/// 归一化后的权限状态,供前端 UI 展示。
/// `granted` → 已授权;`denied`/`not_determined` → 未授权(显示"去开启")。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PermStatus {
    Granted,
    Denied,
    NotDetermined,
}

impl PermStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            PermStatus::Granted => "granted",
            PermStatus::Denied => "denied",
            PermStatus::NotDetermined => "not_determined",
        }
    }
}

/// `check_permissions` 的返回体:字段用 `String`(而不是直接暴露
/// `PermStatus` 枚举)以保持前端 IPC 类型简单、接口签名稳定。
#[derive(Debug, Clone, Serialize)]
pub struct PermissionsDto {
    pub mic: String,
    pub accessibility: String,
}

/// 把 macOS `AVAuthorizationStatusForMediaType` 的原始整数值映射成三态。
/// 纯函数,不碰 FFI——四个已知取值 + 未知兜底均可单测覆盖。
pub fn map_av_authorization_status(raw: isize) -> PermStatus {
    match raw {
        0 => PermStatus::NotDetermined, // AVAuthorizationStatusNotDetermined —— 从未询问过
        1 => PermStatus::Denied, // AVAuthorizationStatusRestricted —— 家长控制/MDM 限制,用户无法自行开启,按"未授权"展示
        2 => PermStatus::Denied, // AVAuthorizationStatusDenied —— 用户拒绝
        3 => PermStatus::Granted, // AVAuthorizationStatusAuthorized
        _ => PermStatus::NotDetermined, // 未知值兜底,当作"未请求"处理(仍可跳系统设置)
    }
}

/// 把 `AXIsProcessTrusted()` 的布尔结果映射成三态。辅助功能没有"未请求"
/// 这一中间态——要么信任要么不信任,不信任统一按"未授权"展示。
pub fn accessibility_status_from_trusted(trusted: bool) -> PermStatus {
    if trusted {
        PermStatus::Granted
    } else {
        PermStatus::Denied
    }
}

#[cfg(target_os = "macos")]
fn check_microphone() -> PermStatus {
    use objc2::{class, msg_send};

    // AVMediaTypeAudio 是 AVFoundation 框架里的 NSString 常量(@"soun")。
    extern "C" {
        static AVMediaTypeAudio: *const objc2::runtime::AnyObject;
    }

    let status: isize = unsafe {
        msg_send![
            class!(AVCaptureDevice),
            authorizationStatusForMediaType: AVMediaTypeAudio
        ]
    };
    map_av_authorization_status(status)
}

#[cfg(not(target_os = "macos"))]
fn check_microphone() -> PermStatus {
    // Windows/Linux 没有等价的系统级 TCC 查询,这里先返回
    // "已授权"常量,不阻断录音功能——实际权限由系统在调用录音 API 时弹窗决定。
    PermStatus::Granted
}

#[cfg(target_os = "macos")]
fn check_accessibility() -> PermStatus {
    extern "C" {
        fn AXIsProcessTrusted() -> u8;
    }
    accessibility_status_from_trusted(unsafe { AXIsProcessTrusted() != 0 })
}

#[cfg(not(target_os = "macos"))]
fn check_accessibility() -> PermStatus {
    // 同上:Windows 没有"辅助功能"这个概念,全局快捷键走
    // tauri-plugin-global-shortcut 自己的系统 API,这里直接给已授权常量。
    PermStatus::Granted
}

/// 辅助功能授权态的字符串形式(`granted`/`denied`/`not_determined`)。
/// keytap 引擎的 CGEventTap 需要 macOS 辅助功能才能监听键盘——未授权时全局
/// 热键静默失效(优雅降级,可用悬浮球代替),因此这一项从"可选"升级为
/// "全局热键必需"。`shortcuts::get_hotkey_status` 用它决定前端是否提示
/// "去开启";复用与权限页同一条 `check_accessibility` FFI 读取,不新增/改动
/// 任何 FFI。此前因消费者尚未接线而挂过
/// `#[cfg_attr(not(test), allow(dead_code))]`,现已被 `get_hotkey_status`
/// 真实调用,放行不再需要。
pub fn accessibility_status_str() -> String {
    check_accessibility().as_str().to_string()
}

#[tauri::command]
pub fn check_permissions() -> PermissionsDto {
    PermissionsDto {
        mic: check_microphone().as_str().to_string(),
        accessibility: check_accessibility().as_str().to_string(),
    }
}

/// 触发系统麦克风授权弹窗:短暂打开一路真实采集流(复用
/// `recorder::start_capture`,不新增任何 FFI),持有约 200ms 后 drop。
///
/// 为什么需要这个命令:`not_determined`(从未询问)状态下,应用还没在
/// 系统设置 → 隐私与安全性 → 麦克风 的列表里出现过——此时"去开启"跳系统
/// 设置是死路(列表里根本没有本应用的开关)。唯一让系统弹出原生授权框的
/// 方式就是真的发起一次采集。`denied` 状态则相反:系统不会再弹框,只能
/// 去设置里手动开,所以前端只对 `not_determined` 走本命令,`denied`
/// 仍走 `open_permission_settings`。
///
/// 已授权状态下误调无害:只是开了 ~200ms 的输入流,音频块被回调里的
/// `try_send` 塞进一个接收端已 drop 的一次性通道,当场丢弃——没有任何
/// 音频被消费、记录或外传。
///
/// 阻塞性:`start_capture` 的 setup 阶段在等待用户点击授权框/驱动卡死时
/// 可阻塞至 10s(见 recorder.rs 的超时注释),因此命令声明为 async 并把
/// 整个函数体放进 `spawn_blocking`,不占用主线程、UI 保持响应。
#[tauri::command]
pub async fn request_mic_permission() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| {
        // 一次性丢弃通道:接收端立刻 drop,recorder 回调的 try_send 会
        // 静默失败(它本来就忽略发送错误),这正是想要的"只开流不收音"。
        let (tx, rx) = tokio::sync::mpsc::channel::<Vec<u8>>(4);
        drop(rx);
        let handle = crate::recorder::start_capture(tx).map_err(|e| e.to_string())?;
        // 持有片刻确保流真的跑起来、TCC 弹窗挂到本进程上,再关闭。
        std::thread::sleep(std::time::Duration::from_millis(200));
        drop(handle);
        Ok(())
    })
    .await
    .map_err(|e| format!("mic permission task failed: {e}"))?
}

/// 打开对应的 macOS 系统设置面板。麦克风面板用的是 Apple 同一套
/// `x-apple.systempreferences:com.apple.preference.security?Privacy_*`
/// URL scheme,只是 query 参数从 `Privacy_Accessibility` 换成
/// `Privacy_Microphone`(与辅助功能那条同源)。
#[tauri::command]
pub fn open_permission_settings(kind: String) -> Result<(), String> {
    let pane = match kind.as_str() {
        "mic" => "Privacy_Microphone",
        "accessibility" => "Privacy_Accessibility",
        other => return Err(format!("unknown permission kind: {other}")),
    };
    #[cfg(target_os = "macos")]
    {
        let url = format!("x-apple.systempreferences:com.apple.preference.security?{pane}");
        let status = std::process::Command::new("open")
            .arg(&url)
            .status()
            .map_err(|e| format!("failed to open settings: {e}"))?;
        if !status.success() {
            return Err(format!("failed to open settings: {status}"));
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = pane; // Windows 暂不跳转
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn av_status_not_determined_maps_to_not_determined() {
        assert_eq!(map_av_authorization_status(0), PermStatus::NotDetermined);
    }

    #[test]
    fn av_status_restricted_maps_to_denied() {
        assert_eq!(map_av_authorization_status(1), PermStatus::Denied);
    }

    #[test]
    fn av_status_denied_maps_to_denied() {
        assert_eq!(map_av_authorization_status(2), PermStatus::Denied);
    }

    #[test]
    fn av_status_authorized_maps_to_granted() {
        assert_eq!(map_av_authorization_status(3), PermStatus::Granted);
    }

    #[test]
    fn av_status_unknown_value_falls_back_to_not_determined() {
        assert_eq!(map_av_authorization_status(99), PermStatus::NotDetermined);
    }

    #[test]
    fn accessibility_trusted_maps_to_granted() {
        assert_eq!(accessibility_status_from_trusted(true), PermStatus::Granted);
    }

    #[test]
    fn accessibility_untrusted_maps_to_denied() {
        assert_eq!(accessibility_status_from_trusted(false), PermStatus::Denied);
    }

    #[test]
    fn perm_status_as_str_values() {
        assert_eq!(PermStatus::Granted.as_str(), "granted");
        assert_eq!(PermStatus::Denied.as_str(), "denied");
        assert_eq!(PermStatus::NotDetermined.as_str(), "not_determined");
    }

    /// 真正走一遍 serde 序列化:锁死 `rename_all = "snake_case"` 的实际
    /// 产物,并断言它与 `as_str()`(前端 IPC 拿到的字符串)保持一致。
    #[test]
    fn perm_status_serde_serialization_matches_as_str() {
        assert_eq!(
            serde_json::to_string(&PermStatus::Granted).unwrap(),
            "\"granted\""
        );
        assert_eq!(
            serde_json::to_string(&PermStatus::Denied).unwrap(),
            "\"denied\""
        );
        assert_eq!(
            serde_json::to_string(&PermStatus::NotDetermined).unwrap(),
            "\"not_determined\""
        );
        for status in [
            PermStatus::Granted,
            PermStatus::Denied,
            PermStatus::NotDetermined,
        ] {
            assert_eq!(
                serde_json::to_string(&status).unwrap(),
                format!("\"{}\"", status.as_str())
            );
        }
    }

    /// `accessibility_status_str` 只会吐出三态之一——真实取值取决于跑测试的
    /// 机器是否已授予辅助功能,所以只断言取值合法而非某个具体值。
    #[test]
    fn accessibility_status_str_is_one_of_three() {
        let s = accessibility_status_str();
        assert!(["granted", "denied", "not_determined"].contains(&s.as_str()));
    }

    #[test]
    fn open_permission_settings_rejects_unknown_kind() {
        let err = open_permission_settings("bogus".to_string()).unwrap_err();
        assert!(err.contains("bogus"));
    }
}
