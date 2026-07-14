// 右键菜单:用 headless 的 `@radix-ui/react-context-menu` 接管全仓「右键 →
// 加待办/改名/删除」这类行级快捷操作。行为原语(定位在鼠标点击点/
// 碰撞检测/键盘上下选择/Escape 与点击外部关闭)来自 Radix,视觉完全由本文件
// 内联样式表 + theme.css 的 CSS 变量画——与 Select.tsx/DatePicker.tsx 是同一套
// 浮层基座体系(见那两个文件顶部注释),这里不重新发明一套配色语言。
//
// API:`<ContextMenu items={[{label, onSelect, danger?, disabled?}, ...]}>
// {触发内容}</ContextMenu>`——`items` 是纯数据,调用点不需要关心 Radix 的
// Item/Separator 组件长什么样;`danger` 项(如「删除」)用 var(--red) 着色,
// 呼应 main.css 既有 `.mini-btn.danger` 的危险色约定。
//
// Trigger 用 `asChild`:Radix 的 `ContextMenu.Trigger` 底层是 `Primitive.span`,
// `asChild` 让它把行为(监听 contextmenu/长按)直接挂到调用点传入的那个元素上
// (如 `.stu-row` 的 `<div>`),不额外包一层 `<span>`——不会打乱调用点自己的
// flex/grid 布局。子元素必须是单个 React 元素(Radix `Slot` 的要求),调用点
// 传入的都是单个 `<div>...</div>`,满足这个约束。
//
// 多窗口(同 Select.tsx 顶部注释的约束):本轮接入的 5 处右键
// 入口全部在主窗口(Shell.tsx → main.css),不涉及面板窗口的圆角裁切顾虑;
// 仍然开放 `portalContainer`(不传则回落 Radix 默认——挂到当前窗口
// document.body),留给以后面板窗口场景复用本组件时按 Select.tsx 那条
// "留在 .panel-card 子树内"的保守约定接入。
import * as RadixContextMenu from "@radix-ui/react-context-menu";

export type ContextMenuItem = {
  label: string;
  onSelect: () => void;
  /** 危险操作(如删除)—— 红色着色,呼应 `.mini-btn.danger`。 */
  danger?: boolean;
  disabled?: boolean;
};

export type ContextMenuProps = {
  items: ContextMenuItem[];
  /** 右键触发区域,必须是单个 React 元素(见文件顶部注释,Radix `asChild`
   * 用 Slot 把行为原样合并到这个元素上,不额外包一层 DOM 节点)。 */
  children: React.ReactElement;
  /** 见文件顶部注释:面板窗口场景可传 `.panel-card` 节点;主窗口不传。 */
  portalContainer?: HTMLElement | null;
};

export default function ContextMenu({ items, children, portalContainer }: ContextMenuProps) {
  return (
    <RadixContextMenu.Root>
      <RadixContextMenu.Trigger asChild>{children}</RadixContextMenu.Trigger>
      <RadixContextMenu.Portal container={portalContainer ?? undefined}>
        <RadixContextMenu.Content className="cm-ctxmenu-content" collisionPadding={8}>
          {items.map((it, i) => (
            <RadixContextMenu.Item
              key={i}
              className={`cm-ctxmenu-item${it.danger ? " danger" : ""}`}
              disabled={it.disabled}
              onSelect={it.onSelect}
            >
              {it.label}
            </RadixContextMenu.Item>
          ))}
        </RadixContextMenu.Content>
      </RadixContextMenu.Portal>
      <style>{CSS}</style>
    </RadixContextMenu.Root>
  );
}

// 视觉基准:Select.tsx `.cm-select-content`/`.cm-select-item`(浮层卡片边框/
// 圆角/阴影/悬停态的同一套手法),危险项照抄 main.css `.mini-btn.danger`
// 的 var(--red)/var(--red-soft) 配色。z-index 1000 与 `.cm-select-content`/
// `.cm-date-content` 一致,高于 main.css `.modal-mask`(50)与 InputModal
// 的 mask(60)。
const CSS = `
.cm-ctxmenu-content {
  z-index: 1000;
  min-width: 160px;
  box-sizing: border-box;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 10px;
  padding: 4px;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.18);
  font-family: var(--sans);
}
.cm-ctxmenu-item {
  display: flex;
  align-items: center;
  padding: 7px 10px;
  border-radius: 7px;
  font-size: 13px;
  color: var(--ink);
  cursor: pointer;
  outline: none;
  white-space: nowrap;
  user-select: none;
}
.cm-ctxmenu-item[data-highlighted] {
  background: var(--teal-ghost);
}
.cm-ctxmenu-item[data-disabled] {
  opacity: 0.5;
  cursor: not-allowed;
}
.cm-ctxmenu-item.danger {
  color: var(--red);
}
.cm-ctxmenu-item.danger[data-highlighted] {
  background: var(--red-soft);
}
`;
