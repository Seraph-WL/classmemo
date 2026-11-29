import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';
import { mkdtemp, readFile, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import JSZip from 'jszip';

const root = resolve(import.meta.dirname, '..');
const workspace = await mkdtemp(join(tmpdir(), 'classmemo-courseware-'));
const evidence = join(root, '.superpowers/evidence');
await mkdir(evidence, { recursive: true });
let application, displayServer, page;
try {
  ({ application, displayServer } = await launchDesktop(root, workspace));
  page = await application.firstWindow();
  page.setDefaultTimeout(18000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.locator('[data-act="w-mode"][data-m="demo"]').click();
  await page.locator('[data-act="w-go"]').click();
  await page.locator('[data-act="cm-resources"]').click();
  await page.getByRole('heading', { name: '学科资源中心' }).waitFor();
  await page
    .locator('.field-control')
    .filter({ has: page.getByText('学段', { exact: true }) })
    .locator('select')
    .selectOption('初中');
  await page
    .locator('.field-control')
    .filter({ has: page.getByText('学科', { exact: true }) })
    .locator('select')
    .selectOption('数学');
  const pack = page.locator('.resource-row').filter({ hasText: '用方程解释数量关系' });
  await pack.getByRole('button', {name:'安装到本机'}).click();
  await page.getByText('已加入本地资料库', { exact: true }).waitFor();
  await page.getByRole('tab', { name: '本地资料', exact: true }).click();
  await page.getByRole('button', { name: '用于当前备课' }).click();
  await page.getByRole('button', { name: '制作课件', exact: true }).click();
  await page.getByRole('navigation', { name: '幻灯片列表' }).waitFor();
  assert.equal(await page.locator('.deck-pages button').count(), 5);
  await page.locator('.deck-pages button').nth(1).click();
  assert.match(await page.getByLabel('教师备注 · 答案与讲解').inputValue(), /52/);
  await page.getByLabel('学生可见正文').fill('计算 $\\frac{x}{2}$ 并说明理由。');
  await page.getByLabel('课件名称').fill('端到端 · 方程课');
  await page.getByRole('button', { name: '保存课件', exact: true }).click();
  await page.getByText('课件已保存到这节课程', { exact: true }).waitFor();
  assert.equal(await page.locator('.deck-preview .katex').count(), 1);
  const win = application.waitForEvent('window');
  await page.getByRole('button', { name: '投放此页' }).click();
  const viewer = await win;
  await viewer.locator('.lesson-slide .katex').waitFor();
  assert(!/52 张|参考答案/.test(await viewer.locator('body').innerText()));
  assert.equal(await viewer.evaluate(() => typeof window.classmemo), 'undefined');
  await page.getByRole('button', { name: '展示下一页' }).click();
  await viewer.getByRole('heading', { name: '课堂练习 2' }).waitFor();
  await page.getByRole('button', { name: '结束展示' }).click();
  const path = join(workspace, 'lesson.pptx');
  await application.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ filePath, canceled: false });
  }, path);
  await page.getByRole('button', { name: '导出 PPTX' }).click();
  await page.getByText('可编辑课件已导出', { exact: true }).waitFor();
  const zip = await JSZip.loadAsync(await readFile(path));
  assert((await zip.file('ppt/slides/slide2.xml').async('string')).includes('<m:f>'));
  assert((await zip.file('ppt/notesSlides/notesSlide2.xml').async('string')).includes('52 张'));
  await page.screenshot({ path: join(evidence, 'courseware-editor.png'), animations: 'disabled' });
  await page.getByRole('button', { name: '返回工作台' }).click();
  await page.locator('#classmemo-tools[data-open=false]').waitFor({ state: 'attached' });
  await page.reload();
  await page.locator('#stage .scene-svg').waitFor();
  await page.evaluate(() => window.UI.go('timetable'));
  await page.locator('[data-act="cm-lessons"]').click();
  await page.getByRole('tab', { name: '课程列表', exact: true }).click();
  await page
    .locator('.record-card')
    .filter({ hasText: '端到端 · 方程课' })
    .getByRole('button', { name: '打开课件' })
    .click();
  await page.locator('.deck-pages button').nth(1).click();
  assert.match(await page.getByLabel('学生可见正文').inputValue(), /frac/);
  assert.equal(errors.length, 0, errors.join('\n'));
  console.log(
    'E2E: subject pack → editable lesson → isolated formula projection → native PPTX with teacher notes → reopened SQLite lesson',
  );
} catch (error) {
  console.error(
    await page
      ?.locator('#classmemo-tools')
      .evaluate((el) => el.shadowRoot?.textContent?.split('.deck-fields').at(-1)?.slice(-2200))
      .catch(() => ''),
  );
  throw error;
} finally {
  await closeDesktop(application, displayServer);
  await rm(workspace, { recursive: true, force: true });
}
