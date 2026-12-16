import { openPage } from './fixtures/workstation-navigation.mjs';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { closeDesktop, launchDesktop } from './fixtures/desktop-session.mjs';

const root = resolve(import.meta.dirname, '..');
const profile = await mkdtemp(join(tmpdir(), 'classmemo-dates-'));
const evidence = join(root, '.superpowers/evidence/calendar');
await mkdir(evidence, {recursive: true});
let application, displayServer, page;

try {
  ({application, displayServer} = await launchDesktop(root, profile));
  page = await application.firstWindow();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const win = await application.browserWindow(page);
  const size = async (width, height) => {
    await win.evaluate((w, [width, height]) => w.setContentSize(width, height), [width, height]);
    await page.waitForFunction(width => innerWidth === width, width);
  };
  const picker = page.locator('.cm-date-picker:popover-open');
  const action = name => picker.locator('[data-date-action="' + name + '"]');
  const day = iso => picker.locator('[data-date="' + iso + '"]');
  const verifyBounds = async () => {
    const bounds = await picker.evaluate(el => {
      const {x, y, right, bottom} = el.getBoundingClientRect();
      return {x, y, right, bottom, width: innerWidth, height: innerHeight,
        horizontalOverflow: el.scrollWidth - el.clientWidth};
    });
    assert(bounds.x >= 0 && bounds.y >= 0 && bounds.right <= bounds.width + 1 &&
      bounds.bottom <= bounds.height + 1 && bounds.horizontalOverflow <= 1, JSON.stringify(bounds));
  };
  const screenshot = async (name, theme) => {
    const options = {scale: 'css', animations: 'disabled'};
    await page.screenshot({...options, path: join(evidence, name + '.png')});
    await picker.screenshot({...options, path: join(evidence, 'picker-' + theme + '.png')});
  };
  await size(1280, 800);
  await page.emulateMedia({colorScheme: 'light', reducedMotion: 'reduce'});
  await page.locator('[data-act="w-mode"][data-m="demo"]').click();
  await page.locator('[data-act="w-go"]').click();
  await page.locator('#stage .scene-svg').waitFor();
  await page.evaluate(() => window.classmemoWorkbench.flush());

  // The attendance dock rebuilds its input on change.
  await page.getByRole('button', {name: '考勤', exact: true}).click();
  const attendance = page.locator('[data-chg="att-date"]');
  const before = await attendance.inputValue();
  const indicator = await attendance.evaluate(el => ({
    x: el.clientWidth - parseFloat(getComputedStyle(el).paddingRight) - 7,
    y: Math.floor(el.clientHeight / 2),
  }));
  await attendance.click({position: indicator});
  await picker.waitFor();
  assert.equal(await attendance.evaluate(el => el.matches(':open')), false, 'the native date popup stays closed');
  await verifyBounds();
  await screenshot('attendance-light', 'light');
  await action('prev').click();
  await page.keyboard.press('Escape');
  await picker.waitFor({state: 'hidden'});
  assert.equal(await attendance.inputValue(), before);
  await attendance.press('Alt+ArrowDown');
  await page.keyboard.press('ArrowLeft');
  const previous = await picker.locator('button[data-date]:focus').getAttribute('data-date');
  assert.notEqual(previous, before);
  await page.keyboard.press('Enter');
  await picker.waitFor({state: 'hidden'});
  assert.equal(await attendance.inputValue(), previous);
  assert.equal(await page.evaluate(() => window.Cls.attDate), previous);

  await size(720, 660);
  await page.emulateMedia({colorScheme: 'dark'});
  await openPage(page, 'todos');
  await page.getByRole('button', {name: '添加待办', exact: true}).click();
  const editor = page.getByRole('dialog', {name: '添加待办', exact: true});
  const notes = editor.getByRole('textbox', {name: '跟进内容'});
  const content = '课代表核对日期选择器验收';
  await notes.fill(content);
  const due = editor.locator('input[type="date"]');
  await due.press('Space');
  await picker.waitFor();
  await verifyBounds();
  await screenshot('follow-up-dark', 'dark');
  await page.keyboard.press('Escape');
  await picker.waitFor({state: 'hidden'});
  assert.equal(await notes.inputValue(), content, 'dismiss only the calendar');
  await due.click();
  await editor.getByRole('heading', {name: '添加待办'}).click();
  await picker.waitFor({state: 'hidden'});
  assert.equal(await due.inputValue(), '', 'outside click does not select a date');
  await due.click();
  await action('today').click();
  const today = await page.evaluate(() => window.todayStr());
  assert.equal(await due.inputValue(), today, 'today uses the local school date');
  await editor.locator('input[type="time"]').waitFor();
  await due.click();
  await action('clear').click();
  assert.equal(await due.inputValue(), '');
  await editor.locator('input[type="time"]').waitFor({state: 'hidden'});

  await due.fill('2024-02-27');
  await due.evaluate(input => {
    input.min = '2024-02-26';
    input.max = '2024-03-01';
    input.required = true;
  });
  await due.press('Alt+ArrowDown');
  assert(await day('2024-02-25').isDisabled());
  const clear = action('clear');
  assert(await clear.isHidden() || await clear.isDisabled());
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  assert(await day('2024-02-29').evaluate(button => button.matches(':focus')));
  await page.keyboard.press('Enter');
  assert.equal(await due.inputValue(), '2024-02-29', 'leap day survives the controlled-input render');
  await due.evaluate(input => {
    input.removeAttribute('min');
    input.removeAttribute('max');
    input.required = false;
  });
  await due.click();
  await picker.locator('.cm-date-heading').click();
  await picker.locator('.cm-date-heading').click();
  await picker.locator('[data-year="2025"]').click();
  await picker.locator('[data-month="12"]').click();
  await day('2025-12-31').click();
  await due.press('Alt+ArrowDown');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  assert.equal(await due.inputValue(), '2026-01-01');
  await editor.locator('input[type="time"]').fill('08:30');
  await editor.getByRole('button', {name: '保存待办', exact: true}).click();
  await editor.waitFor({state: 'hidden'});
  const saved = await page.evaluate(query => window.classmemo.request('entity.list', {kind: 'todo', query}), content);
  assert.equal(saved.total, 1);
  assert.equal(saved.items[0].data.dueAt, '2026-01-01T08:30');
  assert.deepEqual(errors, []);
  console.log('Verified desktop calendar across classroom attendance and the React follow-up form, keyboard navigation, date bounds, leap day, year selection, narrow modal, cancellation and SQLite persistence.');
} catch (error) {
  await page?.screenshot({path: join(evidence, 'failure.png'), scale: 'css', animations: 'disabled'}).catch(() => {});
  throw error;
} finally {
  await closeDesktop(application, displayServer);
  await rm(profile, {recursive: true, force: true});
}
