import assert from 'node:assert/strict';
import { basename, join, resolve } from 'node:path';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { closeDesktop, launchDesktop } from './fixtures/desktop-session.mjs';
import { switchClass } from './fixtures/class-switcher.mjs';

const root = resolve(import.meta.dirname, '..');
const temp = await mkdtemp(join(tmpdir(), 'classmemo-reading-'));
const workspace = join(temp, 'workspace');
const evidence = process.env.CLASSMEMO_CORNER_EVIDENCE;
const file = join(temp, '第一单元班级共读材料及课后讨论提纲.txt');
const pdf = join(temp, 'Our library.pdf');
const body = '先描摹窗外的景色，再找一句能听见声音的诗。';
const errors = [];
let application, displayServer, page, dialog;

async function launch(directory = workspace) {
  ({ application, displayServer } = await launchDesktop(root, directory));
  page = await application.firstWindow();
  page.setDefaultTimeout(12_000);
  page.on('pageerror', e => errors.push(e.message));
  dialog = page.getByRole('dialog');
}
async function resize(width, height) {
  await application.evaluate(({ BrowserWindow }, size) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.setMinimumSize(320, 400);
    win.setContentSize(...size);
  }, [width, height]);
  await page.waitForFunction(w => innerWidth === w, width);
}
async function openCorner(name) {
  const corner = page.locator('#stage [data-room-corner="' + name + '"]');
  await corner.focus();
  await page.keyboard.press('Enter');
  await dialog.getByText(name, { exact: true }).first().waitFor();
}
async function closeCorner() {
  await dialog.getByRole('button', { name: '关闭', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
}
async function choose(paths) {
  await application.evaluate(({ dialog }, paths) => {
    dialog.showOpenDialog = async () => ({ canceled: paths.length === 0, filePaths: paths });
  }, paths);
}
async function screenshot(name) {
  if (!evidence) return;
  await mkdir(evidence, { recursive: true });
  await dialog.screenshot({ path: join(evidence, name + '.png'), animations: 'disabled', scale: 'css' });
}

try {
  await writeFile(file, body);
  await launch();
  await resize(1440, 900);
  await page.locator('[data-m=demo]').click();
  await page.locator('[data-act=w-go]').click();
  await page.locator('#stage .scene-svg').waitFor();
  const cid = await page.evaluate(() => window.curCls().id);
  await openCorner('图书角');
  const bounds = await dialog.boundingBox();
  assert(bounds.width >= 900 && bounds.height >= 550, 'a desktop reader gives the catalogue and text room to breathe');
  await dialog.getByRole('button', { name: '文言文', exact: true }).click();
  const catalogue = dialog.locator('.cm-reading-list button');
  const allEntries = await catalogue.count();
  await dialog.getByRole('button', { name: '课内选篇', exact: true }).click();
  assert(await catalogue.count() < allEntries);
  await dialog.getByRole('button', { name: /诫子书/ }).click();
  await dialog.locator('article').getByText(/静以修身/).waitFor();
  assert.match(await dialog.locator('article footer a').getAttribute('href'), /^https:\/\/(?:www\.)?pep\.com\.cn\//);
  await screenshot('图书角');
  await choose([file]);
  await dialog.getByRole('button', { name: '添加文件', exact: true }).click();
  await dialog.getByText(body, { exact: true }).waitFor();
  await choose([]);
  await dialog.getByRole('button', { name: '添加文件', exact: true }).click();
  assert(await dialog.getByText(body, { exact: true }).isVisible());
  await dialog.getByRole('button', { name: '移出本角' }).click();
  await dialog.getByRole('button', { name: '撤销', exact: true }).click();
  await dialog.getByText(body, { exact: true }).waitFor();
  await closeCorner();

  // Produce an actual two-page handout without depending on an external PDF.
  const bytes = await application.evaluate(async ({ BrowserWindow }) => {
    const window = new BrowserWindow({ show: false });
    try {
      await window.loadURL('data:text/html,<p style="break-after:page">Read in pairs.</p><p>Compare answers.</p>');
      return Array.from(await window.webContents.printToPDF({ pageSize: 'A4' }));
    } finally { window.destroy(); }
  });
  await writeFile(pdf, Buffer.from(bytes));
  await openCorner('英语角');
  await dialog.getByRole('button', { name: '我的资料', exact: true }).click();
  assert.equal(await dialog.getByText(basename(file), { exact: true }).count(), 0);
  await choose([pdf]);
  await dialog.getByRole('button', { name: '添加文件', exact: true }).click();
  await dialog.locator('[data-file-detail] img').waitFor();
  await dialog.getByRole('button', { name: '下一页' }).click();
  await dialog.getByRole('img', { name: '第 2 页' }).waitFor();
  await screenshot('英语角-本班讲义');
  await closeCorner();
  await openCorner('英语角');
  await dialog.getByRole('button', { name: '翻到回应' }).click();
  const phrase = await dialog.locator('.cm-ink-card').boundingBox(), englishBounds = await dialog.boundingBox();
  assert(phrase.height > 60 && phrase.y + phrase.height <= englishBounds.y + englishBounds.height, 'the English dialogue fits inside the reader');
  await dialog.getByRole('button', { name: '英语阅读', exact: true }).click();
  await dialog.getByRole('button', { name: /One More Chair/ }).click();
  await dialog.locator('article').getByText(/On Monday, Mei counted/).waitFor();
  await screenshot('英语角');
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await screenshot('英语角-深色');
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await closeCorner();

  await switchClass(page);
  await openCorner('图书角');
  await dialog.getByRole('button', { name: '我的资料', exact: true }).click();
  assert.equal(await dialog.getByText(basename(file), { exact: true }).count(), 0);
  await closeCorner();
  await switchClass(page, cid);
  await page.evaluate(() => window.classmemoWorkbench.flush());
  await choose([temp]);
  const backup = await page.evaluate(() => window.classmemo.request('workspace.backup'));
  assert(backup.path && backup.path !== workspace);
  await closeDesktop(application, displayServer);
  application = displayServer = undefined;
  await rm(file);
  await rm(pdf);
  await launch(backup.path);
  await page.locator('#stage .scene-svg').waitFor();
  const current = await page.evaluate(() => window.curCls().id);
  if (current !== cid) await switchClass(page, cid);
  await openCorner('图书角');
  await dialog.getByRole('button', { name: '我的资料', exact: true }).click();
  await dialog.getByText(body, { exact: true }).waitFor();
  await resize(390, 720);
  assert(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'reader fits a narrow window');
  await dialog.locator('[data-open-file]').first().click();
  await dialog.getByText(body, { exact: true }).waitFor();
  await dialog.getByRole('button', { name: '返回目录' }).waitFor();
  await screenshot('图书角-窄窗');
  await dialog.getByRole('button', { name: '返回目录' }).click();
  assert(await dialog.locator('[data-open-file]').first().isVisible());
  await closeCorner();
  await resize(1100, 800);
  await openCorner('英语角');
  await dialog.getByRole('button', { name: '我的资料', exact: true }).click();
  await dialog.locator('[data-file-detail] img').waitFor();
  assert.deepEqual(errors, []);
  console.log('Reading corners passed desktop/mobile layout, native import, PDF rendering, class isolation and offline backup restore.');
} finally {
  await closeDesktop(application, displayServer);
  await rm(temp, { recursive: true, force: true });
}
