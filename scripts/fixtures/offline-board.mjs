import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Exercise the teacher's real export action. Only the native file chooser is automated.
export async function exportBoardHtml(application, page, { scenes, includeDuty = false } = {}) {
  await page.locator('.top-tools [data-act="cm-classroom"]').click();
  await page.locator('#modalHost [data-cm="class-board"]').click();
  const dialog = page.locator('#modalHost .cm-class-board');
  await dialog.waitFor();
  assert(await dialog.locator('[name="hide-score"]').isChecked());
  if (scenes) {
    for (const input of await dialog.locator('[name="scene"]').all()) {
      await input.setChecked(scenes.includes(await input.inputValue()));
    }
  }
  const duty = dialog.locator('[name="duty"]');
  if (await duty.count()) assert.equal(await duty.isChecked(), false);
  if (includeDuty) await duty.check();
  const folder = await mkdtemp(join(tmpdir(), 'cm-board-html-'));
  const path = join(folder, '班级大屏.html');
  try {
    await application.evaluate(({ dialog }, filePath) => {
      const previous = dialog.showSaveDialog;
      dialog.showSaveDialog = async () => {
        dialog.showSaveDialog = previous;
        return { canceled: false, filePath };
      };
    }, path);
    await dialog.locator('[data-export-board]').click();
    await dialog.locator('[data-export-board]:enabled').waitFor();
    const html = await readFile(path, 'utf8');
    assert.match(html, /<!doctype html>/i);
    assert.match(html, /<title>班级大屏<\/title>/);
    assert.doesNotMatch(html, /classmemo:\/\/|<script[^>]+src=|<link[^>]+href=/i);
    return html;
  } finally {
    await dialog.locator('.modal-head [data-act="modal-close"]').click();
    await dialog.waitFor({ state: 'detached' });
    await rm(folder, { recursive: true, force: true });
  }
}
