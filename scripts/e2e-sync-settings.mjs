import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { closeDesktop, launchDesktop } from './fixtures/desktop-session.mjs';

const root = resolve(import.meta.dirname, '..');
const data = await mkdtemp(join(tmpdir(), 'classmemo-sync-settings-'));
const objects = new Map();
let online = false, attempts = 0;
const remote = createServer(async (req, res) => {
  attempts++;
  if (!online) return res.writeHead(503).end();
  if (req.method === 'MKCOL') return res.writeHead(201).end();
  if (req.method === 'PROPFIND') {
    const paths = [...objects.keys()].filter(path => path.startsWith(req.url));
    const all = paths.map(path => '<d:response><d:href>' + path + '</d:href></d:response>').join('');
    return res.writeHead(207, {'content-type':'application/xml'}).end('<d:multistatus xmlns:d="DAV:">' + all + '</d:multistatus>');
  }
  if (req.method === 'PUT') {
    if (objects.has(req.url)) return res.writeHead(412).end();
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    objects.set(req.url, Buffer.concat(chunks));
    return res.writeHead(201).end();
  }
  return res.writeHead(objects.has(req.url) ? 200 : 404).end(objects.get(req.url));
});

let app, display;
try {
  remote.listen(0, '127.0.0.1');
  await once(remote, 'listening');
  ({application:app, displayServer:display} = await launchDesktop(root, data));
  const page = await app.firstWindow();
  const rpc = (method, params = {}) => page.evaluate(([m,p]) => window.classmemo.request(m,p), [method,params]);
  await page.locator('#wClass').fill('同步验证班');
  await page.locator('[data-act="w-go"]').click();
  await page.locator('#stage .scene-svg').waitFor();
  await page.evaluate(() => window.classmemoWorkbench.flush());
  const note = await rpc('entity.put', {kind:'todo', data:{content:'带回练习册', done:false}});
  await page.locator('#app .side [data-page="settings"]').first().click();
  await page.locator('[data-act="set-sec"][data-s="sync"]').click();
  const enabled = page.getByRole('checkbox', {name:'启用多设备同步'});
  await enabled.waitFor();
  assert.equal(await page.getByLabel('远端地址').count(), 0);
  await enabled.check();
  await page.getByLabel('远端地址').fill('http://127.0.0.1:' + remote.address().port + '/');
  await page.getByRole('button', {name:'保存并同步'}).click();
  const retry = page.getByRole('button', {name:'重试同步'});
  await retry.waitFor();
  assert(attempts > 0 && (await rpc('sync.status')).status === 'error');
  assert.equal((await rpc('entity.get', {id:note.id})).data.content, '带回练习册');
  const failedAttempts = attempts;
  online = true;
  await retry.click();
  await page.getByText('本机已与同步空间同步', {exact:true}).first().waitFor();
  const status = await rpc('sync.status');
  assert.equal(status.pending, 0);
  assert(status.lastSyncedAt && attempts > failedAttempts && objects.has('/classmemo/manifest.json'));
  assert([...objects.keys()].some(path => path.includes('/changes/')));
  // Exercise the clipboard-denied path without replacing the user's OS clipboard.
  await page.evaluate(() => {
    document.execCommand = () => false;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: () => Promise.reject(new Error('Clipboard unavailable for this test')),
    } });
  });
  const copy = page.getByRole('button', {name:'复制手机连接信息'});
  await page.getByLabel('远端地址').fill('https://classmemo.invalid/dav');
  assert.equal(await copy.count(), 0);
  await page.locator('summary').filter({hasText:'同步目录'}).click();
  await page.getByLabel('同步目录', {exact:true}).fill('教师/历史组');
  await page.getByRole('button', {name:'保存并同步'}).click();
  await copy.click();
  const manual = page.getByRole('textbox', {name:'手动复制手机连接信息'});
  assert.equal(await manual.inputValue(), 'ClassMemo-WebDAV/1 {"endpoint":"https://classmemo.invalid/dav","prefix":"教师/历史组"}');
  console.log('PASS saved WebDAV location is available to the phone even when automatic copying is unavailable.');
  console.log('PASS empty local settings, save starts native sync, offline records remain, manual retry reaches WebDAV, checkpoints reflect this computer only.');
} finally {
  await closeDesktop(app, display);
  remote.closeAllConnections(); remote.close();
  await rm(data, {recursive:true, force:true});
}
