import type { DesktopBridge } from "@classmemo/shared";

// Each surface owns one source. A saved React form must not clear a pending
// upstream write (and a saved upstream write must not clear an open React form).
const sources = new WeakMap<DesktopBridge, Set<string | symbol>>();
export function setWorkspaceDirty(bridge: DesktopBridge, source: string | symbol, dirty: boolean) {
  let active = sources.get(bridge);
  if (!active) sources.set(bridge, active = new Set());
  const wasDirty = active.size > 0;
  if (dirty) active.add(source); else active.delete(source);
  if (wasDirty !== (active.size > 0)) bridge.setUnsavedChanges?.(active.size > 0);
}
export function hasWorkspaceDirty(bridge: DesktopBridge) {
  return !!sources.get(bridge)?.size;
}
