import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';
import { openPage } from './fixtures/workstation-navigation.mjs';
import { studentPaper, assertStudentPaper } from '../packages/shared/src/publication.ts';

const question = {type:'short',stem:'原始试题',answer:'TEACHER_KEY_ONLY',explanation:'PRIVATE_EXPLANATION',
  subject:'数学',difficulty:'hard',knowledgePoints:['二次函数','图像'],reviewed:true};
const projected = studentPaper({title:'学生卷',items:[{questionId:'q',points:10,question}]});
if (process.argv.includes('--inject-answer')) projected.items[0].question.answer=question.answer;
assertStudentPaper(projected);
assert.doesNotMatch(JSON.stringify(projected),/answer|explanation|reviewed|TEACHER_KEY_ONLY|PRIVATE_EXPLANATION/);
console.log('student projection:',Object.keys(projected.items[0].question).join(', '));

const root=resolve(import.meta.dirname,'..'), data=await mkdtemp(join(tmpdir(),'cm-publish-'));
const {application,displayServer}=await launchDesktop(root,data);
try {
  const page=await application.firstWindow(), errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(9000);
  const win=await application.browserWindow(page);
  await win.evaluate(w=>w.setContentSize(900,720));
  const b=name=>page.getByRole('button',{name,exact:true});
  const a=act=>page.locator('[data-act="'+act+'"]:visible').first();
  const rpc=(method,params)=>page.evaluate(({method,params})=>window.classmemo.request(method,params),{method,params});
  const flush=()=>page.evaluate(()=>window.classmemoWorkbench.flush());
  await page.locator('[data-act="w-mode"][data-m="demo"]').click();
  await a('w-go').click();await page.locator('#stage .scene-svg').waitFor();await flush();
  await openPage(page,'qbank');
  await a('qb-import').click();await page.locator('[data-act="qi-tab"][data-v="paste"]').click();
  await page.locator('#qiText').fill('1. ⼆⼦⽅ x² ①');
  assert.equal(await page.locator('#qiText').inputValue(),'1. 二子方 x² ①');
  await page.evaluate(()=>window.UI.closeModal());
  const origin=await rpc('entity.put',{kind:'question',data:question});
  await page.evaluate(()=>window.classmemoWorkbench.refresh());
  await openPage(page,'qpaper');await a('qp-new-menu').click();
  await page.locator('[data-act="qp-new"][data-k="quiz"]:visible').first().click();
  await page.getByLabel('试卷标题').fill('密封线与分栏验收');
  await page.locator('[data-inp="qp-q"]').fill('原始试题');
  await page.locator('[data-act="qp-add"][data-id="'+origin.id+'"]').click();
  await page.getByLabel('分值',{exact:true}).fill('10');
  await flush();
  const paper = async () => (await rpc('entity.list',{kind:'paper',query:'密封线与分栏验收'})).items[0];
  assert.equal((await paper()).data.items[0].question.stem,'原始试题');
  await b('双向细目表').click();
  const sheet=page.getByRole('dialog',{name:'双向细目表'});
  await sheet.waitFor({state:'visible'});
  for (const size of [[1440,900],[900,720]]) {
    await win.evaluate((w,size)=>w.setContentSize(...size),size);
    await page.waitForFunction(([w,h])=>innerWidth===w && innerHeight===h,size);
    const box=await sheet.boundingBox();
    console.log(`双向细目表 ${size.join('×')} · 弹窗 ${box.width}px`);
    assert(box.width>=720,`双向细目表宽度 ${box.width}px < 720px`);
    assert(box.x>=20 && box.x+box.width<=size[0]-20,'双向细目表应保留两侧各 20px 的视口边距');
  }
  await sheet.getByText('复制到 Excel').click();
  await sheet.getByText('已复制，可直接粘贴到表格。').waitFor();
  const text = await application.evaluate(({clipboard})=>clipboard.readText());
  assert.match(text,/二次函数\t1\t0\t0\t5\t5/);assert.match(text,/合计\t1 题\t0\t0\t10\t10/);
  for (const colorScheme of ['dark','light']) {
    await page.emulateMedia({colorScheme,reducedMotion:'reduce'});
    assert(await sheet.evaluate((el,scheme)=>matchMedia('(prefers-color-scheme: '+scheme+')').matches &&
      el.scrollWidth<=el.clientWidth+1 && document.documentElement.scrollWidth<=innerWidth,colorScheme),'sheet overflow '+colorScheme);
  }
  await sheet.getByText('关闭').click();
  await openPage(page,'qbank');await page.locator('[data-inp="qb-q"]').fill('原始试题');
  await page.locator('[data-act="qb-edit"][data-id="'+origin.id+'"]').click();
  await page.locator('#qeStem').fill('修改后的⼆次函数题');
  await a('qe-save').click();await flush();
  assert.equal((await rpc('entity.get',{id:origin.id})).data.stem,'修改后的二次函数题');
  assert.equal((await paper()).data.items[0].question.stem,'原始试题');
  await openPage(page,'qpaper');
  await b('原题已改 · 同步此题').click();await b('同步此题').click();await flush();
  const updated = await paper();
  assert.equal(updated.data.items[0].question.stem,'修改后的二次函数题');
  assert.equal(updated.data.items[0].points,10);
  console.log('radicals preserved x² ① · TSV 5+5=10 · detached snapshot / confirmed sync 10');
  const items = Array.from({length:12},(_,i)=>({questionId:'key'+i,points:5,question:{...question,stem:'P'+String(i+1).padStart(2,'0')+' 计算图中区域的面积并给出依据。'}}));
  const bulk=await rpc('entity.put',{kind:'paper',data:{title:'分栏分页测试',subject:'数学',items}});
  await a('qp-print-menu').click();await b('预览与导出').click();
  const preview=page.getByRole('dialog',{name:'试卷预览'});
  await preview.getByText('修改后的二次函数题').waitFor();
  assert.doesNotMatch(await preview.innerText(),/TEACHER_KEY_ONLY|PRIVATE_EXPLANATION/);
  await preview.getByLabel('试卷版式').selectOption('A3');
  await b('添加密封线').click();
  assert(await preview.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  for (const colorScheme of ['dark','light']) {
    await page.emulateMedia({colorScheme,reducedMotion:'reduce'});
    assert(await preview.evaluate((el,scheme)=>matchMedia('(prefers-color-scheme: '+scheme+')').matches &&
      el.scrollWidth<=el.clientWidth+1 && document.documentElement.scrollWidth<=innerWidth,colorScheme),'preview overflow '+colorScheme);
    if (process.env.CLASSMEMO_PAPER_PROOF==='1' && colorScheme==='light')
      await page.screenshot({path:join(root,'docs/proofs/paper-preview.png')});
  }
  const firstColumn=await preview.locator('.paper-preview').evaluate(el => {
    const heading=el.querySelector('h2').getBoundingClientRect();
    const question=el.querySelector('.paper-item').getBoundingClientRect();
    return heading.bottom<=question.top && question.right<=el.getBoundingClientRect().left+el.clientWidth*.55 &&
      getComputedStyle(el,'::before').whiteSpace==='nowrap';
  });
  assert(firstColumn,'first question stays below the heading, seal on one vertical line');
  for (const [size,w,h,previewOnly] of [['A3',420,297,true],['A3',420,297],['8K',368,260],['A4',210,297]]) {
    const path=join(data,(previewOnly?'preview-':'')+size+'.pdf');
    await application.evaluate(({dialog},filePath)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath});},path);
    if(previewOnly) await b('导出 PDF').click();
    else await page.evaluate(({id,size})=>window.classmemo.exportPaper(id,'pdf',false,{size,seal:true}),{id:bulk.id,size});
    let bytes;
    for (let i=0;i<150;i++){
      bytes=await readFile(path).catch(e=>{if(e.code!=='ENOENT') throw e;});
      if(bytes?.subarray(-32).includes('%%EOF'))break;
      await delay(80);
    }
    assert(bytes?.subarray(-32).includes('%%EOF'));
    const pdf=await getDocument({data:new Uint8Array(bytes)}).promise;
    let all='', left=0,right=0;
    try {
      for(let i=1;i<=pdf.numPages;i++) {
        const sheet=await pdf.getPage(i), {width,height}=sheet.getViewport({scale:1});
        assert(Math.abs(width-w*72/25.4)<2 && Math.abs(height-h*72/25.4)<2, size+' '+width+'x'+height);
        const parts=(await sheet.getTextContent()).items;
        const content=parts.map(p=>p.str||'').join('').replace(/\s/g,'');
        assert.match(content,/密封线/);
        assert.doesNotMatch(content,/TEACHER_KEY_ONLY|PRIVATE_EXPLANATION/);
        if (previewOnly) {
          const first=parts.find(p=>p.str.includes('修改后'));
          assert(first && first.transform[4]<width/2,'the first printed question must start in the left column');
        }
        all+=content;
        for (const p of parts) if(/P\d\d/.test(p.str)) { if(p.transform[4]<width/2)left++; else right++; }
      }
      if(previewOnly) assert.match(all,/修改后的二次函数题/);
      else {
        for(let i=1;i<=12;i++)assert.equal(all.split('P'+String(i).padStart(2,'0')).length,2);
        assert(left>0 && (size==='8K'||size==='A3'?right>0:!right));
      }
      console.log(size,w+'×'+h+' mm',pdf.numPages+' pages',previewOnly?'single question':'column items '+left+' / '+right,'seal ✓ private fields 0');
    } finally { await pdf.destroy(); }
  }
  assert.deepEqual(errors,[]);
  console.log('PASS · publication and privacy');
} finally {
  await closeDesktop(application,displayServer);
  await rm(data,{recursive:true,force:true});
}
