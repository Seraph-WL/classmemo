import { afterEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { templateWrite, workspaceTemplates } from "@classmemo/shared";
import { OrganizeTemplatesSheet } from "../src/screens/OrganizeTemplates";

vi.mock("react-native", () => import("./native-controls"));
vi.mock("lucide-react-native", () => vi.importActual("lucide-react"));
vi.mock("expo-crypto", () => ({ randomUUID: () => "new-id" }));
vi.mock("expo-document-picker", () => ({}));
vi.mock("expo-file-system", () => ({}));
vi.mock("../src/components/common", () => ({
  Sheet: ({ children, onClose, footer }) => (
    <main>
      <button onClick={onClose}>关闭</button>
      {children}
      {footer}
    </main>
  ),
  Card: ({ children }) => <div>{children}</div>,
  Button: ({ children, onPress, disabled, busy }) => (
    <button onClick={onPress} disabled={disabled || busy}>
      {children}
    </button>
  ),
  Input: ({ label, value, onChangeText, editable }) => (
    <input
      aria-label={label}
      value={value}
      disabled={!editable}
      onChange={(e) => onChangeText(e.target.value)}
    />
  ),
  Select: ({ value, onChange, options }) => (
    <select
      aria-label="启用模板"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.label}
        </option>
      ))}
    </select>
  ),
  ErrorNotice: ({ error }) => (error ? <p>{error}</p> : null),
}));
const fixture = vi.hoisted(() => ({
  row: undefined,
  request: vi.fn(),
  confirm: vi.fn(),
  close: vi.fn(),
}));
vi.mock("../src/ui/context", () => ({
  useMobile: () => ({ ...fixture, refresh: () => {} }),
  useResource: () => ({
    data: { row: fixture.row, config: workspaceTemplates(fixture.row) },
    reload: () => {},
  }),
  useCloseGuard: (dirty) => () => fixture.close(dirty),
  useOperation: () => {
    const [busy, setBusy] = useState(false),
      [error, setError] = useState("");
    return {
      busy,
      error,
      run: async (fn) => {
        setBusy(true);
        setError("");
        try {
          return await fn();
        } catch (e) {
          setError(String(e));
        } finally {
          setBusy(false);
        }
      },
    };
  },
}));

function seed() {
  const config = {
    activeId: "a",
    templates: ["a", "b", "c"].map((id) => ({
      id,
      name: id,
      body: "要求 " + id,
    })),
  };
  const write = templateWrite(config, null).params;
  fixture.row = {
    id: "templates",
    kind: "workstation",
    revision: 3,
    updatedAt: "today",
    data: write.data,
  };
  fixture.request.mockReset();
  fixture.confirm.mockReset();
  fixture.close.mockReset();
}
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
afterEach(cleanup);

it("keeps a dirty draft and guards closing throughout deletion confirmation and a failed write", async () => {
  seed();
  const confirmation = deferred(),
    writing = deferred();
  fixture.confirm.mockReturnValue(confirmation.promise);
  fixture.request.mockReturnValue(writing.promise);
  render(<OrganizeTemplatesSheet />);
  fireEvent.click(screen.getByText("编辑启用模板"));
  fireEvent.change(screen.getByLabelText("模板名称"), {
    target: { value: "我的修改" },
  });
  fireEvent.click(screen.getByText("删除模板"));
  fireEvent.click(screen.getByText("关闭"));
  expect(fixture.close).not.toHaveBeenCalled();
  await act(async () => confirmation.resolve(true));
  expect(fixture.request).toHaveBeenCalledTimes(1);
  expect(fixture.request.mock.calls[0][1].expectedRevision).toBe(3);
  fireEvent.click(screen.getByText("关闭"));
  expect(fixture.close).not.toHaveBeenCalled();
  await act(async () => writing.reject(Error("Revision conflict")));
  expect(screen.getByLabelText("模板名称").value).toBe("我的修改");
  expect(screen.getByText(/Revision conflict/)).toBeTruthy();
  fireEvent.click(screen.getByText("关闭"));
  expect(fixture.close).toHaveBeenCalledWith(true);
});

it("serializes same-frame selection events and uses the committed version before the background refresh returns", async () => {
  seed();
  const writing = deferred();
  fixture.request.mockReturnValue(writing.promise);
  render(<OrganizeTemplatesSheet />);
  const select = screen.getByLabelText("启用模板");
  act(() => {
    fireEvent.change(select, { target: { value: "b" } });
    fireEvent.change(select, { target: { value: "c" } });
  });
  await waitFor(() => expect(fixture.request).toHaveBeenCalledTimes(1));
  expect(screen.queryByLabelText("启用模板")).toBeNull();
  const first = fixture.request.mock.calls[0][1];
  expect(first.data.value.activeId).toBe("b");
  await act(async () =>
    writing.resolve({ ...fixture.row, revision: 4, data: first.data }),
  );
  expect(screen.getByLabelText("启用模板").value).toBe("b");
  fixture.request.mockImplementation(async (_method, params) => ({
    ...fixture.row,
    revision: 5,
    data: params.data,
  }));
  fireEvent.change(screen.getByLabelText("启用模板"), {
    target: { value: "c" },
  });
  await waitFor(() => expect(fixture.request).toHaveBeenCalledTimes(2));
  expect(fixture.request.mock.calls[1][1].expectedRevision).toBe(4);
});

it("closes the dirty editor only after deletion commits and shows the actual fallback", async () => {
  seed();
  fixture.confirm.mockResolvedValue(true);
  const writing = deferred();
  fixture.request.mockReturnValue(writing.promise);
  render(<OrganizeTemplatesSheet />);
  fireEvent.click(screen.getByText("编辑启用模板"));
  fireEvent.change(screen.getByLabelText("整理要求"), {
    target: { value: "有新内容" },
  });
  fireEvent.click(screen.getByText("删除模板"));
  await waitFor(() => expect(fixture.request).toHaveBeenCalledTimes(1));
  expect(fixture.confirm.mock.calls[0][0].message).toContain("「b」");
  expect(screen.getByLabelText("整理要求").disabled).toBe(true);
  const data = fixture.request.mock.calls[0][1].data;
  await act(async () => writing.resolve({ ...fixture.row, revision: 4, data }));
  expect(screen.queryByLabelText("整理要求")).toBeNull();
  expect(screen.getByLabelText("启用模板").value).toBe("b");
  fireEvent.click(screen.getByText("关闭"));
  expect(fixture.close).toHaveBeenCalledWith(false);
});
