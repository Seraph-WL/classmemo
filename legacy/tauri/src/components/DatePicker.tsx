// 应用风格日期选择器:Radix `Popover`(行为原语:定位/碰撞检测/焦点管理/
// Escape 与点击外部关闭)+ `react-day-picker` 的 `<DayPicker mode="single">`
// (日历网格/键盘导航/月份翻页)。用来替换全仓原生 `<input type="date">`——
// 系统日期选择器无法跟应用的柔和蓝绿视觉统一、也没有中文月历,是
// 要消灭的"系统原生控件"之一。
//
// 不引入 `react-day-picker/style.css`:该库不导入样式表就不会给任何元素加
// 内置外观,只留下 `rdp-` 前缀的默认类名(`getDefaultClassNames()`)挂在各
// 节点上。本组件直接拿这些默认类名当选择器,在下方注入的 `<style>` 里用
// `var(--surface/--surface-2/--ink/--ink-2/--ink-3/--line/--teal/--teal-soft)`
// 整套重画,不吃它的默认皮肤——效果上和 Select.tsx 的浮层是同一套手法
// (Radix 管行为、本仓库的 CSS 变量管视觉)。
//
// 中文:`locale` 用 `react-day-picker/locale` 的 `zhCN`(在 date-fns 的
// zhCN 基础上补了 DayPicker 自己的 aria-label 文案,比直接用 date-fns 的
// zhCN 更完整),`weekStartsOn={1}` 让周一是每行第一列。
//
// 时区:`value`/`onChange` 走 `YYYY-MM-DD`(或带时间的 `YYYY-MM-DD HH:MM`,
// 见下方 `withTime`)字符串,不直接用 `new Date("YYYY-MM-DD")`(那是 UTC
// 午夜起算,在 UTC 负偏移的时区 —— 例如美洲 —— 会被 `toLocaleDateString`
// 等本地方法解读成"差一天"的前一天)。`parseValue`/`formatLocalDate` 全程
// 只用 `Date` 的本地 getter/setter(`getFullYear`/`getMonth`/`getDate`,
// 构造函数三段式 `new Date(y, m, d)`),不经过任何 UTC 往返,保证选中日与
// 显示的 `YYYY-MM-DD` 字符串在任何系统时区下都一致;时/分是从字符串直接
// 抠出来的两位数字,同样不经过任何 `Date`/时区换算。
//
// 时间选择(`withTime` prop):不用原生
// `<input type="time">`——同 `<input type="date">` 一样是系统原生控件,没有
// 应用自己的视觉。也不用会弹出浮层的下拉:在这个 Popover 里再开/滚一个
// "时 24 项 / 分 60 项"的 Select,外层 Popover 会因内容变化/碰撞检测重新
// 定位(小面板窗口尤甚),表现为整条浮层跳位(真机反馈)。改用两个纯
// 内联的文本输入框(时、分),自绘样式、不弹任何浮层——开/改它不触发
// Popover 重定位,从根上消除跳位。键入走 `inputMode="numeric"`、
// `maxLength=2`,在 onChange 里剔除非数字、钳制(时 0-23 / 分 0-59)、补
// 两位后 `composeValue` 回写(见 `clampTimePart`)。value 是否带时间只看
// "时"是否有值——"时"清空代表"只选了日期、没设具体时间点",此时
// `onChange` 拿到的仍是纯 `YYYY-MM-DD`(向后兼容旧值);一旦"时"有值
// (分为空时自动补 `00`),`onChange` 才会带上 ` HH:MM` 后缀。`withTime`
// 为 false/未传时完全不渲染这一行,行为与升级前的纯日期选择器一致。
//
// 多窗口(同 Select.tsx 顶部注释的约束):面板窗口(PanelWindow.tsx)的
// `.panel-card` 靠 `-webkit-mask-image` 裁圆角,浮层必须留在它的 DOM
// 子树内才能被稳定裁进圆角(Radix 的 Popover.Content 同 Select.Content
// 一样固定 `position: fixed`,不受祖先 `overflow` 约束,但沿用"留在
// `.panel-card` 子树内"这条已验证过的保守约定成本为零)。本组件开放
// `portalContainer`,面板窗口内的调用点(ConfirmCards → PanelWindow 的
// `panelCardEl`)传入即可;主窗口不传,回落 Radix 默认(挂当前窗口
// document.body)。时/分现在是纯内联的文本输入框,本就在
// Popover 内容里、天然随 `.panel-card` 裁剪,不再自己开浮层、也不需要 portal。
import { useState } from "react";
import * as RadixPopover from "@radix-ui/react-popover";
import { DayPicker } from "react-day-picker";
import { zhCN } from "react-day-picker/locale";
// 纯字符串/日期逻辑抽到 datePickerCore(便于单测)。
import { clampTimePart, parseValue, composeValue, formatDisplayValue } from "./datePickerCore";

export type DatePickerProps = {
  /** `YYYY-MM-DD`(仅日期)或 `YYYY-MM-DD HH:MM`(带时间,须 `withTime`),
   * `null` 表示未选(可清空场景,如待办截止日)。 */
  value: string | null;
  onChange: (value: string | null) => void;
  /** 未选时的占位文案,默认「选择日期」。 */
  placeholder?: string;
  disabled?: boolean;
  ariaLabel?: string;
  /** 追加到触发按钮的 class(极少数调用点需要覆盖布局属性时用)。 */
  className?: string;
  /** 触发按钮的内联样式覆盖(常见用途:紧凑场景改字号/内边距,见
   * ConfirmCards.tsx 待办截止日的调用点)。 */
  style?: React.CSSProperties;
  /** 见文件顶部注释:面板窗口场景传 `.panel-card` 的 DOM 节点;不传则用
   * Radix 默认行为(挂到当前窗口 document.body)。 */
  portalContainer?: HTMLElement | null;
  /** 打开「时/分」两个下拉,允许选到具体时间点(待办截止日要能
   * 设到点提醒)。不传/false 时完全不渲染时间行,组件退化成升级前的纯
   * 日期选择器——`occurred_at`(事件发生日)等其它调用点不传,继续只选
   * 日期。 */
  withTime?: boolean;
};

export default function DatePicker({
  value,
  onChange,
  placeholder = "选择日期",
  disabled,
  ariaLabel,
  className,
  style,
  portalContainer,
  withTime,
}: DatePickerProps) {
  const [open, setOpen] = useState(false);
  const { date: selected, hour, minute } = parseValue(value);
  // 时/分内联输入的"正在编辑"草稿:只在对应输入框获得焦点时接管它的显示,
  // 让用户能自由键入中间态(如先键 "1" 再键 "3" 拼成 13);失焦即置 null,
  // 显示回落到 `value` 解析出的、已钳制补两位的 `hour`/`minute`。每次键入
  // 都同步 `composeValue` 回写(不等失焦),这样紧接着的选日/点"完成"用到
  // 的 `hour`/`minute` 已是最新值,不会被旧闭包覆盖。
  const [edit, setEdit] = useState<{ field: "hour" | "minute"; text: string } | null>(null);
  const hourText = edit?.field === "hour" ? edit.text : hour;
  const minuteText = edit?.field === "minute" ? edit.text : minute;

  return (
    <RadixPopover.Root open={open} onOpenChange={(o) => setOpen(disabled ? false : o)}>
      <RadixPopover.Trigger
        type="button"
        className={`cm-date-trigger${className ? ` ${className}` : ""}`}
        style={style}
        disabled={disabled}
        aria-label={ariaLabel}
      >
        <span className={`cm-date-value${value ? "" : " is-placeholder"}`}>
          {value ? formatDisplayValue(value) : placeholder}
        </span>
        <svg className="cm-date-icon" viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
          <rect x="1.5" y="3" width="13" height="11.5" rx="2" fill="none" stroke="currentColor" strokeWidth="1.3" />
          <path d="M1.5 6.2H14.5" stroke="currentColor" strokeWidth="1.3" />
          <path d="M4.5 1.3V4M11.5 1.3V4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
        </svg>
      </RadixPopover.Trigger>
      <RadixPopover.Portal container={portalContainer ?? undefined}>
        <RadixPopover.Content
          className="cm-date-content"
          side="bottom"
          align="start"
          sideOffset={6}
          collisionPadding={8}
        >
          <DayPicker
            mode="single"
            selected={selected}
            onSelect={(d) => {
              onChange(composeValue(d, hour, minute));
              // 带时间选择时选完日期先别关——多半接着要选时/分,自动关闭
              // 会打断这个操作序列;不带时间时保持升级前的"选完即关"行为。
              if (!withTime) setOpen(false);
            }}
            defaultMonth={selected ?? new Date()}
            locale={zhCN}
            weekStartsOn={1}
            showOutsideDays
          />
          {withTime && (
            <div className="cm-date-time">
              <span className="cm-date-time-label">提醒时间</span>
              <input
                type="text"
                inputMode="numeric"
                maxLength={2}
                className="cm-date-time-input"
                value={hourText}
                placeholder="时"
                disabled={!selected}
                aria-label="小时"
                onFocus={(e) => {
                  e.currentTarget.select();
                  setEdit({ field: "hour", text: hour });
                }}
                onChange={(e) => {
                  const raw = e.currentTarget.value.replace(/\D/g, "").slice(0, 2);
                  setEdit({ field: "hour", text: raw });
                  onChange(composeValue(selected, clampTimePart(raw, 23), minute));
                }}
                onBlur={() => setEdit(null)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
              />
              <span className="cm-date-time-colon">:</span>
              <input
                type="text"
                inputMode="numeric"
                maxLength={2}
                className="cm-date-time-input"
                value={minuteText}
                placeholder="分"
                disabled={!selected || !hour}
                aria-label="分钟"
                onFocus={(e) => {
                  e.currentTarget.select();
                  setEdit({ field: "minute", text: minute });
                }}
                onChange={(e) => {
                  const raw = e.currentTarget.value.replace(/\D/g, "").slice(0, 2);
                  setEdit({ field: "minute", text: raw });
                  onChange(composeValue(selected, hour, clampTimePart(raw, 59)));
                }}
                onBlur={() => setEdit(null)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
              />
              {hour && (
                <button
                  type="button"
                  className="cm-date-time-clear"
                  onClick={() => onChange(composeValue(selected, "", ""))}
                  title="只保留日期,不设具体时间"
                >
                  不设时间
                </button>
              )}
            </div>
          )}
          <div className="cm-date-foot">
            <button
              type="button"
              className="cm-date-clear"
              disabled={!value}
              onClick={() => {
                onChange(null);
                setOpen(false);
              }}
            >
              清除
            </button>
            {withTime && (
              <button type="button" className="cm-date-confirm" onClick={() => setOpen(false)}>
                完成
              </button>
            )}
          </div>
        </RadixPopover.Content>
      </RadixPopover.Portal>
      <style>{CSS}</style>
    </RadixPopover.Root>
  );
}

// 触发器视觉基准:Select.tsx 的 `.cm-select-trigger`(边框/圆角/内边距/
// 字号,同一支主题变量),日历本体用 react-day-picker 的默认 `rdp-*` 类名
// 选择器整套重画(见文件顶部注释——不引入它的 style.css)。z-index 1000
// 同 `.cm-select-content`,高于 main.css `.modal-mask`(50)与 InputModal
// 的 mask(60)。
const CSS = `
.cm-date-trigger {
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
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
.cm-date-trigger:hover:not(:disabled) {
  border-color: var(--teal);
}
.cm-date-trigger:focus-visible,
.cm-date-trigger[data-state="open"] {
  border-color: var(--teal);
  box-shadow: 0 0 0 3px var(--teal-soft);
}
.cm-date-trigger:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.cm-date-value {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cm-date-value.is-placeholder {
  color: var(--ink-3);
}
.cm-date-icon {
  flex-shrink: 0;
  color: var(--ink-3);
}
.cm-date-content {
  z-index: 1000;
  box-sizing: border-box;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 12px;
  padding: 10px;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.18);
  font-family: var(--sans);
}
.cm-date-content .rdp-root {
  --rdp-accent-color: var(--teal);
  color: var(--ink);
  margin: 0;
}
.cm-date-content .rdp-months {
  display: block;
}
.cm-date-content .rdp-month_caption {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 28px;
  margin-bottom: 4px;
}
.cm-date-content .rdp-caption_label {
  font-size: 13px;
  font-weight: 700;
  color: var(--ink);
}
.cm-date-content .rdp-nav {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
}
.cm-date-content .rdp-button_previous,
.cm-date-content .rdp-button_next {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--ink-2);
  cursor: pointer;
}
.cm-date-content .rdp-button_previous:hover,
.cm-date-content .rdp-button_next:hover {
  background: var(--teal-ghost);
  color: var(--teal);
}
.cm-date-content .rdp-button_previous[aria-disabled="true"],
.cm-date-content .rdp-button_next[aria-disabled="true"] {
  opacity: 0.4;
  cursor: not-allowed;
}
.cm-date-content .rdp-chevron {
  fill: currentColor;
  width: 12px;
  height: 12px;
}
.cm-date-content .rdp-month_grid {
  border-collapse: collapse;
}
.cm-date-content .rdp-weekday {
  font-size: 11px;
  font-weight: 400;
  color: var(--ink-3);
  padding: 4px 0;
  text-align: center;
}
.cm-date-content .rdp-day {
  text-align: center;
  padding: 1px;
}
.cm-date-content .rdp-day_button {
  width: 28px;
  height: 28px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: var(--ink);
  font-family: var(--sans);
  font-size: 12.5px;
  cursor: pointer;
  outline: none;
}
.cm-date-content .rdp-day_button:hover {
  background: var(--teal-soft);
}
.cm-date-content .rdp-day_button:focus-visible {
  border-color: var(--teal);
}
.cm-date-content .rdp-today .rdp-day_button {
  border-color: var(--teal);
  font-weight: 700;
}
.cm-date-content .rdp-selected .rdp-day_button {
  background: var(--teal);
  border-color: var(--teal);
  color: #fff;
  font-weight: 700;
}
.cm-date-content .rdp-selected .rdp-day_button:hover {
  background: var(--teal-deep);
}
.cm-date-content .rdp-outside .rdp-day_button {
  color: var(--ink-3);
  opacity: 0.7;
}
.cm-date-content .rdp-disabled .rdp-day_button {
  opacity: 0.35;
  cursor: not-allowed;
}
.cm-date-content .rdp-disabled .rdp-day_button:hover {
  background: transparent;
}
.cm-date-time {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--line-2);
}
.cm-date-time-label {
  font-size: 12px;
  color: var(--ink-2);
  margin-right: 2px;
  white-space: nowrap;
}
.cm-date-time-input {
  box-sizing: border-box;
  width: 42px;
  padding: 5px 4px;
  background: var(--surface-2);
  border: 1px solid var(--line);
  border-radius: 8px;
  font-family: var(--sans);
  font-size: 12.5px;
  color: var(--ink);
  text-align: center;
  outline: none;
  transition: border-color 0.15s, box-shadow 0.15s;
}
.cm-date-time-input::placeholder {
  color: var(--ink-3);
}
.cm-date-time-input:hover:not(:disabled) {
  border-color: var(--teal);
}
.cm-date-time-input:focus-visible {
  border-color: var(--teal);
  box-shadow: 0 0 0 3px var(--teal-soft);
}
.cm-date-time-input:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.cm-date-time-colon {
  color: var(--ink-3);
  font-size: 12px;
}
.cm-date-time-clear {
  border: none;
  background: transparent;
  color: var(--ink-3);
  font-family: var(--sans);
  font-size: 11.5px;
  cursor: pointer;
  padding: 4px 6px;
  border-radius: 6px;
  margin-left: auto;
  white-space: nowrap;
}
.cm-date-time-clear:hover {
  background: var(--teal-ghost);
  color: var(--teal);
}
.cm-date-foot {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px solid var(--line-2);
}
.cm-date-clear {
  border: none;
  background: transparent;
  color: var(--teal);
  font-family: var(--sans);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  padding: 4px 6px;
  border-radius: 6px;
}
.cm-date-clear:hover:not(:disabled) {
  background: var(--teal-ghost);
}
.cm-date-clear:disabled {
  color: var(--ink-3);
  cursor: not-allowed;
}
.cm-date-confirm {
  border: none;
  background: var(--teal);
  color: #fff;
  font-family: var(--sans);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  padding: 4px 10px;
  border-radius: 6px;
}
.cm-date-confirm:hover {
  background: var(--teal-deep);
}
`;
