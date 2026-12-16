import { openPage, openSettings } from './fixtures/workstation-navigation.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';

const data = await mkdtemp(join(tmpdir(), 'classmemo-product-'));
const {application, displayServer} = await launchDesktop(resolve(import.meta.dirname, '..'), data);
try {
  const page = await application.firstWindow();
  await page.locator('[data-m=demo]').click();
  await page.locator('[data-act=w-go]').click();
  await page.locator('#stage .scene-svg').waitFor();
  const notice = page.locator('.side-foot .cm-sidebar-update');
  const update = version => application.evaluate(({BrowserWindow}, v) => {
    BrowserWindow.getAllWindows()[0].webContents.send('classmemo:event', {type:'desktop.update-version', version:v});
  }, version);
  await update('9.8.7');
  await notice.waitFor();
  const today = page.getByRole('link', {name:'今日工作台', exact:true});
  await today.click();
  await page.getByRole('heading',{name:'今日工作台',exact:true}).waitFor();
  assert.equal(await page.getByText('明天再说', {exact:true}).count(),0);
  assert.equal(await page.getByRole('button',{name:/9\.8\.7/}).count(),1);
  const sidebar = page.locator('#cm-workstation-sidebar');
  const toggle = sidebar.locator('.cm-sidebar-toggle');
  await toggle.click();
  assert.equal(await sidebar.getAttribute('data-compact'),'true');
  assert.equal(await notice.locator('span').isVisible(),false);
  await page.getByRole('button',{name:'查看 ClassMemo 9.8.7 更新'}).click();
  await page.locator('#setBody [data-desktop-settings="update"]').waitFor();
  await update('');
  await notice.waitFor({state:'detached'});
  await openSettings(page, 'about');
  await page.getByRole('heading',{name:'ClassMemo',exact:true}).waitFor();
  await page.getByText('记录课堂观察，整理教学资料，跟进每个学生。').waitFor();
  const feedback = application.evaluate(({shell}) => {
    return new Promise(resolve => { shell.openExternal = async url => { resolve(url); }; });
  });
  await page.getByRole('button',{name:'反馈问题',exact:true}).click();
  assert.equal(await feedback,'https://github.com/Seraph-WL/classmemo/issues');
  await page.getByRole('button',{name:'软件更新',exact:true}).click();
  await page.locator('#setBody [data-desktop-settings="update"]').waitFor();
  console.log('PASS update only in the sidebar, compact keyboard-accessible action, cleared notice, about and feedback');

  const search = async text => {
    await sidebar.getByRole('button', {name:'搜索工作空间'}).click();
    const field = page.getByRole('combobox', {name:'搜索工作空间'});
    await field.fill(text);
    await field.press('Enter');
  };
  // Before the debounced lookup resolves, a partial command and a stored record can both match.
  const task = await page.evaluate(async () => {
    await window.classmemo.request('entity.put', {kind:'record', data:{title:'记录用例 · 教学反思', source:'text', status:'draft', text:'让每组说明理由'}});
    return window.classmemo.request('entity.put', {kind:'todo', data:{content:'复核第三组的观察', done:false}});
  });
  await search('记录用例');
  await page.getByRole('dialog', {name:'记录详情'}).waitFor();
  await page.getByRole('dialog', {name:'记录详情'}).getByRole('button', {name:'关闭面板'}).click();
  for (let i = 0; i < 2; i++) {
    await search('复核第三组的观察');
    const editor = page.getByRole('dialog', {name:'编辑跟进事项'});
    await editor.getByRole('button', {name:'取消'}).click();
  }
  for (let i = 0; i < 2; i++) {
    await search('写记录');
    const editor = page.getByRole('dialog', {name:'新建文字记录'});
    await editor.getByRole('button', {name:'关闭面板'}).click();
  }
  await openPage(page, 'todos');
  await page.getByRole('tab', {name:'已完成'}).click();
  const field = page.getByLabel('搜索待办', {exact:true});
  await field.fill('没有这条事项');
  await page.getByRole('button', {name:'清除搜索'}).click();
  assert.equal(await field.inputValue(), '');
  assert(await field.evaluate(el => el === el.getRootNode().activeElement));
  assert.equal(await page.getByRole('tab', {name:'已完成'}).getAttribute('aria-selected'), 'true');
  await page.getByRole('tab', {name:'待跟进'}).click();
  await field.fill('复核第三组的观察');
  const complete = page.getByRole('button', {name:'完成：复核第三组的观察', exact:true});
  const undo = page.locator('.toast').filter({hasText:'复核第三组的观察'}).getByRole('button',{name:'撤销'});
  await complete.click();
  await undo.click();
  await complete.click();
  await undo.waitFor();
  await page.evaluate(async id => {
    const saved = await window.classmemo.request('entity.get', {id});
    await window.classmemo.request('entity.put', {kind:'todo', id, expectedRevision:saved.revision, data:{...saved.data, content:'课后调整的跟进'}});
  }, task.id);
  await undo.click();
  await page.getByText(/未能撤销/).waitFor();
  const preserved = await page.evaluate(id => window.classmemo.request('entity.get',{id}),task.id);
  assert.equal(preserved.data.done,true);
  assert.equal(preserved.data.content,'课后调整的跟进');
  console.log('PASS search-to-action, repeated entity navigation, scoped search reset and revision-safe undo');
} finally {
  await closeDesktop(application, displayServer);
  await rm(data,{recursive:true, force:true});
}
