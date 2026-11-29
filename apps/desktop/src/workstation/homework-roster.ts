import { homeworkLabels, type Mark, type MarkChange, type RosterStudent } from '@classmemo/shared';
import { pinyin } from 'pinyin-pro';

const names = new Map<string, string>();
export function initials(name: string) {
  let value = names.get(name);
  if (value === undefined) {
    value = pinyin(name, { pattern: 'first', surname: 'head', toneType: 'none', separator: '' }).toLowerCase();
    if (names.size >= 4096) names.clear();
    names.set(name, value);
  }
  return value;
}
const byNo = new Intl.Collator('zh-CN', { numeric: true });
const byName = new Intl.Collator('zh-CN-u-co-pinyin');
export function sortedRoster(students: RosterStudent[], query: string, order: string) {
  const q = query.trim().toLowerCase();
  const filtered = students.filter(
    (s) =>
      !q ||
      s.name.toLowerCase().includes(q) ||
      String(s.no || '')
        .toLowerCase()
        .includes(q) ||
      initials(s.name).includes(q),
  );
  return filtered.sort((a, b) => {
    const alphabetic = () => initials(a.name).localeCompare(initials(b.name), 'en') || byName.compare(a.name, b.name);
    const numeric = () => Number(!a.no) - Number(!b.no) || byNo.compare(String(a.no || ''), String(b.no || ''));
    return (order === 'name' ? alphabetic() || numeric() : numeric() || alphabetic()) || a.id.localeCompare(b.id);
  });
}
export function rosterControls(
  current: () => { students: RosterStudent[]; st: Record<string, Mark> },
  write: (changes: MarkChange[]) => MarkChange[],
  inform: (s: string) => void,
) {
  const root = document.createElement('section');
  root.className = 'cm-hw-roster';
  root.innerHTML =
    '<div class="cm-hw-bar"><input type="search" placeholder="姓名、学号或拼音首字母" aria-label="搜索作业名单"><div role="group" aria-label="名单排序"><button type="button" value="no">按学号</button><button type="button" value="name">按姓名拼音</button></div></div>' +
    '<div class="cm-hw-actions"><button type="button" data-pick>选中当前名单</button><span data-count></span></div><div class="cm-hw-members" role="group" aria-label="本班作业名单"></div>' +
    '<div class="cm-hw-actions" data-set><strong>将选中学生登记为</strong></div><div class="cm-hw-actions" data-rest><strong>本班其余未登记</strong></div>';
  const search = root.querySelector('input')!,
    grid = root.querySelector<HTMLElement>('.cm-hw-members')!;
  const selected = new Map<string, Mark>();
  let sort = 'no',
    undo: MarkChange[] = [];
  const action = (holder: Element, label: string, fn: () => void) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.onclick = fn;
    holder.append(button);
    return button;
  };
  const selectedButtons: HTMLButtonElement[] = [],
    remainderButtons: HTMLButtonElement[] = [];
  const set = root.querySelector('[data-set]')!,
    rest = root.querySelector('[data-rest]')!;
  const undoButton = action(set, '撤销上次登记', () => {
    const applied = write(undo.map((c) => ({ id: c.id, before: c.after, after: c.before })));
    inform(
      '已撤销 ' + applied.length + ' 人的登记' + (applied.length < undo.length ? '，其他已变更的记录保留。' : '。'),
    );
    undo = [];
    render();
  });
  for (const [value, label] of [...Object.entries(homeworkLabels), [null, '清除选中登记']] as [Mark, string][]) {
    selectedButtons.push(
      action(set, label, () => {
        const changes = Array.from(selected, ([id, before]) => ({ id, before, after: value }));
        const applied = write(changes);
        if (applied.length) undo = applied;
        selected.clear();
        inform('已更新 ' + applied.length + ' 人，状态相同或已变更的记录保留。');
        render();
      }),
    );
  }
  set.append(undoButton);
  for (const value of ['miss', 'ok'] as const)
    remainderButtons.push(
      action(rest, '其余都' + homeworkLabels[value], () => {
        const { students, st } = current();
        undo = write(students.filter((s) => !st[s.id]).map((s) => ({ id: s.id, before: null, after: value })));
        selected.clear();
        inform('已登记 ' + undo.length + ' 人。');
        render();
      }),
    );
  const pick = root.querySelector<HTMLButtonElement>('[data-pick]')!;
  pick.onclick = () => {
    const { students, st } = current(),
      visible = sortedRoster(students, search.value, sort);
    const all = visible.every((s) => selected.has(s.id));
    for (const s of visible)
      if (all) selected.delete(s.id);
      else selected.set(s.id, st[s.id] ?? null);
    render();
  };
  search.oninput = () => {
    selected.clear();
    render();
  };
  root.querySelectorAll<HTMLButtonElement>('[value]').forEach((b) => {
    b.onclick = () => {
      sort = b.value;
      render();
    };
  });
  function render() {
    const { students, st } = current(),
      visible = sortedRoster(students, search.value, sort);
    const ids = new Set(visible.map((s) => s.id));
    for (const [id, before] of selected) if (!ids.has(id) || before !== (st[id] ?? null)) selected.delete(id);
    grid.replaceChildren();
    for (const student of visible) {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.sid = student.id;
      b.setAttribute('aria-pressed', String(selected.has(student.id)));
      const no = document.createElement('small'),
        name = document.createElement('strong'),
        state = document.createElement('span');
      no.textContent = String(student.no || '—');
      name.textContent = student.name;
      const mark = st[student.id];
      state.textContent = mark ? homeworkLabels[mark] : '未登记';
      state.dataset.mark = mark || '';
      b.append(no, name, state);
      b.onclick = () => {
        if (selected.has(student.id)) selected.delete(student.id);
        else selected.set(student.id, mark ?? null);
        render();
        grid.querySelector<HTMLButtonElement>('button[data-sid="' + CSS.escape(student.id) + '"]')?.focus();
      };
      grid.append(b);
    }
    root.querySelector('[data-count]')!.textContent = '已选 ' + selected.size + ' / ' + visible.length + ' 人';
    pick.textContent = visible.length && visible.every((s) => selected.has(s.id)) ? '取消当前选择' : '选中当前名单';
    pick.disabled = !visible.length;
    selectedButtons.forEach((b) => {
      b.disabled = !selected.size;
    });
    // A filtered search must never silently fill students outside the visible roster.
    remainderButtons.forEach((b) => {
      b.disabled = !!search.value.trim() || !students.some((s) => !st[s.id]);
      b.title = search.value.trim() ? '清除搜索后可填写全班剩余未登记学生' : '';
    });
    undoButton.disabled = !undo.length;
    root
      .querySelectorAll<HTMLButtonElement>('[value]')
      .forEach((b) => b.setAttribute('aria-pressed', String(b.value === sort)));
  }
  render();
  return { root, render };
}
