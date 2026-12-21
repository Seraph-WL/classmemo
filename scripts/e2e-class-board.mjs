import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';
import { openPage } from './fixtures/workstation-navigation.mjs';

const root = resolve(import.meta.dirname, '..');
const data = await mkdtemp(join(tmpdir(),'cm-class-board-'));
const { application, displayServer } = await launchDesktop(root,data);
const errors = [];
const evidence = process.env.CLASSMEMO_BOARD_PROOF === '1';
async function picker(file) {
  await application.evaluate(({dialog}, path) => {
    dialog.showSaveDialog = async (_owner, opts) => {
      globalThis.suggestedName = opts.defaultPath;
      return {canceled:false,filePath:path};
    };
  }, join(data,file));
}
async function png(path) {
  const bytes = await readFile(path);
  assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  assert.equal(bytes.readUInt32BE(16),1200);
  assert(bytes.readUInt32BE(20) >= 900 && bytes.length > 10000);
  assert.equal(bytes.subarray(-8,-4).toString(),'IEND');
  return bytes;
}
try {
  const page = await application.firstWindow();
  const win = await application.browserWindow(page);
  await win.evaluate(w => w.setContentSize(900,720));
  page.setDefaultTimeout(12_000);
  page.on('pageerror', e => errors.push(e.message));
  await page.locator('[data-act=w-mode][data-m=demo]').click();
  await page.locator('[data-act=w-go]').click();
  await page.locator('#stage .scene-svg').waitFor();
  await page.evaluate(()=>window.classmemoWorkbench.flush());
  const fixture = await page.evaluate(() => {
    const cls = window.curCls(), date = window.todayStr();
    const [a,b] = window.studentsOf(cls.id);
    a.name = '周星野';
    b.name = '陈小满';
    a.note = 'PRIVATE-FAMILY';
    window.S.records.push({id:'board-praise',date,cid:cls.id,sid:a.id,type:'表扬',text:'PRIVATE-OBSERVATION'});
    window.S.hw.push({id:'board-hw',cid:cls.id,date,title:'复习数轴',st:{[a.id]:'good'}});
    window.S.hw.push({id:'board-secret',cid:cls.id,date,title:'sk-forbiddenSecret',st:{}});
    window.S.hw.push({id:'board-sensitive',cid:cls.id,date,title:'陈小满 67.29，明天订正',st:{}});
    window.S.hw.push({id:'board-mark',cid:cls.id,date,title:'本次得分 96.73',st:{}});
    window.S.exams.push({id:'board-exam',cid:cls.id,cids:[cls.id],date,name:'几何练习',parts:[{name:'数学', full:100}],
      own:true, scores:{[a.id]:{数学:96.73},[b.id]:{数学:67.29}}});
    window.save();
    return { cls:cls.name, success:window.latestExam(cls.id)?.id, hr:cls.id === window.S.settings.hr };
  });
  assert.equal(fixture.success,'board-exam');
  await page.evaluate(()=>window.classmemoWorkbench.flush());
  await page.locator('[data-act=cm-classroom]').click();
  await page.locator('[data-cm=class-board]').click();
  const modal = page.locator('.cm-class-board');
  const fit = async selector => {
    const result = await page.locator(selector).evaluate(el => [el.scrollWidth <= el.clientWidth+1,
      ...[...el.querySelectorAll('.modal-body,.modal-foot,.cm-wall,.wall-page')].map(x=>x.scrollWidth<=x.clientWidth+1)]);
    assert(result.every(Boolean), selector + ' horizontal overflow');
  };
  const hide = modal.locator('[name=hide-score]');
  const save = modal.locator('[data-export-board]');
  await hide.waitFor();
  assert(await hide.isChecked());
  assert.match(await modal.locator('[data-board-preview]').innerText(),/周星野/);
  await hide.uncheck();
  assert.match(await modal.locator('[data-board-preview]').innerText(),/96\.73 分/);
  await hide.check();
  await fit('.cm-class-board');
  if (evidence) await page.screenshot({path:join(root,'docs/proofs/board-editor.png')});
  await modal.locator('[name=wall-theme]').selectOption('night');
  await modal.locator('.wall-night').waitFor();
  await modal.locator('[name=wall-theme]').selectOption('ink');
  await modal.locator('.wall-ink').waitFor();
  await page.emulateMedia({colorScheme:'dark'});
  await fit('.cm-class-board');
  await picker('board.html');
  await save.click();
  await modal.locator('[data-export-board]:enabled').waitFor();
  const file = join(data,'board.html');
  const source = await readFile(file, 'utf8');
  assert.match(source,/周星野/);
  assert.match(source,/复习数轴/);
  assert.match(source,/几何练习/);
  assert.doesNotMatch(source,/PRIVATE|陈小满 67|本次得分|sk-forbiddenSecret|API[_ -]?key|96\.73|67\.29|https?:\/\/|<link|src=/i);
  console.log('HTML source: 0 links, 0 keys, 0 private notes, 0 personal scores');
  await application.context().setOffline(true);
  const opened = application.waitForEvent('window');
  await application.evaluate(async ({BrowserWindow},path) => {
    const w = new BrowserWindow({width:900,height:720,show:false,webPreferences:{sandbox:true,nodeIntegration:false,contextIsolation:true,partition:'board-test'}});
    globalThis.boardTestWindow = w;
    w.webContents.session.enableNetworkEmulation({offline:true});
    await w.loadFile(path);
    w.show();
  }, file);
  const proof = await opened;
  proof.setDefaultTimeout(12000);
  proof.on('pageerror', e=>errors.push(e.message));
  const pos = proof.locator('#position');
  await proof.waitForFunction(() => document.querySelector('#position').textContent.startsWith('1 / '));
  const pages = await proof.locator('article').count();
  assert(pages >= 4);
  assert.equal(await proof.evaluate(()=>navigator.onLine),false);
  await proof.waitForFunction(()=>document.querySelector('#position').textContent.startsWith('2 / '));
  await proof.locator('#pause').click();
  assert.equal(await proof.locator('#pause').textContent(),'开始轮播');
  const seen = new Set();
  for (let i=0; i<pages; i++) {
    const slide = proof.locator('article:visible');
    const text = await slide.innerText();
    for (const name of ['今日班务','班主任月报','家长会汇报','荣誉表彰']) if (text.includes(name)) seen.add(name);
    assert.equal(await slide.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && el.scrollHeight<=el.clientHeight+1),true);
    if (text.includes('今日班务')) {
      const time = slide.locator('[data-deadline]');
      const before = await time.innerText();
      assert.match(before,/^\d\d:\d\d:\d\d$/);
      await delay(1250);
      assert.notEqual(await time.innerText(),before);
      if (evidence) await proof.screenshot({path:join(root,'docs/proofs/board-offline.png')});
    }
    await proof.locator('#next').click();
  }
  assert.equal(seen.size,4);
  assert.equal(await pos.innerText(),'2 / ' + pages);
  await proof.locator('article:visible').dblclick();
  await proof.waitForFunction(()=>!!document.fullscreenElement);
  assert.equal(await proof.locator('#full').innerText(),'退出全屏');
  // Closing the isolated test window directly avoids waiting for a macOS Spaces
  // transition while Electron is still entering native fullscreen.
  await application.evaluate(()=>globalThis.boardTestWindow.destroy());
  await application.context().setOffline(false);
  console.log('offline: 4 scenes, 10s autoplay, pause, countdown, double-click fullscreen ✓');
  for (const key of ['honors','day','families']) await modal.locator('[name=scene][value='+key+']').uncheck();
  await picker('month.html');
  await save.click();
  await modal.locator('[data-export-board]:enabled').waitFor();
  assert.doesNotMatch(await readFile(join(data,'month.html'),'utf8'), /周星野|陈小满|复习数轴|几何练习/);
  await modal.getByRole('button',{name:'取消'}).click();
  await openPage(page,'analysis');
  await page.locator('.an-page [data-act=an-scope][data-v=hr]').click();
  await page.locator('[data-assessment-export=feedback]').click();
  const feedback = page.locator('.cm-feedback-dialog');
  await feedback.locator('.cm-greeting summary').click();
  const names = await page.evaluate(()=>window.studentsOf(window.S.settings.hr).map(s=>s.name));
  assert.equal(names.length,46);
  const note = feedback.locator('[name=greeting]');
  await note.fill('你提出的问题很有意思，继续保持！');
  await feedback.locator('[data-step="1"]').click();
  assert.equal(await note.inputValue(),'');
  await feedback.locator('[data-step="-1"]').click();
  assert.match(await note.inputValue(),/很有意思/);
  await fit('.cm-feedback-dialog');
  if (evidence) await page.screenshot({path:join(root,'docs/proofs/greeting-editor.png')});
  await picker('single.png');
  await feedback.locator('[data-feedback=png]').click();
  await feedback.locator('[data-feedback=png]:enabled').waitFor();
  assert((await application.evaluate(()=>globalThis.suggestedName)).includes(names[0]));
  const single = await png(join(data,'single.png'));
  if (evidence) {
    const { copyFile } = await import('node:fs/promises');
    await copyFile(join(data,'single.png'),join(root,'docs/proofs/greeting.png'));
  }
  await application.evaluate(({dialog},folder) => {
    dialog.showOpenDialog = async () => ({canceled:false,filePaths:[folder]});
  },data);
  await feedback.locator('[data-feedback=png-batch]').click();
  await feedback.locator('[data-feedback=png-batch]:enabled').waitFor({timeout:30000});
  const dir = (await readdir(data)).find(file=>file.endsWith('-全班寄语卡'));
  assert(dir);
  const cards = (await readdir(join(data,dir))).sort();
  assert.equal(cards.length,names.length);
  for (let i=0; i<cards.length; i++) {
    assert(cards[i].includes(names[i]));
    const saved = await png(join(data,dir,cards[i]));
    if (i === 0) assert(saved.equals(single),'single and matching batch card must be pixel-identical');
    else assert(!saved.equals(single));
  }
  assert.deepEqual(errors,[]);
  console.log('PNG ' + single.subarray(0,8).toString('hex') + ' · single = matching batch item, ' + cards.length + ' named files ✓');
  console.log('PASS · class board and greeting cards');
} finally {
  await closeDesktop(application,displayServer);
  await rm(data,{recursive:true,force:true});
}
