import { copyFile, mkdir, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const destination = join(root, 'apps/desktop/resources/licenses');
await rm(destination, { recursive: true, force: true });
await mkdir(destination, { recursive: true });
for (const name of ['LICENSE', 'THIRD_PARTY_LICENSES.md', 'THIRD_PARTY_LICENSES.txt', 'THIRD_PARTY_NOTICES.md']) await copyFile(join(root, name), join(destination, name));
await copyFile(join(root, 'crates/classmemo-ai/NOTICE.md'), join(destination, 'VoicePaste-NOTICE.md'));
await copyFile(join(root, 'LICENSES/ClassMemo-MIT.txt'), join(destination, 'ClassMemo-MIT.txt'));
const workstationNotices = join(destination, 'workstation-teacher');
await mkdir(workstationNotices, { recursive: true });
for (const name of ['LICENSE', 'UPSTREAM.json', 'MODIFICATIONS.md']) await copyFile(join(root, 'third_party/workstation-teacher', name), join(workstationNotices, name));

const inventory = [];
const visited = new Set();
async function notices(directory, ecosystem, metadata) {
  const relative = `${ecosystem}/${metadata.name.replace(/[^a-zA-Z0-9._-]/g, '_')}@${metadata.version}`;
  const target = join(destination, relative);
  await mkdir(target, { recursive: true });
  const copied = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (!entry.isFile() || !/(^|[._-])(licen[sc]e|copying|notice)([._-]|$)/i.test(entry.name)) continue;
    await copyFile(join(directory, entry.name), join(target, entry.name));
    copied.push(`${relative}/${entry.name}`);
  }
  if (metadata.license_file) {
    const file = resolve(directory, metadata.license_file);
    if (existsSync(file) && (await stat(file)).isFile()) {
      await copyFile(file, join(target, basename(file)));
      copied.push(`${relative}/${basename(file)}`);
    }
  }
  // Some small packages keep their terms in the README rather than a LICENSE.
  if (!copied.length) {
    const readme = (await readdir(directory)).find(name => /^readme(?:\.|$)/i.test(name));
    if (readme) { await copyFile(join(directory, readme), join(target, readme)); copied.push(`${relative}/${readme}`); }
  }
  inventory.push({ ecosystem, name: metadata.name, version: metadata.version, license: metadata.license || 'See upstream package', repository: metadata.repository, files: [...new Set(copied)] });
}

async function visitNpm(manifest) {
  const canonical = await realpath(manifest);
  if (visited.has(canonical)) return;
  visited.add(canonical);
  const metadata = JSON.parse(await readFile(canonical, 'utf8'));
  const directory = dirname(canonical);
  if (!metadata.name?.startsWith('@classmemo/')) await notices(directory, 'npm', metadata);
  const resolver = createRequire(canonical);
  for (const name of new Set([...Object.keys(metadata.dependencies || {}), ...Object.keys(metadata.optionalDependencies || {})])) {
    const dependency = (resolver.resolve.paths('classmemo-dependency-lookup') || []).map(path => join(path, name, 'package.json')).find(existsSync);
    if (!dependency) {
      if (name in (metadata.optionalDependencies || {})) continue;
      throw new Error(`Missing production dependency: ${name} (${metadata.name})`);
    }
    await visitNpm(dependency);
  }
}
await visitNpm(join(root, 'apps/desktop/package.json'));

const suffix = process.platform === 'win32' ? '.exe' : '';
const localTool = name => {
  const path = join(homedir(), '.cargo', 'bin', `${name}${suffix}`);
  return existsSync(path) ? path : name;
};
const host = execFileSync(localTool('rustc'), ['-vV'], { encoding: 'utf8' }).match(/^host: (.+)$/m)?.[1];
if (!host) throw new Error('Cannot identify Rust build host for license inventory');
const metadata = JSON.parse(execFileSync(localTool('cargo'), ['metadata', '--locked', '--offline', '--format-version', '1', '--filter-platform', host], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
for (const pkg of metadata.packages) if (pkg.source) await notices(dirname(pkg.manifest_path), 'rust', pkg);

const requireRoot = createRequire(join(root, 'apps/desktop/package.json'));
const ffmpeg = dirname(requireRoot.resolve('ffmpeg-static'));
for (const name of ['ffmpeg.LICENSE', 'ffmpeg.README']) {
  if (!existsSync(join(ffmpeg, name))) throw new Error(`FFmpeg binary attribution is missing: ${name}; reinstall ffmpeg-static before packaging`);
  await copyFile(join(ffmpeg, name), join(destination, name));
}
await writeFile(join(destination, 'dependency-inventory.json'), JSON.stringify(inventory, null, 2) + '\n');
await writeFile(join(destination, 'README.txt'), 'ClassMemo dependency notices\n\nLICENSE covers the combined noncommercial derivative of workstation-teacher.\nworkstation-teacher/ contains the original complete license, pinned provenance and modification notice. The original author does not endorse this derivative.\nClassMemo-MIT.txt preserves the pre-existing ClassMemo MIT grant; other code and binaries retain their own terms.\nVoicePaste-NOTICE.md preserves migrated ASR attribution.\nffmpeg.LICENSE and ffmpeg.README describe the platform-specific decoder distributed with this build.\ndependency-inventory.json records the installed production npm and resolved Rust packages; it can include optional or build-only Rust dependencies.\nElectron and Chromium notices are distributed by Electron in their standard package locations.\nModel weights are downloaded separately and retain the terms in their upstream model repositories.\n');
console.log(`Prepared notices for ${inventory.length} dependencies and the platform FFmpeg binary.`);
