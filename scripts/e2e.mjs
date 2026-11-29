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
      if (prompt.includes('observations')) result = { observations: [{ candidateName: '小禾', studentId: fixtureStudentId, summary: '主动解释分数比较的方法', tags: ['课堂参与'], sentiment: 'positive', todos: ['下次课跟进应用题思路'] }] };
      else {
        if (prompt.includes('data:image/png;base64,')) visionRequests++;
        result = { questions: [{ stem: '计算 $2+3$。', type: 'short', answer: '5', knowledgePoints: ['加法'], difficulty: 'easy' }] };
      }
      return response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) } }] }));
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
  await page.getByRole('heading', { name: '今日工作台', exact: true }).waitFor();
  await page.getByText('建立我的班级', { exact: true }).waitFor();
  const api = (method, params = {}) => page.evaluate(({ method, params }) => window.classmemo.request(method, params), { method, params });
  const initial = await api('workspace.summary');
  assert.equal(initial.counts.class, 0, 'fresh installation must not contain demo data');
  assert.equal(await page.evaluate(() => typeof window.require), 'undefined', 'renderer has no Node integration');
  await assert.rejects(api('internal.attachmentPath', { id: 'any' }), /原生|操作/);
  await screenshot('desktop-empty.png');
  await page.getByRole('button', { name: '体验示例工作空间' }).click();
  await page.getByRole('button', { name: '添加示例数据', exact: true }).click();
  await page.getByRole('button', { name: '开始课堂录音', exact: true }).waitFor();
  assert.equal((await api('entity.list', { kind: 'class' })).total, 1);
  await page.evaluate(() => { window.scrollTo(0, 0); document.documentElement.scrollTop = 0; document.body.scrollTop = 0; });
  await screenshot('desktop-today.png');
  for (const label of ['我的教室', '班级与学生', '课堂记录', '习题库', '试卷工坊', '课程与进度', '测评与学情', '待办与跟进', '设置']) {
    await page.getByRole('button', { name: label, exact: true }).first().click();
    await page.getByRole('heading', { name: label, exact: true }).waitFor();
    assert.equal(await page.getByText('工作台暂时遇到了问题', { exact: true }).count(), 0);
  }
  await page.getByRole('button', { name: '课堂记录', exact: true }).click();
  await page.getByRole('button', { name: '打开记录：课堂观察（演示）', exact: true }).waitFor();
  console.log('E2E: all ten desktop pages loaded with real local data');
  await screenshot('desktop-records.png');
  const students = await api('entity.list', { kind: 'student' }); fixtureStudentId = students.items[0].id;
  await api('providers.save', { profile: { id: 'local-protocol-fixture', name: '本地协议验收服务', location: 'local', protocol: 'openai-compatible', capabilities: ['text', 'vision'], defaults: ['text', 'vision'], enabled: true, baseUrl: `http://127.0.0.1:${service.address().port}/v1`, model: 'protocol-fixture' } });
  await page.getByRole('button', { name: '新建文字记录', exact: true }).click();
  await page.getByLabel('记录标题', { exact: true }).fill('端到端课堂观察');
  await page.getByLabel('记录内容', { exact: true }).fill('小禾今天主动解释了分数比较的方法，下次课跟进应用题思路。');
  await page.getByRole('button', { name: 'AI 整理', exact: true }).click();
  console.log('E2E: awaiting structured observation draft');
  await page.getByLabel('观察内容 1', { exact: true }).waitFor();
  assert.equal((await api('entity.list', { kind: 'event' })).total, 1, 'AI draft is not archived automatically');
  await page.getByLabel('观察内容 1', { exact: true }).fill('教师校对：主动解释分数比较的方法');
  await page.getByRole('button', { name: '确认归档', exact: true }).click();
  await page.getByText('这条记录已经确认归档。', { exact: false }).waitFor();
  const records = await api('entity.list', { kind: 'record', query: '端到端课堂观察' });
  assert.equal(records.items[0].data.status, 'confirmed');
  assert.equal(records.items[0].data.text, '小禾今天主动解释了分数比较的方法，下次课跟进应用题思路。');
  assert.equal((await api('entity.list', { kind: 'event', query: '教师校对' })).total, 1);
  assert.equal((await api('entity.list', { kind: 'event', query: '教师校对', studentId: fixtureStudentId })).total, 1, 'unique original alias is linked to the actual student');
  assert.equal((await api('entity.list', { kind: 'todo', query: '下次课跟进' })).total, 1);
  await page.getByRole('button', { name: '关闭', exact: true }).click();
  console.log('E2E: teacher confirmation preserved raw text and linked student events/todos');

  await page.getByRole('button', { name: '习题库', exact: true }).click();
  await page.getByRole('button', { name: '手动录题', exact: true }).click();
  await page.getByLabel('题干', { exact: true }).fill('计算 $2+3$，并写出过程。');
  await page.getByLabel('参考答案', { exact: true }).fill('5，验收答案仅教师卷可见。');
  await page.getByRole('button', { name: '保存题目', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: '试卷工坊', exact: true }).click();
  await page.getByRole('button', { name: '新建试卷', exact: true }).click();
  await page.getByLabel('试卷名称', { exact: true }).fill('端到端分数练习');
  await page.getByRole('button', { name: '添加题目', exact: true }).click();
  await page.getByRole('button', { name: '选入题目：计算 $2+3$，并写出过程。', exact: true }).click();
  await page.getByRole('button', { name: '完成选题', exact: true }).click();
  await page.getByLabel('第 1 题分值', { exact: true }).fill('10');
  await page.getByRole('button', { name: '保存试卷', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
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
  assert.deepEqual(errors, [], 'no unhandled renderer errors');
  console.log(JSON.stringify({ passed: true, checks: ['real Electron + Rust + SQLite', 'fresh workspace', 'sandbox IPC boundary', 'explicit demo', 'all ten pages', 'raw record → AI draft → teacher confirmation → student event/todo', 'question → paper snapshot → actual PDF', 'PDF image recognition in worker thread', 'hash-named text document extraction', 'native backup chooser'], artifacts }, null, 2));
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
