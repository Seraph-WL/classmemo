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
  const rgb = color => color.match(/[\d.]+/g)?.map(Number);
  const lowContrast = [];
  let overflow = 0;
  for (const container of document.querySelectorAll('#app .page, #app .class-page, #app #rail')) {
    if (!container.clientWidth) continue;
    overflow = Math.max(overflow, container.scrollWidth - container.clientWidth);
    for (const el of Array.from(container.querySelectorAll('h1,h2,h3,button,b,.btn,td,th,.set-item')).slice(0, 650)) {
      const label = el.textContent.trim(), box = el.getBoundingClientRect();
      if (!label || !box.width || box.top < 0 || box.top > innerHeight || box.right < 0 || box.left > innerWidth ||
          el.matches(':disabled') || el.closest('.scene-svg')) continue;
      const fg = rgb(getComputedStyle(el).color);
      let bg;
      for (let surface = el; surface; surface = surface.parentElement) {
        const value = rgb(getComputedStyle(surface).backgroundColor);
        if (value && (value.length === 3 || value[3] > .98)) { bg = value; break; }
      }
      if (!bg || !fg) continue;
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
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    for (const width of [720, 1440]) {
      await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setContentSize(w, 800), width);
      await page.waitForFunction(w => innerWidth === w, width);
      for (const route of pages) {
        await page.evaluate(id => window.UI.go(id), route);
        results.push({ colorScheme, width, route, ...await page.evaluate(measurePage) });
      }
    }
  }
  await mkdir(evidence, { recursive: true });
  await writeFile(join(evidence, 'page-audit.json'), JSON.stringify(results, null, 2));
  assert.deepEqual(results.filter(r => r.overflow > 4 || r.lowContrast.length), []);
  console.log('Verified overflow and sampled label contrast in ' + results.length + ' workbench page states.');
} finally {
  await closeDesktop(app, server);
  await rm(scratch, { recursive: true, force: true, maxRetries: 4 });
}
