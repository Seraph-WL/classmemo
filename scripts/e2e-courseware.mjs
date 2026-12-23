import { checkOfflineHtml } from './fixtures/offline-html.mjs';
import { openPage } from './fixtures/workstation-navigation.mjs';
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';
import { mkdtemp, readFile, writeFile, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { createCanvas } from '@napi-rs/canvas';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';

const root = resolve(import.meta.dirname, '..');
const workspace = await mkdtemp(join(tmpdir(), 'classmemo-courseware-'));
const evidence = join(root, 'apps/desktop/test-results/courseware');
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
  await openPage(page, 'resources');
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
  const diagram = createCanvas(240, 125), pen = diagram.getContext('2d');
  pen.fillStyle = '#eff6ef'; pen.fillRect(0, 0, 240, 125);
  pen.strokeStyle = '#315e50'; pen.lineWidth = 3;
  pen.beginPath(); pen.moveTo(24, 99); pen.lineTo(100, 20); pen.lineTo(215, 99); pen.closePath(); pen.stroke();
  await page.evaluate(async dataUrl => {
    const bridge = window.classmemo;
    const resources = await bridge.request('entity.list', {kind:'workstation', limit:500});
    const pack = resources.items.find(item => item.data?.value?.title === '用方程解释数量关系');
    const question = await bridge.request('entity.get', {id:pack.data.value.questionIds[0]});
    const image = await bridge.importImage(dataUrl, '课堂示意图');
    await bridge.request('entity.put', {kind:'question', id:question.id, expectedRevision:question.revision,
      data:{...question.data, figureAttachmentIds:[image.id]}});
  }, diagram.toDataURL('image/png'));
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
  const local = page.getByRole('region', { name:'学生画面预览' });
  assert.doesNotMatch(await local.innerText(), /52 张|参考答案/);
  await page.locator('.deck-pages button').nth(2).click();
  assert.equal(await page.getByLabel('本页标题').inputValue(), '课堂练习 2');
  assert.equal(application.windows().length, 1);
  const exportLesson = async (format, toast, withNotes = false) => {
    const path = join(workspace, (withNotes ? 'teacher' : 'student') + '.' + format);
    await application.evaluate(({dialog}, filePath) => {
      dialog.showSaveDialog = async () => ({filePath, canceled:false});
    }, path);
    await page.getByRole('button', {name:'导出课件', exact:true}).click();
    await page.getByLabel('文件格式').selectOption(format);
    const exportDialog = page.getByRole('dialog', {name:'导出课件'});
    const disclosure = exportDialog.locator('summary', {hasText:'核对学生可见内容'});
    await disclosure.focus();
    await disclosure.press('Enter');
    const preview = exportDialog.getByRole('region', {name:'学生画面预览'});
    await preview.waitFor();
    await disclosure.press('Tab');
    const previous = exportDialog.getByRole('button', {name:'预览上一页'});
    assert(await previous.evaluate(el => el.getRootNode().activeElement === el));
    await previous.press('Enter');
    await preview.locator('.katex').first().waitFor();
    assert(!/52 张|参考答案/.test(await preview.innerText()), 'notes stay out of the visible student content');
    if (!withNotes && format === 'pptx') await exportDialog.screenshot({path:join(evidence, 'export-student-preview.png')});
    if (format === 'pptx') {
      const notes = page.getByRole('checkbox', {name: '附上教师备注和参考答案'});
      assert.equal(await notes.isChecked(), false);
      if (withNotes) {
        await notes.check();
        await exportDialog.getByText('拿到这份文件的人可以查看备注和参考答案。').waitFor();
      }
    }
    await page.getByRole('button', {name:'导出 ' + format.toUpperCase(), exact:true}).click();
    await page.getByText(toast, {exact:true}).waitFor();
    return path;
  };
  const zip = await JSZip.loadAsync(await readFile(await exportLesson('pptx', '教师版课件已导出', true)));
  assert((await zip.file('ppt/slides/slide2.xml').async('string')).includes('<m:f>'));
  assert((await zip.file('ppt/notesSlides/notesSlide2.xml').async('string')).includes('52 张'));
  assert(Object.keys(zip.files).some(path => path.startsWith('ppt/media/') && !zip.files[path].dir));
  const classroomZip = await JSZip.loadAsync(await readFile(await exportLesson('pptx', 'PPTX 学生课件已导出')));
  const classroomXml = await Promise.all(classroomZip.file(/\.xml$/i).map(part => part.async('string')));
  assert(!/52 张|参考答案/.test(classroomXml.join('')), 'a shared classroom PC receives no teacher notes');
  assert((await classroomZip.file('ppt/slides/slide2.xml').async('string')).includes('<m:f>'));
  assert(Object.keys(classroomZip.files).some(path => path.startsWith('ppt/media/') && !classroomZip.files[path].dir));
  const savedHtml = await exportLesson('html', 'HTML 学生课件已导出');
  const html = await readFile(savedHtml, 'utf8');
  assert(html.includes('data:font/woff2;base64,') && html.includes('data:image/png;base64,') && html.includes('<mfrac>'));
  assert(!/52 张|参考答案/.test(html));
  await checkOfflineHtml(application, savedHtml, async offline => {
    assert.equal(await offline.locator('article').count(), 5);
    const second = offline.locator('#slide-2');
    await second.locator('.katex').first().waitFor();
    assert.doesNotMatch(await offline.locator('body').innerText(), /52 张|参考答案/);
    await second.getByRole('link', {name:'下一页'}).click();
    await offline.waitForURL(url => url.hash === '#slide-3');
    await offline.locator('#slide-3').getByRole('heading', {name:'课堂练习 2'}).waitFor();
  });
  const pdf = await getDocument({data:new Uint8Array(await readFile(await exportLesson('pdf', 'PDF 学生课件已导出')))}).promise;
  try {
    assert.equal(pdf.numPages, 5);
    const text = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const rendered = await pdf.getPage(n);
      text.push((await rendered.getTextContent()).items.map(t => t.str || '').join(''));
      if (n === 2) {
        assert((await rendered.getOperatorList()).fnArray.some(op => op === OPS.paintImageXObject || op === OPS.paintInlineImageXObject));
        const viewport = rendered.getViewport({scale:1});
        const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
        await rendered.render({canvasContext:canvas.getContext('2d'), viewport}).promise;
        await writeFile(join(evidence, 'courseware-pdf-page.png'), canvas.toBuffer('image/png'));
      }
    }
    assert(text[1].includes('并说明理由') && text[1].includes('x'));
    assert(!/52 张|参考答案/.test(text.join('')));
  } finally { await pdf.destroy(); }
  await page.screenshot({ path: join(evidence, 'courseware-editor.png'), animations: 'disabled' });
  await page.getByRole('button', { name: '返回科目资源', exact:true }).click();
  await page.getByRole('heading', { name: '学科资源中心' }).waitFor();
  await openPage(page, 'class');
  await page.locator('#classmemo-tools[data-open=false]').waitFor({ state: 'attached' });
  await page.locator('#stage .scene-svg').waitFor();
  await page.evaluate(() => window.classmemoWorkbench.flush());
  await page.reload();
  await page.locator('#stage .scene-svg').waitFor();
  await openPage(page, 'lessons');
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
    'E2E: subject pack → editable lesson → local formula preview → teacher PPTX + offline student PPTX/PDF/HTML with math and figures, private fields 0 → reopened SQLite lesson',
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
