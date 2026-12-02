import { Component, useEffect, useState, type ReactNode } from "react";
import {
  BookMarked,
  BookOpen,
  CalendarDays,
  CheckSquare,
  ChevronRight,
  ClipboardCheck,
  FilePenLine,
  FileStack,
  GraduationCap,
  LayoutDashboard,
  LoaderCircle,
  Menu,
  Search,
  Settings2,
  Users,
  X,
} from "lucide-react";
import { AppProvider, useApp, type Page } from "./app-context";
import { EntitySearchDialog } from "./components/EntitySearchDialog";
import { TaskDialog } from "./components/controls";
import { Button, IconButton, InlineError } from "./components/ui";
import { TodayPage } from "./pages/Today";
import { StudentsPage } from "./pages/Students";
import { ClassroomPage } from "./pages/Classroom";
import { RecordingBar, RecordsPage } from "./pages/Records";
import { QuestionsPage } from "./pages/Questions";
import { PapersPage } from "./pages/Papers";
import { ResourcesPage } from "./pages/Resources";
import { CoursewarePage } from "./pages/Courseware";
import { LessonsPage } from "./pages/Lessons";
import { AssessmentsPage } from "./pages/Assessments";
import { TodosPage } from "./pages/Todos";
import { SettingsPage } from "./pages/Settings";

const navigation = [
  {
    page: "today" as const,
    label: "今日工作台",
    icon: LayoutDashboard,
    section: "日常教学",
  },
  { page: "classroom" as const, label: "我的教室", icon: GraduationCap },
  { page: "students" as const, label: "班级与学生", icon: Users },
  {
    page: "records" as const,
    label: "课堂记录",
    icon: FilePenLine,
    section: "记录与资源",
  },
  { page: "questions" as const, label: "习题库", icon: BookOpen },
  { page: "resources" as const, label: "科目资源", icon: BookOpen },
  { page: "papers" as const, label: "试卷工坊", icon: FileStack },
  {
    page: "lessons" as const,
    label: "课程与进度",
    icon: CalendarDays,
    section: "教学管理",
  },
  { page: "assessments" as const, label: "测评与学情", icon: ClipboardCheck },
  { page: "todos" as const, label: "待办与跟进", icon: CheckSquare },
];
function Brand() {
  return (
    <div className="brand">
      <div className="brand-mark">
        <BookMarked size={20} strokeWidth={1.6} />
      </div>
      <div>
        <div className="brand-name">ClassMemo</div>
        <div className="brand-caption">教师工作台</div>
      </div>
    </div>
  );
}
function Workspace() {
  const app = useApp();
  const [sidebar, setSidebar] = useState(false);
  const [search, setSearch] = useState(false);
  const [tasks, setTasks] = useState(false);
  const activeTasks = app.tasks.filter(
    (task) => task.status === "running" || task.status === "queued",
  ).length;
  useEffect(
    () =>
      app.subscribeEvent((event) => {
        if (
          event.type === "navigate" &&
          typeof event.page === "string" &&
          [...navigation.map((item) => item.page), "settings"].includes(
            event.page as Page,
          )
        )
          void app.navigate({
            page: event.page as Page,
            id: typeof event.id === "string" ? event.id : undefined,
            action: typeof event.action === "string" ? event.action : undefined,
          });
      }),
    [app.subscribeEvent, app.navigate],
  );
  const currentTitle =
    navigation.find((item) => item.page === app.route.page)?.label || "设置";
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearch(true);
      }
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, []);
  const go = (page: Page) => {
    setSidebar(false);
    void app.navigate({ page });
  };
  const selectClass = async (classId: string) => {
    if (
      app.hasUnsavedChanges() &&
      !(await app.confirm({
        title: "切换班级？",
        message:
          "当前页面还有未保存的修改。切换班级前，请确认已保存需要保留的内容。",
        cancelLabel: "继续编辑",
        confirmLabel: "放弃修改并切换",
        danger: true,
      }))
    )
      return;
    app.setSelectedClassId(classId);
  };
  const page =
    app.route.page === "today" ? (
      <TodayPage />
    ) : app.route.page === "classroom" ? (
      <ClassroomPage key={app.selectedClassId} />
    ) : app.route.page === "students" ? (
      <StudentsPage />
    ) : app.route.page === "records" ? (
      <RecordsPage />
    ) : app.route.page === "questions" ? (
      <QuestionsPage />
    ) : app.route.page === "papers" ? (
      <PapersPage />
    ) : app.route.page === "resources" ? (
      <ResourcesPage onCourseware={material => void app.navigate({page:"courseware",material})}/>
    ) : app.route.page === "courseware" ? (
      <CoursewarePage/>
    ) : app.route.page === "lessons" ? (
      <LessonsPage />
    ) : app.route.page === "assessments" ? (
      <AssessmentsPage />
    ) : app.route.page === "todos" ? (
      <TodosPage />
    ) : (
      <SettingsPage />
    );
  return (
    <div className="app-shell">
      {sidebar && (
        <div className="sidebar-shade" onClick={() => setSidebar(false)} />
      )}
      <aside className={`sidebar ${sidebar ? "open" : ""}`}>
        <IconButton
          className="mobile-close"
          icon={X}
          label="收起导航"
          onClick={() => setSidebar(false)}
        />
        <Brand />
        <nav aria-label="主导航">
          {navigation.map((item) => (
            <div key={item.page}>
              {item.section && (
                <div
                  className={`sidebar-section ${item.page !== "today" ? "nav-spacer" : ""}`}
                >
                  {item.section}
                </div>
              )}
              <button
                type="button"
                aria-label={item.label}
                aria-current={app.route.page === item.page ? "page" : undefined}
                className={`nav-item ${app.route.page === item.page ? "active" : ""}`}
                onClick={() => go(item.page)}
              >
                <item.icon />
                <span>{item.label}</span>
                {item.page === "records" && !!app.summary?.pendingRecords && (
                  <span className="nav-badge">
                    {app.summary.pendingRecords}
                  </span>
                )}
                {item.page === "todos" && !!app.summary?.openTodos && (
                  <span className="nav-badge">{app.summary.openTodos}</span>
                )}
              </button>
            </div>
          ))}
        </nav>
        <div className="sidebar-footer">
          <button
            className={`nav-item ${app.route.page === "settings" ? "active" : ""}`}
            onClick={() => go("settings")}
          >
            <Settings2 />
            <span>设置</span>
          </button>
          <div className="local-indicator">
            <span className="status-dot" />
            本地工作空间
          </div>
          <div className="sidebar-profile">
            <div className="avatar">师</div>
            <div>
              <div className="profile-title">我的教学空间</div>
              <div className="profile-subtitle">细心记录，静待成长</div>
            </div>
          </div>
        </div>
      </aside>
      <div className="workspace">
        <header className="topbar">
          <div className="row">
            <IconButton
              className="mobile-menu"
              icon={Menu}
              label="展开导航"
              onClick={() => setSidebar(true)}
            />
            <div className="breadcrumb">
              <span>工作空间</span>
              <ChevronRight size={12} />
              <strong>{currentTitle}</strong>
            </div>
          </div>
          <div className="topbar-actions">
            <button
              className="topbar-search"
              onClick={() => setSearch(true)}
              aria-label="搜索工作空间"
            >
              <Search size={15} />
              <span>搜索工作空间</span>
              <kbd>⌘ K</kbd>
            </button>
            <div className="topbar-divider" />
            <select
              className="topbar-select"
              aria-label="当前班级"
              value={app.selectedClassId}
              onChange={(e) => void selectClass(e.target.value)}
            >
              <option value="">全部班级</option>
              {app.classes.map((item) => (
                <option value={item.id} key={item.id}>
                  {item.data.name}
                </option>
              ))}
            </select>
            <div className="task-indicator">
              <IconButton
                icon={activeTasks ? LoaderCircle : ClipboardCheck}
                className={activeTasks ? "spinner-icon" : ""}
                label="查看处理任务"
                onClick={() => setTasks(true)}
              />
              {activeTasks > 0 && <span className="count">{activeTasks}</span>}
            </div>
            <button
              className="sync-button"
              onClick={() => go("settings")}
              title={app.sync?.error || "管理同步设置"}
            >
              <span
                className={`status-dot ${app.sync?.status === "error" || app.sync?.conflicts ? "warning" : ""}`}
              />
              <span>
                {app.sync?.status === "syncing"
                  ? "同步中"
                  : app.sync?.conflicts
                    ? `${app.sync.conflicts} 项冲突`
                    : app.sync?.enabled
                      ? "同步已启用"
                      : "本地优先"}
              </span>
            </button>
          </div>
        </header>
        <main className="main-content">
          <InlineError error={app.connectionError} retry={app.refresh} />
          <RecordingBar />
          {page}
        </main>
      </div>
      {search && <EntitySearchDialog onClose={() => setSearch(false)} />}
      {tasks && <TaskDialog onClose={() => setTasks(false)} />}
    </div>
  );
}
class ErrorBoundary extends Component<
  { children: ReactNode },
  { message: string }
> {
  state = { message: "" };
  static getDerivedStateFromError(error: Error) {
    return { message: error.message };
  }
  render() {
    return this.state.message ? (
      <div className="native-required">
        <div className="native-card">
          <Brand />
          <h1>工作台暂时遇到了问题</h1>
          <p>{this.state.message}</p>
          <p>已经保存的本地数据仍然保留。可以重新载入界面继续。</p>
          <Button
            className="mt"
            tone="primary"
            onClick={() => window.location.reload()}
          >
            重新载入工作台
          </Button>
        </div>
      </div>
    ) : (
      this.props.children
    );
  }
}
export default function App() {
  if (!window.classmemo)
    return (
      <div className="native-required">
        <div className="native-card">
          <Brand />
          <h1>请从桌面应用打开工作台</h1>
          <p>
            这个界面使用 ClassMemo
            的本地数据与原生语音能力。普通浏览器不提供桌面连接。
          </p>
          <p>
            在项目中运行 <code>npm run dev</code>，或打开已安装的
            ClassMemo 应用。
          </p>
        </div>
      </div>
    );
  return (
    <ErrorBoundary>
      <AppProvider>
        <Workspace />
      </AppProvider>
    </ErrorBoundary>
  );
}
