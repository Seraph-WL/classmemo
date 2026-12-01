import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';

const data = await mkdtemp(join(tmpdir(), 'classmemo-attendance-'));
const root = resolve(import.meta.dirname, '..');
let app, display, page;
const errors = [];
async function launch() {
  ({application: app, displayServer: display} = await launchDesktop(root, data));
  page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  page.on('pageerror', err => errors.push(err.message));
}
const flush = () => page.evaluate(() => window.classmemoWorkbench.flush());
try {
  await launch();
  await page.locator('[data-m=demo]').click();
  await page.locator('[data-act=w-go]').click();
  await page.locator('#stage .scene-svg').waitFor();
  await flush();
  const {cid, date, ids} = await page.evaluate(() => {
    const c = window.curCls(), date = window.todayStr();
    delete window.S.attendance[date];
    window.save(true);
    window.Cls.renderRail();
    return {cid: c.id, ids: c.students.map(s => s.id), date};
  });
  await flush();
  const railButton = page.getByRole('button', {name: '展开课堂概况'});
  if (await railButton.isVisible()) await railButton.click();
  const rail = page.locator('.cm-att-rail'), dock = page.locator('.cm-att-dock');
  assert.match(await rail.innerText(), new RegExp('待点名 '+ids.length+' 人'));
  await rail.getByRole('button', {name: '去点名'}).click();
  await dock.getByRole('button', {name:'按名单登记'}).click();
  let roster = page.locator('.cm-att-dialog');
  const row = id => roster.locator('[data-student="'+id+'"]');
  assert.equal(await row(ids[0]).locator('[aria-pressed=true]').count(),0);
  await row(ids[0]).getByRole('button',{name:'迟到'}).click();
  await row(ids[1]).getByRole('button',{name:'请假'}).click();
  assert.match(await roster.locator('[data-tally]').innerText(), new RegExp('实到 1 / '+ids.length+' · 待点名 '+(ids.length-2)));
  await roster.getByRole('button',{name:'关闭',exact:true}).click();
  await dock.getByRole('button',{name:'其余 '+(ids.length-2)+' 人出勤'}).click();
  assert.match(await rail.innerText(),/请假 1 · 缺勤 0 · 迟到 1/);
  assert.doesNotMatch(await rail.innerText(),/待点名/);
  const confirm = () => dock.getByRole('button',{name:'其余 '+(ids.length-2)+' 人出勤'});
  await dock.getByRole('button',{name:'撤销'}).click();
  assert.match(await rail.innerText(),new RegExp('待点名 '+(ids.length-2)));
  await confirm().click();
  await flush();
  const sheet = await page.evaluate(async ({cid,date}) =>
    (await window.classmemo.request('entity.list',{kind:'attendance',classId:cid,limit:500})).items.find(i=>i.data.date===date)?.data.students, {cid,date});
  assert.equal(sheet[ids[0]],'late');
  assert.equal(sheet[ids[1]],'leave');
  assert.equal(sheet[ids[2]],'present');
  assert.equal(Object.keys(sheet).length,ids.length);
  if (process.env.CLASSMEMO_ATTENDANCE_EVIDENCE) {
    await mkdir(process.env.CLASSMEMO_ATTENDANCE_EVIDENCE,{recursive:true});
    await rail.screenshot({path:join(process.env.CLASSMEMO_ATTENDANCE_EVIDENCE,'class-attendance.png'),scale:'css'});
  }
  await closeDesktop(app,display); app=display=undefined;
  await launch();
  await page.locator('#stage .scene-svg').waitFor();
  await page.locator('#dock [data-mode=att]').click();
  await page.locator('.cm-att-dock [data-act=cm-att-roster]').click();
  roster = page.locator('.cm-att-dialog');
  assert.equal(await row(ids[2]).getByRole('button',{name:'出勤'}).getAttribute('aria-pressed'),'true');
  assert.equal(await row(ids[1]).getByRole('button',{name:'请假'}).getAttribute('aria-pressed'),'true');
  assert.doesNotMatch(await roster.locator('[data-tally]').innerText(),/待点名/);
  await roster.getByRole('button',{name:'关闭',exact:true}).click();
  const to = await page.evaluate(sid => {
    const source = window.curCls();
    window.openStudentForm(source.students.find(s => s.id === sid), {});
    return window.S.classes.find(c => c.id !== source.id).id;
  }, ids[2]);
  await page.locator('#fCls').selectOption(to);
  await page.locator('[data-act=stu-save]').click();
  await flush();
  const transferred = await page.evaluate(async ({date, cid, to, sid}) => {
    const rows = (await window.classmemo.request('entity.list',{kind:'attendance',limit:500})).items;
    const mark = id => rows.find(r => r.data.classId === id && r.data.date === date)?.data.students[sid];
    return [mark(cid) ?? null, mark(to) ?? null, window.attOf(date, to)[sid] ?? null];
  }, {date, cid, to, sid:ids[2]});
  assert.deepEqual(transferred,['present',null,null], 'a transfer preserves the original roll and starts the new one unmarked');
  assert.deepEqual(errors,[]);
  console.log('Verified untouched date, individual exceptions, bulk presence, undo, canonical SQLite rows cold restart and a classroom transfer.');
} finally {
  await closeDesktop(app,display);
  await rm(data,{recursive:true,force:true});
}
