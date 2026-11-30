import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';

const root = resolve(import.meta.dirname, '..');
const dir = join(root, '.superpowers/evidence/interaction');
const data = await mkdtemp(join(tmpdir(), 'cm-interaction-'));
await mkdir(dir, { recursive: true });
let app, server;
try {
  ({application: app, displayServer: server} = await launchDesktop(root, data));
  const page = await app.firstWindow();
  page.setDefaultTimeout(16000);
  await page.emulateMedia({colorScheme:'light'});
  const frame = async (name) => page.screenshot({path:join(dir, name + '.png'), animations:'disabled'});
  const setSize = async (width,height) => app.evaluate(({BrowserWindow}, size) =>
    BrowserWindow.getAllWindows()[0].setContentSize(...size), [width,height]);
  await page.locator('#wClass').waitFor();
  const geometry = async (select, label) => {
    const png = await select.screenshot({scale:'css'}), img = await loadImage(png);
    const ctx = createCanvas(img.width,img.height).getContext('2d');
    ctx.drawImage(img,0,0);
    await writeFile(join(dir, label+'-select.png'),png);
    const {data} = ctx.getImageData(0,0,img.width,img.height);
    const rows = [];
    for (let y = 2; y < img.height - 2; y++) for (let x = 7; x < img.width - 38; x++) {
      const offset=(y*img.width+x)*4;
      if (Math.max(data[offset], data[offset+1], data[offset+2]) < 125) { rows.push(y); break; }
    }
    assert(rows.length > 3, label + ' shows selected text');
    const delta = (rows[0]+rows.at(-1))/2 - (img.height-1)/2;
    assert(Math.abs(delta) <= 3, label + ' text centre offset ' + delta);
    return delta;
  };
  await page.waitForFunction(()=>!document.querySelector('.classmemo-startup'));
  await page.locator('#welcome').evaluate(async el=>{await Promise.allSettled(el.getAnimations().map(a=>a.finished));});
  const centres = {stage: await geometry(page.locator('#wStage'), '学段')};
  assert.equal(await page.title(), 'ClassMemo');
  assert.equal(await page.locator('#welcome h1').innerText(), 'ClassMemo');
  assert.equal(await page.locator('#welcome .sign').count(),0);
  await frame('02-onboarding');
  await page.locator('#wName').fill('验收老师');
  const windowState = () => app.evaluate(({BrowserWindow}) => {
    const w=BrowserWindow.getAllWindows()[0];return {visible:w.isVisible(),full:w.isFullScreen()};
  });
  for (const full of process.platform === 'darwin' ? [false,true] : []) {
    if (full) await app.evaluate(({BrowserWindow}) => new Promise(done => {
      const w=BrowserWindow.getAllWindows()[0];w.once('enter-full-screen',done);w.setFullScreen(true);
    }));
    await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].close());
    for (let i=0;i<45 && (await windowState()).visible;i++) await new Promise(r=>setTimeout(r,80));
    assert.deepEqual(await windowState(),{visible:false, full:false});
    await app.evaluate(({app})=>app.emit('activate'));
    await page.waitForFunction(()=>document.visibilityState === 'visible');
    assert.equal(await page.locator('#wName').inputValue(),'验收老师');
  }
  await page.locator('[data-act="w-mode"][data-m="demo"]').click();
  await page.locator('[data-act="w-go"]').click();
  await page.locator('#stage .scene-svg').waitFor();
  await page.evaluate(()=>window.classmemoWorkbench.flush());
  await page.locator('[data-act="cm-classroom"]').click();
  await page.locator('#modalHost [data-cm="feedback"]').click();
  const students = page.locator('#modalHost [name="student"]');
  centres.student = await geometry(students, '学生');
  await frame('03-class-feedback');
  const reason = page.locator('#cm-reason'), first = await students.inputValue();
  const choice = page.locator('#modalHost [data-cm="reason"]').first();
  await choice.click(); await choice.click();
  assert.equal(await reason.inputValue(), '');
  await reason.fill('用两种方法解释同一道题');
  await students.selectOption({index:1});
  assert.equal(await reason.inputValue(), '');
  await students.selectOption(first);
  assert.equal(await reason.inputValue(), '用两种方法解释同一道题');
  await page.locator('#modalHost [data-act="modal-close"]').click();
  for (const width of [720, 1024, 1440]) {
    await setSize(width,760);
    await page.evaluate(()=>window.UI.go('settings'));
    assert(await page.evaluate(()=>document.body.scrollWidth <= innerWidth),'settings overflow at '+width);
  }
  await page.emulateMedia({colorScheme:'dark', reducedMotion:'reduce'});
  await page.locator('[data-act="cm-records"]').first().click();
  await page.getByRole('heading',{name:'课堂记录',exact:true}).waitFor();
  await page.getByRole('button',{name:'新建文字记录'}).click();
  await page.getByLabel('记录内容',{exact:true}).fill('未保存的观察'.repeat(40));
  if (process.platform === 'darwin') {
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());
    await app.evaluate(({app})=>app.emit('activate'));
  }
  assert.equal(await page.getByLabel('记录内容',{exact:true}).inputValue(),'未保存的观察'.repeat(40));
  const main = page.locator('.classmemo-tools-content');
  assert.equal(await main.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(32, 35, 34)');
  const activeAnimations = await page.evaluate(() => document.getAnimations()
    .filter(animation => animation.playState === 'running' && animation.effect?.getTiming().duration > 1)
    .map(animation => ({ name: animation.animationName || animation.transitionProperty || animation.id,
      target: animation.effect?.target?.className, duration: animation.effect?.getTiming().duration })));
  assert.deepEqual(activeAnimations, [], 'reduced motion should suppress transitions after reactivating the window');
  await setSize(720,640); await frame('04-dark-draft');
  await page.getByRole('dialog').getByRole('button',{name:'关闭',exact:true}).last().click();
  await page.getByRole('button',{name:'放弃修改',exact:true}).click();
  const longText='下载的原件可以在科目资源中阅读。'.repeat(45);
  await page.evaluate(t=>window.UI.toast(t), longText);
  const notice=page.locator('body > .toast');
  await notice.locator('summary').click();
  assert.equal(await notice.locator('details .cm-toast-message').innerText(),longText);
  await notice.getByRole('button',{name:'关闭提示'}).click();
  assert.equal(await notice.count(),0);
  await page.evaluate(() => {
    let delayed = false;
    window.UI.register('test-reading-position', {
      render(main) {
        const view = document.createElement('div');
        view.className = 'page scroll';
        const content = document.createElement('div');
        main.replaceChildren(view);
        const showContent = () => { content.style.height = '2400px'; view.append(content); };
        if (delayed) setTimeout(showContent, 100);
        else showContent();
        delayed = true;
      },
    });
    window.UI.go('test-reading-position');
    document.querySelector('#main > .page').scrollTop = 600;
    window.UI.go('students');
    window.UI.go('test-reading-position');
  });
  await page.waitForFunction(() => document.querySelector('#main > .page')?.scrollTop === 600);
  await page.evaluate(() => {
    window.UI.go('students');
    window.UI.go('test-reading-position');
    document.querySelector('#main > .page').dispatchEvent(new Event('wheel'));
  });
  await page.waitForFunction(() => document.querySelector('#main > .page')?.scrollHeight >= 2400);
  assert.equal(await page.locator('#main > .page').evaluate(el => el.scrollTop), 0);
  await page.emulateMedia({reducedMotion:'no-preference',colorScheme:'light'});
  await setSize(1200,800);
  await page.locator('#app .side [data-page="students"]').first().click();
  const list=page.locator('#main .page').first();
  await list.waitFor(); await page.bringToFront();
  const perf=await list.evaluate(async list=>{
    const times=[];
    let prev=0;
    await new Promise(done=>{
      function step(t) {
        if(prev) times.push(t-prev);
        prev=t;
        list.scrollTop = (Math.sin(times.length / 20) + 1) * (list.scrollHeight-list.clientHeight)/2;
        if(times.length<120) requestAnimationFrame(step);else done();
      }
      requestAnimationFrame(step);
    });
    times.sort((a,b)=>a-b);
    return {frames:times.length,medianMs:times[60],p95Ms:times[114],over33ms:times.filter(t=>t>33.4).length,
      viewport:[innerWidth,innerHeight],scrollRange:list.scrollHeight-list.clientHeight};
  });
  assert(perf.scrollRange>0);
  await writeFile(join(dir,'measured.json'),JSON.stringify({centres, rosterScroll:perf},null,2));
  console.log('Window lifecycle, draft retention, light/dark, reduced motion, long notices, select pixel centres and roster frame timing verified.',JSON.stringify({centres,perf}));
} finally {
  await closeDesktop(app,server);
  await rm(data,{recursive:true,force:true,maxRetries:4,retryDelay:100});
}
