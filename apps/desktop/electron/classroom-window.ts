import { BrowserWindow, session, nativeTheme, screen, type IpcMainEvent, type Rectangle } from 'electron';
import { ActivityView } from './activity-view';
import { join } from 'node:path';
import { sanitizeClassroomSnapshot, type ClassroomSnapshot } from '@classmemo/shared';

interface Viewer {
  activity?: ActivityView;
  window: BrowserWindow;
  snapshot: ClassroomSnapshot;
  ready: Promise<void>;
  loaded: boolean;
  mode?: 'windowed' | 'fullscreen';
  teacherBounds?: Rectangle;
  enteringFullscreen?: boolean;
  audienceDisplayId?: number;
}

function otherDisplays(teacher: Electron.Display) {
  // Mirrored physical displays can share the same logical desktop.
  return screen.getAllDisplays().filter(d => d.id !== teacher.id &&
    (d.bounds.x !== teacher.bounds.x || d.bounds.y !== teacher.bounds.y));
}

function projectorDisplay(teacherBounds?: Rectangle, currentBounds?: Rectangle) {
  const teacher = teacherBounds ? screen.getDisplayMatching(teacherBounds) : screen.getPrimaryDisplay();
  const others = otherDisplays(teacher);
  const current = currentBounds && screen.getDisplayMatching(currentBounds);
  return others.find(d => d.id === current?.id) ?? others.find(d => !d.internal) ?? others[0] ?? teacher;
}

function windowedBounds(area: Rectangle) {
  const width = Math.min(1280, area.width), height = Math.min(800, area.height);
  return { x: area.x + Math.round((area.width - width) / 2), y: area.y + Math.round((area.height - height) / 2), width, height };
}

export class ClassroomWindow {
  private current?: Viewer;

  get isPresenting() { return !!this.current && !this.current.window.isDestroyed(); }

  constructor(private readonly url: string, private readonly changed: (open: boolean) => void) {}

  async present(input: unknown, mode?: 'windowed' | 'fullscreen', teacherBounds?: Rectangle): Promise<void> {
    const snapshot = sanitizeClassroomSnapshot(input);
    if (mode !== undefined && mode !== 'windowed' && mode !== 'fullscreen') throw Error('投屏窗口模式无效。');
    if (this.current) {
      const viewer = this.current;
      if (mode) { viewer.mode = mode; viewer.teacherBounds = teacherBounds; }
      if (viewer.loaded) {
        if (viewer.window.isMinimized()) viewer.window.restore();
        if (!viewer.window.isVisible()) viewer.window.show();
        if (mode) this.applyMode(viewer);
      }
      return this.replaceSnapshot(viewer, snapshot);
    }

    // The first public task goes directly to the other display when one is connected.
    // Later tasks reuse the existing window and its teacher-selected placement.
    if (!mode && teacherBounds && otherDisplays(screen.getDisplayMatching(teacherBounds)).length > 0) mode = 'fullscreen';
    // The attachment handler belongs exclusively to the personal default session.
    const isolated = session.fromPartition('classmemo-classroom', { cache: false });
    isolated.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    isolated.setPermissionCheckHandler(() => false);
    const window = new BrowserWindow({
      ...(mode === 'fullscreen' ? windowedBounds(projectorDisplay(teacherBounds).workArea) : { width: 1280, height: 800 }),
      minWidth: 360, minHeight: 400, show: false, backgroundColor: nativeTheme.shouldUseDarkColors ? '#202322' : '#f5f5f4',
      title: 'ClassMemo · 课堂展示', autoHideMenuBar: true, icon: join(__dirname, '../../resources/icon.png'),
      webPreferences: { session: isolated, preload: join(__dirname, '../preload/classroom.cjs'),
        contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, spellcheck: false },
    });
    const viewer: Viewer = { window, snapshot, ready: Promise.resolve(), loaded: false, mode, teacherBounds };
    this.current = viewer;
    const rememberDisplay = () => {
      if (!viewer.teacherBounds || window.isDestroyed()) return;
      const current = screen.getDisplayMatching(window.getBounds()).id;
      const others = otherDisplays(screen.getDisplayMatching(viewer.teacherBounds));
      if (others.some(display => display.id === current)) viewer.audienceDisplayId = current;
      // A disconnect can move the window before Electron reports display-removed.
      else if (others.some(display => display.id === viewer.audienceDisplayId)) viewer.audienceDisplayId = undefined;
    };
    rememberDisplay();
    window.on('moved', rememberDisplay);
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
        this.setLocalMode(viewer, !window.isFullScreen() && !viewer.enteringFullscreen);
      }
    });
    window.on('enter-full-screen', () => {
      const cancelled = viewer.enteringFullscreen && viewer.mode === 'windowed';
      viewer.enteringFullscreen = false;
      contents.send('classmemo:classroom-fullscreen', true);
      if (cancelled) window.setFullScreen(false);
    });
    window.on('leave-full-screen', () => {
      viewer.mode = 'windowed';
      contents.send('classmemo:classroom-fullscreen', false);
    });
    contents.on('render-process-gone', () => this.closeViewer(viewer));
    window.on('closed', () => {
      viewer.activity?.dispose();
      viewer.snapshot = { kind: 'blank', view: 'student', className: '', title: '' };
      if (this.current !== viewer) return;
      this.current = undefined;
      this.changed(false);
    });
    viewer.ready = this.load(viewer);
    return viewer.ready;
  }

  displays(teacherBounds: Rectangle): { extended: boolean; viewer: 'closed' | 'local' | 'extended' } {
    const others = otherDisplays(screen.getDisplayMatching(teacherBounds));
    const current = this.current;
    const viewId = current && !current.window.isDestroyed() && screen.getDisplayMatching(current.window.getBounds()).id;
    return { extended: others.length > 0, viewer: !current ? 'closed' : others.some(d => d.id === viewId) ? 'extended' : 'local' };
  }

  displayRemoved(id: number) {
    if (this.current?.audienceDisplayId === id) this.closeViewer(this.current);
  }

  displayLayoutChanged(teacherBounds?: Rectangle) {
    const viewer = this.current;
    if (!viewer || !teacherBounds || viewer.audienceDisplayId === undefined) return;
    if (!otherDisplays(screen.getDisplayMatching(teacherBounds)).some(d => d.id === viewer.audienceDisplayId)) this.closeViewer(viewer);
  }

  async update(input: unknown): Promise<boolean> {
    const viewer = this.current;
    if (!viewer) return false;
    await this.replaceSnapshot(viewer, sanitizeClassroomSnapshot(input));
    return viewer === this.current;
  }

  coversDisplay(bounds: Rectangle): boolean {
    const viewer = this.current;
    if (!viewer || viewer.window.isDestroyed() || viewer.window.isMinimized() || !viewer.window.isVisible()) return false;
    return !!(viewer.window.isFullScreen() || viewer.enteringFullscreen) &&
      screen.getDisplayMatching(viewer.window.getBounds()).id === screen.getDisplayMatching(bounds).id;
  }

  private replaceSnapshot(viewer: Viewer, snapshot: ClassroomSnapshot) {
    viewer.snapshot = snapshot;
    if (viewer.loaded) this.send(viewer);
    return viewer.ready;
  }

  private applyMode(viewer: Viewer) {
    const win = viewer.window;
    if (viewer.mode === 'windowed') {
      if (win.isFullScreen()) win.setFullScreen(false);
    } else if (viewer.mode === 'fullscreen') {
      const bounds = win.getBounds();
      const target = projectorDisplay(viewer.teacherBounds, bounds);
      const teacher = viewer.teacherBounds && screen.getDisplayMatching(viewer.teacherBounds);
      viewer.audienceDisplayId = teacher && teacher.id !== target.id ? target.id : undefined;
      if (!win.isFullScreen() && !viewer.enteringFullscreen) {
        if (screen.getDisplayMatching(bounds).id !== target.id) win.setBounds(windowedBounds(target.workArea));
        viewer.enteringFullscreen = true;
        win.setFullScreen(true);
      }
      if (viewer.teacherBounds && screen.getDisplayMatching(viewer.teacherBounds).id === target.id) win.focus();
    }
  }

  private async load(viewer: Viewer) {
    try {
      await viewer.window.loadURL(this.url);
      if (this.current !== viewer || viewer.window.isDestroyed()) throw new Error('课堂展示已关闭。');
      viewer.loaded = true;
      this.send(viewer);
      const openingOnStudentDisplay = viewer.mode === 'fullscreen' && viewer.teacherBounds &&
        screen.getDisplayMatching(viewer.teacherBounds).id !== screen.getDisplayMatching(viewer.window.getBounds()).id;
      if (openingOnStudentDisplay) viewer.window.showInactive();
      else viewer.window.show();
      this.applyMode(viewer);
      this.changed(true);
    } catch (error) {
      this.closeViewer(viewer);
      throw error;
    }
  }

  private senderViewer(event: IpcMainEvent) {
    const viewer = this.current;
    if (!viewer || viewer.window.isDestroyed()) return;
    const contents = viewer.window.webContents;
    if (event.sender === contents && event.senderFrame === contents.mainFrame && event.senderFrame.url === this.url) return viewer;
  }

  requestSnapshot(event: IpcMainEvent) {
    const viewer = this.senderViewer(event);
    if (!viewer) return;
    if (viewer.window.isFullScreen()) viewer.window.webContents.send('classmemo:classroom-fullscreen', true);
    this.send(viewer);
  }

  setFullscreen(event: IpcMainEvent, enabled: boolean) {
    const viewer = this.senderViewer(event);
    // A touch on the display controls this window exactly where it is.
    if (viewer) this.setLocalMode(viewer, enabled);
  }

  private setLocalMode(viewer: Viewer, fullscreen: boolean) {
    viewer.mode = fullscreen ? 'fullscreen' : 'windowed';
    if (viewer.window.isFullScreen() === fullscreen || (fullscreen && viewer.enteringFullscreen)) return;
    if (fullscreen) viewer.enteringFullscreen = true;
    viewer.window.setFullScreen(fullscreen);
  }

  positionActivity(event: IpcMainEvent, bounds: unknown) {
    this.senderViewer(event)?.activity?.position(bounds);
  }

  private send(viewer: Viewer) {
    const { interactiveHtml, ...visible } = viewer.snapshot;
    if (viewer.activity && viewer.activity.source !== interactiveHtml) {
      viewer.activity.dispose();
      viewer.activity = undefined;
    }
    if (interactiveHtml) {
      viewer.activity ??= new ActivityView(viewer.window,interactiveHtml);
      visible.activitySlot = viewer.activity.id;
    }
    viewer.window.webContents.send('classmemo:classroom-snapshot', visible);
  }

  private closeViewer(viewer: Viewer) {
    if (this.current === viewer && !viewer.window.isDestroyed()) viewer.window.destroy();
  }

  close() {
    if (this.current) this.closeViewer(this.current);
  }
}
