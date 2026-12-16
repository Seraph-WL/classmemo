import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SettingsSection } from "./Settings";

const app = vi.hoisted(() => ({
  revision: 0, refresh: vi.fn(), setDirty: vi.fn(), toast: vi.fn(), classes: [], selectedClassId: "selected",
}));
vi.mock("../app-context", () => ({ useApp: () => app }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

it("opens teacher connections and imports independently while preserving an unsaved sync address", async () => {
  const request = vi.fn(async (method: string) => method === "sync.conflicts" ? []
    : { enabled: false, status: "idle", config: { enabled: false, backend: "webdav", endpoint: "" } });
  const teacherCollaboration = vi.fn(async () => ({
    members: [], memberships: [], outbox: [], items: [
      { id:"i", classId:"other", teacherName:"测试老师", studentName:"测试学生", text:"课堂观察", status:"delivered", followUp:true },
    ],
  }));
  vi.stubGlobal("classmemo", { request, teacherCollaboration });
  render(<SettingsSection section="sync" />);
  const enable = await screen.findByRole("checkbox", { name: "启用多设备同步" });
  expect(screen.queryByText(/测试学生/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "导入协作包" }));
  await waitFor(() => expect(teacherCollaboration).toHaveBeenCalledWith({ op: "importPackage" }));
  expect((enable as HTMLInputElement).checked).toBe(false);
  fireEvent.click(enable);
  const address = "https://example.test/draft";
  fireEvent.change(screen.getByLabelText("远端地址"), { target: { value: address } });
  fireEvent.click(screen.getByRole("button", { name: "查看收件箱" }));
  expect(await screen.findByText(/测试学生/)).toBeTruthy();
  expect(screen.getAllByRole("button", { name: "导入协作包" })).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "收起收件箱" }));
  fireEvent.click(screen.getByRole("button", { name: "管理连接" }));
  const dialog = within(await screen.findByRole("dialog", { name: "教师协作连接" }));
  expect(dialog.getByRole("tab", { name: "邀请任课老师" })).toBeTruthy();
  fireEvent.click(dialog.getByRole("button", { name: "关闭" }));
  expect(screen.getByLabelText("远端地址")).toHaveProperty("value", address);
  expect(request.mock.calls.map(([method]) => method)).toEqual(["sync.status", "sync.conflicts"]);
});
