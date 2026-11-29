// Run on the same native host as the build. Every updater URL must resolve to the bytes being released.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, readdir, stat } from 'node:fs/promises';
import { basename, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const root = fileURLToPath(new URL('..', import.meta.url));
const release = resolve(process.argv[2] || join(root, 'release'));
const arch = process.arch;
const platform = process.platform;
const osSuffix = platform === 'win32' ? '' : platform === 'darwin' ? '-mac' : arch === 'x64' ? '-linux' : '-linux-' + arch;
const channel = 'latest-' + arch;
const manifest = channel + osSuffix + '.yml';
const folders = await readdir(release, { withFileTypes: true });
const configs = [];
for (const dir of folders.filter(dir => dir.isDirectory() && /^(mac($|-)|.+-unpacked$)/.test(dir.name))) {
  const resources = platform === 'darwin' ? 'ClassMemo.app/Contents/Resources' : 'resources';
  const path = join(release, dir.name, resources, 'app-update.yml');
  try { configs.push(yaml.load(await readFile(path, 'utf8'))); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}
assert.ok(configs.some(config => config.provider === 'github' && config.owner === 'Seraph-WL' &&
  config.repo === 'classmemo' && config.channel === channel), 'Installed app does not reference its release channel');
const feed = yaml.load(await readFile(join(release, manifest), 'utf8'));
assert.equal(feed.version, JSON.parse(await readFile(join(root, 'apps/desktop/package.json'), 'utf8')).version);
const required = new Set(platform === 'win32' ? ['exe'] : platform === 'darwin' ? ['zip'] : ['AppImage', 'deb']);
assert.ok(Array.isArray(feed.files) && feed.files.length, 'Update feed has no installers');
for (const file of feed.files) {
  assert.equal(basename(file.url), file.url);
  const ext = file.url.split('.').at(-1);
  assert.ok(file.url.endsWith('-' + arch + '.' + ext), 'Wrong architecture in ' + file.url);
  const path = join(release, file.url);
  const hash = createHash('sha512');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  assert.equal(hash.digest('base64'), file.sha512, 'Incorrect SHA-512 for ' + file.url);
  if (file.size != null) assert.equal((await stat(path)).size, file.size, 'Incorrect size for ' + file.url);
  if (['zip', 'exe'].includes(ext)) assert.ok((await stat(path + '.blockmap')).size > 0, 'Missing blockmap for ' + file.url);
  required.delete(ext);
}
assert.deepEqual([...required], [], 'Missing installer formats in ' + manifest);
console.log('Verified ' + manifest + ' for ClassMemo ' + feed.version);
