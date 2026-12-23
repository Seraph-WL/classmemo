import { EventEmitter } from 'node:events';
import type { AppUpdater } from 'electron-updater';
import { describe, expect, it, vi } from 'vitest';
import { DesktopUpdates, restartBlocker } from './desktop-update';

const release = { isUpdateAvailable: true, updateInfo: { version: '1.1.0', files: [{ url: 'ClassMemo-1.1.0-mac-arm64.zip', sha512: 'hash' }] } };
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
function setup(guard = vi.fn<() => Promise<string | undefined>>().mockResolvedValue(undefined), preview = false, native?: EventEmitter) {
  const engine = Object.assign(new EventEmitter(), {
    autoDownload: true, autoInstallOnAppQuit: true, allowPrerelease: true, allowDowngrade: true,
    checkForUpdates: vi.fn(async () => release), downloadUpdate: vi.fn(async () => []), quitAndInstall: vi.fn(),
  });
  const lock = vi.fn();
  const notify = vi.fn();
  const api = new DesktopUpdates('1.0.0', engine as unknown as AppUpdater, '-arm64.zip', guard, lock, notify, preview, native);
  return { engine, api, lock, notify };
}
describe('desktop updates', () => {
  it('checks and downloads automatically, then waits for restart or normal quit', async () => {
    const { api, engine } = setup();
    expect(await api.handle('install')).toMatchObject({ phase: 'idle' });
    expect(engine).toMatchObject({ autoDownload: false, autoInstallOnAppQuit: true, allowPrerelease: false, allowDowngrade: false });
    await api.handle('check');
    await vi.waitFor(async () => expect(await api.handle('status')).toMatchObject({phase:'ready', version:release.updateInfo.version}));
    expect(engine.downloadUpdate).toHaveBeenCalledTimes(1);
    expect(await api.handle('status')).toMatchObject({ phase: 'ready' });
    expect(engine.quitAndInstall).not.toHaveBeenCalled();
    await api.handle('install'); await api.handle('install');
    expect(engine.quitAndInstall).toHaveBeenCalledTimes(1);
  });
  it('quietly prepares a verified update and preserves the ready state until the user quits', async () => {
    vi.useFakeTimers();
    const { api, engine } = setup();
    try {
      api.startAutomaticChecks();
      api.startAutomaticChecks();
      await vi.advanceTimersByTimeAsync(30_000);
      expect(await api.handle('check')).toMatchObject({ phase: 'ready' });
      expect(engine.downloadUpdate).toHaveBeenCalledTimes(1);
      expect(engine.quitAndInstall).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(6 * 60 * 60_000);
      expect(engine.checkForUpdates).toHaveBeenCalledTimes(1);
    } finally { api.stopAutomaticChecks(); vi.useRealTimers(); }
  });
  it('keeps checking after a missing release manifest, and records real checks', async () => {
    vi.useFakeTimers();
    const { api, engine } = setup();
    try {
      engine.checkForUpdates.mockRejectedValueOnce(Object.assign(Error('no manifest'), { code: 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND' }));
      expect((await api.handle('status')).lastCheckAt).toBeUndefined();
      api.startAutomaticChecks();
      await vi.advanceTimersByTimeAsync(30_000);
      expect(await api.handle('status')).toMatchObject({ phase: 'unpublished', lastCheckAt: Date.now() });
      await vi.advanceTimersByTimeAsync(6 * 60 * 60_000);
      expect(await api.handle('status')).toMatchObject({ phase: 'ready', lastCheckAt: Date.now() });
    } finally { api.stopAutomaticChecks(); vi.useRealTimers(); }
  });
  it('rechecks after a long sleep without repeating a recent manual check on startup or wake', async () => {
    vi.useFakeTimers();
    const {api, engine} = setup(undefined, true);
    try {
      api.startAutomaticChecks();
      await api.handle('check');
      await vi.advanceTimersByTimeAsync(30_000);
      api.checkWhenDue();
      expect(engine.checkForUpdates).toHaveBeenCalledTimes(1);
      vi.setSystemTime(Date.now() + 7 * 60 * 60_000);
      api.checkWhenDue();
      api.checkWhenDue();
      expect(engine.checkForUpdates).toHaveBeenCalledTimes(2);
    } finally { api.stopAutomaticChecks(); vi.useRealTimers(); }
  });
  it('discovers formal releases from a local Mac preview without scheduling a native replacement', async () => {
    const { api, engine } = setup(undefined, true);
    await api.handle('check');
    const result = await api.handle('download');
    expect(result).toMatchObject({ phase: 'available', preview: true, version: release.updateInfo.version });
    expect(engine.autoInstallOnAppQuit).toBe(false);
    expect(engine.downloadUpdate).not.toHaveBeenCalled();
    await api.handle('install');
    expect(engine.quitAndInstall).not.toHaveBeenCalled();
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
    await vi.waitFor(async () => expect(await api.handle('status')).toMatchObject({ phase: 'ready' }));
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
    expect(restartBlocker(false, false, 'idle', [{status:'running'}], 'idle')).toMatch(/任务/);
    expect(restartBlocker(true, false, 'idle', [], 'idle')).toMatch(/草稿/);
    expect(restartBlocker(false, false, 'interrupted', [], 'idle')).toMatch(/录音/);
    expect(restartBlocker(false, false, 'idle', [{status:'queued'}], 'idle')).toMatch(/任务/);
    expect(restartBlocker(false, false, 'idle', [], 'syncing')).toMatch(/同步/);
    expect(restartBlocker(false, true, 'idle', [], 'idle')).toMatch(/工作台/);
    expect(restartBlocker(false, false, 'idle', [], 'idle')).toBeUndefined();
  });
  it('withdraws a prepared update if native verification subsequently rejects it', async () => {
    const { api, engine } = setup();
    await api.handle('check');
    await vi.waitFor(async () => expect(await api.handle('status')).toMatchObject({ phase: 'ready' }));
    engine.emit('error', Error('code signature invalid'));
    expect(await api.handle('install')).toMatchObject({ phase: 'error', detail: expect.stringContaining('签名') });
    expect(engine.quitAndInstall).not.toHaveBeenCalled();
  });
  it('waits for native Mac verification after transfer and can recover from a rejected archive', async () => {
    const native = new EventEmitter();
    const { api, engine, notify } = setup(undefined, false, native);
    await api.handle('check');
    await vi.waitFor(async () => expect(await api.handle('status')).toMatchObject({ phase: 'verifying' }));
    expect(await api.handle('install')).toMatchObject({ phase: 'verifying' });
    expect(notify).not.toHaveBeenCalled();
    engine.emit('error', Error('code signature invalid'));
    native.emit('update-downloaded');
    expect(await api.handle('install')).toMatchObject({ phase: 'error' });
    expect(engine.quitAndInstall).not.toHaveBeenCalled();
    await api.handle('check');
    native.emit('update-downloaded');
    await vi.waitFor(async () => expect(await api.handle('status')).toMatchObject({ phase: 'ready' }));
    expect(notify).toHaveBeenCalledExactlyOnceWith(release.updateInfo.version);
  });
  it('ignores completion of a failed transfer while retrying the same version', async () => {
    const { api, engine, notify } = setup();
    const first = deferred<never[]>(), second = deferred<never[]>();
    engine.downloadUpdate.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    await api.handle('check');
    engine.emit('error', Error('transfer failed'));
    await api.handle('check');
    first.resolve([]);
    await first.promise;
    expect(await api.handle('install')).toMatchObject({ phase: 'downloading' });
    second.resolve([]);
    await second.promise;
    expect(await api.handle('status')).toMatchObject({ phase: 'ready' });
    expect(notify).toHaveBeenCalledExactlyOnceWith(release.updateInfo.version);
  });
  it('does not restart or restore a rejected archive during the pre-restart checks', async () => {
    for (const blocker of [undefined, '请保存草稿。']) {
      const preparation = deferred<string | undefined>();
      const { api, engine, lock } = setup(vi.fn(() => preparation.promise));
      await api.handle('check');
      await vi.waitFor(async () => expect(await api.handle('status')).toMatchObject({ phase: 'ready' }));
      const installing = api.handle('install');
      expect(lock).toHaveBeenLastCalledWith(true);
      engine.emit('error', Error('code signature invalid'));
      preparation.resolve(blocker);
      expect(await installing).toMatchObject({ phase: 'error' });
      expect(lock).toHaveBeenLastCalledWith(false);
      expect(engine.quitAndInstall).not.toHaveBeenCalled();
    }
  });
  it('retains a verified download if the workspace cannot report its restart status', async () => {
    const guard = vi.fn<() => Promise<string | undefined>>()
      .mockRejectedValueOnce(Error('worker unavailable')).mockResolvedValueOnce(undefined);
    const { api, engine, lock } = setup(guard);
    await api.handle('check');
    await vi.waitFor(async () => expect(await api.handle('status')).toMatchObject({ phase: 'ready' }));
    expect(await api.handle('install')).toMatchObject({ phase: 'ready', detail: expect.stringContaining('更新已保留') });
    expect(lock).toHaveBeenLastCalledWith(false);
    expect(engine.quitAndInstall).not.toHaveBeenCalled();
    await api.handle('install');
    expect(engine.quitAndInstall).toHaveBeenCalledOnce();
    expect(engine.downloadUpdate).toHaveBeenCalledOnce();
  });
  it('removes the preview reminder if a replacement feed lacks a matching archive', async () => {
    const { api, engine, notify } = setup(undefined, true);
    await api.handle('check');
    expect(notify).toHaveBeenLastCalledWith(release.updateInfo.version);
    engine.checkForUpdates.mockResolvedValueOnce({ ...release, updateInfo: { ...release.updateInfo, files: [] } });
    await api.handle('check');
    expect(await api.handle('status')).toMatchObject({ phase: 'error' });
    expect(notify).toHaveBeenLastCalledWith('');
  });
});
