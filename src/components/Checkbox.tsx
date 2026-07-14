// 自绘复选框:替换全仓原生 `<input type="checkbox">`(要统一成
// 应用风格、消灭系统原生控件的第二处)。
//
// 无障碍取巧但可靠的做法:真实的原生 `<input type="checkbox">` 仍然渲染,
// 只是用 CSS 视觉隐藏(`opacity:0`,尺寸/位置精确叠在自绘方框上方),键盘
// Tab/Space、屏幕阅读器的语义完全交给浏览器原生实现,不用自己重新实现一套
// `role="checkbox"` + keydown 处理——自绘的只是方框 + 勾的"皮肤"(紧邻的
// 兄弟节点 `.cm-checkbox-box`,靠 `:checked ~`/`:focus-visible ~` 这些
// 伪类选择器跟随原生 input 的状态换外观)。
//
// 视觉基准:main.css/panel.css 的 `.todo-row`(今日待办/学生档案待办行,
// 唯二两处原生 checkbox 调用点)——本组件只接管"方框本身"的外观,行级
// 布局(flex/gap/padding/cursor)继续由调用点传入的 `className`(如
// "todo-row")负责,与 Select.tsx 触发器"组件自己管视觉、调用点管布局"是
// 同一套分工。
//
// 整行可点:`label` prop 传入行的其余内容(文案等),本组件把它渲染成
// 兄弟 `<span>`,与方框一起包在同一个 `<label>` 元素下——原生 `<label>`
// 包裹关联控件时,点击 `<label>` 内任意位置都会转发一次 click 给内部的
// `<input>`,这是"点文字也能勾选"这一行为一直依赖的机制,重构成组件后
// 必须保留(调用点不应该再自己包一层 `<label>`,否则会是嵌套 label,
// 语义不合法、点击可能重复触发)。
export type CheckboxProps = {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: React.ReactNode;
  disabled?: boolean;
  /** 追加到根 `<label>` 元素的 class(行级布局,如 "todo-row")。 */
  className?: string;
};

export default function Checkbox({ checked, onChange, label, disabled, className }: CheckboxProps) {
  return (
    <label className={`cm-checkbox${className ? ` ${className}` : ""}${disabled ? " is-disabled" : ""}`}>
      <span className="cm-checkbox-hit">
        <input
          type="checkbox"
          className="cm-checkbox-input"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span className="cm-checkbox-box" aria-hidden="true">
          {checked && (
            <svg viewBox="0 0 16 16" width="10" height="10">
              <path
                d="M3 8.3 6.3 11.5 13 4.3"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          )}
        </span>
      </span>
      {label != null && <span className="cm-checkbox-text">{label}</span>}
      <style>{CSS}</style>
    </label>
  );
}

const CSS = `
/* 用 :where() 把根元素的“默认”行布局降为零特异性——这样调用点传入的行级
   class(如 .todo-row 的 display:flex/gap)能正常覆盖,不会被本组件后注入的
   <style> 反向盖掉(审查发现的级联回归:否则待办行会退化成 inline-flex 挤成一行)。
   独立使用(调用点不传布局 class)时仍得到 inline-flex 默认。 */
:where(.cm-checkbox) {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
}
.cm-checkbox.is-disabled {
  cursor: not-allowed;
}
.cm-checkbox-hit {
  position: relative;
  display: inline-flex;
  flex-shrink: 0;
  width: 16px;
  height: 16px;
}
.cm-checkbox-input {
  position: absolute;
  inset: 0;
  margin: 0;
  opacity: 0;
  cursor: pointer;
}
.cm-checkbox-input:disabled {
  cursor: not-allowed;
}
.cm-checkbox-box {
  position: absolute;
  inset: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  border: 1.5px solid var(--line);
  border-radius: 4px;
  background: var(--surface);
  color: #fff;
  pointer-events: none;
  transition: background 0.15s, border-color 0.15s, box-shadow 0.15s;
}
.cm-checkbox-input:hover:not(:disabled) + .cm-checkbox-box {
  border-color: var(--teal);
}
.cm-checkbox-input:checked + .cm-checkbox-box {
  background: var(--teal);
  border-color: var(--teal);
}
.cm-checkbox-input:focus-visible + .cm-checkbox-box {
  border-color: var(--teal);
  box-shadow: 0 0 0 3px var(--teal-soft);
}
.cm-checkbox-input:disabled + .cm-checkbox-box {
  opacity: 0.55;
}
.cm-checkbox-text {
  min-width: 0;
}
`;
