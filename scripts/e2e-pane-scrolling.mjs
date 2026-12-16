import { openPage } from './fixtures/workstation-navigation.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';

const root = resolve(import.meta.dirname, '..');
const data = await mkdtemp(join(tmpdir(), 'classmemo-reading-panes-'));
let application, displayServer;
try {
  ({ application, displayServer } = await launchDesktop(root, data));
  const page = await application.firstWindow();
  await page.bringToFront();
  page.setDefaultTimeout(7000);
  const errors = [], measurements = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.locator('[data-m="demo"]').click();
  await page.locator('[data-act="w-go"]').click();
  await page.locator('#stage .scene-svg').waitFor();
  await page.evaluate(() => window.classmemoWorkbench.flush());
  // Exercise the normal business renderers with long exam and marking histories.
  await page.evaluate(() => {
    const {S} = window;
    const paper = S.papers.find(p => p.items.length && p.cids.length);
    const exam = S.exams[0];
    for (let i = 0; i < 25; i++) {
      S.exams.push({...structuredClone(exam),id:'scroll-exam-'+i,name:'阶段测验 '+(i+1)});
      S.papers.push({...structuredClone(paper),id:'scroll-paper-'+i,title:'作业卷 '+(i+1)});
    }
    window.QP.pid = paper.id;
    paper.items = Array.from({length:32}, (_, i) => ({...structuredClone(paper.items[i % paper.items.length]),id:'scroll-item-'+i}));
    window.save();
  });
  await page.evaluate(()=>window.classmemoWorkbench.flush());

  const go = id => page.evaluate(id => {
    if (id === 'qwrong') window.QW.tab = 'stu';
    window.UI.go(id);
  }, id);
  const main = await application.browserWindow(page);
  const pos = locator => locator.evaluate(n => Math.round(n.scrollTop));
  const settle = () => page.evaluate(() => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok))));
  async function wheel(pane, dy) {
    const point = await pane.evaluate(el => {
      const r = el.getBoundingClientRect();
      return {x:r.left + Math.min(18, r.width / 2), y:r.top + r.height / 2};
    });
    await page.mouse.move(point.x,point.y);
    await page.mouse.wheel(0, dy); await settle();
  }
  async function isolate(name, width, split, { list = true, detail = true } = {}) {
    const parts = split.locator(':scope > *'), a = parts.nth(0), b = parts.nth(1);
    await a.waitFor();
    const parent = split.locator('xpath=ancestor::*[contains(@class,"classmemo-tools-content") or contains(concat(" ",normalize-space(@class)," ")," page ")][1]');
    const rangeOf = pane => pane.evaluate(n=>n.scrollHeight-n.clientHeight);
    for (const [pane,required] of [[a,list],[b,detail]]) {
      const start = Date.now();
      while (required && await rangeOf(pane) <= 25 && Date.now()-start<5000) await settle();
    }
    await a.evaluate(n => n.scrollTop=0); await b.evaluate(n=>n.scrollTop=0); await settle();
    const outside = await pos(parent);
    const row = {page:name,width,outer:outside};
    for (const [key,pane,sibling,required] of [['list',a,b,list],['detail',b,a,detail]]) {
      const before = await pos(pane), other = await pos(sibling);
      const travel=await rangeOf(pane);
      if (required) assert(travel>25, name+' '+key+' needs a scrolling fixture');
      await wheel(pane, 600);
      const scrollBy=Date.now()+2500;
      while (required && await pos(pane) === before && Date.now() < scrollBy) {
        await settle(); await wheel(pane, 600);
      }
      const after = await pos(pane);
      if (required) assert(after>before, name+' '+width+' '+key+' did not scroll when wheeled');
      assert.equal(await pos(sibling),other,name+' '+width+' '+key+' sibling moved; travel '+travel+' before '+before+' after '+after);
      assert.equal(await pos(parent),outside,name+' outer page moved');
      const atEnd = () => pane.evaluate(n=>Math.abs(n.scrollTop+n.clientHeight-n.scrollHeight)<=2);
      const finishBy = Date.now() + 3500;
      while (!(await atEnd()) && Date.now() < finishBy) {
        await wheel(pane, 10000);
        for (let i=0; i<4 && !(await atEnd()); i++) await settle();
      }
      if (!(await atEnd())) {
        const geometry = await pane.evaluate(n => ({
          top: n.scrollTop, total: n.scrollHeight, visible: n.clientHeight, connected: n.isConnected,
        }));
        assert.fail(name+' '+width+' '+key+' did not reach its end: '+JSON.stringify(geometry));
      }
      await wheel(pane, 850);
      assert.equal(await pos(sibling),other,name+' sibling moved at boundary');
      assert.equal(await pos(parent),outside,name+' outer page moved at boundary');
      row[key] = [before,after,await pos(pane),travel];
    }
    measurements.push(row);
  }
  for (const width of [1200,750]) {
    await main.evaluate((win,w)=>win.setSize(w,690),width);
    await page.waitForFunction(w => Math.abs(innerWidth-w)<10,width);
    for (const name of ['homework','scores','qpaper','qmark','qwrong','timetable','settings']) {
      await go(name);
      await isolate(name,width,page.locator('[data-cm-split="'+name+'"]'), {
        list:!['settings','timetable'].includes(name),detail:name!=='settings',
      });
    }
  }
  // Review long sheets using the real review window and native scroll containers.
  for (const width of [1200,750]) {
    await main.evaluate((win,w)=>win.setSize(w,690),width);
    await go('qmark');
    await page.evaluate(()=>{
      const sid=window.clsById(window.QM.cid).students[0].id;
      const sheet=document.createElement('canvas'); sheet.width=340; sheet.height=850;
      const pen=sheet.getContext('2d'); pen.fillStyle='white'; pen.fillRect(0,0,340,850); pen.fillStyle='black'; pen.fillText('课堂练习',30,30);
      window.QM.imgs=Array.from({length:4},()=>({sid,url:sheet.toDataURL(),st:'ok',name:'课堂练习'}));
      window.qmReview(sid);
    });
    const sheet=page.getByRole('region',{name:'答卷原图'}),scores=page.getByRole('region',{name:'逐题核对分数'});
    await sheet.waitFor();
    await sheet.evaluate(n=>n.scrollTop=0); await scores.evaluate(n=>n.scrollTop=0); await settle();
    const outer=page.locator('.qmr-modal .modal-body'),outerTop=await pos(outer);
    await wheel(sheet,900); const imageTop=await pos(sheet); assert(imageTop>0);
    assert.equal(await pos(scores),0); await wheel(scores,600); const scoreTop=await pos(scores); assert(scoreTop>0);
    assert.equal(await pos(sheet),imageTop); assert.equal(await pos(outer),outerTop);
    measurements.push({page:'逐份核对',width,imageTop,scoreTop,outer:outerTop});
    await page.locator('.qmr-modal [data-act="modal-close"]').click();
  }
  await go('homework');
  const list=page.locator('.hw-layout > .exam-list'), detail=page.locator('#hwDetail');
  const matches = list.locator('[data-act="hw-pick"]');
  await matches.nth(0).click(); await settle();
  await detail.evaluate(n=>n.scrollTop=0); await wheel(detail,240);
  const beforeSwitch=await pos(detail); assert(beforeSwitch>0);
  await matches.nth(1).click(); await settle(); assert.equal(await pos(detail),0);
  await wheel(detail,500); await matches.nth(0).click(); await settle(); assert.equal(await pos(detail),beforeSwitch);
  await list.evaluate(n=>n.scrollTop=0);
  await list.focus();
  // A PageDown animates past the first two frames. Remember the position the
  // teacher actually reached, once Chromium reports that gesture has ended.
  const pageDown = await list.evaluateHandle(node => {
    const state = { ended: false };
    const onEnd = () => {
      if (!node.scrollTop) return;
      state.ended = true;
      node.removeEventListener('scrollend', onEnd);
    };
    node.addEventListener('scrollend', onEnd);
    return state;
  });
  await page.keyboard.press('PageDown');
  await page.waitForFunction(state => state.ended, pageDown);
  await pageDown.dispose();
  assert.equal(await pos(detail),beforeSwitch);
  const savedLeft=await pos(list);
  await go('scores'); await go('homework'); await settle();
  assert.equal(await pos(list),savedLeft); assert.equal(await pos(detail),beforeSwitch);

  // Chromium's touch compositor receives a real gesture, rather than a synthetic wheel event.
  await list.evaluate(n=>n.scrollTop=0); await settle();
  const session=await page.context().newCDPSession(page), box=await list.boundingBox();
  await session.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
  const x=Math.round(box.x+box.width/2), y=Math.round(box.y+box.height-12);
  await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
  let midGestureTop;
  for (let i=1;i<=5;i++) {
    await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:Math.round(y-i*box.height*.14)}]});
    await settle();
    if (i === 2) {
      midGestureTop = await pos(list);
      assert(midGestureTop > 0, 'the touch gesture is already scrolling the roster');
      await page.evaluate(() => window.classmemoWorkbench.refresh());
    }
  }
  await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await page.waitForFunction(prior=>document.querySelector('.hw-layout > .exam-list').scrollTop>prior,midGestureTop);
  assert.equal(await pos(detail),beforeSwitch);
  await session.send('Emulation.setTouchEmulationEnabled',{enabled:false}); await session.detach();

  await main.evaluate(win=>win.setContentSize(960,800));
  await page.waitForFunction(()=>innerWidth===960);
  await page.evaluate(() => {
    const stem = '阅读以下材料，比较两组实验数据并写出结论。'.repeat(30);
    const kp = '比较不同地区的表达式并检验论证条件'.repeat(5);
    const title = '跨学科数学阅读与实验数据分析小测'.repeat(3);
    for (const question of window.S.qb) Object.assign(question, { stem, kp: [kp] });
    for (const paper of window.S.papers) {
      paper.title = title;
      for (const question of paper.items) Object.assign(question, { stem, kp: [kp] });
    }
    window.reindex();
  });
  const checkFit = async (selector, minHeight) => {
    const row = page.locator(selector).first();
    await row.waitFor();
    assert(await row.evaluate((el, min) => el.offsetHeight >= min &&
      el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1, minHeight),
    selector + ' keeps all long content inside its own bounds');
  };
  await go('qpaper');
  await checkFit('.qp-bq-body', 200);
  await checkFit('.qp-item', 200);
  await go('qmark');
  await checkFit('.qm-grp-t', 40);
  await go('qwrong');
  await checkFit('.qw-kps', 22);
  await page.locator('[data-act="qw-tab"][data-v="class"]').click();
  await checkFit('.qw-body', 200);

  await main.evaluate(win=>win.setSize(1500,590));
  await go('class');
  const rail=page.locator('#rail'), nav=page.locator('.cm-side-scroll');
  assert.equal(await rail.evaluate(n=>getComputedStyle(n).overscrollBehaviorY),'contain');
  const navTop=await pos(nav);
  await wheel(rail,1500); const railTop=await pos(rail); assert(railTop>0);
  assert.equal(await pos(nav),navTop);
  measurements.push({page:'课堂日程侧栏',width:1500,railTop,navTop});
  await main.evaluate(win=>win.setSize(750,690));
  await page.evaluate(()=>window.UI.act['cm-today']());
  const dashboard=page.locator('[data-cm-split="today"]');
  await isolate('嵌入今日工作台',750,dashboard);
  await openPage(page,'courseware');
  await page.getByRole('button',{name:'新建课件',exact:true}).click();
  const deck=page.locator('[data-cm-split="courseware"]');
  await deck.waitFor();
  const add=deck.getByRole('button',{name:'添加一页'});
  for (let i=0;i<22;i++) await add.click();
  await isolate('嵌入课件',750,deck);
  await main.evaluate(win=>win.setSize(1200,690));
  await page.waitForFunction(()=>innerWidth>1150);
  await isolate('嵌入课件',1200,deck);
  await main.dispose();
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify(measurements,null,2));
} finally {
  await closeDesktop(application,displayServer);
  await rm(data,{recursive:true,force:true});
}
