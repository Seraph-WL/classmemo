// Use locally synthesized audio so the offline classroom flow can run on any machine.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { closeDesktop, launchDesktop } from './fixtures/desktop-session.mjs';

const root = resolve(import.meta.dirname, '..');
const data = await mkdtemp(join(tmpdir(), 'classmemo-listening-'));
const folder = join(data, 'Conversation');
const firstLine = /We meet at the library/;
let application, displayServer, page, panel;
const errors = [];

async function openWindow() {
  ({ application, displayServer } = await launchDesktop(root, join(data, 'profile')));
  page = await application.firstWindow();
  page.setDefaultTimeout(12_000);
  page.on('pageerror', e => errors.push(e.message));
  panel = page.getByRole('dialog');
}
async function openListening() {
  await page.locator('.ink-classroom').waitFor();
  await page.evaluate(() => window.UI.act['cm-room-english']());
  await panel.getByRole('button', {name:'课文听读', exact:true}).click();
  await panel.locator('[data-cm="book-folder"]:enabled').waitFor();
}
async function expectLinePlayback() {
  await panel.getByRole('button', {name:firstLine}).click();
  await page.waitForFunction(() => {
    const audio = document.querySelector('.cm-english-pane audio');
    return !audio.paused && audio.currentTime > .2;
  });
  await page.waitForFunction(() => {
    const audio = document.querySelector('.cm-english-pane audio');
    return audio.paused && audio.currentTime >= 1.66 && audio.currentTime < 2.3;
  });
}

try {
  await mkdir(folder);
  const mp3 = join(folder,'lesson1.mp3'), lyrics = join(folder,'lesson1.lrc');
  const ffmpeg = createRequire(import.meta.url)('ffmpeg-static');
  execFileSync(ffmpeg, ['-hide_banner','-loglevel','error','-f','lavfi','-i','sine=frequency=220:duration=3',mp3]);
  await writeFile(lyrics, '[00:00.1]We meet at the library. | 我们在图书馆见面。\n[00:01.7]See you there! | 那里见。');
  await writeFile(join(folder,'book.json'), JSON.stringify({ name:'My Book', units:[{filename:'lesson1',title:'Library'}] }));
  await writeFile(join(folder,'unused.wav'), 'unrelated worksheet');

  await openWindow();
  await page.locator('[data-m=demo]').click();
  await page.locator('[data-act=w-go]').click();
  await openListening();
  await panel.locator('[data-audio-files]').setInputFiles([mp3,lyrics]);
  await panel.getByText('本地音频', {exact:true}).waitFor();
  await panel.locator('[data-book-folder]').setInputFiles(folder);
  await panel.getByText('My Book', {exact:true}).waitFor();
  assert.equal(await panel.locator('select[aria-label="选择听读课文"] option').count(), 1);
  await expectLinePlayback();
  await panel.locator('[data-audio-files]').setInputFiles([lyrics]);
  await panel.getByText(/导入未完成/).waitFor();
  assert(await panel.getByText('My Book', {exact:true}).isVisible());

  // A saved book must survive both a process restart and removal of its source files.
  await page.evaluate(() => window.classmemoWorkbench.flush());
  await closeDesktop(application,displayServer);
  application = displayServer = undefined;
  await rm(folder,{recursive:true});
  await openWindow();
  await openListening();
  await panel.getByText('My Book', {exact:true}).waitFor();
  await expectLinePlayback();
  await panel.getByRole('button', {name:'移除本机副本'}).click();
  await panel.getByText(/已移除本机副本/).waitFor();
  await page.reload();
  await openListening();
  assert.equal(await panel.locator('[data-book]').isVisible(), false);
  assert.deepEqual(errors, []);
  console.log('Offline lesson audio, timed bilingual cues, restart without source files, failed import and removal passed.');
} finally {
  await closeDesktop(application,displayServer);
  await rm(data,{recursive:true,force:true});
}
