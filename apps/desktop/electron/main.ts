import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, nativeTheme, net, Notification, protocol, screen, shell, Tray } from 'electron';
import { existsSync, readFileSync } from 'node:fs';
import { writeFile, mkdir, mkdtemp, rm, readFile, stat } from 'node:fs/promises';
import { join, resolve, dirname, basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import type { AppEvent, Attachment, Entity, PaperData, QuestionData } from '@classmemo/shared';
import { HomeworkHost } from './homework-host';
import { enrollmentFilename } from './homework-service';
import { DesktopTeacherCollaboration } from './teacher-collaboration';
import { teacherFileDialogs } from './teacher-file-dialogs';
import { enrollmentPath, openHomeworkTerminal, terminalIPC } from './homework-terminal';
import { registerPreview, releasePreview, activityResponse } from './activity-file';
import { ClassroomWindow } from './classroom-window';
import { WorkerClient } from './worker-client';
import { activeWorkspace, restoreWorkspace } from './restore-workspace';
import { createRecordFileImporter, photoExtensions, recordingExtensions } from './recorder-import';
import { autoUpdater } from 'electron-updater';
import { createQuickNote } from './quick-note';
import { registerShortcuts } from './shortcuts';
import { createFnHold } from './fn-hold';
import { microphoneAccess, openPermissionSettings, requireRecordingAccess } from './recording-permission';
import { autoUpdater as nativeMacUpdater, powerMonitor, systemPreferences } from 'electron';
import { DesktopUpdates, restartBlocker } from './desktop-update';
import { DesktopReminders, openReminderSettings } from './desktop-reminders';
import type { SyncStatus, Task } from '@classmemo/shared';
import { assertExternalUrl, assertRendererRequest, isAttachmentId, isTrustedSender } from './security';
import { cornerExtensions, cornerFileFormat, validateDeck, renderScienceFigures } from '@classmemo/shared';
import { manageTaxonomy } from './taxonomy-store';
import { readExamDataset, openPublisherBook } from './resource-reading';
import { downloadOfficialPaper, exportResourceFile } from './resource-files';
import { recognizeDocument, previewResourcePdf, readCornerDocument } from './documents';
import { managePaddleOcr } from './paddle-ocr';
import { decodeImageDataUrl, guardedPrintDocument, MAX_IMAGE_BYTES } from './workstation-native';
import ffmpegPath from 'ffmpeg-static';

protocol.registerSchemesAsPrivileged([{ scheme: 'classmemo', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
app.setName('ClassMemo');
if (process.platform === 'win32') app.setAppUserModelId('app.classmemo.desktop');
let window: BrowserWindow | null = null;
let classroom: ClassroomWindow | undefined;
let teacherShielded = false;
let tray: Tray | undefined;
let homeworkHost: HomeworkHost | undefined;
let teacherCollaboration: DesktopTeacherCollaboration | undefined;
let startupEnrollment = enrollmentPath(process.argv.slice(1));
let initialReady = false;
let openingEnrollments = 0;
function openEnrollment(path: string) {
  openingEnrollments++;
  void openHomeworkTerminal(path).catch(() => {
    dialog.showErrorBox('作业登记入口无效', '请向教师重新领取课代表登记文件。');
  }).finally(() => {
    openingEnrollments--;
    if (startupEnrollment && !openingEnrollments && BrowserWindow.getAllWindows().length === 0) app.quit();
  });
}
app.on('open-file', (event, path) => {
  if (!enrollmentPath([path])) return;
  event.preventDefault();
  if (initialReady) openEnrollment(path); else startupEnrollment = path;
});
let quitting = false;
let restoring = false;
let hasUnsavedChanges = false;
let appUrl = '';
let worker: WorkerClient;
let syncTimer: ReturnType<typeof setTimeout> | undefined;
let syncInterval: ReturnType<typeof setInterval> | undefined;
let syncPromise: Promise<unknown> | undefined;
let printing = false;
let updates: DesktopUpdates | undefined;
let reminders: DesktopReminders | undefined;
let notificationError: string | undefined;
function postNotice(title: string, body: string, onClick?: () => void): Promise<void> {
  if (!Notification.isSupported()) return Promise.reject(Error('此系统当前无法显示桌面通知。'));
  const notification = new Notification({ title, body });
  if (onClick) notification.once('click', onClick);
  notificationError = undefined;
  return new Promise((resolve, reject) => {
    // Some system notification centers accept a post without emitting a show event.
    const timer = setTimeout(resolve, 3000);
    notification.once('show', () => { clearTimeout(timer); resolve(); });
    notification.once('failed', () => {
      clearTimeout(timer);
      notificationError = '系统未能显示通知。请在系统通知设置中允许 ClassMemo 发送通知。';
      send({ type: 'reminders.error', message: notificationError });
      reject(Error(notificationError));
    });
    try { notification.show(); }
    catch (failure) { clearTimeout(timer); reject(failure); }
  });
}

let hideAfterFullscreen = false;

function runSync() {
  if (!syncPromise) {
    syncPromise = worker.request('sync.run', {}, 300_000).finally(() => { syncPromise = undefined; });
  }
  return syncPromise;
}
function scheduleSync(delay = 4_000) {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(async () => {
    if (quitting || worker.restoreLocked || updates?.installing) return;
    try {
      const status = await worker.request<{ enabled: boolean }>('sync.status');
      if (!status.enabled || quitting || updates?.installing) return;
      send({ type: 'sync.started' });
      const result = await runSync();
      send({ type: 'sync.completed', result });
    } catch (error) { send({ type: 'sync.failed', message: error instanceof Error ? error.message : '同步未完成' }); }
  }, delay);
}

function send(event: AppEvent) { if (window && !window.isDestroyed()) window.webContents.send('classmemo:event', event); }
function showWindow() {
  hideAfterFullscreen = false;
  const target = window ?? (startupEnrollment ? BrowserWindow.getAllWindows()[0] : undefined);
  if (!target || target.isDestroyed()) return;
  if (target.isMinimized()) target.restore();
  target.show();
  target.focus();
  if (target.webContents.isCrashed()) target.webContents.reload();
}
function trusted(event: Electron.IpcMainInvokeEvent, allowDuringUpdate = false) {
  if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || !isTrustedSender(event.senderFrame.url, appUrl)) throw new Error('请求来源无效。');
  if (worker?.restoreLocked) throw Error('正在恢复完整备份。');
  if (!allowDuringUpdate && updates?.installing) throw Error('正在准备重启更新。');
}
function nativeWorkerPath() {
  const name = process.platform === 'win32' ? 'classmemo-worker.exe' : 'classmemo-worker';
  if (app.isPackaged) return join(process.resourcesPath, 'bin', name);
  if (process.env.CLASSMEMO_WORKER_BINARY) return resolve(process.env.CLASSMEMO_WORKER_BINARY);
  const development = resolve(app.getAppPath(), '../../target/debug', name);
  return existsSync(development) ? development : resolve(app.getAppPath(), 'resources/bin', name);
}
function bootWindow() {
  const preload = join(__dirname, '../preload/index.cjs');
  window = new BrowserWindow({
    width: 1440, height: 940, minWidth: 720, minHeight: 560, show: false,
    title: 'ClassMemo', backgroundColor: nativeTheme.shouldUseDarkColors ? '#202322' : '#f5f5f4', autoHideMenuBar: true,
    icon: join(__dirname, '../../resources/icon.png'),
    webPreferences: { preload, contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  });
  appUrl = process.env.ELECTRON_RENDERER_URL || pathToFileURL(join(__dirname, '../renderer/index.html')).href;
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => { if (!isTrustedSender(url, appUrl)) event.preventDefault(); });
  window.webContents.session.setPermissionRequestHandler((contents, permission, callback, details) => {
    const mediaTypes = 'mediaTypes' in details ? details.mediaTypes || [] : [];
    callback(contents === window?.webContents && permission === 'media' && isTrustedSender(details.requestingUrl, appUrl) && !mediaTypes.includes('video'));
  });
  window.webContents.session.setPermissionCheckHandler((contents, permission, origin) => contents === window?.webContents && permission === 'media' && isTrustedSender(origin, appUrl));
  window.webContents.on('did-start-navigation', event => { if (event.isMainFrame && !event.isSameDocument) classroom?.close(); });
  window.webContents.on('render-process-gone', () => classroom?.close());
  const initialWindow = window;
  let initiallyShown = false;
  window.once('show', () => { initiallyShown = true; });
  const showInitialWindow = () => {
    if (initiallyShown || quitting || initialWindow.isDestroyed()) return;
    initiallyShown = true;
    initialWindow.show();
    initialWindow.focus();
  };
  // Some display backends delay the hidden window's first paint indefinitely.
  // A completed load must still present the app. The later event must not
  // reopen a window the teacher has already hidden to the tray.
  window.once('ready-to-show', showInitialWindow);
  window.webContents.once('did-finish-load', showInitialWindow);
  // Hiding a native fullscreen window directly leaves an empty Space on macOS.
  window.on('leave-full-screen', () => {
    if (hideAfterFullscreen) {
      hideAfterFullscreen = false;
      initialWindow.hide();
    }
  });
  window.on('close', event => {
    if (quitting || updates?.installing || (!tray && process.platform !== 'darwin')) return;
    event.preventDefault();
    if (process.platform === 'darwin' && initialWindow.isFullScreen()) {
      if (!hideAfterFullscreen) {
        hideAfterFullscreen = true;
        initialWindow.setFullScreen(false);
      }
    } else if (!hideAfterFullscreen) initialWindow.hide();
  });
  window.on('closed', () => { classroom?.close(); window = null; });
  void window.loadURL(appUrl);
}

async function exportPaper(paperId: string, format: 'pdf' | 'print' | 'pptx', answers: boolean, layout: unknown) {
  const paper = await worker.request<Entity<PaperData> | null>('entity.get', { id: paperId });
  if (!paper || paper.kind !== 'paper') throw new Error('试卷不存在。');
  if (!paper.data.items.length) throw new Error('请先加入题目。');
  const questions: Entity<QuestionData>[] = [];
  for (const item of paper.data.items) {
    if (item.question) continue;
    const entity = await worker.request<Entity<QuestionData> | null>('entity.get', { id: item.questionId });
    if (entity) questions.push(entity);
  }
  if (format === 'pptx') {
    const { createPaperDeck, MAX_PAPER_SLIDES } = await import('./paper-deck');
    const deck = createPaperDeck(paper, questions, answers);
    const safeTitle = Array.from(deck.title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')).slice(0, 56).join('');
    const target = await dialog.showSaveDialog(window!, {
      title: '导出讲评课件', defaultPath: safeTitle + (answers ? '-含答案' : '-题目') + '.pptx',
      filters: [{ name: 'PowerPoint 课件', extensions: ['pptx'] }],
    });
    if (target.canceled || !target.filePath) return { cancelled: true };
    const { saveCourseware } = await import('./courseware');
    await saveCourseware(target.filePath, deck, readAttachmentDataUrl, 'pptx', MAX_PAPER_SLIDES);
    return { cancelled: false, path: target.filePath };
  }
  let mathCss = '';
  try {
    const path = require.resolve('katex/dist/katex.min.css');
    const folder = dirname(path);
    mathCss = readFileSync(path, 'utf8').replace(/url\(([^)]+)\)/g, (_all, value: string) => {
      const relative = value.replace(/['"]/g, '');
      const font = readFileSync(join(folder, relative));
      const mime = relative.endsWith('.woff2') ? 'font/woff2' : relative.endsWith('.woff') ? 'font/woff' : 'font/ttf';
      return `url(data:${mime};base64,${font.toString('base64')})`;
    });
  } catch { /* system math fallback remains legible if a distribution omits fonts */ }
  const { createPaperHtml } = await import('./paper');
  const { paperUnicode } = await import('./paper-unicode');
  const html = createPaperHtml(paper, questions, answers, mathCss, layout);
  const printWindow = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  printWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  try {
    await printWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    await printWindow.webContents.executeJavaScript('Promise.all([document.fonts.ready, ...Array.from(document.images).map(image => image.complete ? Promise.resolve() : new Promise(resolve => { image.onload = resolve; image.onerror = resolve; }))])');
    if (format === 'print') {
      return await new Promise<{ cancelled: boolean }>((resolvePrint, reject) => printWindow.webContents.print({ printBackground: true }, (success, reason) => success ? resolvePrint({ cancelled: false }) : /cancel/i.test(reason) ? resolvePrint({ cancelled: true }) : reject(new Error(reason || '打印失败。'))));
    }
    const target = await dialog.showSaveDialog(window!, { title: '导出试卷', defaultPath: `${paper.data.title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')}${answers ? '-参考答案' : ''}.pdf`, filters: [{ name: 'PDF 文档', extensions: ['pdf'] }] });
    if (target.canceled || !target.filePath) return { cancelled: true };
    const pdf = await printWindow.webContents.printToPDF({ printBackground: true, pageSize: 'A4', preferCSSPageSize: true });
    await writeFile(target.filePath, paperUnicode(pdf)); return { cancelled: false, path: target.filePath };
  } finally { printWindow.destroy(); }
}

async function importImage(dataUrl: unknown, name: unknown) {
  const image = decodeImageDataUrl(dataUrl);
  if (name !== undefined && (typeof name !== 'string' || name.length > 300)) throw new Error('图片名称无效。');
  const label = (typeof name === 'string' ? name : '教学图片').replace(/\.[a-z0-9]+$/i, '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim() || '教学图片';
  const directory = await mkdtemp(join(app.getPath('temp'), 'classmemo-image-'));
  try {
    const path = join(directory, `${label}.${image.extension}`);
    await writeFile(path, image.bytes, { mode: 0o600, flag: 'wx' });
    return await worker.request<Attachment>('attachments.import', { path });
  } finally { await rm(directory, { recursive: true, force: true }); }
}

async function readAttachmentDataUrl(id: unknown) {
  if (typeof id !== 'string' || !isAttachmentId(id)) throw new Error('图片编号无效。');
  const entries = await worker.request<Attachment[]>('attachments.list', { ids: [id] });
  const entry = entries.find(item => item.id === id);
  if (!entry || !/^image\/(png|jpeg|webp|bmp|gif)$/.test(entry.mimeType)) throw new Error('附件不是支持的图片。');
  if (entry.size > MAX_IMAGE_BYTES) throw new Error('图片过大，请压缩到 16 MiB 以内。');
  const path = await worker.request<string>('internal.attachmentPath', { id });
  if ((await stat(path)).size > MAX_IMAGE_BYTES) throw new Error('图片过大，请压缩到 16 MiB 以内。');
  const dataUrl = `data:${entry.mimeType};base64,${(await readFile(path)).toString('base64')}`;
  decodeImageDataUrl(dataUrl);
  return dataUrl;
}

async function printDocument(input: unknown) {
  const document = guardedPrintDocument(input);
  if (printing) throw new Error('已有文档正在打印或导出，请稍后再试。');
  const printWindow = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true } });
  printing = true;
  printWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  printWindow.webContents.on('will-navigate', event => event.preventDefault());
  try {
    await printWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(document.html)}`);
    await printWindow.webContents.executeJavaScript('Promise.all([document.fonts.ready, ...Array.from(document.images).map(image => image.complete ? Promise.resolve() : new Promise(resolve => { image.onload = resolve; image.onerror = resolve; }))])');
    if (document.html.includes('<main class="class-slips">')) {
      // Size each class slip against the same loaded fonts and A4 margins
      // that printToPDF will use. Never truncate or spill a long result.
      const fits = await printWindow.webContents.executeJavaScript(`(() => {
        const pages = Array.from(document.querySelectorAll('.class-slips > .slip'));
        const maxHeight = 260 * 96 / 25.4;
        const heights = pages.map(page => page.getBoundingClientRect().height);
        pages.forEach((page, i) => {
          if (heights[i] > maxHeight) page.style.zoom = String(Math.max(.7, (maxHeight - 1) / heights[i]));
        });
        return pages.length > 0 && pages.every(page => page.getBoundingClientRect().height <= maxHeight);
      })()`);
      if (!fits) throw new Error('有反馈条内容过长，无法每人一页。请精简考试或分项名称后重试。');
    }
    if (document.format === 'print') {
      return await new Promise<{ cancelled: boolean }>((resolvePrint, reject) => printWindow.webContents.print({ printBackground: true }, (success, reason) => success ? resolvePrint({ cancelled: false }) : /cancel/i.test(reason) ? resolvePrint({ cancelled: true }) : reject(new Error(reason || '打印失败。'))));
    }
    const target = await dialog.showSaveDialog(window!, { title: '导出工作台文档', defaultPath: document.filename, filters: [{ name: 'PDF 文档', extensions: ['pdf'] }] });
    if (target.canceled || !target.filePath) return { cancelled: true };
    const pdf = await printWindow.webContents.printToPDF({ printBackground: true, pageSize: 'A4', preferCSSPageSize: true });
    await writeFile(target.filePath, pdf);
    return { cancelled: false, path: target.filePath };
  } finally { printWindow.destroy(); printing = false; }
}

async function ready() {
  terminalIPC();
  initialReady = true;
  if (startupEnrollment) {
    app.on('activate', showWindow);
    openEnrollment(startupEnrollment);
    return;
  }
  const dataRoot = resolve(process.env.CLASSMEMO_DATA_DIR || join(app.getPath('userData'), 'workspace'));
  await mkdir(dataRoot, { recursive: true });
  const { dataDir, rollback } = activeWorkspace(dataRoot);
  worker = new WorkerClient({ command: nativeWorkerPath(), dataDir, env: { ...process.env, ...(ffmpegPath ? { CLASSMEMO_FFMPEG: ffmpegPath.replace('app.asar', 'app.asar.unpacked') } : {}) } });
  // On macOS isSupported() creates Electron's notification presenter, which requests
  // OS authorization. Opening the app or inspecting settings must not prompt.
  const supportsReminders = process.platform === 'darwin' || Notification.isSupported();
  reminders = new DesktopReminders({
    dataDir, worker, supported: supportsReminders,
    initializeNotifications: process.platform === 'darwin' ? () => Notification.isSupported() : undefined,
    notify: notice => postNotice(notice.title, notice.body, () => {
      if (quitting || updates?.installing) return;
      showWindow();
      send({ type: 'reminders.open', kind: notice.kind, id: notice.id });
    }),
  });
  ipcMain.handle('classmemo:reminders-get', async event => {
    trusted(event);
    const state = await reminders!.getState();
    return { ...state, error: notificationError || state.error };
  });
  ipcMain.handle('classmemo:reminders-set', (event, preferences) => { trusted(event); return reminders!.configure(preferences); });
  ipcMain.handle('classmemo:reminders-open-settings', event => {
    trusted(event);
    return openReminderSettings(process.platform, app.isPackaged, url => shell.openExternal(url));
  });
  ipcMain.handle('classmemo:reminders-test', event => {
    trusted(event);
    return postNotice('ClassMemo 测试提醒', '你可以在这台电脑上接收待办和课前提醒。');
  });
  powerMonitor.on('resume', () => { if (!quitting) void reminders?.check().catch(() => {}); });
  reminders.start();
  teacherCollaboration = new DesktopTeacherCollaboration(dataDir, worker);
  ipcMain.handle('classmemo:teacher-collaboration', (event, input) => {
    trusted(event);
    return teacherCollaboration!.handle(input, teacherFileDialogs(window!));
  });
  powerMonitor.on('resume', () => teacherCollaboration?.retry());
  homeworkHost = new HomeworkHost(dataDir, worker);
  await homeworkHost.start().catch(() => { /* Local teaching remains available when the classroom port is busy. */ });
  ipcMain.handle('classmemo:homework-status', (event, scope) => { trusted(event); return homeworkHost!.status(scope); });
  const packageType = join(process.resourcesPath, 'package-type');
  const suffix = process.platform === 'win32' ? '.exe' : process.platform === 'darwin' ? '.zip' :
    process.env.APPIMAGE ? '.AppImage' : existsSync(packageType) && readFileSync(packageType, 'utf8').trim() === 'deb' ? '.deb' : undefined;
  const engine = app.isPackaged && suffix && existsSync(join(process.resourcesPath, 'app-update.yml')) ? autoUpdater : undefined;
  const prepareRestart = async () => {
    const [audio, tasks, sync] = await Promise.all([
      worker.request<{state:string}>('audio.status'), worker.request<Task[]>('tasks.list'), worker.request<SyncStatus>('sync.status'),
    ]);
    return restartBlocker(hasUnsavedChanges, printing || worker.hasPendingRequests, audio.state, tasks, syncPromise ? 'syncing' : sync.status, classroom?.isPresenting);
  };
  updates = new DesktopUpdates(app.getVersion(), engine, '-' + process.arch + suffix,
    prepareRestart, locked => {
      if (window && !window.isDestroyed()) window.setEnabled(!locked);
    }, version => send({ type: 'desktop.update-version', version }),
    app.isPackaged && JSON.parse(readFileSync(join(app.getAppPath(), 'package.json'), 'utf8')).classmemoBuild === 'preview',
    process.platform === 'darwin' ? nativeMacUpdater : undefined);
  updates.startAutomaticChecks();
  powerMonitor.on('resume', () => { if (!quitting) updates?.checkWhenDue(); });
  ipcMain.handle('classmemo:update-desktop', (event, action) => {
    trusted(event, true);
    return updates!.handle(action);
  });
  ipcMain.handle('classmemo:homework-grant', async (event, action, scope) => {
    trusted(event);
    if (!scope || typeof scope.classId !== 'string' || typeof scope.assignmentId !== 'string' || !['issue','revoke'].includes(action)) throw Error('作业授权无效。');
    if (action === 'revoke') {
      const answer = await dialog.showMessageBox(window!, {type:'question', message:'撤销此项作业的全部课代表授权？', detail:'教室电脑尚未传回的登记将无法同步。已发出的文件和名单副本仍在原处。', buttons:['取消','撤销授权'], defaultId:0, cancelId:0});
      if (answer.response !== 1) return {cancelled:true};
      await homeworkHost!.revoke(scope);
    } else {
      const target = await dialog.showSaveDialog(window!, {title:'保存课代表登记入口', defaultPath:await enrollmentFilename(worker, scope), filters:[{name:'ClassMemo 作业登记',extensions:['cmhomework']}]});
      if (target.canceled || !target.filePath) return {cancelled:true};
      await homeworkHost!.issue(scope, target.filePath);
    }
    return {cancelled:false};
  });
  worker.onEvent(event => {
    if (event.type !== 'entity.changed') { send(event); return; }
    const { sourceWindow, ...change } = event;
    send({ ...change, fromThisWindow: sourceWindow !== undefined && sourceWindow === window?.webContents.id });
    if (!syncPromise) scheduleSync();
  });
  ipcMain.handle('classmemo:activity-preview', (event,source) => { trusted(event); return registerPreview(source); });
  ipcMain.handle('classmemo:activity-close', (event,url) => { trusted(event); releasePreview(url); });
  protocol.handle('classmemo', async request => {
    try {
      const url = new URL(request.url), id = decodeURIComponent(url.pathname.slice(1));
      if (url.hostname === 'activity') return activityResponse(request);
      if (!['GET', 'HEAD'].includes(request.method) || url.hostname !== 'attachment' || !isAttachmentId(id)) return new Response('Not found', { status: 404 });
      const [path, entries] = await Promise.all([worker.request<string>('internal.attachmentPath', { id }), worker.request<Attachment[]>('attachments.list', { ids: [id] })]);
      const response = await net.fetch(pathToFileURL(path).href, { headers: request.headers });
      const headers = new Headers(response.headers);
      const mime = entries[0]?.mimeType || 'application/octet-stream';
      headers.set('Content-Type', /^(image\/(png|jpeg|webp|bmp|gif)|audio\/|video\/|application\/pdf)/.test(mime) ? mime : 'text/plain; charset=utf-8');
      headers.set('X-Content-Type-Options', 'nosniff');
      headers.set('Content-Security-Policy', "default-src 'none'; sandbox");
      return new Response(request.method === 'HEAD' ? null : response.body, { status: response.status, headers });
    } catch { return new Response('附件不可用', { status: 404 }); }
  });
  ipcMain.handle('classmemo:restore-backup', async event => {
    trusted(event);
    if (restoring || quitting) throw Error('正在恢复或退出工作台。');
    restoring = true;
    const owner = window!;
    try {
      const target = await dialog.showOpenDialog(owner, {
        title: '选择包含 backup.json 的完整备份文件夹', properties: ['openDirectory'], defaultPath: rollback,
      });
      if (target.canceled || !target.filePaths[0]) return { cancelled: true };
      return await restoreWorkspace(target.filePaths[0], {
        root: dataRoot, worker,
        confirm: async options => {
          trusted(event);
          return (await dialog.showMessageBox(owner, options)).response === 1;
        },
        lock: locked => {
          if (locked) trusted(event);
          if (!owner.isDestroyed()) owner.setEnabled(!locked);
          worker.restoreLocked = locked;
        },
        check: async () => {
          const reason = await prepareRestart();
          if (reason) throw Error(reason);
          if (quitting || owner.isDestroyed() || updates?.installing) throw Error('工作台正在关闭。');
          if (BrowserWindow.getAllWindows().some(other => other !== owner)) throw Error('请先保存并关闭随手记及其他窗口。');
        },
        restart: () => { app.relaunch(); app.quit(); },
      });
    } finally { restoring = false; }
  });
  ipcMain.handle('classmemo:request', async (event, method, params = {}) => {
    trusted(event); assertRendererRequest(method, params);
    if (method === 'workspace.backup') {
      const target = await dialog.showOpenDialog(window!, { title: '选择备份保存目录', properties: ['openDirectory', 'createDirectory'] });
      if (target.canceled || !target.filePaths[0]) return { cancelled: true };
      const name = `ClassMemo-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`;
      return worker.request('workspace.backup', { path: join(target.filePaths[0], name) }, 300_000);
    }
    if (method === 'sync.run') return runSync();
    if (method === 'questions.recognize') return recognizeDocument(worker, params);
    if (method === 'audio.start') {
      await requireRecordingAccess();
      trusted(event);
    }
    const result = await worker.request(method, params, undefined, event.sender.id);
    if (method === 'sync.configure') scheduleSync(1_000);
    return result;
  });
  ipcMain.handle('classmemo:paddle-ocr', (event, action) => {
    trusted(event);
    if (action !== 'status' && action !== 'install' && action !== 'remove') throw Error('未知的识别包操作。');
    return managePaddleOcr(action);
  });
  const importRecordings = createRecordFileImporter(worker, async () => {
    const result = await dialog.showOpenDialog(window!, { title: '导入录音', properties: ['openFile', 'multiSelections'], filters: [{ name: '录音文件', extensions: recordingExtensions }] });
    return result.canceled ? [] : result.filePaths;
  }, 'audio');
  const importPhotos = createRecordFileImporter(worker, async () => {
    const result = await dialog.showOpenDialog(window!, {
      title: '导入照片', properties: ['openFile', 'multiSelections'],
      message: '可多选已复制到电脑的照片。HEIC 可先用「预览」打开，从「文件 → 导出」选 JPEG。',
      filters: [{ name: '照片（HEIC 请先导出为 JPEG）', extensions: photoExtensions }],
    });
    return result.canceled ? [] : result.filePaths;
  }, 'photo');
  ipcMain.handle('classmemo:import-photos', (event, context, retryToken) => {
    trusted(event);
    return importPhotos(context, retryToken, event.sender.id);
  });
  ipcMain.handle('classmemo:import-recordings', (event, context, retryToken) => {
    trusted(event);
    return importRecordings(context, retryToken, event.sender.id);
  });
  ipcMain.handle('classmemo:pick-files', async (event, kind: string) => {
    trusted(event);
    const extensions: Record<string, string[]> = { audio: recordingExtensions, image: ['png', 'jpg', 'jpeg', 'webp', 'bmp'], pdf: ['pdf'], 'question-bank': ['json','csv'], document: ['pdf', 'docx', 'txt', 'md', 'png', 'jpg', 'jpeg', 'webp'] };
    extensions.corner = cornerExtensions;
    if (!Object.hasOwn(extensions, kind)) throw new Error('文件类型无效。');
    const result = await dialog.showOpenDialog(window!, {
      title: '选择教学资料', properties: ['openFile', 'multiSelections'],
      filters: [{ name: '支持的文件', extensions: extensions[kind] }],
    });
    if (result.canceled) return kind === 'corner' ? { files: [], issues: [] } : [];
    const attachments: Attachment[] = [];
    const issues: string[] = [];
    for (const path of result.filePaths) {
      if (kind === 'corner') {
        const name = basename(path);
        if (!cornerFileFormat(name)) { issues.push(name + '：不支持此格式'); continue; }
        try { attachments.push(await worker.request<Attachment>('attachments.import', { path })); }
        catch (error) {
          issues.push(name + (/256 MiB/.test(String(error)) ? '：文件超过 256 MiB' : '：未能复制文件，请检查文件是否可读和磁盘空间'));
        }
      }
      else attachments.push(await worker.request<Attachment>('attachments.import', { path }));
    }
    return kind === 'corner' ? { files: attachments, issues } : attachments;
  });
  ipcMain.handle('classmemo:read-corner-text', (event, id) => { trusted(event); return readCornerDocument(worker, id); });
  ipcMain.handle('classmemo:read-question-bank', async (event, id) => {
    trusted(event);
    if (typeof id !== 'string' || !isAttachmentId(id)) throw new Error('题库文件标识无效。');
    const [file] = await worker.request<Attachment[]>('attachments.list', { ids: [id] });
    if (!file || !/\.(json|csv)$/i.test(file.name) || file.size > 2 * 1024 * 1024) throw new Error('请选择 2 MiB 以内的 UTF-8 JSON 或 CSV 题库。');
    const path = await worker.request<string>('internal.attachmentPath', { id });
    return readFile(path, 'utf8');
  });
  ipcMain.handle('classmemo:preview-resource-page', (event, id, page) => { trusted(event); return previewResourcePdf(worker, id, page); });
  ipcMain.handle('classmemo:taxonomy', (event, subject, action, expected) => { trusted(event); return manageTaxonomy(subject, action, expected); });
  ipcMain.handle('classmemo:read-exam-dataset', (event, id) => { trusted(event); return readExamDataset(id); });
  ipcMain.handle('classmemo:open-publisher-book', (event, address) => { trusted(event); return openPublisherBook(window!, address); });
  ipcMain.handle('classmemo:download-official-paper', (event, id) => { trusted(event); return downloadOfficialPaper(worker, id, percent => send({ type: 'resource.download', source: id, percent })); });
  ipcMain.handle('classmemo:save-attachment-copy', (event, id) => { trusted(event); return exportResourceFile(worker, window!, id); });
  ipcMain.handle('classmemo:export-courseware', async (event, data, format: unknown = 'pptx') => {
    trusted(event); validateDeck(data);
    if (format !== 'pptx' && format !== 'student-pptx' && format !== 'pdf' && format !== 'html') throw Error('课件导出格式无效。');
    const extension = format === 'student-pptx' ? 'pptx' : format;
    const edition = format === 'pptx' ? '教师备注版' : '课堂版';
    const title = Array.from(data.title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')).slice(0, 52).join('') || '课件';
    const selected = await dialog.showSaveDialog(window!, {
      title: '导出' + edition + '课件', defaultPath: title + '-' + edition + '.' + extension,
      filters: [{ name: extension.toUpperCase() + ' 课件', extensions: [extension] }],
    });
    if (selected.canceled || !selected.filePath) return { cancelled: true };
    const { saveCourseware } = await import('./courseware');
    await saveCourseware(selected.filePath, data, readAttachmentDataUrl, format);
    return { cancelled: false, path: selected.filePath };
  });
  ipcMain.handle('classmemo:export-paper', async (event, paperId, format, answers, layout) => {
    trusted(event);
    if (typeof paperId !== 'string' || !['pdf', 'print', 'pptx'].includes(format) || typeof answers !== 'boolean') throw new Error('导出参数无效。');
    return exportPaper(paperId, format, answers, layout);
  });
  ipcMain.handle('classmemo:import-image', async (event, dataUrl, name) => { trusted(event); return importImage(dataUrl, name); });
  ipcMain.handle('classmemo:read-image', async (event, id) => { trusted(event); return readAttachmentDataUrl(id); });
  ipcMain.handle('classmemo:print-document', async (event, input) => { trusted(event); return printDocument(input); });
  ipcMain.handle('classmemo:open-external', async (event, url: string) => { trusted(event); await shell.openExternal(assertExternalUrl(url)); });
  ipcMain.on('classmemo:dirty', (event, dirty) => {
    if (window && event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame && isTrustedSender(event.senderFrame.url, appUrl) && typeof dirty === 'boolean') hasUnsavedChanges = dirty;
  });
  const classroomUrl = process.env.ELECTRON_RENDERER_URL
    ? new URL('classroom.html', process.env.ELECTRON_RENDERER_URL).href
    : pathToFileURL(join(__dirname, '../renderer/classroom.html')).href;
  classroom = new ClassroomWindow(classroomUrl, open => {
    if (window && !window.isDestroyed() && !window.webContents.isDestroyed() && !window.webContents.isCrashed()) {
      window.webContents.send('classmemo:classroom-open', open);
    }
  });
  screen.on('display-metrics-changed', () => classroom?.displayLayoutChanged(window?.getBounds()));
  screen.on('display-removed', (_event, removed) => classroom?.displayRemoved(removed.id));
  ipcMain.handle('classmemo:classroom-displays', event => { trusted(event); return {...classroom!.displays(window!.getBounds()), shielded:teacherShielded}; });
  ipcMain.handle('classmemo:classroom-shield', (event, enabled) => {
    trusted(event);
    if (typeof enabled !== 'boolean') throw Error('遮挡选项无效。');
    teacherShielded = enabled;
    if (enabled) {
      const quickUrl = new URL('quick-note.html', appUrl).href;
      for (const win of BrowserWindow.getAllWindows()) if (win.webContents.getURL() === quickUrl) win.hide();
    }
  });
  ipcMain.handle('classmemo:science-figure', async (event, json, role) => {
    trusted(event);
    if (role !== 'student' && role !== 'solution') throw Error('请选择题图或解析图。');
    // Regenerate on the trusted side. Never write an arbitrary renderer-provided SVG.
    const figure = renderScienceFigures(json);
    const svg = role === 'solution' ? figure.solution : figure.student;
    if (!svg) throw Error('请先添加解析图元。');
    const target = await dialog.showSaveDialog(window!, {
      title: '导出 SVG 矢量图', defaultPath: role === 'solution' ? '解析图-仅教师.svg' : '学生题图.svg',
      filters: [{name:'SVG 矢量图', extensions:['svg']}],
    });
    if (!target.canceled && target.filePath) await writeFile(target.filePath, svg, {mode:0o600});
    return {cancelled:target.canceled || !target.filePath};
  });
  ipcMain.handle('classmemo:export-board', async (event, board) => {
    trusted(event);
    const { exportBoard } = await import('./class-exports');
    return exportBoard(window!, board);
  });
  ipcMain.handle('classmemo:export-greetings', async (event, className, cards, batch) => {
    trusted(event);
    const { exportGreetings } = await import('./class-exports');
    return exportGreetings(window!, className, cards, batch);
  });
  ipcMain.handle('classmemo:export-reading', async (event, title, sentences) => {
    trusted(event);
    const { exportReading } = await import('./offline-reading-file');
    return exportReading(window!, title, sentences, join(__dirname, 'offline-reading.cjs'));
  });
  ipcMain.handle('classmemo:present-classroom', (event, snapshot, mode) => {
    trusted(event);
    if (quitting) throw new Error('ClassMemo 正在退出。');
    return classroom!.present(snapshot, mode, window?.getBounds());
  });
  ipcMain.handle('classmemo:update-classroom', (event, snapshot) => { trusted(event); return classroom!.update(snapshot); });
  ipcMain.handle('classmemo:close-classroom', event => { trusted(event); classroom!.close(); });
  ipcMain.on('classmemo:activity-position', (event,bounds) => classroom!.positionActivity(event,bounds));
  ipcMain.on('classmemo:classroom-initial', event => classroom!.requestSnapshot(event));
  ipcMain.on('classmemo:classroom-fullscreen-request', (event, enabled) => {
    if (typeof enabled === 'boolean') classroom!.setFullscreen(event, enabled);
  });
  bootWindow();
  const quickNote = createQuickNote(worker, new URL('quick-note.html', appUrl).href, () => !quitting && !updates?.installing, target => {
    if (teacherShielded) throw Error('教师工作台正在遮挡。先停止镜像并返回工作台，再打开随手记。');
    if (classroom?.coversDisplay(target.getBounds())) throw Error('当前屏幕正在全屏向学生展示。结束全屏后即可随手记。');
  });
  async function openQuickNote() {
    if (quitting || worker.restoreLocked || updates?.installing || !window || window.isDestroyed()) throw Error('工作台正在关闭，暂时无法打开随手记。');
    await quickNote(window);
  }
  const quickFromSystem = () => {
    void openQuickNote().catch(error => send({ type:'fn.notice', message: error instanceof Error ? error.message : '暂时无法打开随手记' }));
  };
  ipcMain.handle('classmemo:open-quick-note', event => { trusted(event); return openQuickNote(); });
  try {
    const trayFile = process.platform === 'darwin' ? 'trayTemplate.png' : 'tray.png';
    tray = new Tray(join(__dirname, '../../resources', trayFile));
    tray.setToolTip('ClassMemo');
    tray.setContextMenu(Menu.buildFromTemplate([{ label: '打开工作台', click: showWindow }, { label: '随手记', click:quickFromSystem }, { label: '语音速记', click: () => { showWindow(); send({ type: 'navigate', page: 'records', action: 'record' }); } }, { type: 'separator' }, { label: '退出 ClassMemo', click: () => app.quit() }]));
    if (process.platform !== 'darwin') tray.on('click', showWindow);
  } catch { tray = undefined; }
  const shortcuts = registerShortcuts(globalShortcut, join(app.getPath('userData'), 'shortcuts.json'), {
    quickNote: quickFromSystem,
    records: () => { showWindow(); send({ type: 'navigate', page: 'records' }); },
    recording: () => { showWindow(); send({ type: 'record-toggle' }); },
  });
  const fnHold = createFnHold({
    command: nativeWorkerPath(), settingsFile: join(app.getPath('userData'), 'fn-hold.json'),
    notify: send, micStatus: () => systemPreferences.getMediaAccessStatus('microphone'),
    requestMic: () => systemPreferences.askForMediaAccess('microphone'),
    start: params => {
      if (quitting || updates?.installing) throw Error('正在退出或准备重启更新。');
      return worker.request('audio.start', params);
    },
    stop: async recordId => {
      const result = await worker.request<{ recordId?: string; warning?: string }>('audio.stop', {recordId});
      if (result.recordId) send({type:'fn.notice',message:result.warning || '录音已保存到课堂记录'});
    },
  });
  ipcMain.handle('classmemo:fn-state', (event, recheck) => {
    trusted(event);
    const state = fnHold.state();
    if (recheck === true && state.enabled && ['microphone','input-permission'].includes(state.status)) return fnHold.initial();
    return state;
  });
  ipcMain.handle('classmemo:fn-set', (event, enabled) => { trusted(event); return fnHold.set(enabled); });
  ipcMain.on('classmemo:fn-context', (event, token, classId, studentId) => {
    try { trusted(event, true); } catch { return; }
    fnHold.context(token, classId, studentId);
  });
  ipcMain.handle('classmemo:microphone-access', event => { trusted(event); return microphoneAccess(); });
  ipcMain.handle('classmemo:permission-settings', (event, kind) => { trusted(event); return openPermissionSettings(kind); });
  powerMonitor.on('suspend', () => fnHold.sleep('power')); powerMonitor.on('lock-screen', () => fnHold.sleep('screen'));
  powerMonitor.on('resume', () => fnHold.wake('power')); powerMonitor.on('unlock-screen', () => fnHold.wake('screen'));
  app.once('will-quit', fnHold.close);
  void fnHold.initial();
  ipcMain.handle('classmemo:get-shortcuts', event => { trusted(event); return shortcuts.state(); });
  ipcMain.handle('classmemo:set-shortcut', (event, action, key) => { trusted(event); return shortcuts.set(action, key); });
  app.on('activate', () => { if (window) showWindow(); else bootWindow(); });
  void worker.start().catch(error => send({ type: 'worker.unavailable', message: error.message }));
  scheduleSync(5_000);
  syncInterval = setInterval(() => scheduleSync(1_000), 60_000);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (_event, argv) => {
    const path = enrollmentPath(argv.slice(1));
    if (path && initialReady) openEnrollment(path); else if (path) startupEnrollment = path; else showWindow();
  });
  app.on('window-all-closed', () => { if (startupEnrollment || (!tray && process.platform !== 'darwin')) app.quit(); });
  app.on('before-quit', event => {
    if (quitting) return;
    if (hasUnsavedChanges && window && !window.isDestroyed()) {
      event.preventDefault();
      const choice = dialog.showMessageBoxSync(window, { type: 'question', title: '还有未保存的修改', message: '退出将放弃当前未保存的修改。', buttons: ['继续编辑', '放弃修改并退出'], defaultId: 0, cancelId: 0, noLink: true });
      if (choice !== 1) { showWindow(); return; }
    }
    event.preventDefault(); quitting = true; reminders?.dispose(); updates?.stopAutomaticChecks(); homeworkHost?.stop(); teacherCollaboration?.close(); classroom?.close(); clearTimeout(syncTimer); clearInterval(syncInterval); globalShortcut.unregisterAll(); tray?.destroy();
    void (async () => { if (worker) { try { await worker.request('audio.stop', {}, 5_000); } catch {} await worker.stop(); } window?.destroy(); app.quit(); })();
  });
  void app.whenReady().then(ready).catch(error => { dialog.showErrorBox('ClassMemo 无法启动', error instanceof Error ? error.message : '请检查应用安装。'); quitting = true; app.quit(); });
}
