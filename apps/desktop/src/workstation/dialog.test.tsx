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
