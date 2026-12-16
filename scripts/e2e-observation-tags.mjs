// Exercise the local native worker and the same ShadowRoot teachers use for notes.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';

const root = resolve(import.meta.dirname, '..');
const profile = await mkdtemp(join(tmpdir(), 'classmemo-observation-tags-'));
const evidence = join(root, '.superpowers/evidence/selects');
await mkdir(evidence, { recursive: true });
let application, displayServer, page;
try {
  ({ application, displayServer } = await launchDesktop(root, profile));
  page = await application.firstWindow();
  page.setDefaultTimeout(10000);
  await page.locator('[data-act="w-mode"][data-m="demo"]').click();
  await page.locator('[data-act="w-go"]').click();
  await page.locator('#stage .scene-svg').waitFor();
  await page.evaluate(() => window.classmemoWorkbench.flush());
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1024, 840));
  await page.locator('#app [data-act="cm-records"]').click();
  await page.getByRole('button', { name: '新建文字记录', exact: true }).click();
  let editor = page.getByRole('dialog', { name: '新建文字记录' });
  await editor.getByLabel('记录标题', {exact:true}).fill('标签归档验收');
  await editor.getByLabel('记录内容', {exact:true}).fill('同学主动说明了计算过程。');
  await editor.getByRole('button', {name:'手动添加观察'}).click();
  const student = editor.getByRole('combobox', {name:'关联学生 1', exact:true});
  await student.locator('option').nth(1).waitFor({state:'attached'});
  const studentId = await student.locator('option').nth(1).getAttribute('value');
  await student.selectOption(studentId);
  await editor.getByLabel('观察内容 1').fill('说明计算过程');
  const topics = editor.getByRole('group', {name:'观察标签 1'});
  await topics.getByRole('button', {name:'知识掌握'}).click();
  await topics.getByRole('button', {name:'作业'}).click();
  await topics.getByRole('button', {name:'作业'}).click();
  await topics.getByLabel('补充标签 1').fill('演算习惯');
  assert.equal(await topics.getByRole('button', {name:'知识掌握'}).getAttribute('aria-pressed'), 'true');
  await page.screenshot({path:join(evidence,'observation-confirm-1024.png'),scale:'css',animations:'disabled'});
  await editor.getByRole('button', {name:'保存记录',exact:true}).click();
  await editor.waitFor({state:'hidden'});
  await page.locator('#app .nav [data-act="cm-today"]').click();
  const pendingRecord = page.getByRole('button', {name:'标签归档验收',exact:true});
  await pendingRecord.waitFor();
  await page.getByRole('button',{name:'查看全部',exact:true}).click();
  await page.getByRole('tab',{name:'待确认',exact:true,selected:true}).waitFor();
  const pendingCard = page.locator('.record-card').filter({hasText:'标签归档验收'});
  await pendingCard.getByText('待确认',{exact:true}).waitFor();
  await pendingCard.getByRole('button',{name:'打开记录：标签归档验收'}).click();
  editor = page.getByRole('dialog',{name:'记录详情'});
  assert.equal(await editor.getByLabel('观察内容 1').inputValue(),'说明计算过程');
  await editor.getByRole('button', {name:'确认归档'}).click();
  const archived = editor.getByRole('region', {name:'已归档观察'});
  await archived.getByText('演算习惯', {exact:true}).waitFor();
  await archived.getByText('知识掌握', {exact:true}).waitFor();
  const saved = await page.evaluate(studentId => window.classmemo.request('entity.list', {
    kind:'event', studentId, filters:{observationTag:'演算习惯'},
  }), studentId);
  assert.equal(saved.total, 1);
  assert.deepEqual(saved.items[0].data.tags, ['知识掌握','演算习惯']);
  await editor.getByRole('button', {name:'关闭',exact:true}).last().click();
  await pendingCard.waitFor({state:'hidden'});
  await page.getByRole('tab',{name:'已归档',exact:true}).click();
  const filter = page.getByLabel('观察标签', {exact:true});
  await filter.fill('不存在的完整标签');
  await page.getByText('没有找到相关记录', {exact:true}).waitFor();
  await filter.fill('演算习惯');
  const recordLink = page.getByRole('button', {name:'打开记录：标签归档验收'});
  await recordLink.waitFor();
  await recordLink.click();
  await page.getByRole('region', {name:'已归档观察'}).getByText('演算习惯').waitFor();
  await page.getByRole('dialog', {name:'记录详情'}).getByRole('button',{name:'关闭',exact:true}).last().click();
  await page.locator('#app .side [data-act="go"][data-page="students"]').click();
  const rosterStudent = await page.evaluate(async id => {
    const s = await window.classmemo.request('entity.get', {id});
    return {id:s.data.upstream?.value?.id || s.data.upstream?.key || id, name:s.data.name};
  }, studentId);
  // A record without an associated class can refer to a student outside the roster's initial class.
  await page.locator('#stuQ').fill(rosterStudent.name);
  await page.locator(`tr[data-act="open-stu"][data-sid="${rosterStudent.id}"]`).first().click();
  await page.getByRole('button', {name:'成长与观察'}).click();
  const studentProfile = page.locator('#drawerHost .drawer');
  await studentProfile.getByRole('region', {name:'成长时间线'}).waitFor();
  assert.equal(await page.getByRole('dialog', {name:/学生档案/}).count(), 1);
  await studentProfile.getByText('同学主动说明了计算过程。', {exact:true}).waitFor();
  const eventRow = studentProfile.locator('.timeline-item').filter({hasText:'说明计算过程'});
  await eventRow.getByRole('button',{name:'添加跟进'}).click();
  const followup = page.getByRole('dialog',{name:'添加待办'});
  await followup.getByLabel('跟进内容').fill('复核课后演算过程');
  await followup.getByRole('button',{name:'保存待办'}).click();
  const todoRow = studentProfile.locator('.timeline-item').filter({hasText:'复核课后演算过程'});
  await todoRow.getByRole('button',{name:'完成待办'}).click();
  await todoRow.getByText('已完成',{exact:true}).waitFor();
  const linked = await page.evaluate(studentId => window.classmemo.request('entity.list', {
    kind:'todo', studentId, query:'复核课后演算过程',
  }), studentId);
  assert.equal(linked.items[0].data.eventId, saved.items[0].id);
  assert.equal(linked.items[0].data.done, true);
  await studentProfile.getByRole('button', {name:'按标签筛选：演算习惯'}).click();
  assert.equal(await studentProfile.getByLabel('观察标签', {exact:true}).inputValue(), '演算习惯');
  await studentProfile.getByText('标签匹配观察').waitFor();
  await studentProfile.getByText('说明计算过程', {exact:true}).waitFor();
  await studentProfile.getByLabel('观察标签', {exact:true}).fill('没有这个主题');
  await studentProfile.getByText('没有匹配标签的观察').waitFor();
  console.log('Verified teacher confirmation, archive readback, and record and student filters in Electron and SQLite.');
} catch (error) {
  await page?.screenshot({path:join(evidence,'observation-failure.png'),scale:'css'}).catch(()=>{});
  throw error;
} finally {
  await closeDesktop(application,displayServer);
  await rm(profile,{recursive:true,force:true});
}
