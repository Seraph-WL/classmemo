import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createConnection } from 'node:net';
import { createServer } from 'node:http';
import { once } from 'node:events';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const data = await mkdtemp(join(tmpdir(), 'classmemo-e2e-'));
const artifacts = join(root, '.superpowers/evidence');
await mkdir(artifacts, { recursive: true });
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
      else if (prompt.includes('observations')) result = { observations: [{ candidateName: fixtureStudentName, studentId: fixtureStudentId, summary: '主动解释分数比较的方法', tags: ['课堂参与'], sentiment: 'positive', todos: ['下次课跟进应用题思路'] }] };
      else {
        if (prompt.includes('data:image/png;base64,')) visionRequests++;
        result = { questions: [{ stem: '计算 $2+3$。', type: 'short', answer: '5', knowledgePoints: ['加法'], difficulty: 'easy' }] };
      }
      return response.end(JSON.stringify({ choices: [{ message: { content: typeof result === 'string' ? result : JSON.stringify(result) } }] }));
    }
    response.statusCode = 404; response.end(JSON.stringify({ error: 'Unsupported protocol fixture route' }));
  });
  await new Promise(resolveListen => service.listen(0, '127.0.0.1', resolveListen));
  if (process.env.CLASSMEMO_TEST_XVFB) {
    const display = 300 + Math.floor(Math.random() * 4_000);
    let displayError = '';
    displayServer = spawn(process.env.CLASSMEMO_TEST_XVFB, [`:${display}`, '-screen', '0', '1600x1000x24', '-nolisten', 'unix', '-nolisten', 'local', '-listen', 'tcp', '-ac'], { stdio: ['ignore', 'ignore', 'pipe'] });
    displayServer.stderr.on('data', chunk => { displayError += chunk; });
    for (let attempt = 0; attempt < 40; attempt++) {
      const ready = await new Promise(resolveReady => { const socket = createConnection({ host: '127.0.0.1', port: 6_000 + display }); socket.once('connect', () => { socket.destroy(); resolveReady(true); }); socket.once('error', () => resolveReady(false)); });
      if (ready) break;
      if (displayServer.exitCode !== null) throw new Error(`Xvfb exited before becoming ready: ${displayError}`);
      await new Promise(resolveWait => setTimeout(resolveWait, 100));
    }
    process.env.DISPLAY = `127.0.0.1:${display}`;
  }
  application = await electron.launch({
    args: [process.env.CLASSMEMO_TEST_NO_SINGLE_INSTANCE_LOCK === '1' || process.env.CLASSMEMO_TEST_SKIP_READY_TO_SHOW === '1' ? join(root, 'scripts/fixtures/electron-test-entry.cjs') : join(root, 'apps/desktop'), `--user-data-dir=${join(data, 'electron-profile')}`, ...(process.env.CLASSMEMO_TEST_NO_SANDBOX === '1' ? ['--no-sandbox'] : [])],
    env: { ...process.env, CLASSMEMO_DATA_DIR: data, CLASSMEMO_WORKER_BINARY: join(root, 'target/debug', process.platform === 'win32' ? 'classmemo-worker.exe' : 'classmemo-worker') },
    timeout: 30_000,
  });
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
  const flush = () => page.evaluate(() => window.classmemoWorkbench.flush());
  await page.locator('#welcome').waitFor();
  assert.equal(await page.evaluate(() => window.Welcome.mode), 'blank', 'new workspace defaults to real classes, not demo');
  assert.equal((await api('workspace.summary')).counts.class, 0);
  assert.equal(await page.evaluate(() => typeof window.require), 'undefined', 'renderer has no Node integration');
  await assert.rejects(api('internal.attachmentPath', { id: 'any' }), /原生|操作/);
  await screenshot('workstation-welcome.png');
  await page.locator('[data-act="w-mode"][data-m="demo"]').click();
  await page.locator('[data-act="w-go"]').click();
  await page.locator('#stage .scene-svg').waitFor();
  await flush();
  assert.equal((await api('entity.list', { kind: 'class' })).total, 3);
  assert.equal((await api('entity.list', { kind: 'student' })).total, 134);
  assert((await api('entity.list', { kind: 'workstation' })).total > 0, 'original extra workflows are stored per entity');
  assert.equal(await page.evaluate(() => localStorage.getItem(window.STORE_KEY)), null, 'business state never falls back to localStorage');
  const selected = await page.evaluate(() => ({ classId: window.curCls().id, className: window.curCls().name, student: window.curCls().students[0], second: window.curCls().students[1] }));
  fixtureStudentId = selected.student.id; fixtureStudentName = selected.student.name;
  assert.equal((await api('entity.get', { id: fixtureStudentId })).data.name, fixtureStudentName);
  await screenshot('workstation-student-view.png');
  const beforeView = await page.evaluate(() => window.S.settings.view);
  await page.locator('[data-act="view-flip"]').click();
  await flush();
  assert.notEqual(await page.evaluate(() => window.S.settings.view), beforeView);
  assert.equal(await page.locator('#stage .scene-svg.flip').count(), 1, 'teacher view uses original reversed scene');
  await page.waitForFunction(() => !document.querySelector('body > .toast'));
  await screenshot('workstation-teacher-view.png');
  await page.locator(`[data-sid="${fixtureStudentId}"].seat`).hover();
  await page.locator('#hcard.on').waitFor();
  assert((await page.locator('#hcard').innerText()).includes(fixtureStudentName));
  await page.locator('#hcard [data-act="open-stu"]').click();
  await page.locator('#drawerHost .drawer').waitFor();
  await screenshot('workstation-student-profile.png');
  assert.equal(await page.locator('#drawerHost [data-act="cm-record-new"]').count(), 1, 'student record entry is attached to original profile');
  await page.locator('#drawerHost .dr-tools [data-act="drawer-close"]').click();
  await page.getByRole('button', { name: '考勤', exact: true }).click();
  const attendanceBefore = await page.evaluate(sid => window.S.attendance[window.Cls.attDate]?.[sid] || null, fixtureStudentId);
  await page.locator(`[data-sid="${fixtureStudentId}"].seat`).click();
  await flush();
  const att = await page.evaluate(sid => ({ date: window.Cls.attDate, status: window.S.attendance[window.Cls.attDate]?.[sid] || 'present' }), fixtureStudentId);
  assert.notEqual(att.status, attendanceBefore);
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
  for (const destination of ['timetable', 'progress', 'homework', 'scores', 'analysis', 'qbank', 'qpaper', 'qmark', 'qwrong', 'students', 'ai', 'settings', 'class']) {
    await page.locator(`#app .nav a[data-page="${destination}"]`).click();
    await page.waitForFunction(destination => window.UI.page === destination && document.getElementById('main').innerHTML.length > 100, destination);
  }
  console.log('E2E: all thirteen original workbench pages render in Electron');
  await api('providers.save', { profile: { id: 'local-protocol-fixture', name: '本地协议验收服务', location: 'local', protocol: 'openai-compatible', capabilities: ['text', 'vision'], defaults: ['text', 'vision'], enabled: true, baseUrl: `http://127.0.0.1:${service.address().port}/v1`, model: 'protocol-fixture' } });
  await page.evaluate(() => window.classmemoWorkbench.refresh());
  await page.locator('#app .nav a[data-page="ai"]').click();
  await page.locator('#aiInput').fill('E2E原工作台对话：请确认模型连接。');
  await page.locator('[data-act="ai-send"]').click();
  await page.getByText('本地模型已接入原工作台。', { exact: false }).first().waitFor();
  await flush();
  assert.equal(genericRequests, 1, 'original chat calls the configured Rust provider');
  await screenshot('workstation-ai-assistant.png');
  await page.locator('#app .nav [data-act="cm-records"]').click();
  await page.getByRole('heading', { name: '课堂记录', exact: true }).waitFor();
  assert.equal(await page.locator('#app').evaluate(node => node.inert), true, 'tool dialog isolates underlying classroom input');
  assert.equal(await page.locator('#classmemo-tools').evaluate(node => node.shadowRoot !== null), true);
  const destinations = [['待办与跟进', '待办与跟进'], ['照片识题与校对', '习题库'], ['试卷导出', '试卷工坊'], ['课程记录', '课程与进度'], ['测评记录', '测评与学情'], ['学生观察', selected.className], ['课堂管理', selected.className], ['今日待办', '今日工作台'], ['模型与同步', '设置'], ['课堂记录', '课堂记录']];
  for (const [label, heading] of destinations) {
    await page.locator('.classmemo-tools-nav').getByRole('button', { name: label, exact: true }).click();
    await page.getByRole('heading', { name: heading, exact: true }).waitFor();
  }
  console.log('E2E: all ten existing ClassMemo tools remain reachable through the isolated panel');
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

  await page.getByRole('button', { name: '照片识题与校对', exact: true }).click();
  await page.getByRole('button', { name: '手动录题', exact: true }).click();
  await page.getByLabel('题干', { exact: true }).fill('计算 $2+3$，并写出过程。');
  await page.getByLabel('参考答案', { exact: true }).fill('5，验收答案仅教师卷可见。');
  await page.getByRole('button', { name: '保存题目', exact: true }).click();
  await page.locator('.modal-backdrop [role="dialog"]').waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: '试卷导出', exact: true }).click();
  await page.getByRole('button', { name: '新建试卷', exact: true }).click();
  await page.getByLabel('试卷名称', { exact: true }).fill('端到端分数练习');
  await page.getByRole('button', { name: '添加题目', exact: true }).click();
  await page.getByRole('button', { name: '选入题目：计算 $2+3$，并写出过程。', exact: true }).click();
  await page.getByRole('button', { name: '完成选题', exact: true }).click();
  await page.getByLabel('第 1 题分值', { exact: true }).fill('10');
  await page.getByRole('button', { name: '保存试卷', exact: true }).click();
  await page.locator('.modal-backdrop [role="dialog"]').waitFor({ state: 'hidden' });
  const paper = (await api('entity.list', { kind: 'paper', query: '端到端分数练习' })).items[0];
  assert.equal(paper.data.items[0].question.answer, '5，验收答案仅教师卷可见。');
  const pdfPath = join(artifacts, 'student-paper.pdf');
  console.log('E2E: paper saved, generating actual PDF');
  await application.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }); }, pdfPath);
  const pdfResult = await page.evaluate(id => window.classmemo.exportPaper(id, 'pdf', false), paper.id);
  assert.equal(pdfResult.cancelled, false); assert.equal((await readFile(pdfPath)).subarray(0, 5).toString(), '%PDF-');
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
  await page.getByRole('button', { name: '返回课堂', exact: true }).click();
  await page.locator('#app .nav a[data-page="class"]').click();
  const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
  const imported = await page.evaluate(dataUrl => window.classmemo.importImage(dataUrl, '教学附图.png'), image);
  assert.equal(await page.evaluate(id => window.classmemo.readAttachmentDataUrl(id), imported.id), image);
  await assert.rejects(page.evaluate(() => window.classmemo.importImage('data:image/svg+xml;base64,PHN2Zy8+')), /支持|图片/);
  const nativePdf = join(artifacts, 'workstation-document.pdf');
  await application.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }); }, nativePdf);
  const nativeResult = await page.evaluate(() => window.classmemo.printDocument({ html: '<html><head><title>工作台打印验收</title></head><body><h1>课堂文档</h1><p>原工作台已连接原生打印。</p><script>document.body.innerHTML="UNSAFE"</script></body></html>', title: '工作台打印验收', format: 'pdf' }));
  assert.equal(nativeResult.cancelled, false);
  assert.equal((await readFile(nativePdf)).subarray(0, 5).toString(), '%PDF-');
  await flush();
  assert.deepEqual(errors, [], 'no unhandled renderer errors');
  console.log(JSON.stringify({ passed: true, checks: ['real production Electron + Rust + SQLite', 'blank onboarding and explicit 134-student demo', 'original student/teacher views', 'hover student profile', 'attendance and seating persisted after reload', 'all thirteen original pages', 'original AI chat → native task → configured model', 'all ten supplementary tools', 'raw record → AI draft → teacher confirmation → linked student event/todo', 'question → paper snapshot → actual PDF', 'PDF rasterization and recognition', 'managed native image IPC', 'isolated original document PDF', 'native backup excludes credentials'], artifacts }, null, 2));
} catch (error) {
  console.error(error);
  if (page) {
    await screenshot('desktop-failure.png').catch(() => {});
    console.error(await page.locator('[role="alert"], .toast.error').allTextContents().catch(() => []));
  }
  throw error;
} finally {
  // A failed editor assertion can leave an intentionally unsaved form open.
  // Do not let the OS confirmation dialog block test cleanup.
  if (application) {
    const child = application.process();
    const exited = child.exitCode === null && child.signalCode === null ? once(child, 'exit') : Promise.resolve();
    await application.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await exited;
  }
  if (displayServer && displayServer.exitCode === null) await new Promise(resolveStopped => { displayServer.once('exit', resolveStopped); displayServer.kill(); });
  service?.close();
  await rm(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
