# 第三方代码与许可

ClassMemo 自有源码使用仓库 LICENSE 中的 MIT 条款。移植代码、运行依赖、解码器和独立模型保留各自的条款。打包脚本会收集当前安装的 npm 生产依赖、Rust 依赖和 FFmpeg 许可到安装目录 resources/licenses/，生成可追溯的版本清单。Electron 与 Chromium 的许可随 Electron 标准发行文件提供。

## VoicePaste(MIT)

`crates/classmemo-ai/src/asr/local.rs`、`punct.rs` 与豆包协议 `doubao.rs` 的本地 sherpa-onnx 引擎封装
(模型构造、VAD 分段、在线/离线解码循环、热词处理、标点恢复)逐段移植自 VoicePaste
(<https://github.com/that-yolanda/voicepaste>),原始文件位于其
`src-tauri/src/asr/sherpa_onnx/*` 与 `src-tauri/src/hotword.rs`。VoicePaste 以 MIT 许可发布:

```
MIT License

Copyright (c) 2026 that-yolanda

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## sherpa-onnx(Apache-2.0)

本地 ASR 通过 `sherpa-onnx` crate(v1.13,`default-features = false`,静态链接)
调用 [k2-fsa/sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) 的预编译原生库,
后者以 Apache-2.0 许可发布。构建时其 `sherpa-onnx-sys` build.rs 会从 GitHub
Releases 下载对应平台的 `*-static-lib.tar.bz2` 预编译库并静态链接(无需本机
从源码编译)。

## keytap（仅旧版归档，MIT OR Apache-2.0）

自研全局热键引擎(`legacy/tauri/src-tauri/src/hotkey/*`,移植自 VoicePaste 的
`src-tauri/src/hotkey/*`,与上文 VoicePaste MIT 段同源)基于
[keytap](https://github.com/jamiepine/keytap) crate(经 that-yolanda fork 的
git 分支 `fix/macos-fn-flag-bit`,提供跨平台 observe-only 原始键盘事件流)。

keytap 以 **MIT OR Apache-2.0** 双许可发布,本项目按 MIT 使用。该许可通过其
`Cargo.toml` 的 SPDX 字段声明(逐字):

```toml
license = "MIT OR Apache-2.0"
```

**说明:** 该仓库(上游 jamiepine/keytap 及 that-yolanda fork 的
`fix/macos-fn-flag-bit` 分支)在其全部 git 历史中均未随源码附带独立的
`LICENSE`/`COPYING` 文件(仅以上述 Cargo.toml SPDX 字段与 README 声明
"MIT OR Apache-2.0")。上述 SPDX 声明为权威依据;为完整承载许可条款,下方
附标准 MIT 许可全文,版权行不臆造具体作者/年份(上游未公开发布该行),
以 "the keytap project contributors" 概括,待联网可访问上游 `LICENSE` 时校正:

```
MIT License

Copyright (c) the keytap project contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```


## FFmpeg 与 ffmpeg-static

桌面通过独立 FFmpeg 进程解码音频，二进制来自 [ffmpeg-static](https://github.com/eugeneware/ffmpeg-static)。此 npm 包声明 GPL-3.0-or-later；实际解码器的编译选项和条款以每个平台下载的 `ffmpeg.LICENSE` 与 `ffmpeg.README` 为准。打包必须同时携带这两个上游文件，不能把解码器重新标记为 MIT。

源代码、构建来源与版本见该包 README 及 [FFmpeg](https://ffmpeg.org/)。发布修改过的二进制时需要同步保留与实际产物匹配的许可和对应源码。此分支提供源码和构建流程，当前未创建公开 Release。

## 手机原生模块与模型

React Native、Expo、react-native-sherpa-onnx 等模块的版本与上游许可保留于各自包中。手机本机模型配置见 `apps/mobile/NATIVE_MODELS.md`。模型权重按需下载或由用户提供，不纳入本仓库源码许可证；具体使用条件以对应模型仓库为准。

## 界面参考

workstation-teacher 仅用于理解教师工作台的产品结构。本次重写没有复制其受限源码、插画或其他资产，界面、样式与应用图标在本仓库中重新实现。
