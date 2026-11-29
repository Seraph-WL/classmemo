import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { DesktopBridge, UpdateAction } from '@classmemo/shared';
import { DesktopUpdateSettings } from './DesktopUpdateSettings';

const confirm = vi.hoisted(() => vi.fn());
vi.mock('../app-context', () => ({ useApp: () => ({ confirm }) }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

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
