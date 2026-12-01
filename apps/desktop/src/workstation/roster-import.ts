import type { Upstream } from './runtime';

interface ClassRoster {
  id: string;
  name: string;
  students: { name: string; no: string }[];
}
type Cells = Record<string, string>;
type Entry = { cls: ClassRoster; cells: Cells };
const cleanClass = (text: string) => text.normalize('NFKC').replace(/\s/g, '');

// Excel's default (1900) date system includes a fictitious leap day at serial 60.
export function rosterBirthday(value: string): string | undefined {
  const text = value.trim().normalize('NFKC');
  if (!text) return '';
  const match = /^(\d{4})(?:[-./年](\d{1,2})[-./月](\d{1,2})日?|(\d{2})(\d{2}))(?:[ T](?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?)?$/.exec(text);
  let iso: string;
  if (match) {
    iso = [match[1], (match[2] ?? match[4]).padStart(2, '0'), (match[3] ?? match[5]).padStart(2, '0')].join('-');
    const date = new Date(iso + 'T00:00:00Z');
    if (!Number.isFinite(+date) || !date.toISOString().startsWith(iso + 'T')) return;
  } else {
    // Modern school birthdays have five-digit serials. A year or year.month is incomplete.
    if (!/^[1-9]\d{4}(?:\.\d+)?$/.test(text)) return;
    const day = Math.floor(Number(text));
    iso = new Date(Date.UTC(1899, 11, 30) + day * 86400000).toISOString().slice(0, 10);
  }
  const now = new Date();
  const today = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  return iso <= today ? iso : undefined;
}

function classIndex(cls: ClassRoster) {
  const numbers = new Map<string, string>(), names = new Map<string, number>();
  for (const student of cls.students) {
    if (student.no) numbers.set(String(student.no), student.name);
    names.set(student.name, (names.get(student.name) ?? 0) + 1);
  }
  return { numbers, names, matchedNumbers: new Set<string>() };
}

export function planRoster(rows: string[][], columns: Record<string, number>, classes: ClassRoster[], targetId: string, homeroom: string) {
  const issues: string[] = [], entries: Entry[] = [];
  let skipped = 0;
  const target = classes.find(cls => cls.id === targetId);
  const byClass = new Map<string, ClassRoster[]>();
  const indexes = new Map(classes.map(cls => [cls.id, classIndex(cls)]));
  for (const cls of classes) {
    const key = cleanClass(cls.name);
    const matches = byClass.get(key) ?? [];
    matches.push(cls);
    byClass.set(key, matches);
  }
  const first = rows.findIndex(row => row.some(Boolean));
  if (first === -1 || first === rows.length - 1) return { issues, entries, skipped };
  if (columns.name === undefined) {
    issues.push('首行需要包含“姓名”列。');
    return { issues, entries, skipped };
  }
  for (let i = first + 1; i < rows.length; i++) {
    const row = rows[i];
    if (!row.some(Boolean)) continue;
    const cells: Cells = Object.fromEntries(Object.entries(columns).map(([key, column]) => [key, row[column]?.trim() ?? '']));
    const matches = cells.cls ? byClass.get(cleanClass(cells.cls)) ?? [] : target ? [target] : [];
    const problem = (message: string) => issues.push('第 ' + (i + 1) + ' 行 · ' + message);
    if (matches.length !== 1) {
      problem(matches.length > 1 ? '有多个班叫“' + cells.cls + '”，请核对班名。' :
        cells.cls ? '找不到班级“' + cells.cls + '”，请核对班名。' : '请选择导入班级。');
      continue;
    }
    const cls = matches[0];
    if (!cells.name || cells.name.length > 20) {
      problem(cells.name ? '姓名超过 20 个字符，请核对姓名列。' : '缺少姓名。');
      continue;
    }
    if (cls.id === homeroom && cells.birthday) {
      const parsed = rosterBirthday(cells.birthday);
      if (!parsed) { problem('生日“' + cells.birthday + '”无法识别，请填写实际年月日，如 2012-02-29。'); continue; }
      cells.birthday = parsed;
    }
    const index = indexes.get(cls.id)!;
    if (cells.no) {
      const holder = index.numbers.get(cells.no);
      if (holder !== undefined) {
        if (holder !== cells.name) problem(cls.name + '的学号 ' + cells.no + ' 已对应“' + holder + '”，请核对“' + cells.name + '”的学号。');
        else {
          skipped++;
          // A numbered match must not also consume a name-only homonym on reimport.
          if (!index.matchedNumbers.has(cells.no)) {
            index.matchedNumbers.add(cells.no);
            index.names.set(holder, (index.names.get(holder) ?? 0) - 1);
          }
        }
        continue;
      }
      index.numbers.set(cells.no, cells.name);
      index.matchedNumbers.add(cells.no);
    }
    entries.push({ cls, cells });
  }
  const additions = entries.filter(({ cls, cells }) => {
    const names = indexes.get(cls.id)!.names;
    const left = names.get(cells.name) ?? 0;
    if (cells.no || left <= 0) return true;
    names.set(cells.name, left - 1);
    skipped++;
    return false;
  });
  return { issues, entries: additions, skipped };
}

function importStudent(u: Upstream, { cls, cells }: Entry) {
  const tags = (cells.tags || '').split(/[、,，;；\s]+/).filter(Boolean);
  const student = { id: u.uid('stu'), name: cells.name, gender: u.knownStudentGender(cells.gender),
    no: cells.no, tags, note: cells.note || '', comments: [] };
  if (u.isHr(cls.id)) {
    const familyKnown = u.FAMILY_TYPES.includes(cells.family);
    Object.assign(student, { birthday: cells.birthday || '', role: cells.role || '',
      parents: cells.p0name || cells.p0phone ? [{ name: cells.p0name || '', rel: cells.p0rel || '家长', phone: cells.p0phone || '', job: '' }] : [],
      family: familyKnown ? cells.family : cells.family ? '其他' : '',
      familyNote: [!familyKnown && cells.family, cells.familyNote].filter(Boolean).join('；'),
      study: cells.study || '', personality: cells.personality || '', health: cells.health || '' });
  } else {
    for (const role of (cells.role || '').split(/[、,，;；\s]+/)) if (role && !tags.includes(role)) tags.push(role);
  }
  return student;
}

// Reserve explicit numbers even when they occur later in the spreadsheet. Keep the class's
// numbering prefix and padding, including identifiers too long for a JavaScript Number.
function allocateMissingNumbers(entries: Entry[]) {
  const allocators = new Map<ClassRoster, () => string>();
  for (const { cls, cells } of entries) {
    if (cells.no) continue;
    let next = allocators.get(cls);
    if (!next) {
      const used = cls.students.map(student => String(student.no ?? ''))
        .concat(entries.filter(row => row.cls === cls && row.cells.no).map(row => row.cells.no));
      let largest = 0n, prefix = '', width = 2;
      for (const no of used) {
        const match = /^(.*?)(\d+)$/.exec(no);
        if (!match || BigInt(match[2]) <= largest) continue;
        largest = BigInt(match[2]); prefix = match[1]; width = match[2].length;
      }
      if (!largest) largest = BigInt(used.length);
      next = () => prefix + String(++largest).padStart(width, '0');
      allocators.set(cls, next);
    }
    cells.no = next();
  }
}

export function installRosterImport(u: Upstream) {
  const open = u.UI.act['stu-import'], commit = u.UI.act['imp-go'], preview = u.UI.inp?.['imp-preview'];
  if (!open || !commit || !preview) return () => {};
  function inspect() {
    const text = document.querySelector<HTMLTextAreaElement>('#impText');
    const target = document.querySelector<HTMLSelectElement>('#impCls');
    const info = document.querySelector<HTMLElement>('#impInfo');
    if (!text || !target || !info) return;
    const rows = u.parseTable(text.value, true);
    const plan = planRoster(rows, u.impParse().map, u.S.classes, target.value, u.S.settings.hr);
    const button = document.querySelector<HTMLButtonElement>('[data-act="imp-go"]')!;
    button.disabled = !!plan.issues.length || !(plan.entries.length + plan.skipped);
    info.textContent = plan.issues.length ? '需要核对 ' + plan.issues.length + ' 处' :
      plan.entries.length + plan.skipped ? '新增 ' + plan.entries.length + ' 人' + (plan.skipped ? ' · 重复 ' + plan.skipped + ' 行' : '') : '';
    const list = document.getElementById('cmRosterIssues')!;
    list.replaceChildren();
    const more = document.querySelector<HTMLButtonElement>('#cmRosterMore')!;
    let shown = 0;
    function showNext(amount: number) {
      const end = Math.min(plan.issues.length, shown + amount);
      while (shown < end) {
        const item = document.createElement('li');
        item.textContent = plan.issues[shown++];
        list.append(item);
      }
      more.classList.toggle('hide', shown === plan.issues.length);
      more.textContent = '查看更多（剩余 ' + (plan.issues.length - shown) + ' 处）';
    }
    showNext(4);
    more.onclick = () => showNext(20);
    list.hidden = !plan.issues.length;
    return plan;
  }
  u.UI.act['stu-import'] = (...args: unknown[]) => {
    open(...args);
    const target = document.querySelector<HTMLSelectElement>('#impCls');
    if (!target) return;
    target.addEventListener('change', inspect);
    const hint = target.parentElement?.querySelector('.hint');
    if (hint) hint.textContent = '班级栏留空时归入所选班级，填了班名时按表中班级导入。';
    const info = document.querySelector<HTMLElement>('#impInfo')!;
    info.setAttribute('role', 'status');
    const issues = document.createElement('ul');
    issues.id = 'cmRosterIssues';
    issues.style.cssText = 'max-height:9em;overflow:auto;overflow-wrap:anywhere;margin:8px 0;padding-inline-start:22px;color:var(--red)';
    const more = document.createElement('button');
    more.type = 'button'; more.id = 'cmRosterMore'; more.className = 'btn btn-light btn-sm';
    info.parentElement!.after(issues, more);
    inspect();
  };
  u.UI.inp['imp-preview'] = inspect;
  u.UI.act['imp-go'] = () => {
    const plan = inspect();
    if (!plan || plan.issues.length || !(plan.entries.length + plan.skipped)) return;
    allocateMissingNumbers(plan.entries);
    const additions = plan.entries.map(entry => ({ cls: entry.cls, student: importStudent(u, entry) }));
    for (const { cls, student } of additions) cls.students.push(student);
    if (additions.length) u.save();
    u.UI.closeModal();
    u.refreshAfterChange();
    u.UI.toast('新增 ' + additions.length + ' 人' + (plan.skipped ? '，已跳过 ' + plan.skipped + ' 行重复名单。' : '。'));
  };
  return () => { u.UI.act['stu-import'] = open; u.UI.act['imp-go'] = commit; u.UI.inp['imp-preview'] = preview; };
}
