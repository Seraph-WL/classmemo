import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';

const root = resolve(import.meta.dirname, '..');
const profile = await mkdtemp(join(tmpdir(), 'classmemo-hotwords-'));
let application, displayServer;
const start = async first => {
  ({application,displayServer} = await launchDesktop(root, profile));
  const page = await application.firstWindow();
  page.setDefaultTimeout(10000);
  if (first) {
    await page.locator('[data-act="w-mode"][data-m="demo"]').click();
    await page.locator('[data-act="w-go"]').click();
    await page.locator('#stage .scene-svg').waitFor();
    await page.evaluate(() => window.classmemoWorkbench.flush());
  }
  await page.locator('#app .side [data-act="go"][data-page="settings"]').first().click();
  await page.locator('#app .set-nav [data-act="set-sec"][data-s="ai"]').click();
  await page.locator('summary').filter({hasText:'语音热词'}).click();
  return page;
};
try {
  let page = await start(true);
  await page.getByRole('button', {name:'添加词组'}).click();
  await page.getByLabel('词组名称').fill('化学术语');
  await page.getByLabel('词语',{exact:true}).fill('苯环、羰基，苯环');
  await page.getByRole('button', {name:'保存词组'}).click();
  const enabled = page.getByRole('checkbox', {name:'启用化学术语'});
  await enabled.waitFor();
  assert.equal(await enabled.isChecked(), true);
  await enabled.uncheck();
  await page.getByText('热词组设置已保存', {exact:true}).waitFor();
  await closeDesktop(application,displayServer);
  application = undefined; displayServer = undefined;
  page = await start(false);
  const restored = page.getByRole('checkbox', {name:'启用化学术语'});
  assert.equal(await restored.isChecked(), false);
  await page.getByText('苯环、羰基',{exact:true}).waitFor();
  await restored.check();
  await page.getByText('热词组设置已保存', {exact:true}).waitFor();
  const row = await page.evaluate(() => window.classmemo.request('entity.get',{id:'asr-hotword-groups-v1'}));
  const group = row.data.value.find(g => g.name === '化学术语');
  assert.deepEqual(group.words,['苯环','羰基']);
  assert.equal(group.enabled,true);
  const panel = page.locator('details').filter({has:page.locator('summary').filter({hasText:'语音热词'})});
  const legacy = { hotword_groups: [{id:'from-legacy',name:'从旧版带来',enabled:false,words:['定积分','洛必达'],readonly:false}], access_token:'ignore-this-test-field' };
  const choosing = page.waitForEvent('filechooser');
  await panel.getByRole('button',{name:'导入旧版热词'}).click();
  await (await choosing).setFiles({name:'config.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(legacy))});
  const imported = panel.getByRole('checkbox',{name:'启用从旧版带来'});
  await imported.waitFor();
  assert.equal(await imported.isChecked(),false);
  await panel.locator('.record-card').filter({has:restored}).getByRole('button',{name:'编辑'}).click();
  await panel.getByLabel('词组名称').fill('本地编辑中的名称');
  await page.evaluate(async () => {
    const row = await window.classmemo.request('entity.get',{id:'asr-hotword-groups-v1'});
    const value = row.data.value.map(g => g.name === '化学术语' ? {...g, name:'其他设备的更新'} : g);
    await window.classmemo.request('entity.put',{id:row.id,kind:row.kind,data:{...row.data,value},expectedRevision:row.revision});
  });
  await panel.getByRole('button',{name:'保存词组'}).click();
  await panel.getByText(/这组热词已在另一处修改/).waitFor();
  assert.equal(await panel.getByLabel('词组名称').inputValue(),'本地编辑中的名称');
  const merged = await page.evaluate(() => window.classmemo.request('entity.get',{id:'asr-hotword-groups-v1'}));
  assert.equal(merged.data.value.filter(g => g.id === 'from-legacy').length,1);
  assert(!JSON.stringify(merged.data).includes('ignore-this-test-field'));
  assert(merged.data.value.some(g => g.name === '其他设备的更新'));
  await panel.getByLabel('启用此词组').uncheck();
  await panel.getByRole('button',{name:'取消', exact:true}).click();
  const guard=page.getByRole('dialog',{name:'放弃未保存的修改？'});
  await guard.getByRole('button',{name:'继续编辑'}).click();
  assert.equal(await panel.getByLabel('词组名称').inputValue(),'本地编辑中的名称');
  await panel.getByRole('button',{name:'重新载入此组'}).click();
  await guard.getByRole('button',{name:'放弃修改'}).click();
  assert.equal(await panel.getByLabel('词组名称').inputValue(),'其他设备的更新');
  await panel.getByRole('button',{name:'删除词组'}).click();
  await page.getByRole('dialog',{name:'删除热词组？'}).getByRole('button',{name:'删除词组'}).click();
  await panel.getByLabel('词组名称').waitFor({state:'hidden'});
  console.log('Verified create/disable/restart/re-enable, import from legacy configuration and concurrent editing in the real settings page.');
} finally {
  await closeDesktop(application,displayServer);
  await rm(profile,{recursive:true,force:true});
}
