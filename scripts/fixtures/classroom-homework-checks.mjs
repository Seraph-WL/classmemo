import assert from 'node:assert/strict';
import { verifyClassroomGrades } from './classroom-grade-checks.mjs';

async function verifyDockPicker(page, application, chooser, title) {
  const win = await application.browserWindow(page);
  const [w, h] = await win.evaluate(win => win.getContentSize());
  try {
    for (const width of [1280, 1000, 900, 720]) {
      await win.evaluate((win, w) => win.setContentSize(w, 720), width);
      await page.waitForFunction(w => innerWidth === w, width);
      const dock = page.locator('#dock .cm-hw-check');
      if (await dock.count()) {
        const size = await dock.evaluate(el => ({
          h: el.offsetHeight, w: el.offsetWidth,
          overflow: [...el.children].some(row => row.scrollWidth > row.clientWidth + 1)
        }));
        assert(size.h <= 104 && !size.overflow, JSON.stringify({width,...size}));
      }
      const box = await chooser.evaluate(select => {
        const label = select.querySelector('selectedcontent');
        const icon = getComputedStyle(select, '::picker-icon');
        const rect = select.getBoundingClientRect();
        const iconEnd = rect.right - parseFloat(icon.insetInlineEnd);
        const iconLeft = iconEnd - parseFloat(icon.width);
        return {
          text: label.textContent, clipped: label.scrollWidth > label.clientWidth,
          ellipsis: getComputedStyle(label).textOverflow, readable: label.clientWidth,
          gap: iconLeft - label.getBoundingClientRect().right,
          x: (iconLeft + iconEnd) / 2, y: rect.top + rect.height / 2,
        };
      });
      assert(box.text.includes(title) && box.clipped && box.ellipsis === 'ellipsis', JSON.stringify({ width, ...box }));
      assert(box.readable >= 80 && box.gap >= 4, 'room for a readable label and a separate arrow at ' + width + 'px');
      await page.mouse.click(box.x, box.y);
      await chooser.locator('option:checked').waitFor({state: 'visible'});
      // A background refresh must leave the teacher's open list and its focused option in place.
      await page.evaluate(() => window.classmemoWorkbench.refresh());
      assert(await chooser.evaluate(select => select.matches(':open')), 'sync preserves the open picker');
      const option = await chooser.locator('option:checked').boundingBox();
      assert(option && option.x >= 0 && option.x + option.width <= width + 1);
      assert((await chooser.locator('option:checked').textContent()).includes(title));
      await page.keyboard.press('Escape');
    }
  } finally {
    await win.evaluate((win, size) => win.setContentSize(...size), [w, h]);
    await win.dispose();
    await page.waitForFunction(w => innerWidth === w, w);
  }
}

export async function verifyClassroomHomework(page, application, scope) {
  const { assignmentId, classId, sids } = scope;
  const longId = 'cm-hw-long-title', title = '跨学科综合实践项目的第三次学习记录与订正'.repeat(5);
  const examId = await page.evaluate(({ classId, longId, title }) => {
    const latest = window.hwOf(classId)[0];
    window.S.hw.unshift({ id: longId, cid: classId, date: window.addDays(latest.date, 1), ct: Date.now(), title, st: {} });
    const exam = window.gradeExams(window.curCls())[0];
    exam.name = title;
    window.save(true);
    return exam.id;
  }, { classId, longId, title });
  await page.locator('.side [data-page="class"]').click();
  const dock = page.locator('#dock');
  await dock.getByRole('button', { name: '作业检查', exact: true }).click();
  const chooser = dock.getByRole('combobox', { name: '选择作业' });
  await chooser.selectOption(assignmentId);
  await dock.getByRole('button', { name: '上课', exact: true }).click();
  const expandRail = page.getByRole('button', { name: '展开课堂概况', exact: true });
  if (await expandRail.isVisible()) await expandRail.click();
  await page.locator('#rail').getByRole('button', { name: '去检查', exact: true }).click();
  assert.equal(await chooser.inputValue(), longId, 'the overview opens the displayed assignment even after checking another one');
  await verifyDockPicker(page, application, chooser, title);
  const readMarks = id => page.evaluate(({ id, sids }) => sids.map(sid => window.hwById(id).st[sid] ?? null), { id, sids });
  const markSeat = async (mark, id) => {
    const brush = dock.locator('[data-act="cm-hw-brush"][data-mark="' + mark + '"]');
    await brush.click();
    assert.equal(await brush.getAttribute('aria-pressed'), 'true');
    await page.locator('#stage .seat[data-sid="' + id + '"]').click();
  };
  const seat = page.locator('#stage .seat[data-sid="' + sids[0] + '"]');
  const undo = dock.locator('[data-act="cm-hw-undo"]');
  const draft = page.locator('#rail #todoNew');
  await draft.evaluate(input => { input.value = '下节课带上练习册'; });
  await markSeat('miss', sids[0]);
  assert.equal(await draft.inputValue(), '下节课带上练习册', 'marking a seat preserves the unsaved class todo');
  await draft.evaluate(input => { input.value = ''; });
  await seat.click();
  assert.deepEqual(await readMarks(longId), ['miss', null, null], 'a repeated seat click keeps the chosen status');
  await undo.click();
  assert.deepEqual(await readMarks(longId), [null, null, null], 'a repeat click does not replace the undo record');
  await markSeat('redo', sids[0]);
  await markSeat('none', sids[0]);
  assert.deepEqual(await readMarks(longId), [null, null, null]);
  await undo.click();
  assert.deepEqual(await readMarks(longId), ['redo', null, null]);
  // Intercept only the last hop to the OS clipboard while clicking the real action.
  const copied = await page.evaluateHandle(() => {
    const copy = window.copyText;
    let text;
    window.copyText = value => { text = value; };
    return (done = false) => { if (done) window.copyText = copy; return text; };
  });
  const trigger = view => view.getByRole('button', {name:'复制名单', exact:true});
  const openCopy = async view => {
    await trigger(view).click();
    const menu = view.locator('.cm-hw-copy-menu:popover-open');
    await menu.waitFor();
    assert(await menu.evaluate(panel => {
      const {x, y, right, bottom} = panel.getBoundingClientRect();
      const anchor = panel.previousElementSibling.getBoundingClientRect();
      return x >= 0 && y >= 0 && right <= innerWidth && bottom <= innerHeight &&
        anchor.right > x && anchor.left < right &&
        Math.min(Math.abs(anchor.top - bottom), Math.abs(anchor.bottom - y)) < 12;
    }), 'the list menu must stay next to the trigger and fit inside the viewport');
    return menu;
  };
  const activeFormat = view => view.locator('[data-format][aria-pressed=true]').getAttribute('data-format');
  const chooseFormat = (view, fmt) => view.locator('[data-format="'+fmt+'"]').click();
  const redo = view => view.getByRole('button', { name: '复制需订正名单' });
  const firstMenu = await openCopy(dock);
  assert.equal(await activeFormat(firstMenu), 'number');
  await firstMenu.getByRole('button', {name:'复制未交名单'}).click();
  assert(await firstMenu.isHidden());
  const message = await copied.evaluate(read => read());
  assert.match(message, /还没登记|未登记/);
  assert.doesNotMatch(message, /全部已交|需订正/);
  const students = await page.evaluate(ids => ids.map(id => window.stuById(id)), sids);
  await redo(await openCopy(dock)).click();
  const numbered = await copied.evaluate(read => read());
  assert(numbered.includes('需订正（1 人）') && !numbered.includes(students[0].name));
  await chooseFormat(await openCopy(dock), 'surname');
  await page.keyboard.press('Escape');
  await chooser.selectOption(assignmentId);
  assert.deepEqual(await readMarks(assignmentId), [null, null, null]);
  assert(await undo.isDisabled(), 'a different assignment cannot undo marks on this one');
  await chooser.selectOption(longId);
  await dock.locator('[data-act="cm-hw-roster"]').click();
  const roster = page.locator('.cm-hw-roster:visible');
  const member = sid => roster.locator('[data-sid="' + sid + '"]');
  assert.match(await member(sids[0]).innerText(), /需订正/);
  const modal = page.locator('.cm-hw-check-dialog');
  assert(await modal.locator('.modal-body').evaluate(body => body.scrollHeight <= body.clientHeight + 1),
    'only the student grid should scroll inside the roster');
  assert(await trigger(modal.locator('.modal-foot')).isVisible());
  assert.equal(await activeFormat(await openCopy(modal)), 'surname');
  await page.keyboard.press('Escape');
  await modal.waitFor();
  assert(await trigger(modal).evaluate(el => document.activeElement === el), 'Escape returns to the copy trigger inside the roster');
  const keyboardMenu = await openCopy(modal);
  await redo(keyboardMenu).focus();
  await page.keyboard.press('Tab');
  await keyboardMenu.waitFor({state:'hidden'});
  assert(await modal.locator('[data-act="cm-dismiss-modal"]').evaluate(el => document.activeElement === el),
    'Tab closes the list menu and moves to the next control');
  await redo(await openCopy(modal)).click();
  const abbreviated = await copied.evaluate(read => read());
  assert(abbreviated.includes(students[0].name.slice(0,1)) && !abbreviated.includes(students[0].name));
  await chooseFormat(await openCopy(modal), 'name');
  await page.keyboard.press('Escape');
  await member(sids[1]).click(); await member(sids[2]).click();
  await roster.locator('[data-set]').getByRole('button', { name: '优秀', exact: true }).click();
  assert.deepEqual(await readMarks(longId), ['redo', 'good', 'good']);
  await page.locator('#modalHost [data-act="modal-close"]').first().click();
  // The grade mode uses another title picker in the same left-hand dock slot.
  await dock.getByRole('button', { name: '学情', exact: true }).click();
  assert.equal(await dock.getByRole('button', {name:'近期表现', exact:true}).getAttribute('aria-pressed'), 'true');
  await dock.getByRole('button', {name:'分数', exact:true}).click();
  const examChooser = dock.getByRole('combobox', { name: '选择考试' });
  await examChooser.selectOption(examId);
  await verifyDockPicker(page, application, examChooser, title);
  await dock.getByRole('button', {name:'近期表现', exact:true}).click();
  await verifyClassroomGrades(page, application, examChooser);
  await page.evaluate(() => window.classmemoWorkbench.flush());
  await page.locator('.side [data-page="homework"]').click();
  await page.locator('[data-act="hw-pick"][data-id="' + longId + '"]').click();
  const detail = page.locator('#hwDetail');
  assert(await trigger(detail.locator('.hw-sum')).isVisible());
  const menu = await openCopy(detail);
  assert.equal(await activeFormat(menu), 'surname', 'full names do not become a saved preference');
  await chooseFormat(menu, 'name');
  await redo(menu).click();
  const named = await copied.evaluate(read => read(true));
  await copied.dispose();
  assert(named.includes(students[0].name) && !named.includes(students[1].name) && !named.includes(students[2].name));
  for (const [idx, label] of ['需订正', '优秀', '优秀'].entries())
    assert((await member(sids[idx]).innerText()).includes(label), 'the homework page reads the classroom marks');
  await page.locator('[data-act="hw-pick"][data-id="' + assignmentId + '"]').click();
}
