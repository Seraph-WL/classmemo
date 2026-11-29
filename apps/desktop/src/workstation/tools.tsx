import { Component, useEffect, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { ArrowLeft, CheckSquare, ClipboardCheck, Clock, FilePenLine, Search, X, type LucideIcon } from "lucide-react";
import { AppProvider, useApp, type Page, type Route } from "../app-context";
import { EntitySearchDialog, TaskDialog } from "../components/controls";
import { Button, Dialog, IconButton, InlineError, Loading } from "../components/ui";
import { TodayPage } from "../pages/Today";
import { StudentProfile } from "../pages/Students";
import { request } from "../api";
import { useResource } from "../hooks";
import type { Entity, PaperData, AssessmentData } from "@classmemo/shared";
import { RecordingBar, RecordsPage } from "../pages/Records";
import { QuestionsPage } from "../pages/Questions";
import { PaperPreview } from "../pages/Papers";
import { ResourcesPage } from "../pages/Resources";
import { CoursewarePage } from "../pages/Courseware";
import { LessonsPage } from "../pages/Lessons";
import { AssessmentDetail } from "../pages/Assessments";
import { TodosPage } from "../pages/Todos";
import { SettingsPage } from "../pages/Settings";
import panelStyles from "./tools.css?inline";
import styles from "../styles.css?inline";
import mathStyles from "katex/dist/katex.min.css?inline";
import type { MainPage, ToolRequest, WorkstationRuntime } from "./runtime";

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

const destinations: { page: Page; title: string; icon: LucideIcon }[] = [
  { page: "records", icon: FilePenLine, title: "课堂记录" },
  { page: "todos", icon: CheckSquare, title: "待办与跟进" },
  { page: "today", icon: Clock, title: "今日工作台" },
];

type ReturnTo = (page?: MainPage, classId?: string) => Promise<void>;
function mainDestination(route: Route): MainPage | undefined {
  if (route.page === "classroom") return "class";
  if (route.page === "students" && !route.id) return "students";
  if (route.page === "papers" && !route.id) return "qpaper";
  if (route.page === "assessments" && !route.id) return "scores";
  if (route.page === "lessons" && route.action === "timetable") return "timetable";
}

type GradedQuestions = WorkstationRuntime["gradedQuestions"];
function SelectedDocument({ page, id, onClose, gradedQuestions }: { gradedQuestions: GradedQuestions; page: "papers" | "assessments"; id: string; onClose: () => void }) {
  const item = useResource<Entity<PaperData | AssessmentData> | null>(page + id, () => request("entity.get", { id }));
  const title = page === "papers" ? "试卷预览" : "成绩评语与错题";
  if (!item.data && item.loading) return <Dialog title={title} onClose={onClose}><Loading /></Dialog>;
  if (item.data?.kind === "paper" && page === "papers") return <PaperPreview paper={item.data as Entity<PaperData>} onClose={onClose} />;
  if (item.data?.kind === "assessment" && page === "assessments") return <AssessmentDetail assessment={item.data as Entity<AssessmentData>} onClose={onClose} feedback graded={gradedQuestions(id)} />;
  return <Dialog title={title} onClose={onClose}><InlineError error={item.error || "这条记录已不存在。"} retry={item.reload} /></Dialog>;
}

function Tools({ controller, host, onClose, gradedQuestions }: { gradedQuestions: GradedQuestions; controller: ToolsController; host: HTMLElement; onClose: ReturnTo }) {
  const app = useApp();
  const [phase, setPhase] = useState<"open" | "returning" | "closed">("closed");
  const open = phase === "open";
  const isolateClassroom = phase !== "closed";
  const [search, setSearch] = useState(false);
  const [tasks, setTasks] = useState(false);
  const [requestId, setRequestId] = useState(0);
  const [studentName, setStudentName] = useState("");
  const section = useRef<HTMLElement>(null);
  const priorFocus = useRef<HTMLElement | null>(null);
  const route = useRef(app.route);
  const target = useRef<{ page: MainPage; classId?: string } | undefined>(undefined);
  const lastAction = useRef(0);
  const close = async () => {
    if (app.hasUnsavedChanges() && !(await app.confirm({ title: "返回工作台前保存修改？", message: "当前工具还有未保存的内容。继续编辑可以保留，放弃后将无法恢复。", confirmLabel: "放弃修改并返回", danger: true }))) return;
    target.current = undefined;
    setPhase("returning"); setSearch(false); setTasks(false);
  };
  const closeRef = useRef(close); closeRef.current = close;
  useEffect(() => controller.subscribe((request) => {
    const action = ++lastAction.current;
    void app.navigate(request).then((accepted) => {
      if (!accepted || action !== lastAction.current) return;
      priorFocus.current = document.activeElement as HTMLElement | null;
      app.refresh(); setStudentName(request.studentName || ""); setRequestId((id) => id + 1);
    });
  }), [controller, app.navigate, app.refresh]);
  useEffect(() => {
    if (route.current === app.route) return;
    route.current = app.route;
    const page = mainDestination(app.route);
    target.current = page ? { page, classId: app.selectedClassId || undefined } : undefined;
    setPhase(page ? "returning" : "open");
  }, [app.route, app.selectedClassId]);
  useEffect(() => {
    host.dataset.open = String(open);
    if (phase !== "returning") return;
    // The editor has unmounted, but the classroom remains inert while its
    // SQLite projection and expected revisions catch up with tool edits.
    let active = true;
    void onClose(target.current?.page, target.current?.classId).then(() => {
      if (active) setPhase("closed");
    }).catch((error) => {
      if (active) {
        app.toast(String(error), "error");
        setPhase("open");
      }
    });
    return () => { active = false; };
  }, [phase, open, host, onClose, app.toast]);
  useEffect(() => {
    const behind = ["app", "drawerHost", "modalHost"].map((id) => document.getElementById(id));
    const previous = behind.map((element) => element?.inert || false);
    if (!isolateClassroom) return;
    behind.forEach((element) => { if (element) element.inert = true; });
    return () => {
      behind.forEach((element, index) => { if (element) element.inert = previous[index]; });
      priorFocus.current?.focus();
    };
  }, [isolateClassroom]);
  useEffect(() => {
    if (open) section.current?.focus();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const shadow = host.shadowRoot!;
    const handle = (event: Event) => {
      const key = event as KeyboardEvent;
      if (shadow.querySelector(".modal-backdrop")) return;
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
  const page = app.route.page === "today" ? <TodayPage integrated />
    : app.route.page === "students" && app.route.id ? <StudentProfile id={app.route.id} onClose={() => void close()} />
    : app.route.page === "records" ? <RecordsPage />
    : app.route.page === "questions" ? <QuestionsPage reviewOnly />
    : (app.route.page === "papers" || app.route.page === "assessments") && app.route.id
      ? <SelectedDocument gradedQuestions={gradedQuestions} page={app.route.page} id={app.route.id} onClose={() => void close()} />
    : app.route.page === "resources" ? <ResourcesPage onCourseware={material => void app.navigate({page:"courseware",material})}/>
    : app.route.page === "courseware" ? <CoursewarePage/>
    : app.route.page === "lessons" ? <LessonsPage />
    : app.route.page === "todos" ? <TodosPage />
    : app.route.page === "settings" ? <SettingsPage /> : null;
  const focused = !!app.route.id && ["students", "assessments", "papers"].includes(app.route.page);
  const showNav = destinations.some(item => item.page === app.route.page);
  const sectionName = app.route.page === "resources" ? "科目资源" : app.route.page === "courseware" ? "备课" : app.route.page === "questions" ? "题库"
    : app.route.page === "lessons" ? "课程" : app.route.page === "settings" ? "工作台设置" : "ClassMemo 教学工具";
  return <>
    {open && focused ? <div key={app.route.page + app.route.id}>{page}</div> : open ? <div className="classmemo-tools-backdrop">
      <section className={`classmemo-tools-panel${showNav ? "" : " contextual"}`} role="dialog" aria-modal="true" aria-label="ClassMemo 补充工具" ref={section} tabIndex={-1}>
        <header className="classmemo-tools-header">
          <Button icon={ArrowLeft} small onClick={() => void close()}>返回工作台</Button>
          <div className="grow"><strong>{sectionName}</strong>{["records", "lessons", "today"].includes(app.route.page) && <span>{selectedClass || "全部班级"}{app.route.studentId ? ` · ${studentName || "当前学生"}` : ""}</span>}</div>
          <IconButton icon={Search} label="搜索工作空间" onClick={() => setSearch(true)} />
          <IconButton icon={ClipboardCheck} label="查看处理任务" onClick={() => setTasks(true)} />
          <IconButton icon={X} label="关闭补充工具" onClick={() => void close()} />
        </header>
        {showNav && <nav className="classmemo-tools-nav" aria-label="补充工具导航">
          {destinations.map(({ page, title, icon: Icon }) => (
            <button
              type="button"
              key={page}
              aria-current={app.route.page === page ? "page" : undefined}
              onClick={() => void app.navigate({
                page,
                classId: app.selectedClassId,
                studentId: page === "records" ? app.route.studentId : undefined,
              })}
            >
              <Icon size={17} aria-hidden="true" />
              {title}
            </button>
          ))}
        </nav>}
        <main className="classmemo-tools-content">
          <InlineError error={app.connectionError} retry={app.refresh} />
          <RecordingBar />
          <div key={`${app.route.page}:${requestId}:${app.route.action || ""}`}>{page}</div>
        </main>
      </section>
    </div> : phase === "returning" ? (
      <div className="classmemo-tools-backdrop" role="status">正在更新工作台…</div>
    ) : <div className="classmemo-floating-recording"><RecordingBar /></div>}
    {search && <EntitySearchDialog onClose={() => setSearch(false)} />}
    {tasks && <TaskDialog onClose={() => setTasks(false)} />}
  </>;
}

class ToolsErrorBoundary extends Component<{ children: ReactNode }, { message: string }> {
  state = { message: "" };
  static getDerivedStateFromError(error: Error) { return { message: error.message }; }
  render() { return this.state.message ? <div className="classmemo-tool-error" role="alert"><strong>补充工具暂时无法显示</strong><p>{this.state.message}</p><Button onClick={() => this.setState({ message: "" })}>重新打开工具</Button></div> : this.props.children; }
}

export function mountTools(controller: ToolsController, onClose: ReturnTo, gradedQuestions: GradedQuestions) {
  const host = document.createElement("div"); host.id = "classmemo-tools"; host.dataset.open = "false";
  document.body.append(host);
  const shadow = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = styles + mathStyles + panelStyles;
  const container = document.createElement("div"); shadow.append(style, container);
  const root = createRoot(container);
  root.render(<ToolsErrorBoundary><AppProvider initialRoute={{ page: "records" }}><Tools gradedQuestions={gradedQuestions} controller={controller} host={host} onClose={onClose} /></AppProvider></ToolsErrorBoundary>);
  return () => { root.unmount(); host.remove(); };
}
