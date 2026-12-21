import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';
import { openPage } from './fixtures/workstation-navigation.mjs';

const root = resolve(import.meta.dirname,'..');
const data = await mkdtemp(join(tmpdir(),'cm-diag-'));
const negative = process.argv.includes('--invalid-key');
const requests = [];
let errorStatus=0;
const valid = 'fixture-model-accepted', invalid = 'fixture-model-rejected';
const receiver = createServer(async (req,res) => {
  const chunks = [];
  for await (const part of req) chunks.push(part);
  const body = JSON.parse(Buffer.concat(chunks).toString());
  requests.push(body);
  res.setHeader('Content-Type','application/json');
  if (req.headers.authorization !== 'Bearer ' + valid) {
    res.statusCode = 401;
    res.end(JSON.stringify({error:{code:'invalid_api_key',message:'secret echo '+req.headers.authorization}}));
    return;
  }
  if (errorStatus) {
    res.statusCode = errorStatus;
    res.end(JSON.stringify({error:{message:'secret echo '+req.headers.authorization}}));
    return;
  }
  const vision = body.messages.some(m=>Array.isArray(m.content));
  const content = !vision ? '已收到，第' + requests.length + '次。' : JSON.stringify(requests.length===3 ?
    [{stem:'一个正方形的边长是 3，求面积。',answer:'9',type:'填空题',score:3}] :
    requests.length===4 ? [{n:1,type:'选择题',answer:'A',score:3}] :
    {name:'',no:'',items:[{n:1,ans:'A',score:1}],comment:'已检查'});
  res.end(JSON.stringify({choices:[{message:{content}}],usage:{prompt_tokens:16,completion_tokens:6,prompt_tokens_details:{cached_tokens:7}}}));
});
let application, displayServer;
try {
  await new Promise(done=>receiver.listen(0,'127.0.0.1',done));
  ({application,displayServer}=await launchDesktop(root,data));
  const page = await application.firstWindow();
  page.setDefaultTimeout(9000);
  const outbound=[];
  page.on('request', r=>{if(/^https?:/.test(r.url())) outbound.push(new URL(r.url()).origin);});
  const win = await application.browserWindow(page);
  await win.evaluate(w=>w.setContentSize(900,720));
  const errors = [];
  page.on('pageerror',e=>errors.push(e.message));
  const rpc = (method,params={}) => page.evaluate(({method,params})=>window.classmemo.request(method,params),{method,params});
  const action = name => page.locator('[data-act="'+name+'"]:visible').first();
  const ask = async (text) => {
    await page.locator('#aiInput').fill(text);
    await action('ai-send').click();
  };
  await page.locator('[data-act=w-mode][data-m=demo]').click();
  await action('w-go').click();
  await page.locator('#stage .scene-svg').waitFor();
  await page.evaluate(()=>window.classmemoWorkbench.flush());
  await assert.rejects(rpc('ai.complete',{capability:'text',messages:[{role:'user',content:'不要联网'}]}),/配置|模型/);
  assert.equal(requests.length,0);
  assert.equal((await rpc('ai.usage')).requests,0);
  assert.deepEqual(outbound,[]);
  console.log('unconfigured model: 0 requests, 0 usage');
  await rpc('providers.save',{apiKey:negative?invalid:valid,profile:{id:'diagnostic',name:'本机验收',protocol:'openai-compatible',
    enabled:true, location:'local', baseUrl:'http://127.0.0.1:'+receiver.address().port+'/v1',
    capabilities:['text','vision'],defaults:['text','vision'],model:'qwen3'}});
  await page.evaluate(()=>window.classmemoWorkbench.refresh());
  await openPage(page,'ai');
  const thinking = page.getByRole('switch',{name:'深度思考'});
  assert.equal(await thinking.isChecked(),false);
  await ask('检查本次课堂活动。');
  if (negative) {
    const diagnosis = page.getByRole('dialog',{name:'模型错误诊断'});
    await diagnosis.waitFor();
    const code = await diagnosis.locator('code').innerText();
    assert.equal(code,'AI_KEY · HTTP 401');
    assert.equal(requests.length,1);
    assert.equal((await rpc('ai.usage')).requests,0);
    assert(!/fixture-model|secret echo/.test(await page.locator('body').innerText()));
    const folder = join(root,'docs','proofs');
    await mkdir(folder,{recursive:true});
    await diagnosis.screenshot({path:join(folder,'model-401.png')});
    console.log('模型错误诊断:',code,'· no service echo · docs/proofs/model-401.png');
    const task = (await rpc('tasks.list')).find(t=>t.kind==='ai.complete');
    assert.equal(task.status,'completed',task.error);
  }
  await page.getByText('已收到，第1次。',{exact:false}).first().waitFor();
  assert.equal(requests[0].enable_thinking,false);
  await thinking.check();
  await ask('再列出活动的要点。');
  await page.getByText('已收到，第2次。',{exact:false}).first().waitFor();
  assert.equal(requests[1].enable_thinking,true);
  await page.locator('.cm-ai-meter').click();
  await page.getByText('输入 32 · 输出 12 · 缓存命中 14',{exact:true}).waitFor();
  assert.equal(await page.locator('.cm-diagnosis').count(),0);
  console.log('assistant: enable_thinking false → true, input=32 output=12 cached=14');
  const source = await page.evaluate(()=>{
    const c=document.createElement('canvas'); c.width=480; c.height=280;
    const ctx=c.getContext('2d'); ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);
    ctx.fillStyle='navy';ctx.fillText('Exercise',20,18);
    return c.toDataURL();
  });
  const imageFile = {name:'photo.png',mimeType:'image/png',buffer:Buffer.from(source.split(',')[1],'base64')};
  async function coverAndCheck(actionName,count) {
    await page.getByRole('button',{name:'涂抹遮挡',exact:true}).click();
    const dialog=page.getByRole('dialog',{name:'涂抹遮挡'}), canvas=dialog.locator('canvas');
    await canvas.waitFor();
    for (const colorScheme of ['dark','light']) {
      await page.emulateMedia({colorScheme,reducedMotion:'reduce'});
      assert(await dialog.evaluate((el,scheme)=>matchMedia('(prefers-color-scheme: '+scheme+')').matches &&
        el.scrollWidth<=el.clientWidth+1 && document.documentElement.scrollWidth<=innerWidth,colorScheme),'dialog overflow '+colorScheme);
    }
    const {x,y,width,height}=await canvas.boundingBox();
    const paint=async()=>{
      await page.mouse.move(x+width*.25,y+height/2);
      await page.mouse.down(); await page.mouse.move(x+width*.75,y+height/2,{steps:6}); await page.mouse.up();
    };
    await paint();
    await dialog.getByText('撤销',{exact:true}).click();
    assert(await dialog.getByText('应用遮挡',{exact:true}).isDisabled());
    await paint();
    await dialog.getByText('应用遮挡',{exact:true}).click();
    await dialog.waitFor({state:'detached'});
    assert.equal(requests.length,count-1);
    await action(actionName).click();
    for (let i=0;i<100 && (await rpc('ai.usage')).requests<count;i++) await page.waitForTimeout(50);
    assert.equal((await rpc('ai.usage')).requests,count);
    assert.equal(requests.length,count);
    const body = requests[count-1];
    const url = body.messages.flatMap(m=>m.content).find(p=>p.type==='image_url').image_url.url;
    assert.notEqual(url,source);
    assert(!JSON.stringify(body).includes(source.split(',')[1]));
    assert.equal(body.messages.flatMap(m=>m.content).filter(p=>p.type==='image_url').length,1);
    const rgb = await page.evaluate(async urls=>Promise.all(urls.map(async url=>{
      const image=new Image();image.src=url;await image.decode();
      const c=document.createElement('canvas');c.width=c.height=1;const ctx=c.getContext('2d');
      ctx.drawImage(image,-Math.floor(image.width/2),-Math.floor(image.height/2));
      return Array.from(ctx.getImageData(0,0,1,1).data);
    })),[source,url]);
    assert.deepEqual(rgb,[[255,255,255,255],[0,0,0,255]]);
    console.log(actionName,'wire pixel RGBA',JSON.stringify(rgb));
  }
  await openPage(page,'qbank');
  await page.locator('#main .page-head [data-act="qb-import"]').click();
  await page.locator('#qiFile').setInputFiles(imageFile);
  await coverAndCheck('qi-vis-go',3);
  await page.waitForFunction(()=>!window.QI.run);
  await page.evaluate(()=>window.UI.closeModal());
  await openPage(page,'qmark');
  await action('qm-key-new').click();
  await page.locator('#qkFile').setInputFiles(imageFile);
  await coverAndCheck('qk-vis-go',4);
  await page.waitForFunction(()=>!window.QK.run);
  await page.evaluate(()=>window.UI.closeModal());
  await page.locator('#qmFile').setInputFiles(imageFile);
  await coverAndCheck('qm-go',5);
  await page.waitForFunction(()=>!window.QM.run);
  assert.equal(requests.length,5);
  const previousUsage=await rpc('ai.usage');
  const classified=[];
  for (const [status,category] of [[401,'AI_KEY'],[402,'AI_BALANCE'],[403,'AI_ACCESS'],[429,'AI_RATE'],[504,'AI_TIMEOUT']]) {
    errorStatus=status;
    const diag=page.getByRole('dialog',{name:'模型错误诊断'});
    // Stay on the grading page to make sure the diagnosis is global.
    const ticket=await rpc('ai.complete',{capability:'text',messages:[{role:'user',content:'诊断'}]});
    await diag.waitFor();
    // ai.complete queues work. Assert the terminal error on the exact task it returned.
    await page.waitForFunction(async id=>(await window.classmemo.request('tasks.list')).some(t=>t.id===id && t.status==='failed'),ticket.id);
    const failed=(await rpc('tasks.list')).find(t=>t.id===ticket.id);
    assert.equal(failed.status,'failed');
    assert.match(failed.error,new RegExp(category));
    assert.doesNotMatch(JSON.stringify(failed),/fixture-model|secret echo/);
    classified.push(await diag.locator('code').innerText());
    assert.equal(classified.at(-1),category+' · HTTP '+status);
    assert.doesNotMatch(await diag.innerText(),/fixture-model|secret echo/);
    await diag.getByRole('button',{name:'知道了'}).click();
    await diag.waitFor({state:'detached'});
  }
  assert.deepEqual(await rpc('ai.usage'),previousUsage);
  assert.equal(requests.length,10);
  assert.deepEqual(outbound,[]);
  console.log('diagnostics from grading:',classified.join(' / '),'· no extra tokens');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  assert.deepEqual(errors,[]);
  console.log('PASS · model diagnostics, usage, reasoning and masked recognition/grading');
} finally {
  await closeDesktop(application,displayServer);
  receiver.close();
  await rm(data,{recursive:true,force:true});
}
