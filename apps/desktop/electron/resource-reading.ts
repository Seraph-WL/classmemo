import { app, BrowserWindow, net, session, type BrowserWindowConstructorOptions } from "electron";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { sharePending } from "./resource-flight";
import { followPublishedBook } from "./publisher-catalog";
import books from "../src/resources/textbooks.json";
import manifest from "../../../packages/shared/src/exam-datasets.json";

type Dataset = (typeof manifest)[number];
const pendingDatasets = new Map<string, Promise<string>>();
// Only verified entries whose disk write failed stay here. The published catalogue bounds this cache.
const unsavedDatasets = new Map<string, Buffer>();

function matchesDataset(data: Buffer, entry: Dataset) {
  return data.length === entry.bytes &&
    createHash("sha256").update(data).digest("hex") === entry.sha256;
}

export async function readExamDataset(id: unknown): Promise<string> {
  const entry = manifest.find((row) => row.id === id);
  if (!entry) throw new Error("题集不存在。");
  const folder = join(app.getPath("userData"), "exam-datasets");
  const cached = join(folder, entry.sha256 + ".json");
  return sharePending(pendingDatasets, cached, () => loadDataset(entry, folder, cached));
}

async function loadDataset(entry: Dataset, folder: string, cached: string) {
  const material = await readFile(cached).catch(() => null);
  if (material && matchesDataset(material, entry)) {
    unsavedDatasets.delete(cached);
    return material.toString("utf8");
  }
  const data = unsavedDatasets.get(cached) ?? await fetchDataset(entry);
  const temp = cached + "." + randomUUID();
  try {
    await mkdir(folder, { recursive: true });
    await writeFile(temp, data, { flag: "wx", mode: 0o600 });
    await rename(temp, cached);
    unsavedDatasets.delete(cached);
  } catch {
    unsavedDatasets.set(cached, data);
  } finally {
    await rm(temp, { force: true }).catch(() => {});
  }
  return data.toString("utf8");
}

async function fetchDataset(entry: Dataset): Promise<Buffer> {
  const repo = "OpenLMLab/" + entry.repo;
  const urls = [
    "https://cdn.jsdelivr.net/gh/" + repo + "@" + entry.ref + "/" + entry.path,
    "https://raw.githubusercontent.com/" +
      repo +
      "/" +
      entry.ref +
      "/" +
      entry.path,
    "https://api.github.com/repos/" + repo + "/git/blobs/" + entry.blob,
  ];
  for (const url of urls) {
    try {
      const response = await net.fetch(url, {
        redirect: "error",
        credentials: "omit",
        headers: { Accept: "application/vnd.github.raw+json" },
        signal: AbortSignal.timeout(35000),
      });
      if (!response.ok || !response.body) continue;
      const reader = response.body.getReader(),
        parts: Uint8Array[] = [];
      let bytes = 0;
      for (;;) {
        const next = await reader.read();
        if (next.done) break;
        bytes += next.value.byteLength;
        if (bytes > entry.bytes) {
          await reader.cancel();
          break;
        }
        parts.push(next.value);
      }
      if (bytes !== entry.bytes) continue;
      const data = Buffer.concat(parts);
      if (matchesDataset(data, entry)) return data;
    } catch {
      continue;
    }
  }
  throw new Error("无法从数据发布方取得已校验的题集。请检查网络后重试。");
}

const readerHosts = new Set([
  "book.pep.com.cn",
  "www.pep.com.cn",
  "jc.pep.com.cn",
  "basic.smartedu.cn",
  "auth.smartedu.cn",
  "www.smartedu.cn",
  "sso.smartedu.cn",
]);
function allowed(raw: string) {
  try {
    const url = new URL(raw);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      readerHosts.has(url.hostname)
    );
  } catch {
    return false;
  }
}

function recoveryPage(detail: string) {
  const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
    <title>出版社访问状态</title>
    <main style="max-width:680px;margin:12vh auto;padding:24px;font:18px/1.8 system-ui;color:#273530">
      <h1>出版方页面暂不可用</h1><p>${detail}</p>
      <p>可在出版社目录重新选册，或返回工作台阅读已存入本机的 PDF。</p>
      <a href="https://jc.pep.com.cn/">出版社教材目录</a>　
      <a href="https://basic.smartedu.cn/tchMaterial">国家智慧教育平台</a>
    </main></html>`;
  return "data:text/html;charset=utf-8," + encodeURIComponent(html);
}

export async function openPublisherBook(
  parent: BrowserWindow,
  address: unknown,
) {
  if (typeof address !== "string" || !allowed(address))
    throw new Error("该地址不在教材阅读目录中。");
  const bookSession = session.fromPartition("classmemo-publisher-books");
  bookSession.setPermissionRequestHandler((_wc, _permission, callback) =>
    callback(false),
  );
  bookSession.setPermissionCheckHandler(() => false);
  const options: BrowserWindowConstructorOptions = {
    parent,
    width: 1180,
    height: 860,
    minWidth: 720,
    minHeight: 480,
    title: "教材阅读",
    autoHideMenuBar: true,
    webPreferences: {
      session: bookSession,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  };
  const viewer = new BrowserWindow(options);
  const recovering = new WeakSet<BrowserWindow>();
  function protect(window: BrowserWindow) {
    const wc = window.webContents;
    wc.on("will-navigate", (event, url) => {
      if (!allowed(url)) event.preventDefault();
    });
    wc.on("will-redirect", (event, url, _inPlace, mainFrame) => {
      if (mainFrame && !allowed(url)) event.preventDefault();
    });
    wc.setWindowOpenHandler(({ url }) =>
      allowed(url)
        ? { action: "allow", overrideBrowserWindowOptions: { ...options, parent: window } }
        : { action: "deny" },
    );
    wc.on("did-create-window", protect);
    function recover(detail: string) {
      if (window.isDestroyed()) return;
      recovering.add(window);
      void wc.loadURL(recoveryPage(detail)).catch(() => {});
    }
    wc.on("did-navigate", (_event, url, status) => {
      if (!allowed(url) || status === 401 || status === 403) return;
      if (status === 404 || status === 410 || new URL(url).pathname.endsWith("/404.html")) {
        recover("出版社未找到此页面，链接可能已更新。");
      }
    });
    wc.on("did-fail-load", (_event, code, _description, url, mainFrame) => {
      if (mainFrame && code !== -3 && allowed(url)) {
        recover("未能加载出版方页面，请检查网络后重试。");
      }
    });
  }
  protect(viewer);
  const wc = viewer.webContents;
  try {
    const book = books.find((row) => row.url === address);
    if (!book) {
      await viewer.loadURL(address);
      return;
    }
    await viewer.loadURL("https://jc.pep.com.cn/");
    if (
      wc.isDestroyed() ||
      new URL(wc.getURL()).origin !== "https://jc.pep.com.cn"
    )
      return;
    const opened = await wc
      .executeJavaScript(
        "(" +
          followPublishedBook.toString() +
          ")(" +
          JSON.stringify(book) +
          ")",
      )
      .catch(() => false);
    if (!wc.isDestroyed() && new URL(wc.getURL()).hostname === "jc.pep.com.cn") {
      const prefix = opened ? "出版社目录 · " : "出版社目录 · 请按册选择 ";
      viewer.setTitle(prefix + book.title);
    }
  } catch {
    if (viewer.isDestroyed() || recovering.has(viewer)) return;
    viewer.close();
    throw new Error("出版方页面加载失败，请检查网络，或在浏览器打开。");
  }
}
