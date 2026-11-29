import { Component, useEffect, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { ArrowLeft, ClipboardCheck, Search, X } from "lucide-react";
import { AppProvider, useApp, type Page } from "../app-context";
import { EntitySearchDialog, TaskDialog } from "../components/controls";
import { Button, IconButton, InlineError } from "../components/ui";
import { TodayPage } from "../pages/Today";
import { StudentsPage } from "../pages/Students";
import { ClassroomPage } from "../pages/Classroom";
import { RecordingBar, RecordsPage } from "../pages/Records";
import { QuestionsPage } from "../pages/Questions";
import { PapersPage } from "../pages/Papers";
import { LessonsPage } from "../pages/Lessons";
import { AssessmentsPage } from "../pages/Assessments";
import { TodosPage } from "../pages/Todos";
import { SettingsPage } from "../pages/Settings";
import styles from "../styles.css?inline";
import mathStyles from "katex/dist/katex.min.css?inline";
import type { ToolRequest } from "./runtime";

export interface ToolsController {
  open(request: ToolRequest): void;
  subscribe(listener: (request: ToolRequest) => void): () => void;
}
export function createToolsController(): ToolsController {
  const listeners = new Set<(request: ToolRequest) => void>();
  let pending: ToolRequest | undefined;
  return {
    open(request) { if (!listeners.size) pending = request; else listeners.forEach((listener) => listener(request)); },
    subscribe(listener) {
      listeners.add(listener);
      if (pending) { const request = pending; pending = undefined; queueMicrotask(() => listener(request)); }
      return () => { listeners.delete(listener); };
    },
  };
}

const destinations: { page: Page; title: string }[] = [
  { page: "records", title: "课堂记录" },
  { page: "todos", title: "待办与跟进" },
  { page: "questions", title: "照片识题与校对" },
  { page: "papers", title: "试卷导出" },
  { page: "lessons", title: "课程记录" },
  { page: "assessments", title: "测评记录" },
  { page: "students", title: "学生观察" },
  { page: "classroom", title: "课堂管理" },
  { page: "today", title: "今日待办" },
  { page: "settings", title: "模型与同步" },
];

function Tools({ controller, host, onClose }: { controller: ToolsController; host: HTMLElement; onClose: () => void }) {
  const app = useApp();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState(false);
  const [tasks, setTasks] = useState(false);
  const [requestId, setRequestId] = useState(0);
  const [studentName, setStudentName] = useState("");
  const section = useRef<HTMLElement>(null);
  const priorFocus = useRef<HTMLElement | null>(null);
  const route = useRef(app.route);
  const lastAction = useRef(0);
  const close = async () => {
    if (app.hasUnsavedChanges() && !(await app.confirm({ title: "返回课堂前保存修改？", message: "当前工具还有未保存的内容。继续编辑可以保留，放弃后将无法恢复。", confirmLabel: "放弃修改并返回", danger: true }))) return;
    setOpen(false); setSearch(false); setTasks(false);
    host.dataset.open = "false";
    onClose();
    priorFocus.current?.focus();
  };
  const closeRef = useRef(close); closeRef.current = close;
  useEffect(() => controller.subscribe((request) => {
    const action = ++lastAction.current;
    void app.navigate(request).then((accepted) => {
      if (!accepted || action !== lastAction.current) return;
      priorFocus.current = document.activeElement as HTMLElement | null;
      app.refresh(); setStudentName(request.studentName || ""); setRequestId((id) => id + 1); setOpen(true);
    });
  }), [controller, app.navigate, app.refresh]);
  useEffect(() => {
    if (route.current !== app.route) { route.current = app.route; setOpen(true); }
  }, [app.route]);
  useEffect(() => {
    host.dataset.open = String(open);
    const behind = ["app", "drawerHost", "modalHost"].map((id) => document.getElementById(id));
    const previous = behind.map((element) => element?.inert || false);
    if (open) {
      behind.forEach((element) => { if (element) element.inert = true; });
      section.current?.focus();
    }
    return () => { behind.forEach((element, index) => { if (element) element.inert = previous[index]; }); };
  }, [open, host]);
  useEffect(() => {
    if (!open) return;
    const shadow = host.shadowRoot!;
    const handle = (event: Event) => {
      const key = event as KeyboardEvent;
      if ((key.ctrlKey || key.metaKey) && key.key.toLowerCase() === "k") { key.preventDefault(); setSearch(true); }
      if (shadow.querySelectorAll('[role="dialog"]').length > 1) return;
      if (key.key === "Escape") { key.preventDefault(); void closeRef.current(); }
      if (key.key === "Tab") {
        const items = Array.from(section.current?.querySelectorAll<HTMLElement>('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href],[tabindex="0"]') || []);
        const active = shadow.activeElement;
        if (key.shiftKey && (active === items[0] || active === section.current)) { key.preventDefault(); items.at(-1)?.focus(); }
        else if (!key.shiftKey && active === items.at(-1)) { key.preventDefault(); items[0]?.focus(); }
      }
    };
    // Upstream has document-level keyboard shortcuts. Let shadow dialogs handle
    // keys first, then prevent them from also changing the classroom underneath.
    const stop = (event: Event) => event.stopPropagation();
    shadow.addEventListener("keydown", handle);
    host.addEventListener("keydown", stop);
    return () => { shadow.removeEventListener("keydown", handle); host.removeEventListener("keydown", stop); };
  }, [host, open]);
  const selectedClass = app.classes.find((item) => item.id === app.selectedClassId)?.data.name;
  const page = app.route.page === "today" ? <TodayPage />
    : app.route.page === "classroom" ? <ClassroomPage key={app.selectedClassId} />
    : app.route.page === "students" ? <StudentsPage />
    : app.route.page === "records" ? <RecordsPage />
    : app.route.page === "questions" ? <QuestionsPage />
    : app.route.page === "papers" ? <PapersPage />
    : app.route.page === "lessons" ? <LessonsPage />
    : app.route.page === "assessments" ? <AssessmentsPage />
    : app.route.page === "todos" ? <TodosPage /> : <SettingsPage />;
  return <>
    {open ? <div className="classmemo-tools-backdrop">
      <section className="classmemo-tools-panel" role="dialog" aria-modal="true" aria-label="ClassMemo 补充工具" ref={section} tabIndex={-1}>
        <header className="classmemo-tools-header">
          <Button icon={ArrowLeft} small onClick={() => void close()}>返回课堂</Button>
          <div className="grow"><strong>ClassMemo 补充工具</strong><span>{selectedClass || "全部班级"}{app.route.studentId ? ` · ${studentName || "当前学生"}` : ""}</span></div>
          <IconButton icon={Search} label="搜索工作空间" onClick={() => setSearch(true)} />
          <IconButton icon={ClipboardCheck} label="查看处理任务" onClick={() => setTasks(true)} />
          <IconButton icon={X} label="关闭补充工具" onClick={() => void close()} />
        </header>
        <nav className="classmemo-tools-nav" aria-label="补充工具导航">
          {destinations.map(({ page, title }) => <button type="button" key={page} aria-current={app.route.page === page ? "page" : undefined} onClick={() => void app.navigate({ page, classId: app.selectedClassId, ...(page === "records" ? { studentId: app.route.studentId } : {}) })}>{title}</button>)}
        </nav>
        <main className="classmemo-tools-content">
          <InlineError error={app.connectionError} retry={app.refresh} />
          <RecordingBar />
          <div key={`${app.route.page}:${requestId}:${app.route.action || ""}`}>{page}</div>
        </main>
      </section>
    </div> : <div className="classmemo-floating-recording"><RecordingBar /></div>}
    {search && <EntitySearchDialog onClose={() => setSearch(false)} />}
    {tasks && <TaskDialog onClose={() => setTasks(false)} />}
  </>;
}

class ToolsErrorBoundary extends Component<{ children: ReactNode }, { message: string }> {
  state = { message: "" };
  static getDerivedStateFromError(error: Error) { return { message: error.message }; }
  render() { return this.state.message ? <div className="classmemo-tool-error" role="alert"><strong>补充工具暂时无法显示</strong><p>{this.state.message}</p><Button onClick={() => this.setState({ message: "" })}>重新打开工具</Button></div> : this.props.children; }
}

const panelStyles = `
:host{all:initial;font-family:Inter,"Noto Sans SC",-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif;font-size:14px;color:var(--ink);line-height:1.65;--ink:#171717;--muted:#8c8c86;--line:#e6e6e3;--blue:#252522;--blue-deep:#171717;--blue-soft:#eeefeb;--green:#438266;--green-soft:#eef5ef;--orange:#aa7b29;--orange-soft:#fbf4e6;--red:#c84c3e;--radius:12px;--shadow:0 3px 15px #17171706}
.classmemo-tools-backdrop{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;background:#16201c58;padding:26px;pointer-events:auto}
.classmemo-tools-panel{width:min(1240px,100%);height:calc(100vh - 52px);display:flex;flex-direction:column;background:#f6f6f3;border:1px solid #fff8;border-radius:18px;box-shadow:0 24px 90px #0c181838;overflow:hidden;outline:none}
.classmemo-tools-header{display:flex;gap:14px;align-items:center;padding:15px 20px;background:#fff;border-bottom:1px solid var(--line)}
.classmemo-tools-header strong{display:block;font-size:14px}.classmemo-tools-header .grow>span{font-size:12px;color:var(--muted)}
.classmemo-tools-nav{display:flex;gap:4px;padding:10px 18px;background:#fff;border-bottom:1px solid var(--line);flex-wrap:wrap}
.classmemo-tools-nav button{border:0;border-radius:7px;padding:6px 10px;background:transparent;font-size:12px;color:#536270}
.classmemo-tools-nav button[aria-current=page]{color:var(--blue-deep);background:var(--blue-soft);font-weight:600}
.classmemo-tools-content{overflow:auto;flex:1;padding:28px 30px;min-height:0}.classmemo-tools-content .page-head{padding-top:0}
.classmemo-floating-recording{position:fixed;bottom:18px;left:250px;right:24px;pointer-events:none}.classmemo-floating-recording .recording-banner{pointer-events:auto;margin:0;box-shadow:0 4px 20px #0002}
.classmemo-tool-error{position:fixed;right:24px;top:24px;max-width:480px;background:#fff;padding:24px;border:1px solid var(--line);border-radius:12px;pointer-events:auto}
.modal-backdrop,.toast-stack{pointer-events:auto}.modal-backdrop{z-index:30}.modal-backdrop.nested{z-index:40}
@media(max-width:760px){.classmemo-tools-backdrop{padding:0}.classmemo-tools-panel{height:100vh;border-radius:0}.classmemo-tools-content{padding:20px 14px}.classmemo-tools-header{padding:12px;gap:8px}.classmemo-floating-recording{left:12px;right:12px}}
`;

export function mountTools(controller: ToolsController, onClose: () => void) {
  const host = document.createElement("div"); host.id = "classmemo-tools"; host.dataset.open = "false";
  document.body.append(host);
  const shadow = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  // :root does not match inside a ShadowRoot. Localize the existing tokens.
  style.textContent = styles.replace(/:root\b/g, ":host") + mathStyles + panelStyles;
  const container = document.createElement("div"); shadow.append(style, container);
  const root = createRoot(container);
  root.render(<ToolsErrorBoundary><AppProvider initialRoute={{ page: "records" }}><Tools controller={controller} host={host} onClose={onClose} /></AppProvider></ToolsErrorBoundary>);
  return () => { root.unmount(); host.remove(); };
}
