# ClassMemo AI attribution

The ASR modules are migrated from ClassMemo (MIT, Copyright (c) 2026 SeraphWei). The repository root LICENSE applies. Local ASR and punctuation preserve the following original attribution.

# 第三方代码与许可

本项目包含从第三方项目移植或依赖的代码,相关许可如下。

## VoicePaste(MIT)

`crates/classmemo-ai/src/asr/local.rs` 与 `punct.rs` 的本地 sherpa-onnx 引擎封装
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
