// Preferences are per teacher workspace on this device.
export interface DesktopReminderPreferences {
  todos: boolean;
  lessons: boolean;
  todoTime: string;
  leadMinutes: number;
}
export interface DesktopReminderState {
  supported: boolean;
  preferences: DesktopReminderPreferences;
  error?: string;
}
