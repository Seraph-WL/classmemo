import { app, WebContentsView, net, session, type Session } from 'electron';
import { readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import pageScript from './paddle-page.js?raw';
import {
  installPaddleAssets,
  paddleDirectory,
  paddleInstalled,
  paddleSize,
  readPaddleAsset,
} from './paddle-assets';

const modelRoot = () => join(app.getPath('userData'), 'ocr');
const origin = 'https://classmemo-ocr.invalid';
let download: Promise<void> | undefined;
let removal: Promise<void> | undefined;
let receivedBytes = 0;
let running = false;
let renderer: WebContentsView | undefined;
let offlineSession: Session | undefined;
let inputPath: string | undefined;
let idle: ReturnType<typeof setTimeout> | undefined;
function releaseRenderer() {
  clearTimeout(idle);
  if (renderer && !renderer.webContents.isDestroyed()) renderer.webContents.close();
  renderer = undefined;
}

export async function managePaddleOcr(action: 'status' | 'install' | 'remove') {
  const root = modelRoot();
  if (action === 'remove') {
    if (download || running) throw Error('本地识别包正在使用，请完成后再移除。');
    releaseRenderer();
    removal ??= rm(paddleDirectory(root), { recursive: true, force: true }).finally(() => {
      removal = undefined;
    });
    await removal;
  } else if (action === 'install') {
    if (removal) await removal;
    download ??= installPaddleAssets(
      root,
      (url, opts) => net.fetch(url as string, opts),
      (n) => {
        receivedBytes = n;
      },
    ).finally(() => {
      download = undefined;
      receivedBytes = 0;
    });
    await download;
  } else if (action !== 'status') throw Error('本地识别包操作无效。');
  const installed = await paddleInstalled(root);
  return {
    installed,
    downloading: !!download,
    receivedBytes: installed ? paddleSize : receivedBytes,
    sizeBytes: paddleSize,
  };
}

function getOfflineSession() {
  if (offlineSession) return offlineSession;
  const isolated = session.fromPartition('paddle-ocr-private', { cache: false });
  isolated.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  isolated.setPermissionCheckHandler(() => false);
  isolated.webRequest.onBeforeRequest((details, callback) => {
    const allowed =
      details.url.startsWith(origin + '/') ||
      details.url.startsWith('data:') ||
      details.url.startsWith('blob:' + origin + '/');
    callback({ cancel: !allowed });
  });
  // This origin is served entirely by the dedicated in-memory session; there is no listening port.
  isolated.protocol.handle('https', async (request) => {
    const url = new URL(request.url);
    if (url.origin !== origin || request.method !== 'GET') return new Response(null, { status: 403 });
    const headers: Record<string, string> = {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy':
        "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self' data:; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; frame-src 'none'",
    };
    // The pinned OpenCV worker generates its embind adapters at runtime.
    if (url.pathname === '/worker.js')
      headers['Content-Security-Policy'] =
        "default-src 'none'; script-src 'self' 'unsafe-eval'; connect-src 'self' data:; worker-src 'none'";
    const reply = (data: BodyInit, type: string) =>
      new Response(data, { headers: { ...headers, 'Content-Type': type } });
    if (url.pathname === '/')
      return reply('<!doctype html><meta charset=utf-8><script src="/page.js"></script>', 'text/html');
    if (url.pathname === '/page.js') return reply(pageScript, 'application/javascript');
    if (url.pathname === '/input' && inputPath)
      return reply(new Uint8Array(await readFile(inputPath)), 'application/octet-stream');
    const name = url.pathname.slice(1);
    const bytes = await readPaddleAsset(modelRoot(), name);
    return bytes
      ? reply(
          new Uint8Array(bytes),
          name.endsWith('.js') || name.endsWith('.mjs')
            ? 'application/javascript'
            : name.endsWith('.wasm')
              ? 'application/wasm'
              : 'application/octet-stream',
        )
      : new Response(null, { status: 404 });
  });
  offlineSession = isolated;
  return isolated;
}

async function getRenderer() {
  if (renderer && !renderer.webContents.isDestroyed()) return renderer;
  renderer = new WebContentsView({
    webPreferences: {
      session: getOfflineSession(),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  renderer.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  renderer.webContents.on('will-navigate', (event) => event.preventDefault());
  await renderer.webContents.loadURL(origin + '/');
  return renderer;
}

export async function recognizePaddleImage(path: string): Promise<string> {
  if (running || removal) throw Error('本地识别正在处理中，请稍后重试。');
  running = true;
  clearTimeout(idle);
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    if (!(await paddleInstalled(modelRoot()))) throw Error('请先下载本地识别包。');
    if ((await stat(path)).size > 24 * 1024 * 1024) throw Error('图片超过 24 MB，请裁切后再识别。');
    inputPath = path;
    const run = async () => {
      const win = await getRenderer();
      const text: unknown = await win.webContents.executeJavaScript('window.readPage()');
      if (typeof text !== 'string' || !text.trim()) throw Error('没有识别到文字，请检查照片清晰度。');
      if (text.length > 180_000) throw Error('识别文字过多，请拆分后重试。');
      return text.trim();
    };
    return await Promise.race([
      run(),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(Error('本地识别超时，请裁切或拆分图片后重试。')), 120_000);
      }),
    ]);
  } catch (error) {
    releaseRenderer();
    throw error;
  } finally {
    running = false;
    inputPath = undefined;
    clearTimeout(timeout);
    if (renderer) idle = setTimeout(releaseRenderer, 30_000);
  }
}
