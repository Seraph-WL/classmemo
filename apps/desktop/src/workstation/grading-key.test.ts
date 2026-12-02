import { describe, expect, it, vi } from 'vitest';
import { installGradingKey, matchGradingStudent } from './grading-key';
import type { Upstream } from './runtime';

function fixture(ids: string[]) {
  const items = ids.map(id => ({ id, type: 'answer', stem: id, opts: [], ans: '参考', score: 10 }));
  const paper = { id: 'initial', items, title: '测试', cids: ['c'], pub: {} };
  const u: Upstream = {
    UI: { chg: {}, toast: vi.fn() }, QM: { unk: [], imgs: [] },
    S: { papers: [paper], marks: [], exams: [] },
    normPaper: (p: Upstream) => ({ ...p, id: 'copy' }),
    sortItems: vi.fn(),
    ensureMark(pid: string, cid: string) {
      const mark = { pid, cid, rows: {} };
      u.S.marks.push(mark);
      return mark;
    },
  };
  installGradingKey(u);
  const copy = (newItems: typeof items) =>
    u.UI.cmSaveEditedKey(paper, paper.title, newItems, paper.cids, { dataset: { cmKeyCopy: paper.id } });
  return { u, items, paper, copy };
}

describe('graded answer key identity', () => {
  it('moves confirmed scores by unique local item ID and treats ambiguous occurrences as ungraded', () => {
    const { u, items, copy } = fixture(['shared', 'b', 'shared', 'c']);
    const row = { a: ['a1', 'b', 'a2', 'c'], g: [1, 0, 3, 5], src: 'ai', rv: true, note: '第 1 题需复习' };
    u.ensureMark('initial', 'c').rows.s = row;
    copy([items[3], items[0], items[1], { ...items[2], id: 'new' }]);
    const migrated = u.S.marks.find((m: Upstream) => m.pid === 'copy').rows.s;
    expect(migrated.a).toEqual(['c', '', 'b', '']);
    expect(migrated.g).toEqual([5, null, 0, null]);
    expect(migrated.rv).toBeUndefined();
    expect(row.g).toEqual([1, 0, 3, 5]);
  });

  it('edits an ungraded key directly and protects an exam linked from the scorebook', () => {
    const fresh = fixture(['a', 'b']);
    expect(fresh.copy([fresh.items[1]])).toBe(fresh.paper);
    expect(fresh.u.S.papers).toHaveLength(1);

    const linked = fixture(['a', 'b']);
    linked.u.S.exams.push({ paper: 'initial', scores: { student: { sum: 8 } } });
    expect(linked.copy([linked.items[1]]).id).toBe('copy');
    expect(linked.paper.items).toHaveLength(2);
    expect(linked.u.S.exams[0].scores.student.sum).toBe(8);
  });

  it('keeps pending unassigned responses on the original rubric', () => {
    const { u, items, copy, paper } = fixture(['a', 'b']);
    u.QM.unk.push({ manualPick: 'student' });
    expect(copy([items[1]])).toBeNull();
    expect(paper.items).toHaveLength(2);
    expect(u.QM.unk[0].manualPick).toBe('student');
    expect(u.UI.toast).toHaveBeenCalled();
  });
});

describe('in-class answer ownership', () => {
  const cls = { students:[{id:'a',name:'陈宇',no:'1'},{id:'b',name:'陈宇',no:'11'},{id:'c',name:'陈宇宁',no:'211'}] };
  it('uses exact identifiers and checks both when the answer sheet supplies both', () => {
    expect(matchGradingStudent(cls,'1','?')?.id).toBe('a');
    expect(matchGradingStudent(cls,'11','陈宇')?.id).toBe('b');
    expect(matchGradingStudent(cls,'1','陈宇宁')).toBeNull();
    expect(matchGradingStudent({students:[cls.students[2]]},'11','')).toBeNull();
    expect(matchGradingStudent(cls,'','宇宁')).toBeNull();
    expect(matchGradingStudent(cls,'','陈宇')).toBeNull();
    expect(matchGradingStudent(cls,'','陈宇宁')?.id).toBe('c');
    expect(matchGradingStudent(null,'1','陈宇')).toBeNull();
  });
});
