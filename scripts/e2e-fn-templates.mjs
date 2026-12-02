import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';

const root = resolve(import.meta.dirname, '..');
const profile = await mkdtemp(join(tmpdir(), 'classmemo-fn-templates-'));
let application, displayServer;
let captured;
const provider = createServer(async (req,res) => {
  const chunks=[]; for await (const chunk of req) chunks.push(chunk);
  captured=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  res.writeHead(200,{'Content-Type':'application/json'});
  res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({observations:[{summary:'家长询问复习进度',tags:['家长沟通']}]})}}]}));
});
await new Promise(resolve=>provider.listen(0,'127.0.0.1',resolve));
const start = async () => {
  ({application,displayServer} = await launchDesktop(root,profile));
  const page = await application.firstWindow();
  page.setDefaultTimeout(12000); return page;
};
const settings = async (page,section) => {
  await page.locator('#app .side [data-act="go"][data-page="settings"]').first().click();
  await page.locator(`#app .set-nav [data-s="${section}"]`).click();
};
try {
  // Restore the opt-in before launch to test permission status without prompting.
  await mkdir(join(profile,'electron-profile'),{recursive:true});
  await writeFile(join(profile,'electron-profile','fn-hold.json'),JSON.stringify({enabled:true}));
  let page=await start();
  await page.locator('[data-act="w-mode"][data-m="demo"]').click();
  await page.locator('[data-act="w-go"]').click();
  await page.locator('#stage .scene-svg').waitFor();
  await page.evaluate(()=>window.classmemoWorkbench.flush());
  await settings(page,'shortcuts');
  if (process.platform === 'darwin') await page.getByRole('heading',{name:'Fn 按住录音'}).waitFor();
  const state=await page.evaluate(()=>window.classmemo.getFnHold());
  if(process.platform==='darwin') {
    assert(state.supported && state.enabled);
    assert(['ready','input-permission','microphone','starting'].includes(state.status),JSON.stringify(state));
    await page.getByRole('checkbox',{name:'启用 Fn 按住录音'}).click();
    await page.waitForFunction(async()=>(await window.classmemo.getFnHold()).status === 'off');
  } else assert.equal(state.status,'unsupported');
  console.log('Actual macOS Fn status at startup:',state.status);
  await settings(page,'ai');
  let panel=page.locator('details').filter({has:page.locator('summary').filter({hasText:'AI 整理模板'})});
  await panel.locator('summary').click();
  await panel.getByRole('button',{name:'新建模板'}).click();
  await panel.getByLabel('模板名称').fill('过程观察');
  await panel.getByLabel('整理要求').fill('关注学生解释过程时使用的证据。');
  await panel.getByRole('button',{name:'保存模板'}).click();
  const custom = panel.locator('.record-card').filter({hasText:'过程观察'});
  await custom.getByRole('button',{name:'编辑'}).click();
  await panel.getByLabel('整理要求').fill('重点提取说明理由时引用的证据。');
  await panel.getByRole('button',{name:'保存模板'}).click();
  await custom.getByRole('button',{name:'启用',exact:true}).click();
  await panel.locator('summary').filter({hasText:'过程观察'}).waitFor();
  const payload={llm:{active_template_id:'historical',templates:[{id:'historical',name:'旧版家访',body:'记录家长明确提出的问题',builtin:false}],keys:{secret:'SHOULD_NOT_IMPORT'}}};
  const choosing = page.waitForEvent('filechooser');
  await panel.getByRole('button',{name:'导入旧版整理模板'}).click();
  await (await choosing).setFiles({name:'config.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(payload))});
  await panel.locator('summary').filter({hasText:'旧版家访'}).waitFor();
  await closeDesktop(application,displayServer); application=undefined;displayServer=undefined;
  page=await start(); await settings(page,'ai');
  panel=page.locator('details').filter({has:page.locator('summary').filter({hasText:'AI 整理模板'})});
  await panel.locator('summary').filter({hasText:'旧版家访'}).click();
  await panel.getByText('记录家长明确提出的问题',{exact:true}).waitFor();
  const row=await page.evaluate(()=>window.classmemo.request('entity.get',{id:'records-organize-templates-v1'}));
  assert.equal(row.data.value.activeId,'historical');
  assert(row.data.value.templates.some(t=>t.name==='过程观察'));
  assert(!JSON.stringify(row).includes('SHOULD_NOT_IMPORT'));
  assert.equal(row.data.value.templates.find(t=>t.name==='过程观察').body,'重点提取说明理由时引用的证据。');
  const builtIn = panel.locator('.record-card').first();
  await builtIn.getByRole('button',{name:'编辑'}).click();
  await panel.getByRole('button',{name:'恢复默认内容'}).click();
  await panel.getByLabel('整理要求').fill('临时的未保存模板');
  await panel.getByRole('button',{name:'取消',exact:true}).click();
  const guard = page.getByRole('dialog',{name:'放弃未保存的修改？'});
  await guard.getByRole('button',{name:'继续编辑'}).click();
  assert.equal(await panel.getByLabel('整理要求').inputValue(),'临时的未保存模板');
  await panel.getByRole('button',{name:'取消',exact:true}).click();
  await guard.getByRole('button',{name:'放弃修改'}).click();
  await page.evaluate(port=>window.classmemo.request('providers.save',{profile:{
    id:'template-ui-test',name:'验收文本服务',location:'local',protocol:'openai-compatible',baseUrl:`http://127.0.0.1:${port}/v1`,
    model:'classroom',capabilities:['text'],enabled:true,defaults:['text'],
  }}),provider.address().port);
  await page.locator('#app .side [data-act="cm-records"]').click();
  await page.getByRole('button',{name:'新建文字记录',exact:true}).click();
  const editor=page.getByRole('dialog',{name:'新建文字记录'});
  await editor.getByLabel('记录标题',{exact:true}).fill('家访模板验收');
  await editor.getByLabel('记录内容',{exact:true}).fill('家长询问了复习进度。');
  await editor.getByRole('button',{name:'AI 整理',exact:true}).click();
  const observation=editor.getByLabel('观察内容 1');
  await observation.waitFor(); assert.equal(await observation.inputValue(),'家长询问复习进度');
  assert.equal(JSON.parse(captured.messages[1].content).teacherTemplate.body,'记录家长明确提出的问题');
  assert(!captured.messages[0].content.includes('记录家长明确提出的问题'));
  await observation.fill('家长希望每周五收到复习进度。');
  await editor.getByRole('button', {name:'保存记录', exact:true}).click();
  await editor.waitFor({state:'detached'});
  await closeDesktop(application,displayServer);
  application=displayServer=undefined;
  page=await start();
  await page.locator('#app .side [data-act="cm-records"]').click();
  await page.getByRole('button', {name:'打开记录：家访模板验收'}).click();
  const reopened=page.getByRole('dialog', {name:'记录详情'});
  assert.equal(await reopened.getByLabel('观察内容 1').inputValue(),'家长希望每周五收到复习进度。');
  const saved=await page.evaluate(async()=> (await window.classmemo.request('entity.list',{kind:'record',query:'家访模板验收'})).items[0]);
  assert.equal(saved.data.observationDraft.observations[0].summary,'家长希望每周五收到复习进度。');
  assert.equal(await page.evaluate(async id=>(await window.classmemo.request('entity.list',{kind:'event',filters:{recordId:id}})).total,saved.id),0);
  await reopened.getByRole('button',{name:'确认归档'}).click();
  await page.waitForFunction(async id=>(await window.classmemo.request('entity.get',{id})).data.status==='confirmed',saved.id);
  assert.equal(await page.evaluate(async id=>(await window.classmemo.request('entity.get',{id})).data.observationDraft,saved.id), undefined);
  assert.equal(await page.evaluate(async id=>(await window.classmemo.request('entity.list',{kind:'event',filters:{recordId:id}})).total,saved.id),1);
  console.log('Verified templates, HTTP model request, edited observation draft after a full process restart, and atomic confirmation into one event.');

} finally {
  await closeDesktop(application,displayServer);
  await new Promise(resolve=>provider.close(resolve));
  await rm(profile,{recursive:true,force:true});
}
