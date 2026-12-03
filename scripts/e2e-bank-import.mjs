import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';

const root = resolve(import.meta.dirname, '..');
const workspace = await mkdtemp(join(tmpdir(), 'classmemo-question-bank-'));
const input = join(workspace, '备课组题库.json');
function figure(color) {
  const canvas = createCanvas(140, 60);
  const pen = canvas.getContext('2d');
  pen.fillStyle = color;
  pen.fillRect(0, 0, 140, 60);
  return canvas.toDataURL('image/png');
}
const question = {stem:'结合两幅图求解 $x^2=4$。', type:'single', options:['0','2','4','8'], answer:'B', grade:'八年级', subject:'数学', explanation:'教师专用讲解'};
await writeFile(input, JSON.stringify([question]));
let application, displayServer, page;
async function open() {
  ({ application, displayServer } = await launchDesktop(root, workspace));
  page = await application.firstWindow();
  page.setDefaultTimeout(15_000);
  await application.evaluate(({dialog}, path) => { dialog.showOpenDialog = async () => ({ filePaths:[path], canceled:false }); }, input);
}
async function bankImport() {
  await page.evaluate(() => window.UI.go('qbank'));
  await page.locator('#main .page-head [data-act="qb-import"]').click();
  await page.getByRole('button', {name:'导入已有题库'}).click();
  await page.getByRole('button', {name:'选择题库文件'}).click();
}
try {
  await open();
  await page.locator('[data-act="w-mode"][data-m="demo"]').click();
  await page.locator('[data-act="w-go"]').click();
  await page.locator('#stage .scene-svg').waitFor();
  await bankImport();
  assert.match(await page.getByLabel('题干', {exact:true}).inputValue(), /\$x\^2=4\$/);
  await page.getByRole('button', {name:'保存已校对题目'}).click();
  await page.locator('#classmemo-tools[data-open=false]').waitFor({state:'attached'});
  const stored = await page.evaluate(async () => (await window.classmemo.request('entity.list', {kind:'question',query:'结合两幅图求解'})).items);
  assert.equal(stored.length, 1);
  // Also exercise a saved question with separate teaching and answer illustrations.
  const { id, data } = await page.evaluate(async ({question, pictures}) => {
    const [first, second, answer] = await Promise.all(pictures.map((src,i) => window.classmemo.importImage(src, '图' + i + '.png')));
    const data = {...question.data, figureAttachmentIds:[first.id, second.id], answerFigureAttachmentIds:[answer.id],
      attachmentIds:[...question.data.attachmentIds ?? [], first.id, second.id, answer.id]};
    return window.classmemo.request('entity.put',{kind:'question',id:question.id,expectedRevision:question.revision,data});
  }, {question:stored[0], pictures:[figure('#738ab0'),figure('#6bafa2'),figure('#c18474')]});

  assert.equal(data.figureAttachmentIds.length, 2);
  assert.equal(data.answerFigureAttachmentIds.length, 1);
  const attachment = key => 'classmemo://attachment/' + key;
  const questionImages = data.figureAttachmentIds.map(attachment);
  const answerImage = attachment(data.answerFigureAttachmentIds[0]);
  const card = page.locator(`.q-list .q-card:has([data-act="qb-edit"][data-id="${id}"])`);
  await card.getByAltText('题图').first().waitFor();
  assert.deepEqual(await card.locator('img[alt="题图"]').evaluateAll(imgs => imgs.map(img => img.src)), questionImages);
  await card.locator('summary').filter({hasText:'答案与解析'}).click();
  assert.equal(await card.getByAltText('参考答案图').getAttribute('src'), answerImage);
  await page.evaluate(() => window.UI.go('qpaper'));
  await page.locator('[data-act="qp-new-menu"]').click();
  await page.locator('[data-act="qp-new"][data-k="quiz"]').click();
  await page.getByLabel('试卷标题').fill('跨工具图题测试卷');
  await page.locator('[data-inp="qp-q"]').fill('结合两幅图求解');
  await page.locator(`[data-act="qp-add"][data-id="${id}"]`).click();
  await page.evaluate(() => window.classmemoWorkbench.flush());
  const captured = await page.evaluate(() => {
    const old = window.open;
    let html = '';
    window.open = () => ({ document:{write(chunk){ html += chunk; },close(){}} });
    try {
      window.qPrint(window.curPaper(false), 'paper');
      const student = html;
      html = '';
      window.qPrint(window.curPaper(false), 'answer');
      return {student, teacher:html};
    } finally { window.open = old; }
  });
  for (const url of questionImages) assert(captured.student.includes(url));
  assert(!captured.student.includes(answerImage));
  assert(!captured.student.includes('教师专用讲解'));
  assert(captured.teacher.includes(answerImage));
  await page.evaluate(() => window.UI.go('qbank'));
  await page.locator(`[data-act="qb-edit"][data-id="${id}"]`).click();
  await page.getByRole('button', {name:'移除题图 1', exact:true}).click();
  await page.locator('[data-act="qe-ans-l"][data-l="C"]').click();
  await page.locator('[data-act="qe-save"]').click();
  await page.evaluate(() => window.classmemoWorkbench.flush());
  const edited = await page.evaluate(key => window.classmemo.request('entity.get', {id:key}), id);
  assert.equal(edited.data.answer, 'C');
  assert.deepEqual(edited.data.figureAttachmentIds, data.figureAttachmentIds.slice(1));
  assert.deepEqual(edited.data.answerFigureAttachmentIds, data.answerFigureAttachmentIds);
  await closeDesktop(application, displayServer);
  application = undefined;
  await open();
  await page.locator('#app .nav').first().waitFor();
  const snapshot = await page.evaluate(async () => (await window.classmemo.request('entity.list', {kind:'paper',query:'跨工具图题测试卷'})).items[0].data.items[0].question);
  assert.deepEqual(snapshot.figureAttachmentIds, data.figureAttachmentIds);
  assert.deepEqual(snapshot.answerFigureAttachmentIds, data.answerFigureAttachmentIds);
  assert.equal(snapshot.answer, 'B');
  assert.equal(snapshot.grade, '八年级');
  // Paste through the real question editor without touching the system clipboard.
  await page.evaluate(() => window.UI.go('qbank'));
  await page.locator(`[data-act="qb-edit"][data-id="${id}"]`).click();
  const priorImage = await page.evaluate(() => window.QE.q.img);
  await page.locator('#qeBody').evaluate((editor, png) => {
    const clipboard = new DataTransfer();
    const bytes = Uint8Array.from(atob(png.split(',')[1]), ch => ch.charCodeAt(0));
    clipboard.items.add(new File([bytes], '课堂截图.png', {type:'image/png'}));
    editor.dispatchEvent(new ClipboardEvent('paste', {clipboardData:clipboard, bubbles:true, cancelable:true}));
  }, figure('#227766'));
  await page.waitForFunction(before => window.QE?.q.img && window.QE.q.img !== before, priorImage);
  await page.locator('[data-act="qe-save"]').click();
  await page.evaluate(() => window.classmemoWorkbench.flush());
  const pasted = await page.evaluate(key => {
    const q = window.S.qb.find(item => item.id === key);
    return window.IMG.url(q.img);
  }, id);
  assert.match(pasted, /^classmemo:\/\/attachment\//);
  await page.locator(`[data-act="qb-edit"][data-id="${id}"]`).click();
  const preview = page.locator('#qeBody img[alt="题图"]').first();
  await preview.waitFor();
  assert.equal(await preview.getAttribute('src'), pasted);
  await page.waitForFunction(url => Array.from(document.querySelectorAll('#qeBody img')).some(img => img.src === url && img.naturalWidth > 0), pasted);
  console.log('Verified pasted question image is reusable as a rendered local attachment without a workspace reload.');
  console.log('Verified general JSON bank import, formula, ordered figures, private answer, paper snapshots and cold restart.');
} finally {
  await closeDesktop(application, displayServer);
  await rm(workspace, {recursive:true,force:true});
}
