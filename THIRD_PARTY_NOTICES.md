# 教师工作台来源与修改说明

本 ClassMemo 桌面版本直接整合 **赛博老爸** 的 [教师班主任工作台](https://github.com/cyberdaddyleo/workstation-teacher)，固定上游提交 `c93f758dbc472ab82231ab9823811387cc2601d8`。版权所有 (c) 2026 赛博老爸。

工作台沿用原项目的多项业务页面、课堂交互和图标。ClassMemo 绘制教室场景与角色，提供教师端和学生投屏共用的座位布局，并集成 Electron 桌面外壳、Rust / SQLite 数据适配、原生语音记录、统一本地与云端模型、受管理图片、原生打印和多设备加密同步。具体改动见 [`third_party/workstation-teacher/MODIFICATIONS.md`](third_party/workstation-teacher/MODIFICATIONS.md)。

这是 ClassMemo 维护者独立制作的**非官方、非商业衍生版本**。原作者未参与、认可或赞助本衍生版本。

组合衍生作品继续适用原作者的完整非商业许可，见根目录 [`LICENSE`](LICENSE) 与上游原文 [`third_party/workstation-teacher/LICENSE`](third_party/workstation-teacher/LICENSE)。集成前 ClassMemo 的原有 MIT 授权及各项第三方授权继续保留，详见 [`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md)。

桌面安装包的 `resources/licenses/` 同时包含上述许可、上游版本记录、修改说明和实际生产依赖清单。

## 知题目录与试卷摘题

ClassMemo 参考知题的跨页摘题、题面与答案分开校对和逐题讲评流程。目录导入按知题公开的数据结构在本地读取教师选择的 `papers` 和 `questions` 记录，转换到 ClassMemo 的题库、附件和试卷。知题由 oostart 按 MIT 许可发布。[上游版本](https://github.com/oostart/ZhiTi/tree/b83568522221caff1897cf517551a6fdab94ab6d) · [题目数据结构](https://github.com/oostart/ZhiTi/blob/b83568522221caff1897cf517551a6fdab94ab6d/src/types.ts) · [上游许可](https://github.com/oostart/ZhiTi/blob/b83568522221caff1897cf517551a6fdab94ab6d/LICENSE)

## 离线图片识别与英语听读

用户选择下载中英文识别包时，ClassMemo 获取 PaddleOCR 的 PP-OCRv5 mobile 检测与识别模型、官方浏览器 SDK `@paddleocr/paddleocr-js` 0.4.2（含 OpenCV.js）及 ONNX Runtime Web 1.24.3。源文件按固定版本和 SHA-256 校验。PaddleOCR 项目采用 Apache-2.0，ONNX Runtime 采用 MIT。[PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR) · [OpenCV](https://github.com/opencv/opencv) · [ONNX Runtime 许可](https://github.com/microsoft/onnxruntime/blob/v1.24.3/LICENSE)

英语角可读取用户自行导入的 NCE 目录与 LRC 时间轴。播放器参考 NCE 的公开文件格式，教材及配套音频由用户提供。[iChochy/NCE 项目与版权说明](https://github.com/iChochy/NCE)

## 课文选读与课堂阅读活动

《匆匆》选录朱自清 1922 年原作的开篇排比句，《背影》选录 1925 年原作中交代奔丧与同行的一段，均按作者作品选读。可分别核对[《踪迹》所收《匆匆》](https://zh.wikisource.org/zh-hans/匆匆)和[《背影》原作](https://zh.wikisource.org/zh-hans/背影)。课堂提供的外部诵读、教材和英文原著由对应站点发布；ClassMemo 编写随读问题、名著导读、共读短文、英语情景对话与单元听读任务。

## 阅读角古籍数据

《宋词三百首》和《论语》取自[诗泉所用的 chinese-poetry 数据版本](https://github.com/palemoky/chinese-poetry/tree/27094080669241a97ab04aabcdc061b16c4326ca)。本地副本保留题名、作者、篇章与正文，许可如下。

The MIT License (MIT)

Copyright (c) 2016 JackeyGao

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
