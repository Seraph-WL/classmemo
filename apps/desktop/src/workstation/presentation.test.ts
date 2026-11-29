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
