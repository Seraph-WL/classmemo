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
  click('未交');
  expect(st).toEqual({ a: 'good', b: 'redo', c: 'redo' });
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
