import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {launchDesktop,closeDesktop} from './fixtures/desktop-session.mjs';

import {verifyWorkstationChat} from './fixtures/workstation-chat-checks.mjs';

const data = await mkdtemp(join(tmpdir(),'cm-workstation-editing-'));
const root = resolve(import.meta.dirname,'..');
let application,displayServer;
try {
  ({application,displayServer} = await launchDesktop(root,data));
  const page = await application.firstWindow();
  page.setDefaultTimeout(10000);
  await page.locator('[data-act="w-mode"][data-m="demo"]').click();
  await page.locator('[data-act="w-go"]').click();
  await page.locator('#stage .scene-svg').waitFor();
  await page.evaluate(() => window.classmemoWorkbench.flush());
  const go = id => page.locator('#app .nav [data-act=go][data-page="'+id+'"]').click();
  await go('progress');
  const open = page.getByRole('button',{name:'编辑课题',exact:true});
  await open.click();
  const editor = page.getByRole('dialog',{name:'编辑课题'});
  const field = editor.getByRole('textbox',{name:'课题与计划课时'});
  const current = await field.inputValue();
  const original = await page.evaluate(() => {
    const unit = window.S.units.find(u => Object.values(window.S.prog).some(group => group[u.id]));
    return {unit, progress:structuredClone(window.S.prog)};
  });
  const next = current.replace(original.unit.name, '保留教学进度的改名课题');
  await field.fill(next);
  await field.press('Escape');
  const warning = editor.getByRole('alertdialog',{name:'放弃未保存的修改？'});
  await warning.waitFor();
  await page.keyboard.press('Shift+Tab');
  assert.equal(await warning.getByRole('button',{name:'放弃修改'}).evaluate(el=>el===document.activeElement),true);
  await page.keyboard.press('Escape');
  assert.equal(await field.inputValue(),next);
  await editor.locator('button[data-act="modal-close"]').first().click();
  await warning.getByRole('button',{name:'继续编辑'}).click();
  const save = editor.getByRole('button',{name:'保存',exact:true});
  await save.focus(); await page.keyboard.press('Tab');
  assert.equal(await editor.locator('.modal-x').evaluate(el=>el===document.activeElement),true);
  await save.click();
  await editor.waitFor({state:'hidden'});
  const renamed = await page.evaluate(id => ({unit:window.S.units.find(u=>u.id===id),progress:window.S.prog}), original.unit.id);
  assert.equal(renamed.unit.name,'保留教学进度的改名课题'); assert.deepEqual(renamed.progress,original.progress);
  await open.click(); await field.fill('');
  await save.click();
  await editor.getByRole('button',{name:'确认移除并保存'}).waitFor();
  assert.ok(await page.evaluate(() => window.S.units.length>0));
  await field.fill(next); await save.click();
  await open.click(); await field.fill('');
  await field.press('Escape'); await warning.getByRole('button',{name:'放弃修改'}).click();
  await editor.waitFor({state:'hidden'});
  assert.equal(await open.evaluate(el=>el===document.activeElement),true);
  await go('students');
  const search = page.locator('#stuQ');
  const searchTerm = await page.evaluate(() => window.allStudents()[0].name);
  await search.fill(searchTerm);
  await search.blur();
  // A search is a view filter. Receiving newer workspace data must still be possible on this page.
  await page.evaluate(async () => {
    window.classmemoAuditBeforeRefresh = window.S;
    await window.classmemoWorkbench.refresh();
  });
  await page.waitForFunction(() => window.S !== window.classmemoAuditBeforeRefresh);
  assert.equal(await search.inputValue(),searchTerm);
  const student = page.locator('#main tr[data-act="open-stu"]').first();
  await student.focus(); await student.press('Enter');
  await page.locator('#drawerHost .drawer').waitFor();
  await page.keyboard.press('Escape');
  await go('timetable');
  const cell = page.locator('#main td[data-act="tt-cell"]').first();
  await cell.focus(); await cell.press('Space');
  await page.locator('#modalHost .modal').waitFor();
  await page.keyboard.press('Escape');
  const bank = page.locator('#app .nav [data-act=go][data-page=qbank]');
  if (!await bank.isVisible()) await page.locator('#app .nav [data-act="nav-grp"]').first().click();
  await bank.click();
  await page.locator('#main [data-act="qb-new"]').click();
  const stem = page.locator('#qeStem');
  const formula = page.locator('[data-act="mx-open"][data-for="#qeStem"]');
  await stem.fill('待保存的题干');
  await formula.click();
  const tex = page.locator('#mxeIn');
  await page.waitForFunction(() => document.activeElement?.id === 'mxeIn');
  await tex.fill('x^2'); await tex.press('Tab');
  assert.equal(await page.locator('#mxe [data-act="mxe-close"]').last().evaluate(el=>el===document.activeElement),true);
  await page.keyboard.press('Escape');
  await tex.waitFor({state:'hidden'});
  assert.equal(await stem.inputValue(),'待保存的题干');
  assert.equal(await formula.evaluate(el => el===document.activeElement),true);
  // Open the same viewer used for image-based questions, with a local embedded fixture.
  await page.evaluate(() => window.UI.lightbox('data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>','测试题图'));
  const preview = page.getByRole('dialog',{name:'测试题图'});
  await preview.getByRole('button',{name:'关闭'}).press('Tab');
  assert.ok(await preview.getByRole('button',{name:'关闭'}).evaluate(el=>el===document.activeElement));
  await page.keyboard.press('Escape');
  await preview.waitFor({state:'hidden'}); assert.equal(await stem.inputValue(),'待保存的题干');
  await page.keyboard.press('Escape');
  await page.getByRole('button',{name:'放弃修改'}).click();
  await verifyWorkstationChat(page);
  await page.evaluate(() => window.UI.go('settings'));
  for (const section of ['reminders', 'shortcuts', 'sync', 'update', 'ai', 'data']) {
    await page.locator('[data-act="set-sec"][data-s="' + section + '"]').click();
    const slot = page.locator('#setBody [data-desktop-settings]');
    const control = slot.locator('button:not(:disabled),input:not(:disabled)').first();
    if (section === 'ai') await page.locator('details.cm-ai-preferences summary').click();
    await control.focus();
    const keptFocus = await control.evaluate(async node => {
      await window.classmemoWorkbench.refresh();
      return node.isConnected && node.getRootNode().activeElement === node;
    });
    assert(keptFocus, 'A workspace refresh preserves the control in ' + section);
    if (section === 'ai') assert(await page.locator('details.cm-ai-preferences').evaluate(node => node.open));
    if (section === 'data') assert(await page.locator('#setBody .info-grid').first().innerText());
  }
  console.log('Verified stopping, retrying and saving AI replies, nested image/formula dismissal, keyboard roster/timetable, focus containment and restoration, draft dismissal, topic rename and deletion protection.');
} finally {
  await closeDesktop(application,displayServer);
  await rm(data,{recursive:true,force:true,maxRetries:4});
}
