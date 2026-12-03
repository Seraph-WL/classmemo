// Isolated real Electron windows and a real homework grant, including touchscreen input on a 375px viewport.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';

const root = resolve(import.meta.dirname, '..');
const data = await mkdtemp(join(tmpdir(), 'cm-standalone-ux-'));
const evidence = process.env.CLASSMEMO_STANDALONE_EVIDENCE || join(root, '.superpowers/evidence/standalone-ux');
await mkdir(evidence, { recursive: true });
const grant = join(data, '科学观察.cmhomework');
const longName = '阿依古丽·艾合买提·' + '阿卜杜拉'.repeat(12);
const longTitle = '观察日志：' + '说明本周不同气温下种子发芽的过程，并比较各组的记录。'.repeat(4);
const longClass = '七年级跨学科生态观察与科学写作联合实践课第二学习小组';
const message = '记录温度和水分，比较两组种子的发芽情况。'.repeat(45);
const students = Array.from({ length: 42 }, (_, i) => ({
  id: 'ux-' + i, no: String(i + 1).padStart(2, '0'),
  name: ['林','赵','陈','王','周','苏','许'][i % 7] + ['知意','子安','思齐','予宁','一凡','静宜'][Math.floor(i / 7)],
  seat: Math.floor(i / 6) + '-' + i % 6,
}));
const room = { kind: 'classroom', view: 'teacher', className: '七年级二班', title: '科学观察 · 种子的一周', students, seating: { desks: [2,2,2], rows: 7, side: { l: 0, r: 0 } } };
const longRoom = { ...room, className: longClass, title: longTitle, message, students: [{ ...students[0], name: longName }, ...students.slice(1)] };
const report = {}, errors = [];
let teacher, rep, display, repDisplay;

async function size(app, page, width, height) {
  const win = await app.browserWindow(page);
  await win.evaluate((window, [w, h]) => { window.setContentSize(w, h); window.show(); window.focus(); }, [width, height]);
  await page.waitForFunction(w => innerWidth === w, width);
  await win.dispose();
}
async function shot(page, name) {
  await page.mouse.move(0,0);
  await page.screenshot({ path: join(evidence, name + '.png') });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name + ' should fit');
}
async function frameTimes(page, name, scrollSelector, external) {
  await page.bringToFront();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const result = page.evaluate(selector => new Promise(resolve => {
    const scroller = selector && document.querySelector(selector);
    let previous, n = 0, movement = 0;
    const intervals = [];
    function step(now) {
      if (previous !== undefined) intervals.push(now - previous);
      previous = now;
      if (scroller) {
        const before = scroller.scrollTop;
        scroller.scrollTop += (Math.floor(n / 12) % 2 ? -1 : 1) * 12;
        movement += Math.abs(scroller.scrollTop - before);
      }
      if (n++ < 60) requestAnimationFrame(step);
      else {
        intervals.sort((a,b) => a-b);
        resolve({ frames: intervals.length, p50Ms: +intervals[29].toFixed(2), p95Ms: +intervals[56].toFixed(2), maxMs: +intervals.at(-1).toFixed(2), movementPx: movement });
      }
    }
    requestAnimationFrame(step);
  }), scrollSelector);
  const [measurement] = await Promise.all([result, external?.()]);
  report[name] = measurement;
  if (scrollSelector) assert(report[name].movementPx > 0, name + ' must actually scroll');
}
async function tap(page, selector) {
  const target = page.locator(selector).first();
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });
    await target.scrollIntoViewIfNeeded();
    const point = await target.evaluate(el => {
      const box = el.getBoundingClientRect();
      if (box.width < 40 || box.height < 43) throw Error('Touch target is too small.');
      const x = (Math.max(box.left, 0) + Math.min(box.right, innerWidth)) / 2;
      const y = (Math.max(box.top, 0) + Math.min(box.bottom, innerHeight)) / 2;
      if (!el.contains(document.elementFromPoint(x, y))) throw Error('Touch point missed ' + el.outerHTML);
      return { x, y };
    });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally { await cdp.detach(); }
}
try {
  ({ application: teacher, displayServer: display } = await launchDesktop(root, join(data, 'teacher')));
  const main = await teacher.firstWindow();
  await main.locator('[data-act="w-mode"][data-m="demo"]').click();
  await main.locator('[data-act="w-go"]').click();
  await main.locator('#stage .scene-svg').waitFor();
  const scope = await main.evaluate(async ({ room, students }) => {
    const cls = window.curCls();
    cls.name = room.className;
    cls.students = students.map(student => ({ ...cls.students[0], ...student }));
    const assignmentId = 'hw-standalone-test';
    window.S.hw.unshift({ id: assignmentId, cid: cls.id, date: '2026-11-30', title: '科学观察日志', kind: '书面作业', st: {} });
    window.save(true);
    await window.classmemoWorkbench.flush();
    return { classId: cls.id, assignmentId };
  }, { room, students });
  const opened = teacher.waitForEvent('window');
  await main.evaluate(s => window.classmemo.presentClassroom(s), room);
  const projector = await opened;
  projector.on('pageerror', e => errors.push(e.message));
  await size(teacher, projector, 1120, 740);
  await projector.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' });
  await projector.locator('.occupied-seat').first().waitFor();
  await shot(projector, 'projector-normal-light');
  const update = s => main.evaluate(value => window.classmemo.updateClassroom(value), s);
  await frameTimes(projector, 'projectorSameSeats', null, async () => {
    for (let i = 0; i < 14; i++) {
      assert(await update(room));
      await new Promise(resolve => setTimeout(resolve, 22));
    }
  });
  await size(teacher, projector, 375, 740);
  await projector.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  assert(await projector.locator('.scene-header').evaluate(el => el.clientHeight <= 48),
    'a typical class name fits on the same header line as the display mode at 375px');
  await update(longRoom);
  await projector.locator('summary').waitFor();
  await tap(projector, 'summary');
  await projector.waitForFunction(() => document.querySelector('details').open);
  assert.match(await projector.locator('.room-names li').innerText(), /阿卜杜拉/);
  await update(longRoom);
  assert(await projector.locator('details').getAttribute('open') !== null);
  await shot(projector, 'projector-long-dark-375');
  await frameTimes(projector, 'projectorLongChalkboardScroll375', '.chalkboard');
  await tap(projector, '.room-zoom');
  await projector.waitForFunction(() => document.querySelector('.room-floor').scrollWidth > document.querySelector('.room-floor').clientWidth);
  await shot(projector, 'projector-zoom-dark-375');
  await tap(projector, '.room-zoom');
  await projector.waitForFunction(() => document.querySelector('.room-zoom').getAttribute('aria-pressed') === 'false');
  await update({ kind: 'birthday', view: 'student', className: longClass, title: '生日快乐', studentName: longName, celebrating: true, message: '愿你永远保持好奇。' });
  await projector.locator('.recipient').waitFor();
  const card = await projector.evaluate(() => {
    const rect = selector => document.querySelector(selector).getBoundingClientRect();
    return {
      header: rect('.scene-header').height, available: rect('.scene-header').width,
      nameWidth: rect('.class-label').width, nameTop: rect('.class-label').top,
      modeBottom: rect('.mode-label').bottom, copyTop: rect('.card-copy').top,
      messageBottom: rect('.card-message').bottom, height: innerHeight,
      student: document.querySelector('.recipient').textContent,
    };
  });
  assert(card.nameTop >= card.modeBottom && card.nameWidth >= card.available - 1 && card.header <= 100,
    'a long class name uses the available line and the header fits in 100px');
  assert(card.student === longName && card.copyTop < card.height / 2 && card.messageBottom < card.height,
    'the full recipient and birthday message remain readable in a 375 × 740 window');
  assert.equal(await projector.locator('.card-emblem').evaluate(el => getComputedStyle(el).animationName), 'none');
  await shot(projector, 'projector-card-dark-375');
  const closed = projector.waitForEvent('close');
  await main.evaluate(() => window.classmemo.closeClassroom());
  await closed;
  assert.equal(await update(room), false);
  await teacher.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ filePath, canceled: false }); }, grant);
  await main.evaluate(scope => window.classmemo.homeworkGrant('issue', scope), scope);
  const enrolled = JSON.parse(await readFile(grant)).snapshot.students;
  assert.equal(enrolled.length, students.length);
  assert.deepEqual(enrolled.filter(student => student.mark), [], 'fresh grant contains no registered students');
  ({ application: rep, displayServer: repDisplay } = await launchDesktop(root, join(data, 'rep'), [grant]));
  const terminal = await rep.firstWindow();
  terminal.on('pageerror', e => errors.push(e.message));
  await size(rep, terminal, 850, 740);
  await terminal.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' });
  await terminal.waitForFunction(() => document.querySelector('#sync')?.dataset.state === 'connected');
  assert.match(await terminal.locator('#sync').innerText(), /没有待传登记/);
  assert.match(await terminal.locator('#counts').innerText(), /未登记 42 人/);
  await shot(terminal, 'terminal-normal-light');
  await frameTimes(terminal, 'terminalNormalRosterScroll', '.cm-hw-members');
  await terminal.locator('[data-sid="ux-0"]').focus();
  await main.evaluate(async ({scope, longName, longClass, longTitle}) => {
    const cls = window.S.classes.find(c => c.id === scope.classId);
    cls.students.find(student => student.id === 'ux-0').name = longName;
    cls.name = longClass;
    window.hwById(scope.assignmentId).title = longTitle;
    window.save(true);
    await window.classmemoWorkbench.flush();
  }, {scope, longName, longClass, longTitle});
  await terminal.waitForFunction(title => document.querySelector('#title').textContent === title, longTitle);
  assert.equal(await terminal.evaluate(() => document.activeElement.dataset.sid), 'ux-0');
  await size(rep, terminal, 375, 740);
  await terminal.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await terminal.evaluate(() => { scrollTo(0, 0); document.querySelector('.cm-hw-members').scrollTop = 0; });
  const expandName = terminal.getByRole('button', { name: '展开作业名称' });
  await expandName.waitFor();
  const collapsedHeight = await terminal.locator('#title').evaluate(el => el.clientHeight);
  await expandName.focus();
  await terminal.keyboard.press('Enter');
  assert(await terminal.locator('#title').evaluate((el, before) => el.clientHeight > before, collapsedHeight));
  await terminal.getByRole('button', { name: '收起作业名称' }).click();
  assert.equal(await terminal.locator('#title').evaluate(el => el.clientHeight), collapsedHeight);
  assert(await terminal.locator('[data-sid="ux-0"]').evaluate(el =>
    el.clientWidth > el.parentElement.clientWidth * .9), 'a long full name should use the row at narrow widths');
  assert(await terminal.locator('[data-sid="ux-0"]').evaluate(card => {
    const bounds = card.getBoundingClientRect();
    return Array.from(card.children).every(child => {
      const rect = child.getBoundingClientRect();
      return rect.top >= bounds.top && rect.bottom <= bounds.bottom && rect.left >= bounds.left && rect.right <= bounds.right;
    });
  }), 'all lines of the long name must stay inside the student button');
  await shot(terminal, 'terminal-long-dark-375');
  await frameTimes(terminal, 'terminalLongRosterScroll375', '.cm-hw-members');
  const selectedIds = () => terminal.locator('[data-sid][aria-pressed="true"]').evaluateAll(buttons => buttons.map(button => button.dataset.sid));
  await frameTimes(terminal, 'terminalTouchSelectionAndWrite375', null, async () => {
    assert.deepEqual(await selectedIds(), [], 'focus, refresh, resize and scroll must leave the roster unselected');
    await tap(terminal, '[data-sid="ux-1"]');
    await terminal.waitForFunction(() => document.querySelector('[data-sid="ux-1"]').getAttribute('aria-pressed') === 'true');
    const submit = terminal.locator('[data-set]').getByRole('button', { name: '已交', exact: true });
    assert.deepEqual(await selectedIds(), ['ux-1'], 'only the intended student may be submitted');
    await tap(terminal, '[data-set] button:first-of-type');
    await terminal.waitForFunction(() => document.querySelector('[data-sid="ux-1"] [data-mark="ok"]'));
    assert(await submit.isDisabled());
    assert.deepEqual(await selectedIds(), [], 'submitted selection must be cleared before tapping again');
    await tap(terminal, '[data-set] button:first-of-type');
  });
  await terminal.waitForFunction(() => document.querySelector('#sync').textContent.includes('没有待传登记'));
  const markedIds = await terminal.locator('[data-sid]:has([data-mark="ok"])').evaluateAll(buttons => buttons.map(button => button.dataset.sid));
  assert.deepEqual(markedIds, ['ux-1'], 'the acknowledged roster must contain only the submitted student');
  await main.waitForFunction(({assignmentId}) => window.hwById(assignmentId)?.st?.['ux-1'] === 'ok', scope);
  const marks = await main.evaluate(({assignmentId}) => window.hwById(assignmentId).st, scope);
  assert.deepEqual(marks, { 'ux-1': 'ok' });
  const stored = await main.evaluate(async ({ assignmentId }) => {
    const rows = await window.classmemo.request('entity.list', {
      kind: 'workstation', filters: { collection: '__hwStatus', homeworkId: assignmentId },
    });
    return rows.items.map(row => ({ id: row.data.value.sid, status: row.data.value.status, revision: row.revision }));
  }, scope);
  assert.deepEqual(stored, [{ id: 'ux-1', status: 'ok', revision: 1 }], 'the teacher must persist exactly one registration');
  await teacher.evaluate(({dialog}) => { dialog.showMessageBox = async () => ({ response: 1 }); });
  await main.evaluate(scope => window.classmemo.homeworkGrant('revoke', scope), scope);
  await terminal.waitForFunction(() => document.querySelector('#sync').dataset.state === 'revoked');
  assert(await terminal.locator('#roster').evaluate(el => el.inert));
  assert.equal(await terminal.locator('[data-sid]').count(), 0);
  const closedView = await terminal.locator('main').innerText();
  assert(!closedView.includes(longName) && !closedView.includes(longTitle) && !closedView.includes(longClass));
  await terminal.evaluate(() => scrollTo(0, 0));
  await shot(terminal, 'terminal-revoked-dark-375');
  assert.deepEqual(errors, []);
  report.runtime = await rep.evaluate(() => ({ platform: process.platform, arch: process.arch, electron: process.versions.electron, chromium: process.versions.chrome }));
  await writeFile(join(evidence, 'frame-times.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report), evidence);
} finally {
  await closeDesktop(rep, repDisplay);
  await closeDesktop(teacher, display);
  await rm(data, { recursive: true, force: true });
}
