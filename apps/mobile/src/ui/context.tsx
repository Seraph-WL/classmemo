import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AppState, BackHandler, Keyboard } from "react-native";
import {
  RecordingPresets,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from "expo-audio";
import type {
  AppEvent,
  Attachment,
  ClassData,
  Entity,
  EntityKind,
  ListParams,
  ListResult,
  ProviderProfile,
  RpcMethod,
  SyncStatus,
  Task,
  WorkspaceSummary,
} from "@classmemo/shared";
import type { MobileWorkspace } from "../data/contracts";
import {
  AudioSubmissionError,
  importAudioFile,
  retryAudioAttachment,
} from "./workflows";
import { createForegroundSync } from "./syncScheduler";

export type MobileTab = "home" | "records" | "questions" | "students";
interface Route {
  tab: MobileTab;
  id?: string;
}
interface Confirmation {
  title: string;
  message: string;
  label?: string;
  danger?: boolean;
}
interface PendingAudio {
  uri: string;
  attachment?: Attachment;
  name: string;
  classId?: string;
  providerId?: string;
}
interface MobileApp {
  workspace: MobileWorkspace;
  request: MobileWorkspace["request"];
  revision: number;
  refresh: () => void;
  classes: Entity<ClassData>[];
  classId: string;
  setClassId: (id: string) => void;
  summary?: WorkspaceSummary;
  providers: ProviderProfile[];
  tasks: Task[];
  sync?: SyncStatus;
  route: Route;
  visitedTabs: MobileTab[];
  navigate: (route: Route) => void;
  open: (content: ReactNode) => void;
  close: () => void;
  sheets: { id: number; content: ReactNode }[];
  notify: (text: string) => void;
  confirm: (options: Confirmation) => Promise<boolean>;
  confirmation: Confirmation | null;
  answerConfirm: (answer: boolean) => void;
  notification: string;
  recording: boolean;
  hasRecording: boolean;
  recordingBusy: boolean;
  recordingDuration: number;
  recordingError: string;
  pendingAudio: PendingAudio | null;
  startRecording: (providerId?: string) => Promise<void>;
  stopRecording: () => Promise<void>;
  retryRecording: () => Promise<void>;
}
const Context = createContext<MobileApp | null>(null);
export function useMobile() {
  const value = useContext(Context);
  if (!value) throw new Error("本地工作空间尚未打开");
  return value;
}
export function message(error: unknown) {
  return error instanceof Error
    ? error.message
    : String(error || "操作未完成，请重试。");
}
export const dateString = (date = new Date()) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
export { formatDate } from "./date";

export function MobileProvider({
  workspace,
  children,
}: {
  workspace: MobileWorkspace;
  children: ReactNode;
}) {
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  const [classes, setClasses] = useState<Entity<ClassData>[]>([]);
  const [classId, setClassId] = useState("");
  const [summary, setSummary] = useState<WorkspaceSummary>();
  const [providers, setProviders] = useState<ProviderProfile[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [sync, setSync] = useState<SyncStatus>();
  const syncScheduler = useRef<ReturnType<typeof createForegroundSync> | null>(
    null,
  );
  const [{ route, visitedTabs }, setNavigation] = useState<{ route: Route; visitedTabs: MobileTab[] }>({
    route: { tab: "home" }, visitedTabs: ["home"],
  });
  const [sheets, setSheets] = useState<{ id: number; content: ReactNode }[]>(
    [],
  );
  const layerId = useRef(0);
  const [notification, setNotification] = useState("");
  const notificationTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const confirmationResolver = useRef<((answer: boolean) => void) | null>(null);
  const notify = useCallback((text: string) => {
    if (notificationTimer.current) clearTimeout(notificationTimer.current);
    setNotification(text);
    if (text && text.length <= 80) notificationTimer.current = setTimeout(() => setNotification(""), 5000);
  }, []);
  const confirm = useCallback(
    (options: Confirmation) =>
      new Promise<boolean>((resolve) => {
        Keyboard.dismiss();
        confirmationResolver.current?.(false);
        confirmationResolver.current = resolve;
        setConfirmation(options);
      }),
    [],
  );
  const answerConfirm = useCallback((answer: boolean) => {
    confirmationResolver.current?.(answer);
    confirmationResolver.current = null;
    setConfirmation(null);
  }, []);
  const open = useCallback(
    (content: ReactNode) =>
      setSheets((all) => [...all, { id: ++layerId.current, content }]),
    [],
  );
  const close = useCallback(() => setSheets((all) => all.slice(0, -1)), []);
  const navigate = useCallback((next: Route) => {
    Keyboard.dismiss();
    setNavigation(previous => ({
      route: next,
      visitedTabs: previous.visitedTabs.includes(next.tab) ? previous.visitedTabs : [...previous.visitedTabs, next.tab],
    }));
    setSheets([]);
  }, []);
  const [hasRecording, setHasRecording] = useState(false);
  const [recordingError, setRecordingError] = useState("");
  const [recordingBusy, setRecordingBusy] = useState(false);
  const recorderGuard = useRef(false);
  const [pendingAudio, setPendingAudio] = useState<PendingAudio | null>(null);
  const recordingConfig = useRef<{ classId?: string; providerId?: string }>({});
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY, (status) => {
    if (status.hasError)
      setRecordingError(status.error || "录音发生中断，请结束并保存已有音频。");
  });
  const recorderState = useAudioRecorderState(recorder, 500);
  const completeImport = (task: Task) => {
    setPendingAudio(null);
    setRecordingError("");
    setTasks((all) =>
      [task, ...all.filter((item) => item.id !== task.id)].slice(0, 50),
    );
    refresh();
    notify("原始录音已保存，转写在后台处理，可在记录中查看。");
  };
  const startRecording = async (providerId?: string) => {
    if (recorderGuard.current || hasRecording) return;
    recorderGuard.current = true;
    setRecordingBusy(true);
    setRecordingError("");
    try {
      if (pendingAudio) throw new Error("上一段录音尚未保存，请先完成保存。");
      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
        allowsBackgroundRecording: true,
      });
      await recorder.prepareToRecordAsync();
      recordingConfig.current = { classId: classId || undefined, providerId };
      recorder.record();
      setHasRecording(true);
      notify("正在录音，切换页面不会停止录制。");
    } catch (error) {
      setRecordingError(message(error));
    } finally {
      recorderGuard.current = false;
      setRecordingBusy(false);
    }
  };
  const stopRecording = async () => {
    if (recorderGuard.current) return;
    recorderGuard.current = true;
    setRecordingBusy(true);
    setRecordingError("");
    let pending: PendingAudio | null = null;
    try {
      try {
        await recorder.stop();
      } catch (error) {
        if (!recorder.uri) throw error;
      }
      const uri = recorder.uri;
      if (!uri) throw new Error("录音没有返回可读取文件，请检查系统录音权限。");
      pending = {
        uri,
        name: `课堂录音-${dateString()}-${Date.now()}.m4a`,
        ...recordingConfig.current,
      };
      setPendingAudio(pending);
      setHasRecording(false);
      void setAudioModeAsync({
        allowsRecording: false,
        playsInSilentMode: true,
      }).catch(() => {});
      const result = await importAudioFile(workspace, {
        ...pending,
        source: "recording",
        mimeType: "audio/mp4",
      });
      completeImport(result.task);
    } catch (error) {
      if (pending && error instanceof AudioSubmissionError)
        setPendingAudio({ ...pending, attachment: error.attachment });
      setRecordingError(message(error));
    } finally {
      recorderGuard.current = false;
      setRecordingBusy(false);
    }
  };
  const retryRecording = async () => {
    if (!pendingAudio || recorderGuard.current) return;
    recorderGuard.current = true;
    setRecordingBusy(true);
    try {
      const task = pendingAudio.attachment
        ? await retryAudioAttachment(
            workspace,
            pendingAudio.attachment.id,
            pendingAudio.classId,
            pendingAudio.providerId,
            undefined,
            "recording",
          )
        : (
            await importAudioFile(workspace, {
              ...pendingAudio,
              source: "recording",
              mimeType: "audio/mp4",
            })
          ).task;
      completeImport(task);
    } catch (error) {
      if (error instanceof AudioSubmissionError)
        setPendingAudio({ ...pendingAudio, attachment: error.attachment });
      setRecordingError(message(error));
    } finally {
      recorderGuard.current = false;
      setRecordingBusy(false);
    }
  };

  useEffect(() => {
    let alive = true;
    void Promise.allSettled([
      (async () => {
        const result: Entity<ClassData>[] = [];
        while (alive) {
          const page = await workspace.request<ListResult<ClassData>>("entity.list", {
            kind: "class", limit: 100, offset: result.length,
          });
          result.push(...page.items);
          if (!page.items.length || result.length >= page.total) break;
        }
        if (alive) setClasses(result);
      })(),
      workspace
        .request<WorkspaceSummary>("workspace.summary")
        .then((result) => {
          if (alive) setSummary(result);
        }),
      workspace.request<ProviderProfile[]>("providers.list").then((result) => {
        if (alive) setProviders(result);
      }),
      workspace.request<Task[]>("tasks.list").then((result) => {
        if (alive) setTasks(result.slice(0, 50));
      }),
      workspace.request<SyncStatus>("sync.status").then((result) => {
        if (alive) setSync(result);
      }),
    ]).then((results) => {
      const failed = results.find((result) => result.status === "rejected");
      if (alive && failed?.status === "rejected")
        notify(message(failed.reason));
    });
    return () => {
      alive = false;
    };
  }, [workspace, revision, notify]);
  useEffect(() => {
    let alive = true;
    const scheduler = createForegroundSync({
      run: async () => {
        const result = await workspace.request<SyncStatus>("sync.run");
        if (alive) {
          setSync(result);
          refresh();
        }
      },
      onError: (error) => {
        if (alive)
          setSync((previous) =>
            previous
              ? { ...previous, status: "error", error: message(error) }
              : previous,
          );
      },
    });
    syncScheduler.current = scheduler;
    scheduler.setForeground(AppState.currentState === "active");
    const state = AppState.addEventListener("change", (next) =>
      scheduler.setForeground(next === "active"),
    );
    return () => {
      alive = false;
      scheduler.dispose();
      state.remove();
      syncScheduler.current = null;
    };
  }, [workspace, refresh]);
  useEffect(() => {
    syncScheduler.current?.setEnabled(!!sync?.enabled);
  }, [sync?.enabled]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const unsubscribe = workspace.subscribe((event) => {
      if (event.type === "entity.changed" || event.type.startsWith("sync.")) {
        clearTimeout(timer);
        timer = setTimeout(refresh, 120);
      }
      if (
        event.type === "entity.changed" ||
        event.type === "attachment.imported"
      )
        syncScheduler.current?.changed();
      if (event.task) {
        const task = event.task;
        setTasks((all) =>
          [task, ...all.filter((item) => item.id !== task.id)].slice(0, 50),
        );
        if (["completed", "failed", "cancelled"].includes(task.status)) {
          refresh();
          if (task.status === "completed") syncScheduler.current?.changed();
          if (task.status === "failed")
            notify(task.error || "后台任务未完成，原始材料仍保留。");
        }
      }
    });
    return () => {
      unsubscribe();
      clearTimeout(timer);
      if (notificationTimer.current) clearTimeout(notificationTimer.current);
      confirmationResolver.current?.(false);
    };
  }, [workspace, refresh, notify]);
  const active = tasks.some((task) =>
    ["queued", "running"].includes(task.status),
  );
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(
      () =>
        void workspace
          .request<Task[]>("tasks.list")
          .then((result) => setTasks(result.slice(0, 50)))
          .catch(() => {}),
      4000,
    );
    return () => clearInterval(timer);
  }, [active, workspace]);
  useEffect(() => {
    if (!confirmation) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      answerConfirm(false);
      return true;
    });
    return () => back.remove();
  }, [confirmation, answerConfirm]);
  return (
    <Context.Provider
      value={{
        workspace,
        request: workspace.request,
        revision,
        refresh,
        classes,
        classId,
        setClassId,
        summary,
        providers,
        tasks,
        sync,
        route,
        visitedTabs,
        navigate,
        open,
        close,
        sheets,
        notify,
        confirm,
        confirmation,
        answerConfirm,
        notification,
        recording: recorderState.isRecording,
        hasRecording,
        recordingBusy,
        recordingDuration: recorderState.durationMillis,
        recordingError,
        pendingAudio,
        startRecording,
        stopRecording,
        retryRecording,
      }}
    >
      {children}
    </Context.Provider>
  );
}

export function useResource<T>(key: string, loader: () => Promise<T>) {
  const { revision } = useMobile();
  const load = useRef(loader);
  load.current = loader;
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [nonce, setNonce] = useState(0);
  const previous = useRef(key);
  const completed = useRef<{ key: string; revision: number; nonce: number } | null>(null);
  useEffect(() => {
    const cached = completed.current;
    if (cached?.key === key && cached.revision === revision && cached.nonce === nonce) return;
    completed.current = null;
    let alive = true;
    if (previous.current !== key) {
      setData(undefined);
      previous.current = key;
    }
    setLoading(true);
    setError("");
    void load
      .current()
      .then((result) => {
        if (alive) {
          completed.current = { key, revision, nonce };
          setData(result);
          setLoading(false);
        }
      })
      .catch((error) => {
        if (alive) {
          setError(message(error));
          setLoading(false);
        }
      });
    return () => {
      alive = false;
    };
  }, [key, revision, nonce]);
  const sameQuery = previous.current === key;
  return {
    data: sameQuery ? data : undefined,
    error: sameQuery ? error : "",
    loading: !sameQuery || loading,
    reload: () => setNonce((value) => value + 1),
  };
}
export function useEntities<T = Record<string, unknown>>(
  kind: EntityKind,
  params: Omit<ListParams, "kind"> = {},
) {
  const app = useMobile();
  const normalized = { kind, limit: 25, offset: 0, ...params };
  return useResource<ListResult<T>>(JSON.stringify(normalized), () =>
    app.request("entity.list", normalized),
  );
}
// A changed search or class starts at page one in the same render as the new query.
export function useFilteredPage(key: string) {
  const [filter, setFilter] = useState(key);
  const [page, setPage] = useState(0);
  if (filter !== key) {
    setFilter(key);
    setPage(0);
  }
  return [page, setPage] as const;
}
export function useDebounced<T>(value: T) {
  const [result, setResult] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setResult(value), 250);
    return () => clearTimeout(timer);
  }, [value]);
  return result;
}
export function useOperation() {
  const app = useMobile();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const run = async <T,>(
    operation: () => Promise<T>,
    success?: string,
  ): Promise<T | undefined> => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await operation();
      if (success && result !== null && result !== false) app.notify(success);
      return result;
    } catch (error) {
      if (alive.current) setError(message(error));
      else app.notify(message(error));
      return undefined;
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  };
  return { busy, error, run };
}
export function useCloseGuard(dirty: boolean, onLeave?: () => void) {
  const app = useMobile();
  return async () => {
    if (
      !dirty ||
      (await app.confirm({
        title: "还有未保存的内容",
        message: "放弃后将丢失本次修改。",
        label: "放弃修改",
        danger: true,
      }))
    )
      (onLeave ?? app.close)();
  };
}
