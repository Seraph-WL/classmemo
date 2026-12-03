import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { CheckCircle2, AlertCircle, X } from "lucide-react";
import type {
  AppEvent,
  ClassData,
  Entity,
  ListResult,
  ProviderProfile,
  SyncStatus,
  Task,
  TodoData,
  WorkspaceSummary,
} from "@classmemo/shared";
import { errorMessage, putEntity, request } from "./api";
import { Button, Dialog, IconButton } from "./components/ui";
import { LegacyImportReport, parseLegacyImportResult, type LegacyImportResult } from "./components/LegacyImportReport";
import { setWorkspaceDirty } from "./workstation/dirty";

export type Page =
  | "today"
  | "classroom"
  | "students"
  | "records"
  | "questions"
  | "papers"
  | "lessons"
  | "assessments"
  | "todos"
  | "resources"
  | "courseware"
  | "settings";
export interface Route {
  page: Page;
  material?: import("./resources/model").ResourceSelection;
  id?: string;
  query?: string;
  action?: string;
  classId?: string;
  studentId?: string;
}
interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}
interface Toast {
  id: number;
  message: string;
  tone: "success" | "error";
  undo?: () => Promise<void>;
}
interface AppContextValue {
  route: Route;
  navigate: (route: Route) => Promise<boolean>;
  selectedClassId: string;
  setSelectedClassId: (id: string) => void;
  classes: Entity<ClassData>[];
  classesTotal: number;
  classesError: string;
  summary?: WorkspaceSummary;
  providers: ProviderProfile[];
  tasks: Task[];
  sync?: SyncStatus;
  audio: { state: string; recordId?: string; error?: string };
  connectionError: string;
  legacyImport?: LegacyImportResult;
  revision: number;
  refresh: () => void;
  toast: (message: string, tone?: "success" | "error") => void;
  toggleTodo: (todo: Entity<TodoData>) => Promise<void>;
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  setDirty: (id: string, dirty: boolean) => void;
  hasUnsavedChanges: () => boolean;
  subscribeEvent: (listener: (event: AppEvent) => void) => () => void;
}
const Context = createContext<AppContextValue | null>(null);
export function useApp() {
  const value = useContext(Context);
  if (!value) throw new Error("工作台尚未初始化");
  return value;
}

async function listClasses() {
  const items: Entity<ClassData>[] = [];
  for (;;) {
    const page = await request<ListResult<ClassData>>("entity.list", { kind: "class", limit: 500, offset: items.length });
    items.push(...page.items);
    if (items.length >= page.total) return { items, total: page.total };
    if (!page.items.length) throw Error("班级名单在读取时发生变化，请刷新。");
  }
}
export function AppProvider({ children, initialRoute = { page: "today" } }: { children: ReactNode; initialRoute?: Route }) {
  const [route, setRoute] = useState<Route>(initialRoute);
  const [selectedClassId, updateSelectedClassId] = useState(() => {
    try {
      return localStorage.getItem("classmemo.currentClass") || "";
    } catch {
      return "";
    }
  });
  const [classes, setClasses] = useState<Entity<ClassData>[]>([]);
  const [classesTotal, setClassesTotal] = useState(0);
  const [classesError, setClassesError] = useState("");
  const [summary, setSummary] = useState<WorkspaceSummary>();
  const [providers, setProviders] = useState<ProviderProfile[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [sync, setSync] = useState<SyncStatus>();
  const [audio, setAudio] = useState<{
    state: string;
    recordId?: string;
    error?: string;
  }>({ state: "idle" });
  const [connectionError, setConnectionError] = useState("");
  const [legacyImport, setLegacyImport] = useState<LegacyImportResult | undefined>(() => {
    try { return parseLegacyImportResult(JSON.parse(localStorage.getItem("classmemo.lastLegacyImport") || "null")); } catch { return undefined; }
  });
  const [showLegacyImport, setShowLegacyImport] = useState(false);
  const [revision, setRevision] = useState(0);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastIds = useRef(0);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const dirty = useRef(new Set<string>());
  const dirtySource = useRef(Symbol("react-drafts"));
  const listeners = useRef(new Set<(event: AppEvent) => void>());
  const [confirmation, setConfirmation] = useState<ConfirmOptions | null>(null);
  const resolver = useRef<((value: boolean) => void) | null>(null);
  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  const setSelectedClassId = useCallback((id: string) => {
    updateSelectedClassId(id);
    try {
      localStorage.setItem("classmemo.currentClass", id);
    } catch {}
  }, []);
  const toast = useCallback(
    (message: string, tone: "success" | "error" = "success", undo?: Toast["undo"]) => {
      const id = ++toastIds.current;
      // Keep one expandable message. Four persistent summaries can cover the working area on a small screen.
      setToasts((all) => [
        ...all.filter(item => item.message !== message && (!undo || !item.undo) && (message.length <= 80 || item.message.length <= 80)).slice(-2),
        { id, message, tone, undo },
      ]);
      if (!undo && message.length <= 80) {
        const timer = setTimeout(() => {
          setToasts((all) => all.filter((item) => item.id !== id));
          timers.current = timers.current.filter(existing => existing !== timer);
        }, 6500);
        timers.current.push(timer);
      }
    },
    [],
  );
  const toggleTodo = async (todo: Entity<TodoData>) => {
    const saved = await putEntity("todo", { ...todo.data, done: !todo.data.done }, todo);
    refresh();
    const message = saved.data.done ? "已完成" : "已重新打开";
    toast(message + "「" + todo.data.content + "」", "success", async () => {
      await putEntity("todo", todo.data, saved);
      refresh();
      toast("已撤销");
    });
  };
  const confirm = useCallback(
    (options: ConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        resolver.current?.(false);
        resolver.current = resolve;
        setConfirmation(options);
      }),
    [],
  );
  const finishConfirmation = (accepted: boolean) => {
    resolver.current?.(accepted);
    resolver.current = null;
    setConfirmation(null);
  };
  const navigate = useCallback(
    async (next: Route) => {
      if (
        dirty.current.size &&
        !(await confirm({
          title: "还有未保存的修改",
          message: "离开当前页面将放弃尚未保存的内容。",
          cancelLabel: "继续编辑",
          confirmLabel: "放弃修改并离开",
          danger: true,
        }))
      )
        return false;
      if (next.classId !== undefined) setSelectedClassId(next.classId);
      setRoute(next);
      return true;
    },
    [confirm, setSelectedClassId],
  );
  const setDirty = useCallback((id: string, value: boolean) => {
    if (value) dirty.current.add(id);
    else dirty.current.delete(id);
    setWorkspaceDirty(window.classmemo, dirtySource.current, dirty.current.size > 0);
  }, []);
  const hasUnsavedChanges = useCallback(() => dirty.current.size > 0, []);
  const subscribeEvent = useCallback((listener: (event: AppEvent) => void) => {
    listeners.current.add(listener);
    return () => {
      listeners.current.delete(listener);
    };
  }, []);

  useEffect(() => {
    let live = true;
    void Promise.allSettled([
      listClasses()
        .then((result) => {
          if (live) {
            setClasses(result.items);
            setClassesTotal(result.total);
            setClassesError("");
          }
        })
        .catch((error) => {
          if (live) setClassesError(errorMessage(error));
        }),
      request<WorkspaceSummary>("workspace.summary").then((value) => {
        if (live) {
          setSummary(value);
          setConnectionError("");
        }
      }),
      request<ProviderProfile[]>("providers.list").then((value) => {
        if (live) setProviders(value);
      }),
      request<Task[]>("tasks.list").then((value) => {
        if (live) setTasks(value.slice(0, 80));
      }),
      request<SyncStatus>("sync.status").then((value) => {
        if (live) setSync(value);
      }),
      request<{ state: string; recordId?: string }>("audio.status").then(
        (value) => {
          if (live) setAudio(value);
        },
      ),
    ]).then((results) => {
      if (live)
        results.forEach((result, index) => {
          if (result.status === "rejected" && index !== 0)
            console.warn(
              `ClassMemo state ${index}: ${errorMessage(result.reason)}`,
            );
        });
    });
    return () => {
      live = false;
    };
  }, [revision]);
  useEffect(() => {
    let debounce: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = window.classmemo.subscribe((event) => {
      if (event.type === "entity.changed") {
        clearTimeout(debounce);
        debounce = setTimeout(refresh, 120);
      }
      if (event.type === "task.updated" && event.task) {
        const task = event.task;
        setTasks((all) =>
          [task, ...all.filter((item) => item.id !== task.id)].slice(0, 80),
        );
        if (["completed", "failed", "cancelled"].includes(task.status)) {
          refresh();
          if (task.status === "failed")
            toast(task.error || task.message || "后台任务未完成", "error");
        }
      }
      if (event.type === "audio.state") {
        setAudio({
          state: String(event.state || "idle"),
          recordId: event.recordId,
          error: event.error ? String(event.error) : undefined,
        });
        if (["idle", "stopped", "interrupted"].includes(String(event.state)))
          refresh();
      }
      if (event.type.startsWith("sync.")) refresh();
      if (event.type === "worker.unavailable")
        setConnectionError(
          String(
            event.message || event.error || "本地服务暂时不可用，请重新连接。",
          ),
        );
      if (event.type === "operation.error")
        toast(
          String(event.message || event.error || "原生操作未完成，请重试。"),
          "error",
        );
      if (event.type === "legacy.imported") {
        refresh();
        const report = parseLegacyImportResult(event.result);
        if (report) {
          setLegacyImport(report);
          setShowLegacyImport(true);
          try { localStorage.setItem("classmemo.lastLegacyImport", JSON.stringify(report)); } catch {}
        } else toast("旧版数据已导入，但结果摘要无法显示，请检查工作空间。", "error");
      }
      listeners.current.forEach((listener) => listener(event));
    });
    const preventUnload = (event: BeforeUnloadEvent) => {
      if (dirty.current.size) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", preventUnload);
    return () => {
      unsubscribe();
      clearTimeout(debounce);
      timers.current.forEach(clearTimeout);
      window.removeEventListener("beforeunload", preventUnload);
      resolver.current?.(false);
      setWorkspaceDirty(window.classmemo, dirtySource.current, false);
    };
  }, [refresh, toast]);
  const activeTasks = tasks.some(
    (task) => task.status === "running" || task.status === "queued",
  );
  useEffect(() => {
    if (!activeTasks) return;
    let live = true;
    const interval = setInterval(() => {
      void request<Task[]>("tasks.list")
        .then((value) => {
          if (live) {
            setTasks(value.slice(0, 80));
            if (
              !value.some(
                (task) => task.status === "running" || task.status === "queued",
              )
            )
              refresh();
          }
        })
        .catch(() => {});
    }, 4000);
    return () => {
      live = false;
      clearInterval(interval);
    };
  }, [activeTasks, refresh]);
  return (
    <Context.Provider
      value={{
        route,
        navigate,
        selectedClassId,
        setSelectedClassId,
        classes,
        classesTotal,
        classesError,
        summary,
        providers,
        tasks,
        sync,
        audio,
        connectionError,
        legacyImport,
        revision,
        refresh,
        toast,
        toggleTodo,
        confirm,
        setDirty,
        hasUnsavedChanges,
        subscribeEvent,
      }}
    >
      {children}
      {showLegacyImport && legacyImport && <Dialog title="旧版数据导入结果" onClose={() => setShowLegacyImport(false)} footer={<Button tone="primary" onClick={() => setShowLegacyImport(false)}>我已查看</Button>}><LegacyImportReport result={legacyImport} /></Dialog>}
      <div className="toast-stack" aria-live="polite">
        {toasts.map((item) => (
          <div
            className={`toast ${item.tone === "error" ? "error" : ""}`}
            key={item.id}
          >
            {item.tone === "error" ? <AlertCircle /> : <CheckCircle2 />}
            {item.message.length > 80
              ? <details><summary title="展开完整提示">{item.message.slice(0, 42)}…</summary><span>{item.message}</span></details>
              : <span>{item.message}</span>}
            {item.undo && <Button small tone="ghost" onClick={() => {
              setToasts(all => all.filter(t => t.id !== item.id));
              void item.undo?.().catch(error => { refresh(); toast("未能撤销。" + errorMessage(error), "error"); });
            }}>撤销</Button>}
            <IconButton
              icon={X}
              label="关闭通知"
              onClick={() =>
                setToasts((all) => all.filter((t) => t.id !== item.id))
              }
            />
          </div>
        ))}
      </div>
      {confirmation && (
        <Dialog
          title={confirmation.title}
          narrow
          nested
          onClose={() => finishConfirmation(false)}
          footer={
            <>
              <Button onClick={() => finishConfirmation(false)}>
                {confirmation.cancelLabel || "取消"}
              </Button>
              <Button
                tone={confirmation.danger ? "danger" : "primary"}
                onClick={() => finishConfirmation(true)}
              >
                {confirmation.confirmLabel || "确认"}
              </Button>
            </>
          }
        >
          <p className="subtle">{confirmation.message}</p>
        </Dialog>
      )}
    </Context.Provider>
  );
}
