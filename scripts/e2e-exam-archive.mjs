// Live verification of published exam PDFs. Run separately from the offline suite.
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { launchDesktop, closeDesktop } from "./fixtures/desktop-session.mjs";

const root = resolve(import.meta.dirname, "..");
const data = await mkdtemp(join(tmpdir(), "cm-exam-archive-"));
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
async function resources() {
  await page.locator('[data-act="cm-resources"]').first().click();
  await page.getByRole("tab", { name: "资源目录" }).click();
}
const field = (name) => page.getByRole("combobox", { name, exact: true });
async function select(year, region) {
  await field("阅读方式").selectOption("local");
  await field("考试年份").selectOption(year);
  await field("考试地区").selectOption(region);
}
async function read(label) {
  await page.getByRole("button", { name: label, exact: true }).click();
  const dialog = page.getByRole("dialog");
  const scan = dialog.getByAltText("试题原页");
  await scan.waitFor({ timeout: 180000 });
  assert((await scan.getAttribute("src")).startsWith("data:image/"));
  return dialog;
}
try {
  await launch();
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
  await reader.getByText("查看本卷官方参考答案").click();
  await reader.getByAltText("官方参考答案页").waitFor();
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
