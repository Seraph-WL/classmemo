// Real Electron pickers span the upstream document and the React ShadowRoot.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';

const root = resolve(import.meta.dirname, '..');
const profile = await mkdtemp(join(tmpdir(), 'classmemo-selects-'));
const evidence = join(root, '.superpowers/evidence/selects');
await mkdir(evidence, { recursive: true });
let application, displayServer, page;
try {
  ({ application, displayServer } = await launchDesktop(root, profile));
  page = await application.firstWindow();
  page.setDefaultTimeout(15000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('[data-act="w-mode"][data-m="demo"]').click();
  await page.locator('[data-act="w-go"]').click();
  await page.locator('#stage .scene-svg').waitFor();
  await page.evaluate(() => window.classmemoWorkbench.flush());
  const size = width => application.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setSize(width, 800), width);
  const capture = name => page.screenshot({ path: join(evidence, name + '.png'), scale: 'css', animations: 'disabled' });
  await size(1024);
  await page.locator('#app [data-act="cm-records"]').click();
  await page.getByRole('button', { name: '新建文字记录', exact: true }).click();
  const editor = page.getByRole('dialog', {name:'新建文字记录'});
  const student = editor.getByRole('combobox', {name:'关联学生',exact:true});
  await student.locator('option').nth(1).waitFor({ state:'attached' });
  assert.equal(await student.evaluate(n => getComputedStyle(n).appearance), 'base-select');
  const initial = await student.inputValue();
  assert.equal(await student.locator('option:checked').textContent(), '待确认 / 不关联');
  await page.mouse.move(0, 0);
  await capture('student-closed-1024');
  await student.focus();
  await page.keyboard.press('Space');
  await student.evaluate(n => { if (!n.matches(':open')) throw Error('Space did not open the student menu'); });
  await capture('student-open-1024');
  const box = await student.evaluate(n => {
    const r = n.options[0].getBoundingClientRect();
    return {left:r.left,right:r.right,viewport:innerWidth, overflow:document.documentElement.scrollWidth>innerWidth};
  });
  assert(box.right <= box.viewport && box.left >= 0 && !box.overflow);
  await page.keyboard.press('Escape');
  assert.equal(await editor.isVisible(), true, 'Escape from an open menu must keep its editor');
  assert.equal(await student.inputValue(),initial);
  await student.focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  assert.equal(await student.inputValue(), await student.locator('option').nth(1).getAttribute('value'));
  await student.click();
  await student.locator('option').first().click();
  assert.equal(await student.inputValue(),initial);

  // Small secondary displays and long names exercise both the trigger and the
  // top-layer option list. The production minimum size remains untouched.
  const minimum = await application.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    const previous = win.getMinimumSize();
    win.setMinimumSize(640, 600);
    return previous;
  });
  await size(760);
  const longName = '班级协调会记录与学生姓名'.repeat(12);
  await student.evaluate((n, label) => n.add(new Option(label, 'long-name-proof')), longName);
  await student.click();
  const longOption = student.locator('option[value="long-name-proof"]');
  await longOption.scrollIntoViewIfNeeded();
  const edge = await longOption.evaluate(n => {
    const r = n.getBoundingClientRect();
    return {left:r.left,right:r.right,viewport:innerWidth,lines:r.height / parseFloat(getComputedStyle(n).lineHeight)};
  });
  assert(edge.left >= 0 && edge.right <= edge.viewport && edge.lines > 2);
  await capture('student-long-open-760');
  await page.keyboard.press('Escape');
  await student.evaluate(n => {
    n.querySelector('option[value="long-name-proof"]').remove();
    n.disabled = true;
    if (getComputedStyle(n).cursor !== 'not-allowed') throw Error('Missing disabled style');
    n.disabled = false;
  });
  await size(1024);
  await application.evaluate(({BrowserWindow}, [w,h]) => BrowserWindow.getAllWindows()[0].setMinimumSize(w,h), minimum);
  await editor.getByRole('button',{name:'关闭',exact:true}).last().click();
  await page.locator('#app .side [data-act="go"][data-page="qbank"]').click();

  // Check a delegated change handler on the pinned workbench, also with the menu near the right edge.
  const sort = page.locator('select[data-chg="qb-sort"]');
  await sort.click();
  await capture('question-bank-open-1024');
  await sort.locator('option[value="err"]').click();
  assert.equal(await page.locator('select[data-chg="qb-sort"]').inputValue(), 'err');

  // Confirm a real pending OCR review through the same select and underlying React onChange.
  const question = await page.evaluate(()=>window.classmemo.request('entity.put',{kind:'question',data:{stem:'下拉框校对验收题',type:'short',answer:'5',reviewed:false}}));
  await page.locator('#main .page-head [data-act="qb-import"]').click();
  await page.getByRole('button',{name:'识题与校对',exact:true}).click();
  await page.getByRole('button',{name:'编辑题目：下拉框校对验收题'}).click();
  const type = page.getByRole('dialog',{name:'编辑题目'}).getByRole('combobox',{name:'题型',exact:true});
  await type.click();
  await capture('ocr-review-open-1024');
  await type.locator('option[value="essay"]').click();
  await page.getByRole('button',{name:'保存题目',exact:true}).click();
  await page.getByText('没有待校对的题目',{exact:true}).waitFor();
  const saved = await page.evaluate(id=>window.classmemo.request('entity.get',{id}),question.id);
  assert.equal(saved.data.type,'essay'); assert.equal(saved.data.reviewed,true);
  console.log('Verified native select across document and ShadowRoot, keyboard, pointer, event handlers, and reviewed SQLite data.');
} catch(error) {
  await page?.screenshot({path:join(evidence,'failure.png'), scale:'css',animations:'disabled'}).catch(()=>{});
  throw error;
} finally {
  await closeDesktop(application,displayServer);
  await rm(profile,{recursive:true,force:true});
}
