import { describe, expect, it } from 'vitest';
import { sanitizeClassroomSnapshot as project, samePresentationContent } from './classroom';

const base = { kind: 'classroom', className: '三年一班', title: '一起上课', view: 'student' };

describe('public classroom snapshot', () => {
  it('copies only public roster fields and preserves markup as literal text', () => {
    const student = { id: 'a', name: '<b>小林</b>', seat: 'L0', note: 'private' };
    const input = { ...base, students: [student], notes: ['private'], studentName: 'wrong card' };
    expect(project(input)).toEqual({ ...base, students: [{ id: 'a', name: '<b>小林</b>', seat: 'L0' }] });
    expect(project(input).students![0]).not.toBe(student);
  });
  it('minimizes every display mode and clears blank content', () => {
    const input = { ...base, students: [{ id: 'x', name: 'private', seat: '0-0' }], message: '祝福', secondsRemaining: 60, studentName: '乐乐', studentSeed: 'x', celebrating: true };
    for (const kind of ['praise', 'birthday']) expect(project({ ...input, kind })).toEqual({ ...base, kind, message: '祝福', studentName: '乐乐', studentSeed: 'x', celebrating: true });
    expect(project({ ...input, kind: 'timer' })).toEqual({ ...base, kind: 'timer', message: '祝福', secondsRemaining: 60 });
    expect(project({ ...input, kind: 'blank' })).toEqual({ kind: 'blank', className: '', title: '', view: 'student' });
  });
  it('publishes only the appearance of each visible person, once per referenced look', () => {
    const look = { baseId: 'committee-monitor-F', accent: '#123456' };
    const teacher = { baseId: 'teacher-math-M' };
    const privateFields = { name: 'PRIVATE', role: 'PRIVATE', notes: ['PRIVATE'], attachmentId: 'PRIVATE' };
    const looks = [{ ...look, accent: '#333333' }, { ...look, ...privateFields }, { ...teacher, ...privateFields }];
    const students = Array.from({ length: 200 }, (_, i) => ({ id: String(i), name: '同学', seat: '', lookIndex: 1, role: 'PRIVATE' }));
    const result = project({ ...base, looks, teacherLookIndex: 2, students, characterLibrary: looks });
    expect(result.looks).toEqual([teacher, look]);
    expect(result.teacherLookIndex).toBe(0);
    expect(result.students?.every(s => s.lookIndex === 1)).toBe(true);
    expect(JSON.stringify(result)).not.toContain('PRIVATE');
    expect(project(result)).toEqual(result);
    const card = project({ ...base, kind: 'birthday', studentLook: { ...look, ...privateFields }, looks, students });
    expect(card).toEqual({ ...base, kind: 'birthday', studentLook: look });
    const timer = project({ ...base, kind: 'timer', studentLook: look, looks, students });
    expect(timer).toEqual({ ...base, kind: 'timer' });
  });
  it('drops dangling or external appearances and bounds the room table', () => {
    const student = { id: '1', name: '同学', seat: '' };
    const looks = [{ baseId: 'https://example.com/private.svg', frontImage: 'https://example.com/private.svg' }];
    for (const lookIndex of [0, -1, '0', 1, Infinity])
      expect(project({ ...base, looks, students: [{ ...student, lookIndex }] })).toEqual({ ...base, students: [student] });
    const card = project({ ...base, kind: 'praise', studentLook: { baseId: 'committee-monitor-F', frontImage: 'https://example.com/portrait' } });
    expect(JSON.stringify(card)).not.toContain('example.com');
    expect(() => project({ ...base, looks: Array(202) })).toThrow();
  });
  it('allows only bounded scene spacing and an artwork choice, and only for the classroom scene', () => {
    const scenery = { sideSpace: 2480, teacherIcon: 'swoop', teacherName: 'PRIVATE', duties: ['PRIVATE'] };
    expect(project({ ...base, scenery }).scenery).toEqual({ sideSpace: 2480, teacherIcon: 'swoop' });
    expect(project({ ...base, scenery, kind: 'timer' }).scenery).toBeUndefined();
    expect(() => project({ ...base, scenery: { ...scenery, sideSpace: -10 } })).toThrow();
    expect(() => project({ ...base, scenery: { ...scenery, teacherIcon: 'name' } })).toThrow();
  });
  it('projects editable chalkboard text and slide position only to the classroom', () => {
    const nativeScreen = { calendar: 'PRIVATE', notes: 'PRIVATE' };
    const input = { ...base, screen: nativeScreen, chalkboard: { left: '学\0习', right: '<例题>', screen: '逐行\n' + '文'.repeat(400), open: false, notes: 'PRIVATE' } };
    const result = project(input);
    expect(result.chalkboard).toEqual({ left: '学习', right: '<例题>', screen: input.chalkboard.screen.slice(0, 160), open: false });
    expect(JSON.stringify(result)).not.toContain('PRIVATE');
    expect(project(result)).toEqual(result);
    const long = '字'.repeat(79) + '🌱续';
    expect(project({ ...base, chalkboard: { ...input.chalkboard, left: long, right: long } }).chalkboard).toMatchObject({
      left: '字'.repeat(79) + '🌱', right: '字'.repeat(79) + '🌱',
    });
    expect(project({ ...base, screen: nativeScreen }).chalkboard).toBeUndefined();
    for (const kind of ['praise', 'birthday', 'slide', 'timer', 'blank']) {
      expect(project({ ...input, kind }).chalkboard).toBeUndefined();
    }
    for (const invalid of [{ ...input.chalkboard, open: 'true' }, { ...input.chalkboard, screen: nativeScreen }]) {
      expect(() => project({ ...base, chalkboard: invalid })).toThrow();
    }
    expect(samePresentationContent(result, project(result))).toBe(true);
    for (const edit of [{ left: '' }, { right: '' }, { screen: '' }, { open: true }]) {
      expect(samePresentationContent(result, project({ ...result, chalkboard: { ...result.chalkboard, ...edit } }))).toBe(false);
    }
    expect(samePresentationContent(result, project(base))).toBe(false);
  });
  it('permits only a calendar date and unique duty IDs from the public classroom roster', () => {
    const students = [{ id: 'q', name: '乔', seat: '0-0' }];
    const duty = { date: '2026-11-30', ids: ['q'], week: { 2: ['PRIVATE'] }, family: 'PRIVATE' };
    expect(project({ ...base, students, duty }).duty).toEqual({ date: duty.date, ids: ['q'] });
    expect(project({ ...base, students, duty, kind: 'praise' }).duty).toBeUndefined();
    for (const invalid of [{ ...duty, date: '2026-02-30' }, { ...duty, ids: ['other'] }, { ...duty, ids: ['q','q'] }]) {
      expect(() => project({ ...base, students, duty: invalid })).toThrow();
    }
  });
  it('rejects malformed inputs and oversized rosters before copying them', () => {
    for (const value of [null, [], { ...base, kind: 'student-record' }, { ...base, view: 'private' }, { ...base, className: {} }, { ...base, students: [null] }, { ...base, students: Array(201).fill({ id: 'a', name: '林', seat: '' }) }]) {
      expect(() => project(value)).toThrow();
    }
  });
  it('bounds display text and removes hidden control characters without losing line breaks', () => {
    const result = project({ ...base, kind: 'birthday', message: '上\0课\u202e\n' + '文'.repeat(2000), title: '字'.repeat(300) });
    expect(result.title).toHaveLength(120);
    expect(result.message).toHaveLength(1200);
    expect(result.message).toMatch(/^上课\n/);
  });
  it('uses only finite numeric timer values with an integer range of 0 to 24 hours', () => {
    const timer = (secondsRemaining: unknown) => project({ ...base, kind: 'timer', secondsRemaining });
    expect(timer(25.9).secondsRemaining).toBe(25);
    expect(timer(-20).secondsRemaining).toBe(0);
    expect(timer(999999).secondsRemaining).toBe(86400);
    expect(() => timer(Infinity)).toThrow();
    expect(() => timer('5')).toThrow();
  });
});
