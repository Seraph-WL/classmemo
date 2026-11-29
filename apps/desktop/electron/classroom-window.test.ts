// @vitest-environment node
import { EventEmitter } from 'node:events';
import { beforeEach, expect, it, vi } from 'vitest';
import { ClassroomWindow } from './classroom-window';

class TestWindow extends EventEmitter {
  webContents = Object.assign(new EventEmitter(), {
    mainFrame: { url: 'file:///classroom.html' }, send: vi.fn(), setWindowOpenHandler: vi.fn(),
  });
  destroyed = false;
  isDestroyed() { return this.destroyed; }
  destroy() { this.destroyed = true; this.emit('closed'); }
  finish!: () => void;
  fail!: (error: Error) => void;
  loadURL() { return new Promise<void>((resolve, reject) => { this.finish = resolve; this.fail = reject; }); }
  isVisible = vi.fn(() => true);
  isMinimized = vi.fn(() => false);
  restore = vi.fn();
  show = vi.fn();
  removeMenu = vi.fn();
}
const windows: TestWindow[] = [];
vi.mock('electron', () => ({
  BrowserWindow: class { constructor() { const win = new TestWindow(); windows.push(win); return win; } },
  nativeTheme: { shouldUseDarkColors: false },
  session: { fromPartition: () => ({ setPermissionRequestHandler: vi.fn(), setPermissionCheckHandler: vi.fn() }) },
}));
const change = vi.fn();
const url = 'file:///classroom.html';
let viewer: ClassroomWindow;
const base = { kind: 'praise', view: 'student', title: '表扬', className: '一班' };
beforeEach(() => { windows.length = 0; viewer = new ClassroomWindow(url, change); });
it('coalesces pending opens, validates before update, and shows only the latest approved public text', async () => {
  const first = viewer.present({ ...base, message: 'first' });
  const second = viewer.present({ ...base, message: 'last', privateNote: 'secret' });
  await expect(viewer.present({ ...base, kind: 'anything' })).rejects.toThrow();
  expect(windows).toHaveLength(1);
  const [win] = windows;
  expect(win.show).not.toHaveBeenCalled();
  win.finish();
  await Promise.all([first, second]);
  expect(win.show).toHaveBeenCalledTimes(1);
  expect(change.mock.calls).toEqual([[true]]);
  expect(win.webContents.send).toHaveBeenLastCalledWith('classmemo:classroom-snapshot', { ...base, message: 'last' });
});
it('ignores completion and failure from a closed load after another window was opened', async () => {
  for (const fail of [false, true]) {
    const stale = viewer.present(base);
    const closed = windows.at(-1)!;
    viewer.close();
    const fresh = viewer.present({ ...base, message: 'new' });
    const open = windows.at(-1)!;
    open.finish(); await fresh;
    if (fail) closed.fail(new Error('cancelled')); else closed.finish();
    await expect(stale).rejects.toThrow();
    expect(closed.show).not.toHaveBeenCalled();
    expect(open.isDestroyed()).toBe(false);
    expect(change).toHaveBeenLastCalledWith(true);
    viewer.close();
  }
});
it('closes on failed load and renderer loss and can reopen with fresh content', async () => {
  const load = viewer.present(base);
  windows[0].fail(new Error('failed'));
  await expect(load).rejects.toThrow();
  expect(windows[0].isDestroyed()).toBe(true);
  expect(change).toHaveBeenLastCalledWith(false);
  const retry = viewer.present({ ...base, kind: 'blank' });
  windows[1].finish(); await retry;
  windows[1].webContents.emit('render-process-gone');
  expect(windows[1].isDestroyed()).toBe(true);
  expect(change).toHaveBeenLastCalledWith(false);
});
it('sends initial content only to the current viewer main frame at its exact URL', async () => {
  const load = viewer.present(base);
  const win = windows[0], contents = win.webContents, frame = contents.mainFrame;
  const request = (sender: unknown, senderFrame: unknown) => viewer.requestSnapshot({ sender, senderFrame } as Electron.IpcMainEvent);
  request({}, frame); request(contents, { url });
  frame.url = url + '#other'; request(contents, frame); frame.url = url;
  expect(contents.send).not.toHaveBeenCalled();
  request(contents, frame);
  expect(contents.send).toHaveBeenCalledTimes(1);
  win.finish(); await load;
  viewer.close();
  contents.send.mockClear(); request(contents, frame);
  expect(contents.send).not.toHaveBeenCalled();
});
it('updates an active viewer and never reopens a closed one for a delayed tick', async () => {
  expect(await viewer.update(base)).toBe(false);
  expect(windows).toHaveLength(0);
  const load = viewer.present(base);
  const update = viewer.update({ ...base, message: 'tick' });
  windows[0].finish(); await load;
  expect(await update).toBe(true);
  expect(windows[0].webContents.send).toHaveBeenLastCalledWith('classmemo:classroom-snapshot', { ...base, message: 'tick' });
  windows[0].destroy();
  expect(await viewer.update(base)).toBe(false);
  expect(windows).toHaveLength(1);
});
it('reveals a hidden or minimized viewer on a new presentation while background updates stay quiet', async () => {
  const first = viewer.present(base);
  const [win] = windows;
  win.finish();
  await first;
  win.show.mockClear();
  win.isMinimized.mockReturnValue(true);
  win.isVisible.mockReturnValue(false);
  await viewer.update(base);
  expect(win.show).not.toHaveBeenCalled();
  expect(win.restore).not.toHaveBeenCalled();
  await viewer.present(base);
  expect(win.show).toHaveBeenCalledTimes(1);
  expect(win.restore).toHaveBeenCalledTimes(1);
});
