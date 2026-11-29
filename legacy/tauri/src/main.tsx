import React from "react";
import ReactDOM from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import "./theme.css";
import "./scrollbars.css";
import { initTheme } from "./lib/theme";
import { initScrollbarFade } from "./lib/scrollbars";
import MainWindow from "./windows/MainWindow";
import BallWindow from "./windows/BallWindow";
import PanelWindow from "./windows/PanelWindow";
import StripWindow from "./windows/StripWindow";

// 四个窗口共用同一个入口模块,各自的 webview 都会执行到这里一次——
// 主题三档(light/dark/auto)因此在 ball/panel/strip 上也一并生效,
// 不需要在每个 *Window.tsx 里重复接线。
initTheme();
// 通用 overlay 滚动条(自绘拇指的显隐/定位引擎,样式见 scrollbars.css)。
initScrollbarFade();

const label = getCurrentWindow().label;
const App =
  label === "ball" ? BallWindow :
  label === "panel" ? PanelWindow :
  label === "strip" ? StripWindow : MainWindow;

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode><App /></React.StrictMode>
);
