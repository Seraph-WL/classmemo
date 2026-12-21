import { installScienceTools } from './science-tools';
import { installPublication } from './paper-publication';
import { installModelTools } from './model-tools';
import { installExamWorkflow } from './exam-workflow';
import { installPromptCopyProtection } from '../model-prompts';
import { installAssessmentExports } from './assessment-export';
import { installLessonLinks } from "./lesson-links";
import { installChapterFilters } from "./chapter-filters";
import { mountStudentGrowthTab } from "./student-growth";
import { mountTermManager } from "./term-manager";
import { groupSettings, groupSidebar, syncNavigation } from "./workflow-nav";
import { installProgressEditor } from './progress-editor';
import { installDialogBoundary, syncAccessibleLabels } from './dialog-boundary';
import './dialog-boundary.css';
import { classroomAgenda } from './class-agenda';
import { teacherAgenda, teacherPeriods, type DayPeriod, type TeacherAgenda } from './teacher-agenda';
import { installAttendance } from './attendance';
import { installParentEvidence } from './parent-evidence';
import { installClassroomGrades } from './classroom-grades';
import { installDatePicker } from '../components/date-picker';
import { nativeReadingPanes } from './pane-scroll';
import { workstationSidebar } from './sidebar';
import './pane-scroll.css';
import { enterWorkspace, installNotices, restoreReadingPosition } from "./interaction";
import { version as desktopVersion } from "../../package.json";
import type { DesktopBridge, ProviderProfile, Task, WorkbenchState } from "@classmemo/shared";
import { errorMessage } from "../api";
import type { Route } from "../app-context";
import { installWorkstationPagination } from "./pagination";
import { decorateWrongQuestions, installAssessmentTools } from "./assessment-tools";
import { installHomework } from "./homework";
import { installRosterImport } from "./roster-import";
import { installClassroom } from "./classroom";
import { installSeating } from "./seating";
import { installWelcome } from "./welcome";
import { installCharacterControls } from "./character-controls";
import { installBrand } from "./brand";
import { hasWorkspaceDirty, setWorkspaceDirty } from "./dirty";

// The pinned upstream is intentionally a classic script. Its existing globals
// stay intact; this boundary replaces persistence/native I/O before boot().
export type Upstream = Record<string, any>;
export interface SaveStatus {
  phase: "idle" | "pending" | "saving" | "error";
  dirty: boolean;
  revision: number;
  error?: string;
}
export interface ToolRequest extends Route { className?: string; studentName?: string; }
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

export class SaveQueue {
  status: SaveStatus = { phase: "idle", dirty: false, revision: 0 };
  private pending?: { revision: number; write: () => Promise<void>; rollback?: () => void };
  private running?: Promise<void>;
  private timer?: ReturnType<typeof setTimeout>;
  constructor(
    private readonly persist: (state: WorkbenchState) => Promise<void>,
    private readonly changed: (status: SaveStatus) => void,
    private readonly delay = 180,
  ) {}
  enqueue(state: WorkbenchState, immediately = false) {
    const captured = clone(state);
    this.schedule(() => this.persist(captured), immediately);
  }
  saveSingle(state: WorkbenchState, write: () => Promise<void>, rollback: () => void) {
    // A newer full snapshot can include prior unsaved edits. Never replace those
    // with a single-entity operation when two changes overlap or a save failed.
    if (this.status.dirty) this.enqueue(state, true);
    else this.schedule(write, true, rollback);
    return this.flush();
  }
  private schedule(write: () => Promise<void>, immediately: boolean, rollback?: () => void) {
    this.pending = { revision: this.status.revision + 1, write, rollback };
    this.update({ phase: this.running ? "saving" : "pending", dirty: true, revision: this.pending.revision, error: undefined });
    clearTimeout(this.timer);
    if (immediately) void this.flush().catch(() => {});
    else this.timer = setTimeout(() => { void this.flush().catch(() => {}); }, this.delay);
  }
  private update(next: SaveStatus) { this.status = next; this.changed(next); }
  async flush(): Promise<void> {
    clearTimeout(this.timer);
    if (this.running) return this.running;
    if (!this.pending) return;
    // Assignment happens before the async loop executes, including a synchronous
    // repository failure, so a failed attempt never leaves a stale running flag.
    const work = async () => {
      while (this.pending) {
        const item = this.pending;
        this.pending = undefined;
        this.update({ ...this.status, phase: "saving", error: undefined });
        try { await item.write(); }
        catch (error) {
          if (!this.pending && item.rollback) {
            // The editor holds the draft. Restore the timeline so cancelling a
            // failed edit cannot cause a later, unrelated save to persist it.
            item.rollback();
            this.update({ ...this.status, phase: "idle", dirty: false, error: undefined });
            throw error;
          }
          if (!this.pending) this.pending = item;
          this.update({ ...this.status, phase: "error", dirty: true, error: errorMessage(error) });
          throw error;
        }
      }
      this.update({ ...this.status, phase: "idle", dirty: false, error: undefined });
    };
    this.running = work();
    try { await this.running; } finally { this.running = undefined; }
  }
  retry() { return this.flush(); }
  discard() {
    if (this.running) throw new Error("正在保存，请稍后再载入。");
    clearTimeout(this.timer); this.pending = undefined;
    this.update({ phase: "idle", dirty: false, revision: this.status.revision + 1 });
  }
  dispose() { clearTimeout(this.timer); }
}

type ChatMessage = { role: "user" | "assistant" | "system"; content: string | Record<string, any>[] };
type AIOptions = { deepThinking?: boolean; signal?: AbortSignal | null; capability?: "text" | "vision"; providerId?: string; maxTokens?: number; temperature?: number };
const visionModel = "__classmemo_vision__";
function aiError(message: string, abort = false) {
  return Object.assign(new Error(message), { isAI: true, ...(/^\[AI_/.test(message) ? { status: 400 } : {}), ...(abort ? { abort: true, name: "AbortError" } : {}) });
}
function managedAttachmentId(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "classmemo:" && parsed.hostname === "attachment") return decodeURIComponent(parsed.pathname.slice(1));
  } catch { /* A data URL is accepted below; other URLs are refused. */ }
  return undefined;
}
async function portableImage(bridge: DesktopBridge, url: string) {
  const id = managedAttachmentId(url);
  if (id) return bridge.readAttachmentDataUrl(id);
  if (/^data:image\/(?:png|jpe?g|gif|webp);base64,/i.test(url)) return url;
  throw aiError("这张图片还没有导入本地附件，请重新选择图片。");
}
export async function installAIAdapter(upstream: Upstream, bridge: DesktopBridge, flush?: () => Promise<void>, deep?: () => boolean) {
  let providers: ProviderProfile[] = [];
  const active = new Set<AbortController>();
  const refresh = async () => { providers = await bridge.request<ProviderProfile[]>("providers.list"); };
  const choose = (capability: "text" | "vision", id?: string) => {
    const candidates = providers.filter((p) => p.enabled && p.capabilities.includes(capability));
    return id ? candidates.find((p) => p.id === id) : candidates.find((p) => p.defaults?.includes(capability)) || candidates[0];
  };
  await refresh();
  const complete = async (input: ChatMessage[], options: AIOptions = {}): Promise<string> => {
    const controller = new AbortController();
    active.add(controller);
    const abort = () => controller.abort();
    options.signal?.addEventListener("abort", abort, { once: true });
    if (options.signal?.aborted) abort();
    let unsubscribe: (() => void) | undefined;
    let poll: ReturnType<typeof setInterval> | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let taskId = "";
    try {
      if (controller.signal.aborted) throw aiError("已停止生成", true);
      if (input.length > 64) throw Object.assign(aiError("这段对话超过 64 条消息，请新建对话或减少本次内容。"), { status: 400 });
      await refresh();
      const messages: ChatMessage[] = [];
      let vision = options.capability === "vision";
      for (const message of input) {
        if (typeof message.content === "string") { messages.push({ role: message.role, content: message.content }); continue; }
        const content: Record<string, any>[] = [];
        for (const part of message.content) {
          if (part.type === "text") content.push({ type: "text", text: String(part.text || "") });
          else if (part.type === "image_url") {
            vision = true;
            content.push({ type: "image_url", image_url: { url: await portableImage(bridge, String(part.image_url?.url || "")) } });
          } else if (part.type === "image" && part.source?.type === "base64") {
            vision = true;
            content.push({ type: "image_url", image_url: { url: await portableImage(bridge, `data:${part.source.media_type};base64,${part.source.data}`) } });
          } else throw aiError("这条消息包含暂不支持的内容类型。");
        }
        messages.push({ role: message.role, content });
      }
      let textBytes = 0, imageBytes = 0, imageCount = 0;
      for (const message of messages) {
        if (typeof message.content === "string") textBytes += new TextEncoder().encode(message.content).length;
        else for (const part of message.content) {
          if (part.type === "text") textBytes += new TextEncoder().encode(part.text).length;
          if (part.type === "image_url") {
            imageCount++;
            const encoded = String(part.image_url.url).split(",")[1] || "";
            imageBytes += Math.floor(encoded.length * 3 / 4) - (encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0);
          }
        }
      }
      if (textBytes > 240_000) throw Object.assign(aiError("本次上下文太长，请减少对话历史或拆分教学材料后重试。"), { status: 400 });
      if (imageCount > 4 || imageBytes > 4 * 1024 * 1024) throw Object.assign(aiError("一次最多处理 4 张图片，图片内容合计不超过 4 MiB。请减少图片或压缩后重试。"), { status: 400 });
      if (controller.signal.aborted) throw aiError("已停止生成", true);
      const capability = vision ? "vision" : "text";
      const provider = choose(capability, options.providerId);
      if (!provider) throw aiError(`请先在「设置 → 模型与语音」启用${vision ? "视觉识别" : "文本理解"}模型。`);
      const seen = new Map<string, Task>();
      let settle: ((task: Task) => void) | undefined;
      unsubscribe = bridge.subscribe((event) => {
        if (event.type === "task.updated" && event.task) {
          seen.set(event.task.id, event.task);
          if (event.task.id === taskId) settle?.(event.task);
        }
      });
      await flush?.();
      const task = await bridge.request<Task>("ai.complete", {
        providerId: provider.id, capability, messages,
        ...(options.deepThinking !== undefined && !vision ? {deepThinking:options.deepThinking} : {}),
        temperature: options.temperature ?? upstream.S?.settings?.ai?.temp ?? 0.7,
        ...(options.maxTokens ? { maxTokens: Math.min(16384, Math.max(1, options.maxTokens)) } : {}),
      });
      taskId = task.id;
      if (controller.signal.aborted) {
        await bridge.request("tasks.cancel", { id: taskId }).catch(() => {});
        throw aiError("已停止生成", true);
      }
      return await new Promise<string>((resolve, reject) => {
        const cancel = () => {
          void bridge.request("tasks.cancel", { id: taskId }).catch(() => {});
          reject(aiError("已停止生成", true));
        };
        controller.signal.addEventListener("abort", cancel, { once: true });
        settle = (value) => {
          if (value.status === "completed") {
            const result = value.result as { text?: unknown } | undefined;
            if (typeof result?.text !== "string") reject(aiError("模型任务没有返回文本结果。"));
            else resolve(result.text);
          } else if (value.status === "failed") reject(aiError(value.error || value.message || "模型任务失败，请检查模型设置。"));
          else if (value.status === "cancelled") reject(aiError("已停止生成", true));
        };
        settle(seen.get(taskId) || task);
        poll = setInterval(() => {
          void bridge.request<Task[]>("tasks.list").then((tasks) => {
            const current = tasks.find((t) => t.id === taskId); if (current) settle?.(current);
          }).catch(() => {});
        }, 1500);
        timeout = setTimeout(() => {
          void bridge.request("tasks.cancel", { id: taskId }).catch(() => {});
          reject(aiError("模型处理超时，任务已停止。可以稍后重试。"));
        }, 300_000);
      });
    } finally {
      options.signal?.removeEventListener("abort", abort);
      unsubscribe?.(); clearInterval(poll); clearTimeout(timeout); active.delete(controller);
    }
  };
  Object.assign(upstream.AIC, {
    ready: () => !!(choose("text") || choose("vision")),
    isClaude: () => false,
    label: () => { const p = choose("text") || choose("vision"); return p ? `${p.name}${p.model ? ` · ${p.model}` : ""}` : "尚未配置模型"; },
    vmodel: () => visionModel,
    visionMsgs: (text: string, urls: string[]) => [{ role: "user", content: [...urls.map((url) => ({ type: "image_url", image_url: { url } })), { type: "text", text }] }],
    complete,
    abort: () => active.forEach((c) => c.abort()),
    stream: async (messages: ChatMessage[], onDelta?: (delta: string, full: string) => void, signal?: AbortSignal, maxTokens?: number, model?: string, temperature?: number, info?: Record<string, unknown>) => {
      const text = await complete(messages, { signal, maxTokens, temperature, capability: model === visionModel ? "vision" : undefined,
        deepThinking: !info && upstream.UI?.page === "ai" ? deep?.() ?? false : undefined });
      if (info) info.finish = "stop";
      onDelta?.(text, text);
      return text;
    },
  });
  const restorePromptCopy = installPromptCopyProtection(upstream, bridge);
  return { refresh, dispose: () => { restorePromptCopy(); active.forEach((c) => c.abort()); } };
}

export function createPrintProxy(bridge: DesktopBridge, onError: (message: string) => void) {
  let source = "";
  let sent: Promise<void> | undefined;
  const print = () => {
    if (sent) return sent;
    sent = (async () => {
      const document = new DOMParser().parseFromString(source, "text/html");
      document.querySelectorAll("script").forEach((node) => node.remove());
      for (const image of document.querySelectorAll<HTMLImageElement>("img[src]")) {
        const id = managedAttachmentId(image.getAttribute("src") || "");
        if (id) image.src = await bridge.readAttachmentDataUrl(id);
      }
      await bridge.printDocument({ html: `<!doctype html>\n${document.documentElement.outerHTML}`, title: document.title || "教师工作台", format: "print" });
    })().catch((error) => { onError(errorMessage(error)); });
    return sent;
  };
  return {
    document: {
      write: (...parts: string[]) => { source += parts.join(""); },
      writeln: (...parts: string[]) => { source += `${parts.join("")}\n`; },
      open: () => { source = ""; sent = undefined; },
      close: print,
    },
    print, focus: () => {}, close: () => {}, closed: false,
  };
}

export type MainPage = "class" | "students" | "qpaper" | "scores" | "timetable" | "settings" | "qbank";
export type { DayPeriod } from "./teacher-agenda";
export interface WorkstationRuntime {
  currentTopic: (classId:string) => {id:string;name:string} | undefined;
  daySchedule: (date: string) => DayPeriod[];
  todayAgenda: (now: Date) => TeacherAgenda;
  gradedQuestions: (assessmentId: string) => Record<string, string[]>;
  returnTo: (page?: MainPage, classId?: string, section?: string) => Promise<void>;
  flush: () => Promise<void>;
  context: () => { classId?: string; studentId?: string; className?: string; studentName?: string };
  refresh: () => Promise<void>;
  dispose: () => void;
  status: () => SaveStatus;
}

export async function mountWorkstation(bridge: DesktopBridge, showTools: (request: ToolRequest) => void, upstream: Upstream = window as unknown as Upstream): Promise<WorkstationRuntime> {
  const { WorkstationRepository } = await import("./repository");
  const repository = new WorkstationRepository(bridge, (key, original, url) => {
    // The teacher may have replaced or removed this image while it was importing.
    if (upstream.S?.qimg?.[key] === original) upstream.S.qimg[key] = url;
  });
  let initial = await repository.load(upstream.defaultState());
  let disposed = false;
  let externalPending = false;
  let externalDeferred = false;
  let notifyOnDelay = false;
  let externalGeneration = 0;
  let activeRefresh: Promise<void> | undefined;
  let externalTimer: ReturnType<typeof setTimeout> | undefined;
  let scrollIdleAt = 0;
  let persistStatus: SaveStatus = { phase: "idle", dirty: false, revision: 0 };
  const dirtySource = Symbol("upstream-write"), editSource = Symbol("upstream-form");
  const drafts = new Set<HTMLElement>();
  const oldOpen = window.open;
  let ai: Awaited<ReturnType<typeof installAIAdapter>> | undefined;
  const statusNode = document.createElement("div");
  statusNode.id = "classmemo-save-status";
  statusNode.className = "classmemo-save-status";
  statusNode.setAttribute("role", "status");
  statusNode.setAttribute("aria-live", "polite");
  const renderStatus = () => {
    const status = persistStatus;
    const label = status.phase === "error" ? `保存失败：${status.error}。修改仍保留在当前窗口。`
      : status.dirty ? "正在保存到本地…" : externalDeferred ? "有新数据，结束当前编辑后更新" : "已保存到本地";
    statusNode.replaceChildren();
    statusNode.title = label;
    statusNode.dataset.state = status.phase;
    statusNode.dataset.external = String(externalDeferred);
    const text = document.createElement("span"); text.textContent = label; statusNode.append(text);
    if (status.phase === "error") {
      document.body.append(statusNode);
      const retry = document.createElement("button"); retry.textContent = "重试保存"; retry.type = "button";
      retry.onclick = () => { void queue.retry().catch(() => {}); }; statusNode.append(retry);
      const rescue = document.createElement("button"); rescue.textContent = "导出未保存副本"; rescue.type = "button";
      rescue.title = "保留本窗口的教学数据以便人工核对，无法用于完整备份恢复。";
      rescue.onclick = () => { void exportUnsavedChanges(); }; statusNode.append(rescue);
      const reload = document.createElement("button"); reload.textContent = "载入已保存版本"; reload.type = "button";
      reload.onclick = () => {
        if (document.querySelector("#modalHost .modal")) { upstream.UI.toast("请先完成或关闭当前编辑窗口，再选择载入已保存版本。", 5000); return; }
        upstream.UI.confirm("载入已保存版本？", "这会放弃本窗口未保存的修改，并从本机数据库重新载入。可先取消，选择「导出未保存副本」保留内容供人工核对。", "放弃修改并载入", () => {
          queue.discard(); drafts.clear(); setWorkspaceDirty(bridge, editSource, false);
          window.location.reload();
        }, true);
      };
      statusNode.append(reload);
    } else {
      document.querySelector("#app .side-foot")?.append(statusNode);
    }
  };
  const queue = new SaveQueue((state) => repository.save(state), (status) => {
    persistStatus = status;
    setWorkspaceDirty(bridge, dirtySource, status.dirty);
    renderStatus();
    if (!status.dirty && externalPending) scheduleRefresh();
  });
  let studentDrawer: { sid: string; tab?: string } | undefined;
  const context = () => {
    const sid: string | undefined = upstream.UI.drawerSid || undefined;
    const current = upstream.curCls?.();
    const cls = sid && !current?.students?.some((st: { id: string }) => st.id === sid) ? upstream.clsOfStu?.(sid) : current;
    return {
      classId: repository.entityId("class", cls?.id || upstream.S?.settings?.cur),
      studentId: repository.entityId("student", sid), className: cls?.name,
      studentName: sid ? upstream.stuById?.(sid)?.name : undefined,
    };
  };
  const openTools = (request: ToolRequest) => {
    if (document.querySelector("#modalHost .cm-modal")) upstream.UI.closeModal();
    showTools(request);
  };
  const open = (page: Route["page"], action?: string, id?: string, classId?: string) => {
    const selected = context();
    if (classId) selected.classId = repository.entityId("class", classId);
    const kind = page === "papers" ? "paper" : page === "assessments" ? "assessment" : "student";
    openTools({ ...selected, page, action, id: repository.entityId(kind, id) });
  };
  const loadImages = () => {
    if (upstream.S) upstream.S.qimg ||= {};
    upstream.IMG.cache = upstream.S?.qimg || {};
    upstream.IMG.loaded = true; upstream.IMG.ok = true; upstream.IMG.db = null;
    return Promise.resolve();
  };
  Object.assign(upstream.IMG, {
    load: loadImages,
    put: (id: string, data: string) => {
      upstream.S.qimg ||= {}; upstream.S.qimg[id] = data; upstream.IMG.cache = upstream.S.qimg; upstream.save();
    },
    del: (id: string) => {
      if (upstream.S?.qimg) delete upstream.S.qimg[id];
      delete upstream.IMG.cache[id]; upstream.save();
    },
    gc: () => {
      const used = upstream.IMG.used();
      Object.keys(upstream.S?.qimg || {}).forEach((id) => { if (!used[id]) delete upstream.S.qimg[id]; });
      upstream.IMG.cache = upstream.S?.qimg || {}; upstream.save();
    },
  });
  upstream.load = () => initial;
  upstream.save = (now?: boolean) => {
    if (!upstream.S) return;
    upstream.reindex();
    // Only native provider profiles may store credentials.
    sanitizeAISettings(upstream.S);
    upstream.S.qimg ||= {}; upstream.IMG.cache = upstream.S.qimg;
    queue.enqueue(upstream.S, !!now);
  };
  sanitizeAISettings(initial);
  // boot() resets to defaultState for a genuinely empty workspace; choosing
  // the blank onboarding mode keeps sample data opt-in.
  if (upstream.Welcome) upstream.Welcome.mode = "blank";
  upstream.S = initial;
  const modelTools = installModelTools(upstream, bridge);
  ai = await installAIAdapter(upstream, bridge, () => queue.flush(), modelTools.deep);
  if (upstream.UI.chg) upstream.UI.chg["ai-mask"] = (el: HTMLInputElement) => {
    upstream.S.settings.ai.mask = el.checked;
    upstream.save(true);
  };
  window.open = ((url?: string | URL) => {
    if (url && String(url) !== "about:blank") return null;
    return createPrintProxy(bridge, (message) => upstream.UI.toast(message, 6000)) as unknown as Window;
  }) as typeof window.open;
  const originalDefault = upstream.defaultState;
  upstream.defaultState = () => { const state = originalDefault(); sanitizeAISettings(state); return state; };
  // Editing questions, assembling papers and grading create fresh objects.
  // Keep the extra SQLite fields, including review provenance.
  for (const key of ["normQ", "normPaper", "normMark"]) {
    const normalize = upstream[key];
    if (typeof normalize !== "function") continue;
    upstream[key] = (raw: Record<string, any>) => {
      const source = raw && typeof raw === "object" ? raw : {};
      const normalized = normalize(raw);
      const result = { ...source, ...normalized };
      for (const part of ["pub", "imp"]) if (normalized[part]) result[part] = { ...source[part], ...normalized[part] };
      if (key === "normMark") result.rows = Object.fromEntries(Object.entries(normalized.rows || {}).map(([sid, row]) => [sid, { ...(source.rows?.[sid] || {}), ...(row as Record<string, unknown>) }]));
      return result;
    };
  }
  // A delayed bank search otherwise navigates back after the teacher has already opened a paper.
  const restoreLessonLinks = installLessonLinks(upstream,repository,openTools);
  const restoreProgressEditor = installProgressEditor(upstream);
  const restoreDialogBoundary = installDialogBoundary(upstream.UI);
  const restoreNotices = installNotices(upstream.UI);
  const panes = nativeReadingPanes(upstream);
  const positions = new Map<string, number>();
  let visiblePage = '';
  let cancelRestore = () => {};
  const navigate = upstream.UI.go;
  upstream.UI.go = function (page: string, ...options: unknown[]) {
    cancelRestore(); panes.remember();
    const location = options[0] as { sec?: string; id?: string } | undefined;
    const key = JSON.stringify([page, upstream.S?.settings?.cur, location?.sec, location?.id]);
    const previous = document.querySelector<HTMLElement>("#main > .page");
    if (previous && visiblePage) {
      if (positions.size >= 80) positions.delete(positions.keys().next().value!);
      positions.set(visiblePage, previous.scrollTop);
    }
    visiblePage = key;
    const changedPage = page !== upstream.UI.page;
    if (changedPage && (upstream.UI.page === "scores" || upstream.UI.page === "qmark")) exams?.leave(upstream.UI.page);
    if (changedPage) {
      if (upstream.UI.page === "qbank") clearTimeout(upstream.QB?.t);
      if (upstream.UI.page === "qpaper") clearTimeout(upstream.QP?.t);
    }
    const result = navigate.call(this, page, ...options);
    syncNavigation(page);
    syncAccessibleLabels(document.getElementById("main"));
    panes.refresh();
    const viewport = document.querySelector<HTMLElement>("#main > .page");
    if (viewport && positions.has(key)) cancelRestore = restoreReadingPosition(viewport, positions.get(key)!);
    if (changedPage) enterWorkspace(document.getElementById("main"));
    return result;
  };
  let updateVersion = '';
  let receivedUpdateEvent = false;
  function showUpdateVersion() {
    const foot = document.querySelector<HTMLElement>('#app .side-foot');
    if (!foot) return;
    let button = foot.querySelector<HTMLButtonElement>('.cm-sidebar-update');
    if (!updateVersion) { button?.remove(); return; }
    if (!button) {
      button = document.createElement('button');
      button.type = 'button';
      button.className = 'cm-sidebar-update';
      button.dataset.act = 'go'; button.dataset.page = 'settings'; button.dataset.sec = 'update';
      button.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3m-5 5 5-5 5 5M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/></svg><span>有新版本</span>';
      const nav = foot.querySelector(':scope > .nav');
      if (nav) nav.before(button); else foot.prepend(button);
    }
    button.title = '查看 ClassMemo ' + updateVersion + ' 更新';
    button.setAttribute('aria-label', button.title);
  }
  void bridge.updateDesktop?.('status').then(status => {
    if (receivedUpdateEvent || disposed) return;
    if ((status.phase === 'ready' || (status.preview && status.phase === 'available')) && status.version) {
      updateVersion = status.version; showUpdateVersion();
    }
  }).catch(() => {});
  const shell = upstream.UI.shell;
  const sidebar = workstationSidebar(dragging => {
    if (document.getElementById('app')?.hasAttribute('data-workspace-page')) return;
    upstream.UI.pages[upstream.UI.page]?.resize?.();
    if (!dragging) upstream.UI.drawCharts?.();
  });
  upstream.UI.shell = function () {
    panes.remember();
    const docked = document.querySelector<HTMLElement>("#app > #classmemo-tools");
    if (docked) document.body.append(docked);
    shell.apply(this, arguments);
    if (docked) document.getElementById("app")?.append(docked);
    const nav = document.querySelector("#app .side > .nav");
    if (nav) {
      const additions = [
        ["cm-today", "今日工作台", "class", '<path d="M3 17h18M6 20h12M7 14a5 5 0 1 1 10 0M12 2v3M3 10l3 1m15-1-3 1M5 5l2 2m12-2-2 2"/>'],
        ["cm-records", "课堂记录", "timetable", '<path d="M12 5H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6M16 4l4 4m-8 5-2 1 1-4 7-7a2 2 0 0 1 3 3l-7 7z"/>'],
        ["cm-todos", "待办与跟进", "scores", '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="m7 12 3 3 7-7"/>'],
        ["cm-resources", "科目资源", "students", '<path d="M3 4v16h4V4zm7 0v16h4V4zm6 2 4-1 3 14-4 1z"/>'],
      ];
      for (const [action, label, before, drawing] of additions) {
        const link = document.createElement("a"); link.href = "#"; link.dataset.act = action;
        link.innerHTML = `<span class="ico"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${drawing}</svg></span><span class="t"></span>`;
        link.querySelector(".t")!.textContent = label;
        nav.insertBefore(link, nav.querySelector(`[data-page="${before}"]`));
      }
    }
    const foot = document.querySelector("#app .side-foot");
    showUpdateVersion();
    if (foot && nav) {
      const scroll = document.createElement("div"); scroll.className = "cm-side-scroll";
      nav.before(scroll);
      for (const element of [nav, document.querySelector(".side > .nav-label"), document.getElementById("recentChats")]) {
        if (element) scroll.append(element);
      }
      const demo = foot.querySelector(".side-demo");
      const switchDemo = demo?.querySelector("button");
      if (switchDemo) { switchDemo.textContent = "示例班级 · 开始录入"; demo?.replaceChildren(switchDemo); }
      const search = document.querySelector("#app .side .search");
      if (search) {
        const trigger = document.createElement("button"); trigger.type = "button"; trigger.className = "cm-search-key";
        trigger.dataset.act = "cm-search"; trigger.setAttribute("aria-label", "搜索工作空间"); trigger.title = "搜索工作空间";
        trigger.setAttribute("aria-haspopup", "dialog"); trigger.setAttribute("aria-expanded", "false");
        const icon = search.querySelector("svg");
        if (icon) { icon.setAttribute("aria-hidden", "true"); trigger.append(icon); }
        const label = document.createElement("span"); label.textContent = "搜索";
        const hint = document.createElement("kbd"); hint.textContent = bridge.platform === "darwin" ? "⌘K" : "Ctrl K";
        trigger.append(label, hint); search.replaceChildren(trigger);
      }
      const tasks = document.createElement("button"); tasks.className = "cm-utility";
      tasks.type = "button"; tasks.dataset.act = "cm-tasks"; tasks.title = "后台任务"; tasks.setAttribute("aria-label", tasks.title);
      tasks.innerHTML = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 6 1.5 1.5L7 4m3 2h11M3 13l1.5 1.5L7 11m3 2h11M4 20h2m4 0h11"/></svg>';
      foot.querySelector("nav")?.append(tasks);
    }
    document.getElementById("fsBtn")?.remove();
    if (nav) groupSidebar(nav);
    document.querySelectorAll<HTMLElement>("#app .side .nav a, #app .nav-gh").forEach(link => {
      const label = link.querySelector(".t")?.textContent;
      if (label) { link.title = label; link.setAttribute("aria-label", label); }
    });
    sidebar.mount();
    syncNavigation(upstream.UI.page);
    renderStatus();
  };
  upstream.UI.act["cm-records"] = () => openTools({ page:"records", classId:"" });
  upstream.UI.act["cm-record-new"] = () => open("records", "new");
  upstream.UI.act["cm-today"] = () => open("today");
  upstream.UI.act["cm-record-audio"] = () => open("records", "record");
  const classroom = upstream.UI.pages.class;
  const renderClassroom = classroom.render;
  classroom.render = function (main: HTMLElement) {
    renderClassroom.call(this, main);
    const toolbar = main.querySelector(".class-page .top-tools");
    if (!toolbar) return;
    const record = document.createElement("button");
    record.type = "button";
    record.className = "btn btn-light";
    record.dataset.act = "cm-record-audio";
    record.title = "开始课堂录音";
    record.textContent = "录音";
    toolbar.prepend(record);
  };
  upstream.UI.act["cm-todos"] = () => open("todos");
  // The rail keeps its quick entry and checkboxes. Its full list opens the
  // same manager as the sidebar, including personal tasks without a class.
  const agenda = classroomAgenda(upstream);
  const renderRail = upstream.Cls?.renderRail;
  if (renderRail) upstream.Cls.renderRail = function (element?: HTMLElement) {
    renderRail.call(this, element);
    const rail = element || document.getElementById("rail");
    if (!rail || upstream.UI.page !== "class") return;
    agenda.update(rail);
    const currentClass = upstream.S.settings.cur;
    const otherClassTodos = new Set(upstream.S.todos.filter((todo: Upstream) => todo.cid && todo.cid !== currentClass).map((todo: Upstream) => todo.id));
    rail?.querySelectorAll<HTMLInputElement>('.todo [data-chg="todo-done"]').forEach(input => {
      if (otherClassTodos.has(input.dataset.id)) input.closest(".todo")?.remove();
    });
    const heading = rail?.querySelector("#todoNew")?.closest(".rail-sec")?.querySelector(".rail-k");
    if (!heading || heading.querySelector('[data-act="cm-todos"]')) return;
    const manage = document.createElement("button");
    manage.type = "button";
    manage.dataset.act = "cm-todos";
    manage.textContent = "查看全部待办";
    heading.append(manage);
  };
  function addTool(parent: Element, action: string, label: string) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn btn-light btn-sm";
    button.dataset.act = action;
    button.textContent = label;
    parent.append(button);
  }
  // Use the existing import dialog and current paper's print menu.
  upstream.UI.cmImportQuestion = (question: { stem: string; opts: string[] }) => {
    const stem = upstream.qStemHTML(question);
    const fullStem = '<div class="qi-stem">' + stem + '</div>';
    const short = question.stem.length <= 70;
    if (!question.opts.length && short) return fullStem;
    const preview = short ? stem : upstream.esc(upstream.qShort(question, 70));
    return '<details class="cm-import-question"><summary title="展开或收起完整题目"><span>' + preview + '</span><span>收起题目</span></summary>' +
      fullStem + upstream.qOptsHTML(question) + '</details>';
  };
  const renderImport = upstream.renderQI;
  if (renderImport) upstream.renderQI = function () {
    renderImport.apply(this, arguments);
    const source = upstream.QI;
    const drop = document.querySelector("#qiBody #qiDrop");
    if (drop && source.tab === "file" && !source.text && !source.list.length && !source.busy && !source.files.length && !source.run) {
      const actions = document.createElement("div");
      actions.className = "cm-import-formats";
      addTool(actions, "cm-review", "识题与校对");
      addTool(actions, "cm-bank-import", "导入已有题库");
      drop.after(actions);
    }
  };
  upstream.UI.act["cm-bank-import"] = () => { upstream.UI.closeModal(); open("questions", "bank-import"); };
  upstream.UI.act["cm-review"] = () => { upstream.UI.closeModal(); open("questions"); };
  const printMenu = upstream.UI.act["qp-print-menu"];
  if (printMenu) upstream.UI.act["qp-print-menu"] = function (button: HTMLElement) {
    printMenu.call(this, button);
    const menu = document.querySelector('[data-act="qp-print"]')?.parentElement;
    if (!menu) return;
    const title = menu.previousElementSibling;
    if (title?.classList.contains("pop-title")) title.textContent = "打印与导出";
    const item = document.createElement("button");
    item.type = "button";
    item.dataset.act = "cm-export";
    item.innerHTML = `${upstream.ICON?.down || ""}预览与导出`;
    menu.append(item);
  };
  upstream.UI.act["cm-resources"] = () => open("resources");
  upstream.UI.act["cm-courseware"] = () => openTools({ page:"courseware", action:"library", classId:"" });
  upstream.UI.act["cm-lessons"] = () => openTools({page:"lessons", classId:""});
  upstream.UI.act["cm-export"] = () => {
    const paper = upstream.curPaper(false);
    upstream.UI.closePop();
    if (paper) { upstream.save(true); open("papers", "preview", paper.id); }
  };
  upstream.UI.act["cm-exam-range"] = () => openTools({ classId:repository.entityId("class",upstream.Sc.cid), page: "resources", action:"exam-range", id:repository.entityId("assessment",upstream.Sc.exam) });
  upstream.UI.act["cm-share-observation"] = async (el: HTMLElement) => {
    try {
      // A newly saved classroom record can still be in the debounce queue.
      await queue.flush();
      const id = repository.entityId("event", el.dataset.id);
      if (id) showTools({ page: "today", action: "share-observation", id });
    } catch (error) { upstream.UI.toast(errorMessage(error), 5000); }
  };
  upstream.UI.act["cm-data"] = () => open("settings", "data");
  const wrongPage = upstream.UI.pages.qwrong;
  if (wrongPage) {
    const render = wrongPage.render;
    wrongPage.render = function (main: HTMLElement, options?: { sec?: string }) {
      render.call(this, main, options);
      const header = main.querySelector(".page-head");
      if (!header) return;
      decorateWrongQuestions(upstream, main);
      const filters = main.querySelector(".filterbar") ? upstream.QW : {};
      const since = filters.range ? upstream.qwSince() : "";
      const student = filters.tab === "stu" ? filters.sid : options?.sec;
      const reported = new Set<string>();
      for (const row of upstream.qwStats().stus) {
        for (const wrong of row.wrong) reported.add(JSON.stringify([row.sid, wrong.p.id, wrong.i]));
      }
      const rows = repository.confirmedWrongQuestions().filter(row =>
        (!filters.cid || filters.cid === row.cid) && (!filters.pid || filters.pid === row.pid) &&
        (!student || student === row.sid) && row.date >= since && !reported.has(JSON.stringify([row.sid, row.pid, row.index])));
      if (!rows.length) return;
      const panel = document.createElement("section"); panel.className = "panel classmemo-wrong";
      const heading = document.createElement("h2"); heading.className = "panel-title";
      heading.textContent = "教师标记的错题"; panel.append(heading);
      for (const row of rows) {
        const link = document.createElement("button"); link.type = "button"; link.className = "mini-item";
        link.textContent = row.student + " · " + row.title + " · 第 " + (row.index + 1) + " 题　" + row.stem;
        link.onclick = () => openTools({ page: "assessments", action: "score-feedback", id: row.examId, studentId: row.studentId, classId: row.classId });
        panel.append(link);
      }
      header.after(panel);
    };
  }
  const originalStudent = upstream.openStudent;
  if (originalStudent) upstream.openStudent = function (sid: string, tab?: string) {
    const requested = tab || (upstream.UI.drawerSid === sid ? upstream.Stu.tab : undefined);
    originalStudent.apply(this, arguments);
    mountStudentGrowthTab(upstream, sid, requested, async () => {
      await queue.flush();
      return repository.entityId("student", sid);
    });
    const actions = document.querySelector("#drawerHost .dr-tools");
    if (actions && !actions.querySelector('[data-act="cm-record-new"]')) {
      const button = document.createElement("button"); button.type = "button"; button.className = "btn btn-sm btn-light";
      button.dataset.act = "cm-record-new"; button.dataset.sid = upstream.UI.drawerSid; button.textContent = "课堂记录"; button.title = "为这位同学新建课堂记录"; actions.prepend(button);
    }
  };
  const settingsMenu: string[][] = upstream.SET_SECS;
  if (settingsMenu) {
    const aiItem = settingsMenu.find(([id]) => id === "ai");
    if (aiItem) aiItem[1] = "模型与语音";
    settingsMenu.splice(settingsMenu.findIndex(([id]) => id === "data"), 0, ["sync", "多设备同步"], ["shortcuts", "快捷键"], ["reminders", "系统提醒"]);
    settingsMenu.splice(settingsMenu.findIndex(([id]) => id === "about"), 0, ["update", "桌面更新"]);
  }
  upstream.UI.act["cm-product-feedback"] = async () => {
    try { await bridge.openExternal("https://github.com/Seraph-WL/classmemo/issues"); }
    catch (error) { upstream.UI.toast(errorMessage(error)); }
  };
  const renderSettings = upstream.renderSetBody;
  function refreshMountedSettings() {
    if (upstream.UI.page !== "settings") return false;
    const target = document.getElementById("setBody");
    const slot = target?.querySelector<HTMLElement>(":scope > [data-desktop-settings]");
    const sec = upstream.SetP.sec;
    if (!target || !slot || slot.dataset.desktopSettings !== (sec === "ai" ? "providers" : sec)) return false;
    // The React panels subscribe to their own data. Keep their focus, feedback and pending operations.
    if (sec === "ai") {
      const mask = target.querySelector<HTMLInputElement>('[data-chg="ai-mask"]');
      const temperature = target.querySelector<HTMLInputElement>('[data-path="ai.temp"]');
      if (mask) mask.checked = upstream.S.settings.ai.mask !== false;
      if (temperature && document.activeElement !== temperature) temperature.value = String(upstream.S.settings.ai.temp ?? 0.7);
    }
    return true;
  }
  upstream.renderSetBody = () => {
    if (refreshMountedSettings()) {
      const existing = document.getElementById('setBody');
      if(existing) groupSettings(upstream.SetP.sec, existing);
      return;
    }
    renderSettings();
    const target = document.getElementById("setBody");
    if (!target) return;
    const sec = upstream.SetP.sec;
    const description = document.querySelector("#main .page-head .page-desc");
    if (description) description.textContent = "";
    if (["ai", "sync", "data", "update", "shortcuts", "reminders"].includes(sec)) {
      const slot = document.createElement("div");
      slot.dataset.desktopSettings = sec === "ai" ? "providers" : sec;
      if (sec === "data") target.prepend(slot); else target.replaceChildren(slot);
      if (sec === "ai") {
        const preferences = document.createElement("details");
        preferences.className = "panel set-sec cm-ai-preferences";
        preferences.innerHTML = '<summary>学生姓名保护与生成偏好</summary><label class="chk"><input type="checkbox" data-chg="ai-mask">发送文字前隐去学生姓名</label><p class="hint">根据学生名单替换姓名和别名。照片、音频和名单外的人名仍可能包含个人信息，请先核对。</p><label class="field">创造性（temperature）<input class="inp" type="number" data-inp="set" data-path="ai.temp" min="0" max="1.5" step="0.1"></label>';
        preferences.querySelector<HTMLInputElement>('[type="checkbox"]')!.checked = upstream.S.settings.ai.mask !== false;
        preferences.querySelector<HTMLInputElement>('[type="number"]')!.value = String(upstream.S.settings.ai.temp ?? 0.7);
        target.prepend(preferences);
      }
    }
    const classRoleHint = target.querySelector('[data-chg="set-hr"]')?.closest('.field')?.querySelector('.hint');
    if (classRoleHint) classRoleHint.textContent = '也可以在课堂左上角点当前班名，调整班主任身份。换班或取消都会保留原有记录。';
    const wallNote = target.querySelector('[data-path="hrNote"]')?.closest('.set-sec')?.querySelector('.panel-sub');
    if (wallNote) wallNote.textContent = '每行一条，点黑板上的「班级事项」可以查看留言和作业提醒。';
    if (sec === "view") target.querySelector('input[data-chg="set-anim"]')?.closest(".set-sec")?.remove();
    if (sec === "data") {
      const reset = target.querySelector('[data-act="wipe"]')?.closest(".panel");
      if (reset) {
        const advanced = document.createElement("details");
        advanced.className = "panel set-sec cm-reset-data";
        const heading = document.createElement("summary");
        heading.textContent = "重置工作台数据";
        reset.querySelector(".panel-title")?.remove();
        reset.replaceWith(advanced);
        advanced.append(heading, ...reset.childNodes);
      }
    }
    if (sec === "about") {
      const panel = document.createElement("section"); panel.className = "panel set-sec classmemo-about";
      panel.setAttribute("aria-labelledby", "classmemo-about-name");
      panel.innerHTML = upstream.brandMark() +
        '<div><h2 id="classmemo-about-name">ClassMemo</h2><p>桌面版 ' + desktopVersion + '</p></div>' +
        '<p class="cm-about-purpose">记录课堂观察，整理教学资料，跟进每个学生。</p><div class="cm-about-links">' +
        '<button type="button" class="btn btn-light btn-sm" data-act="go" data-page="settings" data-sec="update">软件更新</button>' +
        '<button type="button" class="btn btn-light btn-sm" data-act="cm-product-feedback">反馈问题</button></div>';
      target.replaceChildren(panel);
    }
    if (sec === 'terms') mountTermManager(target, upstream, queue, repository);
    groupSettings(sec, target);
    syncAccessibleLabels(target);
  };
  async function exportUnsavedChanges() {
    try {
      // A complete backup can only capture committed rows. Keep a separate
      // failure-only copy of edits that the teacher may otherwise lose.
      const createdAt = new Date().toISOString();
      const changes = await repository.exportState(upstream.S);
      const copy = { createdAt, note: "未保存的教学数据，仅供人工核对，无法用于完整备份恢复。", changes };
      upstream.downloadFile(`ClassMemo-未保存副本-${createdAt.replace(/[:.]/g, "-")}.json`, JSON.stringify(copy, null, 2), "application/json");
    } catch (error) { upstream.UI.toast(errorMessage(error), 6000); }
  }
  const cleanDrafts = () => {
    for (const node of drafts) if (!node.isConnected) drafts.delete(node);
    setWorkspaceDirty(bridge, editSource, drafts.size > 0);
  };
  const safeToRefresh = () => {
    cleanDrafts();
    const focus = document.activeElement;
    return !disposed && performance.now() >= scrollIdleAt && !queue.status.dirty && !hasWorkspaceDirty(bridge) &&
      // In a customizable native select, Chromium gives focus to the open option.
      !focus?.closest("input,textarea,select,[contenteditable=true]") &&
      !document.querySelector("[data-desktop-settings], [data-exam-feedback]")?.shadowRoot?.querySelector('[role="dialog"]') &&
      !document.querySelector('.cm-hw-copy-menu:popover-open, [data-class-picker-open], .cm-search-key[aria-expanded="true"], .cm-date-picker[popover], .cm-role-options[open], #modalHost .modal, #drawerHost .drawer, #welcome, #stage.picking, html[data-cm-resizing-sidebar]') &&
      !document.querySelector("#classmemo-tools[data-open=true]") &&
      !upstream.Cls?.down && !upstream.QM?.run && !upstream.AI?.busy;
  };
  async function refreshExternal() {
    if (activeRefresh) return activeRefresh;
    if (!externalPending || disposed) return;
    if (!safeToRefresh()) {
      if (notifyOnDelay && !queue.status.dirty) {
        externalDeferred = true;
        if (statusNode.dataset.external !== "true") renderStatus();
      }
      scheduleRefresh();
      return;
    }
    activeRefresh = reloadClassroom();
    try { await activeRefresh; }
    finally { activeRefresh = undefined; }
  }
  async function reloadClassroom() {
    const revision = queue.status.revision;
    const generation = externalGeneration;
    const accept = () => safeToRefresh() && revision === queue.status.revision && generation === externalGeneration;
    try {
      const loaded = await repository.load(upstream.defaultState(), accept);
      if (!accept()) return;
      sanitizeAISettings(loaded);
      initial = loaded; upstream.S = loaded; upstream.reindex(); await loadImages();
      externalPending = generation !== externalGeneration;
      if (!externalPending) externalDeferred = notifyOnDelay = false;
      const page = upstream.UI.page, options = upstream.UI.opts;
      const restoreSidebar = sidebar.rememberReadingState();
      const modeButton = document.querySelector<HTMLElement>('#dock button[data-act][data-mode]:focus');
      if (refreshMountedSettings()) upstream.UI.refreshSide();
      else { upstream.UI.shell(); upstream.UI.go(page, options); }
      restoreSidebar();
      if (modeButton && !modeButton.isConnected && document.activeElement === document.body) {
        const { act, mode } = modeButton.dataset;
        const sameMode = Array.from(document.querySelectorAll<HTMLButtonElement>('#dock button[data-act][data-mode]'))
          .find(el => el.dataset.act === act && el.dataset.mode === mode);
        sameMode?.focus({ preventScroll: true });
      }
    } catch (error) {
      // A newer database change can invalidate pagination during the read.
      if (generation === externalGeneration) throw error;
    } finally {
      renderStatus();
      if (externalPending && generation !== externalGeneration && safeToRefresh()) scheduleRefresh();
    }
  }
  function scheduleRefresh() {
    // A ticking classroom timer may mutate the DOM continuously. Keep the first
    // scheduled check so those updates cannot postpone incoming data forever.
    if (disposed || !externalPending || externalTimer !== undefined) return;
    externalTimer = setTimeout(() => {
      externalTimer = undefined;
      void refreshExternal().catch(error => upstream.UI.toast(`新数据暂时未载入：${errorMessage(error)}`, 6000));
    }, 350);
  }
  const scrolling = (event: Event) => {
    if (!(event.target instanceof Element) || !event.target.closest('#app')) return;
    // Keep the live scroll container mounted through trackpad momentum and
    // keyboard scrolling. Apply newer data as soon as the viewport settles.
    scrollIdleAt = performance.now() + 180;
    if (externalPending) scheduleRefresh();
  };
  // View-only selections live in the page controller. They survive refreshing workspace data.
  const viewChanges = new Set(['cm-chapter-filter','an-cmp','att-date','cls-hw','grade-exam','qb-kp','qb-sort','qm-ans-mode','qp-f','qp-fresh','qw-paper']);
  const changedInput = (event: Event) => {
    const element = event.target;
    if (!(element instanceof HTMLElement) || element.getRootNode() !== document ||
      element.closest("cm-workstation-pager, .cm-character-library .pagination, .cm-char-filters") || !element.matches("input,textarea,select,[contenteditable=true]") ||
      viewChanges.has(element.dataset.chg || '') ||
      element.matches('[type="search"], [type="file"], #gsearch, [data-inp$="-q"], [data-inp$="-search"], [data-inp$="-filter"]')) return;
    const revision = queue.status.revision;
    queueMicrotask(() => {
      if (revision === queue.status.revision && element.isConnected) drafts.add(element);
      else drafts.delete(element);
      cleanDrafts();
    });
  };
  document.addEventListener("input", changedInput, true);
  document.addEventListener("change", changedInput, true);
  document.addEventListener("focusout", scheduleRefresh);
  document.addEventListener("scroll", scrolling, { capture: true, passive: true });
  const mutations = new MutationObserver((records) => {
    cleanDrafts();
    if (records.some(r=>r.attributeName==="data-workspace-page")) syncNavigation(upstream.UI.page);
    for (const r of records) {
      if (r.addedNodes.length && r.target instanceof Element) {
        syncAccessibleLabels(r.target);
        modelTools.inserted(r.addedNodes);
      }
    }
    if (externalPending) scheduleRefresh();
  });
  for (const id of ["app", "modalHost", "drawerHost"]) {
    const node = document.getElementById(id); if (node) mutations.observe(node, { childList: true, subtree: true, attributeFilter: ["data-class-picker-open","data-workspace-page"] });
  }
  const beforeUnload = (event: BeforeUnloadEvent) => {
    cleanDrafts();
    if (hasWorkspaceDirty(bridge)) { event.preventDefault(); event.returnValue = ""; void queue.flush().catch(() => {}); }
  };
  window.addEventListener("beforeunload", beforeUnload);
  const unsubscribe = bridge.subscribe((event) => {
    if (event.type === "desktop.update-version" && typeof event.version === "string") { receivedUpdateEvent = true; updateVersion = event.version; showUpdateVersion(); }
    if (event.type === "entity.changed") {
      // The repository already applies its own committed batch. Reloading it here
      // replaces the active page, losing focus, open answers and scroll position.
      if (event.receivedChanges === 0 || (event.fromThisWindow && event.workstationWrite)) return;
      // React edits in this window need a silent refresh. Preserve any remote notice.
      notifyOnDelay ||= !event.fromThisWindow && !event.localTask;
      externalGeneration++; externalPending = true;
      if (notifyOnDelay && !queue.status.dirty && !safeToRefresh()) { externalDeferred = true; renderStatus(); }
      scheduleRefresh();
    }
    if (event.type === 'reminders.open') {
      if (hasWorkspaceDirty(bridge) || document.querySelector('#modalHost .modal, #drawerHost .drawer')) {
        upstream.UI.toast('已保留当前编辑。处理完后，可在待办或课表查看提醒。');
      } else if (event.kind === 'todos') {
        openTools({ page: 'todos', id: typeof event.id === 'string' ? event.id : undefined });
      } else if (event.kind === 'lessons') {
        if (typeof event.id === 'string') openTools({ page: 'lessons', id: event.id });
        else { upstream.TT.week = 0; upstream.TT.cell = null; upstream.TT.view = 'mine'; upstream.UI.go('timetable'); }
      }
    }
    if (event.type === "navigate" && typeof event.page === "string") {
      const pages: Route["page"][] = ["today", "classroom", "students", "records", "questions", "papers", "lessons", "assessments", "todos", "settings", "courseware", "resources"];
      if (pages.includes(event.page as Route["page"])) openTools({ ...(event.page === "records" && !event.action && !event.id ? {classId:""} : context()), page: event.page as Route["page"], id: typeof event.id === "string" ? event.id : undefined, action: typeof event.action === "string" ? event.action : undefined });
    }
    if (event.type === "fn.context" && typeof event.token === "string") {
      const selected = context();
      bridge.sendFnContext?.(event.token, selected.classId, selected.studentId);
    }
    if (event.type === "fn.notice" && typeof event.message === "string") upstream.UI.toast(event.message, 5000);
    if (event.type === "record-toggle") {
      void bridge.request<{ state: string }>("audio.status").then(async (audio) => {
        if (["recording", "interrupted"].includes(audio.state)) {
          const result = await bridge.request<{ recordId?: string; attachmentId?: string; warning?: string }>("audio.stop");
          if (result.warning) {
            upstream.UI.toast(result.warning, 6000);
            if (!result.attachmentId) return;
          }
          openTools({ ...context(), page: "records", id: result.recordId });
        } else open("records", "record");
      }).catch((error) => upstream.UI.toast(errorMessage(error), 6000));
    }
  });
  const restoreBrand = installBrand(upstream);
  const restoreCharacterControls = installCharacterControls(upstream);
  const restorePagination = installWorkstationPagination(upstream);
  const restoreAssessment = installAssessmentTools(upstream);
  const analysis = upstream.UI.pages.analysis;
  const renderAnalysis = analysis?.render;
  if (analysis) analysis.render = function (main: HTMLElement, options?: unknown) {
    renderAnalysis.call(this, main, options);
    installAssessmentExports(upstream, bridge, main);
  };
  const exams = analysis && upstream.UI.pages.qmark && upstream.Sc
    ? installExamWorkflow(upstream, repository, () => queue.flush()) : undefined;
  const restoreChapters = installChapterFilters(upstream, repository);
  const restorePublication = installPublication(upstream);
  const restoreScience = installScienceTools(upstream, bridge);
  const restoreHomework = installHomework(upstream, bridge, () => queue.flush());
  const restoreRosterImport = installRosterImport(upstream);
  const restoreClassroom = installClassroom(upstream, bridge, async (index, before, after) => {
    // Finish preceding roster edits before establishing this observation's version.
    await queue.flush();
    const state = upstream.S as WorkbenchState;
    if (state.records[index] !== before) throw new Error("这条观察已改变，请重新打开后再编辑。");
    const write = repository.observationTextUpdate(index, before, after);
    state.records[index] = after;
    if (write) return queue.saveSingle(state, write, () => {
      if (state.records[index] === after) state.records[index] = before;
    });
    queue.enqueue(state, true);
    return queue.flush();
  });
  const restoreAttendance = installAttendance(upstream);
  const restoreGrades = installClassroomGrades(upstream);
  const restoreParentEvidence = installParentEvidence(upstream);
  const disposeCalendar = installDatePicker(document);
  const restoreWelcome = installWelcome(upstream);
  const restoreSeating = installSeating(upstream);
  upstream.boot();
  renderStatus();
  async function refresh() {
    await ai?.refresh();
    externalGeneration++;
    externalPending = true;
    do { await refreshExternal(); } while (externalPending && safeToRefresh());
  }
  const daySchedule = (date: string) => teacherPeriods(upstream, date).map(p => ({
    ...p, classId: repository.entityId("class", p.classId),
  }));
  return {
    flush: () => queue.flush(), context, status: () => queue.status, refresh,
    currentTopic: classId => {
      const cid=repository.rawKey("class",classId);
      return cid ? upstream.progOf(cid)?.cur : undefined;
    },
    daySchedule, todayAgenda: now => teacherAgenda(upstream, now, daySchedule),
    gradedQuestions: (assessmentId) => {
      const eid = repository.rawKey("assessment", assessmentId);
      const pid = eid && upstream.examById(eid)?.paper;
      if (!pid) return {};
      const byStudent: Record<string, string[]> = Object.create(null);
      for (const student of upstream.qStats({ pid }).stus) {
        const sid = repository.entityId("student", student.sid);
        if (!sid) continue;
        byStudent[sid] = student.wrong.map(({ q }: { q: { id: string; qid?: string } }) => repository.entityId("question", q.qid || q.id));
      }
      return byStudent;
    },
    returnTo: async (page, classId, section) => {
      // Refresh read-only student drawers before restoring the selected tab.
      cleanDrafts();
      if (upstream.UI.drawerSid && !drafts.size && !document.querySelector("#modalHost .modal")) {
        studentDrawer = { sid: upstream.UI.drawerSid, tab: upstream.Stu?.tab };
        upstream.UI.closeDrawer();
      }
      await refresh();
      if (page) {
        const cid = classId && repository.rawKey("class", classId);
        const switching = cid && upstream.S.settings.cur !== cid && upstream.clsById?.(cid);
        if (page === "class" && switching) {
          upstream.switchCls(cid);
        } else {
          if (switching) {
            upstream.S.settings.cur = cid; upstream.save(); upstream.UI.shell();
          }
          if (page === "students" && cid) upstream.Stu.q = "";
          upstream.UI.go(page, section ? { sec: section } : page === "students" && cid ? { sec: cid } : undefined);
        }
        if (page === "class" && section === "daily" && upstream.Cls.mode !== "daily") {
          const teach = document.querySelector<HTMLElement>('#dock [data-act="cls-mode"][data-mode="daily"]');
          if (teach) upstream.UI.act["cls-mode"](teach);
        }
      } else if (studentDrawer && upstream.stuById?.(studentDrawer.sid)) {
        upstream.openStudent(studentDrawer.sid, studentDrawer.tab);
      }
      studentDrawer = undefined;
    },
    dispose: () => {
      if (renderRail) upstream.Cls.renderRail = renderRail;
      agenda.dispose();
      disposeCalendar();
      restoreRosterImport();
      exams?.dispose(); if (analysis) analysis.render = renderAnalysis; restoreLessonLinks(); restoreProgressEditor();
      disposed = true; cancelRestore(); panes.dispose(); sidebar.dispose(); restoreCharacterControls(); restoreNotices(); restoreSeating(); restoreParentEvidence(); restoreGrades(); restoreAttendance(); restoreWelcome(); restoreScience(); restorePublication(); restoreChapters(); restorePagination(); restoreAssessment(); restoreHomework(); restoreClassroom(); restoreDialogBoundary(); upstream.UI.go = navigate; restoreBrand(); clearTimeout(externalTimer); queue.dispose(); ai?.dispose(); modelTools.dispose(); unsubscribe(); mutations.disconnect();
      window.open = oldOpen; window.removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("input", changedInput, true); document.removeEventListener("change", changedInput, true); document.removeEventListener("focusout", scheduleRefresh);
      document.removeEventListener("scroll", scrolling, true);
      setWorkspaceDirty(bridge, dirtySource, false); setWorkspaceDirty(bridge, editSource, false);
    },
  };
}

function sanitizeAISettings(state: WorkbenchState) {
  if (!state.settings) return;
  const source = state.settings.ai || {};
  state.settings.ai = { mask: source.mask !== false, temp: typeof source.temp === "number" ? Math.max(0, Math.min(1.5, source.temp)) : 0.7, provider: "classmemo", model: "", vmodel: "", base: "", key: "" };
}
