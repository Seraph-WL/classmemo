import { switchClass } from './fixtures/class-switcher.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';

const root = resolve(import.meta.dirname, '..');
const data = await mkdtemp(join(tmpdir(), 'classmemo-mixed-desks-'));
let application, displayServer;
try {
  ({ application, displayServer } = await launchDesktop(root, data));
  const page = await application.firstWindow();
  page.setDefaultTimeout(7000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const stage = page.locator('#stage');
  const seat = key => stage.locator('[data-seat="' + key + '"]');
  const act = key => page.locator('[data-act="' + key + '"]:visible').first().click();
  const form = page.locator('#cfLayout');
  const flush = () => page.evaluate(() => window.classmemoWorkbench.flush());
  const setup = page.locator('#wBlank');
  await setup.locator('#wClass').fill('五列一班、五列二班');
  await setup.getByText('调整课桌布局', { exact: true }).click();
  await setup.getByLabel('每排座位列数').selectOption('5');
  assert(await setup.getByRole('heading', { name:'逐桌拼桌' }).isVisible());
  await setup.getByLabel('第 1 桌列').selectOption('1');
  await setup.getByLabel('第 2 桌列').selectOption('3');
  assert.equal(await setup.getByLabel('每排座位列数').inputValue(), '5');
  assert.equal(await setup.getByLabel('每张桌子').inputValue(), 'mixed');
  for (const [index, expected] of ['1','3','1'].entries()) {
    assert.equal(await setup.getByLabel('第 ' + (index + 1) + ' 桌列').inputValue(), expected);
  }
  if (process.env.CLASSMEMO_SEATING_EVIDENCE) await page.screenshot({path:join(process.env.CLASSMEMO_SEATING_EVIDENCE, 'seating-welcome.png')});
  await act('w-go');
  await stage.locator('.scene-svg').waitFor();
  assert.deepEqual(await page.evaluate(() => window.S.classes.map(c => c.layout.deskSizes)), [[1,3,1],[1,3,1]]);
  await act('cls-edit');
  await form.getByLabel('前后排数').selectOption('2');
  await form.getByLabel('讲台左侧加座').selectOption('1');
  assert.equal(await form.getByLabel('前后排数').inputValue(), '2');
  assert.equal(await form.getByLabel('讲台右侧加座').inputValue(), '0');
  if (process.env.CLASSMEMO_SEATING_EVIDENCE) {
    await page.screenshot({path:join(process.env.CLASSMEMO_SEATING_EVIDENCE, 'seating-settings.png')});
  }
  await act('cf-save');
  await act('stu-import');
  await page.locator('#impText').fill('学号\t姓名\n01\t叶一\n02\t林二\n03\t周三');
  await act('imp-go');
  await stage.locator('.seat.has').first().waitFor();
  const ids = await page.evaluate(() => window.curCls().students.map(s => s.id));
  assert.equal(await stage.locator('.seat').count(), 11);
  await page.locator('[data-act="cls-mode"][data-mode="seat"]').click();
  await seat('0-1').click(); await seat('1-4').click();
  assert.equal(await seat('1-4').getAttribute('data-sid'), ids[1]);
  assert.equal(await seat('0-1').getAttribute('data-sid'), null);
  const publicOpen = application.waitForEvent('window');
  await act('cm-classroom');
  await page.locator('[data-cm="room"]').click();
  const viewer = await publicOpen;
  viewer.setDefaultTimeout(7000);
  await viewer.locator('.room-plan [data-seat="1-4"] title').waitFor({state:'attached'});
  assert.equal(await viewer.locator('.room-plan [data-seat="1-4"] title').textContent(), '林二');
  assert.equal(await viewer.locator('.room-plan .vacant-seat').count(), 8);
  await page.locator('#modalHost [data-act="modal-close"]').click();
  const x = () => page.evaluate(() => ['0-0','0-1','0-2','0-3','0-4'].map(k => window.Cls.L.pos(k).cx));
  async function verifyJoins(target, row, groups) {
    const tops = await target.locator('.scene-svg').evaluate((svg, row) => {
      return Array.from(svg.querySelectorAll('[data-seat^="' + row + '-"]')).map(seat => {
        const points = seat.querySelector('.ink-desk-top').points;
        return { column: Number(seat.dataset.seat.split('-')[1]), edges: Array.from(points, p => [p.x, p.y]) };
      }).sort((a, b) => a.column - b.column);
    }, row);
    const ends = new Set();
    let count = 0;
    for (const size of groups) { count += size; ends.add(count); }
    assert.equal(tops.length, count);
    for (let col = 1; col < tops.length; col++) {
      const a = tops[col - 1].edges, b = tops[col].edges;
      for (const [previous, next] of [[a[1], b[0]], [a[2], b[3]]]) {
        if (ends.has(col)) assert(Math.abs(previous[0] - next[0]) > 15, 'a walking aisle remains between desk groups');
        else assert.deepEqual(previous, next, 'joined desktops share the entire physical edge');
      }
    }
  }
  const before = await x();
  for (const target of [page, viewer]) await verifyJoins(target, 0, [1,3,1]);
  assert(before[1]-before[0] > before[2]-before[1]);
  assert(Math.abs((before[2]-before[1]) - (before[3]-before[2])) < 0.001);
  assert(before[4]-before[3] > before[3]-before[2]);
  if (process.env.CLASSMEMO_SEATING_EVIDENCE) {
    await page.screenshot({path:join(process.env.CLASSMEMO_SEATING_EVIDENCE, 'seating-workbench.png')});
    await viewer.screenshot({path:join(process.env.CLASSMEMO_SEATING_EVIDENCE, 'seating-projector.png')});
  }
  const editSeats = () => page.getByRole('button', {name:'拼桌与列数',exact:true}).click();
  const editForm = page.locator('#cmSeatLayout');
  await editSeats();
  assert(await editForm.getByLabel('第 1 桌列').isVisible());
  await editForm.getByRole('button', {name:'调整第 2 排'}).click();
  await editForm.getByLabel('第 1 桌列').selectOption('2');
  await act('cm-seat-save');
  assert.deepEqual(await page.evaluate(() => window.curCls().layout.deskRows), {'1':[2,3,1]});
  assert.equal(await stage.locator('.seat').count(), 12);
  assert.equal(await seat('0-5').count(), 0, 'shorter first row has no phantom chair');
  assert.equal(await seat('1-5').getAttribute('data-sid'), ids[1], 'keeps the pupil at the unchanged third desk');
  await viewer.locator('.room-plan [data-seat="1-5"] title').waitFor({state:'attached'});
  assert.equal(await viewer.locator('.room-plan [data-seat="1-5"] title').textContent(), '林二');
  assert.equal(await viewer.locator('.room-plan [data-seat="0-5"]').count(), 0);
  if (process.env.CLASSMEMO_SEATING_EVIDENCE) {
    await editSeats();
    await editForm.getByLabel('调整范围').selectOption('1');
    await page.screenshot({path:join(process.env.CLASSMEMO_SEATING_EVIDENCE,'seating-individual-desks.png')});
    const main = await application.browserWindow(page);
    const initial = await main.evaluate(win => win.getSize());
    await main.evaluate(win => win.setSize(750, 660));
    await page.waitForFunction(() => window.innerWidth < 810);
    await editForm.getByLabel('桌组列数').scrollIntoViewIfNeeded();
    assert(await editForm.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await page.screenshot({path:join(process.env.CLASSMEMO_SEATING_EVIDENCE,'seating-individual-narrow.png')});
    await main.evaluate((win, size) => win.setSize(size[0], size[1]), initial);
    await main.dispose();
    await act('cm-seat-save');
    await viewer.screenshot({path:join(process.env.CLASSMEMO_SEATING_EVIDENCE,'seating-individual-projection.png')});
  }
  await act('view-flip');
  assert.equal(await stage.locator('.seat').count(),12);
  assert.equal(await seat('0-5').count(),0);
  assert.equal(await seat('1-5').getAttribute('data-sid'), ids[1]);
  await viewer.getByText('老师视角').waitFor();
  for (const target of [page, viewer]) await verifyJoins(target, 1, [2,3,1]);
  await act('seat-undo');
  assert.equal(await seat('1-4').getAttribute('data-sid'), ids[1]);

  assert((await x())[1] < (await x())[0]);
  await viewer.getByText('老师视角').waitFor();
  assert.equal(await seat('1-4').getAttribute('data-sid'),ids[1]);
  const openClassSettings = async () => {
    await page.locator('#app .nav a[data-page="students"]').click();
    await act('stu-cls-edit');
  };
  const saveClassSettings = async () => {
    await act('cf-save');
    await page.locator('#app .nav a[data-page="class"]').click();
  };
  await openClassSettings();
  await form.getByLabel('每排座位列数').selectOption('3');
  await saveClassSettings();
  assert.equal(await seat('0-0').getAttribute('data-sid'), ids[0]);
  assert.equal(await seat('0-2').getAttribute('data-sid'), ids[2]);
  assert.equal(await seat('0-1').getAttribute('data-sid'), ids[1]);
  await viewer.locator('.room-plan [data-seat="1-4"]').waitFor({state:'detached'});
  const historySize = () => page.evaluate(() => window.seatUndo(window.curCls()).length);
  const changes = await historySize();
  await openClassSettings(); await saveClassSettings();
  assert.equal(await historySize(), changes, 'unchanged class settings should not add an undo step');
  await page.evaluate(() => { window.Cls.undo = JSON.parse(JSON.stringify(window.Cls.undo)); });
  await act('seat-undo');
  assert.equal(await seat('1-4').getAttribute('data-sid'), ids[1]);
  await openClassSettings();
  await form.getByLabel('每排座位列数').selectOption('3');
  await saveClassSettings();
  await page.evaluate(id => {
    const cls = window.curCls();
    cls.seats[id] = '1-0';
    window.save(); window.drawScene();
  }, ids[1]);
  await act('seat-undo');
  assert.equal(await seat('1-0').getAttribute('data-sid'), ids[1], 'other teacher’s changed seat must survive');
  assert.equal(await form.count(), 0);
  assert.equal(await stage.locator('.seat').count(), 7);
  assert.equal(await historySize(), 0, 'stale history should not overwrite the changed class');
  await seat('1-2').click();
  await page.locator('#fName').fill('新同学');
  await act('stu-save');
  const added = await seat('1-2').getAttribute('data-sid');
  assert(added);
  const other = await page.evaluate(() => window.S.classes.find(c => c.id !== window.curCls().id).id);
  const edit = id => page.evaluate(id => window.openStudentForm(window.stuById(id), {}), id);
  await edit(ids[1]);
  await page.locator('#fCls').selectOption(other);
  await act('stu-save');
  await flush();
  await switchClass(page, other);
  assert.equal(await stage.locator('.seat.has').getAttribute('data-sid'), ids[1]);
  assert.equal(await stage.locator('.seat').count(), 30);
  await edit(ids[1]);
  await act('stu-del'); await act('confirm-ok'); await flush();
  assert.equal(await stage.locator('.seat.has').count(), 0);
  await switchClass(page);
  await flush(); await page.reload(); await stage.locator('.scene-svg').waitFor();
  assert.equal(await seat('1-2').getAttribute('data-sid'), added);
  assert.equal(await seat('0-1').getAttribute('data-sid'), null);
  assert.equal(await seat('0-2').getAttribute('data-sid'), ids[2]);
  const classes = await page.evaluate(async () => (await window.classmemo.request('entity.list',{kind:'class'})).items);
  assert.deepEqual(classes.map(c => c.data.seatColumns).sort(),[3,5]);
  await page.locator('[data-act="cls-mode"][data-mode="seat"]').click();
  await editSeats();
  await editForm.getByLabel('调整范围').selectOption('1');
  await editForm.getByLabel('第 1 桌列').selectOption('2');
  await act('cm-seat-save'); await flush(); await page.reload(); await stage.locator('.scene-svg').waitFor();
  const restored = await page.evaluate(() => window.curCls().layout.deskRows);
  assert.deepEqual(restored, {'1':[2,2]});
  assert.equal(await seat('1-3').getAttribute('data-sid'), added);
  assert.equal(await seat('0-3').count(),0);
  await page.locator('[data-act="cls-mode"][data-mode="seat"]').click();
  await editSeats();
  await editForm.getByLabel('调整范围').selectOption('1');
  await editForm.getByLabel('桌组列数').selectOption('1');
  await act('cm-seat-save');
  assert.equal(await seat('1-2').count(), 0);
  assert.equal(await stage.locator('.seat.has').count(), 3);
  await editSeats();
  await editForm.getByLabel('调整范围').selectOption('1');
  await editForm.getByRole('button', {name:'本排沿用默认'}).click();
  await act('cm-seat-save');
  assert.equal(await page.evaluate(() => window.curCls().layout.deskRows), undefined);
  await act('seat-undo');
  assert.deepEqual(await page.evaluate(() => window.curCls().layout.deskRows), {'1':[2]});
  await editSeats();
  await editForm.getByLabel('每排座位列数').selectOption('1');
  await editForm.getByLabel('前后排数').selectOption('1');
  await act('cm-seat-save');
  assert.equal(await stage.locator('.seat.has').count(), 3, 'new rows absorb the roster after shrinking capacity');
  assert.equal(await page.evaluate(() => window.curCls().layout.rows),3);
  assert.deepEqual(errors, []);
  console.log('Verified independent rows and desk capacities, desk-column changes and reset, retained seat assignments, empty seats, capacity growth, both classroom views and projection, undo, enrollment, transfer, removal and SQLite reload.');
} finally {
  await closeDesktop(application,displayServer);
  await rm(data,{recursive:true,force:true});
}
