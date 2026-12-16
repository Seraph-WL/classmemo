import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';
import { openPage, openSettings } from './fixtures/workstation-navigation.mjs';

const root = resolve(import.meta.dirname, '..');
const workspace = await mkdtemp(join(tmpdir(), 'cm-polish-'));
const evidence = process.env.CLASSMEMO_UX_EVIDENCE;
if (evidence) await mkdir(evidence, {recursive:true});
let app, server, page;
try {
  ({application:app, displayServer:server} = await launchDesktop(root, workspace));
  page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(8500);
  const win = await app.browserWindow(page);
  const at = name => page.getByRole('button',{name,exact:true});
  const go = key => openPage(page,key);
  const check = async name => {
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name);
    if (evidence) await page.screenshot({path:join(evidence,name + '.png'),scale:'css',animations:'disabled'});
  };
  await page.getByLabel('任教班级').fill('初二（1）班、初二（2）班');
  await page.getByLabel('教师称呼').fill('沈老师');
  await page.getByLabel('任教学科').fill('物理');
  await at('建立班级并进入').click();
  await page.locator('#stage .scene-svg').waitFor();
  await page.evaluate(() => window.classmemoWorkbench.flush());

  for (const [width,height,colorScheme] of [[900,720,'light'],[1440,900,'dark']]) {
    await win.evaluate((window,size) => window.setContentSize(...size),[width,height]);
    await page.emulateMedia({colorScheme,reducedMotion:'reduce'});
    await page.waitForFunction(w => innerWidth === w, width);
    await go('courseware');
    await page.locator('.courseware-empty').waitFor();
    assert.equal(await page.getByLabel('搜索备课与课件').count(),0);
    assert.equal(await at('新建课件').count(),1);
    await check('courseware-' + width);
    await go('today');
    await page.getByLabel('快速添加待办').press('Enter');
    assert.equal(await page.getByRole('dialog').count(),0);
    await page.locator('.today-options').waitFor();
    const tabs = page.getByRole('tablist',{name:'协作观察分类'}).getByRole('tab');
    assert.equal(await tabs.count(),4);
    assert.equal(new Set(await tabs.evaluateAll(nodes => nodes.map(el => el.getBoundingClientRect().top))).size,1);
    await check('today-' + width);
    await go('records');
    await at('新建文字记录').click();
    await page.getByText('未配置文本模型',{exact:true}).waitFor();
    assert.equal(await at('AI 整理').count(),0);
    assert(await page.locator('.record-ai-options').evaluate(el =>
      el.getBoundingClientRect().bottom <= el.closest('.modal-body').getBoundingClientRect().bottom + 1));
    await check('record-' + width);
    await at('去配置').click();
    await page.getByRole('dialog',{name:'评语与教案生成'}).waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('dialog',{name:'评语与教案生成'}).waitFor({state:'hidden'});
    await page.getByRole('dialog',{name:'新建文字记录'}).waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({state:'hidden'});
    await openSettings(page,'ai');
    await page.locator('.model-management:not([open])').waitFor();
    assert.equal(await at('添加模型服务').isVisible(),false);
    await check('settings-' + width);
    await openSettings(page,'sync');
    await page.locator('.collab-guide li[aria-current="step"]').getByText('发起邀请').waitFor();
    await check('sharing-' + width);
    await go('qpaper');
    const create = page.locator('[data-act="qp-new"]').first();
    await create.or(page.locator('.cm-chapter-picker')).first().waitFor();
    if (await create.isVisible()) await create.click();
    await page.locator('.cm-chapter-picker:not([open])').waitFor();
    await check('paper-' + width);
  }
  assert.deepEqual(errors,[]);
  console.log('PASS empty library, one-row collaboration, quick dates, record fallback, nested setup, settings and paper filters');
} catch (error) {
  if (page && evidence) await page.screenshot({path:join(evidence,'error.png'), scale:'css'});
  throw error;
} finally {
  await closeDesktop(app,server);
  await rm(workspace,{recursive:true,force:true});
}
