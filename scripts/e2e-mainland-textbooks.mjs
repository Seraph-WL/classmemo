// Live publisher smoke test. Run after building the desktop renderer and debug worker.
import { openPage, sidebarLink } from './fixtures/workstation-navigation.mjs';
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { launchDesktop, closeDesktop } from "./fixtures/desktop-session.mjs";

const root = resolve(import.meta.dirname, "..");
const workspace = await mkdtemp(join(tmpdir(), "classmemo-mainland-"));
const output = process.env.CLASSMEMO_BOOK_EVIDENCE || join(tmpdir(), "classmemo-resource-proof");
await mkdir(output, { recursive: true });
let application, displayServer, page;
async function launch(offline = false) {
  ({ application, displayServer } = await launchDesktop(root, workspace));
  if (offline) {
    await application.evaluate(({ session }) => {
      for (const entry of [session.defaultSession, session.fromPartition("classmemo-publisher-books")]) {
        entry.webRequest.onBeforeRequest({ urls: ["https://*/*", "http://*/*"] }, (_event, done) => done({ cancel: true }));
      }
    });
  }
  page = await application.firstWindow();
  page.setDefaultTimeout(25000);
  if (!offline) {
    await page.locator('[data-act="w-mode"][data-m="demo"]').click();
    await page.locator('[data-act="w-go"]').click();
  }
  await sidebarLink(page, 'qbank').waitFor();
  if (offline) await page.waitForTimeout(1000);
  const scrim = page.locator('#drawerHost .mask[data-act="drawer-close"]');
  if (await scrim.isVisible()) await scrim.evaluate((el) => el.click());
  await openPage(page, 'resources');
  await page.getByRole("tab", { name: "教材书架" }).click();
}
async function showAcrossSubjects() {
  await page.getByRole("checkbox", { name: "跨学段学科查找" }).check();
}
async function readPage(number) {
  const view = page.getByRole("region", { name: "本机原件阅读" });
  await view.getByAltText("原件第 1 页").waitFor({ timeout: 120000 });
  const pager = view.getByRole("navigation");
  const compact = pager.getByRole("textbox", { name: "当前页码" });
  const input = await compact.isVisible() ? compact : pager.getByRole("textbox", { name: "跳转页码" });
  await input.fill(String(number));
  await input.press("Enter");
  const image = view.getByAltText("原件第 " + number + " 页");
  await image.waitFor();
  await image.evaluate((node) => node.decode());
  assert(await image.evaluate((node) => node.naturalWidth > 500));
  assert.equal(await pager.locator(".pagination-summary").textContent(), "共 82 页");
  if (await compact.isVisible()) assert.equal(await compact.inputValue(), String(number));
  else assert.equal(await pager.getByRole("button", { name: "第 " + number + " 页", exact: true }).getAttribute("aria-current"), "page");
  assert.equal(await page.getByRole("dialog").count(), 0);
  return view;
}
async function checkReaderNavigation() {
  // The isolated publisher session receives controlled HTTP responses for this regression.
  await application.evaluate(({ session }) => {
    session.fromPartition("classmemo-publisher-books").protocol.handle("https", (request) => {
      const path = new URL(request.url).pathname;
      const pages = {
        "/": [200, '<a href="/nested/books/reading">打开同站正文</a>'],
        "/nested/books/reading": [200, "<h1>正文页</h1>"],
        "/404.html": [403, "<h1>出版方人工验证</h1>"],
      };
      const [status, html] = pages[path] || [404, "<p>Missing</p>"];
      return new Response(html, { status, headers: { "Content-Type": "text/html;charset=utf-8" } });
    });
  });
  try {
    const [missing] = await Promise.all([
      application.waitForEvent("window"),
      page.evaluate(() => window.classmemo.openPublisherBook("https://jc.pep.com.cn/old/resource")),
    ]);
    await missing.getByRole("heading", { name: "出版方页面暂不可用" }).waitFor();
    await missing.getByRole("link", { name: "出版社教材目录" }).click();
    await missing.getByRole("link", { name: "打开同站正文" }).click();
    await missing.getByRole("heading", { name: "正文页" }).waitFor();
    await missing.close();
    const [gated] = await Promise.all([
      application.waitForEvent("window"),
      page.evaluate(() => window.classmemo.openPublisherBook("https://jc.pep.com.cn/404.html")),
    ]);
    await gated.getByRole("heading", { name: "出版方人工验证" }).waitFor();
    await gated.close();
    console.log("HTTP 404 recovered through the catalogue into a nested path. The publisher's 403 remained visible.");
  } finally {
    await application.evaluate(({ session }) => {
      session.fromPartition("classmemo-publisher-books").protocol.unhandle("https");
    });
  }
}

try {
  await launch();
  await page.locator(".book-grid").first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(output, "mainland-shelf.png") });
  await showAcrossSubjects();
  const search = page.getByPlaceholder("书名、出版社或学科");
  await search.fill("三年级下册");
  const local = page.locator(".textbook-tile").filter({ hasText: "义务教育教科书 · 英语 三年级下册" });
  await local.getByRole("button", { name: "下载并阅读" }).click();
  const view = await readPage(9);
  await page.screenshot({ path: join(output, "mainland-local-page.png") });
  await view.getByRole("button", { name: "返回资料" }).click();
  console.log("Publisher PDF downloaded into local attachments and page 9 rendered.");
  await search.fill("语文 一年级 上册");
  const online = page.locator(".textbook-tile").filter({ hasText: "人民教育出版社" }).first();
  const [catalog] = await Promise.all([
    application.waitForEvent("window"),
    online.getByRole("button", { name: "阅读出版社原版" }).click(),
  ]);
  const bookUrl = "https://book.pep.com.cn/1211001101241/";
  let reader;
  for (let attempt = 0; attempt < 80; attempt++) {
    reader = application.windows().find((window) => window.url().startsWith(bookUrl));
    if (!reader) {
      for (const window of application.windows()) {
        if (window === page || window.isClosed()) continue;
        const recovered = await window.title().catch(() => "") === "出版社访问状态";
        const restricted = window.url().startsWith("https://book.pep.com.cn/") &&
          await window.locator("h1").filter({ hasText: /Forbidden|访问受限|验证/i }).count() > 0;
        if (recovered || restricted) {
          reader = window;
          break;
        }
      }
    }
    if (reader) break;
    await page.waitForTimeout(500);
  }
  assert(reader, "Expected an official reading window from the publisher catalogue");
  assert.equal(await reader.evaluate(() => typeof window.classmemo), "undefined");
  await reader.waitForFunction(() =>
    [...document.querySelectorAll("input")].some(el => el.value === "1/118") ||
    /Forbidden|验证|访问受限/i.test(document.title) || document.title === "出版社访问状态",
  );
  if (/Forbidden|验证|访问状态|访问受限/i.test(await reader.title())) {
    await reader.screenshot({ path: join(output, "mainland-publisher-access.png") });
    console.log("Publisher did not serve the live book:", await reader.title(), await reader.locator("h1").first().textContent().catch(() => ""));
    if (await reader.title() === "出版社访问状态") {
      await reader.getByRole("link", { name: "出版社教材目录" }).waitFor();
    }
  } else {
    await reader.keyboard.press("ArrowRight");
    await reader.waitForFunction(() => [...document.querySelectorAll("input")].some(el => el.value === "2-3/118"));
    await reader.waitForTimeout(600);
    await reader.screenshot({ path: join(output, "mainland-publisher-page.png") });
    console.log("Publisher's own Chinese reader navigated from 1/118 to 2–3/118 inside the app.");
  }
  await reader.close();
  if (!catalog.isClosed()) await catalog.close();
  await checkReaderNavigation();
  await closeDesktop(application, displayServer);
  application = undefined;
  displayServer = undefined;
  await launch(true);
  await showAcrossSubjects();
  await page.locator(".books-owned").getByRole("button", { name: "阅读本机教材" }).click();
  await readPage(11);
  await page.screenshot({ path: join(output, "mainland-cold-offline.png") });
  console.log("Cold start with HTTP(S) blocked. Page 11 rendered from the saved PDF.");
} catch (error) {
  console.error("Current book view", await page?.locator(".textbook-shelf").innerText({timeout:1000}).catch(()=>""));
  throw error;
} finally {
  await closeDesktop(application, displayServer);
  await rm(workspace, { recursive: true, force: true });
}
