// Real SQLite/worker and renderer. Only native dialogs and automatic relaunch
// are replaced so Playwright can inspect each prompt and start the next process.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';

const root = resolve(import.meta.dirname, '..');
const folder = await mkdtemp(join(tmpdir(), 'cm-restore-'));
const source = join(folder, 'source');
const target = join(folder, 'target');
let app, server, page;
async function open(path) {
  ({ application: app, displayServer: server } = await launchDesktop(root, path));
  page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  await app.evaluate(({ app }) => {
    app.relaunch = () => { globalThis.relaunchRequested = true; };
    app.quit = () => { globalThis.quitRequested = true; };
  });
}
async function close() {
  await closeDesktop(app, server);
  app = undefined;
  server = undefined;
}
async function choose(path, answers = []) {
  await app.evaluate(({ dialog }, { path, answers }) => {
    globalThis.prompts = [];
    dialog.showOpenDialog = async (_window, options) => ({
      canceled: false, filePaths: [path ?? options.defaultPath],
    });
    dialog.showMessageBox = async (_window, options) => {
      globalThis.prompts.push(options);
      return { response: answers.shift() ?? 0 };
    };
  }, { path, answers });
}
const api = (method, params = {}) => page.evaluate(({ method, params }) => window.classmemo.request(method, params), { method, params });
const button = name => page.getByRole('button', { name, exact: true });
const restore = () => page.evaluate(() => window.classmemo.restoreBackup());
const classroom = () => page.locator('#stage .scene-svg').waitFor();
async function settings() {
  await page.evaluate(() => window.UI.act['cm-data']());
  await button('导出完整备份').waitFor();
}
try {
  await open(source);
  await page.getByLabel('任教班级').fill('备份测试一班、备份测试二班');
  await button('建立班级并进入').click();
  await classroom();
  await page.evaluate(() => window.classmemoWorkbench.flush());
  const doc = join(folder, 'fixture.txt');
  await writeFile(doc, 'test-only');
  await choose(doc);
  const [attachment] = await page.evaluate(() => window.classmemo.pickFiles('document'));
  await settings();
  await choose(folder);
  await button('导出完整备份').click();
  const saved = await page.getByText(/^已保存到 /).textContent();
  const backup = saved.replace(/^已保存到 /, '');
  const blob = join(backup, 'attachments', attachment.sha256);
  assert.equal(await readFile(blob, 'utf8'), 'test-only');
  const previousDevice = (await api('system.info')).deviceId;
  await close();

  await open(target);
  await button('恢复完整备份').waitFor();
  await assert.rejects(api('internal.stageRestore', { path: backup }), /原生/);
  await choose(backup);
  await writeFile(blob, 'corrupted');
  await button('恢复完整备份').click();
  await page.locator('#wBackupStatus').filter({ hasText: /附件完整性校验失败/ }).waitFor();
  await writeFile(blob, 'test-only');
  assert.equal((await api('workspace.summary')).counts.class, 0);
  await choose(backup, [1, 0]);
  assert((await restore()).cancelled);
  assert.equal((await api('workspace.summary')).counts.class, 0);
  const prompts = await app.evaluate(() => globalThis.prompts);
  assert.equal(prompts.length, 2);
  assert.match(prompts[0].detail, /2 个班级.*1 个附件/);
  assert.match(prompts[1].detail, /Before-restore-/);
  await choose(backup, [1, 1]);
  assert(!(await restore()).cancelled);
  assert(await app.evaluate(() => globalThis.relaunchRequested && globalThis.quitRequested));
  await close();

  await open(target);
  await classroom();
  assert.equal((await api('workspace.summary')).counts.class, 2);
  assert.notEqual((await api('system.info')).deviceId, previousDevice);
  assert.equal((await api('sync.status')).enabled, false);
  assert.equal(await page.evaluate(id => window.classmemo.readCornerText(id), attachment.id), 'test-only');
  await settings();
  await choose(undefined, [1, 1]);
  await button('恢复完整备份').click();
  await page.waitForFunction(() => !document.querySelector('[data-desktop-settings]')?.shadowRoot?.querySelector('button[aria-busy="true"]'));
  assert(await app.evaluate(() => globalThis.relaunchRequested && globalThis.quitRequested));
  await close();

  await open(target);
  await button('恢复完整备份').waitFor();
  assert.equal((await api('workspace.summary')).counts.class, 0);
  console.log('PASS complete backup, checksum rejection, preview, cancel, new workspace, attachments, sync isolation, rollback');
} finally {
  await close();
  await rm(folder, { recursive: true, force: true });
}
