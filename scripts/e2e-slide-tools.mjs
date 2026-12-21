import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';
import { openPage } from './fixtures/workstation-navigation.mjs';

const root = resolve(import.meta.dirname,'..');
const data = await mkdtemp(join(tmpdir(),'cm-projection-'));
const { application, displayServer } = await launchDesktop(root,data);
const errors = [];
try {
  const teacher = await application.firstWindow();
  const tw = await application.browserWindow(teacher);
  await tw.evaluate(w => w.setContentSize(900,720));
  teacher.on('pageerror', e=>errors.push(e.message));
  teacher.setDefaultTimeout(12000);
  const button = name=>teacher.getByRole('button',{name,exact:true});
  const field = name=>teacher.getByLabel(name,{exact:true});
  await teacher.getByLabel('任教班级').fill('投屏验收班');
  await button('建立班级并进入').click();
  await teacher.locator('#stage .scene-svg').waitFor();
  await openPage(teacher,'courseware');
  await button('新建课件').click();
  await field('课件名称').fill('解方程');
  for (const i of [1,2]) {
    if (i===2) await button('添加一页').click();
    await field('本页标题').fill('练习 ' + i);
    await field('学生可见正文').fill('已知 $x + ' + i + '= 5$，求 x。');
    await field('教师备注 · 答案与讲解').fill('PRIVATE-NOTES-' + i);
    await teacher.locator('.presenter-solution summary').click();
    await teacher.locator('.presenter-solution textarea').fill('REVEAL-' + i);
  }
  await button('保存课件').click();
  await teacher.getByText('课件已保存到这节课程',{exact:true}).waitFor();
  await teacher.locator('.deck-pages button').first().click();
  const opened = application.waitForEvent('window');
  await button('投放此页').click();
  const viewer = await opened;
  viewer.setDefaultTimeout(12000);
  viewer.on('pageerror',e=>errors.push(e.message));
  const vw = await application.browserWindow(viewer);
  await vw.evaluate(w=>{if(!w.isFullScreen()) w.setContentSize(900,720);});
  const publicButton = name=>viewer.getByRole('button',{name,exact:true});
  const title = name=>viewer.getByRole('heading',{name,exact:true});
  await title('练习 1').waitFor();
  const isolated = await viewer.evaluate(()=>{
    window.received = [];
    window.classmemoPresentation.subscribe(data=>window.received.push(data));
    return typeof window.classmemo === 'undefined' && typeof window.require === 'undefined';
  });
  assert(isolated);
  assert.match(await teacher.locator('.cm-slide-projector').innerText(), /PRIVATE-NOTES-1/);
  const snapshot = async () => {
    await viewer.waitForFunction(()=>window.received.length>0);
    const payloads = await viewer.evaluate(()=>window.received);
    assert.doesNotMatch(JSON.stringify(payloads),/notes|PRIVATE|revealText/i);
    return payloads.at(-1);
  };
  const notRevealed = async () => {
    assert.doesNotMatch(JSON.stringify(await snapshot()),/REVEAL|answer/i);
    assert.doesNotMatch(await viewer.locator('body').innerText(),/PRIVATE|REVEAL/);
  };
  await notRevealed();
  console.log('student window isolated, teacher notes present on controller only, initial IPC keys:',Object.keys(await snapshot()).join(', '));
  await publicButton('小组计分').click();
  const choose = viewer.getByLabel('小组数量');
  await choose.selectOption('2');
  assert.equal(await viewer.locator('.projection-teams output').count(),2);
  await choose.selectOption('6');
  await publicButton('第 6 组 加一分').click();
  await publicButton('第 6 组 加一分').click();
  await publicButton('第 6 组 减一分').click();
  const sixth = viewer.getByLabel('第 6 组 得分');
  assert.equal(await sixth.innerText(),'1');
  const board = viewer.locator('.projection-teams > div');
  const rows = await board.evaluateAll(nodes=>new Set(nodes.map(node=>node.offsetTop)).size);
  console.log('team layout:',await board.evaluateAll(nodes=>[window.innerWidth,nodes[0].parentElement.clientWidth,nodes.map(el=>[el.clientWidth,el.scrollWidth,el.offsetTop])]));
  assert(await board.evaluateAll(nodes=>nodes.every(el=>el.scrollWidth<=el.clientWidth+1)));
  assert.equal(rows,1,'six groups share one row in a 900px window');
  assert.equal(await teacher.locator('.cm-slide-projector').evaluate(node=>getComputedStyle(node).display),'grid');
  const controller=teacher.locator('.cm-slide-projector');
  const scoreboard=viewer.locator('.projection-teams');
  for (const colorScheme of ['dark','light']) {
    await teacher.emulateMedia({colorScheme,reducedMotion:'reduce'});
    assert(await controller.evaluate((el,scheme)=>matchMedia('(prefers-color-scheme: '+scheme+')').matches &&
      el.scrollWidth<=el.clientWidth+1 && document.documentElement.scrollWidth<=innerWidth,colorScheme),'controller overflow '+colorScheme);
  }
  for (const colorScheme of ['dark','light']) {
    await viewer.emulateMedia({colorScheme,reducedMotion:'reduce'});
    assert(await scoreboard.evaluate((el,scheme)=>matchMedia('(prefers-color-scheme: '+scheme+')').matches &&
      el.scrollWidth<=el.clientWidth+1 && document.documentElement.scrollWidth<=innerWidth,colorScheme),'scoreboard overflow '+colorScheme);
    assert.equal(await board.evaluateAll(nodes=>new Set(nodes.map(el=>el.offsetTop)).size),1);
  }
  const ink = viewer.locator('canvas.slide-ink');
  const painted = () => ink.evaluate(c=>{
    if (!c.width || !c.height) return false;
    const pixels=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
    for (let i=3;i<pixels.length;i+=4) if (pixels[i]) return true;
    return false;
  });
  await publicButton('画笔批注').click();
  const box = await ink.boundingBox();
  const mark = async (x,y)=>{
    await viewer.mouse.move(box.x+x,box.y+y);
    await viewer.mouse.down();
    await viewer.mouse.move(box.x+x+158,box.y+y+24,{steps:24});
    await viewer.mouse.up();
  };
  await mark(85,190);
  assert(await painted());
  await publicButton('撤销').click();
  assert.equal(await painted(),false);
  await mark(90,205);
  assert(await painted());
  const strokeAtMidpoint = () => ink.evaluate(async c => {
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const x = Math.round(c.width * 169 / c.clientWidth);
    const y = Math.round(c.height * 217 / c.clientHeight);
    return c.getContext('2d').getImageData(x-1,y-1,3,3).data.some((a,i)=>i%4===3 && a>0);
  });
  assert(await strokeAtMidpoint(),'midpoint of the drawn stroke');
  await publicButton('小组计分').click();
  assert(await strokeAtMidpoint(),'ink moved relative to the question when collapsing the scoreboard');
  await publicButton('小组计分').click();
  assert(await strokeAtMidpoint(),'ink moved when reopening the scoreboard');
  if(process.env.CLASSMEMO_SLIDE_PROOF==='1') {
    await viewer.screenshot({path:join(root,'docs/proofs/student-projection.png')});
    await teacher.screenshot({path:join(root,'docs/proofs/teacher-console.png')});
  }
  await button('揭示本题答案').click();
  await viewer.getByText('REVEAL-1',{exact:true}).waitFor();
  assert.equal((await snapshot()).revealedAnswer,'REVEAL-1');
  assert(await painted(),'keep ink on reveal');
  assert(await strokeAtMidpoint(),'ink moved at reveal');
  console.log('ink: anchored to (169,217) through scoreboard collapse, reopen and reveal');
  await button('收起答案').click();
  await viewer.getByText('REVEAL-1',{exact:true}).waitFor({state:'hidden'});
  await notRevealed();
  await publicButton('清空批注').click();
  assert.equal(await painted(),false);
  await mark(86,210);
  await button('展示下一页').click();
  await title('练习 2').waitFor();
  await notRevealed();
  assert.equal(await painted(),false);
  assert.equal(await sixth.innerText(),'1');
  await button('揭示本题答案').click();
  await viewer.getByText('REVEAL-2',{exact:true}).waitFor();
  assert.equal((await snapshot()).revealedAnswer,'REVEAL-2');
  await button('展示上一页').click();
  await title('练习 1').waitFor();
  await notRevealed();
  assert.equal(await sixth.innerText(),'1');
  assert(await viewer.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert(await teacher.locator('.cm-slide-projector').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  console.log('IPC: '+await viewer.evaluate(()=>window.received.length)+' real snapshots · unrevealed answers 0 · teacher notes 0');
  const closed = viewer.waitForEvent('close');
  await button('结束展示').click();
  await closed;
  assert.deepEqual(errors,[]);
  console.log('PASS · page-specific reveal, ink pixels / undo / clear, groups 2→6, score retained across turns, close');
} finally {
  await closeDesktop(application, displayServer);
  await rm(data,{recursive:true,force:true});
}
