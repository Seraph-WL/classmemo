import { describe, expect, it } from 'vitest';
import { classroomGradeSeats, installClassroomGrades } from './classroom-grades';
import type { Upstream } from './runtime';

const cls = { id: 'seven', students: ['a', 'b', 'c', 'd', 'e'].map(id => ({ id })) };
const exam = {
  id: 'first', name: '单元检测', parts: [{name: '基础'}, {name: '应用'}],
  scores: {
    a: { 基础: 0, 应用: 0 }, b: { 基础: 86 }, c: { 基础: null, 应用: null },
    d: { 基础: null }, e: {},
  },
};
const base = {
  S: { settings: { thr: { pass: 75 } } },
  exFull: () => 120,
  gradeRank: () => ({
    key: 'crank', n: 2, full: false,
    m: { a: { rank: 12, crank: 2, total: 0 }, b: { rank: 3, crank: 1, total: 86 } },
    prev: { m: { a: { crank: 7 }, b: { crank: 6 } } },
  }),
  prevExam: () => exam,
};

function seeScores(u: Upstream) {
  u.UI.page = 'class'; u.Cls.mode = 'grade';
  u.drawScene = () => {}; u.renderDock = () => {};
  u.UI.act['cm-grade-mode']({ dataset: { mode: 'score' } });
}

describe('classroom grade labels', () => {
  it('uses class rank, retains zeroes, and only compares complete results to the pass mark', () => {
    const score = classroomGradeSeats(base, cls, exam, 'score');
    expect(score.a).toMatchObject({ label: '0分', ratio: 0, passRatio: 0.75 });
    expect(score.a.trend).toBeUndefined();
    const ranks = classroomGradeSeats(base, cls, exam, 'rank');
    expect(ranks.a).toMatchObject({ label: '第2名', trend: '↑5' });
    expect(ranks.a.ratio).toBeUndefined();
    expect(ranks.a.description).not.toContain('及格线');
    expect(score.b.label).toBe('暂86分');
    expect(score.b.ratio).toBeUndefined();
    expect(score.b.trend).toBeUndefined();
    expect(ranks.b.label).toBe('暂第1名');
    expect([score.c.label, score.d.label, score.e.label]).toEqual(['缺考', '部分录入', '未录']);
  });

  it('flags a partial absence even if all the other scores are final', () => {
    const someAbsent = { ...exam, scores: { ...exam.scores, b: { 基础: 86, 应用: null } } };
    for (const mode of ['score', 'rank'] as const) {
      const result = classroomGradeSeats(base, cls, someAbsent, mode).b;
      expect(result.label).toBe('部分缺考');
      expect(result.description).toContain('已考合计86分');
      expect(result.description).toContain('班内第1名');
      expect(result.description).toContain('1项缺考');
      expect(result.ratio).toBeUndefined();
      expect(result.passRatio).toBeUndefined();
      expect(result.trend).toBeUndefined();
    }
  });

  it('checks all homeroom cells including partially entered parts of the teacher’s subject', () => {
    const allSubjects = { ...exam, ss: { a: { 历史: 1 }, b: { 历史: 1 }, c: { 历史: null } } };
    const u = { ...base, hrFull: () => 220, hrSubs: () => [{ name: '数学', own: true }, { name: '历史' }],
      gradeRank: () => ({ key: 'rank', full: true, n: 2, m: { a: { total: 1, rank: 2 }, b: { total: 87, rank: 1 } } }) };
    const score = classroomGradeSeats(u, cls, allSubjects, 'score');
    expect(score.a).toMatchObject({ label: '1分', ratio: 1 / 220 });
    expect(score.b).toMatchObject({ label: '暂87分' });
    expect([score.c.label, score.d.label, score.e.label]).toEqual(['缺考', '部分录入', '未录']);
    // A homeroom-only exam records its scores in ss, including an explicit absence.
    const single = { ...u, hrSubs: () => [{ name: '历史' }], gradeRank: () => ({ key: 'rank', full: true, n: 2,
      m: { a: { total: 1, rank: 1 }, b: { total: 1, rank: 1 } } }) };
    const ranks = classroomGradeSeats(single, cls, allSubjects, 'rank');
    expect([ranks.a.label, ranks.b.label, ranks.c.label, ranks.d.label]).toEqual(['第1名', '第1名', '缺考', '未录']);
  });

  it('defaults to dated observations, without scoring students who have no observation', () => {
    const observation = { cid: 'seven', sid: 'a', source: 'classmemo-praise', reason: '协助同伴', detail: '老师私密补充', date: '2026-12-01' };
    const u = { ...base, S: { ...base.S, records: [observation, {...observation, sid: 'b', date: '2026-10-01'},
      {...observation, sid: 'c', cid: 'another'}, {...observation, sid: 'd', source: 'other'}] },
      UI: { act: {} }, Cls: {}, todayStr: () => '2026-12-02' } as Upstream;
    const dispose = installClassroomGrades(u);
    expect(u.UI.cmGradeSeats(cls)).toEqual({ a: { label: '协助同伴', description: '2026-12-01 · 课堂表现 · 协助同伴' } });
    expect(u.UI.cmGradeDock(cls)).toContain('近 30 天');
    expect(u.UI.cmGradeDock(cls)).not.toContain('及格线');
    dispose();
  });

  it('can open a scheduled exam before any scores have been entered', () => {
    const u: Upstream = { ...base, UI: { act: {} }, Cls: {}, gradeExams: () => [exam], curGradeExam: () => null,
      gradeRank: () => ({ n: 0, full: false, m: {}, key: 'crank' }) };
    const dispose = installClassroomGrades(u);
    seeScores(u);
    expect(u.UI.cmGradeDock(cls)).toContain('及格线 90 分');
    expect(u.Cls.exam).toBe(exam.id);
    expect(u.UI.cmGradeSeats(cls).e.label).toBe('未录');
    dispose();
    expect(u.UI.cmGradeDock).toBeUndefined();
  });

  it('opens the latest recorded homeroom subject exam before a later scheduled exam', () => {
    const history = { ...exam, id: 'history' };
    const biology = { ...exam, id: 'biology' };
    const next = { ...exam, id: 'scheduled' };
    const u: Upstream = { ...base, UI: { act: {} }, Cls: {}, gradeExams: () => [history, biology, next],
      curGradeExam: () => null, hrFull: () => 100, hrSubs: () => [{ name: '历史' }],
      gradeRank: (_cls: unknown, selected: typeof exam) => ({ n: selected === next ? 0 : 1, full: true, m: {}, key: 'rank' }) };
    const dispose = installClassroomGrades(u);
    seeScores(u);
    expect(u.UI.cmGradeDock(cls)).toContain('<option value="biology" selected>');
    expect(u.Cls.exam).toBe('biology');
    dispose();
  });

  it('can select an exam in an empty class and offers entry when the class has no exams', () => {
    const empty = { id: 'empty', students: [] };
    const u: Upstream = { ...base, UI: { act: {} }, Cls: {}, gradeExams: () => [exam], curGradeExam: () => exam,
      gradeRank: () => ({ n: 0, full: false, m: {}, key: 'crank' }) };
    const dispose = installClassroomGrades(u);
    seeScores(u);
    expect(u.UI.cmGradeSeats(empty)).toEqual({});
    expect(u.UI.cmGradeDock(empty)).toContain('<option value="first" selected>');
    u.curGradeExam = () => null;
    u.gradeExams = () => [];
    u.gradeRank = () => { throw new Error('no exam to rank'); };
    expect(u.UI.cmGradeSeats(empty)).toBeNull();
    expect(u.UI.cmGradeDock(empty)).toContain('去录入成绩');
    dispose();
  });
});
