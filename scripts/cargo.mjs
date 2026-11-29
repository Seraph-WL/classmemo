import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
const localCargo = join(homedir(), '.cargo', 'bin', process.platform === 'win32' ? 'cargo.exe' : 'cargo');
const child = spawn(existsSync(localCargo) ? localCargo : 'cargo', process.argv.slice(2), { stdio: 'inherit', env: process.env });
child.on('error', error => { console.error(`Rust 工具链未就绪：${error.message}。请安装 rustup。`); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });
