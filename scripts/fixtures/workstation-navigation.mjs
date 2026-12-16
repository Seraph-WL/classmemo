// Drive the visible navigation so desktop tests exercise the same route and
// unsaved-change guards as a teacher. Do not call UI.go in these helpers.
const workflows = [
  ['today'], ['class'],
  ['timetable', 'lessons', 'progress', 'courseware'],
  ['records', 'todos'],
  ['homework', 'scores', 'analysis'],
  ['qbank', 'qpaper', 'qmark', 'qwrong', 'resources'],
  ['students'], ['ai'],
];
const preferences = [
  ['个人与学期', ['profile', 'terms', 'periods']],
  ['班级与课堂', ['classes', 'homeroom', 'view', 'teach']],
  ['模型与语音', ['ai']],
  ['同步与协作', ['sync']],
  ['桌面偏好', ['shortcuts', 'reminders']],
  ['数据与关于', ['data', 'update', 'about']],
];
export const sidebarDestinations = workflows.map(([key]) => key);
export const settingsSections = preferences.flatMap(([, keys]) => keys);

export function sidebarLink(page, key) {
  if (key === 'settings') return page.locator('#app .side [data-page="settings"]:visible').first();
  const group = workflows.find(keys => keys.includes(key));
  if (!group) throw new Error('Unknown workstation page ' + key);
  return page.locator(`#app .side [data-destination="${group[0]}"]`);
}

export async function openPage(page, key) {
  const link = sidebarLink(page, key);
  if (key === 'settings' || sidebarDestinations.includes(key)) return link.click();
  if (key === 'analysis') {
    await openPage(page, 'scores');
    const analysis = page.locator('#main [data-exam-tab=analysis]');
    if (await analysis.getAttribute('aria-current') !== 'page') await analysis.click();
    return;
  }
  const tab = page.locator(`#app > .cm-sections > :is([data-page="${key}"], [data-act="cm-${key}"])`);
  if (!await tab.isVisible()) await link.click();
  await tab.waitFor();
  if (await tab.getAttribute('aria-current') !== 'page') await tab.click();
  else if (key === 'scores') {
    const entry = page.locator('#main [data-exam-tab=entry]');
    if (await entry.isVisible() && await entry.getAttribute('aria-current') !== 'page') await entry.click();
  }
}

export function settingsGroup(page, key) {
  const group = preferences.find(([, keys]) => keys.includes(key));
  if (!group) throw new Error('Unknown settings section ' + key);
  return page.locator('#main .set-nav').getByRole('button', { name: group[0], exact: true });
}

export async function openSettings(page, key) {
  const group = settingsGroup(page, key);
  if (!await page.locator('#main:not([inert]) .set-nav').isVisible()) await openPage(page, 'settings');
  if (await group.getAttribute('aria-current') !== 'page') await group.click();
  await group.and(page.locator('[aria-current="page"]')).waitFor();
  if (await group.getAttribute('data-s') !== key) {
    await page.locator(`#setBody > .cm-sections > [data-s="${key}"]`).click();
  }
}
