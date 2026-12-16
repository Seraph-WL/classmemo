// Live verification of published exam PDFs. Run separately from the offline suite.
import { openPage } from './fixtures/workstation-navigation.mjs';
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { launchDesktop, closeDesktop } from "./fixtures/desktop-session.mjs";

const root = resolve(import.meta.dirname, "..");
const data = await mkdtemp(join(tmpdir(), "cm-exam-archive-"));
const fixtureDir = process.env.CLASSMEMO_EXAM_PDF_FIXTURES;
const evidence = process.env.CLASSMEMO_EXAM_EVIDENCE;
if (evidence) await mkdir(evidence, { recursive: true });
let app, display, page;
async function launch() {
  ({ application: app, displayServer: display } = await launchDesktop(
    root,
    data,
  ));
  page = await app.firstWindow();
  page.setDefaultTimeout(20000);
}
// Replay real, hash-checked publisher bytes, with a failed first answer request.
async function replayPublisher() {
  const catalog = name => readFile(join(root, "packages/shared/src/" + name), "utf8").then(JSON.parse);
  const history = (await catalog("regional-papers.json")).find(p => p.id === "jx-2025-civics-history");
  const math = (await catalog("high-math-papers.json")).find(p => p.year === 2021 && p.region === "北京");
  const files = [history, math, history.supplements.find(s => s.id.endsWith("-history"))];
  const resources = Object.fromEntries(files.map(file => [file.pdfUrl, { path: join(fixtureDir, file.id + ".pdf"), id: file.id }]));
  await app.evaluate(({ net }, entries) => {
    const read = process.getBuiltinModule("fs/promises").readFile;
    const requests = globalThis.examFixtureRequests = [];
    net.fetch = async url => {
      const file = entries[String(url)];
      if (!file) throw Error("Unexpected resource: " + url);
      requests.push(file.id);
      if (file.id.endsWith("-answer-history") && requests.filter(id => id === file.id).length === 1)
        return new Response("", {status: 503});
      return new Response(await read(file.path));
    };
  }, resources);
}
async function resources() {
  await openPage(page, 'resources');
  await page.getByRole("tab", { name: "资源目录" }).click();
}
const field = (name) => page.getByRole("combobox", { name, exact: true });
async function select(year, region) {
  await field("阅读方式").selectOption("local");
  await field("考试年份").selectOption(year);
  await field("考试地区").selectOption(region);
}
// Official hosts can stream for several minutes. A progressing transfer is healthy.
async function waitForFile(image, title, container) {
  const started = Date.now();
  let lastChange = started, previous = "";
  while (!await image.isVisible()) {
    const errors = await container.getByRole("alert").allTextContents();
    if (errors.length) throw Error(title + "：" + errors.join(" "));
    const progress = await container.innerText().catch(() => "");
    if (progress !== previous) { previous = progress; lastChange = Date.now(); }
    if (Date.now() - lastChange > 150000 || Date.now() - started > 900000)
      throw Error(title + " 下载等待超时：" + progress.slice(-150));
    await image.waitFor({timeout: 1000}).catch(() => {});
  }
}
async function read(label) {
  const started = Date.now();
  const button = page.getByRole("button", { name: label, exact: true });
  const row = page.locator(".resource-row").filter({ has: button });
  const title = await row.locator("h3").innerText();
  await button.click();
  const dialog = page.getByRole("dialog");
  const scan = dialog.getByAltText("试题原页");
  await waitForFile(scan, title, page.locator(".resource-row").filter({has: page.getByRole("heading", {name: title, exact: true})}));
  console.log(title, "显示试题", ((Date.now() - started) / 1000).toFixed(1), "s");
  assert((await scan.getAttribute("src")).startsWith("data:image/"));
  return dialog;
}
try {
  await launch();
  if (fixtureDir) await replayPublisher();
  await page.locator('[data-act="w-mode"][data-m="blank"]').click();
  await page.locator("#wSub").fill("数学");
  await page.locator("#wStage").selectOption("高中");
  await page.locator("#wClass").fill("高三一班");
  await page.locator('[data-act="w-go"]').click();
  await resources();
  await select("2021", "北京");
  let reader = await read("下载并阅读");
  await reader.getByRole("button", { name: "下一页" }).click();
  await reader.getByAltText("试题原页").waitFor();
  if (evidence)
    await page.screenshot({ path: join(evidence, "beijing-math.png") });
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "按本学科知识点找练习" }).click();
  await page.getByRole("heading", { name: "数学知识点与诊断练习" }).waitFor();
  await field("学段").selectOption("初中");
  await field("学科").selectOption("历史");
  await select("2025", "江西");
  reader = await read("下载并阅读");
  const questionPages = reader.getByRole("navigation", { name: "试题页" });
  const compact = questionPages.getByRole("textbox", { name: "当前页码" });
  if (await compact.isVisible()) assert.equal(await compact.inputValue(), "6");
  else assert.equal(await questionPages.getByRole("button", { name: "第 6 页", exact: true }).getAttribute("aria-current"), "page");
  if (fixtureDir) assert.deepEqual(await app.evaluate(() => globalThis.examFixtureRequests.filter(id => id.startsWith("jx-"))), ["jx-2025-civics-history"]);
  await reader.getByText("查看本卷官方参考答案").click();
  if (fixtureDir) {
    await reader.getByRole("alert").waitFor();
    assert(await reader.getByAltText("试题原页").isVisible());
    await reader.getByRole("button", {name:"重试"}).click();
  }
  await waitForFile(reader.getByAltText("官方参考答案页"), "历史参考答案", reader);
  if (evidence)
    await page.screenshot({ path: join(evidence, "jiangxi-history.png") });
  await closeDesktop(app, display);
  app = undefined;
  display = undefined;
  await launch();
  // Main-process fetch now fails if reopening either PDF touches the network.
  await app.evaluate(({ net }) => {
    net.fetch = async () => {
      throw Error("offline");
    };
  });
  await resources();
  await select("2025", "江西");
  reader = await read("打开本机试卷");
  await reader.getByText("查看本卷官方参考答案").click();
  await reader.getByAltText("官方参考答案页").waitFor();
  console.log(
    "PASS packaged archive search, real high school PDF, related exercises, Jiangxi history start at page 6, matching answer PDF, offline restart and reread.",
  );
} catch (err) {
  if (page)
    console.error(
      (
        await page
          .locator(".exam-archive")
          .innerText()
          .catch(() => "")
      ).slice(-1500),
    );
  throw err;
} finally {
  await closeDesktop(app, display);
  await rm(data, { recursive: true, force: true });
}
