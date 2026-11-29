import { beforeEach, expect, it } from 'vitest';
import type { ClassroomSnapshot } from '@classmemo/shared';
import { renderPresentation } from './presentation';

const base: ClassroomSnapshot = { kind: 'classroom', view: 'teacher', title: '一起解题', className: '三年一班' };
let root: HTMLElement;
beforeEach(() => { root = document.createElement('main'); });

it('shows classroom and seat names literally in both camera directions', () => {
  const name = '<b>阿柒</b>';
  for (const view of ['teacher', 'student'] as const) {
    renderPresentation(root, { ...base, view, students: [{ id: 'A', name, seat: '0-0' }, { id: 'B', name: '南南', seat: 'L0' }] });
    expect(root.textContent).toContain(base.title);
    expect(root.textContent).toContain(base.className);
    expect(root.textContent).toContain(view === 'teacher' ? '老师视角' : '学生视角');
    expect(root.textContent).toContain(name);
    expect(root.textContent).toContain('南南');
    expect(root.querySelector('b')).toBeNull();
  }
});
it('makes an empty seating plan understandable', () => {
  renderPresentation(root, base);
  expect(root.textContent).toContain('暂无学生入座');
});
it('preserves the student and edited card text, then clears the screen completely', () => {
  for (const kind of ['birthday', 'praise'] as const) {
    renderPresentation(root, { ...base, kind, message: '第一句\n第二句 <i>!</i>', studentName: '林林' });
    expect(root.textContent).toContain('第一句\n第二句 <i>!</i>');
    expect(root.textContent).toContain('林林');
    expect(root.querySelector('i')).toBeNull();
  }
  renderPresentation(root, { ...base, kind: 'blank' });
  expect(root.textContent).toBe('');
});
it('shows the remaining time, including an hour and the final zero', () => {
  for (const [secondsRemaining, label] of [[3665, '1:01:05'], [65, '01:05'], [0, '00:00']] as const) {
    renderPresentation(root, { ...base, kind: 'timer', secondsRemaining });
    expect(root.querySelector('[role="timer"]')?.textContent).toBe(label);
  }
});

it('keeps an opened full-name list in place across equivalent public snapshots', () => {
  const snapshot = { ...base, students: [{ id: 'one', name: '阿依古丽·艾合买提', seat: '0-0' }] };
  renderPresentation(root, snapshot);
  const names = root.querySelector('details')!;
  names.open = true;
  renderPresentation(root, structuredClone(snapshot));
  expect(root.querySelector('details')).toBe(names);
  expect(names.open).toBe(true);
  expect(names.textContent).toContain(snapshot.students[0].name);
  renderPresentation(root, { ...base, students: [] });
  expect(root.querySelector('details')).toBeNull();
});
it('updates the clock without replacing the rest of the view', () => {
  renderPresentation(root, { ...base, kind: 'timer', secondsRemaining: 4 });
  const clock = root.querySelector('.clock');
  renderPresentation(root, { ...base, kind: 'timer', secondsRemaining: 3 });
  expect(root.querySelector('.clock')).toBe(clock);
  expect(clock?.textContent).toBe('00:03');
});
