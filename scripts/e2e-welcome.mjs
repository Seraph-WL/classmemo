import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';

const root = resolve(import.meta.dirname, '..');
const folder = await mkdtemp(join(tmpdir(), 'cm-welcome-flows-'));
const evidence = process.env.CLASSMEMO_WELCOME_EVIDENCE || join(tmpdir(), 'cm-welcome-proof');
await mkdir(evidence, { recursive: true });
let app, server, page;
async function open(workspace) {
  ({ application: app, displayServer: server } = await launchDesktop(root, join(folder, workspace)));
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
}
async function close() {
  await closeDesktop(app, server); app = undefined; server = undefined;
}
const button = name => page.getByRole('button', { name, exact: true });
const api = (method, params = {}) => page.evaluate(({ method, params }) => window.classmemo.request(method, params), { method, params });
async function classroom() {
  await page.locator('#stage .scene-svg').waitFor();
  await page.evaluate(() => window.classmemoWorkbench.flush());
}
async function capture(width, height, scheme) {
  await app.evaluate(({ BrowserWindow }, [w, h]) => {
    const window = BrowserWindow.getAllWindows()[0];
    window.setMinimumSize(360, 300);
    window.setContentSize(w, h);
  }, [width, height]);
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
  await page.waitForFunction(w => innerWidth === w, width);
  const welcome = page.locator('#welcome');
  assert(await welcome.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await button('建立班级并进入').scrollIntoViewIfNeeded();
  assert(await button('建立班级并进入').evaluate(el => el.getBoundingClientRect().bottom <= innerHeight + 1));
  await welcome.evaluate(el => { el.scrollTop = 0; });
  await page.screenshot({path:join(evidence, 'welcome-' + width + '-' + height + '-' + scheme + '.png'), animations:'disabled'});
}
try {
  await open('teacher');
  const form = page.locator('#welcome');
  await form.waitFor();
  assert.equal(await api('entity.list', {kind:'class'}).then(result => result.total), 0);
  assert.equal(await form.getByRole('button', { name:'我的班级' }).getAttribute('aria-pressed'), 'true');
  await capture(1440, 900, 'light');
  await capture(720, 560, 'dark');
  await capture(400, 460, 'light');
  await capture(1060, 740, 'light');
  await button('建立班级并进入').click();
  await page.getByText('请先填写一个班名。').waitFor();
  await page.getByLabel('任教班级').fill('高二（1）班、高二（1）班');
  await page.getByText('有相同的班名，请区分后再建立。').waitFor();
  await page.getByLabel('任教班级').fill('高二（1）班、高二（2）班');
  assert.equal(await page.getByLabel('学段', {exact:true}).inputValue(),'高中');
  await page.getByLabel('学段', {exact:true}).selectOption('小学');
  await page.getByLabel('任教班级').fill('高二甲班、高二乙班');
  assert.equal(await page.getByLabel('学段', {exact:true}).inputValue(),'小学');
  await button('按班名识别').focus(); await page.keyboard.press('Enter');
  assert.equal(await page.getByLabel('学段', {exact:true}).inputValue(),'高中');
  await page.getByLabel('班主任班级').selectOption('高二乙班');
  await page.getByLabel('我担任班主任').uncheck();
  assert(!await page.getByLabel('班主任班级').isVisible());
  await page.getByLabel('我担任班主任').check();
  assert.equal(await page.getByLabel('班主任班级').inputValue(),'高二乙班');
  await page.getByLabel('教师称呼').fill('沈老师'); await page.getByLabel('任教学科').fill('物理');
  await page.locator('.cm-w-character summary').focus(); await page.keyboard.press('Enter');
  await button('男老师').click();
  assert.equal(await page.getByLabel('教师称呼').inputValue(),'沈老师');
  await button('体验示例').focus(); await page.keyboard.press('Space');
  assert(await button('进入示例工作台').isVisible());
  assert.equal(await api('entity.list', {kind:'class'}).then(result => result.total),0);
  await button('我的班级').click();
  assert.equal(await page.getByLabel('任教班级').inputValue(),'高二甲班、高二乙班');
  await button('建立班级并进入').focus(); await page.keyboard.press('Enter');
  await classroom();
  const saved = await page.evaluate(() => {
    const { settings, classes } = window.S;
    return { teacher:settings.teacher, stage:settings.stage, grade:settings.grade,
      classNames:classes.map(item=>item.name), homeroom:classes.find(item=>item.id === settings.hr)?.name };
  });
  assert.deepEqual(saved, { teacher:{name:'沈老师',gender:'M',subject:'物理'}, stage:'高中', grade:'高二',
    classNames:['高二甲班','高二乙班'], homeroom:'高二乙班' });
  const portable = await page.evaluate(() => JSON.stringify(window.S));
  await close(); await open('teacher'); await classroom();
  assert.equal(await page.locator('#welcome').count(),0);
  assert.equal(await api('entity.list',{kind:'class'}).then(result=>result.total),2);
  await close(); await open('regular');
  await page.getByLabel('任教班级').fill('篮球队'); await page.getByLabel('我担任班主任').uncheck();
  await button('建立班级并进入').click(); await classroom();
  assert(!await page.evaluate(()=>window.S.settings.hr));
  assert.equal((await api('entity.list',{kind:'class'})).total,1);
  await close(); await open('demo');
  await button('体验示例').click(); await button('进入示例工作台').click(); await classroom();
  assert.equal((await api('entity.list',{kind:'student'})).total,134);
  await close(); await open('restore');
  const chooser = page.waitForEvent('filechooser');
  await button('恢复 JSON 备份').focus(); await page.keyboard.press('Enter');
  await (await chooser).setFiles({name:'教师工作台.json',mimeType:'application/json',buffer:Buffer.from(portable)});
  const modal = page.locator('#modalHost .modal');
  await modal.getByText('从备份恢复',{exact:true}).waitFor();
  assert.equal(await modal.getByRole('button',{name:'取消'}).evaluate(node => node === document.activeElement), true);
  await page.keyboard.press('Escape');
  assert.equal(await button('恢复 JSON 备份').evaluate(node => node === document.activeElement), true);
  assert.equal(await api('entity.list',{kind:'class'}).then(result=>result.total),0);
  await page.locator('#wBackup').setInputFiles({name:'教师工作台.json',mimeType:'application/json',buffer:Buffer.from(portable)});
  await modal.getByRole('button',{name:'恢复',exact:true}).click(); await classroom();
  assert.equal((await api('entity.list',{kind:'class'})).total,2);
  assert.equal(await page.evaluate(()=>window.S.settings.teacher.name),'沈老师');
  console.log('PASS actual welcome layouts, keyboard, inference and override, teacher role, later homeroom, persisted classes, opt-in sample and portable backup restore.', evidence);
} finally {
  await close(); await rm(folder, {recursive:true,force:true});
}
