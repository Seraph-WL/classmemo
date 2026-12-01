import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { closeDesktop, launchDesktop } from './fixtures/desktop-session.mjs';

const root = resolve(import.meta.dirname, '..');
const profile = await mkdtemp(join(tmpdir(), 'classmemo-quick-note-'));
const text = '课间观察：学生用两种方法解释了分数。';
let application, displayServer, page;
async function launch() {
  ({ application, displayServer } = await launchDesktop(root, profile));
  page = await application.firstWindow();
  page.setDefaultTimeout(10000);
}
async function openNote(trigger = () => page.evaluate(() => window.classmemo.openQuickNote())) {
  const [note] = await Promise.all([application.waitForEvent('window'), trigger()]);
  await note.locator('#note-text').waitFor();
  assert.equal(await note.evaluate(() => typeof window.classmemo), 'undefined');
  return note;
}
try {
  await launch();
  await page.locator('[data-act="w-mode"][data-m="demo"]').click();
  await page.locator('[data-act="w-go"]').click();
  await page.locator('#stage .scene-svg').waitFor();
  await page.evaluate(() => window.classmemoWorkbench.flush());
  await page.locator('#app .nav [data-act="cm-today"]').click();
  let note = await openNote(() => page.getByRole('button', { name:'随手记', exact:true }).click());
  await note.locator('#note-text').fill(text);
  await note.locator('#note-text').dispatchEvent('keydown', { key:'Enter', metaKey:true, isComposing:true });
  assert.equal(await note.locator('#note-text').inputValue(), text);
  await Promise.all([note.waitForEvent('close'), note.keyboard.down('Escape').catch(error => {
    if (!note.isClosed()) throw error;
  })]);
  await closeDesktop(application, displayServer);
  await launch();
  await page.locator('#app .nav [data-act="cm-records"]').click();
  await page.getByRole('button', {name:'新建文字记录', exact:true}).click();
  const form = page.getByRole('dialog', {name:'新建文字记录'});
  const unfinished = form.getByLabel('记录内容', {exact:true});
  await unfinished.fill('主窗口中尚未保存的评语');
  note = await openNote();
  assert.equal(await note.locator('#note-text').inputValue(), text);
  const before = application.windows().length;
  await page.evaluate(() => window.classmemo.openQuickNote());
  assert.equal(application.windows().length, before);
  await Promise.all([note.waitForEvent('close'), note.locator('#note-text').press(process.platform === 'darwin' ? 'Meta+Enter' : 'Control+Enter')]);
  assert.equal(await unfinished.inputValue(), '主窗口中尚未保存的评语');
  const saved = await page.evaluate(query => window.classmemo.request('entity.list', {kind:'record', query}), text);
  assert.equal(saved.total, 1);
  assert.equal(saved.items[0].data.status, 'draft');
  assert.equal(saved.items[0].data.title, text);
  assert.ok(!saved.items[0].data.classId && !saved.items[0].data.studentId);
  // Finish the separate editor before testing ordinary sidebar navigation.
  await form.getByLabel('记录标题', {exact:true}).fill('表单编辑保留');
  await form.getByRole('button', {name:'保存记录', exact:true}).click();
  await form.waitFor({state:'hidden'});
  await page.locator('#app .nav [data-act="cm-today"]').click();
  await page.getByRole('button', {name:'查看全部草稿', exact:true}).click();
  await page.getByRole('tab', {name:'草稿', selected:true, exact:true}).waitFor();
  const filter = page.getByRole('combobox', {name:'筛选班级'});
  assert.equal(await filter.inputValue(), '');
  const card = page.getByRole('button', {name:'打开记录：' + text, exact:true});
  await card.waitFor();
  await filter.selectOption({index:1});
  await card.waitFor({state:'hidden'});
  await page.locator('#app .nav [data-act="cm-today"]').click();
  await page.locator('#app .nav [data-act="cm-records"]').click();
  await card.waitFor();
  assert.equal(await filter.inputValue(), '');
  note = await openNote();
  assert.equal(await note.locator('#note-text').inputValue(), '');
  console.log('Verified quick capture, restored unsaved text, independent editing and cross-class retrieval in the desktop app.');
} finally {
  await closeDesktop(application, displayServer);
  await rm(profile, {recursive:true, force:true});
}
