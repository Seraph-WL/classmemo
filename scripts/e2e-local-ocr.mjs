// Live, optional model download. Uses an isolated profile and synthetic classroom material.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { closeDesktop, launchDesktop } from './fixtures/desktop-session.mjs';

const root = resolve(import.meta.dirname, '..');
const workspace = await mkdtemp(join(tmpdir(), 'classmemo-ocr-'));
let application, displayServer;
try {
  ({ application, displayServer } = await launchDesktop(root, workspace));
  const page = await application.firstWindow();
  await page.locator('[data-m="demo"]').click();
  await page.locator('[data-act="w-go"]').click();
  await page.locator('#stage .scene-svg').waitFor();
  const attachment = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 920; canvas.height = 175;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#151515'; ctx.font = '52px sans-serif';
    ctx.fillText('1. 计算 23 + 45 的结果。', 24, 100);
    return window.classmemo.importImage(canvas.toDataURL(), '课堂练习.png');
  });
  const read = () => page.evaluate(id => window.classmemo.request('questions.recognize',
    { recognitionMode: 'local', attachmentId: id }), attachment.id);
  assert.equal((await read()).requiresOcrPack, true);
  await page.locator('#app .side [data-page="settings"]').first().click();
  await page.locator('[data-act="set-sec"][data-s="ai"]').click();
  await page.getByRole('button', { name: '下载识别包', exact: true }).click();
  const remove = page.getByRole('button', { name: '移除识别包', exact: true });
  try {
    await remove.waitFor({ timeout: 240000 });
  } catch (error) {
    console.error('OCR download result', await page.locator('.panel').filter({hasText:'本机图片识别'}).last().innerText().catch(()=>''));
    throw error;
  }
  const recognized = await read();
  assert.match(JSON.stringify(recognized.questions), /23/);
  assert.match(JSON.stringify(recognized.questions), /45/);
  assert.match(JSON.stringify(recognized.questions), /计算|结果/);
  await remove.click();
  const confirm = page.getByRole('dialog', { name: '移除离线识别包？' });
  await confirm.getByRole('button', { name:'取消', exact:true }).click();
  await remove.click();
  await confirm.getByRole('button', { name:'移除识别包', exact:true }).click();
  await page.getByRole('button', { name:'下载识别包', exact:true }).waitFor();
  assert.equal((await read()).requiresOcrPack, true);
  console.log('PASS on-demand pack download, Chinese/number recognition in the local engine, cancelled and confirmed removal.');
} finally {
  await closeDesktop(application, displayServer);
  await rm(workspace, { recursive:true, force:true });
}
