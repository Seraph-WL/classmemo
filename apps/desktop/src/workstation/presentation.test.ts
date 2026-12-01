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
it('renders authorized duty in both views, abbreviates long names and can open only today’s read-only list', () => {
  const name = '阿依古丽<好友>阿卜杜拉', other = '值日同伴';
  const students = [{ id: 'q', name, seat: '0-0' }, { id: 't', name: other, seat: '1-0' }];
  for (const view of ['student', 'teacher'] as const) for (const sideSpace of [0, 300, 700]) {
    const snapshot = { ...base, view, students, scenery: { sideSpace, teacherIcon: 'bun' as const },
      seating: { desks: [2], rows: 6, side: { l: 0, r: 0 } } };
    renderPresentation(root, { ...snapshot, duty: { date: '2026-11-30', ids: ['q', 't'] } });
    const board = root.querySelector<SVGGElement>('.duty-board')!;
    expect(board).toBe(root.querySelector('[data-room-corner="卫生角"]'));
    expect(board.getAttribute('aria-controls')).toBe(root.querySelector('.room-duty')?.id);
    expect(board.querySelectorAll('text')[0].textContent).toBe('今日值日');
    expect([...board.querySelectorAll('text')].some(t => t.textContent?.includes('…'))).toBe(true);
    expect(board.querySelector('好友')).toBeNull();
    expect(root.querySelector('[data-sact]')).toBeNull();
    board.querySelector('polyline')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const duty = root.querySelector<HTMLDetailsElement>('details.room-duty')!;
    expect(duty.open).toBe(true);
    duty.open = false;
    board.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(root.querySelector('details.room-duty')?.hasAttribute('open')).toBe(true);
    expect(root.querySelector('.room-duty li')?.textContent).toBe(name + '（组长）');
    renderPresentation(root, { ...snapshot, duty: { date: '2026-12-01', ids: [] } });
    expect(root.querySelector('.duty-board')?.textContent).toContain('今日未安排');
    renderPresentation(root, snapshot);
    expect(root.querySelector('.duty-board, .room-duty')).toBeNull();
  }
});
it('makes an empty seating plan understandable', () => {
  renderPresentation(root, base);
  expect(root.textContent).toContain('暂无学生入座');
  const chalkboard = { left: '<甲>', right: '乙', screen: '例题', open: false };
  renderPresentation(root, { ...base, chalkboard });
  expect(root.querySelector('.chalkboard')?.textContent).toContain('<甲>乙');
  expect(root.textContent).not.toContain('例题');
  renderPresentation(root, { ...base, chalkboard: { ...chalkboard, open: true } });
  expect(root.querySelector('.chalkboard')?.textContent).toContain('例题');
});
it('redraws a changed character or room margin even when the roster has stayed put', () => {
  const snapshot = { ...base, students: [{ id: 'one', name: '安安', seat: '0-0' }] };
  renderPresentation(root, { ...snapshot, scenery: { sideSpace: 0, teacherIcon: 'bun' } });
  const width = root.querySelector('.room-plan')?.getAttribute('viewBox'), teacher = root.querySelector('.t-in')?.innerHTML;
  renderPresentation(root, { ...snapshot, scenery: { sideSpace: 260, teacherIcon: 'swoop' } });
  expect(root.querySelector('.room-plan')?.getAttribute('viewBox')).not.toBe(width);
  expect(root.querySelector('.t-in')?.innerHTML).not.toBe(teacher);
});
it('uses each assigned appearance in both desk views and refreshes it on an open card', () => {
  const students = [{ id: 'a', name: '安安', seat: '0-0', lookIndex: 0 }];
  const student = { baseId: 'committee-monitor-F', accent: '#123456' };
  const teacher = { baseId: 'teacher-math-M', accent: '#654321' };
  for (const view of ['student', 'teacher'] as const) {
    const snapshot = { ...base, view, students, looks: [student, teacher], teacherLookIndex: 1 };
    renderPresentation(root, snapshot);
    expect(root.querySelector('.stu-in')?.innerHTML).toContain(student.accent);
    expect(root.querySelector('.t-in')?.innerHTML).toContain(teacher.accent);
    renderPresentation(root, { ...snapshot, looks: [{ ...student, accent: '#128899' }, teacher] });
    expect(root.querySelector('.stu-in')?.innerHTML).toContain('#128899');
  }
  for (const kind of ['praise', 'birthday'] as const) {
    const card = { ...base, kind, studentName: '安安', studentSeed: 'a', studentLook: student };
    renderPresentation(root, card);
    expect(root.querySelector('.portrait svg')?.innerHTML).toContain(student.accent);
    renderPresentation(root, { ...card, studentLook: { ...student, accent: '#128899' } });
    expect(root.querySelector('.portrait svg')?.innerHTML).toContain('#128899');
  }
});
it('draws native classroom furniture and public names without loading teacher panels or state', () => {
  renderPresentation(root, { ...base, scenery: { sideSpace: 400, teacherIcon: 'swoop' },
    seating: { rows: 1, desks: [1, 2], side: { l: 0, r: 0 } },
    students: [{ id: '课堂" data-sact="test', name: '阿依古丽·艾合买提', seat: '0-2' }] });
  const scene = root.querySelector('.room-plan')!;
  expect(scene.querySelectorAll('[data-seat]')).toHaveLength(3);
  expect(scene.querySelectorAll('.vacant-seat')).toHaveLength(2);
  expect(scene.querySelector('[data-seat="0-2"]')).toBe(scene.querySelector('.occupied-seat'));
  expect(scene.querySelector('.desk-g')).toBeTruthy();
  expect(scene.querySelector('.wall-board, [data-sact], [data-act]')).toBeNull();
  expect(scene.querySelector('.occupied-seat title')?.textContent).toBe('阿依古丽·艾合买提');
  expect(scene.querySelector('.occupied-seat .lbl')?.textContent).toBe('阿依古…');
});
it('centers single desks within the same group as a neighboring double in both viewpoints', () => {
  const seating = { rows: 2, desks: [1, 2], deskRows: { 1: [2, 1] }, side: { l: 1, r: 0 } };
  for (const view of ['student', 'teacher'] as const) {
    renderPresentation(root, { ...base, view, seating, students: [{ id: 'a', name: '林林', seat: 'L0' }] });
    const scene = root.querySelector('.room-plan')!;
    // At different depths the same desk spans a different number of pixels.
    // Normalize its front edge by the visible width of one seat at that depth.
    const center = Number(scene.getAttribute('viewBox')!.split(' ')[2]) / 2;
    const x = (key: string) => {
      const top = scene.querySelector('[data-seat="' + key + '"] .ink-desk-top')!;
      const [a, b] = top.getAttribute('points')!.trim().split(/\s+/).map(point => Number(point.split(',')[0]));
      return ((a + b) / 2 - center) / Math.abs(b - a);
    };
    expect(x('0-0')).toBeCloseTo((x('1-0') + x('1-1')) / 2);
    expect(x('1-2')).toBeCloseTo((x('0-1') + x('0-2')) / 2);
    expect(scene.querySelector('[data-seat="L0"] title')?.textContent).toBe('林林');
  }
});
it('updates the active projected board on edits, opening the panels, clearing text and switching back to a topic', () => {
  const snapshot = { ...base, view: 'student' as const, students: [{ id: 'a', name: '同学', seat: '0-0' }] };
  const chalkboard = { left: '甲<g>', right: '乙', screen: '互动问题', open: false };
  renderPresentation(root, snapshot);
  const sceneText = () => root.querySelector('.room-plan')!.textContent;
  expect(sceneText()).toContain(base.title);
  renderPresentation(root, { ...snapshot, chalkboard });
  expect(sceneText()).toContain(chalkboard.left);
  expect(sceneText()).toContain(chalkboard.right);
  renderPresentation(root, { ...snapshot, chalkboard: { ...chalkboard, open: true, screen: '新问题' } });
  expect(sceneText()).toContain('新问题');
  expect(root.querySelector('.room-plan [data-act], .room-plan [data-sact]')).toBeNull();
  renderPresentation(root, { ...snapshot, chalkboard: { ...chalkboard, left: '', screen: '' } });
  expect(sceneText()).not.toContain(chalkboard.left);
  renderPresentation(root, snapshot);
  expect(sceneText()).toContain(base.title);
  expect(sceneText()).not.toContain(chalkboard.right);
});
it('keeps the front wall behind the lectern camera while the public header still carries the lesson', () => {
  const snapshot = { ...base, students: [{ id: 'a', name: '林林', seat: '0-0' }],
    chalkboard: { left: '分式方程', right: '记得验根', screen: '例题', open: true } };
  renderPresentation(root, snapshot);
  expect(root.querySelector('.room-plan .cm-board-assembly')).toBeNull();
  expect(root.querySelector('.chalkboard')?.textContent).toContain('分式方程记得验根例题');
  renderPresentation(root, { ...snapshot, chalkboard: { ...snapshot.chalkboard, open: false } });
  expect(root.querySelector('.chalkboard')?.textContent).not.toContain('例题');
  renderPresentation(root, { ...snapshot, view: 'student' });
  expect(root.querySelector('.room-plan .cm-board-assembly')).toBeTruthy();
  expect(root.querySelector('.chalkboard')?.textContent).not.toContain('分式方程');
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
