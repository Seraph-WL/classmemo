// Exercise the settings UI and two cold restarts against a disposable workspace.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';
import { openSettings } from './fixtures/workstation-navigation.mjs';

const root = resolve(import.meta.dirname, '..');
const workspace = await mkdtemp(join(tmpdir(), 'cm-term-rollover-'));
const errors = [];
let application, displayServer, page;
async function launch() {
  ({ application, displayServer } = await launchDesktop(root, workspace));
  page = await application.firstWindow();
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
}
async function restart() {
  await page.evaluate(() => window.classmemoWorkbench.flush());
  await closeDesktop(application, displayServer);
  application = displayServer = undefined;
  await launch();
  await openSettings(page, 'terms');
}

const manager = () => page.locator('.cm-term-manager');
const click = name => manager().getByRole('button', { name, exact: true }).click();
const fields = ['hw', 'tt', 'ctt', 'changes', 'units', 'prog', 'attendance', 'attendanceByClass', 'points', 'duty'];
const read = () => page.evaluate(keys => {
  const { settings, classes, exams, termArchives = {}, termArchiveData = {} } = window.S;
  return JSON.parse(JSON.stringify({
    term: settings.term, end: settings.termEnd, grade: settings.grade,
    classes: classes.map(c => ({ id: c.id, name: c.name, seats: c.seats,
      students: c.students.map(({ id, no, name }) => ({ id, no, name })) })),
    exams, archives: Object.values(termArchives), contents: termArchiveData,
    active: Object.fromEntries(keys.map(k => [k, window.S[k]])),
  }));
}, fields);

async function rollover(name, start, end, promote) {
  const before = await read();
  await click('开启新学期');
  await manager().getByLabel('新学期名称').fill(name);
  await manager().getByLabel('开学日期').fill(start);
  await manager().getByLabel('结束日期').fill(end);
  if (promote) await click('按原班名升一级');
  await click('预览结转');
  const names = before.classes.map(c => promote ? c.name.replace(/^初二/, '初三') : c.name);
  assert.deepEqual(await manager().locator('li').allTextContents(),
    before.classes.map((c, i) => c.name + ' → ' + names[i] + ' · ' + c.students.length + ' 人'));
  assert.equal((await read()).archives.length, before.archives.length, 'preview must be reversible');
  // A delayed change event must leave the draft and preview intact.
  await page.evaluate(() => window.classmemoWorkbench.refresh());
  await click('返回修改');
  assert.equal(await manager().getByLabel('新学期名称').inputValue(), name);
  await click('预览结转');
  await click('确认归档并开启新学期');
  const heading = manager().getByRole('heading', { name, exact: true });
  const failure = manager().locator('[role="alert"]:not(:empty)');
  await heading.or(failure).waitFor();
  if (await failure.count()) assert.fail(await failure.innerText());
  return before.classes.map((c, i) => ({ ...c, name: names[i] }));
}

async function checkHistory(original, label) {
  const archive = manager().locator('.cm-term-archive').filter({ hasText: original.term }).filter({ hasText: label });
  await archive.locator(':scope > summary').click();
  const details = archive.locator('[data-term-details]');
  await details.waitFor();
  for (const cls of original.classes) {
    const tab = archive.getByRole('button', { name: cls.name, exact: true });
    await tab.click();
    assert.equal(await tab.getAttribute('aria-pressed'), 'true');
    const section = name => details.locator(':scope > details').filter({
      has: page.locator(':scope > summary').filter({ hasText: new RegExp('^' + name + ' · ') }),
    });
    const roster = section('学生名单');
    await roster.locator(':scope > summary').click();
    assert.deepEqual(await roster.locator('li').allTextContents(), cls.students.map(s => s.no + ' · ' + s.name));
    const exams = original.exams.filter(e => e.cids.includes(cls.id));
    const grades = section('成绩');
    const test = exams[0];
    assert.equal(await grades.locator('li').count(), exams.length);
    const row = grades.locator('li').filter({ hasText: test.name });
    await row.locator('summary').click();
    const student = cls.students.find(s => test.scores[s.id]);
    const [part, value] = Object.entries(test.scores[student.id])[0];
    assert((await row.locator('p').innerText()).includes(student.name + ' · ' + part + ' ' + value));
    const assignments = original.active.hw.filter(h => h.cid === cls.id);
    const homework = section('作业');
    await homework.locator(':scope > summary').click();
    assert.equal(await homework.locator('li').count(), assignments.length);
    const first = homework.locator('li').first();
    await first.locator('summary').click();
    const mark = assignments[0].st[student.id];
    const status = { ok: '已交', good: '优秀', redo: '需订正', miss: '未交' }[mark] || '未登记';
    assert((await first.locator('p').innerText()).includes(student.name + ' · ' + status));
    assert.equal(await section('教学进度').locator('li').count(), original.active.units.length);
    assert(await section('周课表').locator('li').count() > 0);
  }
  await archive.locator(':scope > summary').click();
}

try {
  await launch();
  await page.locator('[data-act="w-mode"][data-m="demo"]').click();
  await page.locator('[data-act="w-go"]').click();
  await page.locator('#stage .scene-svg').waitFor();
  await page.evaluate(() => window.classmemoWorkbench.flush());
  await openSettings(page, 'terms');
  const before = await read();
  assert.equal(before.classes.length, 3);
  assert(before.active.hw.length && before.active.units.length && Object.keys(before.active.tt).length);
  await click('仅归档当前学期');
  await click('取消');
  assert.deepEqual(await read(), before);
  await click('仅归档当前学期');
  await click('确认归档');
  await manager().locator('.cm-term-archive').waitFor();
  const snapshot = await read();
  assert.equal(snapshot.archives.length, 1);
  assert.equal(snapshot.archives[0].closed, false);
  assert.deepEqual(snapshot.active, before.active);
  const year = Number(before.end.slice(0, 4)) + (before.end.slice(5) < '09-01' ? 0 : 1);
  const autumn = year + ' 年秋季学期';
  const promoted = await rollover(autumn, year + '-09-01', (year + 1) + '-01-22', true);
  await restart();
  const after = await read();
  assert.equal(after.term, autumn);
  assert.equal(after.grade, '初三');
  assert.deepEqual(after.classes, promoted);
  assert.deepEqual(after.exams, before.exams);
  for (const key of fields) assert.equal(Object.keys(after.active[key] || {}).length, 0, key);
  assert.equal(after.archives.length, 2);
  for (const archive of after.archives) {
    assert.deepEqual(after.contents[archive.id + ':exams'], before.exams);
    for (const key of fields) {
      if (Object.keys(before.active[key] || {}).length) {
        assert.deepEqual(after.contents[archive.id + ':' + key], before.active[key], key);
      }
    }
  }
  await checkHistory(before, '仅归档');
  await checkHistory(before, '已结转');
  assert.deepEqual(await read(), after, 'reading either archive must leave the live term unchanged');

  // Simulate a newly imported exam, with a real zero that must be retained.
  const added = await page.evaluate(async date => {
    const { request } = window.classmemo;
    const cls = window.S.classes[0], pupil = cls.students[0];
    const exam = await request('entity.put', { kind: 'assessment', data: {
      title: '升班后第一次测验', date, classId: cls.id, maxScore: 100,
    } });
    await request('entity.put', { kind: 'score', data: {
      assessmentId: exam.id, classId: cls.id, studentId: pupil.id, score: 0, maxScore: 100, reviewed: true,
    } });
    await window.classmemoWorkbench.refresh();
    return { id: exam.id, student: pupil.name };
  }, year + '-10-01');
  // The safe refresh may wait for scrolling through the archive to finish.
  await page.waitForFunction(id => window.S.exams.some(exam => exam.id === id), added.id);
  await openSettings(page, 'terms');
  const spring = (year + 1) + ' 年春季学期';
  await rollover(spring, (year + 1) + '-02-15', (year + 1) + '-07-01', false);
  await restart();
  const final = await read();
  assert.equal(final.term, spring);
  assert.deepEqual(final.classes, promoted);
  assert.equal(final.archives.length, 3);
  const autumnArchive = final.archives.find(a => a.term === autumn);
  assert.deepEqual(autumnArchive.examIds, [added.id], 'a closed exam belongs to its original term only');
  assert.deepEqual(final.exams.map(e => e.id).sort(), [...before.exams.map(e => e.id), added.id].sort());
  const record = manager().locator('.cm-term-archive').filter({ hasText: autumn });
  await record.locator(':scope > summary').click();
  await record.locator('li summary').filter({ hasText: '升班后第一次测验' }).click();
  assert((await record.innerText()).includes(added.student + ' · 成绩 0'));
  await checkHistory(before, '已结转');
  assert.deepEqual(errors, []);
  console.log('PASS preview, read-only snapshot, promotion, two cold restarts, three original class histories, homework, timetables, progress and disjoint closed exam lists.');
} finally {
  await closeDesktop(application, displayServer);
  await rm(workspace, { recursive: true, force: true, maxRetries: 4 });
}
