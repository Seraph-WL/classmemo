import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';

const root = resolve(import.meta.dirname, '..');
const workspace = await mkdtemp(join(tmpdir(), 'classmemo-zhiti-'));
const folder = join(workspace, 'StudySI数据');
for (const name of ['questions', 'papers']) await mkdir(join(folder, name), { recursive:true });
function figure(color) {
  const canvas = createCanvas(140, 60);
  const pen = canvas.getContext('2d');
  pen.fillStyle = color;
  pen.fillRect(0, 0, 140, 60);
  return canvas.toDataURL('image/png');
}
const title = '方程图像随堂练习';
const question = {
  id: 15, paper_id: 7, order: 1, created_at: '2024-03-11T02:02:00Z', text: '结合两幅图求解',
  image: figure('#eee5de'), answer: 'B', answerImage: figure('#372b44'),
  content: { type:'doc', content:[
    { type:'paragraph', content:[{type:'text', text:'结合两幅图求解 '}, {type:'mathInline', attrs:{latex:'x^2=4'}}] },
    { type:'figure', attrs:{src:figure('#2f6040') } }, {type:'figure',attrs:{src:figure('#ab8b60')}},
  ] }, analysis:'教师专用讲解', question_type:'单选题', difficulty:3, knowledge:['二次方程'],
};
await writeFile(join(folder, 'papers', '7.json'), JSON.stringify({ id:7,title,subject:'数学',grade:'八年级',year:2024,created_at:'2024-03-11T02:00:00Z' }));
await writeFile(join(folder, 'questions', '15.json'), JSON.stringify(question));
let application, displayServer, page;
async function open() {
  ({ application, displayServer } = await launchDesktop(root, workspace));
  page = await application.firstWindow();
  page.setDefaultTimeout(15_000);
  await application.evaluate(({dialog}, path) => { dialog.showOpenDialog = async () => ({ filePaths:[path], canceled:false }); }, folder);
}
async function bankImport() {
  await page.evaluate(() => window.UI.go('qbank'));
  await page.locator('#main .page-head [data-act="qb-import"]').click();
  await page.getByRole('button', {name:'导入已有题库'}).click();
  await page.getByRole('button', {name:'选择知题数据目录'}).click();
  await page.getByRole('combobox', {name:'知题试卷'}).waitFor();
  await page.getByRole('button', {name:'校对题目', exact:true}).click();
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
  const { id, data } = stored[0];
  assert.equal(data.figureAttachmentIds.length, 2);
  assert.equal(data.answerFigureAttachmentIds.length, 1);
  const attachment = key => 'classmemo://attachment/' + key;
  const questionImages = data.figureAttachmentIds.map(attachment);
  const answerImage = attachment(data.answerFigureAttachmentIds[0]);
  const card = page.locator(`.q-list .q-card:has([data-act="qb-edit"][data-id="${id}"])`);
  await card.waitFor();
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
  await page.getByLabel('正确选项', {exact:true}).fill('C');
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
  await bankImport();
  await page.getByText(/1 道题已在题库中/).waitFor();
  assert.equal(await page.evaluate(async () => (await window.classmemo.request('entity.list', {kind:'question',query:'结合两幅图求解'})).total), 1);
  console.log('Verified native ZhiTi import, formula, ordered figures, private answer, paper snapshots, cold restart and duplicate import.');
} finally {
  await closeDesktop(application, displayServer);
  await rm(workspace, {recursive:true,force:true});
}
