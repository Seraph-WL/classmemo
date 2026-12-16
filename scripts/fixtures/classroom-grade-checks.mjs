import assert from 'node:assert/strict';

export async function verifyClassroomGrades(page, application, chooser) {
  const { current, previous, ids } = await page.evaluate(() => {
    const cls = window.curCls();
    const ids = cls.students.slice(0, 10).map(student => student.id);
    const lastDate = window.gradeExams(cls).at(-1).date;
    const makeExam = (id, days, marks) => ({
      id, date: window.addDays(lastDate, days), name: '课堂成绩显示验证' + days, type: '单元测', cids: [cls.id],
      parts: [{ name: '笔试', full: 100 }, { name: '口试', full: 20 }],
      scores: Object.fromEntries(ids.flatMap((sid, i) => {
        const mark = marks[i];
        if (mark === undefined) return [];
        const row = mark === null ? { 笔试: null, 口试: null } : { 笔试: Math.min(mark, 100), 口试: Math.max(0, mark - 100) };
        return [[sid, row]];
      })),
    });
    const previous = makeExam('cm-seat-grade-previous', 1, [50, 110, 100, 90, 80, null, undefined, 70, 60]);
    const current = makeExam('cm-seat-grade-current', 2, [115.5, 115.5, 90, 89.5, 0, null, undefined, 110, 105]);
    current.scores[ids[9]] = { 笔试: 45 };
    window.S.exams.push(previous, current);
    window.S.settings.thr.pass = 75;
    window.save(true);
    window.renderDock();
    return { current: current.id, previous: previous.id, ids };
  });
  const dock = page.locator('#dock');
  const scores = dock.getByRole('button', { name: '分数', exact: true });
  const ranks = dock.getByRole('button', { name: '班内名次', exact: true });
  const seat = i => page.locator('#stage .seat[data-sid="' + ids[i] + '"]');
  const label = i => seat(i).locator('.cm-grade-value').textContent();
  const observations = dock.getByRole('button', { name: '近期表现', exact: true });
  assert.equal(await observations.getAttribute('aria-pressed'), 'true');
  assert.doesNotMatch(await page.locator('#stage').textContent(), /115\.5分|第1名/);
  await scores.click();
  await chooser.selectOption(current);
  assert.equal(await scores.getAttribute('aria-pressed'), 'true');
  assert.match(await dock.innerText(), /满分\s*120/);
  assert.match(await dock.innerText(), /及格线\s*90/);
  // All of the information below must still be legible with colour removed.
  const grayscale = await page.addStyleTag({ content: '#stage { filter: grayscale(1); }' });
  assert.equal(await label(0), '115.5分');
  assert.equal(await label(4), '0分');
  assert.equal(await label(5), '缺考');
  assert.match(await label(6), /未录/);
  assert.match(await label(9), /暂|部分|已录/);
  const bar = i => seat(i).locator('.cm-seat-grade').evaluate(marker => {
    const track = marker.querySelector('.cm-grade-track'), pass = marker.querySelector('.cm-grade-pass');
    const fill = marker.querySelector('.cm-grade-fill');
    return { fraction: fill.getBBox().width / track.getBBox().width, threshold: (pass.x1.baseVal.value - track.getBBox().x) / track.getBBox().width };
  });
  const atPass = await bar(2), below = await bar(3);
  assert(Math.abs(atPass.threshold - 0.75) < 0.01);
  assert(Math.abs(atPass.fraction - atPass.threshold) < 0.01);
  assert(below.fraction < below.threshold);
  assert.equal((await bar(4)).fraction, 0);
  assert.equal(await seat(5).locator('.cm-grade-track').count(), 0);
  assert.equal(await seat(6).locator('.cm-grade-track').count(), 0);
  assert.equal(await seat(9).locator('.cm-grade-track').count(), 0);
  await grayscale.evaluate(style => style.remove());

  const opening = application.waitForEvent('window');
  await page.locator('[data-act="cm-classroom"]').click();
  await page.getByRole('button', { name: '全屏展示座位表', exact: true }).click();
  const viewer = await opening;
  const leave = viewer.getByRole('button', { name: '退出全屏', exact: true });
  await leave.waitFor();
  await viewer.locator('.room-plan .seat.has').first().waitFor();
  assert.equal(await viewer.locator('.cm-seat-grade').count(), 0);
  assert.doesNotMatch(await viewer.locator('body').textContent(), /115\.5分|课堂成绩显示验证/);
  await leave.click();
  await viewer.close();

  await ranks.focus();
  await page.keyboard.press('Enter');
  assert.equal(await ranks.getAttribute('aria-pressed'), 'true');
  assert(await ranks.evaluate(button => button === document.activeElement));
  // A refresh deferred while the picker was open may complete after switching modes.
  await page.evaluate(() => window.classmemoWorkbench.refresh());
  assert(await ranks.evaluate(button => button === document.activeElement), 'refresh keeps the current grade mode focused');
  assert.equal(await label(0), '第1名');
  assert.equal(await label(1), '第1名');
  assert.match(await seat(0).locator('.cm-grade-trend').textContent(), /↑\s*6/);
  await chooser.focus();
  await chooser.selectOption(previous);
  assert(await chooser.evaluate(select => select === document.activeElement));
  assert.equal(await label(0), '第7名', 'changing exam retains the selected metric and recomputes the rank');
  const description = await seat(0).locator(':scope > title').textContent();
  assert.match(description, /50分/);
  assert.match(description, /第7名/);
  assert.doesNotMatch(description, /115\.5分/);
  await seat(0).hover();
  // The standard hover card opens after a short delay and refers to the latest exam.
  await assert.rejects(page.locator('#hcard.on').waitFor({ timeout: 650 }), { name: 'TimeoutError' });
  await scores.focus();
  await page.keyboard.press('Space');
  assert.equal(await label(0), '50分');
}
