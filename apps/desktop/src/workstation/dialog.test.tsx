// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Dialog } from "../components/ui";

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
