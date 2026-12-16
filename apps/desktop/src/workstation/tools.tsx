import { restoreReadingPosition } from "./interaction";
import { Component, lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import { ArrowLeft } from "lucide-react";
import { AppProvider, useApp, type Page, type Route } from "../app-context";
import { EntitySearchDialog } from "../components/EntitySearchDialog";
import { TaskDialog } from "../components/controls";
import { Button, Dialog, InlineError, Loading } from "../components/ui";
import { ShareObservationDialog } from "../components/TeacherCollaboration";
import { TodayPage } from "../pages/Today";
import { StudentProfile } from "../pages/Students";
import type { StudentSection } from "./student-growth";
import { request } from "../api";
import { useResource } from "../hooks";
import { workbenchRawId, type Entity, type PaperData, type AssessmentData } from "@classmemo/shared";
import { RecordingBar, RecordsPage } from "../pages/Records";
import { QuestionsPage } from "../pages/Questions";
import { PaperPreview } from "../pages/Papers";
import { BankImport } from "../resources/BankImport";
import { loadResourceSelection } from "../resources/model";
import { CoursewareLibrary } from "../pages/CoursewareLibrary";
import { CoursewarePage } from "../pages/Courseware";
import { LessonsPage } from "../pages/Lessons";
import { AssessmentDetail } from "../pages/Assessments";
import { TodosPage } from "../pages/Todos";
import { SettingsSection, type DesktopSection } from "../pages/Settings";
import panelStyles from "./tools.css?inline";
import paneStyles from "./pane-scroll.css?inline";
import { embeddedReadingPanes, PaneScrollMemory } from "./pane-scroll";
import styles from "../styles.css?inline";
import selectStyles from "../select.css?inline";
import datePickerStyles from "../date-picker.css?inline";
import { installDatePicker } from "../components/date-picker";
import mathStyles from "katex/dist/katex.min.css?inline";
import type { MainPage, ToolRequest, WorkstationRuntime } from "./runtime";

const ResourcesPage = lazy(() => import("../pages/Resources").then(module => ({ default: module.ResourcesPage })));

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

type ReturnTo = WorkstationRuntime["returnTo"];
type GetAgenda = (now: Date) => ReturnType<WorkstationRuntime["todayAgenda"]> | undefined;
const sidebarDestinations: Partial<Record<Page, string>> = {
  today: "cm-today", todos: "cm-todos", records: "cm-records", resources: "cm-resources",
  questions: "qbank", lessons: "timetable", settings: "settings",
};

function useInlineSlot(selector: string, parentId: string) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const find = () => {
      const next = document.querySelector<HTMLElement>(selector);
      if (next && !next.shadowRoot) {
        const shadow = next.attachShadow({ mode: "open" });
        const css = document.createElement("style");
        css.textContent = styles + panelStyles + selectStyles + datePickerStyles;
        shadow.append(css);
        next.addEventListener("keydown", event => {
          if (parentId === "drawerHost" && event.key === "Escape" && !shadow.querySelector('[role="dialog"]')) return;
          event.stopPropagation();
        });
      }
      setSlot(current => current === next ? current : next);
    };
    find();
    const observer = new MutationObserver(find);
    const parent = document.getElementById(parentId);
    if (parent) observer.observe(parent, { childList: true, subtree: true, attributeFilter:["data-student-timeline", "data-exam-feedback"] });
    return () => observer.disconnect();
  }, [selector, parentId]);
  useLayoutEffect(() => {
    if (slot?.shadowRoot) return installDatePicker(slot.shadowRoot);
  }, [slot]);
  return slot;
}
function mainDestination(route: Route): MainPage | undefined {
  if (route.page === "settings") return "settings";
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
  if (item.data?.kind === "paper" && !item.data.deletedAt && page === "papers") return <PaperPreview paper={item.data as Entity<PaperData>} onClose={onClose} />;
  if (item.data?.kind === "assessment" && !item.data.deletedAt && page === "assessments") return <AssessmentDetail assessment={item.data as Entity<AssessmentData>} onClose={onClose} feedback graded={gradedQuestions(id)} />;
  return <Dialog title={title} onClose={onClose}><InlineError error={item.error || "这条记录已不存在。"} retry={item.reload} /></Dialog>;
}

function ExamFeedback({ id, classId, gradedQuestions }: {id:string; classId:string; gradedQuestions:GradedQuestions}) {
  const item = useResource<Entity<AssessmentData> | null>("exam-feedback:" + id, () => request("entity.get", { id }));
  if (!item.data && item.loading) return <Loading />;
  if (!item.data || item.data.deletedAt) return <InlineError error={item.error || "这场考试已不存在。"} retry={item.reload} />;
  return <AssessmentDetail assessment={item.data} embeddedClassId={classId} onClose={()=>{}} feedback graded={gradedQuestions(id)}/>;
}

function WorkbenchBankImport({ onClose }: { onClose: () => void }) {
  const range = useResource("bank-import-range", loadResourceSelection, { refreshOnWorkspaceChange: false });
  if (range.data) return <BankImport selection={range.data} onClose={onClose} />;
  return <Dialog title="导入题库" onClose={onClose}>{range.error
    ? <InlineError error={range.error} retry={range.reload} /> : <Loading />}</Dialog>;
}

function Tools({ controller, host, onClose, gradedQuestions, todayAgenda }: { todayAgenda: GetAgenda; gradedQuestions: GradedQuestions; controller: ToolsController; host: HTMLElement; onClose: ReturnTo }) {
  const app = useApp();
  const [phase, setPhase] = useState<"open" | "returning" | "closed">("closed");
  const open = phase === "open";
  const settingsSlot = useInlineSlot("#setBody [data-desktop-settings]", "app");
  const examSlot = useInlineSlot("#scGrid [data-exam-feedback]", "app");
  const studentSlot = useInlineSlot("#drawerHost [data-student-timeline]", "drawerHost");
  const behindTools = phase !== "closed";
  const sharing = app.route.page === "today" && app.route.action === "share-observation" && !!app.route.id;
  const importingBank = app.route.page === "questions" && app.route.action === "bank-import";
  const focused = importingBank || sharing || (!!app.route.id && ["students", "assessments", "papers"].includes(app.route.page));
  const [search, setSearch] = useState(false);
  const [tasks, setTasks] = useState(false);
  const [requestId, setRequestId] = useState(0);
  const replaying = useRef(false);
  const replay = useRef<(() => void) | null>(null);
  const section = useRef<HTMLElement>(null);
  const scrollPositions = useRef(new Map<string, number>());
  const panePositions = useRef(new PaneScrollMemory());
  const positionKey = JSON.stringify([app.route.page, app.route.id, app.route.action, app.route.query, app.selectedClassId, app.route.studentId]);
  useLayoutEffect(() => {
    const viewport = section.current;
    if (!open || !viewport) return;
    const releasePanes = embeddedReadingPanes(viewport, app.route.page, positionKey, panePositions.current);
    const cancel = restoreReadingPosition(viewport, scrollPositions.current.get(positionKey) || 0);
    const remember = () => {
      const positions = scrollPositions.current;
      if (!positions.has(positionKey) && positions.size >= 80) positions.delete(positions.keys().next().value!);
      positions.set(positionKey, viewport.scrollTop);
    };
    viewport.addEventListener("scroll", remember, { passive: true });
    return () => { releasePanes?.(); cancel(); viewport.removeEventListener("scroll", remember); };
  }, [positionKey, open]);
  const priorFocus = useRef<HTMLElement | null>(null);
  const route = useRef(app.route);
  const target = useRef<{ page: MainPage; classId?: string; section?: string } | undefined>(undefined);
  const lastAction = useRef(0);
  const externalRequests = useRef(new WeakSet<Route>());
  const [routeHistory, setRouteHistory] = useState<Route[]>([]);
  const back = async () => {
    const previous = routeHistory.at(-1);
    if (previous) await app.navigate(previous);
    else await close();
  };
  const close = async (after?: () => void) => {
    if (app.hasUnsavedChanges() && !(await app.confirm({ title: "放弃未保存的修改？", message: "离开当前页面会放弃本次修改。", cancelLabel: "继续编辑", confirmLabel: "放弃修改并返回", danger: true }))) return;
    replay.current = after || null;
    target.current = undefined;
    setPhase("returning"); setSearch(false); setTasks(false);
  };
  const closeRef = useRef(close); closeRef.current = close;
  useEffect(() => controller.subscribe((request) => {
    externalRequests.current.add(request);
    const action = ++lastAction.current;
    void app.navigate(request).then((accepted) => {
      if (!accepted || action !== lastAction.current) return;
      priorFocus.current = document.activeElement as HTMLElement | null;
      app.refresh(); setRequestId((id) => id + 1);
    });
  }), [controller, app.navigate, app.refresh]);
  useEffect(() => {
    if (route.current === app.route) return;
    const previous = route.current;
    route.current = app.route;
    const page = mainDestination(app.route);
    if (!open || page || externalRequests.current.has(app.route)) setRouteHistory([]);
    else {
      // Reopening a creation command after saving its result can duplicate the
      // lesson. Keep the date and selected class, leave the editor closed.
      const backTo = previous.page === "lessons" && previous.action === "new"
        ? { ...previous, action: undefined, lessonSlot: undefined } : previous;
      setRouteHistory(history => history.at(-1) === app.route ? history.slice(0, -1) : [...history, backTo]);
    }
    target.current = page ? { page, classId: app.selectedClassId || undefined, section: page === "settings" ? (app.route.action === "providers" ? "ai" : app.route.action || "ai") : page === "class" && app.route.action === "teach" ? "daily" : undefined } : undefined;
    setPhase(page ? "returning" : "open");
  }, [app.route, app.selectedClassId, open]);
  useEffect(() => {
    host.dataset.open = String(open);
    if (phase !== "returning") return;
    // Synchronize native data before making the underlying page interactive again.
    let active = true;
    void onClose(target.current?.page, target.current?.classId, target.current?.section).then(() => {
      if (active) { setPhase("closed"); const next = replay.current; replay.current = null; next?.(); }
    }).catch((error) => {
      if (active) {
        app.toast(String(error), "error");
        setPhase("open");
      }
    });
    return () => { active = false; };
  }, [phase, open, host, onClose, app.toast]);
  useLayoutEffect(() => {
    const shell = document.getElementById("app");
    if (!behindTools || !shell) return;
    if (!focused) {
      shell.dataset.workspacePage = app.route.page;
      if (open) shell.append(host);
    }
    const behind = (focused ? ["app", "drawerHost", "modalHost"] : ["main", "rail", "drawerHost", "modalHost"])
      .map(id => document.getElementById(id)).filter((el): el is HTMLElement => !!el);
    const prior = behind.map(el => el.inert);
    behind.forEach(el => { el.inert = true; });
    const parentPage = routeHistory.at(-1)?.page;
    const active = app.route.page === "courseware"
      ? (parentPage ? sidebarDestinations[parentPage] : undefined)
      : sidebarDestinations[app.route.page];
    const links = Array.from(shell.querySelectorAll<HTMLElement>(".nav a"));
    const selected = links.filter(link => link.classList.contains("on"));
    if (!focused && active) links.forEach(link => {
      const chosen = link.dataset.act === active || link.dataset.page === active;
      link.classList.toggle("on", chosen);
      if (chosen) link.setAttribute("aria-current", "page");
    });
    section.current?.focus({ preventScroll: true });
    return () => {
      if (host.parentElement === shell) document.body.append(host);
      delete shell.dataset.workspacePage;
      behind.forEach((el, i) => { el.inert = prior[i]; });
      links.forEach(link => { link.removeAttribute("aria-current"); link.classList.toggle("on", selected.includes(link)); });
      if (priorFocus.current?.isConnected) priorFocus.current.focus({ preventScroll: true });
    };
  }, [app.route, routeHistory, focused, behindTools, open, host]);
  useEffect(() => {
    const sidebarClick = (event: MouseEvent) => {
      const el = (event.target as HTMLElement).closest<HTMLElement>("#app .side [data-act], #app .set-nav [data-act], #app .cm-sections [data-act]");
      if (!el || replaying.current) return;
      const action = el.dataset.act!;
      if (action === "cm-search" || action === "cm-tasks") {
        event.preventDefault(); event.stopPropagation();
        if (action === "cm-search") setSearch(true); else setTasks(true);
        return;
      }
      // The expandable group changes only the sidebar. React destinations already use the draft guard.
      if ((action.startsWith("cm-") && action !== "cm-live") || action === "nav-grp" || el.classList.contains("nav-gh")) return;
      const replayClick = () => {
        // Upstream replaces its DOM when the database projection is refreshed.
        const selector = Array.from(el.attributes).filter(attr => attr.name.startsWith("data-"))
          .map(attr => "[" + attr.name + '="' + CSS.escape(attr.value) + '"]').join("");
        const fresh = document.querySelector<HTMLElement>("#app .side " + selector + ", #app .set-nav " + selector + ", #app .cm-sections " + selector);
        replaying.current = true;
        try { if (fresh) fresh.click(); else (window as unknown as { UI: { act: Record<string, (item: HTMLElement) => void> } }).UI.act[action]?.(el); } finally { replaying.current = false; }
      };
      if (phase === "returning") { event.preventDefault(); event.stopPropagation(); replay.current = replayClick; return; }
      if (open && !focused) {
        event.preventDefault(); event.stopPropagation();
        void closeRef.current(replayClick);
      } else if (settingsSlot && app.hasUnsavedChanges()) {
        event.preventDefault(); event.stopPropagation();
        void app.confirm({ title: "还有未保存的设置", message: "离开会放弃本次修改。", cancelLabel: "继续编辑", confirmLabel: "放弃修改并离开", danger: true })
          .then(ok => { if (ok) replayClick(); });
      }
    };
    const shortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "k" || event.altKey || event.shiftKey) return;
      if (document.querySelector("#welcome, #modalHost .modal") || host.shadowRoot?.querySelector('[role="dialog"]') || examSlot?.shadowRoot?.querySelector('[role="dialog"]') || settingsSlot?.shadowRoot?.querySelector('[role="dialog"]')) return;
      event.preventDefault(); setSearch(true);
    };
    const stop = (event: Event) => event.stopPropagation();
    host.addEventListener("keydown", stop);
    document.addEventListener("keydown", shortcut, true);
    document.addEventListener("click", sidebarClick, true);
    return () => {
      host.removeEventListener("keydown", stop);
      document.removeEventListener("keydown", shortcut, true);
      document.removeEventListener("click", sidebarClick, true);
    };
  }, [app.confirm, app.hasUnsavedChanges, focused, host, open, phase, settingsSlot, examSlot]);
  const page = sharing ? <ShareObservationDialog sourceId={app.route.id!} onClose={() => void back()} />
    : app.route.page === "today" ? <TodayPage todayAgenda={todayAgenda} />
    : app.route.page === "students" && app.route.id ? <StudentProfile key={app.route.id} id={app.route.id} onClose={() => void back()} />
    : app.route.page === "records" ? <RecordsPage />
    : importingBank ? <WorkbenchBankImport onClose={() => setPhase("returning")} />
    : app.route.page === "questions" ? <QuestionsPage reviewOnly />
    : (app.route.page === "papers" || app.route.page === "assessments") && app.route.id
      ? <SelectedDocument gradedQuestions={gradedQuestions} page={app.route.page} id={app.route.id} onClose={() => void back()} />
    : app.route.page === "resources" ? <Suspense fallback={<Loading label="正在打开科目资源…" />}><ResourcesPage onCourseware={material => void app.navigate({page:"courseware",material})}/></Suspense>
    : app.route.page === "courseware" && app.route.action === "library" ? <CoursewareLibrary/>
    : app.route.page === "courseware" ? <CoursewarePage/>
    : app.route.page === "lessons" ? <LessonsPage />
    : app.route.page === "todos" ? <TodosPage />
    : null;
  const parent = routeHistory.at(-1);
  const pageNames: Partial<Record<Page, string>> = { resources: "科目资源", lessons: "按日备课", today: "今日工作台", todos: "待办与跟进", records: "课堂记录", courseware: "课件" };
  const backLabel = parent ? "返回" + (pageNames[parent.page] || "上一页") : "返回工作台";
  const contextual = !!parent || (app.route.action !== "library" && (["questions", "lessons", "courseware"].includes(app.route.page) || !!app.route.action || !!app.route.studentId));
  return <>
    {examSlot?.shadowRoot && phase === "closed" && createPortal(
      <ExamFeedback key={examSlot.dataset.examFeedback + ":" + examSlot.dataset.classId}
        id={examSlot.dataset.examFeedback!} classId={examSlot.dataset.classId!} gradedQuestions={gradedQuestions} />,
      examSlot.shadowRoot
    )}
    {studentSlot?.shadowRoot && phase === "closed" && createPortal(
      <StudentProfile key={studentSlot.dataset.studentTimeline} id={studentSlot.dataset.studentTimeline!} section={studentSlot.dataset.studentSection as StudentSection} onClose={() => {}} />,
      studentSlot.shadowRoot
    )}
    {settingsSlot?.shadowRoot && phase === "closed" && createPortal(
      <SettingsSection key={settingsSlot.dataset.desktopSettings} section={settingsSlot.dataset.desktopSettings as DesktopSection} />,
      settingsSlot.shadowRoot
    )}
    {open && focused ? <div key={app.route.page + app.route.id}>{page}</div> : open ? (
      <main className="classmemo-tools-content" ref={section} tabIndex={-1} aria-label="工作区">
        {contextual && <Button icon={ArrowLeft} className="cm-context-back" small onClick={() => void back()}>{backLabel}</Button>}
        <InlineError error={app.connectionError} retry={app.refresh} />
        <RecordingBar />
        <div data-page-content key={`${app.route.page}:${requestId}:${app.route.action || ""}`}>{page}</div>
      </main>
    ) : phase === "returning" ? null : <div className="classmemo-floating-recording"><RecordingBar /></div>}
    {search && <EntitySearchDialog anchor={document.querySelector<HTMLElement>("#app .side .cm-search-key")} onClose={() => setSearch(false)} openStudent={item => {
      if (behindTools) return false;
      const native = window as Window & { stuById?: (id: string) => unknown; openStudent?: (id: string) => void };
      const sid = workbenchRawId(item as unknown as Entity);
      if (!native.stuById?.(sid) || !native.openStudent) return false;
      native.openStudent(sid); return true;
    }} />}
    {tasks && <TaskDialog onClose={() => setTasks(false)} />}
  </>;
}

class ToolsErrorBoundary extends Component<{ children: ReactNode }, { message: string }> {
  state = { message: "" };
  static getDerivedStateFromError(error: Error) { return { message: error.message }; }
  render() { return this.state.message ? <div className="classmemo-tool-error" role="alert"><strong>当前页面暂时无法显示</strong><p>{this.state.message}</p><Button onClick={() => this.setState({ message: "" })}>重新打开页面</Button></div> : this.props.children; }
}

export function mountTools(controller: ToolsController, onClose: ReturnTo, gradedQuestions: GradedQuestions, todayAgenda: GetAgenda) {
  const host = document.createElement("div"); host.id = "classmemo-tools"; host.dataset.open = "false";
  document.body.append(host);
  const shadow = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = styles + mathStyles + panelStyles + selectStyles + paneStyles + datePickerStyles;
  const container = document.createElement("div"); container.className = "cm-tools-root"; shadow.append(style, container);
  const root = createRoot(container);
  const disposeCalendar = installDatePicker(shadow);
  root.render(<ToolsErrorBoundary><AppProvider initialRoute={{ page: "records" }}><Tools todayAgenda={todayAgenda} gradedQuestions={gradedQuestions} controller={controller} host={host} onClose={onClose} /></AppProvider></ToolsErrorBoundary>);
  return () => { disposeCalendar(); root.unmount(); host.remove(); };
}
