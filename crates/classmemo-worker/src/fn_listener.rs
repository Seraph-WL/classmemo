//! Native Fn hold events. Uses the exact keytap revision from the Tauri app.
//! Only Fn transitions are written to stdout. A closed parent pipe ends the helper.
#[cfg(target_os = "macos")]
pub fn listen(request_permission: bool) -> anyhow::Result<()> {
    use keytap::{EventKind, Key, RecvTimeoutError, Tap};
    use std::io::{Read, Write};
    use std::time::Duration;
    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGRequestListenEventAccess() -> bool;
        fn CGEventSourceFlagsState(state: i32) -> u64;
    }
    let emit = |line: &str| -> std::io::Result<()> {
        let mut out = std::io::stdout().lock();
        writeln!(out, "{line}")?;
        out.flush()
    };
    if request_permission {
        // Only invoked after a user's explicit enable/retry action.
        unsafe { CGRequestListenEventAccess(); }
    }
    let tap = match Tap::new() {
        Ok(tap) => tap,
        Err(keytap::Error::PermissionDenied) => { emit("permission")?; return Ok(()); }
        Err(e) => anyhow::bail!("无法启动 Fn 监听：{e}"),
    };
    std::thread::spawn(|| {
        let mut byte = [0; 1];
        loop {
            match std::io::stdin().read(&mut byte) {
                Ok(0) | Err(_) => std::process::exit(0),
                Ok(_) => {}
            }
        }
    });
    emit("ready")?;
    let mut held = false;
    loop {
        let next = match tap.recv_timeout(Duration::from_millis(150)) {
            Ok(event) => match event.kind {
                EventKind::KeyDown(Key::Function) => true,
                EventKind::KeyUp(Key::Function) => false,
                _ => continue,
            },
            Err(RecvTimeoutError::Timeout) if held => {
                // If macOS drops a release during a session switch, query the
                // current combined-session Fn modifier rather than timing out a valid hold.
                unsafe { CGEventSourceFlagsState(0) & 0x800000 != 0 }
            }
            Err(RecvTimeoutError::Timeout) => continue,
            Err(RecvTimeoutError::Disconnected) => anyhow::bail!("Fn 监听已断开"),
        };
        if next != held { held = next; emit(if held { "down" } else { "up" })?; }
    }
}

#[cfg(not(target_os = "macos"))]
pub fn listen(_: bool) -> anyhow::Result<()> {
    anyhow::bail!("当前平台使用可配置的全局录音组合键。")
}
