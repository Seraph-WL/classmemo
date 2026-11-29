import { cmd, onEvent } from "./ipc";

/**
 * 三档主题共享逻辑,四个窗口(main/ball/panel/strip)都要接入(见 `main.tsx`
 * 顶层调用 `initTheme()`一次)。主窗口的三段开关点击后本地立即调用
 * `applyTheme()`(不等待后端往返),再异步调用 `cmd.setTheme()` 落盘 +
 * 广播 `theme:changed`;其余窗口只订阅事件,没有自己的开关 UI。
 */

/** 把主题写进 `<html data-theme>`,theme.css 的三套变量表据此切换。主窗口
 * 原生标题栏的明暗同步在 Rust 侧做(`apply_main_window_theme`,
 * setup 启动时按配置设一次、`set_theme` 命令切换时同步)——前端只管 CSS。 */
export function applyTheme(theme: string): void {
  document.documentElement.dataset.theme = theme;
}

/**
 * 每个窗口启动时调用一次:先用已保存的配置初始化主题,再订阅
 * `theme:changed` 事件跟随其它窗口(通常是主窗口设置页)的切换同步生效。
 * `.catch(() => {})`——初始化阶段拿不到配置/监听失败不应阻断窗口渲染,
 * 届时保持 CSS 默认(浅色)即可。
 */
export function initTheme(): void {
  cmd
    .getConfig()
    .then((c) => applyTheme(c.theme))
    .catch(() => {});
  onEvent<{ theme: string }>("theme:changed", (p) => applyTheme(p.theme)).catch(() => {});
}
