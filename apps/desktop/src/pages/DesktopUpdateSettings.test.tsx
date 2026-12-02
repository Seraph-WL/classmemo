import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { DesktopBridge, UpdateAction } from '@classmemo/shared';
import { DesktopUpdateSettings, TodayUpdateNotice } from './DesktopUpdateSettings';

const {confirm, navigate, subscribeEvent} = vi.hoisted(() => ({
  confirm:vi.fn(), navigate:vi.fn(), subscribeEvent:vi.fn(() => () => {}),
}));
vi.mock('../app-context', () => ({ useApp: () => ({ confirm, navigate, subscribeEvent }) }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

it('defers a ready version for the day across visits and opens settings without installing', async () => {
  const updateDesktop = vi.fn(async () => ({current:'1.0.0', phase:'ready', version:'1.1.0'}));
  vi.stubGlobal('classmemo', {updateDesktop});
  localStorage.clear();
  const notice = render(<TodayUpdateNotice day="2026-12-02" />);
  fireEvent.click(await screen.findByRole('button', {name:'明天再说'}));
  notice.unmount();
  const next = render(<TodayUpdateNotice day="2026-12-02" />);
  await waitFor(() => expect(updateDesktop).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole('button', {name:'查看更新'})).toBeNull();
  next.rerender(<TodayUpdateNotice day="2026-12-03" />);
  fireEvent.click(await screen.findByRole('button', {name:'查看更新'}));
  expect(navigate).toHaveBeenCalledWith({page:'settings', action:'update'});
  expect(updateDesktop.mock.calls).toEqual([['status'], ['status']]);
  localStorage.clear();
});

it('loads the installed version without initiating a network check', async () => {
  const updateDesktop = vi.fn(async () => ({current: '1.0.0', phase: 'idle'}));
  vi.stubGlobal('classmemo', { updateDesktop });
  render(<DesktopUpdateSettings />);
  await screen.findByText('当前版本 1.0.0');
  expect(updateDesktop.mock.calls).toEqual([['status']]);
  expect(screen.queryByRole('button', {name: '下载更新'})).toBeNull();
  fireEvent.click(screen.getByRole('button', {name: '检查更新'}));
  await waitFor(() => expect(updateDesktop).toHaveBeenCalledWith('check'));
});

it('requires an explicit restart confirmation before invoking the native installer', async () => {
  const updateDesktop = vi.fn<NonNullable<DesktopBridge['updateDesktop']>>(async (action: UpdateAction) => ({
    current: '1.0.0', phase: 'ready', version: '1.1.0', detail: action === 'install' ? '请先保存草稿。' : undefined,
  }));
  vi.stubGlobal('classmemo', { updateDesktop });
  confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  render(<DesktopUpdateSettings />);
  const restart = await screen.findByRole('button', {name: '重启并安装'});
  fireEvent.click(restart);
  await waitFor(() => expect(restart.hasAttribute('disabled')).toBe(false));
  expect(updateDesktop).not.toHaveBeenCalledWith('install');
  fireEvent.click(restart);
  await screen.findByText('请先保存草稿。');
  expect(updateDesktop.mock.calls.filter(([action]) => action === 'install')).toHaveLength(1);
});

it('keeps a late poll from replacing the result of a manual update check', async () => {
  vi.useFakeTimers();
  try {
    const idle = { current: '1.0.0', phase: 'idle' as const };
    let finishPoll!: (state: typeof idle) => void;
    const updateDesktop = vi.fn<NonNullable<DesktopBridge['updateDesktop']>>()
      .mockResolvedValueOnce(idle)
      .mockImplementationOnce(() => new Promise(resolve => { finishPoll = resolve; }))
      .mockResolvedValueOnce({ current: '1.0.0', phase: 'ready', version: '1.1.0' });
    vi.stubGlobal('classmemo', { updateDesktop });
    await act(async () => { render(<DesktopUpdateSettings />); });
    await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '检查更新' })); });
    await act(async () => { finishPoll(idle); });
    expect(updateDesktop.mock.calls).toEqual([['status'], ['status'], ['check']]);
    expect(screen.getByRole('button', { name: '重启并安装' })).toBeTruthy();
  } finally { vi.useRealTimers(); }
});
