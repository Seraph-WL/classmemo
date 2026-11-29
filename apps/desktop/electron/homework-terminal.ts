import { BrowserWindow, ipcMain, nativeTheme, type IpcMainInvokeEvent } from 'electron';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash, randomBytes } from 'node:crypto';
import { isIPv4 } from 'node:net';
import { isMark, type Enrollment, type HomeworkReply, type MarkRequest } from '@classmemo/shared';
import { grantId, HOMEWORK_PORT, homeworkPath, seal, unseal } from './homework-wire';

type Terminal = { win: BrowserWindow; enrollment: Enrollment; endpoint?: string; url: string };
const windows = new Map<string, Terminal>();
function trusted(event: IpcMainInvokeEvent) {
  const entry = [...windows.values()].find((e) => e.win.webContents === event.sender);
  if (!entry || event.senderFrame !== entry.win.webContents.mainFrame || event.senderFrame?.url !== entry.url)
    throw Error('登记窗口已失效。');
  return entry;
}
export function terminalIPC() {
  ipcMain.handle('homework:initial', (event) => {
    const { enrollment } = trusted(event);
    return { id: enrollment.grant, snapshot: enrollment.snapshot };
  });
  ipcMain.handle('homework:exchange', async (event, edits: MarkRequest[]) => {
    const e = trusted(event),
      { grant, key, endpoints } = e.enrollment;
    if (
      !Array.isArray(edits) ||
      edits.length > 1000 ||
      edits.some(
        (v) => !v || typeof v.id !== 'string' || typeof v.version !== 'string' || !isMark(v.before) || !isMark(v.after),
      )
    )
      throw Error('无效登记。');
    const nonce = randomBytes(16).toString('hex'),
      payload = seal(key, 'request:' + grant, { nonce, edits });
    let unavailable = false;
    for (const endpoint of new Set([...(e.endpoint ? [e.endpoint] : []), ...endpoints])) {
      try {
        const r = await fetch(endpoint + homeworkPath + grant, {
          method: 'POST',
          body: payload,
          redirect: 'error',
          signal: AbortSignal.timeout(3500),
        });
        if (r.status === 404) unavailable = true;
        if (!r.ok) continue;
        if (!r.body) continue;
        const reader = r.body.getReader();
        const chunks: Uint8Array[] = [];
        let size = 0;
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          size += chunk.value.length;
          if (size > 4_000_000) {
            await reader.cancel();
            throw Error('名单过大。');
          }
          chunks.push(chunk.value);
        }
        const raw = Buffer.concat(chunks).toString('utf8');
        const result = unseal(key, 'reply:' + nonce, raw) as HomeworkReply & { revoked?: boolean };
        e.endpoint = endpoint;
        return result;
      } catch {
        /* Try the other local addresses recorded at enrollment. */
      }
    }
    if (unavailable) return { unavailable: true };
    throw Error('暂未连接到教师电脑。');
  });
}
export const enrollmentPath = (argv: string[]) => argv.find((p) => !p.startsWith('-') && /\.cmhomework$/i.test(p));
export async function openHomeworkTerminal(path: string) {
  if ((await stat(path)).size > 4_000_000) throw Error('课代表登记文件过大。');
  const doc = JSON.parse(await readFile(path, 'utf8')) as Enrollment;
  if (!doc || typeof doc !== 'object') throw Error('课代表登记文件格式无效。');
  const s = doc.snapshot;
  if (
    doc.format !== 'ClassMemo-Homework-1' ||
    !grantId(doc.grant) ||
    !/^[\w-]{43}$/.test(doc.key) ||
    !Array.isArray(doc.endpoints) ||
    !doc.endpoints.length ||
    doc.endpoints.length > 32 ||
    doc.endpoints.some((item) => {
      if (typeof item !== 'string' || !URL.canParse(item)) return true;
      const url = new URL(item);
      return (
        url.origin !== item || url.protocol !== 'http:' || !isIPv4(url.hostname) || url.port !== String(HOMEWORK_PORT)
      );
    }) ||
    !s ||
    typeof s.title !== 'string' ||
    typeof s.className !== 'string' ||
    !Array.isArray(s.students) ||
    s.students.some(
      (st) =>
        !st ||
        typeof st.id !== 'string' ||
        typeof st.name !== 'string' ||
        typeof st.no !== 'string' ||
        typeof st.version !== 'string' ||
        !isMark(st.mark),
    )
  )
    throw Error('课代表登记文件格式无效。');
  // The public grant ID alone cannot unlock another enrollment's offline queue.
  const identity = createHash('sha256')
    .update(doc.grant + ':' + doc.key)
    .digest('hex');
  const existing = windows.get(identity);
  if (existing) {
    existing.enrollment = doc;
    existing.endpoint = undefined;
    if (!existing.win.webContents.isLoadingMainFrame()) {
      if (existing.win.isMinimized()) existing.win.restore();
      existing.win.show();
      existing.win.focus();
    }
    return;
  }
  const win = new BrowserWindow({
    width: 1050,
    height: 750,
    minWidth: 360,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#19221e' : '#f4f6f2',
    minHeight: 480,
    title: 'ClassMemo · 课代表登记',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/homework.cjs'),
      partition: 'persist:cm-homework-' + identity,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      devTools: false,
    },
  });
  const url = process.env.ELECTRON_RENDERER_URL
    ? new URL('homework.html', process.env.ELECTRON_RENDERER_URL).href
    : pathToFileURL(join(__dirname, '../renderer/homework.html')).href;
  win.removeMenu();
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.session.setPermissionRequestHandler((_w, _p, cb) => cb(false));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  windows.set(identity, { win, enrollment: doc, url });
  win.once('closed', () => windows.delete(identity));
  try {
    await win.loadURL(url);
    if (!win.isDestroyed()) win.show();
  } catch (error) {
    if (!win.isDestroyed()) win.destroy();
    throw error;
  }
}
