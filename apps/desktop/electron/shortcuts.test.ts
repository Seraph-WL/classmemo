import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultShortcuts } from '@classmemo/shared';
import { expect, it, vi } from 'vitest';
import { registerShortcuts } from './shortcuts';

it('retains the working shortcut after conflicts and restores device choices on restart', () => {
  const folder = mkdtempSync(join(tmpdir(), 'classmemo-keyboard-'));
  const file = join(folder, 'shortcuts.json');
  const active = new Set<string>();
  const registry = {
    register(key: string) { if (active.has(key)) return false; active.add(key); return true; },
    unregister(key: string) { active.delete(key); },
    isRegistered(key: string) { return active.has(key); },
  };
  const callbacks = { quickNote: vi.fn(), records: vi.fn(), recording: vi.fn() };
  try {
    const preferences = registerShortcuts(registry, file, callbacks);
    active.add('Alt+F8');
    expect(() => preferences.set('records', 'Alt+F8')).toThrow('占用');
    expect(active.has(defaultShortcuts.records)).toBe(true);
    expect(() => preferences.set('records', defaultShortcuts.recording)).toThrow('其他操作');
    expect(() => preferences.set('records', 'CommandOrControl+K')).toThrow('其他操作');
    expect(() => preferences.set('records', 'A')).toThrow();
    expect(preferences.set('records', 'Alt+Shift+F9').records.active).toBe(true);
    expect(active.has(defaultShortcuts.records)).toBe(false);
    preferences.set('recording', '');
    active.clear();
    const restored = registerShortcuts(registry, file, callbacks);
    expect(restored.state()).toEqual({
      quickNote: { accelerator: defaultShortcuts.quickNote, active: true },
      records: { accelerator: 'Alt+Shift+F9', active: true },
      recording: { accelerator: '', active: false },
    });
  } finally { rmSync(folder, { recursive: true, force: true }); }
});
