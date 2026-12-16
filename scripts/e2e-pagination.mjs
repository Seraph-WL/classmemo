// Run after building the desktop renderer and debug worker.
import { sidebarLink } from './fixtures/workstation-navigation.mjs';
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
  await sidebarLink(page, 'qbank').waitFor();
  await page.evaluate(async () => {
    await window.classmemoWorkbench.flush();
    window.UI.closeDrawer();
    const cls = window.curCls();
    window.S.qb = Array.from({ length: 181 }, (_, i) => window.normQ({
      id: "pagination-" + i, stem: "分页练习 " + (i + 1), type: "short", ans: "1", score: 2, ct: i + 1,
    }));
    const last = window.S.qb.at(-1);
    const longWord = 'knowledgePoint'.repeat(18);
    Object.assign(last, {
      type: 'choice', stem: last.stem + '：已知 $x^2 + 1 = 5$，求 x 的取值。'.repeat(4),
      opts: ['A', longWord, '$x = -2$', '其他'], ans: '$x = 2$', ana: '完整解析 ' + longWord,
      kp: [longWord, '方程'], src: '导入 ' + longWord, img: 'illustration',
    });
    const drawing = document.createElement('canvas');
    drawing.width = 1200;
    drawing.height = 220;
    const context = drawing.getContext('2d');
    context.fillStyle = 'steelblue';
    context.beginPath();
    context.arc(400, 100, 60, 0, Math.PI * 2);
    context.fill();
    window.IMG.cache.illustration = drawing.toDataURL('image/png');
    const items = window.S.qb.slice(0, 17).map(q => ({ ...q, qid: q.id }));
    const paper = window.normPaper({ id: "pagination-paper", title: "分页练习".repeat(22), cids: [cls.id], items });
    window.S.papers = [paper];
    window.QP.pid = paper.id;
    window.S.marks = [window.normMark({
      pid: paper.id, cid: cls.id,
      rows: { [cls.students[0].id]: { g: items.map(() => 0), a: items.map(() => "0") } },
    })];
    window.S.changes = Array.from({ length: 211 }, (_, i) => ({
      id: "pagination-change-" + i, date: "2026-11-30", pid: "*", act: "cancel", note: "记录 " + i,
    }));
    window.QW.range = "all";
    window.reindex();
    window.save(true);
    await window.classmemoWorkbench.flush();
    window.UI.go("qbank");
  });

  const pager = label => page.getByRole("navigation", { name: label });
  const compactInput = nav => nav.getByRole("textbox", { name: "当前页码", exact: true });
  async function go(nav, n) {
    await nav.waitFor();
    const input = compactInput(nav);
    if (await input.isVisible()) {
      await input.fill(String(n));
      await input.press("Enter");
    } else {
      await nav.getByRole("button", { name: "第 " + n + " 页", exact: true }).click();
    }
  }
  async function assertCurrent(nav, n) {
    await nav.waitFor();
    const input = compactInput(nav);
    if (await input.isVisible()) assert.equal(await input.inputValue(), String(n));
    else assert.equal(await nav.getByRole("button", { name: "第 " + n + " 页", exact: true }).getAttribute("aria-current"), "page");
  }
  const win = await app.browserWindow(page);
  const bank = pager("题库分页");
  await bank.waitFor();
  assert.equal(await page.locator(".q-list .q-card").count(), 30);
  const firstCard = page.locator('.q-list .q-card').first();
  const first = firstCard.getByRole('checkbox');
  const firstId = await first.getAttribute("data-id");
  await firstCard.locator('img').evaluate(img => img.decode());
  await firstCard.locator('summary').click();
  for (const [width, colorScheme] of [[720, 'dark'], [1320, 'light']]) {
    await win.evaluate((window, width) => window.setContentSize(width, 720), width);
    await page.emulateMedia({colorScheme});
    await page.waitForFunction(w => innerWidth === w, width);
    await firstCard.waitFor({state:'visible'});
    const initialHeight = (await firstCard.boundingBox()).height;
    await first.focus();
    await first.press('Space');
    await firstCard.locator('details[open]').waitFor();
    assert(await first.isChecked());
    assert(await first.evaluate(input => input === document.activeElement));
    assert(Math.abs((await firstCard.boundingBox()).height - initialHeight) < 1, 'selection preserves the height of the expanded question');
    assert(await firstCard.evaluate(card => {
      const rect = card.getBoundingClientRect();
      const elements = card.querySelectorAll('.q-stem, .q-img, .q-opts > div, .q-tags > *, .q-act button, .q-ans > span, .mx');
      return [...elements].every(el => {
        const r = el.getBoundingClientRect();
        return r.left >= rect.left && r.right <= rect.right + 1 && r.bottom <= rect.bottom + 1;
      }) && card.querySelector('.q-stem math') && card.querySelector('.q-img').naturalWidth === 1200
        && card.nextElementSibling.getBoundingClientRect().top > rect.bottom;
    }), 'question content and controls fit inside the selected card at ' + width);
    const bulk = page.locator('.q-bulk');
    assert(await bulk.evaluate(bar => bar.scrollWidth <= bar.clientWidth + 1));
    await bulk.getByRole('button', {name:'取消选择'}).click();
    assert(await firstCard.locator('details').evaluate(details => details.open));
    const all = bulk.locator('[data-act="qb-sel-all"]');
    await all.press('Enter');
    assert.equal(await page.locator('.q-list .q-card input:checked').count(), 30);
    const none = bulk.locator('[data-act="qb-sel-none"]');
    assert(await none.evaluate(button => button === document.activeElement));
    await none.press('Enter');
  }
  await win.evaluate(window => window.setContentSize(960, 720));
  await win.dispose();
  const middle = page.locator('[data-chg="qb-sel"]').nth(17);
  await middle.scrollIntoViewIfNeeded();
  await middle.focus();
  const scrollTop = () => page.locator('#main > .page').evaluate(el => el.scrollTop);
  const before = await scrollTop();
  await middle.press('Space');
  assert.equal(await scrollTop(), before, 'checking a question keeps the reading position');
  await middle.press('Space');
  await first.check();
  const jump = await compactInput(bank).isVisible() ? compactInput(bank) : bank.getByRole("textbox", { name: "跳转页码" });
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
  await assertCurrent(bank, 1);
  await go(bank, 7);
  await page.evaluate(() => { window.S.qb.pop(); window.UI.go("qbank"); });
  await assertCurrent(bank, 6);
  assert.equal(await page.locator(".q-list .q-card").count(), 30);

  await page.evaluate(() => {
    window.UI.act["qb-import"]();
    const formula = "$" + Array.from({length: 40}, (_, i) => "a_{" + i + "}").join("+") + "$";
    window.QI.list = [window.normQ({
      type: "choice", stem: "阅读材料。".repeat(20) + formula + "题干末尾", opts: ["第一个选项", "最后一个选项"],
    })];
    window.QI.pick = {0: 1};
    window.renderQI();
  });
  const imported = page.locator(".qi-tbl details");
  await imported.locator("summary").press("Enter");
  assert(await imported.locator(".qi-stem").getByText(/题干末尾/).isVisible());
  assert(await imported.getByText(/最后一个选项/).isVisible());
  assert(await imported.locator(".mx").evaluate(el => el.scrollWidth > el.clientWidth));
  assert(await page.locator("#qiBody .tbl-wrap").evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await imported.locator("summary").press("Enter");
  assert.equal(await imported.getAttribute("open"), null);
  await page.evaluate(() => window.UI.closeModal());

  await page.evaluate(() => window.UI.go("qpaper"));
  const picker = pager("选题区分页");
  await go(picker, 5);
  assert(await picker.evaluate(nav => {
    const bounds = nav.getBoundingClientRect();
    return Array.from(nav.querySelectorAll("button, input")).filter(el => el.getClientRects().length).every(el => {
      const rect = el.getBoundingClientRect();
      return rect.width >= 24 && rect.height >= 24 && rect.left >= bounds.left && rect.right <= bounds.right + 1;
    });
  }), "page controls should fit the narrow picker pane");
  assert.equal(await page.locator("#qpBank .qp-bq").count(), 20);
  await page.evaluate(() => window.UI.go("qwrong"));
  const wrong = pager("错题分页");
  assert.equal(await wrong.locator(".pagination-summary").innerText(), "共 17 道");
  assert(await wrong.getByRole("button", { name: "上一页" }).isDisabled());
  await assertCurrent(wrong, 1);
  await go(wrong, 2);
  await assertCurrent(wrong, 2);
  assert(await wrong.getByRole("button", { name: "下一页" }).isDisabled());
  assert.deepEqual(await page.locator(".qw-rk").allTextContents(), ["13", "14", "15", "16", "17"]);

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
