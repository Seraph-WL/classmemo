// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppEvent, DesktopBridge, Task } from "@classmemo/shared";
import { SaveQueue, createPrintProxy, installAIAdapter } from "./runtime";
import { hasWorkspaceDirty, setWorkspaceDirty } from "./dirty";

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const pending = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};
function fixture() {
  const listeners = new Set<(event: AppEvent) => void>();
  const calls: { method: string; params?: Record<string, unknown> }[] = [];
  const task: Task = { id: "task-1", kind: "ai.complete", status: "queued", progress: 0, createdAt: "", updatedAt: "" };
  const bridge = {
    platform: "test", attachmentUrl: (id: string) => `classmemo://attachment/${id}`,
    setUnsavedChanges: vi.fn(),
    readAttachmentDataUrl: vi.fn(async () => "data:image/png;base64,aGVsbG8="),
    printDocument: vi.fn(async () => ({ cancelled: false, path: "/tmp/test.pdf" })),
    subscribe(listener: (event: AppEvent) => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    async request(method: string, params?: Record<string, unknown>) {
      calls.push({ method, params });
      if (method === "providers.list") return [{ id: "text-1", name: "本地文本", enabled: true, capabilities: ["text"], defaults: ["text"], model: "test" }, { id: "vision-1", name: "视觉", enabled: true, capabilities: ["vision"], defaults: ["vision"] }];
      if (method === "tasks.list") return [task];
      if (method === "ai.complete") return task;
      if (method === "tasks.cancel") return {};
      throw new Error(method);
    },
  } as unknown as DesktopBridge;
  return { bridge, calls, task, emit(event: AppEvent) { listeners.forEach((l) => l(event)); } };
}
afterEach(() => vi.useRealTimers());

describe("workstation persistence boundary", () => {
  it("keeps a newer edit dirty until its own write finishes", async () => {
    const a = pending<void>(), b = pending<void>();
    const saved: unknown[] = [];
    const states: { dirty: boolean; phase: string }[] = [];
    const queue = new SaveQueue(async (state) => { saved.push(state); await (saved.length === 1 ? a.promise : b.promise); }, (state) => states.push(state), 0);
    const state = { value: "first" };
    queue.enqueue(state, true);
    state.value = "second";
    queue.enqueue(state, true);
    state.value = "not yet requested";
    expect(saved).toEqual([{ value: "first" }]);
    a.resolve(); await tick();
    expect(saved).toEqual([{ value: "first" }, { value: "second" }]);
    expect(queue.status.dirty).toBe(true);
    b.resolve(); await queue.flush();
    expect(queue.status).toMatchObject({ dirty: false, phase: "idle" });
    expect(states.filter((s) => !s.dirty)).toHaveLength(1);
  });
  it("retains the failed snapshot and retries without reporting saved early", async () => {
    let writes = 0;
    const queue = new SaveQueue(async () => { if (++writes === 1) throw new Error("磁盘写入失败"); }, () => {}, 0);
    queue.enqueue({ value: 1 });
    await expect(queue.flush()).rejects.toThrow("磁盘写入失败");
    expect(queue.status).toMatchObject({ dirty: true, phase: "error", error: "磁盘写入失败" });
    await queue.retry();
    expect(writes).toBe(2);
    expect(queue.status).toMatchObject({ dirty: false, phase: "idle" });
  });
  it("aggregates React drafts and the upstream save queue independently", () => {
    const { bridge } = fixture();
    setWorkspaceDirty(bridge, "upstream", true);
    setWorkspaceDirty(bridge, "react", true);
    setWorkspaceDirty(bridge, "react", false);
    expect(hasWorkspaceDirty(bridge)).toBe(true);
    expect(bridge.setUnsavedChanges).toHaveBeenLastCalledWith(true);
    setWorkspaceDirty(bridge, "upstream", false);
    expect(bridge.setUnsavedChanges).toHaveBeenLastCalledWith(false);
  });
  it("discards a failed snapshot only when recovery explicitly requests it", async () => {
    const persist = vi.fn(async () => { throw new Error("Revision conflict"); });
    const queue = new SaveQueue(persist, () => {}, 0);
    queue.enqueue({ value: "local draft" });
    await expect(queue.flush()).rejects.toThrow("Revision conflict");
    expect(queue.status.dirty).toBe(true);
    expect(typeof queue.discard).toBe("function");
    queue.discard();
    await queue.flush();
    expect(queue.status).toMatchObject({ phase: "idle", dirty: false });
    expect(persist).toHaveBeenCalledTimes(1);
  });
});

describe("workstation native adapters", () => {
  it("routes managed images through the vision provider and delivers task text", async () => {
    const f = fixture();
    const upstream: any = { S: { settings: { ai: { mask: true, temp: 0.4 } } }, AIC: {} };
    const adapter = await installAIAdapter(upstream, f.bridge);
    const delta = vi.fn();
    const result = upstream.AIC.stream(upstream.AIC.visionMsgs("识别", ["classmemo://attachment/photo-1"]), delta);
    await tick();
    expect(f.bridge.readAttachmentDataUrl).toHaveBeenCalledWith("photo-1");
    expect(f.calls.find((c) => c.method === "ai.complete")?.params).toMatchObject({ providerId: "vision-1", capability: "vision", messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "data:image/png;base64,aGVsbG8=" } }, { type: "text", text: "识别" }] }] });
    f.emit({ type: "task.updated", task: { ...f.task, status: "completed", result: { text: "结果" } } });
    await expect(result).resolves.toBe("结果");
    expect(delta).toHaveBeenCalledWith("结果", "结果");
    adapter.dispose();
  });
  it("cancels the native task when the original AbortSignal stops", async () => {
    const f = fixture();
    const upstream: any = { S: { settings: { ai: {} } }, AIC: {} };
    const adapter = await installAIAdapter(upstream, f.bridge);
    const controller = new AbortController();
    const result = upstream.AIC.stream([{ role: "user", content: "你好" }], () => {}, controller.signal);
    const assertion = expect(result).rejects.toMatchObject({ abort: true });
    await tick(); controller.abort(); await assertion;
    expect(f.calls.some((c) => c.method === "tasks.cancel" && c.params?.id === "task-1")).toBe(true);
    adapter.dispose();
  });
  it("captures the original print document without creating a browser popup", async () => {
    const f = fixture();
    const proxy = createPrintProxy(f.bridge, () => {});
    proxy.document.write('<html><head><title>试卷</title></head><body><img src="classmemo://attachment/photo-1"><h1>试题</h1><script>window.print()</script></body></html>');
    await proxy.document.close();
    const result = vi.mocked(f.bridge.printDocument).mock.calls[0][0];
    expect(result.title).toBe("试卷");
    expect(result.html).toContain("data:image/png;base64,aGVsbG8=");
    expect(result.html).not.toContain("<script");
    expect(result.html).toContain("试题");
  });
});

describe('单条观察与工作台保存次序', () => {
  it('restores a failed edit to the open editor without leaving a later write pending', async () => {
    const state = {text:'新草稿'};
    const full = vi.fn(async () => {});
    const queue = new SaveQueue(full, () => {});
    await expect(queue.saveSingle(state,async () => {throw Error('写入失败');},() => {state.text='已保存正文';})).rejects.toThrow('写入失败');
    expect(state.text).toBe('已保存正文');
    expect(queue.status.dirty).toBe(false);
    await queue.flush();
    expect(full).not.toHaveBeenCalled();
  });

  it('persists a second overlapping change in the ordinary transaction', async () => {
    const first = pending<void>();
    const saved: unknown[] = [];
    const queue = new SaveQueue(async state => { saved.push(state); }, () => {});
    const state = {text:'已修改的观察', student:'旧名字'};
    const noRollback = () => { throw Error('应成功保存'); };
    const single = queue.saveSingle(state,() => first.promise,noRollback);
    state.student='新名字';
    queue.enqueue(state,true);
    first.resolve();
    await single;
    expect(saved).toEqual([{text:'已修改的观察',student:'新名字'}]);
    expect(queue.status.dirty).toBe(false);
  });
});
