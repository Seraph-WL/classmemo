import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { launchDesktop, closeDesktop } from "./fixtures/desktop-session.mjs";

const root = resolve(import.meta.dirname, "..");
const data = await mkdtemp(join(tmpdir(), "cm-resource-profile-"));
const evidence = process.env.CLASSMEMO_RESOURCE_EVIDENCE || join(tmpdir(), "cm-resource-profile-proof");
await mkdir(evidence, { recursive: true });
let application, displayServer, page;
async function launch() {
  ({ application, displayServer } = await launchDesktop(root, data));
  page = await application.firstWindow();
  page.setDefaultTimeout(15000);
}
async function openResources() {
  const drawer = page.locator('#drawerHost .mask[data-act="drawer-close"]');
  if (await drawer.isVisible()) await drawer.evaluate(el => el.click());
  await page.locator('[data-act="cm-resources"]').first().click();
  await page.getByRole("heading", { name: "学科资源中心" }).waitFor();
}
const filter = name => page.getByRole("combobox", { name, exact: true });
async function expectRange(stage, subject) {
  await page.waitForFunction(([stage, subject]) => {
    const root = document.querySelector("#classmemo-tools")?.shadowRoot;
    const fields = root?.querySelectorAll(".resource-profile select");
    return fields?.[0]?.value === stage && fields?.[1]?.value === subject;
  }, [stage, subject]);
}
async function bounds(name, width) {
  const frame = page.locator(".teaching-resources");
  const measurements = await frame.evaluate(node => {
    const visible = cell => cell.offsetWidth && cell.offsetHeight;
    const header = [...node.querySelectorAll(".panel-header")].find(visible);
    const row = [...node.querySelectorAll(".resource-row")].find(visible);
    const rect = node.getBoundingClientRect();
    const next = header?.nextElementSibling;
    return {
      width: rect.width, overflow: node.scrollWidth - node.clientWidth,
      headerGap: next ? next.getBoundingClientRect().top - header.getBoundingClientRect().bottom : null,
      horizontalGap: row?.children.length >= 2
        ? row.children[1].getBoundingClientRect().left - row.children[0].getBoundingClientRect().right : null,
    };
  });
  assert(measurements.overflow <= 1, JSON.stringify({name, width, ...measurements}));
  assert(measurements.headerGap === null || measurements.headerGap >= 10);
  if (measurements.horizontalGap !== null) assert(measurements.horizontalGap <= 32);
  await page.screenshot({ path: join(evidence, name + "-" + width + ".png"), animations: "disabled" });
}
async function settings() {
  await page.locator('[data-act="go"][data-page="settings"]').first().click();
  await page.locator('[data-act="set-sec"][data-s="profile"]').click();
}
try {
  await launch();
  await page.locator('[data-act="w-mode"][data-m="blank"]').click();
  await page.locator("#wName").fill("周老师");
  await page.locator("#wSub").fill("物理");
  await page.locator("#wStage").selectOption("高中");
  await page.locator("#wClass").fill("高二一班");
  await page.locator('[data-act="w-go"]').click();
  await openResources();
  await expectRange("高中", "物理");
  await filter("学科").selectOption("化学");
  await expectRange("高中", "化学");
  await page.getByRole("button", { name: "教材与教学范围" }).click();
  await page.getByLabel("教材章节").fill("化学平衡");
  await page.getByRole("button", { name: "保存教学范围" }).click();
  await page.getByText("教学范围已保存", { exact: true }).waitFor();
  await closeDesktop(application, displayServer);
  application = undefined;
  await launch();
  await openResources();
  await expectRange("高中", "化学");
  await page.getByRole("button", { name: "教材与教学范围" }).click();
  assert.equal(await page.getByLabel("教材章节").inputValue(), "化学平衡");
  await page.getByRole("button", { name: "跟随任教设置" }).click();
  await expectRange("高中", "物理");
  assert.equal(await page.getByLabel("教材章节").inputValue(), "");
  await page.getByRole("button", { name: "收起教材与范围" }).click();

  for (const width of [1440, 760]) {
    await application.evaluate(({BrowserWindow}, w) => BrowserWindow.getAllWindows()[0].setContentSize(w, 850), width);
    for (const [name, tab] of [["catalog","资源目录"], ["books","教材书架"], ["library","本地资料"], ["ranges","课程与考试范围"]]) {
      await page.getByRole("tab", { name: tab }).click();
      await bounds(name, width);
    }
  }
  await page.getByRole("tab", { name: "教材书架" }).click();
  await page.getByText("筛选教材", { exact: true }).click();
  await page.getByLabel("教材地区").selectOption("香港");
  await page.getByRole("heading", { name: "教材目录" }).waitFor();
  assert.equal(await page.getByRole("heading", { name: "内地教材" }).count(), 0);

  await page.getByRole("tab", { name: "资源目录" }).click();
  await page.getByRole("button", { name: "浏览知识点与诊断练习" }).click();
  await page.getByRole("button", { name: "检查数据更新" }).waitFor();
  assert.match(await page.getByRole("link", { name: "题源 · xiaoyang111222" }).getAttribute("href"), /^https:\/\/github.com\/xiaoyang111222\/cn-math-taxonomy/);
  await page.getByRole("link", { name: /CC BY-NC 4.0/ }).waitFor();
  await bounds("taxonomy", 760);

  await filter("学科").selectOption("地理");
  await expectRange("高中", "地理");
  await settings();
  await page.locator('[data-path="teacher.name"]').fill("陈老师");
  await page.locator('[data-path="teacher.subject"]').fill("英语");
  await page.locator('[data-chg="set-stage"]').selectOption("小学");
  await openResources();
  await expectRange("小学", "英语");
  await settings();
  await page.locator('[data-path="teacher.name"]').fill("周老师");
  await page.locator('[data-path="teacher.subject"]').fill("物理");
  await page.locator('[data-chg="set-stage"]').selectOption("高中");
  await openResources();
  await expectRange("高中", "地理");
  console.log("PASS onboarding identity and stage, scoped override and cold reopen, restore defaults, teacher switch/return, four responsive tabs, regional catalogue and visible update/source links.", evidence);
} finally {
  await closeDesktop(application, displayServer);
  await rm(data, { recursive: true, force: true });
}
