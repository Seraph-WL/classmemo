// Usage: node scripts/e2e-mac-update.mjs /path/to/prior.app release [--verify-reminder] [--verify-archive]
// Runs the prior packaged release against a loopback copy of GitHub's stable release endpoints.
import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron } from 'playwright';
import yaml from 'js-yaml';
import ts from 'typescript';
import { closeDesktop } from './fixtures/desktop-session.mjs';

const [priorApp, release, ...options] = process.argv.slice(2);
const reminder = options.includes('--verify-reminder');
const verifyArchive = options.includes('--verify-archive');
assert.ok(priorApp && release && process.platform === 'darwin', 'Provide a prior Mac app and the new release directory');
const manifest = 'latest-' + process.arch + '-mac.yml';
const feed = yaml.load(await readFile(join(release, manifest), 'utf8'));
const zip = feed.files.find(file => file.url.endsWith('-' + process.arch + '.zip'));
assert.ok(zip);
const tag = 'v' + feed.version;
const prefix = '/Seraph-WL/classmemo/releases';
const assets = new Map([manifest, zip.url].map(name => [prefix + '/download/' + tag + '/' + name, join(release, name)]));
const hits = new Set();
let corruptArchive = false;
let zipRequests = 0;
const server = createServer(async (request, response) => {
  const path = new URL(request.url, 'http://localhost').pathname;
  hits.add(path);
  if (path === prefix + '.atom') return response.end('<feed><entry><title>ClassMemo</title><link href="https://github.com' + prefix + '/tag/' + tag + '"/><content>Update</content></entry></feed>');
  if (path === prefix + '/latest') return response.end(JSON.stringify({ tag_name: tag }));
  const asset = assets.get(path);
  if (!asset) return response.writeHead(404).end();
  if (asset.endsWith('.zip')) {
    zipRequests++;
    if (corruptArchive) return response.writeHead(200, { 'Content-Length': 7 }).end('damaged');
  }
  response.writeHead(200, { 'Content-Length': (await stat(asset)).size, 'Content-Type': asset.endsWith('.zip') ? 'application/zip' : 'text/yaml' });
  createReadStream(asset).on('error', error => response.destroy(error)).pipe(response);
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const sandbox = await mkdtemp(join(tmpdir(), 'classmemo-update-'));
let application;
try {
  if (verifyArchive) {
    // Exercise the current state machine with the installed updater library in a disposable profile.
    const source = await readFile(new URL('../apps/desktop/electron/desktop-update.ts', import.meta.url), 'utf8');
    const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
    await writeFile(join(sandbox, 'desktop-update.cjs'), outputText);
  }
  application = await electron.launch({ executablePath: resolve(priorApp, 'Contents/MacOS/classmemo'),
    args: ['--user-data-dir=' + join(sandbox, 'profile')], env: { ...process.env, CLASSMEMO_DATA_DIR: join(sandbox, 'data') } });
  const from = await application.evaluate(({ app, autoUpdater: native }, { port, sandbox, verifyArchive }) => {
    const require = process.mainModule.require('module').createRequire(app.getAppPath() + '/package.json');
    const { MacUpdater, autoUpdater } = require('electron-updater');
    const isolate = (updater, cache) => {
      Object.defineProperty(updater.app, 'baseCachePath', { get: () => cache });
      updater.autoInstallOnAppQuit = false;
      updater.disableDifferentialDownload = true;
      // Keep the shipped provider, channel and integrity checks. Never submit a file to Squirrel.
      const original = updater.httpExecutor.createRequest.bind(updater.httpExecutor);
      updater.httpExecutor.createRequest = (options, callback) => {
        if (options.hostname !== 'github.com' || !options.path.startsWith('/Seraph-WL/classmemo/releases')) throw Error('Unexpected update request');
        return original({ ...options, protocol: 'http:', hostname: '127.0.0.1', port }, callback);
      };
    };
    isolate(autoUpdater, sandbox);
    if (verifyArchive) {
      const engine = new MacUpdater();
      const { DesktopUpdates } = require(sandbox + '/desktop-update.cjs');
      globalThis.archiveProbe = new DesktopUpdates(app.getVersion(), engine, '-' + process.arch + '.zip',
        () => { throw Error('Native install is outside this transport test'); }, () => {}, undefined, false, native);
      isolate(engine, sandbox + '/transport');
    }
    return app.getVersion();
  }, { port: server.address().port, sandbox, verifyArchive });
  const teacher = await application.firstWindow();
  await teacher.waitForFunction(() => typeof window.classmemo?.updateDesktop === 'function');
  if (reminder) {
    await teacher.locator('[data-act="w-mode"][data-m="demo"]').click();
    await teacher.locator('[data-act="w-go"]').click();
    await teacher.locator('#stage .scene-svg').waitFor();
  }
  const deadline = Date.now() + 100_000;
  let status;
  do {
    status = await teacher.evaluate(() => window.classmemo.updateDesktop('status'));
    if (['current', 'ready', 'verifying', 'error', 'unpublished', 'unsupported'].includes(status.phase) || (status.phase === 'available' && status.preview)) break;
    await new Promise(resolve => setTimeout(resolve, 200));
  } while (Date.now() < deadline);
  const expected = [prefix + '.atom', prefix + '/latest', prefix + '/download/' + tag + '/' + manifest];
  if (from === feed.version) {
    assert.equal(status.phase, 'current', JSON.stringify(status));
  } else if (status.preview) {
    assert.equal(status.phase, 'available');
  } else {
    assert.ok(['verifying', 'ready'].includes(status.phase), JSON.stringify(status));
    expected.push(prefix + '/download/' + tag + '/' + zip.url);
  }
  if (from !== feed.version) assert.equal(status.version, feed.version, JSON.stringify(status));
  assert.deepEqual(hits, new Set(expected));
  if (reminder && status.phase === 'current') {
    await teacher.getByRole('link', {name:'今日工作台', exact:true}).click();
    await teacher.getByRole('heading', {name:'今日工作台',exact:true}).waitFor();
    assert.equal(await teacher.getByRole('button', {name:'查看更新',exact:true}).count(), 0);
    await teacher.locator('#app .side [data-page="settings"]').first().click();
    await teacher.locator('[data-act="set-sec"][data-s="update"]').click();
    await teacher.getByRole('button', {name:'检查更新',exact:true}).click();
    await teacher.getByText(status.preview ? '暂时没有比此体验版更新的正式版。' : '已是最新版本。', {exact:true}).waitFor();
    assert.equal(zipRequests, 0);
  } else if (reminder) {
    assert.ok(status.preview || status.phase === 'ready', 'A verified version is required for the reminder');
    assert.equal(await teacher.getByRole('button', {name:'明天再说'}).count(), 0);
    const today = teacher.getByRole('link', {name:'今日工作台', exact:true});
    await today.click();
    const sidebarNotice = teacher.locator('.side-foot .cm-sidebar-update');
    const usesSidebar = await sidebarNotice.isVisible();
    if (usesSidebar) await sidebarNotice.click();
    else await teacher.getByRole('button', {name:'查看更新', exact:true}).click();
    await teacher.locator('#setBody [data-desktop-settings="update"]').getByText('新版本 ' + feed.version, {exact:true}).waitFor();
    if (status.preview) {
      await teacher.getByRole('button', {name:'检查更新',exact:true}).click();
      await teacher.getByRole('button', {name:'下载正式版',exact:true}).waitFor();
    }
    await today.click();
    if (usesSidebar) {
      await sidebarNotice.waitFor();
      assert.equal(await teacher.getByRole('button', {name:'明天再说'}).count(), 0);
    } else {
      await teacher.getByRole('button', {name:'明天再说'}).click();
      await teacher.locator('#app .side [data-page="class"]').click();
      await today.click();
      await teacher.getByRole('heading', {name:'今日工作台',exact:true}).waitFor();
      assert.equal(await teacher.getByRole('button', {name:'查看更新',exact:true}).count(), 0);
    }
  }
  let transport;
  if (verifyArchive) {
    assert.notEqual(from, feed.version, 'Archive retry requires an older app');
    const before = zipRequests;
    for (const expectedPhase of ['error', 'verifying']) {
      corruptArchive = expectedPhase === 'error';
      await application.evaluate(() => globalThis.archiveProbe.handle('check'));
      let sample;
      const deadline = Date.now() + 90_000;
      do {
        sample = await application.evaluate(() => globalThis.archiveProbe.handle('status'));
        if (['error', 'verifying', 'ready', 'unpublished', 'current'].includes(sample.phase)) break;
        await new Promise(resolve => setTimeout(resolve, 100));
      } while (Date.now() < deadline);
      assert.equal(sample.phase, expectedPhase, JSON.stringify(sample));
      if (corruptArchive) assert.match(sample.detail, /校验/);
      else assert.equal(sample.version, feed.version);
    }
    assert.equal(zipRequests - before, 2);
    transport = { damagedArchive: 'rejected', retry: 'transferred, awaiting native verification', downloads: 2 };
  }
  console.log(JSON.stringify({ from, to: feed.version, phase: status.phase, requests: [...hits], transport, nativeInstall: false }));
} finally {
  await closeDesktop(application);
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  await rm(sandbox, { recursive: true, force: true, maxRetries: 4 });
}
