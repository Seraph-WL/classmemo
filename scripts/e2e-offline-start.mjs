// macOS DMG smoke test. Set CLASSMEMO_TEST_PACKAGED_EXECUTABLE to the installed
// .app/Contents/MacOS/classmemo. Never change the Mac's network configuration.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { closeDesktop, launchDesktop } from './fixtures/desktop-session.mjs';
import { openPage } from './fixtures/workstation-navigation.mjs';

assert.equal(process.platform, 'darwin', 'This smoke test uses the macOS process sandbox.');
const target = process.env.CLASSMEMO_TEST_PACKAGED_EXECUTABLE;
assert(target, 'Set CLASSMEMO_TEST_PACKAGED_EXECUTABLE to the packaged desktop binary.');
const binary = await realpath(target);
const root = resolve(import.meta.dirname, '..');
const folder = await mkdtemp(join(tmpdir(), 'cm-offline-'));
const data = join(folder, 'workspace');
const launcher = join(folder, 'offline');
const evidence = process.env.CLASSMEMO_OFFLINE_EVIDENCE;
const className = '初二（16）班';
const studentName = '离线验收同学';
const errors = [];
let app, server, page;

async function start() {
  ({ application: app, displayServer: server } = await launchDesktop(root, data));
  const info = await app.evaluate(async ({ app }) => {
    const net = process.getBuiltinModule('node:net');
    // Probe only loopback. A closed port would return ECONNREFUSED, not EPERM.
    const probe = host => new Promise(resolve => {
      const socket = net.connect({ host, port: 9 });
      socket.once('connect', () => { socket.destroy(); resolve('connected'); });
      socket.once('error', error => resolve(error.code));
    });
    return {
      packaged: app.isPackaged, binary: process.execPath, profile: app.getPath('userData'),
      blocked: await Promise.all([probe('127.0.0.1'), probe('::1')]),
    };
  });
  assert(info.packaged);
  assert.equal(await realpath(info.binary), binary);
  assert.equal(await realpath(info.profile), await realpath(join(data, 'electron-profile')));
  assert.deepEqual(info.blocked, ['EPERM', 'EPERM']);
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
}

async function stop() {
  await closeDesktop(app, server);
  app = server = undefined;
}

const button = name => page.getByRole('button', { name, exact: true });
const rows = kind => page.evaluate(kind => window.classmemo.request('entity.list', { kind, limit: 5 }), kind);
const flush = () => page.evaluate(() => window.classmemoWorkbench.flush());
async function capture(name) {
  if (evidence) await page.screenshot({ path: join(evidence, name + '.png'), scale: 'css', animations: 'disabled' });
}

async function checkPersonalClass(expectedStudents) {
  await page.locator('#stage .scene-svg').waitFor();
  await page.getByRole('button', { name: '切换班级，当前' + className }).waitFor();
  await flush();
  assert.equal(await page.locator('#welcome, [data-act="demo-clear"]').count(), 0);
  const classes = await rows('class');
  assert.equal(classes.total, 1);
  assert.equal(classes.items[0].data.name, className);
  for (const kind of ['assessment', 'score', 'attendance', 'question', 'lesson', 'event', 'todo']) {
    assert.equal((await rows(kind)).total, 0, 'Unexpected sample ' + kind);
  }
  assert.deepEqual(await page.evaluate(() => [window.S.hw.length, Object.keys(window.S.tt).length]), [0, 0]);
  const students = await rows('student');
  assert.equal(students.total, expectedStudents);
  if (expectedStudents) {
    assert.equal(students.items[0].data.name, studentName);
    assert.deepEqual(students.items[0].data.classIds, [classes.items[0].id]);
    await page.locator('#stage .seat[data-sid]').filter({ hasText: studentName }).waitFor();
  }
  return classes.items[0].id;
}

try {
  if (evidence) await mkdir(evidence, { recursive: true });
  // Apply the outer sandbox before Electron starts, including the bundled Rust
  // worker. macOS rejects nested sandbox initialization, so Chromium's own
  // sandbox is disabled only inside this isolated test launcher.
  await writeFile(launcher, `#!/bin/sh
exec /usr/bin/sandbox-exec -p '(version 1) (allow default) (deny network-outbound (remote ip "*:*"))' "$CLASSMEMO_OFFLINE_BINARY" "$@" --no-sandbox
`, { mode: 0o700 });
  process.env.CLASSMEMO_OFFLINE_BINARY = binary;
  process.env.CLASSMEMO_TEST_PACKAGED_EXECUTABLE = launcher;
  await start();
  await page.locator('#welcome').waitFor();
  assert.equal((await rows('class')).total, 0);
  await capture('01-welcome');
  await button('体验示例').click();
  await button('进入示例工作台').click();
  await page.locator('#stage .scene-svg').waitFor();
  await flush();
  assert.equal((await rows('class')).total, 3);
  assert.equal((await rows('student')).total, 134);
  assert((await rows('assessment')).total > 0);
  await capture('02-demo');
  await button('示例班级 · 开始录入').click();
  await page.locator('#dcNames').fill(className);
  await page.locator('#dcSub').fill('物理');
  await button('清空并开始').click();
  const classId = await checkPersonalClass(0);
  await capture('03-class');
  await openPage(page, 'students');
  await page.locator('[data-act="stu-add"]:visible').first().click();
  await page.locator('#fName').fill(studentName);
  await page.locator('[data-act="stu-save"]').click();
  await page.locator('#fName').waitFor({ state: 'hidden' });
  await flush();
  const saved = await rows('student');
  assert.equal(saved.total, 1);
  await stop();
  await start();
  assert.equal(await checkPersonalClass(1), classId);
  assert.equal((await rows('student')).items[0].id, saved.items[0].id);
  await capture('04-restart');
  assert.deepEqual(errors, []);
  console.log('PASS offline packaged launch and restart, blocked IPv4/IPv6, demo 3 classes / 134 students → personal class, empty roster, one saved student and no sample records.');
} finally {
  process.env.CLASSMEMO_TEST_PACKAGED_EXECUTABLE = target;
  delete process.env.CLASSMEMO_OFFLINE_BINARY;
  await stop();
  await rm(folder, { recursive: true, force: true });
}
