import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';

const root = resolve(import.meta.dirname, '..'), data = await mkdtemp(join(tmpdir(), 'cm-roster-import-'));
let app, server;
try {
  ({ application: app, displayServer: server } = await launchDesktop(root, data));
  const page = await app.firstWindow();
  await page.locator('#wClass').fill('初二（1）班、初二（2）班');
  await page.locator('[data-act="w-go"]').click();
  await page.locator('#stage .scene-svg').waitFor();
  await page.locator('.side [data-page="students"]').click();
  const open = () => page.locator('[data-act="stu-import"]:visible').first().click();
  const field = page.locator('#impText'), submit = page.locator('[data-act="imp-go"]');
  const count = () => page.evaluate(() => window.S.classes.flatMap(c => c.students).length);
  const table = '姓名,学号,班级,生日\n姓名甲,001,,40968\n姓名甲,002,初二(1)班,2012/02/29\n姓名甲,,初二(1)班,2012.02.29\n姓名乙,001,初二(2)班,';
  await open(); await field.fill(table); await submit.click();
  assert.equal(await count(), 4);
  const saved = () => page.evaluate(() => window.S.classes.map(c => c.students.map(s => [s.name, s.no, s.birthday])));
  const snapshot = await saved();
  assert.deepEqual(snapshot[0], [['姓名甲','001','2012-02-29'], ['姓名甲','002','2012-02-29'], ['姓名甲','003','2012-02-29']]);
  await open();
  await field.fill('姓名,学号,班级,生日\n可导入,099,,\n错误班,010,不存在班,\n重号,001,,\n日期错,011,,2012-02-31');
  assert(await submit.isDisabled());
  const problems = await page.locator('#cmRosterIssues li').allTextContents();
  assert.match(problems[0], /第 3 行.*不存在班/);
  assert.match(problems[1], /第 4 行.*学号 001/);
  assert.match(problems[2], /第 5 行.*生日/);
  await page.evaluate(() => window.UI.act['imp-go']());
  assert.deepEqual(await saved(),snapshot);
  await field.fill(['姓名,班级', ...Array.from({length: 55}, (_, i) => '学生' + i + ',未知班级')].join('\n'));
  assert.equal(await page.locator('#cmRosterIssues li').count(), 4);
  await page.locator('#cmRosterMore').click();
  assert.equal(await page.locator('#cmRosterIssues li').count(), 24);
  await field.fill(table); assert.equal(await page.locator('#impInfo').innerText(), '新增 0 人 · 重复 4 行');
  assert(await page.locator('#cmRosterMore').isHidden());
  await submit.click(); assert.deepEqual(await saved(), snapshot);
  // Changing just the destination must refresh validation even when the CSV text stays the same.
  await open(); await field.fill('学号,姓名\n001,姓名乙');
  assert(await submit.isDisabled());
  await page.locator('#impCls').selectOption({label:'初二（2）班'});
  assert(await submit.isEnabled()); assert.match(await page.locator('#impInfo').innerText(),/重复 1 行/);
  await submit.click(); await page.evaluate(() => window.classmemoWorkbench.flush());
  assert.deepEqual(await saved(), snapshot);
  await open(); await page.locator('#impCls').selectOption({ label: '初二（1）班' });
  await field.fill('姓名\n仅姓名'); await submit.click();
  await open(); await page.locator('#impCls').selectOption({ label: '初二（1）班' });
  await field.fill('姓名,性别,家庭结构\n有资料,女,双亲家庭'); await submit.click();
  const row = name => page.locator('tr[data-act="open-stu"]').filter({ has: page.getByText(name, { exact: true }) });
  assert.equal(await row('仅姓名').locator('td').nth(2).innerText(), '—');
  assert.equal(await row('有资料').locator('td').nth(2).innerText(), '女');
  for (const [name, gender, family] of [['仅姓名', '', ''], ['有资料', 'F', '双亲家庭']]) {
    await row(name).click();
    const drawer = page.locator('#drawerHost');
    if (!gender) assert.doesNotMatch(await drawer.locator('.dr-meta').innerText(), /[男女]/);
    await drawer.locator('[data-act="stu-edit"]').click();
    assert.equal(await page.locator('#fGender .on').getAttribute('data-g'), gender);
    assert.equal(await page.locator('#fFam').inputValue(), family);
    await page.locator('[data-act="stu-save"]').click();
    await page.evaluate(() => window.UI.closeDrawer());
  }
  await page.locator('[data-act="stu-add"]:visible').first().click();
  await page.locator('#fName').fill('手动添加');
  assert.equal(await page.locator('#fGender .on').getAttribute('data-g'), '');
  assert.equal(await page.locator('#fFam').inputValue(), '');
  await page.locator('[data-act="stu-save"]').click();
  const facts = await page.evaluate(() => {
    const c = window.S.classes[0], get = name => c.students.find(s => s.name === name);
    const unknown = get('仅姓名'), manual = get('手动添加'), known = get('有资料');
    const download = window.downloadFile;
    let csv;
    try { window.downloadFile = (_name, body) => { csv = body; }; window.UI.act['stu-export'](); }
    finally { window.downloadFile = download; }
    const exported = window.parseTable(csv);
    return {
      values: [unknown, manual, known].map(s => [s.gender, s.family]),
      unknown: window.hrStudentContext(unknown) + window.studentContext(unknown) + window.hrStuCardHTML(unknown) + window.stuCardHTML(unknown),
      known: window.hrStudentContext(known),
      csv: ['仅姓名','有资料'].map(name => exported.find(r => r[2] === name)[3]),
      classSummary: window.classContext(c.id) + window.hrClassContext(),
    };
  });
  assert.deepEqual(facts.values, [['', ''], ['', ''], ['F', '双亲家庭']]);
  assert.deepEqual(facts.csv, ['', '女']);
  assert.doesNotMatch(facts.unknown, /性别：男|男生|双亲家庭/);
  assert.match(facts.known, /性别：女/); assert.match(facts.known, /家庭：双亲家庭/);
  assert.match(facts.classSummary, /男 0，女 1，性别未登记 5/);
  await page.locator('[data-act="cls-new"]:visible').first().click();
  await page.locator('#cfName').fill('粘贴班');
  await page.locator('#cfRoster').fill('速录甲、速录乙\n08 速录丙 男');
  await page.locator('[data-act="cf-save"]').click();
  assert.deepEqual(await page.evaluate(() => window.S.classes.find(c => c.name === '粘贴班').students.map(s => s.gender)), ['', '', 'M']);
  console.log('Verified atomic roster import, class resolution, source row errors, duplicate numbers and names, Excel birthdays, destination changes and repeat imports.');
} finally {
  await closeDesktop(app, server);
  await rm(data, {recursive:true,force:true});
}
