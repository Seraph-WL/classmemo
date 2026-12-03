// Usage: node scripts/e2e-mac-update.mjs /path/to/prior.app release [--verify-reminder] [--verify-archive] [--verify-delta]
// Runs the prior packaged release against a loopback copy of GitHub's stable release endpoints.
import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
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
const verifyDelta = options.includes('--verify-delta');
const verifyArchive = options.includes('--verify-archive') || verifyDelta;
assert.ok(priorApp && release && process.platform === 'darwin', 'Provide a prior Mac app and the new release directory');
const manifest = 'latest-' + process.arch + '-mac.yml';
const feed = yaml.load(await readFile(join(release, manifest), 'utf8'));
const zip = feed.files.find(file => file.url.endsWith('-' + process.arch + '.zip'));
assert.ok(zip);
const tag = 'v' + feed.version;
const prefix = '/Seraph-WL/classmemo/releases';
const assets = new Map([manifest, zip.url, zip.url + '.blockmap'].map(name => [prefix + '/download/' + tag + '/' + name, join(release, name)]));
const hits = new Set();
let corruptArchive = false;
let zipRequests = 0;
let rejectRange = false;
const transfers = [];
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
  const size = (await stat(asset)).size;
  const range = request.headers.range;
  if (range) {
    const parts = /^bytes=(\d+)-(\d+)$/.exec(range);
    const start = Number(parts?.[1]), end = Number(parts?.[2]);
    if (!parts || start > end || end >= size || rejectRange) {
      transfers.push({ type:'rejected-range', bytes:0 });
      return response.writeHead(416, { 'Content-Range': 'bytes */' + size }).end();
    }
    const length = end - start + 1;
    transfers.push({ type:'range', bytes:length });
    response.writeHead(206, { 'Content-Length': length, 'Content-Range': 'bytes ' + start + '-' + end + '/' + size, 'Accept-Ranges': 'bytes' });
    createReadStream(asset, { start, end }).on('error', error => response.destroy(error)).pipe(response);
  } else {
    transfers.push({ type:asset.endsWith('.zip') ? 'full' : asset.endsWith('.blockmap') ? 'map' : 'feed', bytes:size, path });
    response.writeHead(200, { 'Content-Length': size, 'Content-Type': asset.endsWith('.zip') ? 'application/zip' : 'application/octet-stream' });
    createReadStream(asset).on('error', error => response.destroy(error)).pipe(response);
  }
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
  // bootWindow runs after the shipped update service configures autoInstallOnAppQuit.
  // Apply the transport sandbox afterwards, before its delayed automatic check.
  const teacher = await application.firstWindow();
  await teacher.waitForFunction(() => typeof window.classmemo?.updateDesktop === 'function');
  const from = await application.evaluate(async ({ app, autoUpdater: native }, { port, sandbox, verifyArchive }) => {
    const require = process.mainModule.require('module').createRequire(app.getAppPath() + '/package.json');
    const { MacUpdater, autoUpdater } = require('electron-updater');
    const isolate = (updater, cache) => {
      Object.defineProperty(updater.app, 'baseCachePath', { get: () => cache });
      updater.autoInstallOnAppQuit = false;
      // Keep the shipped provider, channel, range downloader and integrity checks. Stop before Squirrel installation.
      const original = updater.httpExecutor.createRequest.bind(updater.httpExecutor);
      updater.httpExecutor.createRequest = (options, callback) => {
        if (options.hostname !== 'github.com' || !options.path.startsWith('/Seraph-WL/classmemo/releases')) throw Error('Unexpected update request');
        return original({ ...options, protocol: 'http:', hostname: '127.0.0.1', port }, callback);
      };
    };
    isolate(autoUpdater, sandbox);
    if (verifyArchive) {
      const { DesktopUpdates } = require(sandbox + '/desktop-update.cjs');
      globalThis.newArchiveProbe = async cache => {
        const engine = new MacUpdater();
        globalThis.archiveProbe = new DesktopUpdates(app.getVersion(), engine, '-' + process.arch + '.zip',
          () => { throw Error('Native install is outside this transport test'); }, () => {}, undefined, false, native);
        isolate(engine, cache);
        return (await engine.getOrCreateDownloadHelper()).cacheDir;
      };
      await globalThis.newArchiveProbe(sandbox + '/transport');
    }
    return app.getVersion();
  }, { port: server.address().port, sandbox, verifyArchive });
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
  for (const required of expected) assert.ok(hits.has(required), 'Missing request ' + required);
  // A signed client's updater may prefetch the new blockmap during its first full update.
  const allowed = new Set(expected);
  if (!status.preview && from !== feed.version) allowed.add(prefix + '/download/' + tag + '/' + zip.url + '.blockmap');
  for (const seen of hits) assert.ok(allowed.has(seen), 'Unexpected update request ' + seen);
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
  async function verifyTransfer(expectDamage) {
    await application.evaluate(() => globalThis.archiveProbe.handle('check'));
    const deadline = Date.now() + 90_000;
    let sample;
    do {
      sample = await application.evaluate(() => globalThis.archiveProbe.handle('status'));
      if (['error', 'verifying', 'ready', 'unpublished', 'current'].includes(sample.phase)) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    } while (Date.now() < deadline);
    if (expectDamage) {
      assert.equal(sample.phase, 'error', JSON.stringify(sample));
      assert.match(sample.detail, /校验/);
    } else {
      assert.ok(['verifying', 'ready'].includes(sample.phase), JSON.stringify(sample));
      assert.equal(sample.version, feed.version);
    }
    return sample.phase;
  }
  let transport;
  if (verifyArchive) {
    assert.notEqual(from, feed.version, 'Archive retry requires an older app');
    const before = zipRequests;
    corruptArchive = true;
    await verifyTransfer(true);
    corruptArchive = false;
    const retry = await verifyTransfer(false);
    assert.equal(zipRequests - before, 2);
    transport = { damagedArchive: 'rejected', retry, downloads: 2 };
  }
  const delta = [];
  if (verifyDelta) {
    const priorName = 'ClassMemo-' + from + '-mac-' + process.arch + '.zip';
    const priorZip = join(release, priorName);
    const priorMapPath = prefix + '/download/v' + from + '/' + priorName + '.blockmap';
    assets.set(priorMapPath, priorZip + '.blockmap');
    for (const mode of ['cached-zip', 'cached-zip-and-map', 'range-unavailable']) {
      const cache = await application.evaluate((_, path) => globalThis.newArchiveProbe(path), join(sandbox, mode));
      await mkdir(cache, { recursive:true });
      await copyFile(priorZip, join(cache, 'update.zip'));
      if (mode !== 'cached-zip') await copyFile(priorZip + '.blockmap', join(cache, 'current.blockmap'));
      transfers.length = 0;
      rejectRange = mode === 'range-unavailable';
      await verifyTransfer(false);
      const maps = transfers.filter(transfer => transfer.type === 'map');
      assert.equal(maps.length, mode === 'cached-zip' ? 2 : 1);
      assert.equal(maps.some(map => map.path === priorMapPath), mode === 'cached-zip');
      assert.equal(transfers.filter(transfer => transfer.type === 'full').length, rejectRange ? 1 : 0);
      const ranges = transfers.filter(transfer => transfer.type === 'range');
      const bytes = transfers.filter(transfer => transfer.type !== 'feed').reduce((sum, transfer) => sum + transfer.bytes, 0);
      if (rejectRange) assert.ok(transfers.some(transfer => transfer.type === 'rejected-range'));
      else assert.ok(ranges.length > 0 && bytes < zip.size, 'Expected to reuse bytes from the prior ZIP');
      const hash = createHash('sha512');
      for await (const chunk of createReadStream(join(cache, 'update.zip'))) hash.update(chunk);
      assert.equal(hash.digest('base64'), zip.sha512);
      delta.push({ mode, rangeRequests:ranges.length, mapBytes:maps.reduce((sum, item) => sum + item.bytes, 0), bytes, fullSize:zip.size, sha512Verified:true });
    }
  }
  console.log(JSON.stringify({ from, to: feed.version, phase: status.phase, requests: [...hits], transport, delta, nativeInstall: false }));
} finally {
  await closeDesktop(application);
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  await rm(sandbox, { recursive: true, force: true, maxRetries: 4 });
}
