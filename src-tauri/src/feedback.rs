//! 日志文件 + 反馈打包。
//!
//! 落地范围:
//! - [`init_logging`]:`run()` 的 `setup()` 里调用一次,把 `eprintln!`/
//!   `println!` 诊断信息迁移到的 `log::info!`/`warn!`/`error!` 接进
//!   `tauri-plugin-log` 的滚动文件 logger,落盘到 `<config_dir>/logs/`
//!   (不是插件默认的 `TargetKind::LogDir` 解析到的 OS 专属日志目录——
//!   原因见函数文档)。
//! - [`bundle_logs`]:设置页"反馈并附日志"按钮的后端命令——把
//!   `logs/` 目录打包成 zip(+ 一份不含任何密钥的 `manifest.txt`),
//!   落盘到 `<config_dir>/feedback/`,在 Finder/资源管理器里选中该文件
//!   (`reveal_item_in_dir`),把 zip 绝对路径返回给前端。此前曾把
//!   zip 额外以**文件对象**形式写入系统剪贴板,想让用户直接 ⌘V 粘贴进飞书
//!   表单附件栏——事后验证证实这条路线整体不成立:浏览器的
//!   web 表单文件选择控件根本不接受"系统剪贴板里的文件对象"这种粘贴源
//!   (能粘贴的是 Clipboard API 写入的图片/文本,和"文件"是两回事),
//!   用户真机复现"根本没粘进去",而前端还谎报"已复制"。故整段剪贴板
//!   写入(`copy_file_to_clipboard`/`run_with_timeout`/两个转义函数/超时
//!   常量)在本轮直接删除——留着但不让前端提粘贴,既没有诚实的用途,又
//!   平白多背一个 5 秒超时子进程,不如干脆去掉,靠 Finder/资源管理器里
//!   选中 + 前端持久展示的完整路径这条真实可靠的路径。
//! - [`get_os_name`]:"快速反馈"/"反馈并附日志"按钮预填飞书表单
//!   "操作系统"字段用,纯 `std::env::consts::OS` 的可读映射,不依赖
//!   任何新插件(遵循"OS via std"的原则)。
//!
//! 安全边界(CRITICAL:验证没有任何调用点把密钥值插进日志):
//! 本文件本身不接触任何密钥(密钥现直存 `config.json` 字段);
//! [`build_manifest`] 的入参是三个已经过白名单挑选的非密态字符串(版本号/
//! `asr_engine`/`download_source`),不接受也不拼接整个 `AppConfig`,从函数
//! 签名层面就杜绝"以后不小心把新加的密态字段也带进 manifest"这类回归。

use std::io::Write;
use std::path::{Path, PathBuf};
use tauri::AppHandle;

/// 把 `eprintln!`/`println!` 迁移目标接到滚动文件 logger,详见模块文档。
///
/// 为什么用 [`tauri_plugin_log::Builder::split`] + [`tauri_plugin_log::attach_logger`]
/// 而不是常见的 `.plugin(tauri_plugin_log::Builder::new()...build())` 链式
/// 写法(`pnpm tauri add log` 默认生成的正是后者):后者的目标路径
/// (`Vec<Target>`)必须在 `tauri::Builder::default()` 构造阶段就定死,
/// 那时还拿不到 `AppHandle`/`app_config_dir()`——只能退回
/// `TargetKind::LogDir`(解析到 OS 专属日志目录,如 macOS
/// `~/Library/Logs/{id}`,不是本项目要求的 `<config_dir>/logs`)。
/// `split` 允许在真正拿到 `AppHandle` 之后(`run()` 的 `setup()` 闭包里,
/// 此刻 `config_dir` 已经算出来了)才现算 `<config_dir>/logs` 传给
/// `TargetKind::Folder`。`split` 返回的 `TauriPlugin` 只是给
/// `@tauri-apps/plugin-log` 的 JS `trace/info/warn/error`/`attachConsole`
/// 绑定用的 invoke handler——本任务只在 Rust 侧用日志宏,不在前端调用
/// 日志 API,故意丢弃它,只取后两个装进全局 `log` crate logger。
pub fn init_logging(app_handle: &AppHandle, config_dir: &Path) -> Result<(), String> {
    let log_dir = config_dir.join("logs");
    let (_plugin, max_level, logger) = tauri_plugin_log::Builder::new()
        .level(log::LevelFilter::Info)
        .timezone_strategy(tauri_plugin_log::TimezoneStrategy::UseLocal)
        .max_file_size(5 * 1024 * 1024) // 单文件 5MB 触发轮转
        .rotation_strategy(tauri_plugin_log::RotationStrategy::KeepSome(5)) // 保留最近 5 份历史滚动文件
        .targets([
            tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::Stdout),
            tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::Folder {
                path: log_dir,
                file_name: Some("classmemo".into()),
            }),
        ])
        .split(app_handle)
        .map_err(|e| e.to_string())?;
    tauri_plugin_log::attach_logger(max_level, logger).map_err(|e| e.to_string())
}

/// "快速反馈"/"反馈并附日志"按钮预填表单"操作系统"字段。纯
/// `std::env::consts::OS` 的可读映射(遵循"OS via std"的原则),不引入任何新
/// 插件/子进程探测——更精细的版本号只在 `manifest.txt`
/// (见 [`os_version_string`])里出现,那里才值得为可读性额外 fork 一次
/// `sw_vers`。
#[tauri::command]
pub fn get_os_name() -> String {
    map_os_name(std::env::consts::OS)
}

fn map_os_name(os: &str) -> String {
    match os {
        "macos" => "macOS",
        "windows" => "Windows",
        "linux" => "Linux",
        other => other,
    }
    .to_string()
}

/// `manifest.txt` 的操作系统行:macOS 上额外 fork 一次系统自带的
/// `sw_vers -productVersion`(无需新依赖),失败/取不到就回退到
/// [`map_os_name`] 的粗粒度平台名;其余平台暂不做精细版本
/// 探测(对齐 `permissions.rs` "macOS 完整实现、其余平台降级占位"的
/// 既有取舍)。
fn os_version_string() -> String {
    #[cfg(target_os = "macos")]
    {
        if let Ok(out) = std::process::Command::new("sw_vers")
            .arg("-productVersion")
            .output()
        {
            if out.status.success() {
                let v = String::from_utf8_lossy(&out.stdout).trim().to_string();
                if !v.is_empty() {
                    return format!("macOS {v}");
                }
            }
        }
    }
    map_os_name(std::env::consts::OS)
}

/// `manifest.txt` 正文。纯函数,入参是三个已经过白名单挑选的非密态
/// 字段——不接受 `AppConfig`/`AppHandle`,从签名层面杜绝"不小心带出
/// 密钥/完整配置快照"(原则:"NO secrets, NO full config dump")。单测
/// `manifest_excludes_secret_like_keys_and_full_config_dump` 覆盖。
fn build_manifest(app_version: &str, asr_engine: &str, download_source: &str) -> String {
    format!(
        "app_version: {app_version}\nos: {os}\narch: {arch}\nasr_engine: {asr_engine}\ndownload_source: {download_source}\n",
        os = os_version_string(),
        arch = std::env::consts::ARCH,
    )
}

/// 秒级 Unix 时间戳格式化为 `yyyymmdd-hhmmss`(本地时区,与
/// [`init_logging`] 的 `TimezoneStrategy::UseLocal` 保持一致,方便用户
/// 把日志文件名时间和文件内时间对上),用作 zip 文件名的时间部分。不
/// 引入日期时间 crate——算法是 Howard Hinnant 的 `civil_from_days`
/// (https://howardhinnant.github.io/date_algorithms.html),对格里高利历
/// 任意日期都精确,不依赖时区数据库/系统 tzdata。
fn format_timestamp(unix_secs: i64) -> String {
    let days = unix_secs.div_euclid(86400);
    let secs_of_day = unix_secs.rem_euclid(86400);
    let (y, m, d) = civil_from_days(days);
    let hh = secs_of_day / 3600;
    let mm = (secs_of_day % 3600) / 60;
    let ss = secs_of_day % 60;
    format!("{y:04}{m:02}{d:02}-{hh:02}{mm:02}{ss:02}")
}

/// Howard Hinnant 的 `civil_from_days`:从"1970-01-01 起的天数"精确还原
/// 出格里高利历 (year, month, day)。C++ 原版见上面函数文档链接,这里是
/// 逐行照搬的 Rust 版本(仅把 `int`/`unsigned` 换成 `i64`/`u64`)。
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64; // [0, 146096]
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365; // [0, 399]
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100); // [0, 365]
    let mp = (5 * doy + 2) / 153; // [0, 11]
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32; // [1, 31]
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32; // [1, 12]
    let y = if m <= 2 { y + 1 } else { y };
    (y, m, d)
}

/// 把 `log_dir` 下所有文件 + 一份 `manifest.txt` 打进 `dest` zip。
/// `log_dir` 不存在(理论上几乎不可能——只要 [`init_logging`] 成功跑过
/// 一次就会有文件,但防御性处理:例如用户手动删过 `logs/` 目录)时视为
/// 空目录,只打包 manifest,不报错——用户此刻附上一个只有 manifest 的
/// zip 也比命令直接失败更有用。
fn write_logs_zip(log_dir: &Path, manifest: &str, dest: &Path) -> std::io::Result<()> {
    let file = std::fs::File::create(dest)?;
    let mut zip = zip::ZipWriter::new(file);
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);

    zip.start_file("manifest.txt", options)?;
    zip.write_all(manifest.as_bytes())?;

    if log_dir.is_dir() {
        let mut entries: Vec<PathBuf> = std::fs::read_dir(log_dir)?
            .filter_map(|e| e.ok())
            .map(|e| e.path())
            .filter(|p| p.is_file())
            .collect();
        entries.sort();
        for path in entries {
            let name = path.file_name().unwrap().to_string_lossy().into_owned();
            zip.start_file(format!("logs/{name}"), options)?;
            let bytes = std::fs::read(&path)?;
            zip.write_all(&bytes)?;
        }
    }

    zip.finish()?;
    Ok(())
}

/// 给定时间戳算出的目标 zip 路径若已存在(同一秒内触发两次「反馈并附日志」
/// ——`format_timestamp` 精度只到秒,双击按钮或很快点两次都能撞上),依次尝试
/// `_2`/`_3`/…后缀,直到找到一个尚不存在的路径为止,绝不覆盖用户可能已经
/// 拖进飞书表单附件栏的旧 zip(覆盖的后果不只是"日志丢了"——如果那次覆盖
/// 恰好发生在系统正在读取旧文件做上传的过程中,拿到的还可能是损坏的半截 zip)。
///
/// 后缀分隔符故意用 `_`(不是 `-`):`format_timestamp` 产出的主体部分只含
/// 数字和 `-`,`_` 的 ASCII 码(0x5F)比 `.`(0x2E,zip 后缀的分隔符)大,
/// 这保证带后缀的文件名在 [`prune_old_feedback_zips`] 的字典序排序里排在
/// 无后缀版本之后——与"后到达的请求生成的文件更晚"这一实际语义一致(虽然
/// 同秒内的先后顺序本身无关紧要,这里只是顺手维持排序单调性)。前缀/后缀
/// 形状(`classmemo-logs-` 开头、`.zip` 结尾)不变,[`prune_old_feedback_zips`]
/// 的匹配模式不需要跟着改。
fn unique_zip_path(feedback_dir: &Path, timestamp: &str) -> PathBuf {
    let base = feedback_dir.join(format!("classmemo-logs-{timestamp}.zip"));
    if !base.exists() {
        return base;
    }
    let mut n: u32 = 2;
    loop {
        let candidate = feedback_dir.join(format!("classmemo-logs-{timestamp}_{n}.zip"));
        if !candidate.exists() {
            return candidate;
        }
        n += 1;
    }
}

/// 每次 [`bundle_logs`] 成功打包后调用,只保留 `feedback_dir` 下最新的
/// `keep` 份 `classmemo-logs-*.zip`,删掉更旧的,避免这个目录随着用户
/// 反复点"反馈并附日志"无限增长。
///
/// - 只认 `classmemo-logs-` 前缀 + `.zip` 后缀这个精确模式——目录里如果
///   将来混进别的文件(几乎不会,但防御性处理),原样不动。
/// - 按**文件名**字符串排序而不是文件系统 mtime:文件名里的时间戳
///   (`format_timestamp` 产出的 `yyyymmdd-hhmmss`)本身是零填充的定长
///   数字字符串,字典序等价于时间顺序,且不受"复制/同步工具可能重写
///   mtime"这类外部因素影响。
/// - `feedback_dir` 不存在时视为"没有需要清理的东西",直接返回——
///   [`bundle_logs`] 总是先 `create_dir_all` 再打包,这里只是给单测/未来
///   调用点一个不必自证目录存在的宽松前提。
/// - 单个文件删除失败(如被杀毒软件占用/权限问题)只跳过、不中断剩余
///   文件的清理,也**绝不能**让整个 `bundle_logs` 命令失败——本次刚打包
///   好的新 zip 已经落盘,清理旧文件只是锦上添花,不该拖垮主流程。
fn prune_old_feedback_zips(feedback_dir: &Path, keep: usize) {
    let Ok(entries) = std::fs::read_dir(feedback_dir) else {
        return; // 目录不存在/不可读:没有需要清理的东西。
    };

    let mut zips: Vec<PathBuf> = entries
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .filter(|p| {
            p.is_file()
                && p.file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|n| n.starts_with("classmemo-logs-") && n.ends_with(".zip"))
        })
        .collect();

    if zips.len() <= keep {
        return; // 数量没超,无需清理。
    }

    // 文件名字典序 = 时间顺序(见函数文档),升序排列后最前面的最旧。
    zips.sort();
    let to_delete = zips.len() - keep;
    for path in &zips[..to_delete] {
        // best-effort:单个删除失败只记 warn,不影响其余文件清理,也不
        // 影响调用方(bundle_logs)的成功返回。
        if let Err(e) = std::fs::remove_file(path) {
            log::warn!(
                "[classmemo] 清理旧反馈日志包失败(不影响本次反馈): {} ({e})",
                path.display()
            );
        }
    }
}

/// [`bundle_logs`] 命令的返回体。此前这里还有一个
/// `clipboard: bool` 字段(zip 是否成功以文件对象写入系统剪贴板)——随着
/// 剪贴板写入整段代码一起删除(见模块文档剪贴板一段的 rationale),现在只剩
/// zip 绝对路径这一项前端真正需要的数据:`GeneralTab.tsx` 用它在持久提示
/// 卡片里展示完整路径 + 驱动"打开所在文件夹"按钮。
#[derive(Debug, Clone, serde::Serialize)]
pub struct BundleLogsResult {
    pub zip_path: String,
}

/// 设置页"反馈并附日志"按钮:打包 `<config_dir>/logs/` + 不含密钥的
/// manifest 成 zip,落盘到 `<config_dir>/feedback/`,尝试在 Finder/资源
/// 管理器里选中(见模块文档),返回 zip 绝对路径。
///
/// Finder/资源管理器定位失败(如无头环境/被系统权限拦截)不算命令失败——
/// zip 已经落盘,用户仍能用前端的"打开所在文件夹"/"打开日志目录"按钮
/// 手动找到,只是少了一次自动选中的便利,故只记一条 warn 日志,不 reject
/// 整个命令。
///
/// 打包成功后顺带调用 [`prune_old_feedback_zips`] 只保留最新 5 份历史
/// 反馈包,避免 `<config_dir>/feedback/` 随用户反复点按钮无限增长;这一步
/// 同样是 best-effort,清理失败不影响本次命令已经成功的结果。
#[tauri::command]
pub fn bundle_logs(
    app: AppHandle,
    state: tauri::State<'_, crate::AppState>,
) -> Result<BundleLogsResult, String> {
    let config_dir = state.config_dir.clone();
    let log_dir = config_dir.join("logs");
    let feedback_dir = config_dir.join("feedback");
    std::fs::create_dir_all(&feedback_dir).map_err(|e| format!("无法创建反馈目录: {e}"))?;

    let (asr_engine, download_source) = {
        let cfg = state.config.read().unwrap();
        (cfg.asr_engine.clone(), cfg.download_source.clone())
    };
    let app_version = app.package_info().version.to_string();
    let manifest = build_manifest(&app_version, &asr_engine, &download_source);

    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_secs() as i64;
    let zip_path = unique_zip_path(&feedback_dir, &format_timestamp(now));

    write_logs_zip(&log_dir, &manifest, &zip_path).map_err(|e| format!("打包日志失败: {e}"))?;

    prune_old_feedback_zips(&feedback_dir, 5);

    if let Err(e) = tauri_plugin_opener::reveal_item_in_dir(&zip_path) {
        log::warn!(
            "[classmemo] 日志包已生成但 Finder 定位失败(zip 路径已返回给前端,可用「打开所在文件夹」/「打开日志目录」按钮手动查看): {e}"
        );
    }

    Ok(BundleLogsResult {
        zip_path: zip_path.to_string_lossy().into_owned(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn timestamp_known_epoch_values() {
        assert_eq!(format_timestamp(0), "19700101-000000");
        // 2024-01-02 03:24:05 UTC(用 `python3 -c` 反查过,非拍脑袋数字)。
        assert_eq!(format_timestamp(1704165845), "20240102-032405");
        // 千年纪(附带验证跨百年闰年规则:2000 是闰年,1900 不是,
        // civil_from_days 的 `doe/36524` 项就是为了处理这个)。
        assert_eq!(format_timestamp(946684800), "20000101-000000");
    }

    #[test]
    fn get_os_name_returns_readable_platform_name() {
        // 只断言"非空、不是内部占位符",具体值取决于运行 CI 的平台,
        // 但至少要覆盖到本机(macOS)一定要映射成"macOS"而不是原始的
        // "macos"(URL 预填的是给人看的字段,不是给程序解析)。
        let name = get_os_name();
        assert!(!name.is_empty());
        #[cfg(target_os = "macos")]
        assert_eq!(name, "macOS");
    }

    #[test]
    fn manifest_excludes_secret_like_keys_and_full_config_dump() {
        let m = build_manifest("0.1.0", "doubao", "official");
        for banned in [
            "token",
            "Token",
            "key",
            "Key",
            "secret",
            "Secret",
            "password",
            "app_id",
            "doubao_url",
            "shortcut_",
        ] {
            assert!(
                !m.contains(banned),
                "manifest 不应包含疑似密钥/敏感字段 `{banned}`:\n{m}"
            );
        }
        assert!(m.contains("app_version: 0.1.0"));
        assert!(m.contains("asr_engine: doubao"));
        assert!(m.contains("download_source: official"));
    }

    #[test]
    fn zip_created_with_manifest_and_log_entries() {
        let dir = tempfile::tempdir().unwrap();
        let log_dir = dir.path().join("logs");
        std::fs::create_dir_all(&log_dir).unwrap();
        std::fs::write(log_dir.join("classmemo.log"), b"hello\nworld\n").unwrap();
        std::fs::write(log_dir.join("classmemo.2024-01-01.log"), b"old\n").unwrap();

        let dest = dir.path().join("out.zip");
        write_logs_zip(&log_dir, "app_version: 0.1.0\n", &dest).unwrap();

        let file = std::fs::File::open(&dest).unwrap();
        let mut archive = zip::ZipArchive::new(file).unwrap();
        let mut names: Vec<String> = (0..archive.len())
            .map(|i| archive.by_index(i).unwrap().name().to_string())
            .collect();
        names.sort();
        assert_eq!(
            names,
            vec![
                "logs/classmemo.2024-01-01.log",
                "logs/classmemo.log",
                "manifest.txt"
            ]
        );

        let mut manifest_entry = archive.by_name("manifest.txt").unwrap();
        let mut content = String::new();
        std::io::Read::read_to_string(&mut manifest_entry, &mut content).unwrap();
        assert_eq!(content, "app_version: 0.1.0\n");
    }

    #[test]
    fn zip_created_even_when_log_dir_missing() {
        let dir = tempfile::tempdir().unwrap();
        let missing_log_dir = dir.path().join("logs"); // 故意不创建
        let dest = dir.path().join("out.zip");
        write_logs_zip(&missing_log_dir, "app_version: 0.1.0\n", &dest).unwrap();

        let file = std::fs::File::open(&dest).unwrap();
        let mut archive = zip::ZipArchive::new(file).unwrap();
        assert_eq!(archive.len(), 1);
        assert_eq!(archive.by_index(0).unwrap().name(), "manifest.txt");
    }

    #[test]
    fn prune_keeps_newest_five_and_leaves_unrelated_file_untouched() {
        let dir = tempfile::tempdir().unwrap();
        let feedback_dir = dir.path().join("feedback");
        std::fs::create_dir_all(&feedback_dir).unwrap();

        // 7 份"假"反馈包,文件名时间戳升序(与 format_timestamp 产出格式
        // 一致的定长零填充字符串,字典序 = 时间顺序)。
        let timestamps = [
            "20240101-000000",
            "20240102-000000",
            "20240103-000000",
            "20240104-000000",
            "20240105-000000",
            "20240106-000000",
            "20240107-000000",
        ];
        for ts in timestamps {
            std::fs::write(
                feedback_dir.join(format!("classmemo-logs-{ts}.zip")),
                b"fake zip",
            )
            .unwrap();
        }
        // 不匹配模式的文件,清理时必须原样保留。
        std::fs::write(feedback_dir.join("notes.txt"), b"unrelated").unwrap();

        prune_old_feedback_zips(&feedback_dir, 5);

        let mut remaining: Vec<String> = std::fs::read_dir(&feedback_dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        remaining.sort();

        assert_eq!(
            remaining,
            vec![
                "classmemo-logs-20240103-000000.zip",
                "classmemo-logs-20240104-000000.zip",
                "classmemo-logs-20240105-000000.zip",
                "classmemo-logs-20240106-000000.zip",
                "classmemo-logs-20240107-000000.zip",
                "notes.txt",
            ]
        );
    }

    #[test]
    fn prune_is_noop_when_at_or_below_limit() {
        let dir = tempfile::tempdir().unwrap();
        let feedback_dir = dir.path().join("feedback");
        std::fs::create_dir_all(&feedback_dir).unwrap();

        for ts in ["20240101-000000", "20240102-000000", "20240103-000000"] {
            std::fs::write(
                feedback_dir.join(format!("classmemo-logs-{ts}.zip")),
                b"fake zip",
            )
            .unwrap();
        }

        prune_old_feedback_zips(&feedback_dir, 5);

        let remaining: Vec<_> = std::fs::read_dir(&feedback_dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .collect();
        assert_eq!(remaining.len(), 3, "3 份文件未超过 keep=5,不该被清理");
    }

    #[test]
    fn prune_tolerates_missing_feedback_dir() {
        let dir = tempfile::tempdir().unwrap();
        let missing_dir = dir.path().join("feedback"); // 故意不创建

        // 不应 panic/报错——目录不存在等价于"没有需要清理的东西"。
        prune_old_feedback_zips(&missing_dir, 5);

        assert!(!missing_dir.exists(), "不应把目录意外创建出来");
    }

    // ── unique_zip_path(同秒 zip 文件名碰撞加唯一后缀) ─────────────────

    #[test]
    fn unique_zip_path_returns_base_name_when_free() {
        let dir = tempfile::tempdir().unwrap();
        let path = unique_zip_path(dir.path(), "20260711-120000");
        assert_eq!(
            path.file_name().unwrap().to_str().unwrap(),
            "classmemo-logs-20260711-120000.zip"
        );
    }

    #[test]
    fn unique_zip_path_adds_suffix_on_collision_and_keeps_incrementing() {
        let dir = tempfile::tempdir().unwrap();
        let ts = "20260711-120000";
        std::fs::write(dir.path().join(format!("classmemo-logs-{ts}.zip")), b"one").unwrap();
        let second = unique_zip_path(dir.path(), ts);
        assert_eq!(
            second.file_name().unwrap().to_str().unwrap(),
            "classmemo-logs-20260711-120000_2.zip",
            "第二次同秒调用不应覆盖第一份 zip"
        );

        std::fs::write(&second, b"two").unwrap();
        let third = unique_zip_path(dir.path(), ts);
        assert_eq!(
            third.file_name().unwrap().to_str().unwrap(),
            "classmemo-logs-20260711-120000_3.zip",
            "第三次应继续递增,而不是覆盖前两份中的任何一份"
        );

        // 前两份必须原封不动地留在磁盘上。
        assert_eq!(
            std::fs::read(dir.path().join(format!("classmemo-logs-{ts}.zip"))).unwrap(),
            b"one"
        );
        assert_eq!(std::fs::read(&second).unwrap(), b"two");
    }

    #[test]
    fn unique_zip_path_suffixed_name_still_matches_prune_pattern_and_sorts_after_base() {
        // _ (0x5F) > . (0x2E) 的字典序断言,直接对应 unique_zip_path 文档
        // 注释里"带后缀的文件名排在无后缀版本之后"这句话,防止未来有人把
        // 分隔符悄悄改成 `-` 却没意识到会改变排序结果。
        let base = "classmemo-logs-20260711-120000.zip";
        let suffixed = "classmemo-logs-20260711-120000_2.zip";
        assert!(base < suffixed);
        assert!(suffixed.starts_with("classmemo-logs-") && suffixed.ends_with(".zip"));
    }
}
