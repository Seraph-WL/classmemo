import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile, copyFile, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';

function wav(sample) {
  const pcm = Buffer.alloc(16000);
  for (let i=0;i<pcm.length;i+=2) pcm.writeInt16LE(sample,i);
  const header = Buffer.alloc(44);
  header.write('RIFF'); header.writeUInt32LE(36 + pcm.length,4); header.write('WAVEfmt ',8);
  header.writeUInt32LE(16,16); header.writeUInt16LE(1,20); header.writeUInt16LE(1,22);
  header.writeUInt32LE(8000,24); header.writeUInt32LE(16000,28);
  header.writeUInt16LE(2,32); header.writeUInt16LE(16,34);
  header.write('data',36); header.writeUInt32LE(pcm.length,40);
  return Buffer.concat([header,pcm]);
}

const root = resolve(import.meta.dirname,'..');
const workspace = await mkdtemp(join(tmpdir(),'classmemo-recorder-'));
const stick = join(workspace,'录音笔');
const firstName = '第三组合作观察.wav', secondName = '课间补记.wav';
const first = join(stick,firstName), second = join(stick,secondName), duplicate = join(stick,'改过名字.wav');
const stamp = new Date('2025-05-12T03:42:00Z');
let application, displayServer, page;
async function launch() {
  ({ application, displayServer } = await launchDesktop(root,workspace));
  page = await application.firstWindow();
  page.setDefaultTimeout(18_000);
}
async function choose(files) {
  await application.evaluate(({dialog}, paths) => {
    dialog.showOpenDialog = async () => ({ filePaths:paths, canceled:false });
  }, files);
  await page.getByRole('button', {name:'导入录音',exact:true}).click();
}
const records = () => page.evaluate(async () => (await window.classmemo.request('entity.list',{kind:'record',limit:500})).items);
try {
  await mkdir(stick);
  await writeFile(first,wav(220));
  await utimes(first,stamp,stamp);
  await copyFile(first,duplicate);
  await launch();
  await page.locator('[data-act="w-mode"][data-m="demo"]').click();
  await page.locator('[data-act="w-go"]').click();
  await page.locator('#stage .scene-svg').waitFor();
  await page.evaluate(() => window.classmemoWorkbench.flush());
  await page.locator('#app [data-act="cm-records"]').click();
  await choose([first, duplicate, second]);
  const result = page.getByRole('dialog',{name:'录音导入结果'});
  await result.getByText(/1 段已保存，1 段已保存过，1 段未导入/).waitFor();
  await result.getByText(/课间补记.wav.*无法读取/).waitFor();
  await writeFile(second,wav(332));
  await result.getByRole('button',{name:'重试未导入的录音'}).click();
  await result.waitFor({state:'detached'});
  const rows = (await records()).filter(r => [firstName,secondName].includes(r.data.title));
  assert.equal(rows.length,2);
  const original = rows.find(r=>r.data.title===firstName);
  assert.equal(original.data.fileModifiedAt,stamp.toISOString());
  assert(rows.every(r=>r.data.status==='draft' && !r.data.transcript));
  const tasks = await page.evaluate(() => window.classmemo.request('tasks.list'));
  assert.equal(tasks.filter(t=>t.kind==='audio.transcribe').length,0);
  await choose([first,second]);
  await page.getByText('2 段已保存过',{exact:true}).waitFor();
  assert.equal((await records()).filter(r=>[firstName,secondName].includes(r.data.title)).length,2);
  await closeDesktop(application,displayServer);
  application = undefined;
  await rm(stick,{recursive:true});
  await launch();
  await page.locator('#app [data-act="cm-records"]').click();
  await page.getByRole('button',{name:'打开记录：'+firstName,exact:true}).click();
  const editor = page.getByRole('dialog',{name:'记录详情'});
  const audio = editor.locator('audio');
  await audio.waitFor();
  await audio.evaluate(node=>{ node.load(); });
  await page.waitForFunction(id => {
    const host = document.querySelector('#classmemo-tools')?.shadowRoot;
    const player = host?.querySelector('audio');
    return player?.src.endsWith(id) && Number.isFinite(player.duration) && player.duration > 0;
  }, original.data.attachmentId);
  await editor.getByText(/原文件修改时间/).waitFor();
  await editor.getByRole('button',{name:'转写原始录音',exact:true}).waitFor();
  console.log('Verified offline recorder batch import, preserved names and file times, partial retry, duplicate prevention, zero automatic transcription and local playback after disconnect and cold restart.');
} finally {
  await closeDesktop(application,displayServer);
  await rm(workspace,{recursive:true,force:true});
}
