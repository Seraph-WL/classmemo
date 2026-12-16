// Extract one question across two PDF pages and a separate answer image, without OCR.
import { openPage } from './fixtures/workstation-navigation.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';

const root = resolve(import.meta.dirname, '..');
const data = await mkdtemp(join(tmpdir(), 'cm-paper-crop-'));
const pdf = join(data, '跨页练习.pdf');
const png = join(data, '独立答案.png');
let application, displayServer, page;
const click = name => page.getByRole('button', { name, exact: true }).click();
const choose = path => application.evaluate(({ dialog }, path) => {
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
}, path);
async function checkPage(number) {
  await page.getByAltText('跨页练习.pdf 第 ' + number + ' 页原图', { exact: true }).waitFor();
}
async function dragArea() {
  const surface = page.locator('.paper-crop-surface');
  await surface.scrollIntoViewIfNeeded();
  const box = await surface.boundingBox();
  assert(box?.width > 70 && box.height > 70);
  // Drag in reverse to exercise coordinate normalization.
  await page.mouse.move(box.x + box.width * .88, box.y + box.height * .55);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * .06, box.y + box.height * .05, { steps: 7 });
  await page.mouse.up();
}
try {
  ({ application, displayServer } = await launchDesktop(root, data));
  page = await application.firstWindow();
  page.setDefaultTimeout(16000);
  const bytes = await application.evaluate(async ({ BrowserWindow }) => {
    const win = new BrowserWindow({ show: false });
    try {
      await win.loadURL('data:text/html,' + encodeURIComponent('<style>p{font:32px serif}</style><p style="break-after:page">1. Calculate the area of the triangle.</p><p>Use the measurements from page one.</p>'));
      return Array.from(await win.webContents.printToPDF({ pageSize: 'A4' }));
    } finally { win.destroy(); }
  });
  await writeFile(pdf, Buffer.from(bytes));
  const answer = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 400; c.height = 80;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#161616'; g.font = '24px sans-serif'; g.fillText('Answer: 42 square units', 10, 38);
    return c.toDataURL('image/png').split(',')[1];
  });
  await writeFile(png, Buffer.from(answer, 'base64'));
  await page.locator('[data-act="w-mode"][data-m="blank"]').click();
  await page.locator('#wSub').fill('数学');
  await page.locator('#wClass').fill('七一班');
  await page.locator('[data-act="w-go"]').click();
  await openPage(page, 'resources');
  await page.getByRole('tab', { name: '本地资料' }).click();
  await click('导入整卷与答案');
  await choose(pdf); await click('选择试卷正文');
  await choose(png); await click('添加独立答案原件');
  await page.getByLabel('来源 / 出处', { exact: true }).fill('测试教研组');
  await click('保存资料');
  await click('阅读原件');
  await page.getByRole('navigation', { name: 'PDF 分页' }).getByRole('button', { name: '下一页' }).click();
  await page.getByAltText('原件第 2 页').waitFor();
  await click('识别本页习题');
  await click('从原页截题');
  await checkPage(2);
  await dragArea();
  await page.getByAltText('题图片段 1').waitFor();
  await click('上一页');
  await checkPage(1);
  await dragArea();
  await page.getByAltText('题图片段 2').waitFor();
  const expected = await page.getByAltText('题图片段 2').getAttribute('src');
  await page.getByRole('button', { name: '上移片段' }).last().click();
  assert.equal(await page.getByAltText('题图片段 1').getAttribute('src'), expected);
  await click('截参考答案');
  await page.getByAltText('独立答案.png 第 1 页原图').waitFor();
  await click('截取整页');
  await page.getByAltText('答案片段 1').waitFor();
  await click('校对这道题');
  await page.getByAltText('学生卷题图 2').waitFor();
  await page.getByAltText('教师参考答案图 1').waitFor();
  await page.getByRole('textbox', { name: '题干', exact: true }).fill('三角形的面积');
  await page.getByRole('textbox', { name: '参考答案', exact: true }).fill('');
  await click('继续截题');
  await checkPage(1);
  await click('返回');
  await click('保存已校对题目');
  await page.getByRole('button', { name: '继续从原卷添加题目' }).waitFor();
  const saved = await page.evaluate(async () => {
    const request = window.classmemo.request;
    const q = (await request('entity.list', { kind: 'question', query: '三角形的面积' })).items[0];
    const p = (await request('entity.list', { kind: 'paper', query: '跨页练习' })).items[0];
    const files = await request('attachments.list', { ids: q.data.attachmentIds });
    return { q, p, names: files.map(f => f.name) };
  });
  assert.equal(saved.q.data.answer, '见参考答案图');
  assert.equal(saved.q.data.figureAttachmentIds.length, 2);
  assert.equal(saved.q.data.answerFigureAttachmentIds.length, 1);
  assert(!saved.q.data.figureAttachmentIds.includes(saved.q.data.answerFigureAttachmentIds[0]));
  assert(saved.names.includes('独立答案.png') && saved.names.includes('跨页练习.pdf'));
  assert(saved.q.data.reviewed);
  assert.deepEqual(saved.p.data.items[0].question.figureAttachmentIds, saved.q.data.figureAttachmentIds);
  assert.deepEqual(saved.p.data.items[0].question.answerFigureAttachmentIds, saved.q.data.answerFigureAttachmentIds);
  await click('继续从原卷添加题目');
  await click('从原页截题');
  await checkPage(1);
  await click('截取整页');
  await page.getByAltText('题图片段 1').waitFor();
  // Leaving a partially assembled question must be reversible.
  await click('返回');
  await click('继续编辑');
  await page.getByAltText('题图片段 1').waitFor();
  console.log('Verified offline multipage PDF and image crops, fragment order, local reader page handoff, separate answer figures, editable review and the linked paper snapshot.');
} catch (error) {
  console.error((await page?.locator('[role=dialog]').last().innerText({timeout:1000}).catch(() => '') || '').slice(-1100));
  throw error;
} finally {
  await closeDesktop(application, displayServer);
  await rm(data, { recursive: true, force: true });
}
