import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';

const root = resolve(import.meta.dirname, '..');
const workspace = await mkdtemp(join(tmpdir(), 'classmemo-record-photos-'));
const source = join(workspace, '从手机拷来的照片');
const first = join(source, '纸质点名册.png');
const copy = join(source, '另一份点名册.png');
const second = join(source, '作业登记表.png');
let application, displayServer, page;
async function launch() {
  ({ application, displayServer } = await launchDesktop(root, workspace));
  page = await application.firstWindow();
  page.setDefaultTimeout(15_000);
}
async function choose(paths) {
  await application.evaluate(({ dialog }, paths) => {
    dialog.showOpenDialog = async () => ({ canceled: !paths.length, filePaths: paths });
  }, paths);
  await page.getByRole('button', { name: '导入照片', exact: true }).click();
  await page.getByRole('button', { name: '导入照片', exact: true, disabled: false }).waitFor();
}
const call = (method, params) => page.evaluate(([method, params]) => window.classmemo.request(method, params), [method, params]);
const photos = async () => (await call('entity.list', {kind: 'record', limit: 500})).items.filter(row => row.data.attachmentKind === 'photo');
try {
  await launch();
  await page.locator('[data-act="w-mode"][data-m="demo"]').click();
  await page.locator('[data-act="w-go"]').click();
  await page.locator('#stage .scene-svg').waitFor();
  await page.evaluate(() => window.classmemoWorkbench.flush());
  await page.locator('#app [data-act="cm-records"]').click();
  const classFilter = page.getByRole('combobox', {name:'筛选班级'});
  const classId = await classFilter.locator('option').nth(1).getAttribute('value');
  assert.ok(classId);
  await classFilter.selectOption(classId);
  const inputs = await page.evaluate(() => ['red', 'blue'].map(color => {
    const canvas = document.createElement('canvas');
    canvas.width = 3;
    canvas.height = 2;
    const context = canvas.getContext('2d');
    context.fillStyle = color;
    context.fillRect(0, 0, 3, 2);
    return canvas.toDataURL().split(',')[1];
  }));
  const originals = inputs.map(base64 => Buffer.from(base64, 'base64'));
  await mkdir(source);
  await writeFile(first, originals[0]);
  await copyFile(first, copy);
  await writeFile(second, '损坏的照片');
  const baseline = (await photos()).length;
  await choose([]);
  assert.equal((await photos()).length, baseline);
  await choose([first, copy, second]);
  const result = page.getByRole('dialog', { name: '照片导入结果' });
  await result.getByText('1 张已保存，1 张已保存过，1 张未导入').waitFor();
  await result.getByText(/作业登记表.png.*无法识别/).waitFor();
  assert.equal((await photos()).length, baseline + 1);
  await writeFile(second, originals[1]);
  await result.getByRole('button', { name: '重试未导入的照片' }).click();
  await result.waitFor({ state: 'detached' });
  const rows = (await photos()).filter(row => [basename(first), basename(second)].includes(row.data.title));
  assert.equal(rows.length, 2);
  for (const [i, path] of [first, second].entries()) {
    const record = rows.find(row => row.data.title === basename(path));
    assert.equal(record.data.source, 'import');
    assert.equal(record.data.status, 'draft');
    assert.equal(record.data.classId, classId);
    assert.equal(record.data.text, '');
    const [file] = await call('attachments.list', {ids:[record.data.attachmentId]});
    const hash = createHash('sha256').update(originals[i]).digest('hex');
    assert.equal(file.sha256, hash);
    assert.deepEqual(await readFile(join(workspace, 'attachments', hash)), originals[i]);
  }
  assert.equal((await call('sync.status')).enabled, false);
  assert.equal((await call('tasks.list')).length, 0);
  await closeDesktop(application, displayServer);
  application = undefined;
  await rm(source, {recursive: true});
  await launch();
  await page.locator('#app [data-act="cm-records"]').click();
  const row = page.locator('.record-card').filter({hasText:basename(first)});
  await row.getByText(/照片记录/).waitFor();
  await row.getByRole('button', {name:'打开记录：' + basename(first), exact:true}).click();
  const editor = page.getByRole('dialog', {name:'记录详情'});
  const image = editor.getByRole('img', {name:basename(first)});
  await image.waitFor();
  assert.equal(await image.evaluate(async element => { await element.decode(); return element.naturalWidth; }), 3);
  assert.equal(await editor.getByRole('button', {name:'转写原始录音'}).count(), 0);
  console.log('Verified offline photo picker cancellation, partial failure, retry, duplicate handling, byte-exact originals and cold restart after removing the source. No processing or sync was started.');
} finally {
  await closeDesktop(application, displayServer);
  await rm(workspace, {recursive:true, force:true});
}
