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
    '<div class="cm-hw-actions"><button type="button" data-pick>选中当前名单</button><span data-count role="status"></span><button type="button" data-clear hidden>清空全部选择</button></div><div class="cm-hw-members" role="group" aria-label="本班作业名单"></div>' +
    '<div class="cm-hw-actions" data-set><strong>将选中学生登记为</strong></div><div class="cm-hw-actions" data-rest><strong>本班其余未登记</strong></div>';
  const search = root.querySelector('input')!,
    grid = root.querySelector<HTMLElement>('.cm-hw-members')!;
  const selected = new Map<string, Mark>();
  const members = new Map<string, HTMLButtonElement>();
  let sort = 'no',
    undo: MarkChange[] = [];
  const changedSinceWrite = new Set<string>();
  function remember(applied: MarkChange[]) {
    if (!applied.length) return;
    undo = applied;
    changedSinceWrite.clear();
  }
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
    const { students, st } = current();
    const roster = new Set(students.map(student => student.id));
    const reversible = undo.filter(change => !changedSinceWrite.has(change.id) && roster.has(change.id) && (st[change.id] ?? null) === change.after);
    const changes = reversible.map(change => ({ id: change.id, before: change.after, after: change.before }));
    const applied = changes.length ? write(changes) : [];
    const completed = new Set(applied.map(change => change.id));
    const skipped = undo.length - reversible.length;
    undo = reversible.filter(change => !completed.has(change.id));
    inform('已撤销 ' + applied.length + ' 人的登记' + (skipped ? '，已保留其他变更' : '') +
      (undo.length ? '，还有 ' + undo.length + ' 人可重试。' : '。'));
    render();
  });
  for (const [value, label] of [...Object.entries(homeworkLabels), [null, '清除选中登记']] as [Mark, string][]) {
    selectedButtons.push(
      action(set, label, () => {
        const changes = Array.from(selected, ([id, before]) => ({ id, before, after: value }))
          .filter(change => change.before !== change.after);
        const applied = changes.length ? write(changes) : [];
        remember(applied);
        selected.clear();
        inform(changes.length ? '已更新 ' + applied.length + ' 人，状态相同或已变更的记录保留。' : '所选学生均已是该状态。');
        render();
      }),
    );
  }
  set.append(undoButton);
  for (const value of ['miss', 'ok'] as const)
    remainderButtons.push(
      action(rest, '其余都' + homeworkLabels[value], () => {
        const { students, st } = current();
        const applied = write(students.filter((s) => !st[s.id]).map((s) => ({ id: s.id, before: null, after: value })));
        remember(applied);
        selected.clear();
        inform('已登记 ' + applied.length + ' 人。');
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
  search.oninput = render;
  const clear = root.querySelector<HTMLButtonElement>('[data-clear]')!;
  clear.onclick = () => {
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
    const classIds = new Set(students.map(student => student.id));
    for (const [id, before] of selected) if (!classIds.has(id) || before !== (st[id] ?? null)) selected.delete(id);
    for (const [id, button] of members) if (!ids.has(id)) {
      button.remove();
      members.delete(id);
    }
    visible.forEach((student, index) => {
      const id = student.id;
      let button = members.get(id);
      if (!button) {
        button = document.createElement('button');
        button.type = 'button';
        button.dataset.sid = id;
        button.append(document.createElement('small'), document.createElement('strong'), document.createElement('span'));
        button.onclick = () => {
          if (selected.has(id)) selected.delete(id);
          else selected.set(id, current().st[id] ?? null);
          render();
        };
        members.set(id, button);
      }
      const [number, name, status] = button.children;
      const mark = st[id], label = mark ? homeworkLabels[mark] : '未登记';
      const no = String(student.no || '—');
      if (number.textContent !== no) number.textContent = no;
      if (name.textContent !== student.name) name.textContent = student.name;
      if (status.textContent !== label) {
        status.textContent = label;
        (status as HTMLElement).dataset.mark = mark || '';
      }
      const pressed = String(selected.has(id));
      if (button.getAttribute('aria-pressed') !== pressed) button.setAttribute('aria-pressed', pressed);
      if (grid.children[index] !== button) grid.insertBefore(button, grid.children[index] ?? null);
    });
    const hiddenCount = Array.from(selected.keys()).filter(id => !ids.has(id)).length;
    const count = root.querySelector('[data-count]')!;
    const status = '共选 ' + selected.size + ' 人' + (search.value.trim()
      ? ' · 搜索结果 ' + visible.length + ' 人' + (hiddenCount ? ' · 已选中筛选外 ' + hiddenCount + ' 人' : '')
      : ' · 全班 ' + students.length + ' 人');
    if (count.textContent !== status) count.textContent = status;
    clear.hidden = selected.size === 0;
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
    for (const change of undo) {
      if (!classIds.has(change.id) || (st[change.id] ?? null) !== change.after) changedSinceWrite.add(change.id);
    }
    undoButton.disabled = undo.every(change => changedSinceWrite.has(change.id));
    root
      .querySelectorAll<HTMLButtonElement>('[value]')
      .forEach((b) => b.setAttribute('aria-pressed', String(b.value === sort)));
  }
  render();
  return { root, render };
}
