import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';
import { openPage, openSettings } from './fixtures/workstation-navigation.mjs';

const root = resolve(import.meta.dirname, '..');
const folder = await mkdtemp(join(tmpdir(), 'cm-teaching-'));
let app, server;
try {
  ({ application: app, displayServer: server } = await launchDesktop(root, folder));
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(7500);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const windowHandle = await app.browserWindow(page);
  await windowHandle.evaluate((w) => w.setContentSize(1280, 720));
  const el = (selector) => page.locator(selector);
  const button = (name) => page.getByRole('button', { name, exact: true });
  const field = (name) => page.getByLabel(name, { exact: true });
  const go = (key) => openPage(page, key);
  const api = (method, params) =>
    page.evaluate(([method, params]) => window.classmemo.request(method, params), [method, params]);
  const flush = () => page.evaluate(() => window.classmemoWorkbench.flush());
  await el('[data-m=demo]').click();
  await el('[data-act=w-go]').click();
  await el('#stage .scene-svg').waitFor();
  await flush();
  assert.equal(await el('#app .side a[data-destination]').count(), 8);
  await openSettings(page, 'data');
  assert.equal(await el('#main .set-nav button').count(), 6);
  await button('导出完整备份').waitFor();
  await button('恢复完整备份').waitFor();
  assert.equal(await el('[data-act=backup], [data-chg=restore]').count(), 0);
  await assert.rejects(page.evaluate(() => window.classmemo.pickFiles('legacy')), /文件类型无效/);
  await assert.rejects(api('workspace.importLegacy', {}), /此操作需要通过应用的原生入口执行/);
  const reset = el('.cm-reset-data summary');
  assert.equal(await el('[data-act=wipe]').isVisible(), false);
  await reset.click();
  await el('[data-act=load-demo]').waitFor();
  await el('[data-act=wipe]').waitFor();
  await reset.click();

  const raw = await api('entity.put', {
    kind: 'record',
    data: {
      title: '原地确认示例',
      text: '课上讨论',
      source: 'text',
      status: 'pending',
      observationDraft: { observations: [{ summary: '能用两种方法验算', tags: [], todos: [] }] },
    },
  });
  await go('today');
  const input = field('快速添加待办');
  await input.fill('明天带三角尺');
  const options = el('.today-options');
  await options.getByRole('button', {name:'明天',exact:true}).click();
  const dueAt = await options.locator('[aria-pressed=true]').evaluate(() => {
    const next = new Date();
    next.setDate(next.getDate() + 1);
    return [next.getFullYear(),String(next.getMonth()+1).padStart(2,'0'),String(next.getDate()).padStart(2,'0')].join('-');
  });
  const [classId] = await options.locator('select').selectOption({index:1});
  await go('timetable');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /继续编辑|取消/ })
    .first()
    .click();
  assert.equal(await input.inputValue(), '明天带三角尺');
  await input.press('Enter');
  await page.waitForFunction(
    () =>
      document.querySelector('#classmemo-tools').shadowRoot.querySelector('.today-quick input')?.value === '',
  );
  const quickTodos = await api('entity.list', { kind: 'todo', query: '明天带三角尺' });
  assert.equal(quickTodos.total, 1);
  assert.equal(quickTodos.items[0].data.dueAt, dueAt);
  assert.equal(quickTodos.items[0].data.classId, classId);
  assert.equal(await options.locator('select').inputValue(), '');
  assert.equal(await options.locator('[aria-pressed=true]').count(), 0);
  await button('原地确认示例').click();
  await button('确认归档').click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  assert.equal((await api('entity.get', { id: raw.id })).data.status, 'confirmed');
  assert.equal(await el('#app').getAttribute('data-workspace-page'), 'today');
  console.log('Today, draft guard and backup controls passed');

  await go('timetable');
  const period = el('[data-act=tt-cell]').filter({ hasText: '班' }).first();
  const date = await period.getAttribute('data-date');
  const pid = await period.getAttribute('data-pid');
  const cid = await period.locator('.slot b').innerText();
  const slot = await page.evaluate(
    ([date, pid]) => window.classmemoWorkbench.daySchedule(date).find((p) => p.id === pid),
    [date, pid],
  );
  await period.click();
  await button('备这节课').click();
  await field('课程标题').fill('工作流测试课');
  assert.equal(await field('关联班级').inputValue(), slot.classId);
  assert.equal(await field('开始时间').inputValue(), slot.start);
  assert.equal(await field('结束时间').inputValue(), slot.end);
  await field('关联课题').selectOption({ label: '11.1 与三角形有关的线段' });
  const unitId = await field('关联课题').inputValue();
  await field('备课与课堂内容').fill('先复习，再交流。');
  await button('保存课程').click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  const lesson = (await api('entity.list', { kind: 'lesson', query: '工作流测试课' })).items[0];
  assert.equal(lesson.data.periodId, pid);
  assert.equal(lesson.data.date, date);
  await go('timetable');
  await period.getByRole('img',{name:'已备课',exact:true}).waitFor();
  await period.click();
  await el('.cm-slot-plans').getByText('先复习，再交流。').waitFor();
  await button('打开课件').click();
  assert.equal(await field('课件名称').inputValue(), lesson.data.title);
  await field('学生可见正文').fill('举例说明。');
  await button('保存课件').click();
  await page.getByText('课件已保存到这节课程').waitFor();
  await go('progress');
  const rawClass = await page.evaluate((name) => window.S.classes.find((c) => c.name === name).id, cid);
  const check = el('[data-act="pg-cell"][data-u="' + unitId + '"][data-c="' + rawClass + '"]');
  if (await page.evaluate(([c, uid]) => !!window.S.prog[c]?.[uid], [rawClass, unitId])) {
    await check.click();
    await el('[data-act=pg-undo]').click();
  }
  await check.click();
  // A weekend opens the upcoming week. Record the actual completion date.
  await check.click();
  await el('#pgDate').fill(date);
  await el('[data-act=pg-date-ok]').click();
  await flush();
  const updated = await api('entity.get', { id: lesson.id });
  assert.equal(updated.data.status, 'completed');
  assert.equal(updated.data.slides[0].body, '举例说明。');
  await check.click();
  await el('[data-act=pg-undo]').click();
  await flush();
  assert.equal((await api('entity.get', { id: lesson.id })).data.status, 'planned');
  await go('timetable');
  await period.getByRole('img',{name:'已备课，已挂课件'}).waitFor();
  await go('lessons');
  await el('.cm-plan-slot').first().waitFor();
  await go('courseware');
  await button('打开课件').click();
  assert.equal(await field('学生可见正文').inputValue(), '举例说明。');
  console.log('Timetable → lesson → slides → progress → undo passed');

  await go('scores');
  const examNav = el('#app > .cm-sections');
  assert.deepEqual(await examNav.locator('button').allTextContents(), ['作业', '考试与成绩']);
  const currentTab = examNav.locator('[aria-current=page]');
  assert.equal(await currentTab.isEnabled(), true);
  assert.equal(await el('#scGrid .page-head [data-act=score-import]').count(), 0);
  assert.equal(await el('.cm-score-tools [data-act=score-import]').isVisible(), true);
  const tab = (key) => el('[data-exam-tab=' + key + ']').click();
  await el('[data-act=sc-cls]').nth(1).click();
  const context = () => page.evaluate(() => [window.Sc.exam, window.Sc.cid]);
  const original = await context();
  await tab('feedback');
  await el('[data-exam-feedback]').getByRole('cell').first().waitFor();
  assert.equal(await el('.panel[data-exam-feedback]').count(), 1);
  assert.equal(await el('#scGrid :is([data-act=score-import], [data-act=score-export])').count(), 0);
  await tab('analysis');
  assert.equal(await currentTab.textContent(), '考试与成绩');
  assert.equal(await el('.an-page .page-head [data-page=scores]').count(), 0);
  await currentTab.click();
  assert.equal(await el('[data-exam-tab=analysis]').getAttribute('aria-current'), 'page');
  assert.deepEqual(await page.evaluate(() => [window.An.exam, window.An.cid]), original);
  await tab('entry');
  assert.deepEqual(await context(), original);
  await tab('mark');
  await el('.cm-paper-link').waitFor();
  assert.equal(await el('.cm-paper-link select').count(), 0);
  await button('新建答案卡').click();
  assert.deepEqual(await page.evaluate(() => window.QK.cids), [original[1]]);
  assert.equal(
    await el('#qkTitle').inputValue(),
    await page.evaluate(() => window.examById(window.Sc.exam).name),
  );
  await el('[data-act=qk-save]').click();
  await el('#qmMain').waitFor();
  assert.equal(await currentTab.textContent(), '考试与成绩');
  assert.equal(await page.evaluate(() => window.paperById(window.QM.pid).pub.exam), original[0]);
  await tab('feedback');
  const feedbackDialog = page.getByRole('dialog', { name: '编辑评语与错题' });
  await button('编辑评语与错题').first().click();
  await el('.question-pick input').first().check();
  await field('教师评语').fill('留意分式分母');
  await button('保存评语与错题').click();
  await feedbackDialog.waitFor({ state: 'hidden' });
  await el('[data-exam-feedback]').getByText('留意分式分母', { exact: true }).first().waitFor();
  await button('编辑评语与错题').first().click();
  assert.equal(await el('.question-pick input').first().isChecked(), true);
  await feedbackDialog.getByRole('button', { name: '取消' }).click();
  await feedbackDialog.waitFor({ state: 'hidden' });
  await tab('entry');
  assert.deepEqual(await context(), original);
  await tab('mark');
  await el('#qmMain').waitFor();
  assert.equal(await currentTab.textContent(), '考试与成绩');
  await tab('entry');
  await flush();
  const exam = await api('entity.put', {
    kind: 'assessment',
    data: { classId: slot.classId, title: '保留原考试名称', date, maxScore: 100 },
  });
  await page.evaluate(() => window.classmemoWorkbench.refresh());
  await el('[data-act=exam-pick][data-id="' + exam.id + '"]').click();
  if (await el('[data-exam-tab=mark]').getAttribute('aria-current') !== 'page') await tab('mark');
  await button('关联并批改').click();
  await el('#qmMain').waitFor();
  assert.equal(await currentTab.textContent(), '考试与成绩');
  assert.equal(await page.evaluate(() => window.paperById(window.QM.pid).pub.exam), exam.id);
  const sid = await page.evaluate(() => {
    const u = window,
      p = u.paperById(u.QM.pid),
      cls = u.clsById(u.QM.cid);
    const sid = cls.students[0].id;
    u.ensureMark(p.id, cls.id).rows[sid] = {
      a: p.items.map(() => ''),
      g: p.items.map((i) => i.score),
      src: 'hand',
      at: Date.now(),
    };
    u.save(true);
    u.renderQmMain();
    return sid;
  });
  await el('[data-act=qm-import]').click();
  await el('[data-chg=qm-imp][data-k=ex]').check();
  await el('[data-act=qm-import-ok]').click();
  await tab('entry');
  await flush();
  assert.equal(await page.evaluate((id) => window.stuTotal(window.examById(window.Sc.exam), id), sid), 100);
  const saved = await api('entity.get', { id: exam.id });
  assert.equal(saved.data.title, exam.data.title);
  assert.equal(saved.data.date, date);
  assert.ok(saved.data.paperId);
  const paperId = await page.evaluate(() => window.examById(window.Sc.exam).paper);
  await go('qpaper');
  await el('[data-act=qp-pick][data-id="' + paperId + '"]').click();
  await el('[data-act=qp-pub]').click();
  await button('查看考试').click();
  assert.deepEqual(await context(), [exam.id, rawClass]);
  await flush();
  assert.equal((await api('entity.get', { id: exam.id })).data.maxScore, 100);
  await go('qpaper');
  await el('[data-act=qp-pick][data-id="' + paperId + '"]').click();
  await el('[data-act=qp-del]').click();
  await el('#modalHost').getByText('删除', { exact: true }).last().click();
  await flush();
  const retained = await api('entity.get', { id: exam.id });
  assert.equal(retained.data.paperId, undefined);
  await go('scores');
  assert.equal(await page.evaluate((id) => window.stuTotal(window.examById(window.Sc.exam), id), sid), 100);
  await tab('mark');
  await button('新建答案卡').waitFor();
  console.log('Exam context, feedback, analysis and linked paper import passed');

  await go('qbank');
  const selectQuestion = el('.q-card [data-chg=qb-sel]').first();
  const questionId = await selectQuestion.getAttribute('data-id');
  await selectQuestion.click();
  await button('关联教材章节').click();
  const chapterForm = el('.cm-chapter-form');
  await chapterForm.locator('[name=stage]').selectOption('初中');
  await chapterForm.locator('[name=grade]').fill('八年级');
  await chapterForm.locator('[name=edition]').fill('示例教材');
  await chapterForm.locator('[name=volume]').fill('上册');
  await chapterForm.locator('[name=chapter]').fill('第十四章');
  await button('保存关联').click();
  await flush();
  await page.evaluate(() => window.classmemoWorkbench.refresh());
  const byChapter = async (card) => {
    if (card === '.qp-bq') await el('.cm-chapter-picker summary').click();
    const filters = el('.cm-chapter-filters');
    await filters.locator('[name=edition]').selectOption('示例教材');
    await filters.locator('[name=volume]').selectOption('数学 · 八年级 · 上册');
    await filters.locator('[name=chapter]').selectOption('第十四章');
    await filters.locator('[name=confirmed]').click();
    await el(card).getByText(/题目关联.*第十四章/).first().waitFor();
    assert.equal(await el(card).count(), 1);
    assert.equal(await el(card + ' [data-id]').first().getAttribute('data-id'), questionId);
    await button('清除教材筛选').click();
    assert.ok((await el(card).count()) > 1);
  };
  await byChapter('.q-card');
  await go('qpaper');
  await byChapter('.qp-bq');
  assert.deepEqual(errors, []);
  console.log('Confirmed textbook filters passed in both the bank and paper builder');
} finally {
  await closeDesktop(app, server);
  await rm(folder, { recursive: true, force: true });
}
