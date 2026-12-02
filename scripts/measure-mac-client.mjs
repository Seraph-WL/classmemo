// Usage: node scripts/measure-mac-client.mjs /absolute/path/ClassMemo.app
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron } from 'playwright';
import { closeDesktop } from './fixtures/desktop-session.mjs';

assert(process.platform === 'darwin' && process.argv[2], 'Supply a packaged macOS app');
const executablePath = resolve(process.argv[2], 'Contents/MacOS/classmemo');
const data = await mkdtemp(join(tmpdir(), 'classmemo-perf-'));
// Darwin's rusage_info_v0 starts with a UUID. ri_phys_footprint is the eighth uint64 after it.
const measureFootprint = String.raw`
import ctypes, subprocess, sys
tree = [tuple(map(int, line.split())) for line in subprocess.check_output(['ps','-axo','pid=,ppid='], text=True).splitlines()]
pids = {int(sys.argv[1])}
while True:
    children = {pid for pid, parent in tree if parent in pids}
    if children <= pids: break
    pids.update(children)
system = ctypes.CDLL('/usr/lib/libproc.dylib')
total = 0
for pid in pids:
    usage = (ctypes.c_uint64 * 12)()
    if system.proc_pid_rusage(pid, 0, ctypes.byref(usage)) == 0:
        total += usage[9]
print(total)
`;
try {
  // Seed once; all timed samples restart the app on this same demo workspace.
  for (let run = 0; run <= 5; run++) {
    const start = performance.now();
    const app = await electron.launch({executablePath, args:['--user-data-dir=' + join(data,'profile')],
      env:{...process.env, CLASSMEMO_DATA_DIR:data, CLASSMEMO_WORKER_BINARY:undefined}, timeout:40000});
    try {
      const page = await app.firstWindow();
      if (!run) {
        await page.locator('[data-m=demo]').click();
        await page.locator('[data-act=w-go]').click();
      }
      const painted = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await page.locator('#stage .scene-svg').waitFor();
      await painted();
      const startupMs = Math.round(performance.now() - start);
      await page.waitForTimeout(1000);
      const physicalBytes = Number(execFileSync('python3', ['-c',measureFootprint,String(app.process().pid)]));
      const loadedExportModules = await app.evaluate(() => Object.keys(process.getBuiltinModule('module')._cache)
        .filter(name => /pptxgenjs|@napi-rs\/canvas|mathml2omml/.test(name)).length);
      const click = performance.now();
      await page.locator('[data-act=cm-today]').first().click();
      await page.getByRole('heading',{name:'今日工作台',exact:true}).first().waitFor();
      await painted();
      const todayMs = Math.round(performance.now() - click);
      await page.evaluate(() => window.classmemoWorkbench.flush());
      if (run) console.log(JSON.stringify({run,startupMs,physicalBytes,todayMs,loadedExportModules}));
    } finally { await closeDesktop(app); }
  }
} finally { await rm(data,{recursive:true,force:true}); }
