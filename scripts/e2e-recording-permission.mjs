import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { closeDesktop, launchDesktop } from './fixtures/desktop-session.mjs';

const root = resolve(import.meta.dirname, '..');
const profile = await mkdtemp(join(tmpdir(), 'classmemo-mic-settings-'));
let application, displayServer;
try {
  ({application, displayServer} = await launchDesktop(root, profile));
  // Supply OS permission responses without recording sound or changing a real user's access.
  const platform = await application.evaluate(({systemPreferences, shell}) => {
    globalThis.permissionTest = { status: process.platform === 'darwin' ? 'not-determined' : 'denied', prompts:0, opened:[] };
    if (['darwin', 'win32'].includes(process.platform)) {
      systemPreferences.getMediaAccessStatus = () => globalThis.permissionTest.status;
    }
    if (process.platform === 'darwin') systemPreferences.askForMediaAccess = async () => {
      globalThis.permissionTest.prompts++;
      globalThis.permissionTest.status = 'denied';
      return false;
    };
    shell.openExternal = async url => { globalThis.permissionTest.opened.push(url); };
    return process.platform;
  });
  const page = await application.firstWindow();
  page.setDefaultTimeout(10000);
  await page.locator('[data-act="w-mode"][data-m="demo"]').click();
  await page.locator('[data-act="w-go"]').click();
  await page.locator('#stage .scene-svg').waitFor();
  await page.evaluate(() => window.classmemoWorkbench.flush());
  await page.locator('#app .nav [data-act="cm-records"]').click();
  await page.getByRole('button', {name:'开始录音', exact:true}).click();
  const dialog = page.getByRole('dialog', {name:'开始课堂录音'});
  const start = dialog.getByRole('button', {name:'开始录音'});
  const settings = dialog.getByRole('button', {name:'打开麦克风设置'});
  const group = dialog.getByRole('combobox', {name:'关联班级'});
  await group.selectOption({index:1});
  const selected = await group.inputValue();
  assert.equal(await application.evaluate(() => globalThis.permissionTest.prompts), 0);
  if (platform === 'darwin' || platform === 'win32') {
    if (platform === 'darwin') await start.click();
    await settings.click();
    const expected = platform === 'win32' ? 'ms-settings:privacy-microphone' : 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone';
    assert.deepEqual(await application.evaluate(() => globalThis.permissionTest.opened), [expected]);
    await assert.rejects(page.evaluate(() => window.classmemo.request('audio.start')), /麦克风权限已关闭/);
    assert.equal(await application.evaluate(() => globalThis.permissionTest.prompts), platform === 'darwin' ? 1 : 0);
    await application.evaluate(() => { globalThis.permissionTest.status = 'restricted'; });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await dialog.getByText(/设备策略限制了麦克风/).waitFor();
    assert.equal(await start.isDisabled(), true);
    await application.evaluate(() => { globalThis.permissionTest.status = 'granted'; });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await settings.waitFor({state:'hidden'});
    await page.waitForFunction(() => window.classmemo.microphoneAccess().then(value => value === 'granted'));
    await dialog.getByText('原始音频保存在本机，之后也可以转写。').waitFor();
    assert.equal(await start.isEnabled(), true);
    assert.equal(await group.inputValue(), selected);
    const state = await page.evaluate(() => window.classmemo.request('audio.status'));
    assert.equal(state.state, 'idle');
  } else {
    assert.equal(await page.evaluate(() => window.classmemo.microphoneAccess()), 'unknown');
    assert.equal(await settings.count(), 0);
    assert.equal(await start.isEnabled(), true);
  }
  await assert.rejects(page.evaluate(() => window.classmemo.openPermissionSettings('https://example.com')), /无法直接打开/);
  console.log('Verified recording permission recovery and preserved class selection on ' + platform + ', with controlled system permission responses.');
} finally {
  await closeDesktop(application, displayServer);
  await rm(profile, {recursive:true, force:true, maxRetries:4});
}
