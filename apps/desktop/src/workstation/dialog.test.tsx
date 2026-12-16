// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Dialog } from "../components/ui";
import { installDialogBoundary, syncAccessibleLabels } from "./dialog-boundary";

afterEach(() => { cleanup(); document.body.replaceChildren(); });
it("traps focus and closes the top dialog inside its ShadowRoot", () => {
  const host = document.createElement("div"); document.body.append(host);
  const shadow = host.attachShadow({ mode: "open" });
  const container = document.createElement("div"); shadow.append(container);
  const close = vi.fn();
  const view = render(<Dialog title="记录" onClose={close}><input aria-label="内容" /><button>保存</button></Dialog>, { container });
  const buttons = shadow.querySelectorAll<HTMLButtonElement>("button");
  const last = buttons[buttons.length - 1];
  last.focus();
  act(() => last.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, composed: true, cancelable: true })));
  expect(shadow.activeElement).toBe(buttons[0]);
  act(() => buttons[0].dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true })));
  expect(close).toHaveBeenCalledTimes(1);
  view.unmount();
});

it("locks the workbook editor and its footer while a submitted operation is in flight", () => {
  const close = vi.fn();
  const view = (busy: boolean) => <Dialog title="课堂记录" busy={busy} onClose={close}
    footer={<button onClick={close}>关闭</button>}><textarea defaultValue="原记录" /></Dialog>;
  const form = render(view(false));
  const input = form.container.querySelector('textarea')!;
  input.focus();
  form.rerender(view(true));
  expect(input.matches(':disabled')).toBe(true);
  expect(form.container.querySelector('footer button')!.matches(':disabled')).toBe(true);
  act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  expect(close).not.toHaveBeenCalled();
  form.rerender(view(false));
  expect(input.matches(':disabled')).toBe(false);
});

it("guards unsaved modal & drawer edits, dismisses pickCard, and wires accessible labels", async () => {
  document.body.innerHTML = '<div id="modalHost"></div><div id="drawerHost"></div><div id="pickCard"><div>点名中</div></div>';
  const ui: Record<string, any> = {
    hideCard: vi.fn(),
    modal(opts: { body: string; foot: string; onClose?: () => void }) {
      this.modalCtx = opts;
      document.getElementById("modalHost")!.innerHTML = `<div class="modal"><div class="modal-title">布置作业</div>${opts.body}<div class="modal-foot">${opts.foot}</div></div>`;
    },
    closeModal() {
      const ctx = this.modalCtx; this.modalCtx = null;
      document.getElementById("modalHost")!.innerHTML = "";
      ctx?.onClose?.();
    },
    drawer(html: string) {
      document.getElementById("drawerHost")!.innerHTML = `<div class="mask" data-act="drawer-close"></div><div class="drawer">${html}</div>`;
    },
    closeDrawer() {
      document.getElementById("drawerHost")!.innerHTML = "";
    },
    lightbox: vi.fn(),
  };
  const restore = installDialogBoundary(ui);
  try {
    ui.modal({
      body: '<div class="field"><label>作业标题</label><input class="inp" value=""></div>',
      foot: '<button data-act="modal-close">取消</button><button data-act="hw-save">布置</button>',
    });
    expect(ui.hideCard).toHaveBeenCalled();
    expect(document.getElementById("pickCard")!.innerHTML).toBe("");
    const modalInput = document.querySelector<HTMLInputElement>("#modalHost input")!;
    const modalLabel = document.querySelector<HTMLLabelElement>("#modalHost label")!;
    expect(modalLabel.htmlFor).toBe(modalInput.id);
    modalInput.value = "练习一";
    document.querySelector<HTMLButtonElement>('#modalHost [data-act="modal-close"]')!.click();
    expect(document.querySelector('#modalHost [role="alertdialog"]')).toBeTruthy();
    document.querySelector<HTMLButtonElement>('#modalHost [role="alertdialog"] button:last-child')!.click();
    expect(document.querySelector("#modalHost .modal")).toBeNull();

    ui.drawer('<div class="dr-name">林晓</div><textarea id="drNote"></textarea><button data-act="drawer-close">关闭</button>');
    const drawer = document.querySelector<HTMLElement>("#drawerHost .drawer")!;
    expect(drawer.getAttribute("aria-modal")).toBe("true");
    expect(drawer.getAttribute("aria-label")).toContain("林晓");
    drawer.querySelector<HTMLTextAreaElement>("#drNote")!.value = "新观察";
    drawer.querySelector<HTMLButtonElement>('[data-act="drawer-close"]')!.click();
    expect(drawer.querySelector('[role="alertdialog"]')).toBeTruthy();
    drawer.querySelector<HTMLButtonElement>('[role="alertdialog"] button:last-child')!.click();
    expect(document.querySelector("#drawerHost .drawer")).toBeNull();

    const tblHost = document.createElement("div");
    tblHost.innerHTML = '<table><thead><tr><th>节次名称</th><th>开始</th></tr></thead><tbody><tr><td><input value="早读"></td><td><input type="time" value="07:30"></td></tr></tbody></table>';
    syncAccessibleLabels(tblHost);
    const [nameInput, startInput] = tblHost.querySelectorAll("input");
    expect(nameInput.getAttribute("aria-label")).toBe("节次名称");
    expect(startInput.getAttribute("aria-label")).toBe("开始");
  } finally {
    restore();
  }
});
