import { openSettings, settingsSections } from './fixtures/workstation-navigation.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';

const root = resolve(import.meta.dirname, '..');
const evidence = join(root, '.superpowers/evidence/interaction');
const scratch = await mkdtemp(join(tmpdir(), 'classmemo-layout-'));
let app, server;

// Inspect primary labels that intersect the viewport. Illustrations, disabled controls
// and transparent overlays need visual review, so this is a regression screen for
// page overflow and obviously unreadable native-workbench controls, not a WCAG audit.
function measurePage() {
  function luminance([r, g, b]) {
    const linear = value => {
      const v = value / 255;
      return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
    };
    return .2126 * linear(r) + .7152 * linear(g) + .0722 * linear(b);
  }
  // Chromium can serialize themed colors as color(srgb …) as well as rgb(…).
  const pixel = document.createElement('canvas').getContext('2d', {willReadFrequently:true});
  const colors = new Map();
  function rgba(color) {
    if (!colors.has(color)) {
      pixel.clearRect(0, 0, 1, 1);
      pixel.fillStyle = color;
      pixel.fillRect(0, 0, 1, 1);
      colors.set(color, pixel.getImageData(0, 0, 1, 1).data);
    }
    return colors.get(color);
  }
  const lowContrast = [];
  let overflow = 0;
  const containers = [...document.querySelectorAll('#app .page, #app .class-page, #app #rail')];
  for (const host of document.querySelectorAll('[data-desktop-settings], #app > #classmemo-tools')) {
    if (host.shadowRoot) containers.push(...host.shadowRoot.querySelectorAll('.cm-preferences, .classmemo-tools-content'));
  }
  for (const container of containers) {
    if (!container.clientWidth) continue;
    overflow = Math.max(overflow, container.scrollWidth - container.clientWidth);
    for (const el of Array.from(container.querySelectorAll('h1,h2,h3,button,b,.btn,td,th,.set-item')).slice(0, 650)) {
      const label = el.textContent.trim(), box = el.getBoundingClientRect();
      if (!label || !box.width || box.top < 0 || box.top > innerHeight || box.right < 0 || box.left > innerWidth ||
          el.matches(':disabled') || el.closest('.scene-svg')) continue;
      const fg = rgba(getComputedStyle(el).color);
      let bg;
      for (let surface = el; surface; surface = surface.parentElement) {
        const value = rgba(getComputedStyle(surface).backgroundColor);
        if (value[3] >= 250) { bg = value; break; }
      }
      if (!bg) continue;
      const a = luminance(fg), b = luminance(bg);
      const ratio = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
      if (ratio < 3 && lowContrast.length < 7) lowContrast.push({ label: label.slice(0, 24), ratio });
    }
  }
  return { overflow, lowContrast };
}

try {
  ({ application: app, displayServer: server } = await launchDesktop(root, scratch));
  const page = await app.firstWindow();
  await page.locator('[data-m="demo"]').click();
  await page.locator('[data-act="w-go"]').click();
  await page.locator('#stage .scene-svg').waitFor();
  await page.evaluate(() => window.classmemoWorkbench.flush());
  const pages = await page.evaluate(() => Object.keys(window.UI.pages)), results = [];
  await mkdir(evidence, { recursive: true });
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    for (const width of [720, 1440]) {
      await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setContentSize(w, 800), width);
      await page.waitForFunction(w => innerWidth === w, width);
      for (const route of pages) {
        await page.evaluate(id => window.UI.go(id), route);
        results.push({ colorScheme, width, route, ...await page.evaluate(measurePage) });
      }
      await page.evaluate(() => window.UI.go('settings'));
      assert.equal(await page.locator('#main .set-nav [data-s]').count(), 6);
      for (const key of settingsSections) {
        await openSettings(page, key);
        if (['shortcuts', 'update'].includes(key)) {
          await page.locator('.cm-preferences').waitFor();
          if (key === 'update') {
            const installed = await page.evaluate(() => window.classmemo.updateDesktop('status'));
            const versionLabel = (installed.preview ? '本地体验版 ' : '当前版本 ') + installed.current;
            await page.getByText(versionLabel, { exact: true }).waitFor();
          }
          if (width === 1440 && colorScheme === 'light') await page.locator('#setBody').screenshot({path:join(evidence, key + '.png')});
        }
        results.push({ colorScheme, width, route: 'settings/' + key, ...await page.evaluate(measurePage) });
      }
      for (const homeroom of [true, false]) {
        await page.evaluate(hr => {
          const cls = window.S.classes.find(c => window.isHr(c.id) === hr && c.students.length);
          const student = cls.students[0], name = student.name;
          student.name = '长姓名布局检查·阿依古丽';
          window.openStudent(student.id);
          student.name = name;
        }, homeroom);
        const fits = await page.locator('.dr-hero').evaluate(hero => {
          const identity = hero.children[1].getBoundingClientRect();
          const actions = hero.querySelector('.dr-tools').getBoundingClientRect();
          const close = hero.querySelector('.modal-x').getBoundingClientRect();
          const name = hero.querySelector('.dr-name').getBoundingClientRect();
          return actions.top >= identity.bottom + 5 && name.right <= close.left &&
            hero.scrollWidth <= hero.clientWidth + 1;
        });
        assert.ok(fits, 'profile heading and actions overlap at ' + width);
        if (width === 720 && homeroom && colorScheme === 'light') await page.locator('.dr-hero').screenshot({path:join(evidence,'student-actions.png')});
        await page.evaluate(() => window.UI.closeDrawer());
      }
    }
  }
  await writeFile(join(evidence, 'page-audit.json'), JSON.stringify(results, null, 2));
  assert.deepEqual(results.filter(r => r.overflow > 4 || r.lowContrast.length), []);
  const topic = 'TemperatureMeasurementCalibration'.repeat(8);
  await page.evaluate(async topic => {
    await window.classmemo.request('entity.put', {
      kind: 'question', data: {
        stem: '计算 $' + 'a_{100}'.repeat(34) + '$', type: 'short',
        reviewed: false, answer: '略', knowledgePoints: [topic],
      },
    });
    window.UI.act['cm-review']();
  }, topic);
  const card = page.locator('.question-card').filter({ hasText: topic });
  await card.waitFor();
  for (const width of [1440, 720]) {
    await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setContentSize(w, 660), width);
    await page.waitForFunction(w => innerWidth === w, width);
    const layout = await card.evaluate(el => {
      const content = el.closest('.classmemo-tools-content');
      const formula = el.querySelector('h3 .math-text');
      const tag = el.querySelector('.pills.mt-sm .badge');
      formula.scrollLeft = formula.scrollWidth;
      return {
        pageFits: content.scrollWidth <= content.clientWidth + 1,
        cardFits: el.scrollWidth <= el.clientWidth + 1 && tag.scrollWidth <= tag.clientWidth + 1,
        formulaScrolls: formula.scrollLeft > 0,
      };
    });
    assert.deepEqual(layout, { pageFits: true, cardFits: true, formulaScrolls: true }, 'question review at ' + width);
  }
  console.log('Verified overflow and sampled label contrast in ' + results.length + ' workbench page states.');
} finally {
  await closeDesktop(app, server);
  await rm(scratch, { recursive: true, force: true, maxRetries: 4 });
}
