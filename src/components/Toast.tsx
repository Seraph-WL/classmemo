// 应用内 toast——取代主窗口页面里裸的 `window.alert()`。
// alert() 是系统模态对话框,长文案换行生硬、且会打断当前操作(必须先点掉才能
// 继续),失败提示这种"知会一下,不必阻塞"的场景用它体验偏重。
//
// 实现走【模块级订阅者数组】而不是 React Context:`toast()` 是一个可以在任意
// 模块(页面组件的普通函数、非 React 上下文)里直接 import 调用的纯函数,不
// 依赖调用方是否在某个 Provider 之下——各页面现有的 `alert(...)` 调用点大多在
// 事件处理函数内部,直接把调用替换成 `toast(...)` 是最小改动,不需要为每个
// 页面接入 context/props。`ToastHost` 只需要在 `Shell.tsx` 根部挂载一次,订阅
// 这个模块级数组的变化并渲染。
//
// 仅供主窗口使用(main.css 的弹层类语气),不引入面板窗口——面板窗口小、状态
// 单一,失败提示继续用 alert()。
import { useEffect, useState } from "react";

export type ToastKind = "error" | "ok";

type ToastItem = { id: number; message: string; kind: ToastKind };

type Listener = (items: ToastItem[]) => void;

let items: ToastItem[] = [];
let nextId = 0;
const listeners = new Set<Listener>();

function emit() {
  listeners.forEach((l) => l(items));
}

/** 触发一条 toast,3s 后自动消失。`kind` 默认 "error"(本轮改造的 alert 绝
 * 大多数都是失败/阻塞提示);成功文案(如批量导入完成)显式传 "ok"。 */
export function toast(message: string, kind: ToastKind = "error") {
  const id = ++nextId;
  items = [...items, { id, message, kind }];
  emit();
  window.setTimeout(() => {
    items = items.filter((t) => t.id !== id);
    emit();
  }, 3000);
}

/** 挂载在 Shell.tsx 根部一次,渲染屏幕顶部居中的消息条堆叠。
 *
 * 真机验收反馈:原先底部居中的深色条太"重"、又只有一条竖色带,像系统提示;
 * 换成顶部居中、浅底 + 圆形状态图标(✓/!)+ 轻微下滑入场的消息条(自研,
 * 观感靠拢 antd message,但不引入 antd、配色全走 theme 变量)。样式与下滑
 * 关键帧收进组件自带的 `<style>` 块(同 DatePicker/ManualEventModal 的写法),
 * 不散进 main.css。 */
export default function ToastHost() {
  const [list, setList] = useState<ToastItem[]>(items);

  useEffect(() => {
    listeners.add(setList);
    return () => {
      listeners.delete(setList);
    };
  }, []);

  if (list.length === 0) return null;

  return (
    <div className="cm-toast-host">
      {list.map((t) => (
        <div key={t.id} className={`cm-toast cm-toast-${t.kind}`}>
          <span className="cm-toast-icon" aria-hidden>
            {t.kind === "ok" ? "✓" : "!"}
          </span>
          <span className="cm-toast-msg">{t.message}</span>
        </div>
      ))}
      <style>{CSS}</style>
    </div>
  );
}

const CSS = `
.cm-toast-host {
  position: fixed;
  left: 50%;
  top: 22px;
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  z-index: 999;
  pointer-events: none;
}
.cm-toast {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  background: var(--surface);
  border: 1px solid var(--line);
  color: var(--ink);
  font-family: var(--sans);
  font-size: 13px;
  line-height: 1.5;
  border-radius: 10px;
  padding: 9px 15px 9px 12px;
  box-shadow: 0 8px 26px rgba(0, 0, 0, 0.16);
  width: max-content;
  max-width: min(440px, calc(100vw - 48px));
  animation: cm-toast-in 0.22s cubic-bezier(0.16, 1, 0.3, 1);
}
.cm-toast-icon {
  flex-shrink: 0;
  width: 18px;
  height: 18px;
  margin-top: 1px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  font-weight: 700;
  color: #fff;
  line-height: 1;
}
.cm-toast-ok .cm-toast-icon { background: var(--teal); }
.cm-toast-error .cm-toast-icon { background: var(--red); }
/* 长错误(如服务商返回的长 JSON)必须断词换行、并限行数,否则会撑破卡片/
   溢出屏幕(真机反馈:样式超出)。min-width:0 让 flex 子项可收缩换行。 */
.cm-toast-msg {
  flex: 1 1 auto;
  min-width: 0;
  word-break: break-word;
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-line-clamp: 6;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
@keyframes cm-toast-in {
  from { opacity: 0; transform: translateY(-10px); }
  to { opacity: 1; transform: translateY(0); }
}
`;
