import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QuickNote } from "../src/data/quick-note";
import { QuickNoteComposer, QuickNoteSheet } from "../src/screens/QuickNote";

const app = vi.hoisted(() => ({ notify: vi.fn(), close: vi.fn() }));
vi.mock("../src/ui/context", () => ({ useMobile: () => app }));
vi.mock("../src/ui/theme", () => ({ useTheme: () => ({ ui: {}, colors: {} }) }));
vi.mock("react-native", () => ({
  View: ({ children }) => <div>{children}</div>,
  Text: ({ children }) => <span>{children}</span>,
  Keyboard: { dismiss: vi.fn() },
}));
vi.mock("lucide-react-native", () => ({ Camera: () => null, NotebookPen: () => null, Check: () => null, Mic: () => null }));
vi.mock("../src/components/common", () => ({
  Input: ({ accessibilityLabel, value, onChangeText }) => (
    <textarea aria-label={accessibilityLabel} value={value} onChange={event => onChangeText(event.target.value)} />
  ),
  Button: ({ children, onPress, busy, disabled, label }) => <button onClick={onPress} disabled={busy || disabled} aria-label={label}>{children}</button>,
  ErrorNotice: ({ error }) => error || null,
  Sheet: ({ children }) => <main>{children}</main>,
}));

afterEach(cleanup);

it("keeps the same note and original class when resumed from another entry point", async () => {
  const persist = vi.fn();
  const commit = vi.fn(async draft => ({ data: draft }));
  app.workspace = { quickNote: new QuickNote(null, persist, commit) };
  app.classes = [{ id: "c2", data: { name: "二班" } }];
  app.classId = undefined;
  const recordAudio = vi.fn();
  const home = render(<QuickNoteComposer onRecordAudio={recordAudio} />);
  expect(screen.getByRole("button", {name: "记下"}).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", {name: "课堂录音"}));
  expect(recordAudio).toHaveBeenCalledOnce();
  fireEvent.change(screen.getByLabelText("随手记正文"), { target: { value: "下次带上教具" } });
  await screen.findByText("草稿已存本机");
  expect(persist).toHaveBeenCalledOnce();
  home.unmount();
  app.classId = "c2";
  render(<QuickNoteSheet />);
  expect(screen.getByLabelText("随手记正文").value).toBe("下次带上教具");
  expect(screen.getByText("未分班")).toBeTruthy();
  fireEvent.click(screen.getByText("记下"));
  await waitFor(() => expect(app.close).toHaveBeenCalledOnce());
  expect(commit).toHaveBeenCalledWith({ text: "下次带上教具", classId: undefined });
  expect(screen.getByLabelText("随手记正文").value).toBe("");
  expect(app.notify).toHaveBeenCalledWith("已保存到本机课堂记录");
});
