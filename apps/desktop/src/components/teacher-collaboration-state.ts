import { useCallback, useEffect, useRef, useState } from "react";
import type { TeacherCollaborationRequest, TeacherCollaborationResult } from "@classmemo/shared";
import { bridge, errorMessage } from "../api";
import { useApp } from "../app-context";

export async function teacherRequest(request: TeacherCollaborationRequest) {
  const api = bridge();
  if (!api.teacherCollaboration) throw Error("当前桌面版本未提供教师协作。");
  return api.teacherCollaboration(request);
}

export function useTeacherCollaboration() {
  const { toast } = useApp();
  const notify = useRef(toast);
  notify.current = toast;
  const [state, setState] = useState<TeacherCollaborationResult>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const mounted = useRef(false);
  const sequence = useRef(0);
  const run = useCallback(async (request: TeacherCollaborationRequest, silent = false) => {
    if (pending.current) return;
    const ticket = ++sequence.current;
    if (!silent) {
      pending.current = true;
      setBusy(true);
      setError("");
    }
    try {
      const result = await teacherRequest(request);
      if (!mounted.current || sequence.current !== ticket) return;
      if (result.packageMessage) notify.current(result.packageMessage);
      setState({ members: result.members, memberships: result.memberships, items: result.items, outbox: result.outbox });
      setError("");
      return result;
    } catch (e) {
      if (mounted.current && sequence.current === ticket) setError(errorMessage(e));
    } finally {
      if (!silent) {
        pending.current = false;
        if (mounted.current) setBusy(false);
      }
    }
  }, []);
  useEffect(() => {
    mounted.current = true;
    void run({ op: "state" }, true);
    return () => { mounted.current = false; sequence.current++; };
  }, [run]);
  const paired = !!state && (state.memberships.length > 0 || state.members.length > 0);
  useEffect(() => {
    if (!paired) return;
    let checking = false;
    const refresh = async () => {
      if (document.hidden || checking || pending.current) return;
      checking = true;
      try { await run({ op: "sync" }, true); } finally { checking = false; }
    };
    const timer = window.setInterval(refresh, 20_000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [paired, run]);
  return { state, busy, error, run };
}
export type TeacherCollaborationModel = ReturnType<typeof useTeacherCollaboration>;
