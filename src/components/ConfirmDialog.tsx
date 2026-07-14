// 删除类操作的二次确认弹层:用 headless 的 `@radix-ui/react-alert-dialog`
// 替代 `window.confirm()`。选它而不是普通 `Dialog`——alert-dialog
// 语义上就是"必须显式确认/取消才能关闭"的阻塞式对话框,天然禁止点遮罩外/
// Escape 静默关闭(Radix 内部对 `Overlay`/`Content` 的 outside-click 做了
// 拦截),这正是删除确认需要的"防误触"行为,不需要本文件自己再写一套判断。
//
// 受控组件:`{open, title, message, confirmLabel?, cancelLabel?, danger?,
// onConfirm, onCancel}`——不做内部 open state,调用点用自己的"当前操作对象"
// state(如 `deleteTarget: {id, name} | null`)决定要不要渲染/展开这个组件,
// 与仓库里 InputModal/EventEditModal 等弹层组件"调用点持有目标数据、组件只管
// 展示与提交"的分工一致。
//
// 视觉走内联样式表 + theme.css 变量(同 Select.tsx/ContextMenu.tsx 那一套),
// `danger` 时确认按钮用 var(--red),呼应 main.css `.mini-btn.danger`。
import * as RadixAlertDialog from "@radix-ui/react-alert-dialog";

export type ConfirmDialogProps = {
  open: boolean;
  title: string;
  message: string;
  /** 默认「确定」;删除场景调用点通常传「删除」。 */
  confirmLabel?: string;
  cancelLabel?: string;
  /** 危险操作(删除)—— 确认按钮红色;默认 false(普通确认)。 */
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  /** 见 Select.tsx 顶部注释的多窗口约束;主窗口不传。 */
  portalContainer?: HTMLElement | null;
};

export default function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = "确定",
  cancelLabel = "取消",
  danger,
  onConfirm,
  onCancel,
  portalContainer,
}: ConfirmDialogProps) {
  return (
    <RadixAlertDialog.Root open={open} onOpenChange={(o) => { if (!o) onCancel(); }}>
      <RadixAlertDialog.Portal container={portalContainer ?? undefined}>
        <RadixAlertDialog.Overlay className="cm-confirm-mask" />
        <RadixAlertDialog.Content className="cm-confirm-card">
          <RadixAlertDialog.Title className="cm-confirm-title">{title}</RadixAlertDialog.Title>
          <RadixAlertDialog.Description className="cm-confirm-msg">{message}</RadixAlertDialog.Description>
          <div className="cm-confirm-foot">
            <RadixAlertDialog.Action asChild>
              <button
                type="button"
                className={`cm-confirm-btn${danger ? " danger" : " primary"}`}
                onClick={onConfirm}
              >
                {confirmLabel}
              </button>
            </RadixAlertDialog.Action>
            <RadixAlertDialog.Cancel asChild>
              <button type="button" className="cm-confirm-btn quiet" onClick={onCancel}>
                {cancelLabel}
              </button>
            </RadixAlertDialog.Cancel>
          </div>
        </RadixAlertDialog.Content>
      </RadixAlertDialog.Portal>
      <style>{CSS}</style>
    </RadixAlertDialog.Root>
  );
}

// 视觉基准:InputModal.tsx 的 `.modal-mask`/`.modal`/`.modal h3`(遮罩/卡片/
// 标题的尺寸数值),`danger` 按钮照抄 main.css `.mini-btn.danger` 的
// var(--red) 配色。Overlay/Content 是 Radix 的两个独立节点(不像 InputModal
// 手写的 mask+card 嵌套 div),这里用 `position: fixed` 分别定位:Overlay
// 铺满整个视口,Content 居中——z-index 60/61 与 InputModal 的 mask(60)对齐
// (删除确认与改名/加待办等弹层同一优先级,互斥出现,不会叠加)。
const CSS = `
.cm-confirm-mask {
  position: fixed;
  inset: 0;
  background: rgba(20, 27, 24, 0.35);
  z-index: 60;
}
.cm-confirm-card {
  position: fixed;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  z-index: 61;
  box-sizing: border-box;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 14px;
  padding: 20px 22px;
  width: 380px;
  max-width: calc(100% - 32px);
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.22);
  font-family: var(--sans);
}
.cm-confirm-title {
  font-family: var(--serif);
  font-size: 16px;
  font-weight: 700;
  color: var(--ink);
  margin: 0 0 8px;
}
.cm-confirm-msg {
  font-size: 13px;
  line-height: 1.6;
  color: var(--ink-2);
  margin: 0;
}
.cm-confirm-foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 18px;
}
.cm-confirm-btn {
  border: none;
  border-radius: 9px;
  padding: 8px 16px;
  font-family: var(--sans);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
}
.cm-confirm-btn.primary {
  background: var(--teal);
  color: #fff;
}
.cm-confirm-btn.danger {
  background: var(--red);
  color: #fff;
}
.cm-confirm-btn.quiet {
  border: 1px solid var(--line);
  background: transparent;
  color: var(--ink-2);
}
`;
