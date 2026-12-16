import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { SyncConfig, SyncStatus } from "@classmemo/shared";
import { createWebDavHandoff } from "@classmemo/shared";
import { SettingsSection } from "./Settings";

const app = vi.hoisted(() => ({ revision: 0, refresh: vi.fn(), setDirty: vi.fn(), toast: vi.fn() }));
vi.mock("../app-context", () => ({ useApp: () => app }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

function setup(initial: Partial<SyncStatus> = {}) {
  let state: SyncStatus = {enabled:false, status:"idle", deviceId:"teacher", pending:0, conflicts:0,
    config:{enabled:false, backend:"webdav", prefix:"classmemo", endpoint:""}, ...initial};
  const rpc = vi.fn(async (method: string, params?: {config: SyncConfig}) => {
    if (method === "sync.conflicts") return [];
    if (method === "sync.configure") state = {...state, enabled: params!.config.enabled, config: params!.config};
    if (method === "sync.run") state = {...state, status:"idle", error:undefined, lastSyncedAt:new Date().toISOString()};
    return state;
  });
  vi.stubGlobal("classmemo", {request:rpc});
  render(<SettingsSection section="sync" />);
  return rpc;
}

it("keeps local workspaces free of credential forms and enables native automatic sync without dispatching a second transfer", async () => {
  const rpc = setup();
  const enable = await screen.findByRole("checkbox", {name:"启用多设备同步"});
  expect(screen.getByRole("heading", {name:"连接自己的手机与教师电脑"}).closest(".panel")?.contains(enable)).toBe(true);
  expect(screen.queryByText("同步连接")).toBeNull();
  expect(screen.queryByLabelText("远端地址")).toBeNull();
  expect(screen.queryByText("需要确认的冲突")).toBeNull();
  expect(screen.queryByText("上次同步")).toBeNull();
  fireEvent.click(enable);
  fireEvent.change(screen.getByLabelText("远端地址"), {target:{value:"https://school.example/dav"}});
  fireEvent.click(screen.getByRole("button", {name:"保存并同步"}));
  await waitFor(() => expect(rpc.mock.calls.filter(([name]) => name !== "sync.conflicts").map(([name]) => name))
    .toEqual(["sync.status","sync.configure"]));
  expect(rpc.mock.calls.find(([m]) => m === "sync.configure")?.[1]?.config.enabled).toBe(true);
  expect(rpc.mock.calls.find(([m]) => m === "sync.configure")![1]?.config).not.toHaveProperty("password");
});

it("retries a failed transfer with the sync engine instead of reloading a cached status", async () => {
  const rpc = setup({enabled:true, status:"error", error:"同步空间没有响应",
    config:{backend:"webdav", enabled:true, endpoint:"https://school.example/dav"}});
  fireEvent.click(await screen.findByRole("button", {name:"重试同步"}));
  await waitFor(() => expect(rpc.mock.calls.filter(([name]) => name === "sync.run")).toHaveLength(1));
  expect(app.toast).toHaveBeenCalledWith("本机已与同步空间同步");
});

it("edits a previously saved connection while offline without enabling or running sync", async () => {
  const rpc = setup({config:{backend:"webdav", enabled:false, endpoint:"https://school.example/dav"}});
  fireEvent.click(await screen.findByRole("button", {name:"编辑已保存的连接"}));
  fireEvent.change(screen.getByLabelText("远端地址"), {target:{value:"https://other.example/dav"}});
  fireEvent.click(screen.getByRole("button", {name:"保存同步设置"}));
  await waitFor(() => expect(rpc.mock.calls.find(([m]) => m === "sync.configure")?.[1]?.config.enabled).toBe(false));
  expect(rpc.mock.calls.some(([m]) => m === "sync.run")).toBe(false);
});

const handoffButton = { name: "复制手机连接信息" };
const destination = { endpoint: "https://school.example/dav", prefix: "classmemo" };

it("copies only the saved WebDAV destination and hides the action while edits are pending", async () => {
  const writeText = vi.fn(async (_text: string) => {});
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  setup();
  fireEvent.click(await screen.findByRole("checkbox", { name: "启用多设备同步" }));
  fireEvent.change(screen.getByLabelText("远端地址"), { target: { value: destination.endpoint } });
  fireEvent.change(screen.getByLabelText("用户名"), { target: { value: "private-account" } });
  fireEvent.change(screen.getByLabelText("访问密码"), { target: { value: "private-password" } });
  fireEvent.change(screen.getByLabelText("同步加密口令"), { target: { value: "private-passphrase" } });
  expect(screen.queryByRole("button", handoffButton)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "保存并同步" }));
  fireEvent.click(await screen.findByRole("button", handoffButton));
  expect(writeText).toHaveBeenCalledWith(createWebDavHandoff(destination));
  await waitFor(() => expect(app.toast).toHaveBeenCalledWith("手机连接信息已复制"));
  fireEvent.change(screen.getByLabelText("访问密码"), { target: { value: "updated-password" } });
  expect(screen.queryByRole("button", handoffButton)).toBeNull();
});

it.each([
  { backend: "s3", enabled: true },
  { backend: "webdav", enabled: false },
] as const)("keeps the phone handoff out of $backend settings with enabled=$enabled", async config => {
  setup({ enabled: config.enabled, config: { ...destination, ...config } });
  await screen.findByRole("checkbox", { name: "启用多设备同步" });
  expect(screen.queryByRole("button", handoffButton)).toBeNull();
});

it("writes plain text through the desktop copy event when async clipboard access is restricted", async () => {
  const setData = vi.fn();
  document.execCommand = vi.fn(() => {
    const event = Object.assign(new Event("copy", { cancelable: true }), { clipboardData: { setData } });
    document.dispatchEvent(event);
    return event.defaultPrevented;
  });
  try {
    setup({ enabled: true, config: { ...destination, enabled: true, backend: "webdav" } });
    fireEvent.click(await screen.findByRole("button", handoffButton));
    expect(setData).toHaveBeenCalledWith("text/plain", createWebDavHandoff(destination));
    expect(app.toast).toHaveBeenCalledWith("手机连接信息已复制");
  } finally {
    Reflect.deleteProperty(document, "execCommand");
  }
});

it("offers selectable connection text if the system clipboard is unavailable", async () => {
  vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn().mockRejectedValue(new Error("denied")) } });
  setup({ enabled: true, config: { ...destination, enabled: true, backend: "webdav" } });
  fireEvent.click(await screen.findByRole("button", handoffButton));
  const manual = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: "手动复制手机连接信息" });
  expect(manual.readOnly).toBe(true);
  expect(manual.value).toBe(createWebDavHandoff(destination));
  fireEvent.change(screen.getByLabelText("远端地址"), { target: { value: "https://other.example/dav" } });
  expect(screen.queryByRole("textbox", { name: "手动复制手机连接信息" })).toBeNull();
});

it("keeps unsupported saved URLs out of the clipboard and error message", async () => {
  const writeText = vi.fn();
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  setup({ enabled: true, config: { backend: "webdav", endpoint: "https://school.example/dav?token=private" } });
  fireEvent.click(await screen.findByRole("button", handoffButton));
  expect(writeText).not.toHaveBeenCalled();
  expect(app.toast).toHaveBeenCalledWith("无法生成手机连接信息，请检查 WebDAV 地址和同步目录。", "error");
});

it("does not trap navigation when expanding a blank sync form and allows discarding drafts", async () => {
  setup();
  const enable = await screen.findByRole("checkbox", { name: "启用多设备同步" });
  app.setDirty.mockClear();
  fireEvent.click(enable);
  expect(screen.getByLabelText("远端地址")).toBeTruthy();
  expect(app.setDirty).not.toHaveBeenCalledWith(expect.any(String), true);
  fireEvent.change(screen.getByLabelText("远端地址"), { target: { value: "https://school.example/dav" } });
  expect(app.setDirty).toHaveBeenCalledWith(expect.any(String), true);
  fireEvent.click(screen.getByRole("button", { name: "放弃修改" }));
  expect(screen.queryByLabelText("远端地址")).toBeNull();
  expect((enable as HTMLInputElement).checked).toBe(false);
});
