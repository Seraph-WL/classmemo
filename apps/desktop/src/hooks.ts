import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { EntityKind, ListParams, ListResult } from "@classmemo/shared";
import { useApp } from "./app-context";
import { errorMessage, request } from "./api";

export function useResource<T>(
  key: string,
  load: () => Promise<T>,
  { refreshOnWorkspaceChange = true } = {},
) {
  const { revision } = useApp();
  const workspaceRevision = refreshOnWorkspaceChange ? revision : 0;
  const loader = useRef(load);
  loader.current = load;
  const [data, setData] = useState<T>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const keyRef = useRef(key);
  const sequence = useRef(0);
  useEffect(() => {
    let live = true;
    const requestId = ++sequence.current;
    if (keyRef.current !== key) {
      keyRef.current = key;
      setData(undefined);
    }
    setLoading(true);
    setError("");
    void loader
      .current()
      .then((value) => {
        if (live && requestId === sequence.current) {
          setData(value);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (live && requestId === sequence.current) {
          setError(errorMessage(err));
          setLoading(false);
        }
      });
    return () => {
      live = false;
    };
  }, [key, workspaceRevision, reloadKey]);
  return {
    data,
    loading,
    error,
    reload: useCallback(() => setReloadKey((value) => value + 1), []),
  };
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
export function useGuardedClose(dirty: boolean, onClose: () => void) {
  const { confirm } = useApp();
  useDirty(dirty);
  return async () => {
    if (
      !dirty ||
      (await confirm({
        title: "保留未保存的内容？",
        message:
          "当前修改还没有保存。选择继续编辑可保留内容，放弃后将无法恢复。",
        confirmLabel: "放弃修改",
        danger: true,
      }))
    )
      onClose();
  };
}
