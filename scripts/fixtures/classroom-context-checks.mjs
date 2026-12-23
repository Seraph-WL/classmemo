import assert from 'node:assert/strict';

export async function verifyClassroomContexts({ application, page, panel, controls, click, close, switchTo, flush, firstClass, secondClass, largeClass }) {
  await close();
  await panel.getByRole('alertdialog').getByRole('button',{name:'放弃修改'}).click();
  const shared = 'context-student-01', sibling = 'context-student-02', name = '林同名';
  const reasonA = '在甲班核对了单位', reasonB = '在乙班提出了新问题';
  await page.evaluate(({ shared, sibling, name, firstClass, secondClass }) => {
    for (const cid of [firstClass, secondClass]) {
      const cls = window.clsById(cid);
      cls.students.push({ ...cls.students[0], id: shared, no: '901', name });
      if (cid === firstClass) cls.students.push({ ...cls.students[0], id: sibling, no: '902', name });
    }
    window.save(); window.UI.rerender();
  }, { shared, sibling, name, firstClass, secondClass });
  await flush();
  const labels = await page.evaluate(ids => ids.map(id => window.stuNm(window.curCls().students.find(s => s.id === id))), [shared, sibling]);
  assert.notEqual(labels[0], labels[1]);
  const selectRecipient = async (index, expectedId) => {
    const select = panel.locator('[name="student"]');
    const options = await select.locator('option').allTextContents();
    assert(options.includes(labels[0]) && options.includes(labels[1]), 'teacher sees distinct labels for both names');
    await select.selectOption({ label: labels[index] });
    assert.equal(await select.inputValue(), expectedId);
  };
  await controls(); await click('feedback'); await selectRecipient(0, shared);
  await panel.locator('[name="reason"]').fill(reasonA); await panel.locator('[name="point"]').check(); await click('save'); await flush();
  const linked = await page.evaluate(() => window.S.records[0]);
  assert.equal(linked.cid, firstClass); assert.equal(linked.sid, shared); assert(linked.pointId);
  await close(); await controls(); await click('birthday'); await selectRecipient(1, sibling);
  assert.equal(await panel.locator('[name="student"]').inputValue(), sibling);
  const preview = panel.locator('.cm-birthday-preview');
  assert.equal(await preview.locator('strong').textContent(), name);
  assert(!((await preview.innerText()).includes('902号')));
  assert.equal(application.windows().length, 1);
  await close(); await switchTo(secondClass);
  await controls(); await click('feedback'); await panel.locator('[name="student"]').selectOption(shared);
  await panel.locator('[name="reason"]').fill(reasonB); await panel.locator('[name="point"]').uncheck(); await click('save'); await close();
  for (const cid of [firstClass, secondClass]) {
    await switchTo(cid);
    const contexts = await page.evaluate(({ cid, shared }) => {
      const form = { student: shared, students: [shared], cls: cid, style: '客观中肯', len: '80 字左右', person: '第二人称' };
      return [window.fullPrompt(window.tplById('comment1').build(form)), window.batchJobs(window.tplById('comments'), form)[0].prompt];
    }, { cid, shared });
    for (const context of contexts) {
      assert(context.includes(cid === firstClass ? reasonA : reasonB));
      assert(!context.includes(cid === firstClass ? reasonB : reasonA), 'cross-class event and linked point reason excluded');
      assert.equal(context.includes('课堂点评：累计 +1 分'), cid === firstClass);
    }
  }
  const profileClass = await page.evaluate(sid => { window.openStudent(sid, 'points'); return window.clsOfStu(sid).id; }, shared);
  const profile = await page.locator('.cm-profile-history').innerText();
  assert(profile.includes(profileClass === firstClass ? reasonA : reasonB));
  assert(!profile.includes(profileClass === firstClass ? reasonB : reasonA), 'profile observations match the class in the drawer');
  await page.locator('#drawerHost .dr-tools [data-act="drawer-close"]').click();

  for (const cid of [firstClass, largeClass, secondClass]) {
    await switchTo(cid);
    const before = await page.evaluate(() => window.viewFlip());
    await page.locator('[data-act="view-flip"]').click();
    const state = await page.evaluate(() => ({
      cid: window.curCls().id, flipped: window.viewFlip(), members: window.curCls().students.length,
      seats: [...document.querySelectorAll('#stage .seat[data-sid]')].map(el => el.dataset.sid),
      ids: window.curCls().students.map(student => student.id),
    }));
    assert.equal(state.cid, cid);
    assert.equal(state.flipped, !before);
    assert(state.seats.length > 0 && state.seats.every(id => state.ids.includes(id)));
    if (cid === largeClass) assert(state.members > 200);
    assert.equal(application.windows().length, 1);
  }
  await flush();
}
