import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {closeDesktop, launchDesktop} from './fixtures/desktop-session.mjs';

const root = resolve(import.meta.dirname, '..');
const profile = await mkdtemp(join(tmpdir(), 'classmemo-agenda-'));
const evidence = join(root, '.superpowers/evidence/agenda');
await mkdir(evidence, {recursive: true});
let app, server, page;
try {
  ({application: app, displayServer: server} = await launchDesktop(root, profile));
  page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const resize = width => app.evaluate(({BrowserWindow}, width) => BrowserWindow.getAllWindows()[0].setContentSize(width, 820), width);
  // Keep renderer time local, including when CI and the school use different time zones.
  const localInstant = time => page.evaluate(time => +new Date('2026-12-02T' + time), time);
  const at = async time => {
    await page.clock.setFixedTime(await localInstant(time));
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  };
  await resize(1440);
  await at('09:10:00');
  await page.emulateMedia({colorScheme: 'light', reducedMotion: 'reduce'});
  page.setDefaultTimeout(8000);
  await page.locator('[data-act="w-mode"][data-m="demo"]').click();
  await page.locator('[data-act="w-go"]').click();
  await page.locator('#stage .scene-svg').waitFor();
  await page.evaluate(() => window.classmemoWorkbench.flush());
  const native = page.locator('#app .side [data-page="class"]');
  const dashboard = page.getByRole('link', {name: '今日工作台', exact: true});
  const enterToday = async () => {
    await dashboard.click();
    await page.getByRole('heading', {name: '今日工作台', exact: true}).waitFor();
  };
  const classes = await page.evaluate(async () => {
    const {S} = window;
    const first = window.curCls(), [second, third] = S.classes.filter(c => c.id !== first.id);
    const periods = S.settings.periods.slice(0, 5);
    S.settings.periods = periods.map((p, i) => ({...p,
      start: ['08:00','09:20','09:40','10:00','11:00'][i],
      end: ['08:45','09:30','09:50','10:45','11:45'][i]}));
    const entries = [
      {cid:first.id, kind:'正课'}, {kind:'教研', note:'集体研讨'},
      {cid:third.id, kind:'正课'}, {cid:third.id, kind:'正课'}, {cid:first.id, kind:'正课'}
    ];
    S.tt = Object.fromEntries(periods.map((p,i) => ['3|' + p.id, entries[i]]));
    S.changes = [
      {id:'fixture-cancel', date:'2026-12-02', pid:periods[2].id, act:'cancel'},
      {id:'fixture-move', date:'2026-12-02', pid:periods[3].id, act:'set', cid:second.id, kind:'正课', room:'杏园 305'}
    ];
    window.save(true);
    await window.classmemoWorkbench.flush();
    window.UI.go('class');
    return {first:first.id, second:second.id, name:second.name, periods:periods.map(p => p.id)};
  });
  const state = () => page.evaluate(() => ({cid:window.curCls().id, mode:window.Cls.mode}));
  const summary = page.locator('#rail [data-agenda-next]');
  const toggle = page.locator('.cm-overview [data-agenda-toggle]');
  const list = page.locator('#rail [data-agenda-list]');
  await summary.filter({hasText:'杏园 305'}).waitFor();
  assert((await summary.innerText()).includes(classes.name));
  assert((await summary.innerText()).includes('10:00'));
  assert.equal(await summary.getAttribute('data-agenda-state'), 'next');
  await toggle.click();
  await list.waitFor();
  const slot = index => list.locator('[data-agenda-period="' + classes.periods[index] + '"]');
  assert.equal(await list.locator('[data-agenda-period]').count(), 5);
  assert.match(await slot(1).innerText(), /集体研讨|教研/);
  assert.match(await slot(2).innerText(), /停课/);
  assert.match(await slot(3).innerText(), /调课/);
  assert.equal(await slot(1).getByRole('button').count(), 0);
  assert.equal(await slot(2).getByRole('button').count(), 0);
  assert.equal((await state()).cid, classes.first, 'expanding the schedule does not change the class');
  await toggle.click();
  await list.waitFor({state:'hidden'});

  const opening = app.waitForEvent('window');
  await page.locator('[data-act="cm-classroom"]').click();
  await page.getByRole('button', {name:'全屏展示座位表', exact:true}).click();
  const viewer = await opening;
  await viewer.getByRole('button', {name:'退出全屏', exact:true}).waitFor();
  assert.equal(await viewer.locator('[data-agenda-next], [data-agenda-list]').count(), 0);
  assert(!(await viewer.locator('body').textContent()).includes('杏园 305'));
  assert(!(await page.locator('#stage .scene-svg').textContent()).includes('杏园 305'));
  await viewer.getByRole('button', {name:'退出全屏', exact:true}).click();
  await viewer.close();

  await page.locator('#dock [data-mode="seat"]').click();
  const draft = page.locator('#rail #todoNew');
  await draft.fill('下课后跟进本班作业');
  await resize(750);
  const expandRail = page.getByRole('button', {name:'展开课堂概况', exact:true});
  await expandRail.waitFor();
  await at('09:59:59.500');
  await page.clock.setFixedTime(await localInstant('10:00:00'));
  // The running document gets no focus or navigation event at the bell.
  await page.locator('#rail [data-agenda-next][data-agenda-state="current"]').waitFor({state:'attached'});
  assert.equal(await summary.isVisible(), false, 'new lesson preserves narrow-screen collapse');
  await expandRail.click();
  await page.locator('#rail [data-agenda-next][data-agenda-state="current"]').waitFor();
  assert.equal(await draft.inputValue(), '下课后跟进本班作业', 'a new period must not rebuild other parts of the rail');
  assert.equal((await state()).cid, classes.first);
  await summary.click();
  await page.waitForFunction(cid => window.curCls().id === cid && window.Cls.mode === 'daily', classes.second);
  await summary.filter({hasText:'11:00'}).waitFor();
  assert.equal(await summary.getAttribute('data-agenda-state'), 'next');
  await resize(1440);
  await page.screenshot({path:join(evidence,'class-handoff.png'), animations:'disabled', scale:'css'});

  await page.locator('#dock [data-mode="seat"]').click();
  await enterToday();
  const todayRows = page.locator('.today-periods[data-date="2026-12-02"]');
  await todayRows.waitFor();
  assert.equal(await todayRows.locator('li').count(), 5);
  assert.equal(await todayRows.locator('li[data-cancelled] button').count(), 0);
  const stats = page.locator('.today-schedule-stats');
  assert.match(await stats.locator('summary').innerText(), /今日 3 节课/);
  await stats.locator('summary').click();
  assert.match(await stats.innerText(), /正课/);
  await stats.locator('summary').click();
  await page.screenshot({path:join(evidence,'daily-planning.png'), animations:'disabled', scale:'css'});
  await todayRows.getByRole('button').filter({hasText:'11:00'}).click();
  await page.waitForFunction(cid => !document.querySelector('#app[data-workspace-page]') && window.curCls().id === cid && window.Cls.mode === 'daily', classes.first);
  await at('12:00:00');
  await summary.waitFor({state:'hidden'});
  await toggle.click();
  await list.waitFor();
  assert.equal(await list.locator('[data-agenda-period]').count(), 5, 'completed courses are still available on demand');

  await page.evaluate(async cid => {
    const {S} = window;
    const pid = S.settings.periods[0].id;
    S.tt = {};
    S.changes = [
      {id:'meeting',date:'2026-12-02',pid,act:'set',kind:'教研',note:'集体研讨'},
      {id:'meeting-tomorrow',date:'2026-12-03',pid,act:'set',kind:'教研',note:'集体研讨'},
      {id:'cancelled-course',date:'2026-12-04',pid,act:'set',cid,kind:'正课'},
      {id:'holiday',date:'2026-12-04',pid:'*',act:'cancel'},
      {id:'future-class',date:'2026-12-16',pid,act:'set',cid,kind:'正课',room:'未来班课'}
    ];
    window.save(true);
    await window.classmemoWorkbench.flush();
    window.UI.go('class');
  }, classes.second);
  await enterToday();
  await todayRows.getByText('集体研讨', {exact:true}).waitFor();
  const future = page.locator('.today-next-day');
  assert.equal(await future.getAttribute('open'), '', 'show the next teaching day when there are no classes today');
  const futureLessons = future.locator('.today-periods[data-date="2026-12-16"]');
  await futureLessons.getByRole('button').filter({hasText:'未来班课'}).waitFor();
  assert.equal(await future.locator('.today-periods').count(), 1);
  await native.click();
  await page.evaluate(async () => {
    window.S.changes = window.S.changes.filter(e => e.id === 'future-class');
    window.S.changes[0].date = '2026-12-17';
    window.save(true);
    await window.classmemoWorkbench.flush();
    window.UI.go('class');
  });
  await summary.waitFor({state:'hidden'});
  assert.equal(await toggle.isVisible(), false, 'no empty schedule controls on a day with no entries');
  await enterToday();
  assert.equal(await future.count(), 0, 'a class beyond the 14-day lookahead is not displayed');
  await native.click();
  await at('23:59:50');
  await page.evaluate(async cid => {
    const pid = window.S.settings.periods[0].id;
    window.S.changes = ['2026-12-02', '2026-12-03'].map(date => ({
      id:'midnight-' + date, date, pid, act:'set', cid, kind:'正课', room:'杏园 208'
    }));
    window.save(true);
    await window.classmemoWorkbench.flush();
    window.UI.go('class');
  }, classes.second);
  if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
  await draft.fill('明天早读前提醒课代表');
  const oldRailFooter = await page.locator('#rail .privacy').elementHandle();
  await page.clock.setFixedTime(await page.evaluate(() => +new Date('2026-12-03T00:00:00')));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await summary.filter({hasText:'杏园 208'}).waitFor();
  // Midnight also refreshes attendance and duty. Check the draft after that
  // refresh, independently of the agenda's own rollover.
  await page.waitForFunction(footer => !footer.isConnected, oldRailFooter);
  await oldRailFooter.dispose();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(await draft.inputValue(), '明天早读前提醒课代表');
  assert(await draft.evaluate(input => input === document.activeElement));
  assert.deepEqual(errors, []);
  console.log('Verified teacher agenda, private projection, classroom handoff, changed and cancelled courses, preserved mode and 14-day planning horizon.');
} catch (error) {
  await page?.screenshot({path:join(evidence,'failure.png'), animations:'disabled'}).catch(() => {});
  throw error;
} finally {
  await closeDesktop(app, server);
  await rm(profile, {recursive:true, force:true});
}
