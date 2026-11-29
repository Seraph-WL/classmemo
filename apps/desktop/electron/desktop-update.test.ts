import { EventEmitter } from 'node:events';
import type { AppUpdater } from 'electron-updater';
import { describe, expect, it, vi } from 'vitest';
import { DesktopUpdates, restartBlocker } from './desktop-update';

const release = { isUpdateAvailable: true, updateInfo: { version: '1.1.0', files: [{ url: 'ClassMemo-1.1.0-mac-arm64.zip', sha512: 'hash' }] } };
function setup(guard = vi.fn<() => Promise<string | undefined>>().mockResolvedValue(undefined)) {
  const engine = Object.assign(new EventEmitter(), {
    autoDownload: true, autoInstallOnAppQuit: true, allowPrerelease: true, allowDowngrade: true,
    checkForUpdates: vi.fn(async () => release), downloadUpdate: vi.fn(async () => []), quitAndInstall: vi.fn(),
  });
  const lock = vi.fn();
  const api = new DesktopUpdates('1.0.0', engine as unknown as AppUpdater, '-arm64.zip', guard, lock);
  return { engine, api, lock };
}
describe('manual desktop updates', () => {
  it('checks, downloads, and installs only after distinct actions', async () => {
    const { api, engine } = setup();
    expect(await api.handle('install')).toMatchObject({ phase: 'idle' });
    expect(engine).toMatchObject({ autoDownload: false, autoInstallOnAppQuit: false, allowPrerelease: false, allowDowngrade: false });
    await api.handle('check');
    expect(await api.handle('status')).toMatchObject({ phase: 'available', version: release.updateInfo.version });
    expect(engine.downloadUpdate).not.toHaveBeenCalled();
    await api.handle('download');
    expect(await api.handle('status')).toMatchObject({ phase: 'ready' });
    expect(engine.quitAndInstall).not.toHaveBeenCalled();
    await api.handle('install'); await api.handle('install');
    expect(engine.quitAndInstall).toHaveBeenCalledTimes(1);
  });
  it('retains the download when work is in progress and unlocks when native install fails', async () => {
    const guard = vi.fn<() => Promise<string | undefined>>().mockResolvedValueOnce('请保存草稿。').mockResolvedValueOnce(undefined);
    const { api, engine, lock } = setup(guard);
    await api.handle('check'); await api.handle('download');
    expect(await api.handle('install')).toMatchObject({ phase: 'ready', detail: '请保存草稿。' });
    expect(engine.quitAndInstall).not.toHaveBeenCalled();
    expect(lock).toHaveBeenLastCalledWith(false);
    await api.handle('install');
    engine.emit('error', Error('code signature invalid'));
    expect(lock).toHaveBeenLastCalledWith(false);
    expect(await api.handle('status')).toMatchObject({ phase: 'error', detail: expect.stringContaining('签名') });
    await api.handle('check');
    expect(await api.handle('status')).toMatchObject({ phase: 'available' });
  });
  it('rejects wrong-architecture feeds, missing checksums and unknown actions', async () => {
    const { api, engine } = setup();
    for (const file of [{url:'classmemo-x64.zip',sha512:'hash'}, {url:'classmemo-arm64.zip',sha512:''}]) {
      engine.checkForUpdates.mockResolvedValueOnce({ ...release, updateInfo: { ...release.updateInfo, files: [file] } });
      await api.handle('check'); await api.handle('download');
      expect(await api.handle('status')).toMatchObject({ phase: 'error' });
    }
    expect(engine.downloadUpdate).not.toHaveBeenCalled();
    await expect(api.handle('bad' as never)).rejects.toThrow();
  });
  it('protects saved and pending work before restarting', () => {
    expect(restartBlocker(true, false, 'idle', [], 'idle')).toMatch(/草稿/);
    expect(restartBlocker(false, false, 'interrupted', [], 'idle')).toMatch(/录音/);
    expect(restartBlocker(false, false, 'idle', [{status:'queued'}], 'idle')).toMatch(/任务/);
    expect(restartBlocker(false, false, 'idle', [], 'syncing')).toMatch(/同步/);
    expect(restartBlocker(false, true, 'idle', [], 'idle')).toMatch(/工作台/);
    expect(restartBlocker(false, false, 'idle', [], 'idle')).toBeUndefined();
  });
});
