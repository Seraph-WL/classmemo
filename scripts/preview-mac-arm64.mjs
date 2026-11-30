// The bundled FFmpeg, canvas binding and Rust worker must match Electron's architecture.
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'darwin' || process.arch !== 'arm64') {
  throw new Error('请在 Apple 芯片 Mac 的原生 arm64 终端构建体验版。');
}
const root = fileURLToPath(new URL('..', import.meta.url));
const options = { cwd: root, stdio: 'inherit' };
execFileSync('npm', ['run', 'build'], options);
execFileSync('npm', ['run', 'package', '-w', '@classmemo/desktop', '--', '--mac', '--arm64', '--dir',
  '-c.mac.identity=-', '-c.electronDist=' + join(root, 'node_modules', 'electron', 'dist')], options);
console.log('可直接打开 ' + join(root, 'release', 'mac-arm64', 'classmemo.app'));
