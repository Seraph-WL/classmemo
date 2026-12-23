import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { exportBoardHtml } from './fixtures/offline-board.mjs';
import { checkOfflineHtml } from './fixtures/offline-html.mjs';
import { switchClass } from './fixtures/class-switcher.mjs';
import assert from 'node:assert/strict';
import { verifyClassroomDuty } from './fixtures/classroom-duty-checks.mjs';
import { verifyClassroomContexts } from './fixtures/classroom-context-checks.mjs';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const data = await mkdtemp(join(tmpdir(), 'classmemo-classroom-'));
const artifacts = process.env.CLASSMEMO_CLASSROOM_EVIDENCE || join(root, 'apps/desktop/test-results/classroom');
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
  async function verifyCorners(flipped) {
    const result = await page.evaluate(() => {
      const svg = document.querySelector('#stage .scene-svg');
      const bounds = svg.getBoundingClientRect();
      const frame = document.querySelector('#stage').getBoundingClientRect();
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
    });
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
  await verifyCorners(false);
  await capture(page, 'workbench-compact-corners');
  await page.locator('[data-act="view-flip"]').click();
  await verifyCorners(true);
  await page.locator('[data-act="view-flip"]').click();
  await page.locator('[data-act="cls-mode"][data-mode="seat"]').click();
  await verifyCorners(false);
  assert.equal(application.windows().length,1);
  assert.equal(await application.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isFullScreen()),false);
  await page.locator('[data-act="cls-mode"][data-mode="daily"]').click();
  await verifyClassroomDuty({ page, application, capture });
  await page.locator('[data-act="view-flip"]').click();
  await verifyCorners(true);
  await capture(page, 'workbench-compact-teacher');
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await capture(page, 'workbench-compact-dark');
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await controls();
  await panel.getByRole('button', {name:'班级大屏'}).waitFor();
  assert(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await page.keyboard.press('Escape');
  await panel.waitFor({state:'hidden'});
  assert.equal(application.windows().length,1);
  await page.locator('[data-act="view-flip"]').click();
  await application.evaluate(({ BrowserWindow }, bounds) => BrowserWindow.getAllWindows()[0].setBounds(bounds), teacherBounds);
  await capture(page, 'workbench');
  const url = await page.evaluate(async () => {
    const a = await window.classmemo.importImage('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', '测试图片');
    const url = window.classmemo.attachmentUrl(a.id), image = new Image(); image.src = url; await image.decode(); return url;
  });
  const boardPath = join(data,'班级大屏.html');
  const boardFile = await exportBoardHtml(application,page);
  await writeFile(boardPath,boardFile);
  await checkOfflineHtml(application,boardPath,async offline=>{
    assert.deepEqual(await offline.evaluate(()=>[typeof window.S, typeof window.UI, typeof window.ClassMemoRoomDrawing]),
      ['undefined','undefined','undefined']);
    assert.equal(await offline.evaluate(async url => {
      const image = new Image(); image.src = url;
      try { await image.decode(); return true; } catch { return false; }
    }, url),false);
    const target = await application.browserWindow(offline);
    assert.equal(await target.evaluate(w => w.webContents.session.protocol.isProtocolHandled('classmemo')),false);
    await target.dispose();
    assert.equal(await offline.locator('[data-sact], [data-act]').count(),0);
    for (const marker of [family, rank]) assert(!boardFile.includes(marker));
  });
  await page.locator('#stage [data-sact="cm-board-edit"]').focus();
  await page.keyboard.press('Enter');
  const editor = page.locator('#modalHost .cm-ink-editor');
  const chalkboard = { left: '课程 <一>', right: '今日习题', screen: '观察问题', open: false };
  for (const field of ['left', 'right', 'screen']) {
    await editor.locator('[name="' + field + '"]').fill(chalkboard[field]);
  }
  await editor.getByRole('button', { name: '保存板书' }).click();
  const localBoard = () => page.evaluate(() => window.curCls().cmChalkboard);
  assert.deepEqual(await localBoard(), chalkboard);
  assert((await page.locator('#stage .cm-ink-board').textContent()).includes(chalkboard.left));
  await page.locator('#stage [data-sact="cm-board-toggle"]').focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.curCls().cmChalkboard.open);
  assert((await page.locator('#stage .cm-ink-board').textContent()).includes(chalkboard.screen));
  await capture(page, 'workbench-board-open');
  await page.evaluate(() => {
    delete window.curCls().cmChalkboard; window.save(); window.drawScene();
  });
  assert.equal(await localBoard(),undefined);
  await controls();
  await capture(page, 'classroom-controls');
  await close();
  await page.locator('[data-act="view-flip"]').click();
  assert.equal(await page.locator('#stage .cm-board-assembly').count(), 0);
  await controls();
  await click('slide-board');
  await click('edit-board');
  await editor.locator('[name=left]').fill('验根');
  await editor.getByRole('button', { name: '保存板书' }).click();
  assert.equal((await localBoard()).left,'验根');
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
  assert((await page.evaluate(() => window.curCls().students.length)) > 200);
  assert.equal(application.windows().length,1);
  assert(!(await page.locator('#stage').textContent()).includes('验根'));
  await switchTo(initial.cid);
  assert.equal((await localBoard()).left,'验根');
  await switchTo(otherId);
  assert.notEqual(await page.evaluate(() => window.curCls().name),initial.className);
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
  assert.equal(await page.evaluate(() => window.curCls().name), initial.className);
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
  assert.equal(application.windows().length, 1);
  await panel.locator('[data-history]').getByText('主动说明了解题步骤',{exact:true}).waitFor();
  assert.equal(record.reason,'主动说明了解题步骤');
  await panel.locator('[name="reason"]').fill('协助同伴'); await panel.locator('[name="point"]').check(); await click('save'); await flush();
  const linked = await page.evaluate(() => window.S.records[0]); assert(linked.pointId);
  await click('undo'); await flush();
  assert.deepEqual(await page.evaluate(id => [window.S.records.some(r => r.pointId === id), window.S.points.some(p => p.id === id)], linked.pointId), [false,false]);
  assert.equal(await page.evaluate(() => window.S.records[0].id), record.id);
  await close();
  const afterPraise = await exportBoardHtml(application,page);
  assert(afterPraise.includes(initial.name));
  for (const marker of [family, rank, detail, record.reason]) assert(!afterPraise.includes(marker));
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
  assert.equal(application.windows().length,1);
  await page.locator('#app .nav [data-page="class"]').click();
  await controls();
  await panel.locator('[data-pref="birthdays"]').uncheck();
  await panel.locator('[data-pref="pointByDefault"]').check();
  assert.equal(await page.locator('#rail [data-tpl="birthday"]').count(), 0);
  assert(!(await page.locator('#stage').textContent()).includes('本月寿星'));
  await panel.getByRole('spinbutton', { name: '倒计时分钟数' }).fill('0.2');
  await panel.getByRole('textbox', { name: '计时用途' }).fill('独立思考');
  await panel.getByRole('button', { name: '开始倒计时' }).click();
  await panel.getByText(/独立思考/).waitFor();
  await panel.getByRole('button', { name: '暂停' }).click();
  await panel.getByText(/倒计时 · 已暂停/).waitFor();
  const paused = await panel.getByRole('timer').textContent();
  await close();
  await controls();
  assert.equal(await panel.getByRole('timer').textContent(), paused);
  await panel.getByRole('button', { name: '继续' }).click();
  await page.waitForFunction(t => document.querySelector('.cm-timer-panel [role="timer"]').textContent !== t, paused);
  await page.evaluate(() => {
    window.timerAudioStarts = 0;
    const Audio = window.AudioContext;
    window.AudioContext = class extends Audio { constructor(...args) { super(...args); window.timerAudioStarts++; } };
  });
  await panel.getByText(/时间到/).waitFor({timeout:15000});
  await panel.getByRole('timer').getByText('00:00').waitFor();
  assert.equal(await page.evaluate(() => window.timerAudioStarts), 0, 'natural timer completion stays silent');
  await close(); await page.locator('[data-act="view-flip"]').click();
  await controls(); await panel.getByRole('button', { name: '结束', exact:true }).click();
  assert.equal(await panel.getByRole('timer').count(), 0);
  assert.equal(await page.locator('#stage [data-timer-reading]').count(), 0);
  await close(); await switchTo(largeId); assert.equal(application.windows().length, 1);
  await switchTo(initial.cid); await controls();
  await panel.getByRole('button', { name: '开始倒计时' }).click(); await page.waitForTimeout(650); assert.equal(application.windows().length, 1);
  await panel.getByRole('timer').waitFor();
  await panel.getByRole('button',{name:'结束',exact:true}).click();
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
  const pdfDoc = await getDocument({data:new Uint8Array(await readFile(pdf))}).promise;
  try {
    assert.equal(pdfDoc.numPages, 1);
    const printed = (await (await pdfDoc.getPage(1)).getTextContent()).items.map(item=>item.str).join('').replace(/\s/g,'');
    const preview = await panel.locator('.cm-birthday-preview').innerText();
    // macOS can encode 一 and 里 as their Kangxi radical equivalents in a PDF text layer.
    const normalized = printed.normalize('NFKC');
    assert(normalized.includes(visible.replace(/\s/g,'').normalize('NFKC')));
    assert(preview.includes(visible));
    for (const marker of [family, rank, detail]) assert(!printed.includes(marker) && !preview.includes(marker));
  } finally { await pdfDoc.destroy(); }
  await close(); await flush();
  await page.reload();
  await page.locator('#stage .scene-svg').waitFor();
  assert.deepEqual(await page.evaluate(() => window.S.settings.classroom), { birthdays: false, pointByDefault: true });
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
  console.log('PASS teacher controls, SQLite event/reload/undo, both cameras and class changes, offline board privacy, silent timer expiry, oversized class, scoped comments and birthday AI/cancellation, clipboard, PDF, preferences.');
} catch (error) {
  if (page) await page.screenshot({ path: join(artifacts, 'failure.png') }).catch(() => {});
  throw error;
} finally {
  await closeDesktop(application, displayServer);
  service.closeAllConnections(); service.close();
  await rm(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
