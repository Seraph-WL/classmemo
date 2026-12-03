// Exercise two independently launched desktop clients with separate profiles.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';
import { verifyClassroomHomework } from './fixtures/classroom-homework-checks.mjs';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
const root = resolve(import.meta.dirname, '..'),
  data = await mkdtemp(join(tmpdir(), 'cm-homework-'));
const grantFile = join(data, '登记.cmhomework');
let teacher, rep, displayServer, repDisplay, page, terminal;
async function openTeacher() {
  ({ application: teacher, displayServer } = await launchDesktop(root, data));
  page = await teacher.firstWindow();
  page.setDefaultTimeout(20000);
}
async function openRep(expectRevoked = false) {
  ({ application: rep, displayServer: repDisplay } = await launchDesktop(root, join(data, 'rep-empty'), [grantFile]));
  terminal = await rep.firstWindow();
  terminal.setDefaultTimeout(20000);
  await terminal.locator(expectRevoked ? '#sync[data-state="revoked"]' : '.cm-hw-roster').waitFor();
}
try {
  await openTeacher();
  await page.locator('#welcome').waitFor();
  await page.locator('[data-act="w-mode"][data-m="demo"]').click();
  await page.locator('[data-act="w-go"]').click();
  await page.locator('#stage .scene-svg').waitFor();
  await page.evaluate(() => window.classmemoWorkbench.flush());
  const scope = await page.evaluate(() => {
    const c = window.curCls();
    window.S.hw.unshift({
      id: 'cm-hw-e2e',
      cid: c.id,
      date: '2026-12-01',
      title: '单元练习',
      st: {},
      kind: '书面作业',
    });
    window.save(true);
    window.Hw.cid = c.id;
    window.Hw.sel = 'cm-hw-e2e';
    window.UI.go('homework');
    return { classId: c.id, assignmentId: 'cm-hw-e2e', sids: c.students.slice(0, 3).map((s) => s.id) };
  });
  await page.evaluate(() => window.classmemoWorkbench.flush());
  await verifyClassroomHomework(page, teacher, scope);
  const member = (view, id) =>
    view
      .locator('.cm-hw-members button')
      .filter({ visible: true })
      .and(view.locator('[data-sid="' + id + '"]'));
  await member(page, scope.sids[0]).click();
  await page.getByRole('button', { name: '其余都未交', exact: true }).click();
  assert.equal(await member(page, scope.sids[0]).getAttribute('aria-pressed'), 'true');
  assert.match(await member(page, scope.sids[0]).innerText(), /未登记/);
  assert.match(await member(page, scope.sids[1]).innerText(), /未交/);
  await page.getByRole('button', { name: '撤销上次登记' }).click();
  await page.locator('[data-set]').getByRole('button', { name: '优秀', exact: true }).click();
  await page.evaluate(() => window.classmemoWorkbench.flush());
  assert.equal(await page.evaluate((id) => Object.keys(window.hwById(id).st).length, scope.assignmentId), 1);
  await teacher.evaluate(({ dialog }) => {
    dialog.showSaveDialog = async () => ({ canceled: true });
  });
  const cancelled = await page.evaluate(async ({classId, assignmentId}) => {
    const target = {classId, assignmentId};
    const {cancelled} = await window.classmemo.homeworkGrant('issue', target);
    return {cancelled, ...await window.classmemo.homeworkGrantStatus(target)};
  }, scope);
  assert.deepEqual(cancelled, {cancelled: true, grants: 0, listening: false});
  const sheet = join(data, '登记表.pdf');
  await teacher.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ filePath, canceled: false });
  }, sheet);
  await page.getByRole('button', {name: '导出纸质登记表'}).click();
  await page.getByText('登记表已导出，可打印交给课代表。', {exact: true}).waitFor();
  const pdf = await getDocument({data: new Uint8Array(await readFile(sheet))}).promise;
  try {
    const roster = await page.evaluate(id => window.clsById(id).students.map(s => s.name.normalize('NFKC')), scope.classId);
    const lines = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const pg = await pdf.getPage(n);
      // macOS subset fonts can map the same visible Han glyph to its compatibility radical (文/⽂).
      const text = (await pg.getTextContent()).items.map(i => i.str).join('').normalize('NFKC').replaceAll(/\s/g, '');
      assert(text.includes(n + '/' + pdf.numPages));
      assert(text.includes('只勾未交') && text.includes('只勾已交') && text.includes('未核实'));
      lines.push(text);
    }
    for (const name of new Set(roster)) {
      assert.equal(lines.join('').split(name).length - 1, roster.filter(entry => entry === name).length, 'printed count for ' + name);
    }
    assert(!lines.join('').includes('家长电话'));
  } finally { await pdf.destroy(); }
  await teacher.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ filePath, canceled: false });
  }, grantFile);
  await page.getByRole('button', { name: '生成课代表登记入口' }).click();
  await page.waitForFunction(() =>
    [...document.querySelectorAll('.toast')].some((t) => t.textContent.includes('登记文件')),
  );
  const enrollment = JSON.parse(await readFile(grantFile, 'utf8'));
  assert.equal(enrollment.snapshot.title, '单元练习');
  assert.deepEqual(Object.keys(enrollment.snapshot.students[0]).sort(), ['id', 'mark', 'name', 'no', 'version']);
  await openRep();
  await terminal.waitForFunction(() => document.querySelector('#sync').textContent.includes('已连接'));
  const terminalWindow = await rep.browserWindow(terminal);
  await terminalWindow.evaluate(win => { win.setContentSize(440,680); win.show(); win.focus(); });
  await terminalWindow.dispose();
  await terminal.waitForFunction(() => innerWidth === 440);
  const roster = terminal.getByRole('group', { name:'本班作业名单' });
  await roster.scrollIntoViewIfNeeded();
  await roster.focus();
  const formTop = await terminal.evaluate(() => scrollY);
  assert(await roster.evaluate(n => n.scrollHeight > n.clientHeight));
  await terminal.keyboard.press('PageDown');
  await terminal.waitForFunction(() => document.querySelector('.cm-hw-members').scrollTop > 0);
  const bounds = await roster.boundingBox();
  await terminal.mouse.move(bounds.x+bounds.width/2,bounds.y+bounds.height/2);
  const atEnd = () => roster.evaluate(n => n.scrollHeight-n.scrollTop-n.clientHeight <= 2);
  const deadline = Date.now()+4000;
  while (!(await atEnd()) && Date.now()<deadline) {
    await terminal.mouse.wheel(0,3000);
    await terminal.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  }
  assert(await atEnd(), 'terminal roster did not scroll to its last student');
  await terminal.mouse.wheel(0,800);
  await terminal.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  assert.equal(await terminal.evaluate(() => scrollY), formTop, 'reaching the end of the terminal roster should keep registration actions in place');
  await terminal.evaluate(() => {
    const write = Storage.prototype.setItem;
    window.restoreHomeworkStorage = () => { Storage.prototype.setItem = write; };
    Storage.prototype.setItem = function(key, value) {
      if (key.startsWith('register-v1:')) throw new DOMException('Full', 'QuotaExceededError');
      return write.call(this, key, value);
    };
  });
  await terminal.waitForFunction(() => document.querySelector('#sync').textContent.includes('本机存储不可用'));
  await member(terminal, scope.sids[1]).click();
  const submit = terminal.locator('[data-set]').getByRole('button', { name: '已交', exact: true });
  await submit.click();
  assert.match(await terminal.locator('#message').innerText(), /未保存/);
  assert.equal(await member(terminal, scope.sids[1]).getAttribute('aria-pressed'), 'true');
  assert.match(await member(terminal, scope.sids[1]).innerText(), /未登记/);
  await terminal.evaluate(() => window.restoreHomeworkStorage());
  await terminal.waitForFunction(() => document.querySelector('#sync').dataset.state === 'connected');
  await terminal.locator('[data-clear]').click();
  assert.equal(await terminal.evaluate(() => typeof window.classmemo), 'undefined');
  await member(terminal, scope.sids[0]).click();
  const search = terminal.getByRole('searchbox');
  const searchStudent = enrollment.snapshot.students.find(student => student.id === scope.sids[1]);
  await search.fill(searchStudent.name);
  await member(terminal, scope.sids[1]).click();
  assert.match(await terminal.locator('[data-count]').textContent(), /共选 2 人.*筛选外 1 人/);
  await terminal.locator('[data-selection] summary').click();
  assert((await terminal.locator('[data-selection] p').innerText()).includes(searchStudent.name));
  await search.fill('找不到的测试姓名');
  await terminal.getByText('没有找到匹配的学生', {exact:true}).waitFor();
  await terminal.getByRole('button', {name:'清除搜索',exact:true}).click();
  assert(await search.evaluate(el => document.activeElement === el));
  assert.equal(await terminal.locator('.cm-hw-members [aria-pressed="true"]').count(), 2);
  await terminal.locator('[data-clear]').click();
  await member(terminal, scope.sids[1]).click();
  await terminal.locator('[data-set]').getByRole('button', { name: '已交', exact: true }).click();
  await page.waitForFunction(({ id, sid }) => window.hwById(id).st[sid] === 'ok', {
    id: scope.assignmentId,
    sid: scope.sids[1],
  });
  await closeDesktop(teacher, displayServer);
  teacher = undefined;
  displayServer = undefined;
  await member(terminal, scope.sids[2]).click();
  await terminal.locator('[data-set]').getByRole('button', { name: '需订正', exact: true }).click();
  await terminal.waitForFunction(() => document.querySelector('#sync').textContent.includes('1 人的登记待传'));
  await closeDesktop(rep, repDisplay);
  rep = undefined;
  repDisplay = undefined;
  await openRep();
  assert.match(await terminal.locator('#sync').textContent(), /1 人的登记待传/);
  await openTeacher();
  await page.waitForFunction((id) => window.S?.hw?.some((h) => h.id === id), scope.assignmentId);
  await page.waitForFunction(({ id, sid }) => window.hwById(id).st[sid] === 'redo', {
    id: scope.assignmentId,
    sid: scope.sids[2],
  });
  await terminal.waitForFunction(() => document.querySelector('#sync').textContent.includes('没有待传登记'));
  // The two writers choose different new statuses from the same last-seen entry.
  await closeDesktop(rep, repDisplay);
  rep = undefined;
  repDisplay = undefined;
  await page.evaluate(({ classId, assignmentId }) => {
    window.Hw.cid = classId;
    window.Hw.sel = assignmentId;
    window.UI.go('homework');
  }, scope);
  await member(page, scope.sids[1]).click();
  await page.locator('[data-set]').getByRole('button', { name: '未交', exact: true }).click();
  await page.evaluate(() => window.classmemoWorkbench.flush());
  await closeDesktop(teacher, displayServer);
  teacher = undefined;
  displayServer = undefined;
  await openRep();
  await member(terminal, scope.sids[1]).click();
  await terminal.locator('[data-set]').getByRole('button', { name: '优秀', exact: true }).click();
  await openTeacher();
  await terminal.locator('#conflicts').getByText('采用教师端').waitFor();
  assert.match(await terminal.locator('#conflicts').textContent(), /本机 优秀.*教师端 未交/);
  await terminal.getByRole('button', { name: '采用教师端' }).click();
  await terminal.waitForFunction(() => document.querySelector('#sync').textContent.includes('没有待传登记'));
  assert.equal(await page.evaluate(({ assignmentId, sids }) => window.hwById(assignmentId).st[sids[1]], scope), 'miss');
  await page.evaluate(({ classId, assignmentId }) => {
    window.Hw.cid = classId;
    window.Hw.sel = assignmentId;
    window.UI.go('homework');
  }, scope);
  await teacher.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => ({ response: 1 });
  });
  await page.getByRole('button', { name: '撤销课代表授权' }).click();
  await terminal.waitForFunction(() => document.querySelector('#sync').textContent.includes('授权已失效'));
  assert(await terminal.locator('#roster').evaluate(el => el.inert));
  assert(await terminal.locator('#conflicts').evaluate(el => el.inert));
  await closeDesktop(rep, repDisplay);
  rep = repDisplay = undefined;
  await closeDesktop(teacher, displayServer);
  teacher = displayServer = undefined;
  await openRep(true);
  assert.match(await terminal.locator('#sync').textContent(), /授权已失效/);
  assert(await terminal.locator('#roster').evaluate(el => el.inert));
  assert.equal(await terminal.locator('[data-sid]').count(), 0);
  console.log(
    'Verified classroom seat and roster registration, long assignment and exam pickers, teacher batch and undo, restricted enrollment, encrypted LAN updates, offline recovery, conflict resolution, and remote revocation.',
  );
} finally {
  await closeDesktop(rep, repDisplay);
  await closeDesktop(teacher, displayServer);
  await rm(data, { recursive: true, force: true });
}
