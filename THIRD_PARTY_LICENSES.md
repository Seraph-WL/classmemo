# 第三方代码与许可

本分支包含「教师班主任工作台」的源代码、界面及图形，组合衍生作品适用仓库 LICENSE 中的非商业许可。集成前的 ClassMemo MIT 声明保留在 `LICENSES/ClassMemo-MIT.txt`；其原有授权不会因本次集成被撤销，但不能据此把含上游工作台的组合版本按 MIT 分发。移植代码、运行依赖、解码器和独立模型保留各自的条款。打包脚本会收集当前安装的 npm 生产依赖、Rust 依赖和 FFmpeg 许可到安装目录 resources/licenses/，生成可追溯的版本清单。Electron 与 Chromium 的许可随 Electron 标准发行文件提供。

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

## keytap（MIT OR Apache-2.0）

自研全局热键引擎(`legacy/tauri/src-tauri/src/hotkey/*`,移植自 VoicePaste 的
`src-tauri/src/hotkey/*`,与上文 VoicePaste MIT 段同源)基于
[keytap](https://github.com/jamiepine/keytap) crate(经 that-yolanda fork 的
git 分支 `fix/macos-fn-flag-bit`,提供跨平台 observe-only 原始键盘事件流)。

当前桌面版的 macOS Fn 按住录音同样使用 keytap。Rust worker 的监听入口在 `crates/classmemo-worker/src/fn_listener.rs`，依赖固定到 [6fecb8b](https://github.com/that-yolanda/keytap/tree/6fecb8bf94158b0534e61723937f73ab794ed299)。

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

## 教师班主任工作台（非商业许可）

桌面直接复用 [cyberdaddyleo/workstation-teacher](https://github.com/cyberdaddyleo/workstation-teacher) 的布局、CSS、教室双视角、业务页面和交互，固定版本 `c93f758dbc472ab82231ab9823811387cc2601d8`。版权所有 (c) 2026 **赛博老爸**。

原始文件、完整非商业许可、内容校验和本衍生版本的修改说明保存在 [`third_party/workstation-teacher/`](third_party/workstation-teacher/)。当前学生、教师、助手与应用图标是 ClassMemo 新绘的 SVG，源文件位于 `packages/shared/src/characters.ts` 和 `assets/brand/`。

本衍生版本由 ClassMemo 维护者独立制作，**不代表原作者认可、赞助或参与**。分发需完整保留上游署名、许可和修改说明，衍生作品继续适用同一非商业许可。商业使用需事先取得原作者书面授权。

## cn-math-taxonomy 教学资源

教师可按学科从 xiaoyang111222/cn-math-taxonomy 取得知识点、先修关系和 AI 诊断练习。安装包包含版本及文件校验索引；题目、解析与图谱由教师选用时下载。ClassMemo 将题型映射为本机题库格式，附图入库时转换为 PNG。数据采用 CC BY-NC 4.0，商业使用须向作者取得单独授权。题目与参考答案未经上游教师审核。[项目与作者声明](https://github.com/xiaoyang111222/cn-math-taxonomy) · [许可条款](https://creativecommons.org/licenses/by-nc/4.0/)

## 社区历年试题来源

中考数学目录链接至培玉初中数学发布的逐题转录及整卷作答页，题干、插图和解析由发布方提供。[初中真题库](https://peiyu-edu.github.io/junior/exam-bank/index.html)

高考目录保存文件名、年份、卷别、来源版本和阅读链接。单击社区入口会前往对应版本的具体文件。物理整理者 deekur 对汇编、排版说明等采用 CC BY-NC 4.0，原题版权归命题方或出版方。既有数学整理版采用 CC BY 4.0，作者对题面的权属作了同样说明。[物理整理说明](https://github.com/deekur/gaokaophysics/tree/5f5a32aeac0ab3fc61fb762e8be8d2b2f8b09219) · [数学整理说明](https://github.com/deekur/gaokaomath/tree/cb52f662f3d4a30d724cc1e52516bc4fef352ae1)

qingshuo 的目录与说明采用 MIT，Copyright (c) 2026 China Gaokao Papers Collection contributors，许可及免责条款见本文 MIT 全文。此次采用的试卷文件均标记为授权待核。Zaxaerith 整理的英语、语文资料亦未给出试题商用再发布许可。[逐卷记录](https://github.com/qingshuo/China-Gaokao-Papers-Collection/blob/b33ea3dd5427afa963a944808d3a6c0183fc454e/data/exams.csv) · [第三方资料归属](https://github.com/qingshuo/China-Gaokao-Papers-Collection/blob/b33ea3dd5427afa963a944808d3a6c0183fc454e/THIRD-PARTY-NOTICES.md) · [语文整理](https://github.com/Zaxaerith/GaokaoCHN/tree/6bcdca74ef2f23d3ace9b9f0242d8ab4a1ff161a) · [英语整理](https://github.com/Zaxaerith/GaokaoENG/tree/6c87200f1ecbadc1b248ddf9347825c33ebfd888)
