// Exercise the real packaged settings, scheduler, SQLite, and notification click route.
// Capture OS delivery and settings launches so the suite leaves the user's notification settings alone.
import { openSettings } from './fixtures/workstation-navigation.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';

const root = resolve(import.meta.dirname, '..');
const data = await mkdtemp(join(tmpdir(), 'cm-reminders-'));
let app, display, page;
async function launch() {
  ({ application: app, displayServer: display } = await launchDesktop(root, data));
  await app.evaluate(({ Notification, shell }) => {
    globalThis.capturedReminders = [];
    globalThis.openedSettings = [];
    globalThis.notificationInitializations = 0;
    if (process.platform === 'darwin') Notification.isSupported = () => {
      globalThis.notificationInitializations++;
      return true;
    };
    shell.openExternal = async url => {
      globalThis.openedSettings.push(url);
      if (globalThis.holdSettingsLaunch) await new Promise(resolve => { globalThis.finishSettingsLaunch = resolve; });
    };
    Notification.prototype.show = function () {
      globalThis.capturedReminders.push(this);
      this.emit('show');
    };
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(12000);
}
async function openReminderPreferences() {
  await openSettings(page, 'reminders');
  await page.getByRole('checkbox', { name: '待办到期提醒' }).waitFor();
}
async function waitForNotice(title) {
  const end = Date.now() + 12000;
  while (Date.now() < end) {
    if (await app.evaluate((_, title) => globalThis.capturedReminders.some(n => n.title === title), title)) return;
    await new Promise(done => setTimeout(done, 100));
  }
  assert.fail('Missing system notification: ' + title);
}
try {
  await launch();
  await page.getByLabel('任教班级', { exact: true }).fill('七年级一班');
  await page.locator('[data-act="w-go"]').click();
  await page.locator('#stage .scene-svg').waitFor();
  await page.evaluate(() => window.classmemoWorkbench.flush());
  await openReminderPreferences();
  if (!(await page.evaluate(() => window.classmemo.getReminders())).supported) {
    assert(await page.getByText('此设备当前无法使用系统通知。').isVisible());
    console.log('System notification support is unavailable on this OS. Disabled settings verified.');
  } else {
    const todos = page.getByRole('checkbox', { name: '待办到期提醒' });
    const lessons = page.getByRole('checkbox', { name: '课前提醒' });
    assert.equal(await todos.isChecked(), false);
    const { platform, packaged } = await app.evaluate(({ app }) => ({ platform: process.platform, packaged: app.isPackaged }));
    const openSettingsButton = page.getByRole('button', { name: '打开系统通知设置' });
    if (platform === 'darwin' || platform === 'win32') {
      // A background class update must preserve both the pressed button and the in-flight IPC feedback.
      await app.evaluate(() => { globalThis.holdSettingsLaunch = true; });
      await openSettingsButton.hover();
      await page.mouse.down();
      try { await page.evaluate(() => window.classmemoWorkbench.refresh()); }
      finally { await page.mouse.up(); }
      await app.evaluate(async () => {
        for (let i = 0; i < 100 && !globalThis.finishSettingsLaunch; i++) await new Promise(done => setTimeout(done, 20));
        if (!globalThis.finishSettingsLaunch) throw Error('The pressed settings button lost the click during a workspace refresh');
      });
      await page.evaluate(() => window.classmemoWorkbench.refresh());
      await app.evaluate(() => { globalThis.holdSettingsLaunch = false; globalThis.finishSettingsLaunch(); });
      await page.getByText('调整权限后，可在这里发送测试提醒。').waitFor();
      const pane = 'x-apple.systempreferences:com.apple.Notifications-Settings.extension';
      const target = platform === 'win32' ? 'ms-settings:notifications' : packaged ? pane + '?id=app.classmemo.desktop' : pane;
      // A supplied argument cannot change the dedicated bridge's destination.
      await page.evaluate(() => window.classmemo.openReminderSettings('https://example.org'));
      await assert.rejects(page.evaluate(target => window.classmemo.openExternal(target), target), /HTTPS/);
      assert.deepEqual(await app.evaluate(() => globalThis.openedSettings), [target, target]);
    } else {
      assert.equal(await openSettingsButton.count(), 0);
      await assert.rejects(page.evaluate(() => window.classmemo.openReminderSettings()), /手动打开/);
      assert.deepEqual(await app.evaluate(() => globalThis.openedSettings), []);
    }
    if (platform === 'darwin') {
      assert.equal(await app.evaluate(() => globalThis.notificationInitializations), 0);
      await todos.check();
      await page.getByText(/如果之前选过「不允许」/).waitFor();
      await lessons.check();
      await todos.uncheck();
      await lessons.uncheck();
      await page.getByText(/首次开启下方任一提醒/).waitFor();
      assert.equal(await app.evaluate(() => globalThis.notificationInitializations), 1);
      assert.equal(await app.evaluate(() => globalThis.capturedReminders.length), 0);
    }
    await page.getByRole('button', { name: '发送测试提醒' }).click();
    await waitForNotice('ClassMemo 测试提醒');
    const id = await page.evaluate(async () => {
      const now = new Date(), start = new Date(+now + 4 * 60000);
      const hhmm = d => [d.getHours(), d.getMinutes()].map(n => String(n).padStart(2, '0')).join(':');
      const date = d => [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-');
      window.S.settings.days = 7;
      window.S.settings.periods.push({ id:'reminder-check', name:'课前提醒验收', start:hhmm(start), end:hhmm(new Date(+start + 60000)) });
      window.S.tt[(start.getDay() || 7) + '|reminder-check'] = { cid:window.curCls().id, kind:'正课' };
      window.save(true);
      await window.classmemoWorkbench.flush();
      const todo = await window.classmemo.request('entity.put', {kind:'todo', data:{content:'私密事项验收', done:false, dueAt:date(now)+'T'+hhmm(now)}});
      return todo.id;
    });
    await todos.check();
    await waitForNotice('待办提醒');
    await lessons.check();
    await waitForNotice('课前提醒');
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0].hide();
      globalThis.capturedReminders.find(n => n.title === '待办提醒').emit('click');
    });
    await page.getByRole('dialog', { name: '编辑跟进事项' }).waitFor();
    assert(await page.getByLabel('截止时间（选填）').inputValue());
    const bodies = await app.evaluate(() => globalThis.capturedReminders.map(n => n.body));
    assert(!bodies.join('').includes('私密事项验收'));
    await closeDesktop(app, display); app = undefined; display = undefined;
    await launch();
    await page.locator('#stage .scene-svg').waitFor();
    await openReminderPreferences();
    assert(await page.getByRole('checkbox', { name: '课前提醒' }).isChecked());
    await app.evaluate(({ powerMonitor }) => powerMonitor.emit('resume'));
    const state = await page.evaluate(() => window.classmemo.getReminders());
    assert(state.preferences.todos && state.preferences.lessons && !state.error);
    assert.equal(await app.evaluate(() => globalThis.capturedReminders.length), 0);
    assert.equal(await page.evaluate(id => window.classmemo.request('entity.get', {id}).then(row => row.data.done), id),false);
    console.log('Verified native notification requests for a real deadline and weekly lesson, click-through from a hidden window, private content, saved preferences and restart/resume deduplication.');
  }
} finally {
  await closeDesktop(app, display);
  await rm(data, {recursive:true, force:true, maxRetries:4});
}
