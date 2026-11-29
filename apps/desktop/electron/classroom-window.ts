import { BrowserWindow, session, nativeTheme, type IpcMainEvent } from 'electron';
import { join } from 'node:path';
import { sanitizeClassroomSnapshot, type ClassroomSnapshot } from '@classmemo/shared';

interface Viewer {
  window: BrowserWindow;
  snapshot: ClassroomSnapshot;
  ready: Promise<void>;
  loaded: boolean;
}

export class ClassroomWindow {
  private current?: Viewer;

  constructor(private readonly url: string, private readonly changed: (open: boolean) => void) {}

  async present(input: unknown): Promise<void> {
    const snapshot = sanitizeClassroomSnapshot(input);
    if (this.current) {
      const viewer = this.current;
      if (viewer.loaded) {
        if (viewer.window.isMinimized()) viewer.window.restore();
        if (!viewer.window.isVisible()) viewer.window.show();
      }
      return this.replaceSnapshot(viewer, snapshot);
    }

    // The attachment handler belongs exclusively to the personal default session.
    const isolated = session.fromPartition('classmemo-classroom', { cache: false });
    isolated.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    isolated.setPermissionCheckHandler(() => false);
    const window = new BrowserWindow({
      width: 1280, height: 800, minWidth: 360, minHeight: 400, show: false, backgroundColor: nativeTheme.shouldUseDarkColors ? '#202521' : '#faf7ef',
      title: 'ClassMemo · 课堂展示', autoHideMenuBar: true, icon: join(__dirname, '../../resources/icon.png'),
      webPreferences: { session: isolated, preload: join(__dirname, '../preload/classroom.cjs'),
        contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, spellcheck: false },
    });
    const viewer: Viewer = { window, snapshot, ready: Promise.resolve(), loaded: false };
    this.current = viewer;
    window.removeMenu();
    const contents = window.webContents;
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-frame-navigate', event => event.preventDefault());
    contents.on('will-navigate', event => event.preventDefault());
    contents.on('will-redirect', event => event.preventDefault());
    let navigationStarted = false;
    contents.on('did-start-navigation', event => {
      if (!event.isMainFrame) return;
      if (navigationStarted) this.closeViewer(viewer);
      navigationStarted = true;
    });
    contents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || input.isAutoRepeat) return;
      if (input.key === 'F11' || (input.key === 'Escape' && window.isFullScreen())) {
        event.preventDefault();
        window.setFullScreen(!window.isFullScreen());
      }
    });
    contents.on('render-process-gone', () => this.closeViewer(viewer));
    window.on('closed', () => {
      viewer.snapshot = { kind: 'blank', view: 'student', className: '', title: '' };
      if (this.current !== viewer) return;
      this.current = undefined;
      this.changed(false);
    });
    viewer.ready = this.load(viewer);
    return viewer.ready;
  }

  async update(input: unknown): Promise<boolean> {
    const viewer = this.current;
    if (!viewer) return false;
    await this.replaceSnapshot(viewer, sanitizeClassroomSnapshot(input));
    return viewer === this.current;
  }

  private replaceSnapshot(viewer: Viewer, snapshot: ClassroomSnapshot) {
    viewer.snapshot = snapshot;
    if (viewer.loaded) this.send(viewer);
    return viewer.ready;
  }

  private async load(viewer: Viewer) {
    try {
      await viewer.window.loadURL(this.url);
      if (this.current !== viewer || viewer.window.isDestroyed()) throw new Error('课堂展示已关闭。');
      viewer.loaded = true;
      this.send(viewer);
      viewer.window.show();
      this.changed(true);
    } catch (error) {
      this.closeViewer(viewer);
      throw error;
    }
  }

  requestSnapshot(event: IpcMainEvent) {
    const viewer = this.current;
    if (!viewer || viewer.window.isDestroyed()) return;
    const contents = viewer.window.webContents;
    if (event.sender === contents && event.senderFrame === contents.mainFrame && event.senderFrame.url === this.url) this.send(viewer);
  }

  private send(viewer: Viewer) {
    viewer.window.webContents.send('classmemo:classroom-snapshot', viewer.snapshot);
  }

  private closeViewer(viewer: Viewer) {
    if (this.current === viewer && !viewer.window.isDestroyed()) viewer.window.destroy();
  }

  close() {
    if (this.current) this.closeViewer(this.current);
  }
}
