import { app, BrowserWindow, net, session } from "electron";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import books from "../src/resources/textbooks.json";
import manifest from "../../../packages/shared/src/exam-datasets.json";

export async function readExamDataset(id: unknown): Promise<string> {
  const entry = manifest.find((row) => row.id === id);
  if (!entry) throw new Error("题集不存在。");
  const folder = join(app.getPath("userData"), "exam-datasets");
  const cached = join(folder, entry.sha256 + ".json");
  const valid = (data: Buffer) =>
    data.length === entry.bytes &&
    createHash("sha256").update(data).digest("hex") === entry.sha256;
  const material = await readFile(cached).catch(() => null);
  if (material && valid(material)) return material.toString("utf8");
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
    let data: Buffer;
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
      data = Buffer.concat(parts);
      if (!valid(data)) continue;
    } catch {
      continue;
    }
    await mkdir(folder, { recursive: true });
    const temp = cached + "." + randomUUID();
    try {
      await writeFile(temp, data, { flag: "wx", mode: 0o600 });
      await rename(temp, cached);
    } finally {
      await rm(temp, { force: true });
    }
    return data.toString("utf8");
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
  const viewer = new BrowserWindow({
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
  });
  const wc = viewer.webContents;
  wc.on("will-navigate", (event, url) => {
    if (!allowed(url)) event.preventDefault();
  });
  wc.on("will-redirect", (event, url, _inPlace, mainFrame) => {
    if (mainFrame && !allowed(url)) event.preventDefault();
  });
  wc.setWindowOpenHandler(({ url, referrer }) => {
    if (allowed(url))
      void wc.loadURL(url, { httpReferrer: referrer }).catch(() => {});
    return { action: "deny" };
  });
  const unavailable = "出版方暂未向当前网络开放这本教材。可从出版社主页查看开放状态，或阅读已存入本机的 PDF。";
  wc.on("did-navigate", (_event, url) => {
    if(new URL(url).pathname.endsWith("/404.html") && !viewer.isDestroyed()) {
      const info = '<meta charset="utf-8"><title>出版社访问状态</title><main style="max-width:680px;margin:12vh auto;padding:24px;font:18px/1.8 system-ui;color:#273530"><h1>出版方页面暂不可用</h1><p>'+unavailable+'</p><a href="https://www.pep.com.cn/">出版社主页</a>　<a href="https://basic.smartedu.cn/tchMaterial">国家智慧教育平台</a></main>';
      void wc.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(info)).catch(()=>{});
    }
  });
  try {
    const book = books.find((row) => row.url === address);
    if (!book) {
      await viewer.loadURL(address);
      return;
    }
    const catalog = new URL("https://jc.pep.com.cn/");
    catalog.search = new URLSearchParams({
      filed: book.stage,
      subject: book.subject === "生物" ? "生物学" : book.subject,
    }).toString();
    // Enter through the publisher's public home page and follow its own catalogue link.
    await viewer.loadURL("https://www.pep.com.cn/");
    const moved = new Promise<void>((resolve) =>
      wc.once("did-finish-load", () => resolve()),
    );
    const followed = await wc.executeJavaScript(`((stage,subject) => {
      const link = Array.from(document.querySelectorAll("a[href]")).find(a=>{
        try {const u=new URL(a.href);return u.origin==="https://jc.pep.com.cn" && u.searchParams.get("filed")===stage && u.searchParams.get("subject")===subject;} catch{return false;}
      });
      if(!link)return false;
      link.target="_self"; link.click(); return true;
    })(${JSON.stringify(book.stage)},${JSON.stringify(book.subject === "生物" ? "生物学" : book.subject)})`);
    if (!followed) return;
    await Promise.race([
      moved,
      new Promise((resolve) => setTimeout(resolve, 15000)),
    ]);
    // Follow the actual publisher catalogue anchor, preserving its normal navigation and access rules.
    if (
      wc.isDestroyed() ||
      new URL(wc.getURL()).pathname.endsWith("/404.html") ||
      new URL(wc.getURL()).origin !== catalog.origin
    )
      return;
    await wc
      .executeJavaScript(
        `(async (target) => {
      const cards = () => Array.from(document.querySelectorAll(".page_pc_btm_book_body a.read"));
      const pause = () => new Promise(resolve => setTimeout(resolve, 200));
      for (let page = 0; page < 25; page++) {
        for (let retry = 0; !cards().length && retry < 60; retry++) await pause();
        const links = cards(), match = links.find(link => link.href === target);
        if (match) {match.target = "_self"; match.click(); return;}
        const next = document.querySelector(".btn-next");
        if (!next || next.disabled || !links.length) return;
        next.click();
        for (let retry = 0; cards()[0]?.href === links[0].href && retry < 25; retry++) await pause();
        if (cards()[0]?.href === links[0].href) return;
      }
    })(${JSON.stringify(book.url)})`,
      )
      .catch(() => {});
  } catch {
    viewer.close();
    throw new Error("出版方页面加载失败，请检查网络，或在浏览器打开。");
  }
}
