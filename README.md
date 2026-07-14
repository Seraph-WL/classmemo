# 学情速记 ClassMemo

面向老师的**本地优先** AI 学情记录桌面工具。悬浮球或全局快捷键随手开录,语音自动转写成文字,再用 AI 把零散记录整理成按学生归档的学情、待办与摘要。音频与数据默认留在本机。

基于 Tauri v2(Rust)+ React 构建,支持 macOS 与 Windows。

## 下载安装

到 **[Releases](https://github.com/Seraph-WL/classmemo/releases)** 下载对应平台安装包:

| 平台 | 安装包 |
|---|---|
| macOS(Apple Silicon / Intel) | `.dmg` |
| Windows | `.msi` / `.exe` |

安装包**未做 OS 代码签名 / 公证**,首次打开需手动放行:

- **macOS**:右键应用图标 →「打开」,在弹窗里再点一次「打开」,即可绕过 Gatekeeper。
- **Windows**:SmartScreen 拦截时点「更多信息」→「仍要运行」。

应用内置自动更新:有新版本时,在 设置 → 通用 →「检查更新」一键升级。

## 主要功能

- **随手语音速记**:常驻悬浮球或全局快捷键触发录音(点击切换 / 按住说话),实时录音条逐字或逐句上屏,结束后弹出可编辑的转写面板。
- **两种识别引擎(一次启用其一)**
  - **云端豆包**(火山引擎流式 ASR):支持 App ID + Access Token 或 API Key 双鉴权;
  - **本地离线**(sherpa-onnx,四个模型按需下载):SenseVoice / Zipformer / FunASR-Nano / Qwen3-ASR,**音频全程不出本机**。
- **热词库**:学生姓名等专有名词纠错——本地引擎解码时实时增强,云端随请求下发。
- **AI 学情整理**:配置任意 OpenAI 兼容模型(含本地免 Key 的 Ollama),把口述 / 文字记录整理成结构化学情(学生、事件、标签、待办),并生成学生摘要。
- **今日与学生档案**:按天、按学生查看记录 / 待办 / 摘要;数据本地 SQLite 存储。
- **本地优先与隐私**:识别结果、记录与设置都存本机;云端凭据存本地配置文件(macOS / Linux 落盘即 `0600` 权限)。用不用云端,由你决定。
- 全局快捷键、系统托盘常驻、浅色 / 深色 / 跟随系统三档主题。

## 从源码构建

需要 [Rust](https://rustup.rs/)(stable channel)与 [pnpm](https://pnpm.io/):

```bash
pnpm install
pnpm tauri dev      # 开发调试(拉起前端 + Rust 后端)
pnpm tauri build    # 构建当前平台安装包
```

## 开源许可

本项目移植或依赖的第三方开源代码及其许可,见 **[THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md)**(含 VoicePaste、keytap 的 MIT,sherpa-onnx 的 Apache-2.0 等)。

## 反馈

问题与建议欢迎通过 **[反馈表单](https://my.feishu.cn/share/base/form/shrcnt7VlikkVArEBXEKuKWlnYW)** 提交。
