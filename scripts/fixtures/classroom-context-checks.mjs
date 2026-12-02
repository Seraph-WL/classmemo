import assert from 'node:assert/strict';

async function holdPublicLoad(application) {
  await application.evaluate(({ BrowserWindow }) => {
    const original = BrowserWindow.prototype.loadURL;
    let entered, release;
    const started = new Promise(done => { entered = done; });
    const gate = new Promise(done => { release = done; });
    const snapshots = [];
    globalThis.classroomLoadTest = { started, release, snapshots };
    BrowserWindow.prototype.loadURL = async function(url, ...args) {
      if (!new URL(url).pathname.endsWith('/classroom.html')) return original.call(this, url, ...args);
      BrowserWindow.prototype.loadURL = original;
      const send = this.webContents.send;
      this.webContents.send = function(channel, ...payload) {
        if (channel === 'classmemo:classroom-snapshot') snapshots.push(payload[0]);
        return send.call(this, channel, ...payload);
      };
      entered();
      await gate;
      if (!this.isDestroyed()) return original.call(this, url, ...args);
    };
  });
}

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
  const created = application.waitForEvent('window'); await click('display'); const birthday = await created;
  const published = await birthday.evaluate(() => new Promise(done => {
    const off = window.classmemoPresentation.subscribe(snapshot => { off(); done(snapshot); });
  }));
  assert.equal(published.studentSeed, sibling); assert.equal(published.studentName, name);
  assert(!JSON.stringify(published).includes('902号'));
  await birthday.close(); await close(); await switchTo(secondClass);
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

  for (const transition of ['class-and-camera', 'over-limit', 'close']) {
    await switchTo(firstClass); await controls(); await holdPublicLoad(application);
    const created = transition === 'close' ? undefined : application.waitForEvent('window');
    await click('room'); await application.evaluate(() => globalThis.classroomLoadTest.started);
    await close(); await switchTo(transition === 'over-limit' ? largeClass : secondClass);
    await page.locator('[data-act="view-flip"]').click();
    const expected = await page.evaluate(() => ({ className: window.curCls().name, view: window.viewFlip() ? 'teacher' : 'student' }));
    if (transition === 'close') await page.evaluate(() => window.classmemo.closeClassroom());
    await application.evaluate(() => globalThis.classroomLoadTest.release());
    if (created) {
      const viewer = await created;
      await viewer.waitForFunction(() => document.querySelector('main').hasAttribute('data-mode'));
      const first = await application.evaluate(() => globalThis.classroomLoadTest.snapshots[0]);
      if (transition === 'over-limit') {
        assert.equal(first.kind, 'blank'); assert.equal(await viewer.locator('main').innerText(), '');
      } else {
        assert.equal(first.kind, 'classroom'); assert.equal(first.className, expected.className); assert.equal(first.view, expected.view);
      }
      await viewer.close();
    }
    await page.waitForFunction(() => document.querySelector('[data-act="cm-classroom"]').dataset.open === 'false');
    assert.equal(await page.evaluate(() => window.classmemo.updateClassroom({ kind: 'blank', view: 'student' })), false);
    assert.equal(application.windows().length, 1, 'late pending updates never open a new viewer');
  }
  await flush();
}
