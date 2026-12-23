import { exportBoardHtml } from './offline-board.mjs';
import { switchClass } from './class-switcher.mjs';
import assert from 'node:assert/strict';

export async function verifyClassroomDuty({ page, application, capture }) {
  const privateSign = page.locator('#stage .duty-board');
  const longName = '阿依古丽·艾合买提·阿卜杜拉';
  const monday = new Date(2026, 10, 30, 12);
  await page.clock.setSystemTime(monday);
  const fixture = await page.evaluate(name => {
    const cls = window.curCls(), [first, second] = cls.students;
    const old = { duty: window.S.duty[cls.id], name: first.name };
    first.name = name;
    window.S.duty[cls.id] = { 1: [first.id, 'removed-student', first.id], 2: [second.id] };
    window.save(); window.drawScene();
    return { cid: cls.id, first: first.id, second: second.id, peer: second.name, old };
  }, longName);
  const openTools = () => page.locator('[data-act="cm-classroom"]').click();
  const closeModal = () => page.locator('#modalHost .modal-head [data-act="modal-close"]').click();
  const dayFile = includeDuty => exportBoardHtml(application, page, { scenes:['day'], includeDuty });
  const caption = page.locator('#dock .cm-duty-caption');
  try {
    await privateSign.waitFor();
    assert((await privateSign.textContent()).includes('今日值日'));
    await privateSign.click();
    await page.locator('#dutyBody .today').waitFor();
    assert.equal(await page.locator('#dutyBody .today .duty-chip').count(), 1, 'removed and duplicate IDs are ignored');
    assert((await page.locator('#dutyBody .today .duty-chip').textContent()).includes(longName));
    await closeModal();
    const hidden = await dayFile(false);
    assert(!hidden.includes(longName), 'names are private until explicitly included in this file');
    assert(hidden.includes('请查看班级值日表'));
    const mondayFile = await dayFile(true);
    assert(mondayFile.includes(longName) && !mondayFile.includes(fixture.peer));
    assert(!mondayFile.includes('removed-student'));
    assert.equal(mondayFile.split(longName).length, 2, 'only one copy of the full name');
    assert.equal(await privateSign.locator('text').filter({ hasText: longName }).count(), 0, 'long names fit inside the wall sign');
    assert.equal(await privateSign.evaluate(board => {
      const a = board.getBoundingClientRect();
      return Array.from(document.querySelectorAll('#stage [data-seat]')).some(seat => {
        const b = seat.getBoundingClientRect();
        return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
      });
    }), false);
    await capture(page, 'duty-homeroom');
    await privateSign.focus();
    await page.keyboard.press('Enter');
    await page.locator('#dutyBody .today [data-act="duty-del"]').click();
    await page.waitForFunction(() => document.querySelector('#stage .duty-board')?.textContent.includes('今日未安排'));
    await page.locator('#dutyBody .today [data-act="duty-plus"]').click();
    await page.locator('#dutyBody .today [data-chg="duty-add"]').selectOption(fixture.first);
    await page.locator('#dutyBody .today .duty-chip').filter({hasText:longName}).waitFor();
    await closeModal();

    // The teacher view rolls over at midnight. The previously exported file stays fixed.
    await page.clock.setSystemTime(new Date(2026, 11, 1, 0, 1));
    await page.waitForFunction(name => document.querySelector('#stage .duty-board')?.textContent.includes(name), fixture.peer);
    assert((await privateSign.textContent()).includes(fixture.peer));
    assert.equal(await caption.getAttribute('title'), '今日值日 · ' + fixture.peer);
    const tuesdayFile = await dayFile(true);
    assert(tuesdayFile.includes(fixture.peer) && !tuesdayFile.includes(longName));
    assert(tuesdayFile.includes('2026-12-01'));
    assert(!mondayFile.includes(fixture.peer));
    await switchClass(page);
    assert.equal(await privateSign.count(), 0);
    await openTools();
    assert.equal(await page.locator('#modalHost [data-cm="duty-roster"]').count(), 0);
    await closeModal();
    await switchClass(page, fixture.cid);
    await privateSign.waitFor();
    assert(!(await dayFile(false)).includes(fixture.peer), 'reopening the exporter requires a new opt-in');
  } finally {
    await page.clock.setSystemTime(new Date());
    await page.evaluate(({ cid, first, old }) => {
      const cls = window.clsById(cid);
      cls.students.find(s => s.id === first).name = old.name;
      window.S.duty[cid] = old.duty;
      window.save(); window.drawScene();
    }, fixture);
  }
}
