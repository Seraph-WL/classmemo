import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';
import { openPage, openSettings } from './fixtures/workstation-navigation.mjs';

const root = resolve(import.meta.dirname, '..');
const data = await mkdtemp(join(tmpdir(), 'classmemo-ai-privacy-'));
const requests = [];
const provider = createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  requests.push(raw);
  const { originalRecord, classRosterForReference } = JSON.parse(JSON.parse(raw).messages[1].content);
  const [alias, peer] = originalRecord.split('讲解')[0].split('给');
  const other = classRosterForReference.find(s => !originalRecord.includes(s.name) && !s.aliases?.includes(alias));
  // Returning a claimed ID or a name found only in the roster must not link a student.
  const content = JSON.stringify({ observations: [
    { candidateName: alias, studentId: 'model-invented', summary: alias + '帮助' + peer, todos: ['跟进' + alias] },
    { candidateName: other.name, studentId: 'model-invented', summary: '待教师核对', todos: [] },
  ] });
  response.setHeader('Content-Type', 'application/json');
  response.end(JSON.stringify({ choices: [{ message: { content } }] }));
});

let application, displayServer;
try {
  await new Promise(done => provider.listen(0, '127.0.0.1', done));
  ({ application, displayServer } = await launchDesktop(root, data));
  const page = await application.firstWindow();
  page.setDefaultTimeout(12_000);
  const rpc = (method, params) => page.evaluate(({ method, params }) => window.classmemo.request(method, params), { method, params });
  const flush = () => page.evaluate(() => window.classmemoWorkbench.flush());
  const button = name => page.getByRole('button', { name, exact: true });
  await page.locator('[data-act="w-mode"][data-m="demo"]').click();
  await page.locator('[data-act="w-go"]').click();
  await page.locator('#stage .scene-svg').waitFor();
  await flush();

  await openSettings(page, 'ai');
  const scenes = ['录音转文字', '拍照识题与批改', '评语与教案生成'];
  for (const name of scenes) {
    const card = page.getByRole('region', { name, exact: true });
    await card.getByRole('button', { name: '本机离线' }).waitFor();
    await card.getByRole('button', { name: '云端 API' }).click();
    const dialog = page.getByRole('dialog', { name });
    await dialog.getByRole('button', { name: '保存并设为默认' }).click();
    await dialog.getByText('请填写所选服务商的 API Key。').waitFor();
    await dialog.getByRole('button', { name: '关闭', exact: true }).last().click();
    await dialog.waitFor({ state: 'detached' });
  }
  const mask = page.locator('#setBody [data-chg="ai-mask"]');
  const showMask = () => page.locator('#setBody .cm-ai-preferences summary').click();
  assert(await mask.isChecked());
  await showMask();
  await mask.uncheck();
  await flush();
  await openSettings(page, 'profile');
  await openSettings(page, 'ai');
  assert(!(await mask.isChecked()));
  await showMask();
  await mask.check();
  await flush();
  await openPage(page, 'class');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('#stage .scene-svg').waitFor();
  await openSettings(page, 'ai');
  assert(await mask.isChecked());
  for (const name of scenes) await page.getByRole('region', { name, exact: true }).waitFor();

  const roster = await page.evaluate(() => window.curCls().students.map(({ id, name }) => ({ id, name })));
  const [student, peer] = roster;
  const row = await rpc('entity.get', { id: student.id });
  const alias = '小星同学';
  await rpc('entity.put', { id: row.id, kind: 'student', expectedRevision: row.revision, data: { ...row.data, aliases: [alias] } });
  await page.evaluate(prompt => window.copyPromptModal(prompt), alias + '向' + peer.name + '提问');
  const prompt = await page.evaluate(() => window.UI.modalCtx.text);
  assert.match(prompt, /^【CM[^】]+】向【CM[^】]+】提问$/);
  await page.keyboard.press('Escape');
  await rpc('providers.save', { profile: { id: 'privacy-fixture', name: '脱敏验收', enabled: true, location: 'local',
    protocol: 'openai-compatible', capabilities: ['text'], defaults: ['text'], model: 'privacy',
    baseUrl: 'http://127.0.0.1:' + provider.address().port + '/v1' } });
  await page.evaluate(() => window.classmemoWorkbench.refresh());
  await openPage(page, 'records');
  await button('新建文字记录').click();
  await page.getByLabel('关联班级', { exact: true }).selectOption(row.data.classIds[0]);
  const original = alias + '给' + peer.name + '讲解应用题。';
  await page.getByLabel('记录内容', { exact: true }).fill(original);
  const events = await rpc('entity.list', { kind: 'event' });
  await button('AI 整理').click();
  await page.getByLabel('观察内容 1', { exact: true }).waitFor();
  assert.equal(requests.length, 1);
  const raw = requests[0];
  assert(![alias, ...roster.map(s => s.name)].some(name => raw.includes(name)));
  const { originalRecord, classRosterForReference } = JSON.parse(JSON.parse(raw).messages[1].content);
  const code = /^【CM[a-f0-9]{8}-\d+】$/;
  assert.equal(classRosterForReference.length, roster.length);
  for (const s of classRosterForReference) {
    assert.match(s.name, code);
    for (const a of s.aliases || []) assert.match(a, code);
  }
  const [sentAlias, sentPeer] = originalRecord.split('讲解')[0].split('给');
  assert(classRosterForReference.some(s => s.aliases?.includes(sentAlias)));
  assert(classRosterForReference.some(s => s.name === sentPeer));
  assert.equal(await page.getByLabel('候选姓名 1').inputValue(), alias);
  assert.equal(await page.getByLabel('观察内容 1').inputValue(), alias + '帮助' + peer.name);
  assert.equal((await rpc('entity.list', { kind:'event' })).total, events.total);
  await button('确认归档').click();
  await page.getByText('这条记录已经确认归档。', { exact: false }).waitFor();
  const linked = await rpc('entity.list', { kind: 'event', query: alias, studentId: student.id });
  assert.equal(linked.total, 1);
  const unlinked = await rpc('entity.list', { kind: 'event', query: '待教师核对' });
  assert.equal(unlinked.total, 1);
  assert(!unlinked.items[0].data.studentId);
  assert.equal((await rpc('entity.list', { kind: 'todo', query: '跟进' + alias, studentId: student.id })).total, 1);
  assert.equal((await rpc('entity.list', { kind: 'record', query: alias })).items[0].data.text, original);
  console.log('Verified AI scene setup, privacy persistence, masked roster and raw text, local alias restoration and teacher-confirmed links.');
} finally {
  await closeDesktop(application, displayServer);
  provider.close();
  await rm(data, { recursive: true, force: true });
}
