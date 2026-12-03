// Validate on the native packaging host, or assemble all four validated feeds for a release.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { gunzipSync } from 'node:zlib';
import { buildBlockMap } from 'app-builder-lib/out/targets/blockmap/blockmap.js';
import { constants } from 'node:fs';
import { basename, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const root = fileURLToPath(new URL('..', import.meta.url));
const { version } = JSON.parse(await readFile(join(root, 'apps/desktop/package.json'), 'utf8'));
const targets = [
  { platform: 'darwin', arch: 'arm64', directory: 'macos-arm64', suffix: '-mac', formats: ['zip', 'dmg'] },
  { platform: 'darwin', arch: 'x64', directory: 'macos-x64', suffix: '-mac', formats: ['zip', 'dmg'] },
  { platform: 'win32', arch: 'x64', directory: 'windows-x64', suffix: '', formats: ['exe'] },
  { platform: 'linux', arch: 'x64', directory: 'linux-x64', suffix: '-linux', formats: ['AppImage', 'deb'] },
];

async function verifyFiles(dir, target) {
  const name = 'latest-' + target.arch + target.suffix + '.yml';
  const feed = yaml.load(await readFile(join(dir, name), 'utf8'));
  assert.equal(feed.version, version, name);
  assert.ok(Array.isArray(feed.files) && feed.files.length, name + ' has no installers');
  const assets = [name];
  const required = new Set(target.formats);
  for (const file of feed.files) {
    assert.equal(basename(file.url), file.url);
    const ext = file.url.split('.').at(-1);
    assert.ok(required.delete(ext), 'Unexpected or duplicate format in ' + file.url);
    assert.ok(file.url.startsWith('ClassMemo-' + version + '-') && file.url.endsWith('-' + target.arch + '.' + ext), 'Wrong version or architecture in ' + file.url);
    const path = join(dir, file.url);
    if (ext === 'zip') {
      // A stale but nonempty blockmap publishes successfully and forces every Mac back to a full download.
      const scratch = await mkdtemp(join(tmpdir(), 'classmemo-verify-map-'));
      try {
        const regenerated = join(scratch, 'verified.blockmap');
        const info = await buildBlockMap(path, 'gzip', regenerated);
        assert.equal(info.sha512, file.sha512, 'Incorrect SHA-512 for ' + file.url);
        const readMap = async name => JSON.parse(gunzipSync(await readFile(name)).toString('utf8'));
        assert.deepEqual(await readMap(path + '.blockmap'), await readMap(regenerated), 'Blockmap does not describe ' + file.url);
      } finally {
        await rm(scratch, { recursive: true, force: true });
      }
    } else {
      const hash = createHash('sha512');
      for await (const chunk of createReadStream(path)) hash.update(chunk);
      assert.equal(hash.digest('base64'), file.sha512, 'Incorrect SHA-512 for ' + file.url);
    }
    if (file.size != null) assert.equal((await stat(path)).size, file.size, 'Incorrect size for ' + file.url);
    assets.push(file.url);
    if (['zip', 'exe', 'dmg'].includes(ext)) {
      assert.ok((await stat(path + '.blockmap')).size > 0, 'Missing blockmap for ' + file.url);
      assets.push(file.url + '.blockmap');
    }
  }
  assert.deepEqual([...required], [], 'Missing installer formats in ' + name);
  console.log('Verified ' + name + ' for ClassMemo ' + version);
  return assets;
}

if (process.argv[2] === '--assemble') {
  const [input, output, runNumber] = process.argv.slice(3);
  assert.match(runNumber, /^\d+$/);
  await mkdir(output, { recursive: true });
  assert.deepEqual(await readdir(output), [], 'Release staging directory must be empty');
  for (const target of targets) {
    const dir = join(input, 'ClassMemo-' + target.directory + '-' + runNumber);
    for (const asset of await verifyFiles(dir, target)) {
      await copyFile(join(dir, asset), join(output, asset), constants.COPYFILE_EXCL);
    }
  }
} else {
  const preview = process.argv[2] === '--preview';
  const release = resolve((preview ? process.argv[3] : process.argv[2]) || join(root, 'release'));
  const target = targets.find(target => target.platform === process.platform && target.arch === process.arch);
  assert.ok(target, 'Unknown packaging target');
  const folders = await readdir(release, { withFileTypes: true });
  const configs = [];
  for (const dir of folders.filter(dir => dir.isDirectory() && /^(mac($|-)|.+-unpacked$)/.test(dir.name))) {
    const resources = process.platform === 'darwin' ? 'ClassMemo.app/Contents/Resources' : 'resources';
    try {
      const resourceDir = join(release, dir.name, resources);
      const config = yaml.load(await readFile(join(resourceDir, 'app-update.yml'), 'utf8'));
      if (process.platform === 'darwin' && config.channel === 'latest-' + target.arch) {
        for (const binary of [resolve(resourceDir, '../..'), join(resourceDir, 'bin/classmemo-worker')]) {
          const entitlements = execFileSync('/usr/bin/codesign', ['--display', '--entitlements', ':-', binary], {stdio:['ignore', 'pipe', 'pipe']});
          const audioInput = execFileSync('/usr/bin/plutil', ['-extract', 'com\\.apple\\.security\\.device\\.audio-input', 'raw', '-o', '-', '-'], {input:entitlements, encoding:'utf8'});
          assert.equal(audioInput.trim(), 'true', 'Missing signed microphone entitlement on ' + binary);
        }
      }
      configs.push(config);
    }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  assert.ok(configs.some(config => config.provider === 'github' && config.owner === 'Seraph-WL' &&
    config.repo === 'classmemo' && config.channel === 'latest-' + target.arch), 'Installed app does not reference its release channel');
  await verifyFiles(release, preview ? { ...target, formats: ['zip'] } : target);
}
