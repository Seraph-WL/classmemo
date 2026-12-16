import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeDesktop, launchDesktop } from './fixtures/desktop-session.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const workspaces = await mkdtemp(join(tmpdir(), 'classmemo-teachers-'));
const offline = process.argv.includes('--offline');
const sessions = [];
const file = name => join(workspaces, name + '.cmteacher');
async function fileDialogs(application, input, output) {
  await application.evaluate(({ dialog }, { input, output }) => {
    dialog.showSaveDialog = async () => ({ canceled: !output, filePath: output });
    dialog.showOpenDialog = async () => ({ canceled: !input, filePaths: [input] });
    dialog.showMessageBox = async (_window, choices) => ({ response: choices.defaultId === 0 && choices.buttons[1] === '确认导入' ? 1 : 0 });
  }, { input: input && file(input), output: output && file(output) });
}
async function exportPackage(application, view, label, output) {
  await fileDialogs(application, undefined, output);
  const button = view.getByRole('button', { name: label, exact:true });
  await button.click();
  for (let i = 0; i < 100; i++) {
    const content = await readFile(file(output), 'utf8').catch(() => '');
    if (content) {
      for (const marker of [text, privateNote, feedback, '林安', '张敏', '陈燕']) assert(!content.includes(marker));
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw Error('Missing exported ' + label);
}
async function importPackage(application, view, input, output) {
  await fileDialogs(application, input, output);
  await view.getByRole('button', { name:'导入协作包', exact:true }).click();
}
const errors = [];
const term = '协作测试学期';
const text = '今天主动向同桌解释了第二种解法';
const privateNote = '仅在任课老师工作台保留的补充备注';
const feedback = '下次小组活动又主动讲解，已当面表扬。';
const today = new Date();
const expiry = String(today.getFullYear() + 1) + '-01-31';

async function teacher(role, name, subject) {
  const session = await launchDesktop(root, join(workspaces, role));
  sessions.push(session);
  const page = await session.application.firstWindow();
  page.setDefaultTimeout(15_000);
  page.on('pageerror', e => errors.push(e.message));
  await page.locator('#wClass').fill('七年级（3）班');
  await page.locator('#wName').fill(name);
  await page.locator('#wSub').fill(subject);
  await page.locator('#wHr').setChecked(role === 'host');
  await page.locator('[data-act="w-go"]').click();
  await page.locator('#stage').waitFor();
  // Roster fixture: the same pupil has a different native student and class ID in each workspace.
  const cid = await page.evaluate(async ({ role, term, expiry }) => {
    const c = window.curCls();
    c.students.push({ id: role + '-s1', name: '林安', no: '037', tags: [], comments: [], note: '' });
    Object.assign(window.S.settings, { term, termStart: '2020-01-01', termEnd: expiry });
    window.reindex(); window.save(true); await window.classmemoWorkbench.flush();
    window.UI.go('class');
    return c.id;
  }, { role, term, expiry });
  return { page, cid, application: session.application };
}
const todayPage = async page => {
  await page.locator('#app .nav [data-act="cm-today"]').click();
  await page.getByRole('heading', { name: '教师协作收件箱' }).waitFor();
};
const connections = async page => {
  await page.getByRole('button', { name: '管理连接' }).click();
  return page.getByRole('dialog', { name: '教师协作连接' });
};
const closePanel = view => view.getByRole('button', { name: '关闭面板' }).click();

try {
  const { page: host, cid: hostClass, application: hostApplication } = await teacher('host', '张敏', '语文');
  const { page: sender, cid: localClass, application: senderApplication } = await teacher('sender', '陈燕', '数学');
  assert.notEqual(hostClass, localClass);

  await todayPage(host);
  const issue = await connections(host);
  await issue.getByRole('tab', { name: '邀请任课老师' }).click();
  await issue.getByLabel('邀请哪位任课老师').fill('陈燕');
  await issue.getByLabel('任教学科').fill('数学');
  assert.equal(await issue.getByLabel('任教学期').inputValue(), term);
  await issue.getByLabel('授权截止日期').fill(expiry);
  if (offline) await issue.getByLabel('仅通过文件协作').check();
  await issue.getByRole('button', { name: '生成一次性邀请' }).click();
  await issue.getByLabel('一次性邀请码').waitFor();
  const code = await issue.getByLabel('一次性邀请码').inputValue();
  assert(code.startsWith('CM-TEACHER-1.'));
  await closePanel(issue);

  await todayPage(sender);
  const joinPanel = await connections(sender);
  await joinPanel.getByRole('tab', { name: '使用邀请' }).click();
  await joinPanel.getByLabel('一次性邀请码').fill(code);
  await joinPanel.getByLabel('对应的本地教学班').selectOption(localClass);
  await joinPanel.getByRole('button', { name: '核对邀请' }).click();
  await joinPanel.getByText('陈燕 · 数学').waitFor();
  await joinPanel.getByRole('button', { name: '确认绑定班级' }).click();
  if (offline) {
    await exportPackage(senderApplication, joinPanel, '导出绑定申请', 'request');
    await importPackage(hostApplication, host, 'request', 'connected');
    await host.getByText(/请把回执私下交给任课老师导入/).waitFor();
    await importPackage(senderApplication, joinPanel, 'connected');
  }
  await joinPanel.getByText('已连接', { exact: true }).waitFor();
  await closePanel(joinPanel);

  await sender.locator('#app .nav [data-page="class"]').click();
  await sender.locator('.top-tools [data-act="cm-classroom"]').click();
  const opening = senderApplication.waitForEvent('window');
  await sender.locator('#modalHost [data-cm="room"]').click();
  const projector = await opening;
  await projector.locator('.room-plan').waitFor();
  assert.equal(await projector.evaluate(() => typeof window.classmemo), 'undefined');
  await projector.evaluate(() => {
    window.observedFrames = [];
    window.classmemoPresentation.subscribe(frame => window.observedFrames.push(frame));
  });
  await sender.locator('#modalHost [data-cm="feedback"]').click();
  const entry = sender.locator('#modalHost .cm-modal');
  await entry.locator('[name="reason"]').fill(text);
  await entry.locator('[name="detail"]').fill(privateNote);
  await entry.getByRole('button', { name: '保存记录' }).click();
  await entry.getByRole('button', { name: '分享给班主任' }).click();
  const sharing = sender.getByRole('dialog', { name: '分享给班主任' });
  await sharing.getByText(text).waitFor();
  assert(!(await sharing.innerText()).includes(privateNote));
  await sharing.getByLabel('分享目的').selectOption('follow');
  await sharing.getByLabel('希望班主任跟进什么（选填）').fill('请在下次小组活动中再观察一次。');
  await sharing.getByRole('button', { name: '确认发送给 张敏' }).click();
  if (offline) {
    await sharing.getByText('待发送', { exact:true }).waitFor();
    await exportPackage(senderApplication, sharing, '导出观察包', 'observation');
    await sharing.getByText('已导出，待回执', {exact:true}).waitFor();
    await importPackage(hostApplication, host, 'observation', 'delivered');
    await host.getByRole('button', { name: new RegExp(text) }).waitFor();
    await importPackage(senderApplication, sharing, 'delivered');
  }
  await sharing.getByText('已送达', { exact: true }).waitFor();
  await closePanel(sharing);

  await host.getByRole('button', { name: '刷新', exact: true }).click();
  await host.getByRole('button', { name: new RegExp(text) }).click();
  const detail = host.getByRole('dialog', { name: '林安的课堂观察' });
  assert(!(await detail.innerText()).includes(privateNote));
  const hostTodos = () => host.evaluate(async () => (await window.classmemo.request('entity.list', { kind: 'todo' })).items);
  assert.equal((await hostTodos()).length, 0);
  await detail.getByLabel('待办提醒日期（选填）').fill(expiry);
  await detail.getByRole('button', { name: '转为待办' }).click();
  await detail.getByText('已建待办', { exact: true }).waitFor();
  let todos = await hostTodos();
  assert.equal(todos.length, 1); assert.equal(todos[0].data.studentId, 'host-s1');
  assert.equal(todos[0].data.classId, hostClass); assert.equal(todos[0].data.dueAt.slice(0, 10), expiry);
  await detail.getByLabel('回复任课老师').fill(feedback);
  await detail.getByRole('button', { name: '提交反馈' }).click();
  await detail.getByText(feedback).waitFor();
  todos = await hostTodos(); assert.equal(todos.length, 1); assert.equal(todos[0].data.done, true);
  if (offline) await exportPackage(hostApplication, detail, '导出回执', 'reply');
  await closePanel(detail);
  await host.getByRole('tab', { name: '已处理' }).click();
  await host.getByRole('button', { name: new RegExp(text) }).waitFor();
  assert(!(await host.locator('body').innerText()).includes(privateNote));

  // Reopen from the saved source in the private student drawer, not the outbox.
  await entry.locator('[data-act="modal-close"]').click();
  await sender.locator('#stage .seat[data-sid="sender-s1"]').hover();
  await sender.locator('#hcard.on [data-act="open-stu"]').click();
  await sender.locator('#drawerHost [data-tab="records"]').click();
  const feed = sender.getByRole('region', { name: '成长时间线' });
  await feed.getByRole('button', { name: '协作', exact: true }).click();
  await feed.getByText(text, { exact: true }).waitFor();
  assert(!(await feed.innerText()).includes(privateNote));
  await feed.getByRole('button', { name: '查看协作' }).click();
  await sharing.getByText(text, { exact: true }).waitFor();
  assert(!(await sharing.innerText()).includes(privateNote));
  await closePanel(sharing);
  await sender.locator('#drawerHost [data-tab="points"]').click();
  await sender.locator('#drawerHost .cm-profile-history').getByRole('button', { name: '分享给班主任' }).click();
  if (offline) await importPackage(senderApplication, sharing, 'reply');
  else await sharing.getByRole('button', { name: '刷新送达与反馈' }).click();
  await sharing.getByText(feedback).waitFor();
  assert.equal(await sharing.getByRole('button', { name: /确认发送给/ }).count(), 0);
  await sharing.getByRole('button', { name: '标记作废' }).click();
  const withdraw = sender.getByRole('dialog', { name: '将已送达的观察标记作废？' });
  await withdraw.getByText(/已阅读或导出/).waitFor();
  await withdraw.getByRole('button', { name: '标记作废' }).click();
  if (offline) {
    await exportPackage(senderApplication, sharing, '导出作废包', 'withdraw');
    await importPackage(hostApplication, host, 'withdraw', 'withdrawn');
    await host.getByRole('button', { name: /已作废的课堂观察/ }).waitFor();
    await importPackage(senderApplication, sharing, 'withdrawn');
  }
  await sharing.getByText('已作废', { exact: true }).waitFor();
  await host.getByRole('button', { name: '刷新', exact: true }).click();
  const invalid = host.getByRole('button', { name: /已作废的课堂观察/ });
  await invalid.click();
  const shell = host.getByRole('dialog', { name: '已作废的课堂观察' });
  assert(!(await shell.innerText()).includes(text)); assert(!(await shell.innerText()).includes(feedback));
  assert.equal(await shell.getByRole('button', { name: '转为待办' }).count(), 0);
  await closePanel(shell);
  await host.locator('#app .nav [data-page="class"]').click();
  await host.locator('#stage .seat[data-sid="host-s1"]').hover();
  await host.locator('#hcard.on [data-act="open-stu"]').click();
  await host.locator('#drawerHost [data-tab="records"]').click();
  const received = host.getByRole('region', { name: '成长时间线' });
  await received.getByRole('button', { name: '协作', exact: true }).click();
  await received.getByText('协作 · 已作废', { exact: true }).waitFor();
  assert(!(await received.innerText()).includes(text));
  assert(!(await received.innerText()).includes(feedback));
  await received.getByRole('button', { name: '查看协作' }).click();
  await shell.waitFor();
  const event = await sender.evaluate(async () => {
    const rows = await window.classmemo.request('entity.list', { kind: 'event' });
    return rows.items.find(row => row.data.studentId === 'sender-s1');
  });
  assert(event.data.summary.includes(text) && event.data.summary.includes(privateNote));
  await projector.locator('.room-plan').waitFor();
  const frames = await projector.evaluate(() => JSON.stringify(window.observedFrames));
  for (const marker of [text, privateNote, feedback, '请在下次小组活动中再观察一次。']) assert(!frames.includes(marker));
  assert.deepEqual(errors, []);
  console.log('Two isolated teacher workspaces passed invitation, preview, send, follow-up, and source feedback.', offline ? 'Offline files' : 'LAN');
} finally {
  for (const session of sessions.reverse()) await closeDesktop(session.application, session.displayServer);
  await rm(workspaces, { recursive: true, force: true });
}
