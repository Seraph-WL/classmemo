// Usage: node scripts/e2e-mac-update.mjs /path/to/prior.app release
// Runs the prior packaged release against a loopback copy of GitHub's stable release endpoints.
import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron } from 'playwright';
import yaml from 'js-yaml';
import { closeDesktop } from './fixtures/desktop-session.mjs';

const [priorApp, release, reminder] = process.argv.slice(2);
assert.ok(priorApp && release && process.platform === 'darwin', 'Provide a prior Mac app and the new release directory');
const manifest = 'latest-' + process.arch + '-mac.yml';
const feed = yaml.load(await readFile(join(release, manifest), 'utf8'));
const zip = feed.files.find(file => file.url.endsWith('-' + process.arch + '.zip'));
assert.ok(zip);
const tag = 'v' + feed.version;
const prefix = '/Seraph-WL/classmemo/releases';
const assets = new Map([manifest, zip.url].map(name => [prefix + '/download/' + tag + '/' + name, join(release, name)]));
const hits = new Set();
const server = createServer(async (request, response) => {
  const path = new URL(request.url, 'http://localhost').pathname;
  hits.add(path);
  if (path === prefix + '.atom') return response.end('<feed><entry><title>ClassMemo</title><link href="https://github.com' + prefix + '/tag/' + tag + '"/><content>Update</content></entry></feed>');
  if (path === prefix + '/latest') return response.end(JSON.stringify({ tag_name: tag }));
  const asset = assets.get(path);
  if (!asset) return response.writeHead(404).end();
  response.writeHead(200, { 'Content-Length': (await stat(asset)).size, 'Content-Type': asset.endsWith('.zip') ? 'application/zip' : 'text/yaml' });
  createReadStream(asset).on('error', error => response.destroy(error)).pipe(response);
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const sandbox = await mkdtemp(join(tmpdir(), 'classmemo-update-'));
let application;
try {
  application = await electron.launch({ executablePath: resolve(priorApp, 'Contents/MacOS/classmemo'),
    args: ['--user-data-dir=' + join(sandbox, 'profile')], env: { ...process.env, CLASSMEMO_DATA_DIR: join(sandbox, 'data') } });
  const from = await application.evaluate(({ app }, { port, sandbox }) => {
    const updater = process.mainModule.require('module').createRequire(app.getAppPath() + '/package.json')('electron-updater').autoUpdater;
    Object.defineProperty(updater.app, 'baseCachePath', { get: () => sandbox });
    updater.autoInstallOnAppQuit = false;
    updater.disableDifferentialDownload = true;
    // Keep the shipped GitHub provider, architecture channel, integrity checks and automatic timer.
    // Redirect only the transport, and leave the previously installed app untouched.
    const original = updater.httpExecutor.createRequest.bind(updater.httpExecutor);
    updater.httpExecutor.createRequest = (options, callback) => {
      if (options.hostname !== 'github.com' || !options.path.startsWith('/Seraph-WL/classmemo/releases')) throw Error('Unexpected update request');
      return original({ ...options, protocol: 'http:', hostname: '127.0.0.1', port }, callback);
    };
    return app.getVersion();
  }, { port: server.address().port, sandbox });
  const teacher = await application.firstWindow();
  await teacher.waitForFunction(() => typeof window.classmemo?.updateDesktop === 'function');
  if (reminder === '--verify-reminder') {
    await teacher.locator('[data-act="w-mode"][data-m="demo"]').click();
    await teacher.locator('[data-act="w-go"]').click();
    await teacher.locator('#stage .scene-svg').waitFor();
  }
  const deadline = Date.now() + 100_000;
  let status;
  do {
    status = await teacher.evaluate(() => window.classmemo.updateDesktop('status'));
    if (['ready', 'error', 'unpublished', 'unsupported'].includes(status.phase) || (status.phase === 'available' && status.preview)) break;
    await new Promise(resolve => setTimeout(resolve, 200));
  } while (Date.now() < deadline);
  assert.equal(status.version, feed.version, JSON.stringify(status));
  const expected = [prefix + '.atom', prefix + '/latest', prefix + '/download/' + tag + '/' + manifest];
  if (status.preview) {
    assert.equal(status.phase, 'available');
  } else {
    assert.equal(status.phase, 'ready');
    expected.push(prefix + '/download/' + tag + '/' + zip.url);
  }
  assert.deepEqual(hits, new Set(expected));
  if (reminder === '--verify-reminder') {
    assert.equal(await teacher.getByRole('button', {name:'明天再说'}).count(), 0);
    const today = teacher.getByRole('link', {name:'今日工作台', exact:true});
    await today.click();
    await teacher.getByRole('button', {name:'查看更新', exact:true}).click();
    await teacher.locator('#setBody [data-desktop-settings="update"]').getByText('新版本 ' + feed.version, {exact:true}).waitFor();
    if (status.preview) {
      await teacher.getByRole('button', {name:'检查更新',exact:true}).click();
      await teacher.getByRole('button', {name:'下载正式版',exact:true}).waitFor();
    }
    await today.click();
    await teacher.getByRole('button', {name:'明天再说'}).click();
    await teacher.locator('#app .side [data-page="class"]').click();
    await today.click();
    await teacher.getByRole('heading', {name:'今日工作台',exact:true}).waitFor();
    assert.equal(await teacher.getByRole('button', {name:'查看更新',exact:true}).count(), 0);
  }
  console.log(JSON.stringify({ from, to: feed.version, phase: status.phase, requests: [...hits], nativeInstall: false }));
} finally {
  await closeDesktop(application);
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  await rm(sandbox, { recursive: true, force: true, maxRetries: 4 });
}
