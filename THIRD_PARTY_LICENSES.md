# 第三方代码与许可

本项目包含从第三方项目移植或依赖的代码,相关许可如下。

## VoicePaste(MIT)

`classmemo/src-tauri/src/asr/local.rs` 与 `punct.rs` 的本地 sherpa-onnx 引擎封装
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

## keytap(MIT OR Apache-2.0,本项目取 MIT)

自研全局热键引擎(`classmemo/src-tauri/src/hotkey/*`,移植自 VoicePaste 的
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
