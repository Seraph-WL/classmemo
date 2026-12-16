import { switchClass } from './fixtures/class-switcher.mjs';
import assert from 'node:assert/strict';
import { verifyClassroomDuty } from './fixtures/classroom-duty-checks.mjs';
import { verifyClassroomContexts } from './fixtures/classroom-context-checks.mjs';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const data = await mkdtemp(join(tmpdir(), 'classmemo-classroom-'));
const artifacts = process.env.CLASSMEMO_CLASSROOM_EVIDENCE || join(root, '.superpowers/evidence/classroom');
await mkdir(artifacts, { recursive: true });
const family = 'FAMILY-PRIVATE-794121', rank = 'RANK-PRIVATE-83920', detail = 'OBSERVATION-PRIVATE-38319';
let application, displayServer, page;
const errors = [], prompts = [];
const service = createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks).toString());
  prompts.push(body.messages);
  response.setHeader('Content-Type', 'application/json');
  if (JSON.stringify(body.messages).includes('等待回复')) await new Promise(done => setTimeout(done, 1500));
  response.end(JSON.stringify({ choices: [{ message: { content: '愿你在新的一岁里，继续勇敢提问，把喜欢的事做得更有趣。' } }] }));
});
try {
  await new Promise(done => service.listen(0, '127.0.0.1', done));
  ({ application, displayServer } = await launchDesktop(root, data));
  page = await application.firstWindow();
  page.setDefaultTimeout(12_000);
  page.on('pageerror', error => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const api = (method, params) => page.evaluate(({ method, params }) => window.classmemo.request(method, params), { method, params });
  const flush = () => page.evaluate(() => window.classmemoWorkbench.flush());
  const panel = page.locator('#modalHost .cm-modal');
  const click = name => panel.locator('[data-cm="' + name + '"]').first().click();
  const close = () => panel.locator('[data-act="modal-close"]').click();
  const controls = async () => {
    await page.locator('[data-act="cm-classroom"]').click();
    await page.waitForFunction(() => document.activeElement?.matches('#modalHost .cm-controls'));
    await page.keyboard.press('Shift+Tab');
    assert(await page.evaluate(() => !!document.activeElement?.closest('#modalHost .cm-controls')));
  };
  const capture = async (target, name) => {
    await target.mouse.move(2, 2);
    if (target === page) {
      await target.waitForFunction(() => !document.querySelector('body > .toast'));
      await target.evaluate(() => { clearTimeout(window.Cls.cardT); window.UI.hideCard(); window.UI.closePop(); });
      assert.equal(await target.locator('#hcard.on').count(), 0);
    }
    await target.screenshot({ path: join(artifacts, name + '.png'), animations: 'disabled' });
  };
  await page.locator('[data-act="w-mode"][data-m="demo"]').click();
  await page.locator('[data-act="w-go"]').click();
  await page.locator('#stage .scene-svg').waitFor();
  await flush();
  const initial = await page.evaluate(({ family, rank }) => {
    const cls = window.curCls(), s = cls.students[0];
    s.familyNote = family; s.note = rank; window.save();
    return { sid: s.id, name: s.name, peerName: cls.students[1].name, cid: cls.id, className: cls.name, points: window.S.points.length };
  }, { family, rank });
  await flush();
  const teacherBounds = await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds());
  async function sceneSignature(target) {
    return target.evaluate(() => {
      const svg = document.querySelector('.scene-svg');
      const seats = [...svg.querySelectorAll('[data-seat]')].map(seat => [
        seat.dataset.seat, seat.querySelector('.desk-g')?.innerHTML,
        seat.querySelector('.stu')?.getAttribute('transform'), seat.querySelector('.stu-in')?.innerHTML,
      ]);
      return { viewBox: svg.getAttribute('viewBox'), seats, teacher: svg.querySelector('.t-in')?.innerHTML };
    });
  }
  async function verifyCorners(target, privateRoom, flipped) {
    const result = await target.evaluate(({ privateRoom }) => {
      const svg = document.querySelector(privateRoom ? '#stage .scene-svg' : '.room-plan');
      const bounds = svg.getBoundingClientRect();
      const frame = (privateRoom ? document.querySelector('#stage') : document.querySelector('.room-floor')).getBoundingClientRect();
      const inside = box => box.left >= frame.left - 1 && box.right <= frame.right + 1 &&
        box.top >= frame.top - 1 && box.bottom <= frame.bottom + 1;
      const seats = [...svg.querySelectorAll('[data-seat]')].map(group => ({
        key: group.dataset.seat, box: group.getBoundingClientRect(),
        label: group.querySelector('.lbl')?.getBoundingClientRect(), pupil: group.querySelector('.stu')?.getBoundingClientRect(),
      }));
      const covered = seats.filter(({label}, i) => label && seats.slice(i + 1).some(({pupil}) => pupil &&
        label.left < pupil.right && label.right > pupil.left && label.top < pupil.bottom && label.bottom > pupil.top));
      const regions = ['图书角', '卫生角', '英语角'].map(label => {
        const box = svg.querySelector('[data-room-corner="' + label + '"]')?.getBoundingClientRect();
        return box && { label, left: box.left + box.width / 2 < bounds.left + bounds.width / 2,
          visible: inside(box), overlapsSeat: seats.some(({ box: seat }) =>
            box.left < seat.right && box.right > seat.left && box.top < seat.bottom && box.bottom > seat.top) };
      });
      return { regions, seatCount: seats.length, coveredNames: covered.map(seat => seat.key), clippedSeats: seats.filter(seat => !inside(seat.box)).map(seat => seat.key) };
    }, { privateRoom });
    assert(result.seatCount > 0);
    assert.deepEqual(result.coveredNames, [], 'pupils nearer the camera leave the other rows’ names readable');
    assert.deepEqual(result.clippedSeats, [], 'the fitted classroom contains every seat');
    for (const region of result.regions) {
      assert(region?.visible, 'furnished corner outside classroom: ' + JSON.stringify(region));
      assert.equal(region.left, region.label === '图书角' ? !flipped : flipped);
      assert.equal(region.overlapsSeat, false, 'furniture stays outside seat hit targets');
    }
  }
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1000, 720));
  await page.locator('#stage [data-room-corner="图书角"]').waitFor();
  await page.locator('[data-act="zoom-fit"]').click();
  const margins = await page.evaluate(() => {
    const room = document.querySelector('#stageInner').getBoundingClientRect();
    const stage = document.querySelector('#stage').getBoundingClientRect();
    return [room.left-stage.left, stage.right-room.right];
  });
  assert(margins.every(px => Math.abs(px-6) <= 1), 'fit uses the middle column width');
  const classroomNav = page.locator('#app .nav [data-page="class"]');
  await page.locator('.cm-fixed-panels [data-sact="ctt-open"]').click();
  await page.waitForFunction(() => window.UI.page === 'timetable' && window.TT.view === 'class');
  await classroomNav.click();
  await page.locator('.cm-fixed-panels [data-sact="cm-todos"]').click();
  await page.locator('#app[data-workspace-page="todos"]').waitFor();
  await classroomNav.click();
  await verifyCorners(page, true, false);
  await capture(page, 'workbench-compact-corners');
  await page.locator('[data-act="view-flip"]').click();
  await verifyCorners(page, true, true);
  await page.locator('[data-act="view-flip"]').click();
  assert.equal(await page.locator('.top-tools [data-act="cm-fullscreen-room"]').count(), 0);
  assert.equal(await page.getByRole('button', {name:'结束展示',exact:true}).count(), 0);
  await page.locator('[data-act="cls-mode"][data-mode="seat"]').click();
  const openedFull = application.waitForEvent('window');
  await page.getByRole('button', {name:'展示座位表',exact:true}).click();
  const fullscreen = await openedFull;
  const leaveFull = fullscreen.getByRole('button', { name: '退出全屏', exact: true });
  await leaveFull.waitFor();
  const nativeMode = () => application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
    .map(w => ({ public: /\/classroom\.html$/.test(w.webContents.getURL()), full: w.isFullScreen() })));
  assert.deepEqual((await nativeMode()).filter(w => w.full), [{ public: true, full: true }]);
  if (await application.evaluate(({screen}) => screen.getAllDisplays().length === 1)) {
    await assert.rejects(() => page.evaluate(() => window.classmemo.openQuickNote()), /当前屏幕正在全屏向学生展示/);
    assert.equal(application.windows().length, 2, 'private capture stays off the student screen');
  }
  await verifyCorners(fullscreen, false, false);
  assert.deepEqual(await sceneSignature(fullscreen), await sceneSignature(page), 'public and private views draw the same room, desks and figures');
  await capture(fullscreen, 'classroom-fullscreen-corners');
  await leaveFull.click();
  await leaveFull.waitFor({ state: 'hidden' });
  assert((await nativeMode()).every(w => !w.full));
  await page.locator('[data-act="cls-mode"][data-mode="daily"]').click();
  await verifyClassroomDuty({ page, viewer: fullscreen, capture });
  await page.locator('[data-act="view-flip"]').click();
  await fullscreen.getByText('老师视角').waitFor();
  await verifyCorners(fullscreen, false, true);
  assert.deepEqual(await sceneSignature(fullscreen), await sceneSignature(page), 'teacher viewpoint uses the same scene rotation on both displays');
  await capture(page, 'workbench-compact-teacher');
  await capture(fullscreen, 'classroom-compact-teacher');
  for (const target of [page, fullscreen]) await target.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await capture(page, 'workbench-compact-dark');
  await capture(fullscreen, 'classroom-compact-dark');
  for (const target of [page, fullscreen]) await target.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await page.locator('[data-act="cm-classroom"]').click();
  await page.getByRole('button', { name: '全屏展示座位表', exact: true }).click();
  await leaveFull.waitFor();
  assert.equal(application.windows().length, 2);
  await fullscreen.keyboard.press('Escape');
  await leaveFull.waitFor({ state: 'hidden' });
  await fullscreen.close();
  await page.locator('[data-act="cm-classroom"][data-open="false"]').waitFor();
  await page.locator('[data-act="view-flip"]').click();
  await application.evaluate(({ BrowserWindow }, bounds) => BrowserWindow.getAllWindows()[0].setBounds(bounds), teacherBounds);
  await capture(page, 'workbench');
  await controls();
  await panel.locator('[name="topic"]').fill('合作讨论');
  const opening = application.waitForEvent('window');
  await click('room'); const viewer = await opening;
  viewer.on('pageerror', error => errors.push(error.message));
  await viewer.getByRole('heading', { name: '合作讨论' }).waitFor();
  await viewer.evaluate(() => { window.publicSnapshots = []; window.classmemoPresentation.subscribe(s => window.publicSnapshots.push(s)); });
  await viewer.waitForFunction(() => window.publicSnapshots.length);
  const snapshot = () => viewer.evaluate(() => window.publicSnapshots.at(-1));
  assert.deepEqual(await sceneSignature(viewer), await sceneSignature(page));
  assert.deepEqual(await viewer.evaluate(() => [typeof window.classmemo, typeof window.require, typeof window.S, typeof window.UI, typeof window.ClassMemoRoomDrawing, Object.keys(window.classmemoPresentation)]), ['undefined', 'undefined', 'undefined', 'undefined', 'undefined', ['subscribe']]);
  const url = await page.evaluate(async () => {
    const a = await window.classmemo.importImage('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', '测试图片');
    const url = window.classmemo.attachmentUrl(a.id), image = new Image(); image.src = url; await image.decode(); return url;
  });
  assert.equal(await viewer.evaluate(async url => { const i = new Image(); i.src = url; try { await i.decode(); return true; } catch { return false; } }, url), false);
  assert.equal(await application.evaluate(async ({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().endsWith('/classroom.html'));
    return w.webContents.session.protocol.isProtocolHandled('classmemo');
  }), false);
  for (const marker of [family, rank]) assert(!(await viewer.locator('body').textContent()).includes(marker));
  // Change the board through the teacher UI while the independent viewer stays open.
  await close();
  await page.locator('#stage [data-sact="cm-board-edit"]').focus();
  await page.keyboard.press('Enter');
  const editor = page.locator('#modalHost .cm-ink-editor');
  const chalkboard = { left: '课程 <一>', right: '今日习题', screen: '观察问题', open: false };
  for (const field of ['left', 'right', 'screen']) {
    await editor.locator('[name="' + field + '"]').fill(chalkboard[field]);
  }
  await editor.getByRole('button', { name: '保存板书' }).click();
  await viewer.waitForFunction(left => document.querySelector('.room-plan')?.textContent.includes(left), chalkboard.left);
  assert.deepEqual((await snapshot()).chalkboard, chalkboard);
  await capture(viewer, 'classroom-board-closed');
  assert.equal(await viewer.locator('.room-plan [data-sact], .room-plan [data-act]').count(), 0);
  await page.locator('#stage [data-sact="cm-board-toggle"]').focus();
  await page.keyboard.press('Enter');
  await viewer.waitForFunction(screen => document.querySelector('.room-plan')?.textContent.includes(screen) &&
    window.publicSnapshots.at(-1).chalkboard?.open, chalkboard.screen);
  await capture(viewer, 'classroom-board-open');
  await capture(page, 'workbench-board-open');
  await page.evaluate(() => {
    delete window.curCls().cmChalkboard; window.save(); window.drawScene();
  });
  await viewer.waitForFunction(() => !window.publicSnapshots.at(-1).chalkboard && document.querySelector('.room-plan')?.textContent.includes('合作讨论'));
  await controls();
  await capture(page, 'classroom-controls');
  await capture(viewer, 'classroom-public');
  const multiline = Array(40).fill('课题').join('\n');
  await panel.locator('[name="topic"]').fill('多行标题');
  await page.evaluate(({ snapshot, multiline }) => window.classmemo.presentClassroom({ ...snapshot, title: multiline }), { snapshot: await snapshot(), multiline });
  await viewer.getByRole('heading', { name: multiline }).waitFor();
  assert(await viewer.evaluate(() => document.querySelector('.room-plan').getBoundingClientRect().height > innerHeight * .4), 'seating remains visible with a multiline title');
  await panel.locator('[name="topic"]').fill('合作讨论'); await click('room'); await close();
  await page.locator('[data-act="view-flip"]').click();
  await viewer.getByText('老师视角').waitFor();
  assert.equal(await page.locator('#stage .cm-board-assembly').count(), 0);
  assert.equal(await viewer.locator('.room-plan .cm-board-assembly').count(), 0);
  await controls();
  await click('slide-board');
  await click('edit-board');
  await editor.locator('[name=left]').fill('验根');
  await editor.getByRole('button', { name: '保存板书' }).click();
  await viewer.locator('.chalkboard').getByText('验根').waitFor();
  await capture(page, 'workbench-teacher');
  const otherId = await page.evaluate(() => window.S.classes.find(c => c.id !== window.curCls().id).id);
  const largeId = await page.evaluate(({ initial, otherId }) => {
    const cls = window.S.classes.find(c => c.id !== initial && c.id !== otherId);
    while (cls.students.length <= 200) {
      const n = cls.students.length + 1;
      cls.students.push({ ...cls.students[0], id: 'large-' + n, name: '演示同学' + n, no: String(n) });
    }
    window.save(); return cls.id;
  }, { initial: initial.cid, otherId });
  const switchTo = cid => switchClass(page,cid);
  await switchTo(largeId);
  await page.locator('.toast').filter({ hasText: '最多支持 200 人' }).waitFor();
  await viewer.waitForFunction(() => window.publicSnapshots.at(-1).kind === 'blank');
  assert.equal(await viewer.locator('main').textContent(), '', 'unsupported class clears every prior name and topic');
  await switchTo(initial.cid); assert.equal((await snapshot()).kind, 'blank');
  await controls(); await click('room'); await close(); await switchTo(otherId);
  await viewer.waitForFunction(name => window.publicSnapshots.at(-1).className !== name, initial.className);
  await controls(); await click('feedback');
  const otherSid = await panel.locator('[name="student"]').inputValue();
  await panel.locator('[name="reason"]').fill('转换单位时说明了依据');
  await click('save'); await close();
  await page.locator('#stage .seat[data-sid="' + otherSid + '"]').hover();
  await page.locator('#hcard.on [data-act="open-stu"]').click();
  await page.locator('#drawerHost [data-act="dr-tab"][data-tab="points"]').click();
  await page.locator('#drawerHost .cm-profile-history').getByText('转换单位时说明了依据').waitFor();
  await page.locator('#drawerHost [data-act="ai-tpl"][data-tpl="comment1"]').click();
  await page.locator('#modalHost [data-act="tpl-copy"][data-tpl="comment1"]').click();
  await page.locator('#promptBox').filter({ hasText: '转换单位时说明了依据' }).waitFor();
  const batchContexts = await page.evaluate(({ sid, classes }) => classes.map(cls =>
    window.batchJobs(window.tplById('comments'), { cls, students: [sid], style: '客观中肯', len: '80 字左右', person: '第二人称' })[0].prompt
  ), { sid: otherSid, classes: [otherId, initial.cid] });
  assert(batchContexts[0].includes('转换单位时说明了依据'));
  assert(!batchContexts[1].includes('转换单位时说明了依据'), 'a batch comment uses the explicitly chosen class');
  await page.locator('#modalHost [data-act="modal-close"]').click();
  await page.locator('#stage .seat[data-sid="' + otherSid + '"]').hover();
  await page.locator('#hcard.on [data-act="open-stu"]').click();
  await page.locator('#drawerHost .dr-tools [data-act="drawer-close"]').click();
  await switchTo(initial.cid);
  await viewer.waitForFunction(name => window.publicSnapshots.at(-1).className === name, initial.className);
  assert(otherId !== initial.cid);
  const seat = page.locator('#stage .seat[data-sid="' + initial.sid + '"]');
  await seat.hover(); await page.locator('#hcard.on [data-act="pt-quick"]').click();
  assert.equal(await panel.locator('[name="point"]').isChecked(), false);
  await panel.locator('[name="reason"]').fill('主动说明了解题步骤');
  await panel.locator('[name="detail"]').fill(detail);
  await click('save'); await flush();
  const record = await page.evaluate(() => window.S.records[0]);
  const native = await api('entity.get', { id: record.id });
  assert.equal(native.kind, 'event'); assert.equal(native.data.classId, initial.cid); assert.equal(native.data.studentId, initial.sid);
  assert(native.data.summary.includes(detail));
  assert.equal(await page.evaluate(() => window.S.points.length), initial.points);
  assert.equal((await snapshot()).kind, 'classroom', 'saving never changes the public screen');
  await click('display'); await viewer.getByText('主动说明了解题步骤').waitFor();
  assert.equal((await snapshot()).message, '主动说明了解题步骤');
  assert(!(await viewer.locator('body').textContent()).includes(detail));
  await panel.locator('[name="reason"]').fill('协助同伴'); await panel.locator('[name="point"]').check(); await click('save'); await flush();
  const linked = await page.evaluate(() => window.S.records[0]); assert(linked.pointId);
  await click('undo'); await flush();
  assert.deepEqual(await page.evaluate(id => [window.S.records.some(r => r.pointId === id), window.S.points.some(p => p.id === id)], linked.pointId), [false,false]);
  assert.equal(await page.evaluate(() => window.S.records[0].id), record.id);
  await close();
  await seat.hover(); await page.locator('#hcard.on [data-act="open-stu"]').click();
  await page.locator('#drawerHost [data-act="cm-praise"]').click();
  await panel.locator('[name="reason"]').fill('回答问题'); await panel.locator('[name="point"]').check(); await click('save'); await close();
  const viaProfile = await page.evaluate(() => window.S.records[0]);
  await page.locator('#drawerHost [data-act="dr-tab"][data-tab="records"]').click();
  await page.locator('#drawerHost [data-act="rec-del"][data-id="' + viaProfile.id + '"]').click(); await flush();
  assert.equal(await page.evaluate(id => window.S.points.some(p => p.id === id), viaProfile.pointId), false);
  await page.locator('#drawerHost .dr-tools [data-act="drawer-close"]').click();
  await page.locator('.top-tools [data-act="pick"]').click();
  // Updating the shared database must preserve the selected student and their feedback action.
  await api('entity.put', { kind: 'todo', data: { content: '后台新增的待办', done: false } });
  await page.evaluate(() => window.classmemoWorkbench.refresh());
  await page.getByRole('button', { name: '记录回答表现' }).click();
  assert.equal(await panel.locator('[name="reason"]').inputValue(), '回答问题'); await close();
  assert.equal(await page.evaluate(() => window.S.points.length), initial.points);
  await page.locator('#app .nav [data-page="qbank"]').click();
  assert.equal((await snapshot()).kind, 'praise');
  await page.locator('#app .nav [data-page="class"]').click();
  await controls();
  await panel.locator('[data-pref="birthdays"]').uncheck();
  await panel.locator('[data-pref="pointByDefault"]').check();
  await panel.locator('[data-pref="motion"]').uncheck();
  assert.equal(await page.locator('#rail [data-tpl="birthday"]').count(), 0);
  assert(!(await page.locator('#stage').textContent()).includes('本月寿星'));
  await panel.getByRole('spinbutton', { name: '倒计时分钟数' }).fill('0.2');
  await panel.getByRole('textbox', { name: '计时用途' }).fill('独立思考');
  assert.equal((await snapshot()).kind, 'praise');
  await panel.getByRole('button', { name: '开始并投到学生屏' }).click();
  await viewer.getByRole('heading', { name: '独立思考' }).waitFor();
  await panel.getByRole('button', { name: '暂停' }).click();
  await viewer.getByText('倒计时 · 已暂停', { exact: true }).waitFor();
  const paused = await viewer.getByRole('timer').textContent();
  await viewer.getByRole('button', { name: '全屏显示', exact: true }).click();
  const leaveTimerFullscreen = viewer.getByRole('button', { name: '退出全屏', exact: true });
  await leaveTimerFullscreen.waitFor();
  assert.equal((await snapshot()).kind, 'timer');
  assert.equal(await viewer.getByRole('timer').textContent(), paused);
  await leaveTimerFullscreen.click();
  await viewer.getByRole('button', { name: '全屏显示', exact: true }).waitFor();
  await panel.getByRole('button', { name: '继续' }).click();
  await viewer.waitForFunction(t => document.querySelector('[role="timer"]').textContent !== t, paused);
  await page.evaluate(() => {
    window.timerAudioStarts = 0;
    const Audio = window.AudioContext;
    window.AudioContext = class extends Audio { constructor(...args) { super(...args); window.timerAudioStarts++; } };
  });
  await viewer.getByText('时间到', { exact: true }).waitFor({ timeout: 15_000 });
  await viewer.getByRole('timer').getByText('00:00').waitFor();
  assert.equal(await page.evaluate(() => window.timerAudioStarts), 0, 'natural timer completion stays silent');
  await click('blank'); await viewer.waitForFunction(() => document.querySelector('main').textContent === '');
  await close(); await page.locator('[data-act="view-flip"]').click();
  await controls(); await panel.getByRole('button', { name: '结束', exact:true }).click();
  assert.equal((await snapshot()).kind, 'blank');
  const publicLog = await viewer.evaluate(() => JSON.stringify(window.publicSnapshots));
  for (const value of [family, rank, detail]) assert(!publicLog.includes(value));
  await click('room'); await viewer.waitForFunction(() => window.publicSnapshots.at(-1).kind === 'classroom');
  // Hold just the actual native-close notification. This puts the teacher in
  // the real interval between destruction and delivery of the lifecycle event.
  await application.evaluate(({ BrowserWindow }) => {
    const teacher = BrowserWindow.getAllWindows().find(w => new URL(w.webContents.getURL()).pathname.endsWith('/index.html')).webContents;
    const send = teacher.send;
    teacher.send = function(channel, ...args) {
      if (channel === 'classmemo:classroom-open' && args[0] === false) {
        globalThis.releaseClassroomClose = () => { teacher.send = send; send.call(teacher, channel, ...args); };
        return;
      }
      return send.call(this, channel, ...args);
    };
  });
  await viewer.close(); assert(await panel.locator('[data-cm="blank"]').isEnabled());
  await click('blank');
  assert.equal(await page.evaluate(() => window.classmemo.updateClassroom({ kind: 'blank', view: 'student' })), false, 'clear cannot recreate a natively closed window');
  await application.evaluate(() => { globalThis.releaseClassroomClose(); delete globalThis.releaseClassroomClose; });
  await panel.getByText('展示窗口已关闭').waitFor();
  await close(); await switchTo(largeId); assert.equal(application.windows().length, 1);
  await switchTo(initial.cid); await controls();
  await panel.getByRole('button', { name: '开始倒计时' }).click(); await page.waitForTimeout(650); assert.equal(application.windows().length, 1);
  const temporary = application.waitForEvent('window'); await click('room'); const alternate = await temporary;
  await alternate.getByRole('heading').waitFor(); await click('close'); await panel.getByText('展示窗口已关闭').waitFor();
  assert.equal(alternate.isClosed(), true);
  await click('birthday');
  const wish = panel.locator('[name="wish"]'); await wish.fill('愿你的新一岁充满新的发现。');
  await click('ai'); await panel.getByText(/可复制脱敏提示词/).waitFor();
  assert.equal(await wish.inputValue(), '愿你的新一岁充满新的发现。');
  await wish.fill(initial.name + '，愿你和' + initial.peerName + '一同勇敢探索。');
  await click('prompt'); await panel.getByText(/已复制提示词/).waitFor();
  const anonymousWish = await application.evaluate(({ clipboard }) => clipboard.readText());
  assert(anonymousWish.includes('一同勇敢探索'));
  assert(!anonymousWish.includes(initial.name) && !anonymousWish.includes(initial.peerName));
  await close();
  await api('providers.save', { profile: { id: 'birthday-local', name: '生日测试', location: 'local', protocol: 'openai-compatible', capabilities: ['text'], defaults: ['text'], enabled: true, baseUrl: 'http://127.0.0.1:' + service.address().port + '/v1', model: 'fixture' } });
  await page.evaluate(() => window.classmemoWorkbench.refresh());
  await controls(); await click('birthday');
  await wish.fill(initial.name + '，等待回复。'); await click('ai');
  await panel.getByText('正在润色…').waitFor();
  for (let i = 0; i < 200 && !prompts.length; i++) await new Promise(done => setTimeout(done, 30));
  assert(prompts.length, 'birthday request reached the configured provider');
  await click('cancel'); await panel.getByText('已停止润色，保留原稿。').waitFor();
  assert.equal(await wish.inputValue(), initial.name + '，等待回复。');
  await wish.fill(initial.name + '，愿你和' + initial.peerName + '保持好奇。'); await click('ai'); await panel.getByText('已润色，可继续修改。').waitFor();
  const visible = await wish.inputValue(); assert(visible.includes('勇敢提问'));
  assert(!JSON.stringify(prompts).includes(initial.name)); assert(!JSON.stringify(prompts).includes(initial.peerName)); assert(!JSON.stringify(prompts).includes(family));
  await click('preview'); assert.equal(await panel.locator('.cm-birthday-preview').isVisible(), false); await click('preview');
  await click('copy'); await page.getByText('已复制', {exact:true}).waitFor();
  assert.equal(await application.evaluate(({ clipboard }) => clipboard.readText()), visible);
  await capture(page, 'classroom-birthday');
  const pdf = join(artifacts, 'birthday.pdf');
  await application.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }); }, pdf);
  await click('pdf'); await panel.getByText('已导出 PDF。').waitFor();
  assert.equal((await readFile(pdf)).subarray(0, 5).toString(), '%PDF-');
  await application.evaluate(({ dialog }) => { dialog.showSaveDialog = async () => ({ canceled: true }); });
  await click('pdf'); await panel.getByText('已取消。').waitFor();
  const nextWindow = application.waitForEvent('window'); await click('display'); const card = await nextWindow;
  await card.getByText(visible).waitFor();
  assert.equal(await card.locator('.celebrating').count(), 0);
  await capture(card, 'classroom-public-card');
  const cardSnapshot = await card.evaluate(() => new Promise(resolve => { const off = window.classmemoPresentation.subscribe(s => { off(); resolve(s); }); }));
  for (const privateText of [family, rank, detail]) {
    assert(!JSON.stringify(cardSnapshot).includes(privateText));
    assert(!(await card.locator('body').innerText()).includes(privateText));
  }
  await close(); await flush();
  const closed = card.waitForEvent('close'); await page.reload(); await closed;
  await page.locator('#stage .scene-svg').waitFor();
  assert.deepEqual(await page.evaluate(() => window.S.settings.classroom), { birthdays: false, pointByDefault: true, motion: false });
  assert.equal(await page.evaluate(id => window.S.records.find(r => r.id === id)?.detail, record.id), detail);
  await controls(); await click('feedback');
  assert.equal(await panel.locator('[name="point"]').isChecked(), true);
  // Remove the private test record before producing a shareable teacher screenshot.
  await click('undo'); await panel.locator('[name="reason"]').fill('认真倾听');
  await panel.locator('[name="detail"]').fill('同伴发言后，准确复述了对方的想法。'); await panel.locator('[name="point"]').uncheck();
  await click('save'); await panel.locator('[data-cm="reason"]').filter({ hasText: '提出问题' }).click();
  await panel.locator('[name="detail"]').fill('比较两种方法时，追问了它们适用的条件。');
  await panel.locator('[name="point"]').uncheck();
  await capture(page, 'classroom-feedback');
  await verifyClassroomContexts({ application, page, panel, controls, click, close, switchTo, flush, firstClass: initial.cid, secondClass: otherId, largeClass: largeId });
  assert.deepEqual(errors, []);
  console.log('PASS teacher controls, canonical SQLite event/reload/undo, both cameras/class change, isolated viewer, private navigation, silent timer expiry/oversized class/blank-close race, scoped subject comments and birthday AI/cancellation, clipboard, PDF, preferences. Evidence: ' + artifacts);
} catch (error) {
  if (page) await page.screenshot({ path: join(artifacts, 'failure.png') }).catch(() => {});
  throw error;
} finally {
  await closeDesktop(application, displayServer);
  service.closeAllConnections(); service.close();
  await rm(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
