import { describe, expect, it } from 'vitest';
import type { Entity, LessonData } from '@classmemo/shared';
import { gradingColumns } from './exam-workflow';
import { lessonAgenda, markLinkedPlans, matchesPeriod } from './lesson-links';
import { preferences, workflows } from './workflow-nav';

describe('lesson slots', () => {
  const slot = {
    id: 'p2',
    start: '09:00',
    end: '09:45',
    classId: 'a',
    title: '三班',
    period: '第二节',
    room: '',
    kind: '正课',
    cancelled: false,
    changed: false,
  };
  it('matches an explicit period and class without claiming manually scheduled lessons', () => {
    expect(matchesPeriod({ classId: 'a', periodId: 'p2' }, slot)).toBe(true);
    expect(matchesPeriod({ classId: 'b', periodId: 'p2' }, slot)).toBe(false);
    expect(matchesPeriod({ classId: 'a' }, slot)).toBe(false);
    expect(matchesPeriod({ classId: 'a', periodId: 'p3' }, slot)).toBe(false);
  });
  it('merges prepared and open slots chronologically without duplicates or cancelled periods', () => {
    const lesson = {
      id: 'l',
      data: { classId: 'a', startTime: '08:00', periodId: 'p1' },
    } as Entity<LessonData>;
    const rows = lessonAgenda(
      [lesson],
      [slot, { ...slot, id: 'p1' }, { ...slot, id: 'p3', cancelled: true }],
    );
    expect(rows.map((r) => r.start)).toEqual(['08:00', '09:00']);
  });
  it('never undoes a manual completion or updates other classes, topics or later plans', () => {
    const plan = { status: 'planned', cid: 'a', unitId: 'u', date: '2026-12-02' };
    const rows = [
      plan,
      { ...plan, date: '2026-12-04' },
      { ...plan, status: 'completed' },
      { ...plan, cid: 'b' },
      { ...plan, unitId: 'z' },
    ];
    markLinkedPlans(rows, 'a', 'u', '2026-12-03');
    expect(rows.map((r) => r.status)).toEqual(['completed', 'planned', 'completed', 'planned', 'planned']);
    markLinkedPlans(rows, 'a', 'u', '2026-12-01');
    expect(rows.map((r) => r.status)).toEqual(['planned', 'planned', 'completed', 'planned', 'planned']);
    markLinkedPlans(rows, 'a', 'u', '2026-12-05');
    markLinkedPlans(rows, 'a', 'u');
    expect(rows[1].status).toBe('planned');
    expect(rows[2].status).toBe('completed');
  });
});

describe('existing exam guard', () => {
  const sections = [
    { t: '选择题', score: 30, items: [{ i: 0 }, { i: 1 }] },
    { t: '解答题', score: 70, items: [{ i: 2 }] },
  ];
  it('keeps the single total field and maps named sections independently of their order', () => {
    expect(gradingColumns([{ name: '卷面', full: 100 }], sections)).toEqual([
      { name: '卷面', items: [{ i: 0 }, { i: 1 }, { i: 2 }] },
    ]);
    expect(
      gradingColumns(
        [
          { name: '解答题', full: 70 },
          { name: '选择题', full: 30 },
        ],
        sections,
      )?.[0].items,
    ).toEqual([{ i: 2 }]);
  });
  it('rejects mismatches even if the paper total is right', () => {
    expect(gradingColumns([{ name: '成绩', full: 120 }], sections)).toBeUndefined();
    expect(
      gradingColumns(
        [
          { name: '选择题', full: 40 },
          { name: '解答题', full: 60 },
        ],
        sections,
      ),
    ).toBeUndefined();
    expect(
      gradingColumns(
        [
          { name: '选择题', full: 30 },
          { name: '选择题', full: 30 },
        ],
        sections,
      ),
    ).toBeUndefined();
  });
});

it('gives each teaching or settings destination a single parent', () => {
  expect(preferences).toHaveLength(6);
  for (const list of [preferences, workflows]) {
    const ids = list.flatMap(([, children]) => children.map(([id]) => id));
    expect(new Set(ids).size).toEqual(ids.length);
  }
});
