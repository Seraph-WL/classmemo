import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import { renderScienceFigures } from '../packages/shared/src/science-figure.ts';
import { launchDesktop,closeDesktop } from './fixtures/desktop-session.mjs';
import { openPage } from './fixtures/workstation-navigation.mjs';

const line = {kind:'function',expr:'x^2/3-2'};
if (process.argv.includes('--bad-expression')) line.expr = 'globalThis.readSecret(x)';
if (process.argv.includes('--bad-attribute')) line.onclick = 'forbidden';
const json = JSON.stringify({axes:true,objects:[line,{kind:'point',at:[3,1],label:'P'}],
  solution:[{kind:'line',from:[3,1],to:[3,0],label:'私有辅助线'}]});
const vector = renderScienceFigures(json);
assert.deepEqual(renderScienceFigures(json),vector);
assert.doesNotMatch(vector.student,/私有辅助线|stroke-dasharray/);
assert.match(vector.solution,/私有辅助线/);
console.log('SVG deterministic, student auxiliary layer 0, teacher layer 1');

const root=resolve(import.meta.dirname,'..'), data=await mkdtemp(join(tmpdir(),'cm-science-'));
const {application,displayServer}=await launchDesktop(root,data);
try {
  const page=await application.firstWindow();
  page.setDefaultTimeout(10000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const browserWindow=await application.browserWindow(page);
  await browserWindow.evaluate(w=>w.setContentSize(900,720));
  const act=name=>page.locator('[data-act="'+name+'"]:visible').first();
  const rpc=(method,params)=>page.evaluate(({method,params})=>window.classmemo.request(method,params),{method,params});
  await page.locator('[data-act="w-mode"][data-m="demo"]').click();
  await act('w-go').click();
  await page.locator('#stage .scene-svg').waitFor();
  await page.evaluate(()=>window.classmemoWorkbench.flush());
  const q=await rpc('entity.put',{kind:'question',data:{type:'short',stem:'数理化作图验收题',answer:'只见教师图',subject:'数学',reviewed:true}});
  await page.evaluate(()=>window.classmemoWorkbench.refresh());
  await openPage(page,'qbank');
  await page.locator('[data-inp="qb-q"]').fill(q.data.stem);
  const edit=page.locator('[data-act="qb-edit"][data-id="'+q.id+'"]');
  await edit.click();
  await page.locator('#qeBody').getByRole('button',{name:'数理化作图'}).click();
  const dialog=page.getByRole('dialog',{name:'数理化作图'});
  await dialog.getByLabel('作图模板').selectOption('函数图像');
  await dialog.getByLabel('函数表达式').fill('sin(x)');
  await dialog.locator('summary').click();
  const input=dialog.getByLabel('绘图 JSON');
  assert.match(await input.inputValue(),/sin\(x\)/);
  await input.waitFor({state:'visible'});
  for (const size of [[1440,900],[900,720]]) {
    await browserWindow.evaluate((w,size)=>w.setContentSize(...size),size);
    await page.waitForFunction(([w,h])=>innerWidth===w && innerHeight===h,size);
    const box=await dialog.boundingBox(), editor=await input.boundingBox();
    console.log(`数理化作图 ${size.join('×')} · 弹窗 ${box.width}px · 绘图 JSON ${editor.width}px`);
    assert(box.width>=720,`数理化作图宽度 ${box.width}px < 720px`);
    assert(editor.width>=300,`绘图 JSON 宽度 ${editor.width}px < 300px`);
    assert(box.x>=20 && box.x+box.width<=size[0]-20,'数理化作图应保留两侧各 20px 的视口边距');
  }
  await input.fill('{"objects":[{"kind":"point","at":[0,0],"onclick":"forbidden"}]}');
  assert(await dialog.locator('[data-apply]').isDisabled());
  assert.match(await dialog.getByRole('status').innerText(),/越权属性/);
  await input.fill(json);
  const svg=async mode=>{
    await dialog.getByLabel('预览图层').selectOption(mode);
    const path=join(data,mode+'.svg');
    await application.evaluate(({dialog},filePath)=>{
      dialog.showSaveDialog=async()=>({filePath,canceled:false});
    },path);
    await dialog.locator('[data-svg]').click();
    await dialog.locator('[data-svg]:enabled').waitFor();
    assert.equal(await readFile(path,'utf8'),vector[mode]);
  };
  await svg('student');
  await svg('solution');
  assert(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth+1));
  for (const colorScheme of ['dark','light']) {
    await page.emulateMedia({colorScheme,reducedMotion:'reduce'});
    assert(await dialog.evaluate((el,scheme)=>matchMedia('(prefers-color-scheme: '+scheme+')').matches &&
      el.scrollWidth<=el.clientWidth+1 && document.documentElement.scrollWidth<=innerWidth,colorScheme),'dialog overflow '+colorScheme);
  }
  if(process.env.CLASSMEMO_PLOT_PROOF==='1') await page.screenshot({path:join(root,'docs/proofs/science.png')});
  await dialog.getByRole('button',{name:'插入题图和解析图'}).click();
  await dialog.waitFor({state:'hidden'});
  await act('qe-save').click();
  await page.evaluate(()=>window.classmemoWorkbench.flush());
  const {data:stored}=await rpc('entity.get',{id:q.id});
  assert.equal(stored.figureAttachmentIds.length,1);
  assert.equal(stored.answerFigureAttachmentIds.length,1);
  const student=stored.figureAttachmentIds[0], teacher=stored.answerFigureAttachmentIds[0];
  assert.notEqual(student,teacher);
  const studentPixels = await page.evaluate(async ids=>{
    const pictures=[];
    for(const id of ids) {
      const img=new Image();
      img.src=await window.classmemo.readAttachmentDataUrl(id);
      await img.decode();
      const c=document.createElement('canvas');
      c.width=img.width;
      c.height=img.height;
      const ctx=c.getContext('2d');
      ctx.drawImage(img,0,0);
      const p=ctx.getImageData(0,0,c.width,c.height).data;
      let red=0;
      for(let i=0;i<p.length;i+=4) if(p[i]-p[i+1]>60 && p[i]>120) red++;
      pictures.push({width:img.width,height:img.height,red});
    }
    return pictures;
  },[student, teacher]);
  assert.deepEqual(studentPixels[0],{width:2160,height:1440,red:0});
  assert(studentPixels[1].red>100);
  console.log('question store: ' + JSON.stringify(studentPixels));
  await edit.click();
  assert.equal(await page.locator('#qeBody [data-part="question"]').count(),1);
  assert.equal(await page.locator('#qeBody [data-part="answer"]').count(),1);
  await page.evaluate(()=>window.UI.closeModal());
  await openPage(page,'courseware');
  const button=name=>page.getByRole('button',{name,exact:true});
  await button('新建课件').click();
  const deckTitle='辅助线的使用';
  await page.getByLabel('课件名称',{exact:true}).fill(deckTitle);
  await page.getByLabel('本页标题',{exact:true}).fill('函数图像');
  await button('数理化作图').click();
  await dialog.locator('summary').click();
  await input.fill(json);
  await dialog.getByRole('button',{name:'插入题图和解析图'}).click();
  await dialog.waitFor({state:'detached'});
  await button('保存课件').click();
  await page.getByText('课件已保存到这节课程',{exact:true}).waitFor();
  const saved=(await rpc('entity.list',{kind:'lesson',query:deckTitle})).items[0].data.slides[0];
  assert.equal(saved.figureIds.length,1);
  assert.equal(saved.teacherFigureIds.length,1);
  const both = await page.evaluate(async ids=>Promise.all(ids.map(id=>window.classmemo.readAttachmentDataUrl(id))),
    [saved.figureIds[0],saved.teacherFigureIds[0]]);
  assert.notEqual(both[0],both[1]);
  const controls=page.locator('.deck-fields');
  const preview=controls.locator('.deck-preview');
  const figure=preview.getByRole('img',{name:'课堂题图'});
  assert.equal(await figure.getAttribute('src'),await page.evaluate(id=>window.classmemo.attachmentUrl(id),saved.figureIds[0]));
  assert(!((await preview.innerHTML()).includes(saved.teacherFigureIds[0])));
  assert.equal(application.windows().length,1);
  await controls.locator('.teacher-figures summary').click();
  const teacherImage=controls.getByRole('img',{name:'解析图 1'});
  await teacherImage.waitFor();
  assert.equal(await teacherImage.evaluate(async img=>{await img.decode();return img.naturalWidth;}),2160);
  assert.equal(await page.locator('.deck-preview img').count(),1);
  assert(await controls.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  const exported=join(data,'student.html');
  await application.evaluate(({dialog},filePath)=>{
    dialog.showSaveDialog=async()=>({canceled:false,filePath});
  },exported);
  await button('导出课件').click();
  await page.getByLabel('文件格式').selectOption('html');
  const exportPreview=page.getByRole('dialog',{name:'导出课件'});
  await exportPreview.locator('summary').click();
  const included=exportPreview.locator('.deck-preview img');
  await included.waitFor();
  assert.equal(await included.count(),1);
  assert.equal(await included.getAttribute('src'),await figure.getAttribute('src'));
  assert(!(await exportPreview.innerHTML()).includes(saved.teacherFigureIds[0]));
  await button('导出 HTML').click();
  await page.getByText('HTML 学生课件已导出',{exact:true}).waitFor();
  const html=await readFile(exported,'utf8');
  const images=[...html.matchAll(/<img src="([^"]+)"/g)];
  assert.equal(images.length,1);
  assert(!html.includes(both[1]) && !html.includes(saved.teacherFigureIds[0]));
  const samePixels=await application.evaluate(({nativeImage},urls)=>{
    const [out,base,privateImage]=urls.map(url=>nativeImage.createFromDataURL(url).toBitmap());
    return out.length>0 && out.equals(base) && !out.equals(privateImage);
  },[images[0][1],...both]);
  assert(samePixels);
  console.log('slide: teacher solution 2160px · student preview and offline HTML only contain the public pixels');
  assert.deepEqual(errors,[]);
  console.log('PASS · saved/reopened public & teacher figures, both native SVG exports byte-exact');
} finally {
  await closeDesktop(application,displayServer);
  await rm(data,{recursive:true,force:true});
}
