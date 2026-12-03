import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { Entity, EntityKind, ListParams, ListResult } from "@classmemo/shared";
import { useApp } from "./app-context";
import { errorMessage, request } from "./api";

export function useMinuteClock() {
  const [date, setDate] = useState(() => new Date());
  useEffect(() => {
    // Redraw on minute boundaries and when the teacher returns after sleep.
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      clearTimeout(timer);
      const now = new Date();
      setDate(now);
      timer = setTimeout(tick, 60_000 - now.getTime() % 60_000);
    };
    tick();
    window.addEventListener("focus", tick);
    return () => { clearTimeout(timer); window.removeEventListener("focus", tick); };
  }, []);
  return date;
}

export function useResource<T>(
  key: string,
  load: () => Promise<T>,
  { refreshOnWorkspaceChange = true } = {},
) {
  const { revision } = useApp();
  const workspaceRevision = refreshOnWorkspaceChange ? revision : 0;
  const loader = useRef(load);
  loader.current = load;
  const [result, setResult] = useState<{ key: string; data?: T; loading: boolean; error: string }>({
    key, loading: true, error: "",
  });
  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    let live = true;
    setResult(previous => ({ key, loading: true, error: "", data: previous.key === key ? previous.data : undefined }));
    void loader
      .current()
      .then((value) => {
        if (live) setResult({ key, data: value, loading: false, error: "" });
      })
      .catch((err) => {
        if (live) setResult(previous => ({ ...previous, loading: false, error: errorMessage(err) }));
      });
    return () => {
      live = false;
    };
  }, [key, workspaceRevision, reloadKey]);
  return {
    // A new class or query must never render the previous result, even before effects run.
    data: result.key === key ? result.data : undefined,
    loading: result.key !== key || result.loading,
    error: result.key === key ? result.error : "",
    reload: useCallback(() => setReloadKey((value) => value + 1), []),
  };
}
// Notification, search and student-profile links may point at an item deleted on another device.
export function useLinkedEntity<T>(id: string | undefined, open: (item: Entity<T>) => void, kinds: EntityKind[]) {
  const { toast, route } = useApp();
  const onOpen = useRef(open);
  onOpen.current = open;
  const kindKey = kinds.join(",");
  useEffect(() => {
    if (!id) return;
    let active = true;
    void request<Entity<T> | null>("entity.get", { id }).then(item => {
      if (!active) return;
      if (item && !item.deletedAt && kindKey.split(",").includes(item.kind)) onOpen.current(item);
      else toast("这项内容已删除或无法找到。", "error");
    }).catch(error => { if (active) toast(errorMessage(error), "error"); });
    return () => { active = false; };
  }, [route, id, kindKey, toast]);
}

export function useEntities<T>(
  kind: EntityKind,
  params: Omit<ListParams, "kind"> = {},
) {
  const normalized = { limit: 30, offset: 0, ...params, kind };
  return useResource<ListResult<T>>(
    `entities:${JSON.stringify(normalized)}`,
    () => request("entity.list", normalized),
  );
}
export function useDebounced<T>(value: T, delay = 250): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}
export function useOperation() {
  const { toast } = useApp();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const run = useCallback(
    async <T>(
      operation: () => Promise<T>,
      message?: string,
    ): Promise<T | undefined> => {
      if (pending.current) return undefined;
      pending.current = true;
      if (mounted.current) {
        setBusy(true);
        setError("");
      }
      try {
        const result = await operation();
        if (message) toast(message);
        return result;
      } catch (err) {
        if (mounted.current) setError(errorMessage(err));
        else toast(errorMessage(err), "error");
        return undefined;
      } finally {
        pending.current = false;
        if (mounted.current) setBusy(false);
      }
    },
    [toast],
  );
  return { busy, error, run, clearError: () => setError("") };
}
export function useDirty(dirty: boolean) {
  const { setDirty } = useApp();
  const id = useId();
  useEffect(() => {
    setDirty(id, dirty);
    return () => setDirty(id, false);
  }, [dirty, id, setDirty]);
}
export function useConfirmDiscard(dirty: boolean) {
  const { confirm } = useApp();
  useDirty(dirty);
  return () => !dirty || confirm({
    title: "放弃未保存的修改？",
    message: "这次修改还没有保存。",
    cancelLabel: "继续编辑",
    confirmLabel: "放弃修改",
    danger: true,
  });
}

export function useGuardedClose(dirty: boolean, onClose: () => void) {
  const mayDiscard = useConfirmDiscard(dirty);
  return async () => { if (await mayDiscard()) onClose(); };
}
