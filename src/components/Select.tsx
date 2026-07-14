// 浮层基座第一步:用 headless 的 `@radix-ui/react-select` 替换全仓原生
// `<select>`。之前有一版自研 `Dropdown.tsx`(纯 React state
// + position:absolute 模拟下拉,不使用任何 portal)——本组件是它的替代品,
// Dropdown.tsx 已删除,不要再恢复它、也不要同时维护两套下拉实现。
//
// 选 Radix 而不是带样式的组件库(如 antd):Radix 只提供无样式的行为原语
// (键盘导航/焦点管理/aria/碰撞检测),视觉完全由本文件用内联 style +
// theme.css 的 CSS 变量画,不会像带皮肤的组件库一样跟应用现有的柔和蓝绿风
// 打架。这是浮层基座的第一件——以后右键菜单(react-context-menu)、日期
// 弹层(react-popover)按同一体系加,行为原语来自 Radix、视觉来自本仓库
// 自己的变量。
//
// 样式来源对齐:触发器的边框/圆角/内边距/字号照抄 main.css `.app-select`/
// panel.css `.cls-switch`/InputModal.tsx `styles.select` 这三处已有观感
// (颜色用 var(--surface-2)/var(--line)/var(--ink) 等,定义于 theme.css,
// 明暗两套主题自动生效)。箭头字符 "▾"、选中项 "✓"、悬停/聚焦态描边用
// var(--teal),沿用的是 Dropdown.tsx 那一版已经验证过的视觉语言。
//
// 多窗口(Tauri 主窗口 + 面板/悬浮球/录音条等独立窗口):
// - 每个窗口是独立 webview、独立 document,Radix `Select.Portal` 默认挂到
//   "当前窗口"的 `document.body`(读的是 `globalThis.document`,不会跨窗口
//   挂错——不同 webview 有各自的 JS 全局对象)。theme.css 的变量在每个窗口
//   `:root` 都生效,所以浮层挂到任意窗口的 body 都能正确取到颜色。主窗口
//   (普通矩形窗口,Shell.tsx)用这个默认行为即可,不需要传 `portalContainer`。
// - 面板窗口(PanelWindow.tsx → panel.css)是个例外:面板原生窗口 420x560、
//   无边框、完全透明,`.panel-card` 是唯一可见的圆角卡片,靠
//   `-webkit-mask-image` 把自身背景 + 所有 DOM 后代裁进圆角(见 panel.css
//   顶部长注释、上一版 Dropdown.tsx 顶部注释)——这条约定是"组件必须留在
//   `.panel-card` 的 DOM 子树内,不要 portal 逃出去"。Radix Select 的浮层
//   内容固定用 `position: fixed`(不管 item-aligned 还是 popper 模式,读
//   `@radix-ui/react-select` 源码确认过),定位与是否被 mask/overflow 裁切
//   本质上已经不取决于 DOM 挂载点在哪(fixed 元素天然不受祖先 overflow:
//   hidden 约束)——但沿用"留在 `.panel-card` 子树内"这条已用真机 bug
//   验证过的保守约定成本为零、没有下行风险,所以本组件开放 `portalContainer`
//   参数,面板窗口的调用点(PanelWindow.tsx 的班级切换器)传入 `.panel-card`
//   的 DOM 节点;不传则回落 Radix 默认(挂当前窗口 body)。
import * as RadixSelect from "@radix-ui/react-select";

export type SelectOption = { value: string; label: string };

export type SelectProps = {
  /** 当前选中值(字符串;调用点自行做 number/boolean ↔ string 转换)。
   * 注意:Radix 把空字符串 "" 当作"未选中"的内部保留值(`Select.Value` 会
   * 因此改显示 placeholder),值域里若有语义上的"空/未选"选项(如面板班级
   * 切换器的"未选班级"),调用点要换成非空的占位字符串(如 "__none__"),
   * 不能直接传 ""。 */
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  /** value 不匹配任何 option 时显示的占位文案。 */
  placeholder?: string;
  disabled?: boolean;
  ariaLabel?: string;
  /** 追加到触发器上的 class(极少数调用点需要覆盖宽度等布局属性时用,
   * 视觉本身不依赖它)。 */
  className?: string;
  /** 触发器的内联样式覆盖(常见用途:调用点需要 `width: "100%"` 或固定宽度,
   * 内联样式的优先级天然高于本组件自带的 CSS class,不需要 !important)。 */
  style?: React.CSSProperties;
  /** 见文件顶部注释:面板窗口场景传 `.panel-card` 的 DOM 节点;不传则用
   * Radix 默认行为(挂到当前窗口 document.body)。 */
  portalContainer?: HTMLElement | null;
  /** 对应原生 `<select autoFocus>`(如 InputModal.tsx 的 select 模式:弹窗
   * 打开即聚焦选择器)。Radix `Select.Trigger` 底层是 `Primitive.button`,
   * 把未识别的 props 原样展开到真实 DOM 节点上,所以 `autoFocus` 能直接
   * 传导到底层 `<button>` 元素,行为与原生 select 一致。 */
  autoFocus?: boolean;
};

export default function Select({
  value,
  options,
  onChange,
  placeholder,
  disabled,
  ariaLabel,
  className,
  style,
  portalContainer,
  autoFocus,
}: SelectProps) {
  const selected = options.find((o) => o.value === value);
  return (
    <RadixSelect.Root value={value} onValueChange={onChange} disabled={disabled}>
      <RadixSelect.Trigger
        className={`cm-select-trigger${className ? ` ${className}` : ""}`}
        style={style}
        aria-label={ariaLabel}
        autoFocus={autoFocus}
      >
        <RadixSelect.Value className="cm-select-value" placeholder={placeholder}>
          {selected?.label}
        </RadixSelect.Value>
        <RadixSelect.Icon className="cm-select-arrow">▾</RadixSelect.Icon>
      </RadixSelect.Trigger>
      <RadixSelect.Portal container={portalContainer ?? undefined}>
        <RadixSelect.Content
          className="cm-select-content"
          position="popper"
          side="bottom"
          align="start"
          sideOffset={6}
          collisionPadding={8}
        >
          <RadixSelect.ScrollUpButton className="cm-select-scroll">▲</RadixSelect.ScrollUpButton>
          <RadixSelect.Viewport className="cm-select-viewport">
            {options.map((o) => (
              <RadixSelect.Item key={o.value} value={o.value} className="cm-select-item">
                <span className="cm-select-item-check">
                  <RadixSelect.ItemIndicator>✓</RadixSelect.ItemIndicator>
                </span>
                <RadixSelect.ItemText>{o.label}</RadixSelect.ItemText>
              </RadixSelect.Item>
            ))}
          </RadixSelect.Viewport>
          <RadixSelect.ScrollDownButton className="cm-select-scroll">▼</RadixSelect.ScrollDownButton>
        </RadixSelect.Content>
      </RadixSelect.Portal>
      <style>{CSS}</style>
    </RadixSelect.Root>
  );
}

// 视觉基准:main.css `.app-select`(边框/圆角/内边距/字号/箭头手法)、
// panel.css `.cls-switch`(面板头部班级切换器)、InputModal.tsx
// `styles.select`(弹窗内 select)——三处已有观感的合流版本,用 Radix 的
// `data-state`/`data-highlighted`/`data-disabled` 属性选择器接管原来
// 那几处各自维护的 :hover/:focus 规则。z-index 1000 高于 main.css
// `.modal-mask`(50)与 InputModal 的 mask(60),保证浮层永远盖在最上层。
const CSS = `
.cm-select-trigger {
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  min-width: 0;
  background: var(--surface-2);
  border: 1px solid var(--line);
  border-radius: 10px;
  padding: 8px 12px;
  font-family: var(--sans);
  font-size: 13px;
  color: var(--ink);
  outline: none;
  cursor: pointer;
  transition: border-color 0.15s, box-shadow 0.15s;
}
.cm-select-trigger:hover:not([data-disabled]) {
  border-color: var(--teal);
}
.cm-select-trigger:focus-visible,
.cm-select-trigger[data-state="open"] {
  border-color: var(--teal);
  box-shadow: 0 0 0 3px var(--teal-soft);
}
.cm-select-trigger[data-disabled] {
  opacity: 0.55;
  cursor: not-allowed;
}
.cm-select-value {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: left;
}
.cm-select-arrow {
  flex-shrink: 0;
  display: inline-flex;
  color: var(--ink-3);
  font-size: 11px;
  line-height: 1;
  transition: transform 0.15s;
}
.cm-select-trigger[data-state="open"] .cm-select-arrow {
  transform: rotate(-180deg);
}
.cm-select-content {
  z-index: 1000;
  min-width: var(--radix-select-trigger-width);
  max-width: 320px;
  box-sizing: border-box;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 10px;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.18);
  font-family: var(--sans);
  overflow: hidden;
}
.cm-select-viewport {
  padding: 4px;
  max-height: var(--radix-select-content-available-height, 260px);
}
.cm-select-scroll {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 20px;
  font-size: 10px;
  color: var(--ink-3);
  background: var(--surface);
  cursor: default;
}
.cm-select-item {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 7px 8px;
  border-radius: 7px;
  font-size: 13px;
  color: var(--ink);
  cursor: pointer;
  outline: none;
  white-space: nowrap;
}
.cm-select-item[data-highlighted] {
  background: var(--teal-ghost);
}
.cm-select-item[data-disabled] {
  opacity: 0.5;
  cursor: not-allowed;
}
.cm-select-item-check {
  flex-shrink: 0;
  width: 14px;
  color: var(--teal);
  font-size: 12px;
  font-weight: 700;
}
`;
