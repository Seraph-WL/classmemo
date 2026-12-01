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
async function drag(delta,finish=true) {
  const b=await separator.boundingBox(), x=b.x+b.width/2, y=b.y+Math.min(215,b.height/2);
  await page.mouse.move(x,y); await page.mouse.down(); await page.mouse.move(x+delta,y,{steps:6});
  if(finish) await page.mouse.up();
}
async function widthIs(width,description) {
  await page.waitForFunction(w=>document.querySelector('#cm-workstation-sidebar')?.getBoundingClientRect().width===w,width);
  const actual=await page.evaluate(()=>{
    const main=document.querySelector('#app > #main'), active=document.querySelector('#app > #classmemo-tools') || main;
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
  for (const button of await side.locator('.nav a:visible,.nav-gh:visible,.cm-utility:visible,.me:visible,.cm-search-key:visible').all()) {
    assert((await button.getAttribute('aria-label'))?.trim());
    assert((await button.getAttribute('title'))?.trim());
  }
}
async function toggle(name) { await side.getByRole('button',{name,exact:true}).click(); }
function overview(open) { return page.getByRole('button', {name: open ? '收起今日概况' : '展开今日概况', exact:true}); }
async function verifyDailyRail() {
  await viewport(1360);
  const rail = page.locator('#rail'), stage = page.locator('#stage'), scene = page.locator('#stageInner');
  await overview(true).waitFor();
  const railWidth = (await rail.boundingBox()).width;
  const stageWidth = (await stage.boundingBox()).width;
  const transform = await scene.evaluate(el => el.style.transform);
  await rail.locator('#todoNew').fill('下节课的待办草稿');
  await overview(true).press('Enter');
  assert.equal(await overview(false).getAttribute('aria-expanded'), 'false');
  assert.equal(await rail.isVisible(), false);
  const stripWidth = (await page.locator('.cm-overview').boundingBox()).width;
  assert(stripWidth < 60 && stripWidth > 30);
  assert(Math.abs((await stage.boundingBox()).width - (stageWidth + railWidth + 1 - stripWidth)) <= 1);
  assert.notEqual(await scene.evaluate(el => el.style.transform), transform);
  await overview(false).press('Space');
  assert.equal(await rail.locator('#todoNew').inputValue(), '下节课的待办草稿');
  assert.equal((await stage.boundingBox()).width, stageWidth);
  await rail.locator('#todoNew').fill('');
  await overview(true).click();
  await side.locator('[data-page="students"]').click();
  await overview(false).click();
  const agenda = page.locator('#cm-daily-agenda');
  await agenda.getByRole('heading', {name:'今日课程'}).waitFor();
  const middleEdge = await page.locator('#main').evaluate(el => el.getBoundingClientRect().right);
  const railEdge = await agenda.evaluate(el => el.getBoundingClientRect().left);
  assert(Math.abs(middleEdge - railEdge) <= 1);
  await side.getByRole('link', {name:'科目资源', exact:true}).click();
  await page.locator('#app[data-workspace-page="resources"]').waitFor();
  assert(await agenda.isVisible());
  assert.equal(await rail.isVisible(), false);
  const toolsEdge = await page.locator('#app > #classmemo-tools').evaluate(el => el.getBoundingClientRect().right);
  assert(Math.abs(toolsEdge - railEdge) <= 1);
  await overview(true).click();
  await side.locator('[data-page="class"]').click();
  assert.equal(await overview(false).getAttribute('aria-expanded'), 'false');

  await viewport(750);
  const compactWidth = (await stage.boundingBox()).width;
  await overview(false).click();
  assert.equal((await stage.boundingBox()).width, compactWidth);
  const panel = await rail.boundingBox(), control = await overview(true).boundingBox();
  assert(panel.y >= control.y + control.height, 'the flyout leaves its close button in view');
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
  await page.getByRole('button', {name:'窗口投屏'}).click();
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
  await page.locator('#stage .scene-svg').waitFor(); await page.evaluate(()=>window.classmemoWorkbench.flush());
  await widthIs(200,'wide default'); await labelsVisible(true);
  const previousView=await page.locator('#stageInner').evaluate(el=>el.style.transform);
  await drag(101); await widthIs(301,'pointer resize');
  await page.waitForFunction(before=>document.querySelector('#stageInner').style.transform!==before,previousView);
  await drag(-210); await widthIs(64,'snap to icons'); await labelsVisible(false);
  await toggle('展开导航栏'); await widthIs(301,'restore last expanded width');
  await separator.focus(); await page.keyboard.press('ArrowRight'); await widthIs(317,'keyboard wider');
  await page.keyboard.press('Shift+ArrowLeft'); await widthIs(269,'keyboard narrower');
  await page.keyboard.press('Home'); await widthIs(64,'keyboard collapse');
  await page.keyboard.press('Enter'); await widthIs(269,'keyboard expand');
  await drag(100,false); await page.keyboard.press('Escape'); await page.mouse.up(); await widthIs(269,'cancel drag');
  await viewport(750); await widthIs(64,'narrow automatic');
  await toggle('展开导航栏'); await widthIs(228,'narrow manual expand'); await labelsVisible(true);
  await separator.focus(); await page.keyboard.press('End'); await widthIs(228,'narrow maximum retains 480px');
  assert.equal((await page.locator('#main').boundingBox()).width, 480);
  await side.getByRole('link',{name:'成绩录入',exact:true}).click();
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
  const b=await separator.boundingBox(), x=Math.round(b.x+b.width/2), y=Math.round(b.y+b.height/2);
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
