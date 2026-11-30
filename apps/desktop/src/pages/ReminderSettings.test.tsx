import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { AppEvent, DesktopReminderState } from '@classmemo/shared';
import { ReminderSettings } from './ReminderSettings';

const defaults: DesktopReminderState = {
  supported: true, preferences: { todos: false, lessons: false, todoTime: '08:00', leadMinutes: 10 },
};
function desktop(platform: string, initial = defaults) {
  let listener: ((event: AppEvent) => void) | undefined;
  const api = {
    platform,
    getReminders: vi.fn(async () => initial),
    setReminders: vi.fn(),
    testReminder: vi.fn(async () => {}),
    openReminderSettings: vi.fn(async () => {}),
    subscribe: (callback: (event: AppEvent) => void) => {
      listener = callback;
      return () => { listener = undefined; };
    },
  };
  vi.stubGlobal('classmemo', api);
  return { api, emit: (event: AppEvent) => act(() => listener?.(event)) };
}
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('opens macOS settings on click and refreshes saved preferences on return without sending a notification', async () => {
  const { api } = desktop('darwin');
  render(<ReminderSettings />);
  const open = await screen.findByRole('button', { name: '打开系统通知设置' });
  expect(screen.getByText(/权限状态以系统设置为准/)).toBeTruthy();
  expect(api.openReminderSettings).not.toHaveBeenCalled();
  fireEvent.click(open);
  await screen.findByText('调整权限后，可在这里发送测试提醒。');
  expect(api.openReminderSettings.mock.calls).toEqual([[]]);
  api.getReminders.mockResolvedValueOnce({ ...defaults, preferences: { ...defaults.preferences, todos: true } });
  fireEvent.focus(window);
  await waitFor(() => expect((screen.getByLabelText('待办到期提醒') as HTMLInputElement).checked).toBe(true));
  expect(api.testReminder).not.toHaveBeenCalled();
  expect(api.setReminders).not.toHaveBeenCalled();
});

it('keeps settings and retry available after a denied test or a late delivery failure', async () => {
  const { api, emit } = desktop('win32');
  api.testReminder.mockRejectedValueOnce(Error('系统未能显示通知。'));
  render(<ReminderSettings />);
  const test = await screen.findByRole('button', { name: '发送测试提醒' });
  fireEvent.click(test);
  expect((await screen.findByRole('alert')).textContent).toContain('系统未能显示通知');
  expect(screen.getByRole('button', { name: '打开系统通知设置' }).hasAttribute('disabled')).toBe(false);
  fireEvent.click(test);
  await screen.findByText(/已请求发送测试提醒/);
  emit({ type: 'reminders.error', message: '通知发送失败，请检查系统设置。' });
  expect(screen.queryByText(/已请求发送测试提醒/)).toBeNull();
  expect(screen.getByRole('alert').textContent).toContain('检查系统设置');
  api.openReminderSettings.mockRejectedValueOnce(Error('请按上方路径手动打开。'));
  fireEvent.click(screen.getByRole('button', { name: '打开系统通知设置' }));
  await screen.findByText('请按上方路径手动打开。');
  expect(screen.getByText(/设置 → 系统 → 通知/)).toBeTruthy();
});

it('guides the teacher to settings after enabling reminders without opening settings or posting a test automatically', async () => {
  const { api } = desktop('darwin');
  api.setReminders.mockResolvedValue({ ...defaults, preferences: { ...defaults.preferences, lessons: true } });
  render(<ReminderSettings />);
  await screen.findByText(/首次开启下方任一提醒/);
  fireEvent.click(screen.getByRole('checkbox', { name: '课前提醒' }));
  await screen.findByText(/如果之前选过「不允许」/);
  expect(api.testReminder).not.toHaveBeenCalled();
  expect(api.openReminderSettings).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '打开系统通知设置' }));
  await screen.findByText('调整权限后，可在这里发送测试提醒。');
});

it('gives manual guidance on Linux and disables reminders when the platform has no notification service', async () => {
  const { api } = desktop('linux');
  render(<ReminderSettings />);
  await screen.findByText(/桌面环境的通知设置/);
  expect(screen.queryByRole('button', { name: '打开系统通知设置' })).toBeNull();
  expect(screen.getByRole('button', { name: '发送测试提醒' })).toBeTruthy();
  api.getReminders.mockResolvedValueOnce({ ...defaults, supported: false });
  fireEvent.focus(window);
  await screen.findByText('此设备当前无法使用系统通知。');
  expect(screen.queryByRole('button', { name: '发送测试提醒' })).toBeNull();
  expect(screen.getByLabelText('待办到期提醒').matches(':disabled')).toBe(true);
});
