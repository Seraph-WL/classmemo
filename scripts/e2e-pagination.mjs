// Run after building the desktop renderer and debug worker.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { launchDesktop, closeDesktop } from "./fixtures/desktop-session.mjs";

const root = resolve(import.meta.dirname, "..");
const workspace = await mkdtemp(join(tmpdir(), "classmemo-pagination-"));
let app, server;
try {
  ({ application: app, displayServer: server } = await launchDesktop(root, workspace));
  const page = await app.firstWindow();
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on("pageerror", e => errors.push(String(e)));
  await page.locator('[data-act="w-mode"][data-m="demo"]').click();
  await page.locator('[data-act="w-go"]').click();
  await page.locator('[data-act="cm-resources"]').first().waitFor();
  await page.evaluate(async () => {
    await window.classmemoWorkbench.flush();
    window.UI.closeDrawer();
    const cls = window.curCls();
    window.S.qb = Array.from({ length: 181 }, (_, i) => window.normQ({
      id: "pagination-" + i, stem: "分页练习 " + (i + 1), type: "short", ans: "1", score: 2, ct: i + 1,
    }));
    const items = window.S.qb.slice(0, 16).map(q => ({ ...q, qid: q.id }));
    const paper = window.normPaper({ id: "pagination-paper", title: "分页练习", cids: [cls.id], items });
    window.S.papers = [paper];
    window.QP.pid = paper.id;
    window.S.marks = [window.normMark({
      pid: paper.id, cid: cls.id,
      rows: { [cls.students[0].id]: { g: Array(16).fill(0), a: Array(16).fill("0") } },
    })];
    window.S.changes = Array.from({ length: 211 }, (_, i) => ({
      id: "pagination-change-" + i, date: "2026-11-30", pid: "*", act: "cancel", note: "记录 " + i,
    }));
    window.QW.range = "all";
    window.reindex();
    window.UI.go("qbank");
  });

  const pager = label => page.getByRole("navigation", { name: label });
  const go = (nav, n) => nav.getByRole("button", { name: "第 " + n + " 页", exact: true }).click();
  const win = await app.browserWindow(page);
  await win.evaluate(window => window.setContentSize(960, 720));
  await win.dispose();
  const bank = pager("题库分页");
  await bank.waitFor();
  assert.equal(await page.locator(".q-list .q-card").count(), 30);
  const first = page.locator('[data-chg="qb-sel"]').first();
  const firstId = await first.getAttribute("data-id");
  await first.check();
  const jump = bank.getByRole("textbox", { name: "跳转页码" });
  await jump.fill("7");
  await jump.press("Enter");
  assert.equal(await page.locator(".q-list .q-card").count(), 1);
  const lastId = await first.getAttribute("data-id");
  assert.notEqual(lastId, firstId);
  await first.check();
  await go(bank, 1);
  assert.equal(await first.isChecked(), true);
  assert.equal(await page.evaluate(() => Object.keys(window.QB.sel).length), 2);
  await go(bank, 7);
  const query = page.locator('[data-inp="qb-q"]');
  await query.fill("练习 181");
  await page.waitForFunction(() => document.querySelector(".q-list .q-card")?.textContent.includes("分页练习 181"));
  await query.fill("");
  await bank.waitFor();
  assert.equal(await bank.locator('[aria-current="page"]').textContent(), "1");
  await go(bank, 7);
  await page.evaluate(() => { window.S.qb.pop(); window.UI.go("qbank"); });
  assert.equal(await bank.locator('[aria-current="page"]').textContent(), "6");
  assert.equal(await page.locator(".q-list .q-card").count(), 30);

  await page.evaluate(() => window.UI.go("qpaper"));
  const picker = pager("选题区分页");
  await go(picker, 5);
  assert(await picker.evaluate(nav => {
    const bounds = nav.getBoundingClientRect();
    return Array.from(nav.querySelectorAll("button")).every(button => {
      const rect = button.getBoundingClientRect();
      return rect.width >= 24 && rect.height >= 24 && rect.left >= bounds.left && rect.right <= bounds.right + 1;
    });
  }), "page controls should fit the narrow picker pane");
  assert.equal(await page.locator("#qpBank .qp-bq").count(), 20);
  await page.evaluate(() => window.UI.go("qwrong"));
  await go(pager("错题分页"), 2);
  assert.deepEqual(await page.locator(".qw-rk").allTextContents(), ["13", "14", "15", "16"]);

  await page.evaluate(() => window.UI.go("timetable"));
  await go(pager("调课记录分页"), 22);
  assert.equal(await page.locator(".chg-list .chg").count(), 1);
  assert.match(await page.locator(".chg-list").innerText(), /记录 210/);
  assert.deepEqual(errors, []);
  console.log("Passed all four native pagers, selection, filtering, keyboard jump, last-page removal and rank numbering.");
} finally {
  await closeDesktop(app, server);
  await rm(workspace, { recursive: true, force: true });
}
