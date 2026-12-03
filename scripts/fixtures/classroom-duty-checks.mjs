import { switchClass } from './class-switcher.mjs';
import assert from 'node:assert/strict';

export async function verifyClassroomDuty({ page, viewer, capture }) {
  const privateSign = page.locator('#stage .duty-board');
  const publicSign = viewer.locator('.room-plan .duty-board');
  const details = viewer.locator('.room-duty');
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
  const option = page.locator('#modalHost [data-share-duty]');
  try {
    await privateSign.waitFor();
    assert((await privateSign.textContent()).includes('今日值日'));
    assert.equal(await publicSign.count(), 0, 'the fullscreen shortcut starts privately');
    await privateSign.click();
    await page.locator('#dutyBody .today').waitFor();
    assert.equal(await page.locator('#dutyBody .today .duty-chip').count(), 1, 'removed and duplicate IDs are ignored');
    assert((await page.locator('#dutyBody .today .duty-chip').textContent()).includes(longName));
    await closeModal();
    await openTools();
    assert.equal(await option.isChecked(), false);
    await option.check();
    await publicSign.waitFor();
    await closeModal();
    await publicSign.click();
    await details.locator('li').first().waitFor();
    assert.deepEqual(await details.locator('li').allTextContents(), [longName + '（组长）']);
    assert.equal(await viewer.locator('#dutyBody, [data-sact], [data-act="duty-auto"]').count(), 0);
    assert.equal(await publicSign.locator('text').filter({ hasText: longName }).count(), 0, 'long names fit inside the wall sign');
    assert.equal(await publicSign.evaluate(board => {
      const a = board.getBoundingClientRect();
      return Array.from(document.querySelectorAll('.room-plan [data-seat]')).some(seat => {
        const b = seat.getBoundingClientRect();
        return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
      });
    }), false);
    const live = page.getByRole('button', {name: '学生窗口已打开 · 班级座位', exact: true});
    assert(await live.isVisible());
    if (await page.locator('#cm-workstation-sidebar').getAttribute('data-compact') === 'true') {
      assert(await live.locator('svg').isVisible());
      assert(await live.locator('span').isHidden());
      // The sidebar can be replaced after the duty update. Measure the current
      // indicator in the same frame as its visibility and accessibility checks.
      await page.waitForFunction(() => {
        const indicator = document.querySelector('#cm-workstation-sidebar[data-compact="true"] .cm-live');
        if (indicator?.getAttribute('aria-label') !== '学生窗口已打开 · 班级座位') return false;
        const height = indicator.getBoundingClientRect().height;
        return height > 0 && height <= 34;
      });
    }
    await capture(page, 'duty-homeroom');
    await capture(viewer, 'duty-student-screen');
    await privateSign.focus();
    await page.keyboard.press('Enter');
    await page.locator('#dutyBody .today [data-act="duty-del"]').click();
    await viewer.waitForFunction(() => document.querySelector('.duty-board')?.textContent.includes('今日未安排'));
    await page.locator('#dutyBody .today [data-act="duty-plus"]').click();
    await page.locator('#dutyBody .today [data-chg="duty-add"]').selectOption(fixture.first);
    await viewer.waitForFunction(name => document.querySelector('.room-duty li')?.textContent.includes(name), longName);
    await closeModal();

    // Keep both real windows open across local midnight.
    await page.clock.setSystemTime(new Date(2026, 11, 1, 0, 1));
    await viewer.waitForFunction(name => document.querySelector('.room-duty li')?.textContent.includes(name), fixture.peer);
    assert((await privateSign.textContent()).includes(fixture.peer));
    await viewer.evaluate(() => { window.dutyUpdates = []; window.classmemoPresentation.subscribe(s => window.dutyUpdates.push(s)); });
    await viewer.waitForFunction(() => window.dutyUpdates.length);
    assert.deepEqual(await viewer.evaluate(() => window.dutyUpdates.at(-1).duty), { date: '2026-12-01', ids: [fixture.second] });
    await openTools(); await option.uncheck(); await publicSign.waitFor({ state: 'detached' });
    await option.check(); await publicSign.waitFor(); await closeModal();

    await switchClass(page);
    await publicSign.waitFor({ state: 'detached' });
    assert.equal(await privateSign.count(), 0);
    await openTools(); assert.equal(await option.count(), 0); await closeModal();
    await switchClass(page, fixture.cid);
    await privateSign.waitFor();
    await openTools(); assert.equal(await option.isChecked(), false); await closeModal();
    assert.equal(await publicSign.count(), 0, 'returning to the class requires a new opt-in');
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
