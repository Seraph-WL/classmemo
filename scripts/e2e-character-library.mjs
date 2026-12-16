import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchDesktop, closeDesktop } from './fixtures/desktop-session.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const directory = await mkdtemp(join(tmpdir(), 'classmemo-character-library-'));
const title = '天文社联络员';
const images = [
  'UklGRhwAAABXRUJQVlA4TA8AAAAvD8ADAAcQ/Y/+ByKi/wEA',
  'UklGRhwAAABXRUJQVlA4TA8AAAAvD8ADAAfQ/4j+ByKi/wEA',
];
let session, page;
const errors = [];
async function launch() {
  session = await launchDesktop(root, directory);
  page = await session.application.firstWindow();
  page.setDefaultTimeout(12000);
  page.on('pageerror', e => errors.push(e.message));
  await page.emulateMedia({ reducedMotion: 'reduce' });
}
async function close() {
  if (!session) return;
  await closeDesktop(session.application, session.displayServer);
  session = undefined;
}
const flush = () => page.evaluate(() => window.classmemoWorkbench.flush());
const settings = () => page.locator('#app button.me').click();
const classPage = () => page.locator('#app .nav [data-page="class"]').click();
async function openLibrary(container) {
  await container.locator('details.cm-role-options > summary').click();
  const library = container.getByRole('region', { name: '课堂角色库' });
  await library.waitFor();
  return library;
}
try {
  await launch();
  await page.locator('#wClass').fill('七年级（1）班');
  await page.locator('#wName').fill('林老师');
  await page.locator('#wSub').fill('物理');
  await page.locator('.cm-w-character summary').click();
  assert.equal(await page.locator('.cm-w-avatars .cm-prop').count(), 2);
  await page.locator('[data-act="w-go"]').click();
  await page.locator('#stage .t-in .cm-prop').waitFor();

  await settings();
  let library = await openLibrary(page.locator('#setBody'));
  await library.getByRole('searchbox', { name: '搜索角色' }).fill('化学');
  await library.getByRole('button', { name: '选择化学老师（男版）' }).click();
  assert.equal(await page.evaluate(() => window.S.settings.teacher.subject), '物理');
  assert.equal(await page.evaluate(() => window.S.settings.teacher.characterId), 'teacher-chemistry-M');
  await library.getByRole('button', { name: '恢复自动匹配' }).click();
  await library.getByRole('button', { name: '自定义角色', exact: true }).click();
  await library.getByRole('button', { name: '新建角色' }).click();
  await library.getByRole('combobox', { name: '类型', exact: true }).selectOption('committee');
  await library.getByLabel('角色名称').fill(title);
  for (let i = 0; i < 2; i++) {
    const face = i === 0 ? '正面' : '背面';
    await library.getByLabel('导入' + face + '图片').setInputFiles({ name: 'private-' + i + '.webp', mimeType: 'image/webp', buffer: Buffer.from(images[i], 'base64') });
    await library.getByLabel('移除' + face + '图片').waitFor();
  }
  await library.getByRole('button', { name: '保存角色' }).click();
  await library.getByText('已保存「' + title + '」。').waitFor();
  await flush();
  const [role] = await page.evaluate(() => window.S.settings.characterLibrary);
  assert(role.frontImage && role.backImage && role.frontImage !== role.backImage);

  await page.locator('#app .nav [data-page="students"]').click();
  await page.locator('#main [data-act="stu-add"]').click();
  const form = page.locator('#modalHost .modal');
  await form.locator('#fName').fill('叶禾');
  await form.locator('#fRole').fill('数学课代表');
  library = await openLibrary(form);
  await library.locator('.cm-char-current-label strong').filter({ hasText: '数学课代表' }).waitFor();
  await library.getByRole('searchbox', { name: '搜索角色' }).fill(title);
  await library.getByRole('button', { name: new RegExp('选择' + title) }).click();
  await form.locator('[data-act="stu-save"]').click();
  await flush();
  await close();

  await launch();
  await classPage();
  const restored = await page.evaluate(() => {
    const [role] = window.S.settings.characterLibrary;
    const [student] = window.curCls().students;
    return { role, student: { role: student.role, characterId: student.characterId } };
  });
  assert.deepEqual(restored.role, role);
  assert.deepEqual(restored.student, { role: '数学课代表', characterId: role.id });
  async function currentImage() {
    const image = page.locator('#stage .seat .stu-in image').first();
    await image.waitFor();
    return image.getAttribute('href');
  }
  const firstFace = await currentImage();
  await page.locator('[data-act="view-flip"]').click();
  const secondFace = await currentImage();
  assert.deepEqual(new Set([firstFace, secondFace]), new Set([role.frontImage, role.backImage]));

  const opening = session.application.waitForEvent('window');
  await page.locator('[data-act="cm-classroom"]').click();
  await page.getByRole('button', { name: '全屏展示座位表', exact: true }).click();
  const projection = await opening;
  await projection.locator('.room-plan .seat .stu-in image').first().waitFor();
  assert.equal(await projection.locator('.room-plan .seat .stu-in image').first().getAttribute('href'), secondFace);
  assert.equal(await projection.evaluate(() => typeof window.classmemo), 'undefined');
  await projection.getByRole('button', { name: '退出全屏', exact: true }).click();
  await projection.close();
  await page.bringToFront();
  await page.locator('#stage .seat[data-sid]').first().hover();
  await page.locator('#hcard.on [data-act="open-stu"]').click();
  await page.getByRole('button', {name:'成长与观察'}).click();
  await page.locator('#drawerHost').getByRole('region', {name:'成长时间线'}).waitFor();
  const profilePortrait = page.locator('#drawerHost .dr-hero .ava image');
  await profilePortrait.waitFor();
  assert.equal(await profilePortrait.getAttribute('href'), role.frontImage);
  assert.deepEqual(errors, []);
  console.log('PASS: subject and duty matching, teacher override, two-sided custom role creation, student assignment, SQLite reload and both perspectives including public projection.');
} catch (error) {
  if (page && !page.isClosed()) console.error(await page.locator('body').ariaSnapshot(), errors);
  throw error;
} finally {
  await close();
  await rm(directory, { recursive: true, force: true });
}
