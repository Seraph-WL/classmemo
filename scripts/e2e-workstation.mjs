import { openPage, openSettings, settingsGroup, sidebarDestinations } from './fixtures/workstation-navigation.mjs';
import JSZip from "jszip";
import { pinyin } from "pinyin-pro";
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const data = await mkdtemp(join(tmpdir(), 'classmemo-e2e-'));
const artifacts = join(root, '.superpowers/evidence');
await mkdir(artifacts, { recursive: true });
const desktopVersion = JSON.parse(await readFile(join(root, 'apps/desktop/package.json'), 'utf8')).version;
const oldByline = /Developed\s*by|赛博老爸/i;
const errors = [];
let application;
let page;
let displayServer;
let service;
let fixtureStudentId;
let fixtureStudentName = '';
let genericRequests = 0;
let visionRequests = 0;
async function screenshot(name) {
  // Xvfb may report DOM readiness before Chromium has submitted its first
  // composited frame. Retry only that specific transient capture failure.
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await page.screenshot({ path: join(artifacts, name), animations: 'disabled' });
      return;
    } catch (error) {
      if (attempt === 2 || !String(error).includes('Unable to capture screenshot')) throw error;
      await page.waitForTimeout(250);
    }
  }
}
try {
  service = createServer(async (request, response) => {
    const chunks = []; for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString('utf8');
    response.setHeader('Content-Type', 'application/json');
    if (request.url === '/v1/models') return response.end(JSON.stringify({ data: [{ id: 'protocol-fixture' }] }));
    if (request.url === '/v1/chat/completions') {
      const input = JSON.parse(body), prompt = JSON.stringify(input.messages);
      let result;
      if (prompt.includes('E2E原工作台对话')) { genericRequests++; result = '本地模型已接入原工作台。'; }
      else if (prompt.includes('逐步解释这道题')) result = '先观察等号两边的数量，再逐步计算并验算。';
      else if (prompt.includes('observations')) {
        const original = JSON.parse(input.messages[1].content).originalRecord;
        assert(!prompt.includes(fixtureStudentName));
        const candidateName = original.split('今天')[0];
        assert.match(candidateName, /^【CM[^】]+】$/);
        result = { observations: [{ candidateName, studentId: 'ignored-model-id', summary: '主动解释分数比较的方法', tags: ['课堂参与'], sentiment: 'positive', todos: ['下次课跟进应用题思路'] }] };
      }
      else {
        if (prompt.includes('data:image/png;base64,')) visionRequests++;
        result = { questions: [{ stem: '计算 $2+3$。', type: 'short', answer: '5', knowledgePoints: ['加法'], difficulty: 'easy' }] };
      }
      return response.end(JSON.stringify({ choices: [{ message: { content: typeof result === 'string' ? result : JSON.stringify(result) } }] }));
    }
    response.statusCode = 404; response.end(JSON.stringify({ error: 'Unsupported protocol fixture route' }));
  });
  await new Promise(resolveListen => service.listen(0, '127.0.0.1', resolveListen));
  ({ application, displayServer } = await launchDesktop(root, data));
  page = await application.firstWindow();
  page.setDefaultTimeout(20_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  page.on('pageerror', error => errors.push(error.message));
  let visible = false;
  for (let attempt = 0; attempt < 50; attempt++) {
    visible = await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some(window => window.isVisible()));
    if (visible) break;
    await page.waitForTimeout(100);
  }
  assert(visible, 'the real BrowserWindow must be shown before UI capture');
  await page.evaluate(() => new Promise(resolveFrame => requestAnimationFrame(() => requestAnimationFrame(resolveFrame))));
  const api = (method, params = {}) => page.evaluate(({ method, params }) => window.classmemo.request(method, params), { method, params });
  const go = name => openPage(page, name);
  const flush = () => page.evaluate(() => window.classmemoWorkbench.flush());
  await page.locator('#welcome').waitFor();
  assert.doesNotMatch(await page.locator('#welcome').innerText(), oldByline);
  assert.equal(await page.evaluate(() => window.Welcome.mode), 'blank', 'new workspace defaults to real classes, not demo');
  assert.equal((await api('workspace.summary')).counts.class, 0);
  assert.equal(await page.evaluate(() => typeof window.require), 'undefined', 'renderer has no Node integration');
  await assert.rejects(api('internal.attachmentPath', { id: 'any' }), /原生|操作/);
  await screenshot('workstation-welcome.png');
  await page.locator('[data-act="w-mode"][data-m="demo"]').click();
  await page.locator('[data-act="w-go"]').click();
  await page.locator('#stage .scene-svg').waitFor();
  assert.doesNotMatch(await page.locator('#app > aside.side').innerText(), oldByline);
  assert.doesNotMatch(await page.locator('#stage .scene-svg').textContent(), oldByline);
  await flush();
  assert.equal((await api('entity.list', { kind: 'class' })).total, 3);
  assert.equal((await api('entity.list', { kind: 'student' })).total, 134);
  assert((await api('entity.list', { kind: 'workstation' })).total > 0, 'original extra workflows are stored per entity');
  assert.equal(await page.evaluate(() => localStorage.getItem('bzr-workbench-v2')), null, 'business state never falls back to localStorage');
  assert.equal(await page.evaluate(() => !!(window.UI.act.backup || window.UI.chg.restore || window.migrate)), false);
  const selected = await page.evaluate(() => ({ classId: window.curCls().id, className: window.curCls().name, student: window.curCls().students[0], second: window.curCls().students[1] }));
  fixtureStudentId = selected.student.id; fixtureStudentName = selected.student.name;
  assert.equal((await api('entity.get', { id: fixtureStudentId })).data.name, fixtureStudentName);
  await screenshot('workstation-student-view.png');
  await page.locator('.top-tools [data-act="cm-record-audio"]').click();
  const recordingSetup = page.getByRole('dialog', { name: '开始课堂录音' });
  await recordingSetup.waitFor();
  assert.equal(await recordingSetup.locator('select').first().inputValue(), selected.classId);
  await recordingSetup.getByRole('button', { name: '取消' }).click();
  await page.getByRole('button', { name: '返回工作台', exact: true }).click();
  assert.equal(await page.locator('#fsBtn, .side-foot .sign, .side-foot .classmemo-origin').count(), 0);
  const beforeView = await page.evaluate(() => window.S.settings.view);
  await page.locator('[data-act="view-flip"]').click();
  await flush();
  assert.notEqual(await page.evaluate(() => window.S.settings.view), beforeView);
  assert.equal(await page.locator('#stage .scene-svg.flip').count(), 1, 'teacher view uses original reversed scene');
  assert.doesNotMatch(await page.locator('#stage .scene-svg.flip').textContent(), oldByline);
  await page.waitForFunction(() => !document.querySelector('body > .toast'));
  await screenshot('workstation-teacher-view.png');
  const profileSeat = page.locator(`[data-sid="${fixtureStudentId}"].seat`);
  await profileSeat.hover();
  // macOS may send a native mouseout when a different Electron window gains
  // focus. Repeat the hover inside this test window if that cancels the card.
  const hoverCard = page.locator('#hcard.on').filter({ hasText: fixtureStudentName });
  try {
    await hoverCard.waitFor({ timeout: 1000 });
  } catch (error) {
    if (error.name !== 'TimeoutError') throw error;
    await profileSeat.dispatchEvent('mouseout');
    await profileSeat.dispatchEvent('mouseover');
    await hoverCard.waitFor();
  }
  await page.locator('#hcard [data-act="open-stu"]').click();
  await page.locator('#drawerHost .drawer').waitFor();
  await screenshot('workstation-student-profile.png');
  assert.equal(await page.locator('#drawerHost [data-act="cm-record-new"]').count(), 1, 'student record entry is attached to original profile');
  await page.getByRole('button', { name: '成长与观察' }).click();
  await page.locator('#drawerHost').getByRole('region', {name:'成长时间线'}).waitFor();
  assert.equal(await page.getByRole('dialog', {name:/学生档案/}).count(), 1);
  await page.locator('#drawerHost .dr-tools [data-act="drawer-close"]').click();
  await page.getByRole('button', { name: '考勤', exact: true }).click();
  const statusOf = () => page.evaluate(sid => window.attOf(window.Cls.attDate)[sid], fixtureStudentId);
  const firstMark = await statusOf() === 'late' ? 'absent' : 'late';
  await page.locator('#dock [data-act="cm-att-brush"][data-mark="' + firstMark + '"]').click();
  const attendanceSeat = page.locator(`[data-sid="${fixtureStudentId}"].seat`);
  await attendanceSeat.click();
  await attendanceSeat.click();
  assert.equal(await statusOf(), firstMark, 'applying a mark twice keeps the same status');
  await page.locator('#dock [data-act="cm-att-roster"]').click();
  const roster = page.locator('.cm-att-dialog');
  await roster.getByRole('searchbox').fill(fixtureStudentName);
  const studentRow = roster.locator('[data-student="' + fixtureStudentId + '"]');
  await studentRow.getByRole('button', {name:'请假', exact:true}).click();
  assert.equal(await statusOf(), 'leave');
  await roster.getByRole('button', {name:'撤销', exact:true}).click();
  assert.equal(await statusOf(), firstMark);
  await roster.getByRole('button', {name:'关闭', exact:true}).click();
  await flush();
  const att = {date: await page.evaluate(() => window.Cls.attDate), status: firstMark};
  const attendance = await api('entity.list', { kind: 'attendance', classId: selected.classId });
  assert(attendance.items.some(item => item.data.date === att.date && item.data.students[fixtureStudentId] === att.status), 'clicked attendance is in canonical SQLite data');
  await page.locator('[data-act="cls-mode"][data-mode="seat"]').click();
  const priorSeat = await page.locator(`[data-sid="${fixtureStudentId}"].seat`).getAttribute('data-seat');
  const targetSeat = await page.locator(`[data-sid="${selected.second.id}"].seat`).getAttribute('data-seat');
  await page.locator(`[data-sid="${fixtureStudentId}"].seat`).click();
  await page.locator(`[data-sid="${selected.second.id}"].seat`).click();
  await flush();
  assert.equal(await page.locator(`[data-sid="${fixtureStudentId}"].seat`).getAttribute('data-seat'), targetSeat);
  assert.equal(await page.locator(`[data-sid="${selected.second.id}"].seat`).getAttribute('data-seat'), priorSeat);
  console.log('E2E: original viewpoints, hover profile, attendance and seat exchange persisted to SQLite');
  // Reload the real packaged renderer: no in-memory JS state survives.
  await page.reload();
  await page.locator('#stage .scene-svg.flip').waitFor();
  assert.equal(await page.locator(`[data-sid="${fixtureStudentId}"].seat`).getAttribute('data-seat'), targetSeat);
  assert.equal(await page.locator('#welcome').count(), 0);
  // Both entry points must operate on one SQLite row, including personal
  // tasks created in the classroom while a class is selected.
  const rail = page.locator('#rail');
  const railText = '准备下周班会材料';
  await rail.locator('#todoNew').fill(railText);
  await rail.locator('#todoNew').press('Enter');
  await rail.getByRole('button', { name: '查看全部待办' }).click();
  const completeRailTask = page.getByRole('button', { name: '完成：' + railText, exact: true });
  await completeRailTask.waitFor();
  const todoClassFilter = page.getByLabel('按班级筛选待办');
  await todoClassFilter.selectOption(selected.classId);
  await completeRailTask.waitFor({ state: 'hidden' });
  await todoClassFilter.selectOption('');
  await completeRailTask.click();
  await page.getByRole('tab', { name: '已完成', exact: true }).click();
  await page.getByRole('button', { name: '重新打开：' + railText, exact: true }).waitFor();
  await go('class');
  const railCheck = rail.locator('.todo').filter({ hasText: railText }).getByRole('checkbox');
  await railCheck.click({ trial: true });
  assert.equal(await railCheck.isChecked(), true);
  await railCheck.uncheck();
  await flush();
  const savedTasks = await api('entity.list', { kind: 'todo', query: railText });
  assert.equal(savedTasks.total, 1);
  assert.equal(savedTasks.items[0].data.done, false);
  assert(!savedTasks.items[0].data.classId);
  await rail.getByRole('button', { name: '查看全部待办' }).click();
  await completeRailTask.waitFor();
  await go('class');
  assert.deepEqual(await page.locator('#app .side [data-destination]').evaluateAll(links => links.map(a => a.dataset.destination)), sidebarDestinations);
  for (const destination of ['timetable', 'progress', 'homework', 'scores', 'analysis', 'qbank', 'qpaper', 'qmark', 'qwrong', 'students', 'ai', 'settings', 'class']) {
    await go(destination);
    await page.waitForFunction(destination => window.UI.page === destination && document.getElementById('main').innerHTML.length > 100, destination);
  }
  console.log('E2E: all thirteen original workbench pages render in Electron');
  await api('providers.save', { profile: { id: 'local-protocol-fixture', name: '本地协议验收服务', location: 'local', protocol: 'openai-compatible', capabilities: ['text', 'vision'], defaults: ['text', 'vision'], enabled: true, baseUrl: `http://127.0.0.1:${service.address().port}/v1`, model: 'protocol-fixture' } });
  await page.evaluate(() => window.classmemoWorkbench.refresh());
  await go('ai');
  await page.locator('#aiInput').fill('E2E原工作台对话：请确认模型连接。');
  await page.locator('[data-act="ai-send"]').click();
  await page.getByText('本地模型已接入原工作台。', { exact: false }).first().waitFor();
  await flush();
  assert.equal(genericRequests, 1, 'original chat calls the configured Rust provider');
  await screenshot('workstation-ai-assistant.png');
  await go('records');
  await page.getByRole('heading', { name: '课堂记录', exact: true }).waitFor();
  assert.equal(await page.locator('#main').evaluate(node => node.inert), true);
  assert.equal(await page.locator('#app .side').evaluate(node => !!node.closest('[inert]')), false);
  assert.equal(await page.getByRole('dialog').count(), 0, 'records is a page in the workstation');
  assert.equal(await page.locator('#app > #classmemo-tools').count(), 1, 'records occupies the main grid cell in the original shell');
  assert.equal(await page.locator('#classmemo-tools').evaluate(node => node.shadowRoot !== null), true);
  // The ShadowRoot tools must pick up the same palette as the live classroom.
  const ink = await page.locator('#app').evaluate(node => getComputedStyle(node).color);
  assert.equal(await page.getByRole('button', { name: '新建文字记录', exact: true }).evaluate(node => getComputedStyle(node).backgroundColor), ink);
  assert.equal(await page.locator('.classmemo-tools-content h1').evaluate(node => getComputedStyle(node).color), ink);
  const destinations = [['todos', '待办与跟进'], ['today', '今日工作台'], ['records', '课堂记录']];
  assert.equal(await page.locator('.classmemo-tools-nav').count(), 0);
  assert(await page.locator('#app .side a[data-act="cm-today"] svg path').count());
  for (const [id, heading] of destinations) {
    await go(id);
    await page.getByRole('heading', { name: heading, exact: true }).waitFor();
  }
  console.log('E2E: supplementary navigation has no second classroom, roster, gradebook or paper builder');
  const originalEventCount = (await api('entity.list', { kind: 'event' })).total;
  await page.getByRole('button', { name: '新建文字记录', exact: true }).click();
  await page.getByLabel('记录标题', { exact: true }).fill('端到端课堂观察');
  await page.getByLabel('记录内容', { exact: true }).fill(`${fixtureStudentName}今天主动解释了分数比较的方法，下次课跟进应用题思路。`);
  await page.getByRole('button', { name: 'AI 整理', exact: true }).click();
  console.log('E2E: awaiting structured observation draft');
  await page.getByLabel('观察内容 1', { exact: true }).waitFor();
  assert.equal((await api('entity.list', { kind: 'event' })).total, originalEventCount, 'AI draft is not archived automatically');
  await page.getByLabel('观察内容 1', { exact: true }).fill('教师校对：主动解释分数比较的方法');
  await page.getByRole('button', { name: '确认归档', exact: true }).click();
  await page.getByText('这条记录已经确认归档。', { exact: false }).waitFor();
  const records = await api('entity.list', { kind: 'record', query: '端到端课堂观察' });
  assert.equal(records.items[0].data.status, 'confirmed');
  assert.equal(records.items[0].data.text, `${fixtureStudentName}今天主动解释了分数比较的方法，下次课跟进应用题思路。`);
  assert.equal((await api('entity.list', { kind: 'event', query: '教师校对' })).total, 1);
  assert.equal((await api('entity.list', { kind: 'event', query: '教师校对', studentId: fixtureStudentId })).total, 1, 'unique original alias is linked to the actual student');
  assert.equal((await api('entity.list', { kind: 'todo', query: '下次课跟进' })).total, 1);
  await page.getByRole('button', { name: '关闭', exact: true }).click();
  console.log('E2E: teacher confirmation preserved raw text and linked student events/todos');
  await screenshot('workstation-records-tools.png');
  await go('todos');
  await todoClassFilter.selectOption(selected.classId);
  await page.getByRole('button', { name: '完成：下次课跟进应用题思路', exact: true }).click();
  await page.getByRole('tab', { name: '已完成', exact: true }).click();
  await page.getByRole('button', { name: '重新打开：下次课跟进应用题思路', exact: true }).waitFor();
  assert.equal((await api('entity.list', { kind: 'todo', query: '下次课跟进' })).items[0].data.done, true);
  await screenshot('workstation-todos-tools.png');

  // At compact widths the same sidebar becomes a labelled icon rail.
  const originalBounds = await application.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    const bounds = win.getBounds();
    win.setSize(1024, 700);
    return bounds;
  });
  await page.waitForFunction(() => window.innerWidth <= 1024);
  await go('today');
  await page.getByRole('heading', { name: '今日工作台', exact: true }).waitFor();
  for (const width of [1024, 810, 720]) {
    await application.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setSize(w, 700), width);
    await page.waitForFunction(w => innerWidth === w, width);
    assert(await page.locator('.classmemo-tools-content').evaluate(content => {
      const sidebar = document.querySelector('#app .side').getBoundingClientRect();
      return Math.abs(content.getBoundingClientRect().left - sidebar.right) < 2 && content.scrollWidth <= content.clientWidth + 1;
    }), 'the main pane fits beside the shared sidebar at ' + width);
  }
  const undoNotice = page.locator('.toast-stack .toast').filter({has:page.getByRole('button', {name:'撤销', exact:true})});
  await undoNotice.getByRole('button', {name:'关闭通知'}).click();
  await page.locator('.toast-stack .toast').last().waitFor({state:'hidden'});
  await screenshot('workstation-today-narrow.png');
  await go('class');
  await page.locator('#classmemo-tools[data-open="false"]').waitFor({state:'attached'});
  await page.waitForFunction(() => !document.getElementById('app').hasAttribute('data-workspace-page'));
  for (const width of [720, 880, 1024, 1200]) {
    await application.evaluate(({BrowserWindow}, width) => BrowserWindow.getAllWindows()[0].setSize(width, 700), width);
    await page.waitForFunction(w => innerWidth === w, width);
    assert(await page.locator('.class-page .top-tools').evaluate(node => {
      const tools = node.getBoundingClientRect(), classes = document.querySelector('#clsBar').getBoundingClientRect();
      return tools.right <= innerWidth && (classes.right <= tools.left + 1 || classes.bottom <= tools.top + 1);
    }), 'class switcher and teaching controls should fit without overlapping at ' + width);
  }
  await page.locator('#app .side [data-act="cm-search"]').click();
  const workspaceSearch = page.getByRole('dialog', {name:'搜索工作空间'});
  await workspaceSearch.waitFor();
  const searchBox = workspaceSearch.getByRole('combobox', {name:'搜索工作空间'});
  const syllables = pinyin(fixtureStudentName, {type:'array', surname:'head', toneType:'none'});
  const matchingStudent = workspaceSearch.getByRole('option').filter({hasText:fixtureStudentName}).first();
  for (const term of [fixtureStudentName, syllables.join(''), syllables.map(s => s[0]).join('').toUpperCase(), String(selected.student.no)]) {
    await searchBox.fill(term);
    await matchingStudent.waitFor();
  }
  await searchBox.dispatchEvent('compositionstart');
  await searchBox.press('Enter');
  assert(await searchBox.isVisible(), 'committing a Chinese IME candidate must not open a profile');
  await searchBox.dispatchEvent('compositionend');
  await searchBox.fill('');
  await searchBox.press('ArrowDown');
  assert.equal(await workspaceSearch.locator('[aria-selected="true"]').textContent(), '课表');
  assert.equal(await workspaceSearch.getByText('工作台扩展', {exact:true}).count(), 0);
  await page.keyboard.press('Escape');
  await workspaceSearch.waitFor({state:'hidden'});
  await go('today');
  await application.evaluate(({ BrowserWindow }, bounds) => BrowserWindow.getAllWindows()[0].setBounds(bounds), originalBounds);

  // Create a dated lesson so the cross-class handoff also runs on weekends.
  const course = await page.evaluate(() => {
    const c = window.S.classes.find(c => c.id !== window.S.settings.cur);
    const date = window.todayStr(), p = window.S.settings.periods[0];
    window.S.changes.push({ id: 'agenda-handoff', date, pid: p.id, act: 'set', cid: c.id, kind: '正课' });
    window.save();
    return { classId: c.id, label: p.name + '，进入' + c.name + '课堂' };
  });
  await flush();
  await go('today');
  await page.getByRole('button', {name:course.label, exact:true}).click();
  await page.waitForFunction(cid => !document.getElementById('app').dataset.workspacePage && window.S.settings.cur === cid, course.classId);
  assert.equal(await page.locator('#rail .rail-date').count(), 0);
  assert.equal(await page.evaluate(() => window.Cls.mode), 'daily', 'selecting a dated lesson enters teaching mode');
  await page.locator('#stage .scene-svg').waitFor();
  await go('today');
  await page.getByRole('button', { name: '查看课表', exact: true }).click();
  await page.locator('#main .page-title').filter({ hasText: '课表' }).waitFor();
  await page.getByRole('button', { name: '按日备课', exact: true }).click();
  await page.getByRole('heading', { name: '按日备课', exact: true }).waitFor();
  await page.getByRole('button', { name: '返回工作台', exact: true }).click();
  await go('scores');
  const exam = await page.evaluate(() => window.examById(window.Sc.exam).name);
  const feedback = page.locator('#scGrid [data-exam-feedback]');
  const openFeedback = async title => {
    await page.locator('#scGrid [data-exam-tab="feedback"]').click();
    await feedback.waitFor();
    assert.equal(await feedback.getAttribute('aria-label'), title + ' · 评语与错题');
    assert.equal(await page.getByRole('dialog').count(), 0);
  };
  const returnToEntry = async () => {
    await page.locator('#scGrid [data-exam-tab="entry"]').click();
    await feedback.waitFor({ state: 'detached' });
  };
  await openFeedback(exam);
  await returnToEntry();
  await go('settings');
  await openSettings(page, 'data');
  assert.equal(await page.getByRole('dialog').count(), 0);
  await page.getByText('回收站', {exact: true}).last().waitFor();
  await openSettings(page, 'shortcuts');
  await page.getByRole('button', { name: '修改打开课堂记录快捷键' }).waitFor();
  await page.getByRole('button', { name: '修改打开课堂记录快捷键' }).click();
  await page.keyboard.press('Alt+Shift+F8');
  await page.waitForFunction(async () => (await window.classmemo.getShortcuts()).records.accelerator === 'Alt+Shift+F8');
  await page.getByRole('button', { name: '恢复默认' }).first().click();
  await openSettings(page, 'sync');
  await page.getByRole('checkbox', {name:'启用多设备同步'}).check();
  const endpoint = page.getByLabel('远端地址', {exact:true});
  await endpoint.fill('https://example.test/classroom');
  await go('class');
  const leaveSettings = page.getByRole('dialog', {name:'还有未保存的设置'});
  await leaveSettings.getByRole('button', {name:'继续编辑'}).click();
  assert.equal(await endpoint.inputValue(), 'https://example.test/classroom');
  await settingsGroup(page, 'about').click();
  await leaveSettings.getByRole('button', {name:'放弃修改并离开'}).click();
  await openSettings(page, 'about');
  const about = page.locator('#setBody');
  await about.getByRole('heading', {name:'ClassMemo', exact:true}).waitFor();
  await about.getByText('桌面版 ' + desktopVersion, {exact:true}).waitFor();
  assert.doesNotMatch(await about.textContent(), /Developed\s*by|赛博老爸|商用及合作开发|作者、修改说明与许可|非官方增强版/i);
  await about.getByRole('button', {name:'软件更新', exact:true}).click();
  await page.getByRole('heading', {name:'桌面更新', exact:true}).waitFor();

  const draft = await api('entity.put', {kind:'question', data:{stem:'待校对算术题', type:'short', answer:'5', reviewed:false}});
  await go('qbank');
  assert.equal(await page.locator('[data-act="qb-edit"][data-id="' + draft.id + '"]').count(), 0);
  await page.locator('#main .page-head [data-act="qb-import"]').click();
  await page.getByRole('button', { name: '识题与校对', exact: true }).click();
  await page.getByRole('button', { name: '编辑题目：待校对算术题' }).click();
  await page.getByLabel('题干', { exact: true }).fill('计算 $2+3$，并写出过程。');
  await page.getByLabel('参考答案', { exact: true }).fill('5，验收答案仅教师卷可见。');
  await page.getByRole('button', { name: '保存题目', exact: true }).click();
  await page.getByText('没有待校对的题目', {exact: true}).waitFor();
  await page.getByRole('button', { name: '返回工作台', exact: true }).click();
  await page.locator('[data-inp="qb-q"]').fill('并写出过程');
  await page.locator('[data-act="qb-edit"][data-id="' + draft.id + '"]').waitFor();
  await go('qpaper');
  await page.locator('[data-act="qp-new-menu"]').click();
  await page.locator('#pop [data-act="qp-new"][data-k="quiz"], .pop [data-act="qp-new"][data-k="quiz"]').first().click();
  await page.getByLabel('试卷标题').fill('端到端分数练习');
  await page.locator('[data-inp="qp-q"]').fill('并写出过程');
  await page.locator('[data-act="qp-add"][data-id="' + draft.id + '"]').click();
  await page.getByLabel('分值', {exact:true}).fill('10');
  // Capture the student print action's actual document for native PDF export below.
  // Opening the OS printer dialog would require an installed printer or manual input.
  const capturePaper = await page.evaluateHandle(() => {
    const open = window.open;
    let html = '';
    window.open = () => ({ document: { write(chunk) { html += chunk; }, close() {} } });
    return () => { window.open = open; return html; };
  });
  await page.locator('[data-act="qp-print-menu"]').click();
  await page.locator('[data-act="qp-print"][data-m="paper"]').click();
  const paperHtml = await capturePaper.evaluate(finish => finish());
  await capturePaper.dispose();
  assert.doesNotMatch(paperHtml, oldByline);
  assert.match(paperHtml, /并写出过程/);
  await page.locator('[data-act="qp-print-menu"]').click();
  await page.getByRole('button', { name: '预览与导出', exact: true }).click();
  const preview = page.getByRole('dialog', {name:'试卷预览', exact:true});
  await preview.getByText('端到端分数练习', {exact:true}).waitFor();
  assert(!(await preview.innerText()).includes('验收答案仅教师卷可见'));
  await preview.getByRole('checkbox').check();
  assert((await preview.innerText()).includes('验收答案仅教师卷可见'));
  await preview.getByRole('checkbox').uncheck();
  const paper = (await api('entity.list', { kind: 'paper', query: '端到端分数练习' })).items[0];
  assert.equal(paper.data.items[0].questionId, draft.id);
  assert.equal(paper.data.items[0].points, 10);
  assert.equal(paper.data.items[0].question.answer, '5，验收答案仅教师卷可见。');
  await preview.getByRole('combobox', {name:'输出格式'}).selectOption('pptx');
  const pptPath = join(data, '讲评.pptx');
  await application.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }); }, pptPath);
  await preview.getByRole('checkbox', {name:'附参考答案页'}).check();
  await preview.getByRole('button', {name:'导出 PPTX'}).click();
  await page.getByText('讲评课件已导出', {exact:true}).waitFor();
  const ppt = await JSZip.loadAsync(await readFile(pptPath));
  const exercise = await ppt.file('ppt/slides/slide1.xml').async('string');
  assert.match(exercise, /<a14:m>/);
  assert.doesNotMatch(exercise, /验收答案仅教师卷可见/);
  assert.match(await ppt.file('ppt/slides/slide2.xml').async('string'), /验收答案仅教师卷可见/);
  await preview.getByRole('checkbox').uncheck();
  await preview.getByRole('combobox', {name:'输出格式'}).selectOption('pdf');
  const pdfPath = join(artifacts, 'student-paper.pdf');
  console.log('E2E: paper saved, generating actual PDF');
  await application.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }); }, pdfPath);
  await preview.getByRole('button', {name:'导出 PDF', exact:true}).click();
  await page.getByText('PDF 已导出', {exact:true}).waitFor();
  assert.equal((await readFile(pdfPath)).subarray(0, 5).toString(), '%PDF-');
  await application.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, pdfPath);
  const pdfAttachments = await page.evaluate(() => window.classmemo.pickFiles('document'));
  const recognized = await api('questions.recognize', { attachmentId: pdfAttachments[0].id });
  assert.equal(recognized.questions[0].stem, '计算 $2+3$。');
  assert(recognized.questions[0].attachmentIds.includes(pdfAttachments[0].id));
  assert(visionRequests > 0, 'PDF was rasterized into a real PNG and sent through the vision adapter');
  console.log('E2E: exported PDF rasterized and recognized through the vision protocol');
  const textPath = join(data, 'worksheet.txt'); await writeFile(textPath, '计算 2+3。答案：5。');
  await application.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, textPath);
  const textAttachments = await page.evaluate(() => window.classmemo.pickFiles('document'));
  assert.equal((await api('questions.recognize', { attachmentId: textAttachments[0].id })).questions.length, 1, 'hash-named TXT attachments are extracted from original metadata');
  await application.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, data);
  const backup = await api('workspace.backup');
  assert.equal(JSON.parse(await readFile(join(backup.path, 'backup.json'), 'utf8')).credentialsIncluded, false);
  await screenshot('workstation-paper-tools.png');
  await preview.getByRole('button', { name: '关闭面板', exact: true }).first().click();
  await go('scores');
  const assessment = await api('entity.put', {kind:'assessment', data:{title:'错题联动测验', date:'2026-11-29', maxScore:10, paperId:paper.id, classId:selected.classId}});
  const score = await api('entity.put', {kind:'score', data:{assessmentId:assessment.id, studentId:fixtureStudentId, classId:selected.classId, score:6, maxScore:10, reviewed:true}});
  await page.evaluate(() => window.classmemoWorkbench.refresh());
  await page.locator('[data-act="exam-pick"][data-id="' + assessment.id + '"]').click();
  await openFeedback(assessment.data.title);
  await feedback.getByRole('button', {name:'编辑评语与错题'}).click();
  await page.locator('.question-pick input').check();
  await page.getByLabel('教师评语', {exact:true}).fill('留意进位');
  assert(await page.getByLabel('得分', {exact:true}).evaluate(input => input.readOnly));
  await page.getByRole('button', {name:'保存评语与错题'}).click();
  await feedback.getByText('留意进位', { exact: true }).waitFor();
  await returnToEntry();
  const updatedScore = await api('entity.get', {id:score.id});
  assert.equal(updatedScore.data.score, 6);
  assert.equal(updatedScore.data.comment, '留意进位');
  assert.deepEqual(updatedScore.data.wrongQuestionIds, [draft.id]);
  await go('qwrong');
  const manual = page.locator('.classmemo-wrong button').filter({hasText:fixtureStudentName + ' · ' + paper.data.title});
  await manual.click();
  await page.getByRole('button', {name:'编辑评语与错题'}).click();
  assert.equal(await page.getByLabel('教师评语', {exact:true}).inputValue(), '留意进位');
  await page.locator('.question-pick input').uncheck();
  await page.getByRole('button', {name:'保存评语与错题'}).click();
  await page.getByRole('dialog', {name:assessment.data.title, exact:true}).getByRole('button', {name:'关闭', exact:true}).click();
  await page.waitForFunction(() => !document.getElementById('app').inert);
  assert.equal(await manual.count(), 0);
  assert.deepEqual((await api('entity.get', {id:score.id})).data.wrongQuestionIds, []);
  // A graded row already has an actual per-question result. It stays one
  // wrong question when the teacher also flags it in feedback.
  await page.evaluate(({paperId, classId, sid}) => {
    window.ensureMark(paperId, classId).rows[sid] = {a:['2'], g:[0], src:'hand', at:Date.now()};
    window.save(true);
  }, {paperId:paper.id, classId:selected.classId, sid:fixtureStudentId});
  await flush();
  await go('scores');
  await page.locator('[data-act="exam-pick"][data-id="' + assessment.id + '"]').click();
  await openFeedback(assessment.data.title);
  await feedback.getByRole('cell', {name:'1 道', exact:true}).waitFor();
  await feedback.getByRole('button', {name:'编辑评语与错题'}).click();
  await page.getByText('批改已判错', {exact:true}).waitFor();
  await page.locator('.question-pick input').check();
  await page.getByRole('button', {name:'保存评语与错题'}).click();
  await feedback.getByRole('cell', {name:'1 道', exact:true}).waitFor();
  await returnToEntry();
  await go('qwrong');
  assert.equal(await manual.count(), 0, 'a graded wrong is already listed by the workbench');
  assert(await page.evaluate(({paperId, sid}) => window.qStats({pid:paperId}).stus.find(s => s.sid === sid).wrong.length === 1, {paperId:paper.id, sid:fixtureStudentId}));
  await page.locator('[data-act="qw-tab"][data-v="class"]').click();
  await page.locator('[data-act="qw-cls"][data-c=""]').click();
  await page.locator('[data-act="qw-range"][data-v="all"]').click();
  await page.locator('[data-chg="qw-paper"]').selectOption(paper.id);
  await page.locator('.qw-it').getByText(/历史错题率 100%（1\/1）/).waitFor();
  await page.getByRole('button', {name:'AI 讲解这道题'}).click();
  await page.getByText('先观察等号两边的数量，再逐步计算并验算。', {exact:true}).waitFor();
  await page.waitForFunction(() => !window.AIP.busy);
  await go('class');
  await flush();
  await page.reload();
  await page.locator('#stage .scene-svg').waitFor();
  assert.equal((await api('entity.list', { kind: 'todo', query: railText })).items[0].id, savedTasks.items[0].id);
  const observedTodo = await api('entity.list', { kind: 'todo', query: '下次课跟进' });
  assert.equal(observedTodo.total, 1);
  assert.equal(await page.evaluate(id => window.S.todos.find(item => item.id === id)?.done, observedTodo.items[0].id), true);
  const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
  const imported = await page.evaluate(dataUrl => window.classmemo.importImage(dataUrl, '教学附图.png'), image);
  assert.equal(await page.evaluate(id => window.classmemo.readAttachmentDataUrl(id), imported.id), image);
  await assert.rejects(page.evaluate(() => window.classmemo.importImage('data:image/svg+xml;base64,PHN2Zy8+')), /支持|图片/);
  const nativePdf = join(artifacts, 'workstation-document.pdf');
  await application.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }); }, nativePdf);
  const nativeResult = await page.evaluate(html => window.classmemo.printDocument({ html, title: '端到端分数练习', format: 'pdf' }), paperHtml);
  assert.equal(nativeResult.cancelled, false);
  const pdf = await getDocument({data: new Uint8Array(await readFile(nativePdf))}).promise;
  let printText = '';
  for (let i = 1; i <= pdf.numPages; i++) {
    const sheet = await pdf.getPage(i);
    printText += (await sheet.getTextContent()).items.map(item => item.str || '').join('');
  }
  await pdf.destroy();
  assert.match(printText.replace(/\s/g, ''), /并写出过程/);
  assert.doesNotMatch(printText.replace(/\s/g, ''), oldByline);
  await flush();
  assert.deepEqual(errors, [], 'no unhandled renderer errors');
  console.log(JSON.stringify({ passed: true, checks: ['real production Electron + Rust + SQLite', 'blank onboarding and explicit 134-student demo', 'original student/teacher views', 'hover student profile', 'attendance and seating persisted after reload', 'all thirteen original pages', 'original AI chat → native task → configured model', 'contextual student, lesson, assessment, question, export and backup tools with a shared palette', 'classroom recording setup keeps selected class', 'rail and manager update the same personal todo across reloads', 'class filter includes observation follow-ups', 'follow-up completion persisted', 'minimum-width tool navigation', 'raw record → AI draft → teacher confirmation → linked student event/todo', 'question → paper snapshot → actual PDF', 'score feedback → same student and question in wrong book → remove mark', 'PDF rasterization and recognition', 'managed native image IPC', 'isolated original document PDF', 'native backup excludes credentials'], artifacts }, null, 2));
} catch (error) {
  console.error(error);
  if (page) {
    await screenshot('desktop-failure.png').catch(() => {});
    console.error(await page.locator('[role="alert"], .toast.error').allTextContents().catch(() => []));
  }
  throw error;
} finally {
  await closeDesktop(application, displayServer);
  service?.close();
  await rm(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
