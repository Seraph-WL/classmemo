import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:http';
import JSZip from 'jszip';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';
import { openPage } from './fixtures/workstation-navigation.mjs';

const root = resolve(import.meta.dirname,'..');
const data = await mkdtemp(join(tmpdir(),'cm-interaction-'));
const output = join(data,'student.html');
const requests = [], errors = [];
const material = (v) => '<main><h2>匀速运动 · 每秒 ' + v + ' 米</h2><p>时间 <output data-expr="x"></output> 秒</p>'
  + '<input type="range" min="0" max="10" step="1" value="3" aria-label="调整时间">'
  + '<button data-step="-1">减一秒</button><button data-step="1">加一秒</button>'
  + '<p>路程 <output data-expr="' + v + '*x"></output> 米</p><figure data-plot="' + v + '*x"></figure></main>';
const apiKey = 'fixture-interactive-key';
// Only the remote provider is replaced. The actual worker, IPC, compiler and renderer run unmodified.
const server = createServer(async (req,res)=>{
  const chunks=[];
  for await (const chunk of req) chunks.push(chunk);
  requests.push({auth:req.headers.authorization,url:req.url,body:Buffer.concat(chunks).toString()});
  if (req.headers.authorization!=='Bearer '+apiKey) {res.writeHead(403).end();return;}
  const content=material(requests.length===1 ? 5 : 8);
  res.setHeader('Content-Type','application/json');
  res.end(JSON.stringify({choices:[{message:{content}}],usage:{prompt_tokens:14,completion_tokens:5}}));
});
let application,displayServer;
try {
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  ({application,displayServer}=await launchDesktop(root,data));
  const page=await application.firstWindow();
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(12000);
  const win=await application.browserWindow(page);
  await win.evaluate(w=>w.setContentSize(900,720));
  const button = name=>page.getByRole('button',{name,exact:true});
  const field = name=>page.getByLabel(name,{exact:true});
  const modal=page.locator('.activity-compose');
  const frame=modal.frameLocator('iframe');
  const rpc = (method,params={})=>page.evaluate(({method,params})=>window.classmemo.request(method,params),{method,params});
  await page.getByLabel('任教班级').fill('互动课验收班');
  await button('建立班级并进入').click();
  await page.locator('#stage .scene-svg').waitFor();
  await openPage(page,'courseware');
  await button('新建课件').click();
  await field('课件名称').fill('探究实验');
  await field('本页标题').fill('变量关系');
  await field('学生可见正文').fill('改变时间，观察路程。');
  await field('教师备注 · 答案与讲解').fill('PRIVATE-NOTES');
  await page.locator('.presenter-solution summary').click();
  await page.locator('.presenter-solution textarea').fill('PRIVATE-REVEAL');
  await button('添加互动页').click();
  assert.equal(await modal.locator('iframe').getAttribute('sandbox'),'allow-scripts');
  await frame.getByRole('button',{name:'放大'}).click();
  assert.equal(await frame.locator('output').last().innerText(),'12.25');
  const privileges=await frame.locator('body').evaluate(async (_,base)=>{
    let parentAccess=false, network=false;
    try {parentAccess=!!parent.document;} catch{}
    try {await fetch(base+'/no-network'); network=true;} catch{}
    return [self.origin,parentAccess,network,typeof window.classmemo,typeof window.require];
  },base);
  assert.deepEqual(privileges,['null',false,false,'undefined','undefined']);
  assert.equal(await button('AI 生成互动页').count(),0);
  await modal.getByRole('button',{name:'复制脱敏提示词',exact:true}).click();
  await page.getByText(/提示词已复制，已替换/).first().waitFor();
  const prompt=await application.evaluate(({clipboard})=>clipboard.readText());
  assert.match(prompt,/变量关系/);
  assert.doesNotMatch(prompt,/PRIVATE/);
  assert.equal(requests.length,0);
  assert.equal((await rpc('ai.usage')).requests,0);
  console.log('preview: origin null · host, parent, network denied · 0 requests · x² = 12.25');
  await button('粘贴 HTML').click();
  const source=modal.locator('textarea').last();
  await source.fill('<main><script>parent.alert(document.cookie)</script></main>');
  await modal.getByText(/不允许使用标签/).waitFor();
  assert(await button('插入互动页').isDisabled());
  await source.fill(material(2));
  await button('返回预览').click();
  await frame.getByRole('button',{name:'加一秒'}).click();
  assert.equal(await frame.locator('output').last().innerText(),'8');
  await button('插入互动页').click();
  await button('保存课件').click();
  await page.getByText('课件已保存到这节课程',{exact:true}).waitFor();
  console.log('no API: copied prompt excludes answers and notes, script refused, manual page saved');
  await rpc('providers.save',{apiKey,profile:{id:'interactive',name:'互动页验收',protocol:'openai-compatible',enabled:true,
    location:'local',baseUrl:base+'/v1',capabilities:['text'],defaults:['text'],model:'qwen3'}});
  await page.reload();
  await openPage(page,'courseware');
  await button('打开课件').click();
  await page.locator('.deck-pages button').nth(1).click();
  await button('修改互动页').click();
  await frame.getByText('匀速运动 · 每秒 2 米').waitFor();
  await page.getByRole('dialog',{name:'修改沙盒互动页'}).getByRole('button',{name:'取消'}).click();
  await page.locator('.deck-pages button').first().click();
  await button('添加互动页').click();
  await modal.locator('textarea').first().fill('演示每秒 5 米');
  await button('AI 生成互动页').click();
  await frame.getByText('匀速运动 · 每秒 5 米').waitFor();
  await modal.getByLabel('提修改意见').fill('调整到每秒 8 米');
  await button('按意见修改').click();
  await frame.getByText('匀速运动 · 每秒 8 米').waitFor();
  assert.equal(requests.length,2);
  assert(requests.every(r=>r.auth==='Bearer '+apiKey && r.url.endsWith('/chat/completions') && !/PRIVATE/.test(r.body)));
  const messages=JSON.parse(requests[1].body).messages;
  assert(messages.some(m=>m.content.includes(material(5)) && m.content.includes('调整到每秒 8 米')));
  assert(await modal.evaluate(node=>node.scrollWidth<=node.clientWidth+1));
  assert(await modal.locator('iframe').evaluate(el=>el.clientWidth>380 && el.clientHeight>350));
  for (const colorScheme of ['dark','light']) {
    await page.emulateMedia({colorScheme,reducedMotion:'reduce'});
    assert(await modal.evaluate((el,scheme)=>matchMedia('(prefers-color-scheme: '+scheme+')').matches &&
      el.scrollWidth<=el.clientWidth+1 && document.documentElement.scrollWidth<=innerWidth,colorScheme),'modal overflow '+colorScheme);
  }
  if (process.env.CLASSMEMO_ACTIVITY_PROOF==='1') await page.screenshot({path:join(root,'docs/proofs/activity-preview.png')});
  await button('插入互动页').click();
  await field('教师备注 · 答案与讲解').fill('PRIVATE-INTERACTION');
  await button('保存课件').click();
  await page.getByText('课件已保存到这节课程',{exact:true}).waitFor();
  console.log('worker: generated 5x → revised 8x · two calls · original and instruction included, no private fields');
  const opened=application.waitForEvent('window');
  await button('投放此页').click();
  const viewer=await opened;
  viewer.setDefaultTimeout(12000);
  viewer.on('pageerror',e=>errors.push(e.message));
  await viewer.locator('.projected-activity').waitFor();
  await viewer.evaluate(()=>{window.received=[];window.classmemoPresentation.subscribe(snapshot=>window.received.push(snapshot));});
  await viewer.waitForFunction(()=>window.received.length);
  const snapshots=await viewer.evaluate(()=>window.received);
  assert(snapshots.at(-1).activitySlot);
  assert.doesNotMatch(JSON.stringify(snapshots),/PRIVATE|<main>|interactiveHtml|fixture-interactive-key/);
  const studentLayer=async (shouldExist)=>application.evaluate(async ({BrowserWindow},shouldExist)=>{
    const host = BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('/classroom.html'));
    if (!host) throw Error('Missing presentation host');
    const find=()=>host.contentView.children.find(v=>v.webContents?.getURL().startsWith('data:text/html'));
    const until=Date.now()+9000;
    while (Date.now()<until) {
      const v=find();
      if (!shouldExist && !v) return null;
      const frame=v?.webContents.mainFrame.frames[0];
      if (shouldExist && frame && v.getVisible() && v.getBounds().width>40 && !v.webContents.isLoading()) {
        const result=await frame.executeJavaScript("(()=>{const b=document.querySelectorAll('button')[1]; if(!b)return null; b.click();return [self.origin,typeof window.require,typeof window.classmemo,typeof window.classmemoPresentation,document.querySelectorAll('output')[1].textContent]})()");
        if (result) return {result,bounds:v.getBounds()};
      }
      await new Promise(done=>setTimeout(done,50));
    }
    throw Error('Activity view did not settle · '+JSON.stringify(host.contentView.children.map(v=>[v.getBounds(),v.getVisible(),v.webContents?.getURL().slice(0,22)])));
  },shouldExist);
  const layer=await studentLayer(true);
  assert.deepEqual(layer.result,['null','undefined','undefined','undefined','32']);
  const pen=viewer.getByRole('button',{name:'画笔批注'});
  await pen.click();
  const still=viewer.locator('.projected-activity img');
  await still.waitFor();
  assert(await still.evaluate(async img=>{await img.decode();return img.naturalWidth>50 && img.naturalHeight>50;}));
  await pen.click();
  assert.equal((await studentLayer(true)).result[4],'40');
  await button('展示上一页').click();
  await viewer.getByRole('heading',{name:'课堂探究'}).waitFor();
  assert.equal((await studentLayer(true)).result[4],'8');
  await button('展示上一页').click();
  await viewer.getByRole('heading',{name:'变量关系'}).waitFor();
  assert.equal(await studentLayer(false),null);
  const closed=viewer.waitForEvent('close');
  await button('结束展示').click();
  await closed;
  console.log('projection: opaque sandbox, isolated activity, 32 → annotate → 40 · page turn disposes layer');
  await application.evaluate(({dialog},filePath)=>{dialog.showSaveDialog=async()=>({filePath,canceled:false});},output);
  await button('导出课件').click();
  await page.getByLabel('文件格式').selectOption('html');
  await button('导出 HTML').click();
  await page.getByText('HTML 学生课件已导出',{exact:true}).waitFor();
  const html=await readFile(output,'utf8');
  assert.doesNotMatch(html,/PRIVATE|fixture-interactive-key|127\.0\.0\.1|classmemo:\/\//);
  assert.equal(html.match(/<iframe /g)?.length,2);
  await page.locator('.deck-pages button').last().click();
  for (const fmt of ['pdf','pptx']) {
    const dest=join(data,'student.'+fmt);
    await application.evaluate(({dialog},filePath)=>{dialog.showSaveDialog=async()=>({filePath,canceled:false});},dest);
    await button('导出课件').click();
    await page.getByLabel('文件格式').selectOption(fmt);
    await page.getByRole('dialog',{name:'导出课件'}).locator('summary').click();
    const staticPreview=page.getByRole('dialog',{name:'导出课件'}).locator('.deck-preview');
    await staticPreview.getByText(/取值对照/).waitFor();
    assert.match((await staticPreview.innerText()).replace(/\s/g,''),/路程24米/);
    assert.equal(await staticPreview.locator('iframe').count(),0);
    await button('导出 '+fmt.toUpperCase()).click();
    await page.getByText(fmt.toUpperCase()+' 学生课件已导出',{exact:true}).waitFor();
    const raw=await readFile(dest);
    let text='';
    if (fmt==='pdf') {
      const pdf=await getDocument({data:new Uint8Array(raw)}).promise;
      try {
        assert.equal(pdf.numPages,3);
        for(let n=1;n<=pdf.numPages;n++) text+=(await (await pdf.getPage(n)).getTextContent()).items.map(t=>t.str).join('');
      } finally {await pdf.destroy();}
    } else {
      const zip=await JSZip.loadAsync(raw);
      const entries=Object.keys(zip.files).filter(name=>name.endsWith('.xml'));
      for(const name of entries) text+=(await zip.file(name).async('string')).replace(/<[^>]+>/g,'');
    }
    assert.doesNotMatch(text,/PRIVATE|fixture-interactive-key|data-expr/);
    assert.match(text.replace(/\s/g,'').normalize('NFKC'),/路程24米/);
    assert.match(text.replace(/\s/g,'').normalize('NFKC'),/x=10→80/);
    console.log(fmt.toUpperCase()+': worked values 24 and 80 · no notes, answers, key or raw HTML');
  }
  await application.context().setOffline(true);
  const htmlWindow=application.waitForEvent('window');
  await application.evaluate(async ({BrowserWindow},path)=>{
    const w=new BrowserWindow({width:900,height:720,show:false,webPreferences:{sandbox:true,nodeIntegration:false,contextIsolation:true,partition:'offline-html'}});
    globalThis.activityFile=w;
    w.webContents.session.enableNetworkEmulation({offline:true});
    await w.loadFile(path);
    w.show();
  },output);
  const browser=await htmlWindow;
  browser.setDefaultTimeout(12000);
  assert.equal(await browser.evaluate(()=>navigator.onLine),false);
  for (const [i,value] of [[0,'8'],[1,'32']]) {
    const iframe=browser.locator('iframe').nth(i);
    assert.equal(await iframe.getAttribute('sandbox'),'allow-scripts');
    const slide=iframe.contentFrame();
    await slide.getByRole('button',{name:'加一秒'}).click();
    assert.equal(await slide.locator('output').last().innerText(),value);
  }
  await application.evaluate(()=>globalThis.activityFile.destroy());
  assert.equal(requests.length,2);
  assert.deepEqual(errors,[]);
  console.log('PASS · single offline HTML, two working interactive pages, notes / answers / keys 0');
} finally {
  if(application) await closeDesktop(application,displayServer);
  server.close();
  await rm(data,{recursive:true,force:true});
}
