import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { defaultShortcuts, validShortcut, type ShortcutAction, type ShortcutState } from '@classmemo/shared';

type ShortcutAPI = {
  register(key: string, callback: () => void): boolean;
  unregister(key: string): void;
  isRegistered(key: string): boolean;
};
const actions: ShortcutAction[] = ['records', 'recording', 'quickNote'];

export function registerShortcuts(api: ShortcutAPI, file: string, callbacks: Record<ShortcutAction, () => void>) {
  const keys: Record<ShortcutAction, string> = { ...defaultShortcuts };
  try {
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    for (const action of actions) if (validShortcut(saved[action])) keys[action] = saved[action];
  } catch { /* A new device uses the defaults. */ }
  const registered = new Set<ShortcutAction>();
  for (const action of actions) {
    if (keys[action] && !api.isRegistered(keys[action]) && api.register(keys[action], callbacks[action])) registered.add(action);
  }
  const state = (): ShortcutState => ({
    quickNote: { accelerator: keys.quickNote, active: registered.has('quickNote') },
    records: { accelerator: keys.records, active: registered.has('records') },
    recording: { accelerator: keys.recording, active: registered.has('recording') },
  });
  return {
    state,
    set(action: ShortcutAction, key: string) {
      if (!actions.includes(action) || !validShortcut(key)) throw Error('请选择带有修饰键的字母、数字、空格或功能键。');
      const previous = keys[action];
      if (key === previous && registered.has(action)) return state();
      if (key && (key === 'CommandOrControl+K' || actions.some(other => other !== action && keys[other] === key))) throw Error('该快捷键已用于其他操作。');
      if (key && !api.register(key, callbacks[action])) throw Error('系统或其他应用已占用这个快捷键，请换一组。');
      try {
        writeFileSync(file + '.tmp', JSON.stringify({ ...keys, [action]: key }), { mode: 0o600 });
        renameSync(file + '.tmp', file);
      } catch (error) {
        if (key) api.unregister(key);
        throw error;
      }
      if (registered.has(action) && previous) api.unregister(previous);
      keys[action] = key;
      if (key) registered.add(action); else registered.delete(action);
      return state();
    },
  };
}
