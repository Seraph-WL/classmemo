import { _electron as electron } from 'playwright';
import { spawn } from 'node:child_process';
import { createConnection } from 'node:net';
import { once } from 'node:events';
import { join } from 'node:path';

export async function launchDesktop(root, data, additionalArgs = []) {
  let displayServer, displayAddress;
  try {
    if (process.env.CLASSMEMO_TEST_XVFB) {
      const display = 300 + Math.floor(Math.random() * 4_000);
      let displayError = '';
      displayServer = spawn(process.env.CLASSMEMO_TEST_XVFB, [`:${display}`, '-screen', '0', '1600x1000x24', '-nolisten', 'unix', '-nolisten', 'local', '-listen', 'tcp', '-ac'], { stdio: ['ignore', 'ignore', 'pipe'] });
      displayServer.stderr.on('data', chunk => { displayError += chunk; });
      for (let attempt = 0; attempt < 40; attempt++) {
        const ready = await new Promise(resolveReady => { const socket = createConnection({ host: '127.0.0.1', port: 6_000 + display }); socket.once('connect', () => { socket.destroy(); resolveReady(true); }); socket.once('error', () => resolveReady(false)); });
        if (ready) break;
        if (displayServer.exitCode !== null) throw new Error(`Xvfb exited before becoming ready: ${displayError}`);
        await new Promise(resolveWait => setTimeout(resolveWait, 100));
      }
      displayAddress = `127.0.0.1:${display}`;
    }
    const executablePath = process.env.CLASSMEMO_TEST_PACKAGED_EXECUTABLE;
    const useTestEntry = process.env.CLASSMEMO_TEST_NO_SINGLE_INSTANCE_LOCK === '1' || process.env.CLASSMEMO_TEST_SKIP_READY_TO_SHOW === '1';
    const entry = useTestEntry ? join(root, 'scripts/fixtures/electron-test-entry.cjs') : join(root, 'apps/desktop');
    const application = await electron.launch({
      executablePath,
      args: [...(executablePath ? [] : [entry]), ...additionalArgs, `--user-data-dir=${join(data, 'electron-profile')}`, ...(process.env.CLASSMEMO_TEST_NO_SANDBOX === '1' ? ['--no-sandbox'] : [])],
      env: { ...process.env, ...(displayAddress ? { DISPLAY: displayAddress } : {}), CLASSMEMO_DATA_DIR: data,
        CLASSMEMO_WORKER_BINARY: executablePath ? undefined : join(root, 'target/debug', process.platform === 'win32' ? 'classmemo-worker.exe' : 'classmemo-worker') },
      timeout: 30_000,
    });
    return { application, displayServer };
  } catch (error) {
    displayServer?.kill();
    throw error;
  }
}

export async function closeDesktop(application, displayServer) {
  // A failed editor assertion can leave an intentionally unsaved form open.
  // Do not let the OS confirmation dialog block test cleanup.
  if (application) {
    const child = application.process();
    const exited = child.exitCode === null && child.signalCode === null ? once(child, 'exit') : Promise.resolve();
    await application.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await exited;
  }
  if (displayServer && displayServer.exitCode === null) await new Promise(resolveStopped => { displayServer.once('exit', resolveStopped); displayServer.kill(); });
}
