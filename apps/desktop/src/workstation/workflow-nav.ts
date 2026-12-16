import './workflow-nav.css';

type Item = readonly [key: string, label: string];
type Group = readonly [title: string, items: readonly Item[]];

export const workflows: Group[] = [
  [
    '教学计划',
    [
      ['timetable', '周课表'],
      ['lessons', '按日备课'],
      ['progress', '教学进度'],
      ['courseware', '课件'],
    ],
  ],
  [
    '记录与待办',
    [
      ['records', '课堂记录'],
      ['todos', '待办与跟进'],
    ],
  ],
  [
    '作业与考评',
    [
      ['homework', '作业'],
      ['scores', '考试与成绩'],
    ],
  ],
  [
    '题库与资源',
    [
      ['qbank', '题库'],
      ['qpaper', '组题'],
      ['qmark', '批改'],
      ['qwrong', '错题集'],
      ['resources', '科目资源'],
    ],
  ],
];
export const preferences: Group[] = [
  [
    '个人与学期',
    [
      ['profile', '个人资料'],
      ['terms', '学期管理'],
      ['periods', '作息时间'],
    ],
  ],
  [
    '班级与课堂',
    [
      ['classes', '我教的班级'],
      ['homeroom', '班主任'],
      ['view', '教室视角'],
      ['teach', '成绩线与点评'],
    ],
  ],
  ['模型与语音', [['ai', '模型与语音']]],
  ['同步与协作', [['sync', '同步与协作']]],
  [
    '桌面偏好',
    [
      ['shortcuts', '快捷键'],
      ['reminders', '系统提醒'],
    ],
  ],
  [
    '数据与关于',
    [
      ['data', '数据与备份'],
      ['update', '桌面更新'],
      ['about', '关于'],
    ],
  ],
];

const findGroup = (groups: Group[], current: string) =>
  groups.find(([, items]) => items.some(([id]) => id === current));
function button(text: string, current: boolean) {
  const el = document.createElement('button');
  el.type = 'button';
  el.textContent = text;
  if (current) {
    el.className = 'on';
    el.setAttribute('aria-current', 'page');
    // Keep keyboard focus on the current destination without reloading a draft.
    el.onclick = event => event.stopPropagation();
  }
  return el;
}
function sections(label: string) {
  const el = document.createElement('nav');
  el.className = 'cm-sections';
  el.setAttribute('aria-label', label);
  return el;
}

export function groupSettings(current: string, target: HTMLElement) {
  const menu = document.querySelector<HTMLElement>('#main .set-nav');
  const group = findGroup(preferences, current);
  if (!menu || !group) return;
  menu.replaceChildren(
    ...preferences.map((g) => {
      const b = button(g[0], g === group);
      b.dataset.act = 'set-sec';
      b.dataset.s = g === group ? current : g[1][0][0];
      return b;
    }),
  );
  target.querySelector(':scope > .cm-sections')?.remove();
  if (group[1].length > 1) {
    const tabs = sections(group[0]);
    for (const [id, label] of group[1]) {
      const b = button(label, id === current);
      b.dataset.act = 'set-sec';
      b.dataset.s = id;
      tabs.append(b);
    }
    target.prepend(tabs);
  }
}

export function groupSidebar(nav: Element) {
  const links = Array.from(nav.querySelectorAll<HTMLAnchorElement>('a'));
  const order = ['cm-today', 'class', 'timetable', 'cm-records', 'homework', 'qbank', 'students', 'ai'];
  const primaries = order.map((id) => links.find((a) => (a.dataset.page || a.dataset.act) === id));
  if (primaries.some((a) => !a)) return;
  nav.replaceChildren(
    ...primaries.map((a) => {
      const key = a!.dataset.page || a!.dataset.act!.slice(3);
      const group = findGroup(workflows, key);
      if (group) a!.querySelector('.t')!.textContent = group[0];
      a!.dataset.destination = key;
      return a!;
    }),
  );
}

// Native and React views share one row. A tab is always routed through the
// same navigation and unsaved-edit guards as a click in the sidebar.
export function syncNavigation(native: string) {
  const root = document.querySelector<HTMLElement>('#app');
  if (!root) return;
  let current = root.dataset.workspacePage || native;
  if (current === 'questions') current = 'qbank';
  if (current === 'analysis' || (current === 'qmark' && root.querySelector('#main [data-grading-origin=exam]'))) current = 'scores';
  const group = findGroup(workflows, current);
  const active = group?.[1][0][0] || current;
  for (const a of root.querySelectorAll<HTMLElement>('.side a[data-destination]')) {
    const selected = a.dataset.destination === active;
    a.classList.toggle('on', selected);
    if (selected) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  const old = root.querySelector<HTMLElement>(':scope > .cm-sections');
  if (old?.dataset.current === current) return;
  old?.remove();
  if (!group) return;
  const tabs = sections(group[0]);
  tabs.dataset.current = current;
  for (const [id, label] of group[1]) {
    const b = button(label, id === current);
    if (['lessons', 'courseware', 'records', 'todos', 'resources'].includes(id)) {
      b.dataset.act = 'cm-' + id;
    } else {
      b.dataset.act = 'go';
      b.dataset.page = id;
    }
    tabs.append(b);
  }
  root.append(tabs);
}
