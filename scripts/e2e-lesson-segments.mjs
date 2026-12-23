import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';
import { openPage } from './fixtures/workstation-navigation.mjs';

const root = resolve(import.meta.dirname, '..');
const data = await mkdtemp(join(tmpdir(),'cm-segments-'));
const { application, displayServer } = await launchDesktop(root,data);
try {
  const page = await application.firstWindow();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(9000);
  const win = await application.browserWindow(page);
  await win.evaluate(w=>w.setContentSize(900,720));
  const button = name => page.getByRole('button',{name,exact:true});
  const field = name => page.getByLabel(name,{exact:true});
  const go = () => openPage(page,'lessons');
  const title='有理数的比较';
  const find = async () => page.evaluate(async query => (await window.classmemo.request('entity.list',{kind:'lesson',query})).items[0].data,title);
  await page.getByLabel('任教班级').fill('验收一班');
  await button('建立班级并进入').click();
  await page.locator('#stage .scene-svg').waitFor();
  // Simulate an existing record with the original lesson and slide fields only.
  const legacy = await page.evaluate(()=>window.classmemo.request('entity.put',{kind:'lesson',data:{
    title:'旧教案验收', date:window.todayStr(), startTime:'14:00', endTime:'14:40',
    status:'planned', subject:'英语', content:'复习日常用语', slides:[{title:'对话',body:'Hi',notes:'旧教师备注'}]
  }}));
  const oldRecord=()=>page.evaluate(id=>window.classmemo.request('entity.get',{id}),legacy.id);
  const original=await oldRecord();
  assert.equal(Object.hasOwn(original.data,'segments'),false);
  await go();
  await page.getByRole('tab',{name:'课程列表'}).click();
  const legacyCard=page.locator('.record-card').filter({hasText:'旧教案验收'});
  await legacyCard.getByRole('button',{name:'查看备课'}).click();
  assert.match(await page.locator('.lesson-plan-summary strong').innerText(),/40 \/ 40 分钟/);
  await button('取消').click();
  await legacyCard.getByRole('button',{name:'打开课件'}).click();
  await button('分环节倒计时').click();
  assert.match(await field('当前环节').locator('option:checked').textContent(),/听说热身/);
  await button('结束计时').click();
  assert.deepEqual(await oldRecord(),original);
  console.log('legacy: pre-segment SQLite lesson → plan → deck → timer · row and revision unchanged');
  await go();
  await button('安排课程').click();
  await field('课程标题').fill(title);
  await field('学科').fill('数学');
  await field('开始时间').fill('09:00');
  await field('结束时间').fill('09:40');
  await field('备课与课堂内容').fill('第二页课堂活动');
  assert.equal(await field('课后反思').isVisible(),false);
  await page.locator('.lesson-plan-steps summary').click();
  assert.match(await field('环节 2 名称').inputValue(),/推理/);
  await field('课型模板').selectOption('讲评课');
  await field('环节 1 分钟').fill('10');
  await page.locator('.lesson-plan-summary .over').waitFor();
  await button('按比例调到正好').click();
  assert.match(await page.locator('.lesson-plan-summary strong').innerText(), /40 \/ 40 分钟 · 正好/);
  assert(await page.locator('.modal-body:visible').last().evaluate(e=>e.scrollWidth<=e.clientWidth+1));
  await button('保存并制作课件').click();
  await field('课件名称').waitFor();
  assert.equal((await find()).segments.reduce((s,r)=>s+r.minutes,0),40);
  await button('保存课件').click();
  await page.getByText('课件已保存到这节课程').waitFor();
  await go();
  await page.getByRole('tab',{name:'课程列表'}).click();
  await page.locator('.record-card').filter({hasText:title}).getByRole('button',{name:'查看备课'}).click();
  await page.locator('.lesson-plan-steps summary').click();
  await field('环节 1 分钟').fill('1');
  await field('环节 1 课件页').selectOption('1');
  await field('环节 2 课件页').selectOption('0');
  const plan = page.locator('.lesson-plan');
  for (const colorScheme of ['dark','light']) {
    await page.emulateMedia({colorScheme,reducedMotion:'reduce'});
    assert(await plan.evaluate((el,scheme)=>matchMedia('(prefers-color-scheme: '+scheme+')').matches &&
      el.scrollWidth<=el.clientWidth+1 && document.documentElement.scrollWidth<=innerWidth,colorScheme),'plan overflow '+colorScheme);
    if (process.env.CLASSMEMO_LESSON_PROOF==='1' && colorScheme==='dark') {
      await page.getByText('课件已保存到这节课程',{exact:true}).waitFor({state:'hidden'});
      await plan.scrollIntoViewIfNeeded();
      await page.screenshot({path:join(root,'docs/proofs/lesson-plan.png')});
    }
  }
  await page.locator('.lesson-plan').getByRole('button',{name:'分环节倒计时'}).click();
  const timer=page.locator('.lesson-clock');
  await timer.waitFor();
  assert.equal(await field('学生可见正文').inputValue(),'第二页课堂活动');
  await button('暂停计时').click();
  const paused=await timer.locator('time').innerText();
  await page.waitForTimeout(1050);
  assert.equal(await timer.locator('time').innerText(),paused);
  const preview=page.getByRole('region',{name:'学生画面预览'});
  await preview.getByText('第二页课堂活动').waitFor();
  assert.equal(await page.locator('.deck-pages button').nth(1).getAttribute('aria-current'),'page');
  await button('继续计时').click();
  await timer.getByText('还剩 30 秒以内').waitFor({timeout:35000});
  await button('暂停计时').click();
  await timer.getByText('已暂停').waitFor();
  await button('下一环节').click();
  assert.equal(await field('本页标题').inputValue(),title);
  assert.equal(await page.locator('.deck-pages button').first().getAttribute('aria-current'),'page');
  assert.doesNotMatch(await preview.innerText(),/第二页课堂活动|时间到|还剩/);
  assert.equal(application.windows().length,1);
  console.log('local: timer step 1 → 2 changes the selected slide 2 → 1, one window, no timer cues in the preview');
  assert.equal(await field('学生可见正文').inputValue(),'');
  assert.equal(await field('当前环节').inputValue(),'1');
  assert(await timer.evaluate(e=>e.scrollWidth<=e.clientWidth+1));
  for (const colorScheme of ['dark','light']) {
    await page.emulateMedia({colorScheme,reducedMotion:'reduce'});
    assert(await timer.evaluate((el,scheme)=>matchMedia('(prefers-color-scheme: '+scheme+')').matches &&
      el.scrollWidth<=el.clientWidth+1 && document.documentElement.scrollWidth<=innerWidth,colorScheme),'timer overflow '+colorScheme);
  }
  await button('结束计时').click();
  await timer.waitFor({state:'detached'});
  assert.deepEqual(errors,[]);
  console.log('PASS 900x720 lesson preset, overflow → 40 minutes, saved bindings, real 30-second warning, pause and slide jumps');
} finally {
  await closeDesktop(application,displayServer);
  await rm(data,{recursive:true,force:true});
}
