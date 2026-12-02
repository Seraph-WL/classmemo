// Seed conflicts only in this disposable SQLite database. Resolution goes through the actual UI and worker.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { closeDesktop, launchDesktop } from './fixtures/desktop-session.mjs';

const root = resolve(import.meta.dirname, '..');
const directory = await mkdtemp(join(tmpdir(), 'classmemo-compare-'));
let application, displayServer;
try {
  ({ application, displayServer } = await launchDesktop(root, directory));
  const page = await application.firstWindow();
  page.setDefaultTimeout(6500);
  await page.locator('[data-m=demo]').click();
  await page.locator('[data-act=w-go]').click();
  await page.locator('#stage .scene-svg').waitFor();
  await page.evaluate(() => window.classmemoWorkbench.flush());
  const call = (method, params) => page.evaluate(([m,p]) => window.classmemo.request(m,p),[method,params]);
  const button = (el, name) => el.getByRole('button',{name,exact:true});
  const local = await call('entity.put',{kind:'todo',data:{content:'同步前的待办',done:false}});
  const remote = {...local, changeId:randomUUID(),deviceId:'qa-peer',data:{...local.data,content:'对方修改的待办'}};
  const db = new DatabaseSync(join(directory,'classmemo.sqlite'));
  try {
    db.prepare('INSERT INTO conflicts VALUES (?,?,?,?,?,?)').run(randomUUID(),local.id,JSON.stringify(local),JSON.stringify(remote),remote.changeId,new Date().toISOString());
  } finally { db.close(); }
  await page.locator('#app .side [data-page=settings]').first().click();
  await page.locator('[data-act=set-sec][data-s=sync]').click();
  const open = button(page,'比较与处理');
  await open.click();
  const editor = page.getByRole('dialog',{name:'比较冲突版本'});
  await button(editor,'手动合并（高级）').click();
  const field = editor.getByLabel('合并后的数据 JSON');
  await field.fill('{');
  await button(editor,'保存合并版本').click();
  await editor.getByRole('alert').filter({hasText:'JSON'}).waitFor();
  const merged = JSON.stringify({content:'已经合并的待办',done:false});
  await field.fill(merged);
  await button(editor,'收起手动合并').click();
  await button(editor,'稍后处理').click();
  const discard = page.getByRole('dialog',{name:'放弃未保存的修改？'});
  await button(discard,'继续编辑').click();
  await button(editor,'使用其他设备版本').click();
  await button(page.getByRole('dialog',{name:'放弃手动合并的修改？'}),'继续编辑').click();
  await button(editor,'手动合并（高级）').click();
  assert.equal(await field.inputValue(),merged);
  await call('entity.put',{kind:'todo',id:local.id,expectedRevision:local.revision,data:{...local.data,content:'比较期间的新修改'}});
  await button(editor,'保存合并版本').click();
  await editor.getByRole('alert').filter({hasText:'重新打开比较'}).waitFor();
  assert.equal((await call('entity.get',{id:local.id})).data.content,'比较期间的新修改');
  await button(editor,'稍后处理').click();
  await button(discard,'放弃修改').click();
  await page.getByText('待办 · 比较期间的新修改',{exact:true}).waitFor();
  await open.click();
  await editor.getByText(/比较期间的新修改/).waitFor();
  await button(editor,'手动合并（高级）').click();
  await field.fill(merged);
  await button(editor,'保存合并版本').click();
  await editor.waitFor({state:'hidden'});
  assert.equal((await call('entity.get',{id:local.id})).data.content,'已经合并的待办');
  assert.deepEqual(await call('sync.conflicts',{}),[]);
  console.log('PASS merge draft across collapse, explicit replacement choice, concurrent local edit, re-open and commit.');
} finally {
  await closeDesktop(application,displayServer);
  await rm(directory,{recursive:true,force:true});
}
