# 手机本机语音模型

ClassMemo 手机端的 `sherpa-onnx` provider 直接使用设备上的模型文件运行 ASR 和 TTS。它与局域网 HTTP 服务分别配置：

| 配置 | 实际执行位置 | 要求 |
|---|---|---|
| `protocol: "sherpa-onnx"`, `location: "local"` | 当前 Android / iOS 设备 | 包含原生模块的开发或正式构建，以及设备可访问的解压模型目录 |
| `protocol: "system-tts"`, `location: "local"` | 系统语音服务 | 系统中可用的声音；系统声音能否离线使用取决于已安装声库 |
| `protocol: "openai-compatible"` 或 `"ollama"`, `location: "local"` | 配置 URL 指向的电脑或服务器 | 设备能够访问该 HTTP 服务；这仍然是网络请求 |
| 云端协议配置 | 云服务商 | 对应网络、模型和凭据 |

手机中的 `127.0.0.1` 指手机自身。连接电脑上的服务应填写实际可达的局域网地址。`sherpa-onnx.modelPath` 必须是本机绝对目录或 `file:///` URI，不接受 `http://`、`https://` 或电脑上的路径。

## 原生依赖与构建

已锁定的 SDK 是 `react-native-sherpa-onnx@0.4.4`，代码直接按该 npm 发布包的类型定义实现，而不是桌面 Rust API。其两个原生 peer 依赖也已安装：`@dr.pogodin/react-native-fs`、`@kesha-antonov/react-native-background-downloader`。SDK 使用 React Native TurboModule / codegen，模块名 `SherpaOnnx`。

在 `apps/mobile` 中执行：

```sh
npm ci
npx expo prebuild
npx expo run:android --device
# 或在配置了 Xcode/CocoaPods 的 macOS 上：
npx expo run:ios --device
```

项目已包含 `expo-dev-client`。Expo Go 中没有此原生模块，界面会明确提示需要带引擎的开发构建，不会声称已执行离线识别。修改原生依赖后应重新构建客户端；仅重新启动 Metro 不会加入原生模块。

Android 原生依赖由该包的 Gradle 脚本自动取得：Maven 仓库 `https://xdcobra.github.io/maven` 的 `com.xdcobra.sherpa` 预编译件，含 sherpa、ONNX Runtime、FFmpeg 与 libarchive。最低 Android API 由包设置为 24；应用实际最低版本以 Expo/RN 项目的更高要求为准。构建机需要 Java、Android SDK/NDK/CMake 及访问依赖仓库的网络。

iOS 的 podspec 会运行 `scripts/setup-ios-framework.sh`，取得发布版本对应的 XCFramework；npm 包本身不包含这些大型原生二进制。需要 macOS、Xcode、CocoaPods 和访问官方发布资产的网络。无需伪造 `SherpaOnnx` Expo plugin，标准 RN 自动链接负责注册模块；本适配器没有调用该 SDK 的后台下载管理器，因此不要求其额外 AppDelegate 下载完成回调。现有 `expo-audio` 配置负责麦克风权限。

## 模型配置

先将来自受信任发布方的完整模型包解压到应用可读取的本机目录，然后分别新建 ASR 和 TTS 配置。目录必须长期保留；临时下载 URI、压缩包本身、单个 ONNX 文件均不等同于完整模型目录。

ASR 示例（目录应替换为设备上的实际路径）：

```json
{
  "name": "手机 SenseVoice",
  "protocol": "sherpa-onnx",
  "location": "local",
  "capabilities": ["asr"],
  "model": "sense_voice",
  "modelPath": "/实际设备目录/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8",
  "language": "zh",
  "enabled": true
}
```

TTS 示例：

```json
{
  "name": "手机中文 VITS",
  "protocol": "sherpa-onnx",
  "location": "local",
  "capabilities": ["tts"],
  "model": "vits",
  "modelPath": "/实际设备目录/完整中文VITS模型",
  "voice": "0",
  "enabled": true
}
```

SDK 根据目录中的文件自动检测模型类型并验证必需文件。ASR 可使用 SDK 支持的 SenseVoice、Zipformer、Whisper 等模型；TTS 可使用其支持的 VITS、Kokoro 等模型。不要混用 ASR 权重与 TTS 权重。TTS `voice` 是该模型的数字说话人编号，从 `0` 开始；可用范围由实际模型返回，不能填写系统声音名称。仅测试连接成功代表原生模块存在，权重仍会在首次推理时实际加载、验证。

手机模型文件不随班级数据同步。桌面下载的模型可以在遵守其许可的前提下转移，但路径必须重新配置为设备上的位置。本适配器不宣称已经提供手机模型商店或替用户自动选取、下载权重。

## 执行、资源和取消行为

- 只有请求本机语音时才加载 SDK，普通离线班级/记录操作不依赖原生模型初始化。
- ASR 调用实际 `createSTT()` 与 `transcribeSamples()`：原生 FFmpeg 将录音解码为 16 kHz 单声道 PCM WAV，再每 30 秒向模型提交一段，避免把整节课的浮点样本一次性跨 JS/native 桥传递。原件先由业务层保存。解码后的最长处理时长为 3 小时，附件导入另受 256 MiB 上限约束。
- TTS 调用实际 `createTTS()` 与 `generateSpeech()`：按最多 120 字符的段落生成真实 PCM，连续写入单一 WAV，返回可播放的 `file:///` URI。单次文字 1–6000 字符，文件上限 256 MiB。业务层负责将结果保存为附件并播放。
- ASR/TTS 共用一个原生队列，避免多个大型模型同时加载。`debug: false`，CPU provider，默认 2 个线程。
- 此 SDK 的离线批处理 API 没有安全的推理中途取消接口。取消会立即拒绝调用结果，并阻止迟到文本回写或音频播放；正在执行的一个短段完成后再释放模型资源，期间仍占用队列。不会对仍在解码的 native 实例并发调用 `destroy()`。解码、临时文件与模型资源按实际结束时间清理。

## 已验证与设备验收

`node --import tsx --test src/native/sherpa.test.ts` 已通过 4 项适配器合同测试：真实 SDK 参数形状和 URI 转换、61 秒音频的 30/30/1 秒分段、可播放 WAV 与说话人校验、取消后的串行资源释放，以及未安装模块/网络模型目录的明确失败。测试使用受控 native 边界，不将它们描述为真机模型推理。

当前 Linux 工作区未运行 Android/iOS 原生编译或手机权重推理。Expo 58.1 / RN 0.88.1 与该依赖的最终原生构建兼容性、设备内存、录音权限、飞行模式下识别与朗读、前后台切换、取消和重启恢复，仍需要相应设备验收。桌面 SenseVoice 已完成的真实推理测试不能替代手机验收。

已实际执行 `expo-modules-autolinking react-native-config --platform android --json` 和对应 `--platform ios`：两平台均识别 `SherpaOnnx` 及两个原生 peer；Android 返回 `SherpaOnnxPackage` / `SherpaOnnxSpec`，iOS 返回真实 `SherpaOnnx.podspec` 和版本 `0.4.4`。这证明模块解析配置可用，不等同于已编译或已安装到手机。

发布时保留 SDK 的 MIT、sherpa-onnx 的 Apache-2.0，以及其分发的第三方许可证文件；具体模型使用其独立许可证。相关原始来源：

- https://github.com/XDcobra/react-native-sherpa-onnx
- https://github.com/XDcobra/react-native-sherpa-onnx/blob/main/docs/stt.md
- https://github.com/XDcobra/react-native-sherpa-onnx/blob/main/docs/tts.md
- https://docs.expo.dev/develop/development-builds/introduction/
- https://k2-fsa.github.io/sherpa/onnx/pretrained_models/index.html
- https://k2-fsa.github.io/sherpa/onnx/tts/pretrained_models/index.html
