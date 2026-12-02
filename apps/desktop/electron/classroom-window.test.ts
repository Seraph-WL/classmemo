// @vitest-environment node
import { EventEmitter } from 'node:events';
import { beforeEach, expect, it, vi } from 'vitest';
import { ClassroomWindow } from './classroom-window';

class TestWindow extends EventEmitter {
  webContents = Object.assign(new EventEmitter(), {
    mainFrame: { url: 'file:///classroom.html' }, send: vi.fn(), setWindowOpenHandler: vi.fn(),
  });
  destroyed = false;
  full = false;
  bounds = { x: 0, y: 0, width: 1000, height: 700 };
  getBounds = () => this.bounds;
  setBounds = vi.fn(bounds => { this.bounds = bounds; });
  isFullScreen = () => this.full;
  setFullScreen = vi.fn((value: boolean) => { this.full = value; this.emit(value ? 'enter-full-screen' : 'leave-full-screen'); });
  isDestroyed() { return this.destroyed; }
  destroy() { this.destroyed = true; this.emit('closed'); }
  finish!: () => void;
  fail!: (error: Error) => void;
  loadURL() { return new Promise<void>((resolve, reject) => { this.finish = resolve; this.fail = reject; }); }
  isVisible = vi.fn(() => true);
  isMinimized = vi.fn(() => false);
  restore = vi.fn();
  focus = vi.fn();
  show = vi.fn();
  showInactive = vi.fn();
  removeMenu = vi.fn();
}
const windows: TestWindow[] = [];
const displays = [0, 1, 2].map(i => ({ id: i, internal: i === 0, bounds: { x: i * 1600, y: 0, width: 1600, height: 900 }, workArea: { x: i * 1600, y: 0, width: 1600, height: 900 } }));
vi.mock('electron', () => ({
  BrowserWindow: class { constructor(options: Electron.BrowserWindowConstructorOptions) { const win = new TestWindow(); Object.assign(win.bounds, options); windows.push(win); return win; } },
  screen: {
    getPrimaryDisplay: () => displays[0], getAllDisplays: () => displays,
    getDisplayMatching: ({ x }: Electron.Rectangle) => displays.find(d => x >= d.workArea.x && x < d.workArea.x + d.workArea.width) || displays[0],
  },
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

it('uses another display for fullscreen, reuses a manually placed projector and preserves its mode on content updates', async () => {
  const opening = viewer.present(base, 'fullscreen', displays[0].workArea);
  const win = windows[0]; win.finish(); await opening;
  expect(win.bounds.x).toBeGreaterThanOrEqual(displays[1].workArea.x);
  expect(win.full).toBe(true);
  await viewer.present(base, 'windowed', displays[0].workArea);
  expect(win.full).toBe(false);
  win.bounds = displays[2].workArea;
  await viewer.present(base, 'fullscreen', displays[0].workArea);
  await viewer.present({ ...base, title: '下一项' });
  expect(windows).toHaveLength(1);
  expect(win.bounds.x).toBe(displays[2].workArea.x);
  expect(win.full).toBe(true);
  viewer.setFullscreen({ sender: {}, senderFrame: {} } as Electron.IpcMainEvent, false);
  expect(win.full).toBe(true);
  viewer.setFullscreen({ sender: win.webContents, senderFrame: win.webContents.mainFrame } as unknown as Electron.IpcMainEvent, false);
  expect(win.full).toBe(false);
});

it('opens a teaching task on another display without taking teacher focus and reuses its content in windowed mode', async () => {
  const task = { ...base, kind: 'slide', title: '随堂练习', message: '解方程' };
  const opening = viewer.present(task, undefined, displays[0].workArea);
  const win = windows[0]; win.finish(); await opening;
  expect(win.full).toBe(true);
  expect(win.bounds.x).toBeGreaterThanOrEqual(displays[1].workArea.x);
  expect(win.showInactive).toHaveBeenCalledTimes(1);
  expect(viewer.coversDisplay(displays[0].workArea)).toBe(false);
  expect(viewer.coversDisplay(displays[1].workArea)).toBe(true);
  const event = { sender: win.webContents, senderFrame: win.webContents.mainFrame } as unknown as Electron.IpcMainEvent;
  viewer.setFullscreen(event, false);
  expect(viewer.coversDisplay(displays[1].workArea)).toBe(false);
  await viewer.present({ ...task, title: '下一题' }, undefined, displays[0].workArea);
  expect(win.full).toBe(false);
  viewer.setFullscreen(event, true);
  expect(win.full).toBe(true);
  const snapshots = win.webContents.send.mock.calls.filter(([channel]) => channel === 'classmemo:classroom-snapshot');
  expect(snapshots.at(-1)?.[1]).toMatchObject({ kind: 'slide', title: '下一题' });
});

it('protects the current display during a native fullscreen transition started by the viewer', async () => {
  const opening = viewer.present(base, 'windowed', displays[0].workArea);
  const win = windows[0];
  win.finish(); await opening;
  const event = { sender: win.webContents, senderFrame: win.webContents.mainFrame } as unknown as Electron.IpcMainEvent;
  win.setFullScreen.mockImplementationOnce(() => {});
  viewer.setFullscreen(event, true);
  expect(win.isFullScreen()).toBe(false);
  expect(viewer.coversDisplay(displays[0].workArea)).toBe(true);
  expect(viewer.coversDisplay(displays[1].workArea)).toBe(false);
  win.isVisible.mockReturnValue(false);
  expect(viewer.coversDisplay(displays[0].workArea)).toBe(false);
});

it('reports a local preview for mirrored desktops and ends a public window when its assigned screen disconnects', async () => {
  const teacher = displays[0].workArea;
  const open = viewer.present(base, undefined, teacher);
  windows[0].finish(); await open;
  expect(viewer.displays(teacher)).toEqual({extended:true,viewer:'extended'});
  viewer.displayRemoved(2);
  expect(viewer.isPresenting).toBe(true);
  viewer.displayRemoved(1);
  expect(viewer.isPresenting).toBe(false);
  const offsets = displays.map(d => d.bounds.x);
  try {
    for (const d of displays) d.bounds.x = 0;
    const preview = viewer.present(base, undefined, teacher);
    windows[1].finish(); await preview;
    expect(viewer.displays(teacher)).toEqual({extended:false,viewer:'local'});
    expect(windows[1].setFullScreen).not.toHaveBeenCalled();
  } finally {
    displays.forEach((d,i) => { d.bounds.x = offsets[i]; });
  }
});
