// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { applyMarks, type Mark } from '@classmemo/shared';
import { rosterControls, sortedRoster } from './homework-roster';

const students = [
  { id: 'a', name: '张小明', no: '10' },
  { id: 'b', name: '李玲', no: '02' },
  { id: 'c', name: '曾雪', no: '3' },
];
it('matches Chinese initials case-insensitively and sorts student numbers numerically', () => {
  expect(sortedRoster(students, 'ZXM', 'name').map((s) => s.id)).toEqual(['a']);
  expect(sortedRoster(students, '02', 'no').map((s) => s.id)).toEqual(['b']);
  expect(sortedRoster(students, '', 'no').map((s) => s.id)).toEqual(['b', 'c', 'a']);
  expect(sortedRoster(students, '', 'name').map((s) => s.id)).toEqual(['b', 'c', 'a']);
});
it('only fills unregistered students and undoes unchanged marks after concurrent edits', () => {
  const st: Record<string, Mark> = { a: 'good' };
  const tools = rosterControls(
    () => ({ students, st }),
    (changes) => applyMarks(st, students, changes),
    () => {},
  );
  const click = (name: string) =>
    Array.from(tools.root.querySelectorAll('button'))
      .find((e) => e.textContent === name)!
      .click();
  click('其余都未交');
  expect(st).toEqual({ a: 'good', b: 'miss', c: 'miss' });
  st.b = 'redo';
  click('撤销上次登记');
  expect(st).toEqual({ a: 'good', b: 'redo' });
  click('选中当前名单');
  click('需订正');
  expect(st).toEqual({ a: 'redo', b: 'redo', c: 'redo' });
  const search = tools.root.querySelector('input')!;
  search.value = 'ZXM';
  search.dispatchEvent(new Event('input'));
  expect(tools.root.querySelector<HTMLButtonElement>('[data-rest] button')!.disabled).toBe(true);
  click('选中当前名单');
  click('优秀');
  expect(st).toEqual({ a: 'good', b: 'redo', c: 'redo' });
  click('选中当前名单');
  search.value = 'LL';
  search.dispatchEvent(new Event('input'));
  expect(tools.root.querySelector('[data-count]')!.textContent).toMatch(/共选 1 人.*筛选外 1 人/);
  click('未交');
  expect(st).toEqual({ a: 'miss', b: 'redo', c: 'redo' });
});

it('drops selections on class changes and rejects clicks from a detached assignment', async () => {
  const { installHomework } = await import('./homework');
  const assignments = [
    { id: 'h1', cid: 'one', title: '练习', date: '', st: {} },
    { id: 'h2', cid: 'two', title: '练习', date: '', st: {} },
  ];
  const u = {
    Hw: { sel: 'h1', cid: 'one' },
    UI: { page: 'homework', act: {}, go() {}, toast() {} },
    hwById(id: string) {
      return assignments.find((h) => h.id === id);
    },
    clsById(id: string) {
      return { students: id === 'one' ? students : [students[1]] };
    },
    renderHwDetail() {
      document.body.innerHTML = '<div id="hwDetail"><div class="panel"><div class="hw-grid"></div></div></div>';
    },
    save() {},
  };
  const stop = installHomework(u, {} as import('@classmemo/shared').DesktopBridge, async () => {});
  try {
    u.renderHwDetail();
    const selected = document.querySelector<HTMLButtonElement>('[data-pick]')!;
    selected.click();
    const stale = document.querySelector<HTMLButtonElement>('[data-set] button')!;
    u.Hw.sel = 'h2';
    u.Hw.cid = 'two';
    u.renderHwDetail();
    stale.click();
    expect(assignments.map((h) => h.st)).toEqual([{}, {}]);
    expect(document.querySelector<HTMLButtonElement>('[data-set] button')!.disabled).toBe(true);
    document.querySelectorAll<HTMLButtonElement>('[data-rest] button')[1].click();
    expect(assignments.map((h) => h.st)).toEqual([{}, { b: 'ok' }]);
  } finally {
    stop();
    document.body.replaceChildren();
  }
});

it('accumulates across searches, announces hidden choices, and clears only stale or removed students', () => {
  const st: Record<string, Mark> = {};
  const list = [...students];
  const controls = rosterControls(() => ({ students: list, st }), changes => applyMarks(st, list, changes), () => {});
  const search = controls.root.querySelector('input')!;
  const filter = (q: string) => { search.value = q; search.dispatchEvent(new Event('input')); };
  const select = (id: string) => controls.root.querySelector<HTMLButtonElement>('[data-sid="' + id + '"]')!.click();
  const count = controls.root.querySelector('[data-count]')!;
  select('a'); select('b');
  filter('曾'); select('c');
  expect(count.textContent).toMatch(/共选 3 人.*搜索结果 1 人.*筛选外 2 人/);
  filter('');
  expect(controls.root.querySelectorAll('.cm-hw-members [aria-pressed="true"]')).toHaveLength(3);
  filter('雪');
  st.a = 'good';
  list.splice(1, 1);
  controls.render();
  expect(count.textContent).toMatch(/共选 1 人/);
  filter('李');
  expect(count.textContent).toMatch(/共选 1 人.*搜索结果 0 人.*筛选外 1 人/);
  expect(controls.root.querySelector<HTMLElement>('[data-empty]')!.hidden).toBe(false);
  expect(controls.root.querySelector('[data-selection] p')!.textContent).toBe('曾雪（3）');
  expect(controls.root.querySelector('[data-set] strong')!.textContent).toContain('1 人');
  controls.root.querySelector<HTMLButtonElement>('[data-reset-search]')!.click();
  expect(search.value).toBe('');
  expect(controls.root.querySelector<HTMLElement>('[data-empty]')!.hidden).toBe(true);
  expect(controls.root.querySelector('[data-sid="c"]')!.getAttribute('aria-pressed')).toBe('true');
  controls.root.querySelector<HTMLButtonElement>('[data-clear]')!.click();
  expect(count.textContent).toMatch(/共选 0 人/);
  expect(controls.root.querySelector<HTMLButtonElement>('[data-set] button')!.disabled).toBe(true);
});

it('keeps no-op registrations out of writes and undo, preserves remote edits, and retries a failed undo', () => {
  const st: Record<string, Mark> = { a: 'ok' };
  let writes = 0, offline = false;
  const controls = rosterControls(() => ({ students, st }), changes => {
    writes++;
    expect(changes.every(c => c.before !== c.after)).toBe(true);
    return offline ? [] : applyMarks(st, students, changes);
  }, () => {});
  const click = (name: string) => Array.from(controls.root.querySelectorAll('button')).find(b => b.textContent === name)!.click();
  const a = controls.root.querySelector<HTMLButtonElement>('[data-sid="a"]')!;
  const undo = Array.from(controls.root.querySelectorAll('button')).find(b => b.textContent === '撤销上次登记')!;
  a.click(); click('已交');
  expect(writes).toBe(0); expect(undo.disabled).toBe(true);
  click('选中当前名单'); click('已交');
  expect(st).toEqual({ a: 'ok', b: 'ok', c: 'ok' });
  a.click(); click('已交');
  expect(writes).toBe(1); expect(undo.disabled).toBe(false);
  st.b = 'redo'; controls.render();
  st.b = 'ok'; controls.render();
  offline = true; undo.click();
  expect(undo.disabled).toBe(false);
  offline = false; undo.click();
  expect(st).toEqual({ a: 'ok', b: 'ok' });
  expect(undo.disabled).toBe(true);
});

it('fills the rest of the class while keeping selected exceptions ready for their own mark', () => {
  const st: Record<string, Mark> = { a: 'good' };
  const controls = rosterControls(() => ({ students, st }), changes => applyMarks(st, students, changes), () => {});
  const button = (label: string) => Array.from(controls.root.querySelectorAll('button')).find(b => b.textContent === label)!;
  const selected = controls.root.querySelector<HTMLButtonElement>('[data-sid="b"]')!;
  selected.click();
  button('其余都未交').click();
  expect(st).toEqual({ a: 'good', c: 'miss' });
  expect(selected.getAttribute('aria-pressed')).toBe('true');
  expect(button('其余都未交').disabled).toBe(true);
  button('撤销上次登记').click();
  expect(st).toEqual({ a: 'good' });
  button('其余都未交').click();
  button('已交').click();
  expect(st).toEqual({ a: 'good', b: 'ok', c: 'miss' });
});

it('retains only unwritten choices for retry after a partial or failed registration', () => {
  const st: Record<string, Mark> = { a: 'ok' };
  let blocked = true;
  const controls = rosterControls(() => ({ students, st }),
    changes => applyMarks(st, students, changes.filter(change => !blocked || change.id === 'b')), () => {});
  const button = (label: string) => Array.from(controls.root.querySelectorAll('button')).find(b => b.textContent === label)!;
  button('选中当前名单').click();
  button('已交').click();
  button('已交').click();
  const selected = () => Array.from(controls.root.querySelectorAll<HTMLElement>('.cm-hw-members [aria-pressed="true"]')).map(el => el.dataset.sid);
  expect(st).toEqual({ a: 'ok', b: 'ok' });
  expect(selected()).toEqual(['c']);
  blocked = false;
  button('已交').click();
  expect(selected()).toEqual([]);
  expect(st).toEqual({ a: 'ok', b: 'ok', c: 'ok' });
});
