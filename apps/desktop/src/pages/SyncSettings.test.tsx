import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { SyncConfig, SyncStatus } from "@classmemo/shared";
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
