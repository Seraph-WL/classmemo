export const defaultShortcuts = {
  quickNote: 'CommandOrControl+Alt+J',
  records: 'CommandOrControl+Shift+M',
  recording: 'CommandOrControl+Shift+Space',
} as const;
export type ShortcutAction = keyof typeof defaultShortcuts;
export type ShortcutState = Record<ShortcutAction, { accelerator: string; active: boolean }>;

export function validShortcut(value: unknown): value is string {
  return typeof value === 'string' && (value === '' ||
    /^(?:(?:CommandOrControl(?:\+Alt)?|Alt)(?:\+Shift)?\+)(?:[A-Z0-9]|Space|F(?:[1-9]|1[0-9]|2[0-4]))$/.test(value));
}

export interface FnHoldState {
  supported: boolean;
  enabled: boolean;
  status: 'unsupported' | 'off' | 'starting' | 'ready' | 'input-permission' | 'microphone' | 'error' | 'suspended';
  message?: string;
}
