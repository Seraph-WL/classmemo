import assert from 'node:assert/strict';
import { basename, join, resolve } from 'node:path';
import { mkdir, mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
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
  assert.equal(await dialog.locator('.cm-reading-list button').count(), 5);
  const search = dialog.getByRole('searchbox', {name:'搜索全部书架'});
  await search.fill('西游记');
  await dialog.locator('article h3').getByText('西游记').waitFor();
  await search.fill('');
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
  const opening = application.waitForEvent('window');
  await dialog.locator('article').getByRole('button', {name:'打开领读窗口'}).click();
  const screen = await opening;
  const prompt = screen.locator('[data-line]');
  await prompt.getByText(/^On Monday, Mei counted/).waitFor();
  assert.equal(await screen.getByText(/Which observation|找两处动作/).count(), 0);
  const phase = screen.locator('.read-aloud-board');
  const blocked = screen.getByRole('button', {name:'开始领读'});
  if (await blocked.isVisible()) await blocked.click();
  await screen.getByRole('button', {name:'暂停', exact:true}).click();
  await screen.getByText('已暂停', {exact:true}).waitFor();
  await screen.getByRole('button', {name:'下一句'}).click();
  await prompt.getByText('A new boy stopped at the door.').waitFor();
  assert.equal(await phase.getAttribute('data-phase'), 'paused');
  await screen.getByRole('button', {name:'继续领读'}).click();
  await screen.waitForFunction(() => ['repeat','silent','blocked'].includes(document.querySelector('.read-aloud-board')?.dataset.phase), undefined, {timeout:20000});
  console.log('Live system speech result:', await phase.getAttribute('data-phase'));
  await screen.getByRole('button', {name:'结束领读'}).click();
  await screen.getByText('已结束领读', {exact:true}).waitFor();
  await page.evaluate(() => window.classmemo.closeClassroom());
  await dialog.getByRole('button', {name:'情景对话',exact:true}).click();
  await dialog.getByText('用自己的英文领读').click();
  const customPane = dialog.locator('[data-custom-reading]');
  await dialog.getByLabel('领读正文').fill('Good morning!\nRead together.');
  const portable = join(temp, '英语早读.html');
  await application.evaluate(({ dialog }, path) => { dialog.showSaveDialog = async () => ({canceled:false, filePath:path}); }, portable);
  await customPane.getByRole('button', {name:'导出离线领读'}).click();
  await customPane.getByText(/已保存。把 HTML 文件带到教室/).waitFor();
  const html = await readFile(portable, 'utf8');
  assert(!html.includes('蔡欣然') && !html.includes('初二（3）班'));
  const browser = await chromium.launch({channel:process.env.CLASSMEMO_TEST_BROWSER_CHANNEL});
  try {
    const context = await browser.newContext({offline:true});
    const board = await context.newPage();
    const network = [];
    board.on('request', request => { if (/^https?:/.test(request.url())) network.push(request.url()); });
    await board.goto(pathToFileURL(portable).href);
    assert.deepEqual(await board.locator('li').allTextContents(), ['Good morning!', 'Read together.']);
    await board.getByRole('button', {name:'开始领读'}).click();
    await board.getByRole('button', {name:'下一句'}).click();
    await board.locator('[data-line]').getByText('Read together.').waitFor();
    await board.getByRole('button', {name:'结束领读'}).click();
    await board.getByText('已结束领读').waitFor();
    await board.getByRole('button', {name:'返回全文'}).click();
    assert.deepEqual(await board.locator('li').allTextContents(), ['Good morning!', 'Read together.']);
    assert.equal(await board.evaluate(() => document.activeElement.textContent), '开始领读');
    await board.getByRole('button', {name:'开始领读'}).click();
    await board.locator('[data-line]').getByText('Good morning!').waitFor();
    await board.getByRole('button', {name:'返回全文'}).click();
    assert.deepEqual(network, []);
    assert.equal(await board.evaluate(() => typeof window.classmemo), 'undefined');
    console.log('Exported English reading opened offline in a standalone browser, with no bridge or network requests.');
  } finally { await browser.close(); }
  const nextOpening = application.waitForEvent('window');
  await customPane.getByRole('button', {name:'打开领读窗口'}).click();
  const custom = await nextOpening;
  await custom.locator('[data-line]').getByText('Good morning!').waitFor();
  await page.evaluate(() => window.classmemo.closeClassroom());
  await dialog.getByRole('button', {name:'英语阅读',exact:true}).click();
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await screenshot('英语角-深色');
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await closeCorner();
  await openCorner('英语角');
  await dialog.getByText('用自己的英文领读').click();
  assert.equal(await dialog.getByLabel('领读正文').inputValue(), 'Good morning!\nRead together.');
  await dialog.getByLabel('领读正文').fill('Read this again.');
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});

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
  await dialog.getByText('用自己的英文领读').click();
  assert.equal(await dialog.getByLabel('领读正文').inputValue(), 'Read this again.');
  await dialog.getByRole('button', { name: '我的资料', exact: true }).click();
  await dialog.locator('[data-file-detail] img').waitFor();
  await closeCorner();
  const device = await page.evaluate(() => window.classmemo.classroomDisplays());
  if (!device.extended) {
    await page.locator('[data-act="cm-classroom"]').click();
    const tools = page.getByRole('dialog', {name:'课堂工具'});
    await tools.getByText('教室设备怎么连接？').click();
    await tools.getByRole('checkbox', {name:'镜像授课时遮住教师工作台'}).check();
    assert.equal((await page.evaluate(() => window.classmemo.classroomDisplays())).shielded, false, 'enabling the option only arms protection for the next presentation');
    const opening = application.waitForEvent('window');
    await tools.getByRole('button', {name:'全屏展示座位表'}).click();
    const viewer = await opening;
    await viewer.getByRole('button', {name:'退出全屏'}).waitFor();
    await viewer.close();
    const shield = page.getByRole('dialog', {name:'教师工作台已遮住'});
    await shield.waitFor();
    await assert.rejects(page.evaluate(() => window.classmemo.openQuickNote()), /教师工作台正在遮挡/);
    await page.keyboard.press('Escape');
    await shield.waitFor();
    await shield.getByRole('button', {name:'已停止镜像，返回工作台'}).press('Enter');
    await shield.waitFor({state:'detached'});
    // Fail the actual publication IPC before a public window exists. This reproduces
    // a rejected open even when the window manager sends no close notification.
    await application.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('classmemo:present-classroom');
      ipcMain.handleOnce('classmemo:present-classroom', () => { throw Error('simulated desktop display failure'); });
    });
    await page.locator('[data-act="cm-classroom"]').click();
    await tools.getByRole('button', {name:'全屏展示座位表'}).click();
    await shield.getByRole('status').filter({hasText:'学生展示未能打开。教师工作台仍已遮住。'}).waitFor();
    const afterFailure = await page.evaluate(() => window.classmemo.classroomDisplays());
    assert.equal(afterFailure.shielded, true);
    assert.equal(afterFailure.viewer, 'closed');
    await assert.rejects(page.evaluate(() => window.classmemo.openQuickNote()), /教师工作台正在遮挡/);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Enter');
    await shield.waitFor();
    await shield.getByRole('button', {name:'已停止镜像，返回工作台'}).press('Enter');
    await shield.waitFor({state:'detached'});
    assert.equal((await page.evaluate(() => window.classmemo.classroomDisplays())).shielded, false);
    console.log('Mirror shield stayed in place after the viewing window closed; private quick note blocked until explicit return.');
  }
  assert.deepEqual(errors, []);
  console.log('Reading corners passed desktop/mobile layout, native import, PDF rendering, class isolation and offline backup restore.');
} finally {
  await closeDesktop(application, displayServer);
  await rm(temp, { recursive: true, force: true });
}
