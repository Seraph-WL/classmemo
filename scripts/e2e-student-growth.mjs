import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';

const root = resolve(import.meta.dirname, '..');
const data = await mkdtemp(join(tmpdir(), 'cm-student-growth-'));
const evidence = process.env.CLASSMEMO_STUDENT_EVIDENCE;
if (evidence) await mkdir(evidence, {recursive:true});
let application, displayServer;
try {
  ({application, displayServer} = await launchDesktop(root, data));
  const page = await application.firstWindow();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(7500);
  const handle = await application.browserWindow(page);
  const drawer = page.locator('#drawerHost .drawer');
  const tab = key => drawer.locator('[data-act=dr-tab][data-tab=' + key + ']');
  const feed = drawer.getByRole('region', {name:'成长时间线'});
  const filter = name => feed.getByRole('button', {name, exact:true});
  const check = async key => {
    const overflow = await drawer.evaluate(el => {
      const body = el.querySelector('#drBody');
      return body.scrollWidth - body.clientWidth;
    });
    assert(overflow <= 1, key + ' overflows drawer by ' + overflow);
    if (evidence) await drawer.screenshot({path:join(evidence, key + '.png'), animations:'disabled', scale:'css'});
  };
  await page.locator('[data-act=w-mode][data-m=demo]').click();
  await page.locator('[data-act=w-go]').click();
  await page.locator('#stage .seat[data-sid]').first().waitFor();
  const sid = await page.locator('#stage .seat[data-sid]').first().getAttribute('data-sid');
  const other = await page.locator('#stage .seat[data-sid]').nth(1).getAttribute('data-sid');
  assert(other && other !== sid);
  const title = await page.evaluate(async ({sid,other}) => {
    const u = window;
    const date = u.todayStr();
    const attendance = u.S.attendance[date] ??= {};
    attendance[sid] = 'late';
    u.save(true);
    await u.classmemoWorkbench.flush();
    const scores = await u.classmemo.request('entity.list', {kind:'score', studentId:sid});
    const score = scores.items[0];
    if (!score) throw Error('Missing demo score');
    const exam = await u.classmemo.request('entity.get', {id:score.data.assessmentId});
    await u.classmemo.request('entity.put', {id:score.id,kind:'score', data:{...score.data, comment:'能写清演算过程'}, expectedRevision:score.revision});
    const {items:[otherScore]} = await u.classmemo.request('entity.list', {kind:'score', studentId:other});
    if (!otherScore) throw Error('Missing second demo score');
    await u.classmemo.request('entity.put', {id:otherScore.id,kind:'score', data:{...otherScore.data, comment:'能独立检验答案'}, expectedRevision:otherScore.revision});
    await u.classmemoWorkbench.refresh();
    if (u.attOf(date)[sid] !== 'late') throw Error('The attendance fixture was not persisted');
    return exam.data.title;
  }, {sid,other});
  await page.locator('#stage .seat[data-sid="' + sid + '"]').hover();
  await page.locator('#hcard.on [data-act=open-stu]').click();
  await tab('records').click();
  await feed.waitFor();
  assert.equal(await feed.getByRole('tab').count(), 0);
  assert.equal(await feed.getByRole('group', {name:'筛选成长记录'}).getByRole('button').count(), 5);
  await feed.getByText('迟到', {exact:true}).first().waitFor();
  await check('growth-light');
  await handle.evaluate(w => w.setContentSize(900,720));
  await page.emulateMedia({colorScheme:'dark', reducedMotion:'reduce'});
  await check('growth-dark');
  const compact = await drawer.locator('.cm-growth-add').evaluate(el => {
    const rect = selector => el.querySelector(selector).getBoundingClientRect();
    return {
      height:el.offsetHeight,
      buttonAligned:Math.abs(rect('#recText').bottom - rect('button').bottom) < 2,
      inputWidth:rect('#recText').width,
    };
  });
  assert(compact.height <= 180 && compact.buttonAligned && compact.inputWidth > 110, JSON.stringify(compact));
  await filter('考勤').click();
  await feed.getByText('迟到', {exact:true}).first().waitFor();
  assert.equal(await feed.locator('.tl-item').count(), 0);
  await filter('协作').click();
  await feed.getByText('还没有收到或发出的协作记录').waitFor();
  await filter('跟进').click();
  await filter('观察').click();
  await feed.getByLabel('观察标签', {exact:true}).waitFor();
  await filter('全部').click();
  await drawer.locator('#recText').fill('能说清推理步骤');
  await drawer.locator('#recText').press('Enter');
  await feed.getByText('能说清推理步骤', {exact:true}).waitFor();
  await tab('comments').click();
  await drawer.getByRole('heading', {name:'阶段小结'}).waitFor();
  assert(await drawer.locator('#cmtText').isVisible());
  assert.equal(await feed.count(), 0);
  await check('growth-comments');
  await tab('scores').click();
  const score = drawer.getByRole('region', {name:'考试评语与错题'});
  await score.getByText(/能写清演算过程/).waitFor();
  assert(!(await score.innerText()).includes('能独立检验答案'));
  await score.getByText(title).waitFor();
  await score.scrollIntoViewIfNeeded();
  await check('growth-scores');
  await tab('records').click();
  await feed.getByText('能说清推理步骤', {exact:true}).waitFor();
  await page.evaluate(({sid, other}) => {
    // Exercise delayed lookup after rapidly switching students.
    window.openStudent(sid, 'records');
    window.openStudent(other, 'records');
  }, {sid, other});
  await drawer.locator('[data-student-timeline="' + other + '"]').waitFor();
  await filter('观察').click();
  await feed.getByLabel('观察标签', {exact:true}).waitFor();
  await feed.locator('.timeline-item').first().or(feed.getByText('还没有课堂观察')).first().waitFor();
  assert(!(await feed.innerText()).includes('能说清推理步骤'));
  await tab('scores').click();
  await score.getByText(/能独立检验答案/).waitFor();
  assert(!(await score.innerText()).includes('能写清演算过程'));
  assert.deepEqual(errors, []);
  console.log('PASS single student feed, filters, keyboard entry, comments, assessment feedback, compact drawer', compact);
} finally {
  await closeDesktop(application, displayServer);
  await rm(data, {recursive:true, force:true, maxRetries:4});
}
