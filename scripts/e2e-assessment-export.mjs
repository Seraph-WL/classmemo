import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';
import { openPage } from './fixtures/workstation-navigation.mjs';
import { normalizePdfText } from './fixtures/pdf-text.mjs';

const root = resolve(import.meta.dirname, '..');
const data = await mkdtemp(join(tmpdir(), 'classmemo-assessment-export-'));
const evidence = process.env.CLASSMEMO_ASSESSMENT_EVIDENCE;
if (evidence) await mkdir(evidence, { recursive: true });
const compact = value => normalizePdfText(value);
let application, displayServer;

async function exportPdf(button, name, roster) {
  const path = join(data, name + '.pdf');
  // Replace only the native file chooser. Electron renders, prints and writes the actual PDF.
  await application.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, path);
  await button.click();
  let bytes;
  for (let attempt = 0; attempt < 150; attempt++) {
    bytes = await readFile(path).catch(error => { if (error.code !== 'ENOENT') throw error; });
    if (bytes?.subarray(-32).includes('%%EOF')) break;
    await delay(100);
  }
  assert(bytes?.subarray(-32).includes('%%EOF'), name + ' PDF was not written');
  if (evidence) await copyFile(path, join(evidence, name + '.pdf'));
  const pdf = await getDocument({ data: new Uint8Array(bytes) }).promise;
  try {
    if (roster) {
      assert.equal(pdf.numPages, roster.length, name + ' needs exactly one page per student');
      const pages = [];
      for (let i = 1; i <= pdf.numPages; i++) {
        const sheet = await pdf.getPage(i);
        const { width, height } = sheet.getViewport({ scale: 1 });
        assert(Math.abs(width - 595) < 2 && Math.abs(height - 842) < 2, 'A4 portrait');
        pages.push(compact((await sheet.getTextContent()).items.map(t => t.str || '').join('')));
      }
      return pages;
    }
    assert.equal(pdf.numPages, 1, name + ' demo should fit a single sheet');
    const sheet = await pdf.getPage(1);
    const { width, height } = sheet.getViewport({ scale: 1 });
    assert(Math.abs(width - 595) < 2 && Math.abs(height - 842) < 2, 'A4 portrait');
    if (name.endsWith('-brief')) {
      const operators = await sheet.getOperatorList();
      assert(operators.fnArray.includes(OPS.constructPath), 'report has vector artwork');
    }
    return compact((await sheet.getTextContent()).items.map(t => t.str || '').join(''));
  } finally { await pdf.destroy(); }
}

try {
  ({ application, displayServer } = await launchDesktop(root, data));
  const page = await application.firstWindow();
  page.setDefaultTimeout(15_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.locator('[data-act="w-mode"][data-m="demo"]').click();
  await page.locator('[data-act="w-go"]').click();
  await page.locator('#stage .scene-svg').waitFor();
  await page.evaluate(() => window.classmemoWorkbench.flush());
  const { hr, own, names } = await page.evaluate(() => {
    const hr = window.S.settings.hr;
    const own = window.S.classes.find(c => c.id !== hr).id;
    const students = window.S.classes.flatMap(c => c.students);
    for (const [index, s] of students.entries()) {
      s.familyNote = 'PRIVATEFAMILY';
      s.note = 'PRIVATENOTE';
      s.aliases = ['PRIVATEALIAS'];
      s.no = 'PRIVATENO' + s.no;
      // Unique, fixed-width names let every page exclude every other pupil.
      s.name = '测试学生' + String(index + 1).padStart(3, '0');
    }
    window.save();
    return { hr, own, names: students.map(s => s.name) };
  });
  await page.evaluate(() => window.classmemoWorkbench.flush());
  await openPage(page, 'analysis');
  for (const [scope, cid] of [['hr', hr], ['own', own]]) {
    await page.locator('.an-page [data-act="an-scope"][data-v="' + scope + '"]').click();
    if (scope === 'own') {
      await page.locator('.an-cls [data-act="an-cls"][data-c="' + cid + '"]').click();
      await page.locator('.an-strip .an-card:not(.ov):not(.nodata)').first().click();
    }

    // The homeroom overview shows the last multi-subject test. The subject
    // detail view must use the explicitly chosen exam and class.
    const expected = await page.evaluate(({ scope, cid }) => {
      const hr = scope === 'hr';
      const exam = hr ? window.hrLatest() : window.examById(window.An.exam);
      const stats = hr ? window.hrStats(exam) : window.exStats(exam, cid);
      const rows = hr ? stats.table : stats.rows;
      const parts = hr ? stats.subs : stats.parts;
      const near = key => {
        const threshold = window.thrLine(stats.full, key);
        return rows.filter(r => r.total < threshold && r.total >= threshold - stats.full * .05).length;
      };
      const student = rows.find(r => parts.every(p => Number.isFinite(r.subs[p.name])));
      return {
        exam: exam.name, className: window.clsById(cid).name, subject: hr ? '全科' : window.ownName(),
        n: rows.length, full: stats.full, pass: near('pass'), good: near('good'),
        name: window.stuById(student.sid).name, number: window.stuById(student.sid).no, total: Number(student.total.toFixed(2)),
        roster: window.studentsOf(cid).map(s => ({
          name: s.name, sid: s.id, total: hr ? window.hrTotalOf(exam, s.id) : window.stuTotal(exam, s.id),
        })),
        scores: parts.map(p => [p.name, Number(student.subs[p.name].toFixed(2)), p.full]),
      };
    }, { scope, cid });

    const brief = await exportPdf(page.locator('[data-assessment-export="brief"]'), scope + '-brief');
    for (const part of ['学情简报', expected.exam, expected.className, expected.subject, '成绩分布',
      '参考人数' + expected.n + '人', '及格临界' + expected.pass + '人', '优秀临界' + expected.good + '人',
      scope === 'hr' ? '各科得分率' : '分项得分率']) assert(brief.includes(compact(part)), part);
    assert(!names.some(name => brief.includes(compact(name))), 'no student names in the class report');
    assert.doesNotMatch(brief, /PRIVATE|排名|名次|学号/);

    await page.locator('[data-assessment-export="feedback"]').click();
    const select = page.locator('[name="assessment-recipient"]');
    const pdf = page.getByRole('button', {name:'导出此人 PDF', exact:true});
    const preview = page.getByLabel('反馈条预览');
    const search = page.getByRole('searchbox', { name: '查找学生' });
    const batch = page.getByRole('button', {name:'导出全班 PDF', exact:true});
    assert(await pdf.isEnabled(), 'the first recipient is preselected');
    assert.equal(await select.inputValue(), expected.roster[0].sid);
    assert((await preview.inputValue()).includes(expected.roster[0].name));
    assert.match(await select.locator('option').first().textContent(), /PRIVATENO/, 'the source contains the private number');
    await page.locator('[data-step="1"]').click();
    assert.equal(await select.inputValue(), expected.roster[1].sid);
    await page.keyboard.press('Alt+ArrowLeft');
    assert.equal(await select.inputValue(), expected.roster[0].sid);
    await search.fill('not-a-student');
    assert.equal(await preview.inputValue(), '');
    assert(await pdf.isDisabled());
    assert(await batch.isDisabled());
    await search.fill(expected.number);
    assert((await preview.inputValue()).includes(expected.name));
    // Cancellation of the batch chooser must preserve both the selected
    // student and the individual preview. There is no automatic sharing.
    const beforeCancel = [await select.inputValue(), await preview.inputValue()];
    await application.evaluate(({dialog}) => {
      dialog.showSaveDialog = async () => ({ canceled: true });
    });
    await batch.click();
    await page.locator('[data-feedback=batch]:enabled').waitFor();
    assert.deepEqual([await select.inputValue(), await preview.inputValue()], beforeCancel);
    assert(await pdf.isEnabled());
    const pages = await exportPdf(batch, scope + '-batch', expected.roster);
    for (const [index, text] of pages.entries()) {
      const recipient = expected.roster[index];
      assert(text.includes(compact(recipient.name)), 'correct name on page ' + (index + 1));
      assert(text.includes(compact(expected.className)), 'correct class on page ' + (index + 1));
      if (recipient.total != null) assert(text.includes(compact(Number(recipient.total.toFixed(2)) + '/' + expected.full)), 'correct total on page ' + (index + 1));
      assert(!names.some(name => name !== recipient.name && text.includes(compact(name))), 'no other student on page ' + (index + 1));
      assert.doesNotMatch(text, /PRIVATE|排名|名次|学号|平均分|临界|优秀率|及格率/);
    }
    console.log(scope, 'verified', pages.length, 'A4 pages, one student per page');
    await search.fill(expected.name);
    const option = select.locator('option').filter({ hasText: expected.number + ' · ' }).first();
    await select.selectOption(await option.getAttribute('value'));
    const slip = await exportPdf(pdf, scope + '-slip');
    assert.match(slip, /个人成绩反馈条/);
    for (const text of [slip, compact(await preview.inputValue())]) {
      for (const part of [expected.exam, expected.className, expected.subject, expected.name,
        '总分' + expected.total + '/' + expected.full]) assert(text.includes(compact(part)), part);
      assert(!names.some(name => name !== expected.name && text.includes(compact(name))), 'only the chosen student appears');
      assert.doesNotMatch(text, /PRIVATE|排名|名次|学号|平均分|临界|优秀率|及格率/);
    }
    for (const [part, score, full] of expected.scores) assert(slip.includes(compact(part + score + full)), part);
    await page.keyboard.press('Escape');
    await select.waitFor({ state: 'detached' });
  }
  assert.deepEqual(errors, []);
  console.log('Verified four A4 reports, threshold counts, recipient selection, personal scores and private-field exclusion.');
} finally {
  await closeDesktop(application, displayServer);
  await rm(data, { recursive: true, force: true });
}
