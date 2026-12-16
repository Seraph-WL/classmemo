// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import type { AppEvent, DesktopBridge, Entity } from "@classmemo/shared";
import { mountWorkstation, type Upstream, type WorkstationRuntime } from "./runtime";

let mounted: WorkstationRuntime | undefined;
afterEach(() => { mounted?.dispose(); mounted = undefined; document.body.replaceChildren(); });

function setup() {
  document.body.innerHTML = '<div id="app"></div><div id="modalHost"></div><div id="drawerHost"></div>';
  const rows = new Map<string, Entity>([["c1", { id: "c1", kind: "class", revision: 1, updatedAt: "2026-11-29", data: { name: "一班" } }]]);
  const listeners = new Set<(event: AppEvent) => void>();
  const renderPage = vi.fn();
  let fail = false;
  let nextRead: { resume: Promise<void>; started: () => void } | undefined;
  const bridge = {
    platform: "test", attachmentUrl: (id: string) => `classmemo://attachment/${id}`,
    setUnsavedChanges: vi.fn(),
    subscribe(listener: (event: AppEvent) => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    async request(method: string, params: Record<string, any> = {}) {
      if (method === "providers.list") return [];
      if (method === "entity.list") {
        const snapshot = JSON.parse(JSON.stringify({ items: [...rows.values()], total: rows.size }));
        const pause = nextRead; nextRead = undefined;
        if (pause) { pause.started(); await pause.resume; }
        return snapshot;
      }
      if (method === "entity.batch") {
        if (fail) throw new Error("模拟磁盘失败");
        const results: Entity[] = [];
        for (const op of params.operations) {
          const old = rows.get(op.params.id);
          const item = { ...old, ...op.params, revision: (old?.revision || 0) + 1, updatedAt: "2026-11-29" } as Entity;
          rows.set(item.id, item); results.push(item);
        }
        return { results };
      }
      throw new Error(method);
    },
  } as unknown as DesktopBridge;
  const upstream: Upstream = {
    tplById: (id: string) => ({ id }),
    Welcome: { mode: "demo" }, AIC: {},
    IMG: { cache: {}, used: () => ({}) },
    UI: { act: {}, inp: {}, chg: {}, pages: { class: {} }, page: "class", toast: vi.fn(), confirm: vi.fn(),
      shell() { document.getElementById("app")!.innerHTML = '<aside class="side"><nav class="nav"></nav><div class="side-foot"></div></aside><main id="main"></main>'; },
      go: renderPage,
    },
    defaultState: () => ({ settings: { teacher: { name: "老师" }, ai: { key: "should-not-persist", mask: true }, onboarded: false }, classes: [], qb: [], papers: [], marks: [], qimg: {}, tt: {}, hw: [], exams: [], points: [], todos: [], records: [], chats: [], attendance: {}, changes: [], units: [], prog: {}, ctt: {}, duty: {} }),
    reindex: vi.fn(), downloadFile: vi.fn(),
    boot() { this.S = this.load(); void this.IMG.load(); this.UI.shell(); this.UI.go("class"); },
    curCls() { return this.S.classes[0]; },
    renderSetBody: vi.fn(), SetP: { sec: "profile" },
    normQ: (raw: Record<string, unknown>) => ({ id: raw.id, stem: String(raw.stem).trim() }),
    normPaper: (raw: Record<string, any>) => ({ id: raw.id, items: raw.items.map((q: Record<string, unknown>) => upstream.normQ(q)) }),
    normMark: (raw: Record<string, any>) => ({ id: raw.id, rows: { s1: { a: raw.rows.s1.a, g: raw.rows.s1.g } } }),
  };
  return { bridge, upstream, rows,
    pauseNextRead(resume: Promise<void>) { return new Promise<void>(started => { nextRead = { resume, started }; }); },
    nextRender() { return new Promise<void>(resolve => renderPage.mockImplementationOnce(() => resolve())); },
    setFailure(value: boolean) { fail = value; }, emit(event: AppEvent) { listeners.forEach((listener) => listener(event)); } };
}

it("replaces saved image data with attachment URLs without resurrecting a removed picture", async () => {
  const f = setup();
  let complete!: () => void;
  const delayed = new Promise<void>(resolve => { complete = resolve; });
  let started!: () => void;
  const importing = new Promise<void>(resolve => { started = resolve; });
  let count = 0;
  f.bridge.importImage = async () => {
    count++;
    if (count === 1) { started(); await delayed; }
    return {id: 'picture-' + count, mimeType: 'image/png', size: 3, name: '题图', sha256: 'fixture', createdAt: '2026-12-03'};
  };
  mounted = await mountWorkstation(f.bridge, () => {}, f.upstream);
  const image = 'data:image/png;base64,YWJj';
  f.upstream.IMG.put('question', image);
  const pending = mounted.flush();
  await importing;
  f.upstream.IMG.del('question');
  complete();
  await pending;
  expect(f.upstream.IMG.cache.question).toBeUndefined();
  f.upstream.IMG.put('question', image);
  await mounted.flush();
  expect(f.upstream.IMG.cache.question).toBe('classmemo://attachment/picture-1');
  expect(count).toBe(1);
});

it("boots from SQLite with blank onboarding and keeps failed writes visible for retry", async () => {
  const f = setup();
  localStorage.setItem("bzr-workbench-v2", "unrelated-old-browser-data");
  mounted = await mountWorkstation(f.bridge, () => {}, f.upstream);
  expect(f.upstream.S.classes[0].name).toBe("一班");
  expect(f.upstream.Welcome.mode).toBe("blank");
  expect(f.upstream.IMG.db).toBeNull();
  expect(f.upstream.S.settings.ai.key).toBe("");
  expect(document.querySelector('[data-act="cm-records"]')).toBeTruthy();
  f.setFailure(true);
  f.upstream.S.classes[0].name = "手动修改";
  f.upstream.save();
  await expect(mounted.flush()).rejects.toThrow("模拟磁盘失败");
  expect(mounted.status()).toMatchObject({ dirty: true, phase: "error" });
  expect(document.getElementById("classmemo-save-status")?.parentNode).toBe(document.body);
  expect(document.getElementById("classmemo-save-status")?.textContent).toContain("重试保存");
  const rescue = Array.from(document.querySelectorAll<HTMLButtonElement>("#classmemo-save-status button")).find((button) => button.textContent === "导出未保存副本");
  expect(rescue).toBeTruthy(); rescue!.click();
  await vi.waitFor(() => expect(f.upstream.downloadFile).toHaveBeenCalledOnce());
  const [name, contents] = f.upstream.downloadFile.mock.calls[0];
  expect(name).toMatch(/^ClassMemo-未保存副本-.*\.json$/);
  expect(JSON.parse(contents).changes.classes[0].name).toBe("手动修改");
  expect(contents).not.toContain("should-not-persist");
  expect(f.rows.get("c1")?.data.name).toBe("一班");
  expect(mounted.status()).toMatchObject({ dirty: true, phase: "error" });
  expect(f.upstream.UI.act.backup).toBeUndefined();
  expect(f.upstream.UI.chg.restore).toBeUndefined();
  const reload = Array.from(document.querySelectorAll<HTMLButtonElement>("#classmemo-save-status button")).find((button) => button.textContent === "载入已保存版本");
  expect(reload).toBeTruthy(); reload!.click();
  expect(f.upstream.UI.confirm).toHaveBeenCalledWith("载入已保存版本？", expect.stringContaining("放弃本窗口"), "放弃修改并载入", expect.any(Function), true);
  expect(mounted.status().dirty).toBe(true);
  expect(f.upstream.S.classes[0].name).toBe("手动修改");
  f.setFailure(false); await mounted.flush();
  expect(f.rows.get("c1")?.data.name).toBe("手动修改");
  expect(localStorage.getItem("bzr-workbench-v2")).toBe("unrelated-old-browser-data");
});

it("keeps the reading position on own saves and empty syncs but reloads other writers", async () => {
  const f = setup();
  mounted = await mountWorkstation(f.bridge, () => {}, f.upstream);
  const request = vi.spyOn(f.bridge, "request");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const main = () => document.getElementById("main");
    const original = main();
    f.emit({ type: "entity.changed", fromThisWindow: true, workstationWrite: true });
    f.emit({ type: "entity.changed", receivedChanges: 0 });
    await vi.advanceTimersByTimeAsync(500);
    expect(request.mock.calls.some(([method]) => method === "entity.list")).toBe(false);
    expect(main()).toBe(original);
    const localRender = f.nextRender();
    f.emit({ type: "entity.changed", fromThisWindow: true });
    await vi.advanceTimersByTimeAsync(500);
    await localRender;
    const refreshed = main();
    expect(refreshed).not.toBe(original);
    const remoteRender = f.nextRender();
    f.emit({ type: "entity.changed", fromThisWindow: false, workstationWrite: true });
    f.emit({ type: "entity.changed", fromThisWindow: true, workstationWrite: true });
    await vi.advanceTimersByTimeAsync(500);
    await remoteRender;
    expect(main()).not.toBe(refreshed);
  } finally { vi.useRealTimers(); }
});

it("keeps same-window changes and empty syncs quiet without losing a delayed external notice", async () => {
  const f = setup();
  mounted = await mountWorkstation(f.bridge, () => {}, f.upstream);
  const input = document.createElement("input");
  document.getElementById("main")!.append(input);
  input.focus();
  const status = () => document.getElementById("classmemo-save-status")?.dataset.external;
  f.emit({ type: "entity.changed", fromThisWindow: true });
  f.emit({ type: "entity.changed", localTask: true });
  f.emit({ type: "entity.changed", receivedChanges: 0 });
  await mounted.refresh();
  expect(status()).toBe("false");
  f.emit({ type: "entity.changed", receivedChanges: 1 });
  f.emit({ type: "entity.changed", fromThisWindow: true });
  expect(status()).toBe("true");
  input.remove();
  await mounted.refresh();
  expect(status()).toBe("false");
});

it("defers an external refresh until unsubmitted input has been removed", async () => {
  const f = setup();
  mounted = await mountWorkstation(f.bridge, () => {}, f.upstream);
  const input = document.createElement("input"); document.getElementById("main")!.append(input);
  input.value = "尚未提交的文本"; input.dispatchEvent(new Event("input", { bubbles: true })); await Promise.resolve();
  const previous = f.rows.get("c1")!;
  f.rows.set("c1", { ...previous, revision: 2, data: { name: "来自手机的班级名" } });
  f.emit({ type: "entity.changed" }); await mounted.refresh();
  expect(f.upstream.S.classes[0].name).toBe("一班");
  expect(input.value).toBe("尚未提交的文本");
  const rendered = f.nextRender();
  input.remove(); await rendered;
  expect(f.upstream.S.classes[0].name).toBe("来自手机的班级名");
  expect(mounted.status().dirty).toBe(false);
});

it("keeps the class picker open while syncing and reloads after dismissal", async () => {
  const f = setup();
  mounted = await mountWorkstation(f.bridge, () => {}, f.upstream);
  const menu = document.createElement("div");
  menu.setAttribute("data-class-picker-open", "");
  document.getElementById("main")!.append(menu);
  const previous = f.rows.get("c1")!;
  f.rows.set("c1", { ...previous, revision: 2, data: { name: "新的班名" } });
  f.emit({ type: "entity.changed" });
  await mounted.refresh();
  expect(menu.isConnected).toBe(true);
  expect(f.upstream.S.classes[0].name).toBe("一班");
  const rendered = f.nextRender();
  menu.removeAttribute("data-class-picker-open"); await rendered;
  expect(f.upstream.S.classes[0].name).toBe("新的班名");
});

it("preserves a focused select option during refresh and applies new data on dismissal", async () => {
  const f = setup();
  mounted = await mountWorkstation(f.bridge, () => {}, f.upstream);
  const select = document.createElement("select");
  const option = new Option("本学期考试");
  option.tabIndex = -1;
  select.append(option);
  document.getElementById("main")!.append(select);
  option.focus();
  expect(document.activeElement).toBe(option);
  const original = f.rows.get("c1")!;
  f.rows.set("c1", { ...original, revision: 2, data: { name: "新班名" } });
  f.emit({ type: "entity.changed" });
  await mounted.refresh();
  expect(option.isConnected).toBe(true);
  expect(f.upstream.S.classes[0].name).toBe("一班");
  const rendered = f.nextRender();
  option.blur();
  await rendered;
  expect(f.upstream.S.classes[0].name).toBe("新班名");
});

it("applies incoming data even when a live indicator keeps changing inside the workspace", async () => {
  const f = setup();
  mounted = await mountWorkstation(f.bridge, () => {}, f.upstream);
  const indicator = document.createElement("span");
  document.getElementById("main")!.append(indicator);
  const request = vi.spyOn(f.bridge, "request");
  const rendered = f.nextRender();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const original = f.rows.get("c1")!;
    f.rows.set("c1", { ...original, revision: 2, data: { name: "来自手机的班级名" } });
    f.emit({ type: "entity.changed" });
    for (let tick = 0; tick < 20; tick++) {
      indicator.textContent = String(tick);
      await vi.advanceTimersByTimeAsync(75);
    }
    expect(request.mock.calls.some(([method]) => method === "entity.list")).toBe(true);
  } finally { vi.useRealTimers(); }
  await rendered;
  expect(f.upstream.S.classes[0].name).toBe("来自手机的班级名");
});

it("keeps question extensions and review flags through paper and grading normalization", async () => {
  const f = setup();
  mounted = await mountWorkstation(f.bridge, () => {}, f.upstream);
  const paper = f.upstream.normPaper({ id: "p1", custom: { retained: true }, items: [{ id: "q1", stem: " 题目 ", custom: "原始字段" }] });
  expect(paper).toMatchObject({ custom: { retained: true }, items: [{ stem: "题目", custom: "原始字段" }] });
  const mark = f.upstream.normMark({ id: "m1", rows: { s1: { a: ["A"], g: [2], rv: false, originalPhoto: "image-1" } } });
  expect(mark.rows.s1).toMatchObject({ rv: false, originalPhoto: "image-1" });
});

it("does not lose a second external change while a refresh is still loading", async () => {
  const f = setup();
  mounted = await mountWorkstation(f.bridge, () => {}, f.upstream);
  let release!: () => void;
  const readStarted = f.pauseNextRead(new Promise<void>((resolve) => { release = resolve; }));
  const original = f.rows.get("c1")!;
  f.rows.set("c1", { ...original, revision: 2, data: { name: "第一次同步" } });
  f.emit({ type: "entity.changed" }); await readStarted;
  f.rows.set("c1", { ...original, revision: 3, data: { name: "第二次同步" } });
  const rendered = f.nextRender();
  f.emit({ type: "entity.changed" }); release(); await rendered;
  expect(f.upstream.S.classes[0].name).toBe("第二次同步");
});
