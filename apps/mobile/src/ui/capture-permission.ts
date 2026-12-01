import { useEffect, useRef, useState } from "react";
import { AppState, Linking, Platform } from "react-native";

type Permission = { granted: boolean; canAskAgain: boolean };
type ReadPermission = () => Promise<Permission>;

export function useCapturePermission(name: string, read: ReadPermission, request: ReadPermission) {
  const [permission, setPermission] = useState<Permission>();
  const [error, setError] = useState("");
  const checking = useRef(false);
  const mounted = useRef(true);
  const denied = permission?.granted === false;

  useEffect(() => {
    mounted.current = true;
    const sub = AppState.addEventListener("change", state => {
      // Returning from Settings refreshes the action without starting a recording or opening the camera.
      if (state !== "active" || !denied || checking.current) return;
      void read().then(current => {
        if (mounted.current) { setPermission(current); setError(""); }
      }).catch(() => {
        if (mounted.current) setError("暂时无法读取权限，可再试一次。");
      });
    });
    return () => { mounted.current = false; sub.remove(); };
  }, [denied, read]);

  async function allow() {
    if (checking.current) return false;
    checking.current = true;
    try {
      const previous = await read();
      if (!mounted.current) return false;
      const result = !previous.granted && previous.canAskAgain ? await request() : previous;
      if (!mounted.current) return false;
      setPermission(result);
      setError("");
      return result.granted;
    } catch {
      if (mounted.current) setError("暂时无法读取" + name + "权限，请重试。");
      return false;
    } finally {
      checking.current = false;
    }
  }
  async function openSettings() {
    try { await Linking.openSettings(); }
    catch {
      if (mounted.current) setError(Platform.OS === "ios"
        ? "请在系统设置中找到 ClassMemo，开启" + name + "。"
        : "请打开系统设置中的 ClassMemo 应用信息，在「权限」中开启" + name + "。");
    }
  }
  function dismiss() { setPermission(undefined); setError(""); }
  return { allow, denied, blocked: denied && !permission.canAskAgain, hint: error || (denied ? name + "权限尚未开启。" : ""), openSettings, dismiss };
}
