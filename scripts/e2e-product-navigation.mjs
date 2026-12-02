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
  await page.locator('[data-act="set-sec"][data-s="about"]').click();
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
} finally {
  await closeDesktop(application, displayServer);
  await rm(data,{recursive:true, force:true});
}
