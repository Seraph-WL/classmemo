import { describe, expect, it } from 'vitest';
import { currentTeachingPeriod, nextTeachingPeriod, teacherPeriods } from './teacher-agenda';

const first = { id: 'c1', name: '初二（3）班' };
const second = { id: 'c2', name: '初二（4）班' };
const base = { cid: first.id, room: '203', kind: '正课' };
const replacement = { act: 'set', cid: second.id, kind: '辅导', room: '301' };
const period = (name: string, start: string, end: string) => ({ name, start, end });
const schedule = (entries: object[]) => teacherPeriods({
  lessonsOn: () => entries,
  clsById: (id: string) => [first, second].find(c => c.id === id),
  CLASS_KINDS: ['正课', '辅导'],
  timeMin: (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3)),
}, '2026-12-02');

describe('teacher timetable', () => {
  it('keeps the replacement class and room when a subsequent whole-day closure cancels it', () => {
    const rows = schedule([{ pid: 'p1', p: period('第一节', '08:00', '08:45'), base, change: replacement,
      slot: null, off: { note: '运动会' }, changed: true, cancelled: true }]);
    expect(rows[0]).toMatchObject({ title: second.name, room: '301', changed: true, cancelled: true });
    expect(nextTeachingPeriod(rows, new Date(2026, 11, 2, 7, 59))).toBeUndefined();
  });

  it('hands off at the bell and keeps a linked staff duty out of teacher classroom shortcuts', () => {
    const rows = schedule([
      { pid: 'next', p: period('第二节', '09:00', '09:45'), slot: replacement },
      { pid: 'duty', p: period('值班', '08:45', '08:59'), slot: { ...base, kind: '值班', note: '楼道巡视' } },
      { pid: 'first', p: period('第一节', '08:00', '08:45'), slot: base },
    ]);
    expect(rows.map(p => p.id)).toEqual(['first', 'duty', 'next']);
    expect(rows[1]).toMatchObject({ title: '楼道巡视', classId: undefined });
    const recess = new Date(2026, 11, 2, 8, 45);
    expect(currentTeachingPeriod(rows, recess)).toBeUndefined();
    expect(nextTeachingPeriod(rows, recess)?.classId).toBe(second.id);
    expect(currentTeachingPeriod(rows, new Date(2026, 11, 2, 9, 0))?.classId).toBe(second.id);
  });
});
