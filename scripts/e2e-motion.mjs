// Run against a packaged app with CLASSMEMO_TEST_PACKAGED_EXECUTABLE, or the development build.
// --measure-only also prints measurements for comparison with earlier bundles.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { arch, cpus, loadavg, tmpdir, totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';

const data = await mkdtemp(join(tmpdir(), 'classmemo-motion-'));
const root = resolve(import.meta.dirname, '..');
let application, displayServer;
try {
  ({application, displayServer} = await launchDesktop(root, data));
  const page = await application.firstWindow();
  page.setDefaultTimeout(12_000);
  const result = {environment:{cpu:cpus()[0].model, arch:arch(), memoryGiB:totalmem()/2**30,
    loadAtStart:loadavg().map(n=>Number(n.toFixed(2)))}};
  const size = async (w, h) => application.evaluate(({BrowserWindow}, [w,h]) => BrowserWindow.getAllWindows()[0].setContentSize(w,h), [w,h]);
  await page.emulateMedia({colorScheme:'light',reducedMotion:'no-preference'});
  await size(1360,820);
  await page.locator('[data-act="w-mode"][data-m="demo"]').click();
  await page.locator('[data-act="w-go"]').click();
  const scene = page.locator('#stageInner > .scene-svg');
  await scene.waitFor();
  await page.evaluate(() => window.classmemoWorkbench.flush());
  await page.bringToFront();

  async function begin() {
    await page.evaluate(() => {
      const s = window.frameProbe = { times:[], replacements:0, id:0 };
      s.longFrames = [];
      if (PerformanceObserver.supportedEntryTypes.includes('long-animation-frame')) {
        s.profile = new PerformanceObserver(entries => s.longFrames.push(...entries.getEntries()));
        s.profile.observe({type:'long-animation-frame'});
      }
      const target = document.getElementById('stageInner');
      s.observer = new MutationObserver(changes => { s.replacements += changes.filter(c => c.addedNodes.length).length; });
      if (target) s.observer.observe(target,{childList:true});
      function tick(t) { s.times.push(t); s.id=requestAnimationFrame(tick); }
      return new Promise(done => requestAnimationFrame(t => {tick(t);done();}));
    });
  }
  async function end() {
    return page.evaluate(() => {
      const s = window.frameProbe;
      s.observer.disconnect(); cancelAnimationFrame(s.id);
      if (s.profile) { s.longFrames.push(...s.profile.takeRecords()); s.profile.disconnect(); }
      const intervals = s.times.slice(1).map((t,i) => t-s.times[i]);
      const deltas = intervals.slice().sort((a,b)=>a-b);
      const at = q => Number(deltas[Math.min(deltas.length-1,Math.floor(deltas.length*q))]?.toFixed(2));
      return {frames:deltas.length, medianMs:at(.5), p95Ms:at(.95), p99Ms:at(.99), worstMs:at(1),
        over33ms:deltas.filter(t=>t>33.4).length, over50ms:deltas.filter(t=>t>50).length,
        worstFrame:intervals.indexOf(deltas.at(-1)) + 1, roomReplacements:s.replacements,
        longFrames:s.longFrames.slice().sort((a,b)=>b.duration-a.duration).slice(0,3).map(frame=>({
          ms:Math.round(frame.duration), scripts:frame.scripts.slice(0,3).map(script=>({
            fn:script.sourceFunctionName, invoker:script.invoker, ms:Math.round(script.duration),
            source:script.sourceURL?.split('/').at(-1), offset:script.sourceCharPosition,
          })),
        }))};
    });
  }
  const nextFrames = n => page.evaluate(n => new Promise(done => {
    function tick(){ if (--n) requestAnimationFrame(tick); else done(); }
    requestAnimationFrame(tick);
  }),n);
  // Separate the first paint and initial seating entrance from steady interaction.
  await page.waitForFunction(() => !document.querySelector('#stageInner > .scene-svg')?.classList.contains('enter'));
  result.seats = await scene.locator('.seat.has').count();
  result.svgNodes = await scene.locator('*').count();
  await begin(); await nextFrames(120); result.classroomIdle=await end();
  const handle = page.getByRole('separator',{name:'调整导航栏宽度'});
  const b = await handle.boundingBox(), x = b.x+b.width/2, y=b.y+100;
  await page.mouse.move(x,y); await page.mouse.down(); await begin();
  await page.mouse.move(x+80,y,{steps:60}); await page.mouse.move(x+12,y,{steps:45});
  result.classroomResize=await end();
  await page.mouse.up(); await nextFrames(8);
  result.resizedWidth=Number(await handle.getAttribute('aria-valuenow'));
  assert(result.resizedWidth > 184);
  // Pause the real CSS transition halfway so a genuine pointer press can grab
  // the moving handle reproducibly, regardless of the monitor's refresh rate.
  const rightHandle = page.locator('.cm-panel-right .cm-board-handle');
  await rightHandle.focus(); await page.keyboard.press('Enter');
  result.boardOpening = await rightHandle.evaluate(handle => {
    const panel = handle.closest('.cm-panel-right'), board = panel.closest('.cm-ink-board');
    const slide = panel.getAnimations().find(animation => animation.transitionProperty === 'transform');
    if (!slide) throw new Error('No active board movement');
    slide.pause(); slide.currentTime = slide.effect.getTiming().duration * .30;
    return new DOMMatrixReadOnly(getComputedStyle(panel).transform).m41 /
      parseFloat(board.style.getPropertyValue('--cm-board-travel'));
  });
  const grip = await rightHandle.locator(':scope > rect').first().boundingBox();
  await page.mouse.move(grip.x + grip.width/2, grip.y + grip.height/2);
  await page.mouse.down();
  result.boardGrab = await rightHandle.evaluate(handle => Number(handle.closest('.cm-ink-board').style.getPropertyValue('--cm-board-progress')));
  await page.mouse.move(grip.x-32,grip.y+grip.height/2,{steps:4}); await page.mouse.up();

  await page.evaluate(() => {
    const host = document.querySelector('#pickCard');
    window.cardMidpoint = new Promise(resolve => {
      const observer = new MutationObserver(() => {
        const card = host.querySelector('.pick-card');
        if (!card) return;
        observer.disconnect();
        const animation = card.getAnimations()[0];
        if (animation) { animation.pause(); animation.currentTime = 50; }
        const box = card.getBoundingClientRect(), parent = card.offsetParent.getBoundingClientRect();
        resolve(Math.round(Math.abs(box.left + box.width/2 - parent.left - parent.width/2)));
      });
      observer.observe(host, {childList:true});
    });
  });
  await page.locator('#app [data-act="pick"]').first().click();
  const pick = page.locator('.pick-card'); await pick.waitFor();
  result.pickMidpointError = await page.evaluate(() => window.cardMidpoint);
  await pick.getByRole('button',{name:'关闭'}).click();
  result.noticeReadableOnHover = await page.evaluate(async () => {
    window.UI.toast('好', 1);
    const notice = document.querySelector('body > .toast');
    await new Promise(done => {
      const observer = new MutationObserver(() => {
        if (!notice.hasAttribute('data-leaving')) return;
        observer.disconnect();
        notice.dispatchEvent(new PointerEvent('pointerenter'));
        done();
      });
      observer.observe(notice, {attributes:true,attributeFilter:['data-leaving']});
    });
    const visible = !notice.hasAttribute('data-leaving');
    notice.dispatchEvent(new PointerEvent('pointerleave'));
    return visible;
  });
  await page.locator('#app .nav [data-page="students"]').click();
  const list=page.locator('#main .page').first();
  // Save synthetic students only to this run's disposable SQLite workspace.
  // A normal background refresh can then see the same 500-student roster.
  const rosterReady = await page.evaluate(async () => {
    const cls = window.curCls(), count = cls.students.length, base = cls.students[0];
    for (let i=count; i<500; i++) cls.students.push({...base, id:'probe-'+i, no:String(900000+i), name:'测量名单'+i});
    window.save(true); await window.classmemoWorkbench.flush();
    const start = performance.now();
    window.Stu.renderTable();
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    return {normalRows: count, readyMs: Math.round(performance.now() - start)};
  });
  result.rosterPaintMs = rosterReady.readyMs;
  result.rosterRows=await list.locator('tr').count();
  await begin();
  const scrolling = await list.evaluate(el => new Promise(done => {
    let i=0, replacements=0;
    const max = el.scrollHeight-el.clientHeight;
    function scroll() {
      if (i === 12) window.scrollProbeWrite = window.classmemo.request('entity.put', {
        kind:'todo', data:{content:'测量滚动中的同步', done:false},
      });
      if (!el.isConnected) { el=document.querySelector('#main .page'); replacements++; }
      el.scrollTop = (1-Math.cos(i++/179*Math.PI*2))*max/2;
      if (i<180) requestAnimationFrame(scroll);
      else done({range:max,replacements});
    }
    requestAnimationFrame(scroll);
  }));
  result.rosterScroll=await end(); result.scrollRange=scrolling.range;
  result.rosterReplacements=scrolling.replacements;
  assert(result.scrollRange>0);
  await page.evaluate(() => window.scrollProbeWrite);
  await page.waitForFunction(() => JSON.stringify(window.S.todos).includes('测量滚动中的同步'));
  const rosterPager = page.getByRole('navigation',{name:'学生名单分页'});
  if (!process.argv.includes('--measure-only') || await rosterPager.count()) {
    await rosterPager.waitFor();
    const ids = new Set();
    for (let number=1; number<=5; number++) {
      const item = rosterPager.getByRole('button',{name:'第 '+number+' 页',exact:true});
      if (number>1) await item.click();
      await rosterPager.locator('[aria-current="page"][aria-label="第 '+number+' 页"]').waitFor();
      for (const id of await list.locator('tbody tr[data-sid]').evaluateAll(rows=>rows.map(row=>row.dataset.sid))) ids.add(id);
    }
    result.studentsReached=ids.size;
    await list.locator('tr[data-sid="probe-499"]').waitFor();
    result.lastRosterPage = await rosterPager.locator('[aria-current="page"]').getAttribute('aria-label');
    await list.locator('th[data-act="stu-sort"][data-k="no"]').click();
    result.firstAfterSort = await list.locator('tbody tr[data-sid]').first().getAttribute('data-sid');
    await page.locator('#stuQ').fill('测量名单499');
    result.searchMatches = await list.locator('tbody tr[data-sid]').count();
    await page.locator('#stuQ').fill('');
  }
  await page.evaluate(async count => {
    window.curCls().students.length = count;
    window.save(true); await window.classmemoWorkbench.flush(); window.Stu.renderTable();
  },rosterReady.normalRows);
  result.overflow=[];
  for (const w of [720,1024,1440]) for (const scheme of ['dark','light']) {
    await size(w,760); await page.emulateMedia({colorScheme:scheme,reducedMotion:'reduce'});
    await page.locator('#app .nav [data-act="cm-records"]').click();
    await page.getByRole('button',{name:'新建文字记录',exact:true}).click();
    const modal=page.getByRole('dialog',{name:'新建文字记录'});
    await modal.waitFor();
    const bounds=await modal.boundingBox();
    const dimensions=await page.evaluate(() => [innerWidth,innerHeight,document.documentElement.scrollWidth]);
    result.overflow.push({size:dimensions[0],scheme,overflow:dimensions[2]-dimensions[0],dialogVisible:bounds.x>=-1 && bounds.y>=-1 && bounds.x+bounds.width<=dimensions[0]+1 && bounds.y+bounds.height<=dimensions[1]+1});
    await page.keyboard.press('Escape'); await modal.waitFor({state:'hidden'});
  }
  await page.locator('#app .nav [data-page="class"]').click(); await scene.waitFor();
  result.honorsLiveReduction=await page.evaluate(() => window.REDUCED);
  // A real fullscreen/windowed student renderer receives a teacher update while a student is reading.
  const student = {id:'student-a',name:'用于核对长名字的学生',seat:'0-0'};
  const snapshot={kind:'classroom',view:'student',className:'临时验收班',title:'板书一',students:[student],duty:{date:'2026-12-02',ids:[student.id]},seating:{desks:[2,2,2,2],rows:20,side:{l:0,r:0}}};
  const [viewer]=await Promise.all([application.waitForEvent('window'), page.evaluate(s=>window.classmemo.presentClassroom(s,'windowed'),snapshot)]);
  const zoom=viewer.getByRole('button',{name:'放大座位'}); await zoom.click();
  const duty=viewer.locator('.room-duty > summary'); await duty.click();
  const floor=viewer.locator('.room-floor'); const before=await floor.evaluate(el=>{el.scrollTop=62;return el.scrollTop;});
  await page.evaluate(s=>window.classmemo.updateClassroom({...s,title:'改完的板书'}),snapshot);
  await viewer.getByRole('heading',{name:'改完的板书'}).waitFor();
  result.roomReadState=await viewer.evaluate(() => ({zoom:document.querySelector('.room-zoom').getAttribute('aria-pressed'), open:document.querySelector('.room-duty').open, focus:document.activeElement?.matches('.room-duty > summary'), top:document.querySelector('.room-floor').scrollTop}));
  result.beforeScrollTop=before;
  await page.evaluate(() => window.classmemo.updateClassroom({kind:'blank',view:'student',title:'',className:''}));
  const blank = viewer.locator('#presentation[data-mode="blank"]');
  await blank.waitFor(); result.visibleNodesOnBlank=await blank.locator('*').count();
  result.environment.loadAtEnd=loadavg().map(n=>Number(n.toFixed(2)));
  console.log(JSON.stringify(result,null,2));
  if (!process.argv.includes('--measure-only')) {
    assert.equal(result.classroomResize.roomReplacements,0,'keep the mounted scene during continuous resizing');
    assert(result.boardOpening > 0 && result.boardOpening < 1);
    assert(Math.abs(result.boardGrab-result.boardOpening)<.02,'grabbing a moving board must preserve its visual position');
    assert(result.pickMidpointError <= 2, 'keep the roll call card centered throughout its entrance');
    assert.equal(result.noticeReadableOnHover,true);
    assert.equal(result.rosterRows,101);
    assert.equal(result.rosterReplacements,0,'defer actual inbound updates until scrolling stops');
    assert.equal(result.lastRosterPage,'第 5 页');
    assert.equal(result.studentsReached,500);
    assert.equal(result.firstAfterSort,'probe-499');
    assert.equal(result.searchMatches,1);
    assert.equal(result.honorsLiveReduction,true);
    for(const view of result.overflow) {assert.equal(view.overflow,0);assert(view.dialogVisible);}
    assert.deepEqual(result.roomReadState,{zoom:'true',open:true,focus:true,top:before});
    assert.equal(result.visibleNodesOnBlank,0);
  }
} finally {
  await closeDesktop(application,displayServer); await rm(data,{recursive:true,force:true,maxRetries:3});
}
