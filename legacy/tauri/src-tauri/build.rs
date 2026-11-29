fn main() {
    // 链接 ApplicationServices(AXIsProcessTrusted,辅助功能权限检测)与
    // AVFoundation(AVCaptureDevice.authorizationStatusForMediaType:,麦克风
    // 权限检测)。
    if std::env::var("TARGET")
        .unwrap_or_default()
        .contains("apple")
    {
        println!("cargo:rustc-link-lib=framework=ApplicationServices");
        println!("cargo:rustc-link-lib=framework=AVFoundation");
    }
    tauri_build::build()
}
