// Exercise the actual desktop sidebar with a separate Electron profile and scratch classroom.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';

const root = resolve(import.meta.dirname,'..'), data=await mkdtemp(join(tmpdir(),'cm-sidebar-'));
let application, displayServer, page, windowHandle, side, separator;
const result = [];
const errors = [];
async function open() {
  ({application,displayServer}=await launchDesktop(root,data));
  page=await application.firstWindow();
  page.on('pageerror', err=>errors.push(err.message));
  windowHandle=await application.browserWindow(page);
  side=page.locator('#cm-workstation-sidebar');
  separator=page.getByRole('separator',{name:'调整导航栏宽度'});
}
async function viewport(width) {
  await windowHandle.evaluate((win,w)=>{win.setContentSize(w,760);win.show();win.focus();}, width);
  await page.waitForFunction(w=>innerWidth===w,width);
}
// Query the current node and its rectangle in one renderer callback. The
// packaged workbench can replace a visible scene between separate CDP calls.
async function visibleBox(locator) {
  const deadline = Date.now() + 7000;
  do {
    const rect = await locator.evaluateAll(([node]) => {
      const bounds = node?.getBoundingClientRect();
      return bounds?.width && bounds.height ? bounds.toJSON() : null;
    });
    if (rect) return rect;
    await locator.waitFor({state:'visible',timeout:Math.max(1, deadline-Date.now())});
  } while (Date.now() < deadline);
  throw Error('Could not measure a visible ' + locator);
}
async function drag(delta,finish=true,refreshDuringDrag=false) {
  const position = {x: 2, y: 100};
  await separator.hover({position});
  await page.mouse.down();
  const start = await separator.evaluate((handle, offset) => {
    const rect = handle.getBoundingClientRect();
    return {x: Math.round(rect.left + offset.x), y: Math.round(rect.top + offset.y)};
  }, position);
  if (refreshDuringDrag) {
    assert(await separator.evaluate(async handle => {
      await window.classmemoWorkbench.refresh();
      return handle.isConnected && document.documentElement.hasAttribute('data-cm-resizing-sidebar');
    }), 'a background class refresh keeps the pressed divider and its active drag');
  }
  await page.mouse.move(start.x+delta,start.y,{steps:6});
  if(finish) await page.mouse.up();
}
async function widthIs(width,description) {
  await page.waitForFunction(w=>document.querySelector('#cm-workstation-sidebar')?.getBoundingClientRect().width===w,width);
  const actual=await page.evaluate(()=>{
    const app=document.getElementById('app');
    const active=app.querySelector(app.hasAttribute('data-workspace-page') ? ':scope > #classmemo-tools' : ':scope > #main');
    return {side:document.querySelector('#cm-workstation-sidebar').getBoundingClientRect().width, viewport:innerWidth,
      mainLeft:Math.round(active.getBoundingClientRect().left),mainWidth:Math.round(active.getBoundingClientRect().width),overflow:document.documentElement.scrollWidth-innerWidth};
  });
  assert.equal(actual.side,actual.mainLeft); assert.equal(actual.overflow,0,description+' window overflow');
  assert.equal(await separator.getAttribute('aria-valuenow'),String(width));
  result.push({description,...actual});
}
async function labelsVisible(expected) {
  const nav=side.getByRole('link',{name:'课堂',exact:true});
  assert(await nav.isVisible()); assert.equal(await nav.locator('.t').isVisible(),expected);
  for (const button of await side.locator('.nav a:visible,.nav-gh:visible,.cm-utility:visible,.cm-search-key:visible').all()) {
    assert((await button.getAttribute('aria-label'))?.trim());
    assert((await button.getAttribute('title'))?.trim());
  }
  assert.equal(await side.locator('.brand-sub,.me-sub').count(),0);
  const profile = side.getByRole('button',{name:/个人资料$/});
  assert(await profile.isVisible());
  const portrait = await visibleBox(profile.locator('.ava'));
  assert.equal(portrait.width,32); assert.equal(portrait.height,32);
  assert.equal(await profile.locator('.ava').getAttribute('viewBox'),'-46 -50 92 92');
  assert.equal((await visibleBox(side.locator('.brand-mark'))).width,40);
}
async function toggle(name) { await side.getByRole('button',{name,exact:true}).click(); }
function overview(open) { return page.getByRole('button', {name: open ? '收起课堂概况' : '展开课堂概况', exact:true}); }
async function verifyTwoColumns(destination, embedded = false) {
  await page.waitForFunction(({ destination, embedded }) => {
    const current = document.getElementById('app').dataset.workspacePage;
    return embedded ? current === destination : !current && window.UI.page === destination;
  }, {destination, embedded});
  const main = page.locator(embedded ? '#app > #classmemo-tools' : '#app > #main');
  await main.waitFor();
  assert.equal(await page.locator('.cm-overview').isVisible(), false, destination + ' has no overview strip');
  assert.equal(await page.getByRole('button', {name:/^(展开|收起)课堂概况$/}).count(), 0);
  const bounds = await main.evaluate(el => {
    // A navigation can change the sidebar's width limit. Measure both edges
    // in one layout sample so a resize between Playwright calls cannot skew it.
    const sidebarRight = document.getElementById('cm-workstation-sidebar').getBoundingClientRect().right;
    const rect = el.getBoundingClientRect();
    return { sidebarRight, left:rect.left, right:rect.right, windowWidth:innerWidth };
  });
  assert(Math.abs(bounds.left - bounds.sidebarRight) <= 1, destination + ' starts at the sidebar: ' + JSON.stringify(bounds));
  assert(Math.abs(bounds.right - bounds.windowWidth) <= 1, destination + ' uses the entire available width');
  result.push({description:destination + ' uses two columns', ...bounds});
}
async function verifyDailyRail() {
  await viewport(1360);
  const rail = page.locator('#rail'), stage = page.locator('#stage'), scene = page.locator('#stageInner');
  await overview(true).waitFor();
  const railWidth = (await visibleBox(rail)).width;
  const stageWidth = (await visibleBox(stage)).width;
  const transform = await scene.evaluate(el => el.style.transform);
  await rail.locator('#todoNew').fill('下节课的待办草稿');
  await overview(true).press('Enter');
  assert.equal(await overview(false).getAttribute('aria-expanded'), 'false');
  assert.equal(await rail.isVisible(), false);
  const stripWidth = (await visibleBox(page.locator('.cm-overview'))).width;
  assert(stripWidth < 60 && stripWidth > 30);
  assert(Math.abs((await visibleBox(stage)).width - (stageWidth + railWidth + 1 - stripWidth)) <= 1);
  assert.notEqual(await scene.evaluate(el => el.style.transform), transform);
  await overview(false).press('Space');
  assert.equal(await rail.locator('#todoNew').inputValue(), '下节课的待办草稿');
  assert.equal((await visibleBox(stage)).width, stageWidth);
  await rail.locator('#todoNew').fill('');
  // Start with an open overview behind the embedded page.
  await side.getByRole('link', {name:'今日工作台', exact:true}).click();
  await verifyTwoColumns('today', true);
  await side.locator('[data-page="students"]').click();
  await verifyTwoColumns('students');
  await side.getByRole('link', {name:'科目资源', exact:true}).click();
  await verifyTwoColumns('resources', true);
  await side.locator('[data-page="homework"]').click();
  await verifyTwoColumns('homework');
  await side.locator('[data-page="settings"]:visible').first().click();
  await verifyTwoColumns('settings');
  await side.locator('[data-page="class"]').click();
  assert.equal(await overview(true).getAttribute('aria-expanded'), 'true');
  assert.equal((await visibleBox(stage)).width, stageWidth);
  await overview(true).click();
  await side.getByRole('link', {name:'待办与跟进', exact:true}).click();
  await verifyTwoColumns('todos', true);
  await side.locator('[data-page="class"]').click();
  assert.equal(await overview(false).getAttribute('aria-expanded'), 'false');

  await viewport(750);
  const compactWidth = (await visibleBox(stage)).width;
  await overview(false).click();
  assert.equal((await visibleBox(stage)).width, compactWidth);
  const panel = await visibleBox(rail), control = await visibleBox(overview(true));
  assert(panel.y >= control.y + control.height, 'the flyout leaves its close button in view');
  const progress = await rail.locator('.mini-bar + .num').evaluateAll(labels => labels.map(label => {
    const range = document.createRange();
    range.selectNodeContents(label);
    const rects = [...range.getClientRects()].filter(rect => rect.width && rect.height);
    return { text:label.textContent.trim(), lines:new Set(rects.map(rect => rect.top)).size };
  }));
  assert(progress.length > 0, 'the demo has class progress to measure');
  for (const fraction of progress) {
    assert.match(fraction.text, /^\d+\/\d+$/);
    assert.equal(fraction.lines, 1, fraction.text + ' fits on one line in the narrow overview');
  }
  result.push({description:'narrow classroom progress fractions', progress});
  assert(await rail.evaluate(el => el === document.activeElement));
  await page.keyboard.press('Escape');
  assert(await overview(false).evaluate(el => el === document.activeElement));
  await overview(false).click();
  result.push({description:'daily overview dock, keyboard, draft and narrow flyout', stageWidth, railWidth, compactWidth});

  await viewport(1360);
  await overview(false).waitFor();
  // A private layout change must not change the live student window.
  await page.locator('[data-act="cm-classroom"]').click();
  const opening = application.waitForEvent('window');
  await page.getByRole('button', {name:'窗口展示座位表'}).click();
  const viewer = await opening;
  const heading = viewer.getByRole('heading', {name:'我们的教室'});
  await heading.waitFor();
  await viewer.evaluate(() => {
    window.railCheckSnapshots = [];
    window.classmemoPresentation.subscribe(snapshot => window.railCheckSnapshots.push(snapshot.scenery?.sideSpace));
  });
  await viewer.waitForFunction(() => window.railCheckSnapshots.length);
  const publicSpaces = await viewer.evaluate(() => window.railCheckSnapshots.slice());
  await page.locator('#modalHost [data-act="modal-close"]').click();
  await overview(false).click();
  await overview(true).click();
  assert(await heading.isVisible());
  assert.deepEqual(await viewer.evaluate(() => window.railCheckSnapshots), publicSpaces);
  assert.equal(await viewer.locator('#rail, .rail-toggle, #todoNew').count(), 0);
  await viewer.close();
  await viewport(1200);
}
try {
  await open(); await viewport(1200);
  await page.locator('[data-m="demo"]').click(); await page.locator('[data-act="w-go"]').click();
  await page.locator('#stage .scene-svg').waitFor();
  // Drain the demo import before measuring the profile or focusing the divider.
  // Its SQLite change notification can otherwise replace the entire sidebar.
  await page.evaluate(async () => {
    await window.classmemoWorkbench.flush();
    await window.classmemoWorkbench.refresh();
  });
  await widthIs(200,'wide default'); await labelsVisible(true);
  const classSwitch = page.getByRole('button',{name:/^切换班级/});
  assert.equal(await page.locator('#clsBar button:visible').count(),1);
  await classSwitch.click();
  assert.equal(await page.getByRole('dialog',{name:'切换班级'}).locator('[data-act="cls-switch"]').count(),3);
  await page.keyboard.press('Escape');
  const teacherName = await page.evaluate(() => window.S.settings.teacher.name);
  const longName = '王老师 · 跨学科教学与研究共同体';
  const refreshProfile = name => page.evaluate(next => {
    const logo = document.querySelector('#cm-workstation-sidebar .brand-mark');
    window.S.settings.teacher.name = next;
    window.UI.refreshSide();
    return logo?.isConnected;
  },name);
  assert.equal(await refreshProfile(longName), true, 'updating a profile must retain the unchanged sidebar logo');
  assert(await side.getByRole('button',{name:longName+' 个人资料'}).isVisible());
  const label = side.locator('.me-name');
  assert(await label.evaluate(el => el.scrollWidth > el.clientWidth));
  await refreshProfile(teacherName);
  const previousView=await page.locator('#stageInner').evaluate(el=>el.style.transform);
  await drag(101,true,true); await widthIs(301,'pointer resize across background refresh');
  await page.waitForFunction(before=>document.querySelector('#stageInner').style.transform!==before,previousView);
  await drag(-210); await widthIs(64,'snap to icons'); await labelsVisible(false);
  await toggle('展开导航栏'); await widthIs(301,'restore last expanded width');
  await separator.focus();
  await page.evaluate(() => window.classmemoWorkbench.refresh());
  assert(await separator.evaluate(el => el === document.activeElement), 'background data refresh restores keyboard focus to the divider');
  await page.keyboard.press('ArrowRight'); await widthIs(317,'keyboard wider after refresh');
  await page.keyboard.press('Shift+ArrowLeft'); await widthIs(269,'keyboard narrower');
  await page.keyboard.press('Home'); await widthIs(64,'keyboard collapse');
  await page.keyboard.press('Enter'); await widthIs(269,'keyboard expand');
  await drag(100,false); await page.keyboard.press('Escape'); await page.mouse.up(); await widthIs(269,'cancel drag');
  await viewport(750); await widthIs(64,'narrow automatic');
  await toggle('展开导航栏'); await widthIs(228,'narrow manual expand'); await labelsVisible(true);
  await separator.focus(); await page.keyboard.press('End'); await widthIs(228,'narrow maximum retains 480px');
  assert.equal((await visibleBox(page.locator('#main'))).width, 480);
  await side.getByRole('link',{name:'成绩录入',exact:true}).click();
  await verifyTwoColumns('scores');
  assert.equal(await separator.getAttribute('aria-valuemax'), '270', 'only the classroom reserves its overview strip');
  const cell=page.locator('input.sc-in').first(); await cell.fill('74');
  await drag(-28); await widthIs(200,'resize during grade entry');
  assert.equal(await cell.inputValue(),'74'); assert(await cell.evaluate(n=>document.activeElement===n));
  await cell.press('Tab');
  await side.getByRole('link',{name:'今日工作台',exact:true}).click();
  await page.locator('#app > #classmemo-tools').waitFor(); await drag(-140); await widthIs(64,'embedded tools');
  await viewport(1200); await widthIs(269,'wide preference restored');
  await drag(-19); await widthIs(250,'width before restart');
  await side.locator('[data-page="class"]').click();
  await verifyDailyRail();
  await page.evaluate(()=>window.classmemoWorkbench.flush()); await windowHandle.dispose();
  await closeDesktop(application,displayServer); application=undefined; displayServer=undefined;
  await open(); await viewport(1200); await widthIs(250,'restart restores width');
  await side.locator('[data-page="class"]').click();
  await overview(true).waitFor();
  await viewport(1360); await overview(false).waitFor();
  await viewport(750); await overview(true).click();
  await viewport(750); await widthIs(64,'restart restores compact mode'); await labelsVisible(false);
  const touch=await page.context().newCDPSession(page);
  const b=await visibleBox(separator), x=Math.round(b.x+b.width/2), y=Math.round(b.y+b.height/2);
  await touch.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
  await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
  await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+148,y}]});
  await widthIs(212,'live touch drag');
  await touch.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]});
  await widthIs(64,'interrupted touch drag rolls back');
  await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
  await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+148,y}]});
  await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await widthIs(212,'touch drag from icon rail'); await labelsVisible(true);
  await touch.send('Emulation.setTouchEmulationEnabled',{enabled:false}); await touch.detach();
  await side.getByRole('link',{name:'课堂',exact:true}).click(); await page.locator('#stage .scene-svg').waitFor();
  await viewport(1200); await toggle('收起导航栏'); await widthIs(64,'explicit wide collapse');
  await page.evaluate(()=>window.UI.shell()); await widthIs(64,'survives shell replacement');
  assert.deepEqual(errors,[]); console.log(JSON.stringify(result,null,2));
} finally { await closeDesktop(application,displayServer); await rm(data,{recursive:true,force:true}); }
