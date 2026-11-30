import { describe, it, expect, vi } from 'vitest';
import { entitiesToWorkbench, workbenchToEntities, type Entity } from '@classmemo/shared';
import { savePraise, undoPraise, subjectPraiseContext, roomSnapshot, praiseSnapshot, birthdayDocument, birthdayPrompt, DraftRefinement } from './classroom-model';

function fixture() {
  const student = { id: 's', name: '小舟', note: 'PRIVATE', familyNote: 'FAMILY' };
  const first = { id: 'c', name: '一班', students: [student] };
  const current = { ...first, id: 'b', name: '二班' };
  let id = 0;
  return {
    S: { classes: [first, current], settings: { cur: 'b', classroom: { pointByDefault: false } }, points: [{ id: 'original', sid: 's', d: 1 }], records: [] as any[] },
    uid: () => 'entry' + ++id, todayStr: () => '2026-11-29', curCls: () => current, clsOfStu: () => first,
    viewFlip: () => false, clsLayout: vi.fn(), seatMapOf: () => ({ of: { s: '1-3' } }), PB: { last: 'original' }, save: vi.fn(), presentClassroom: vi.fn(),
  };
}
describe('teacher classroom actions', () => {
  it('saves an observation in the class being taught without awarding or displaying anything', () => {
    const u = fixture();
    const r = savePraise(u, 's', ' 提出问题 ', ' PRIVATE detail ', false);
    expect(r).toEqual({ id: 'entry1', cid: 'b', sid: 's', type: '表扬', text: '提出问题：PRIVATE detail', reason: '提出问题', detail: 'PRIVATE detail', date: '2026-11-29', source: 'classmemo-praise' });
    expect(u.S.points).toHaveLength(1);
    expect(u.save).toHaveBeenCalledTimes(1);
    expect(u.presentClassroom).not.toHaveBeenCalled();
    expect(roomSnapshot(u)).toEqual({ kind:'classroom', className:'二班', view:'student', title:'我们的教室', students:[{ id:'s', name:'小舟', seat:'1-3' }] });
    const card = praiseSnapshot(u, r);
    expect(card.message).toBe('提出问题');
    expect(JSON.stringify(card)).not.toMatch(/PRIVATE|FAMILY/);
  });
  it('shares the current day only when the teacher selects their homeroom roster', () => {
    const u = { ...fixture(), isHr: (cid: string): boolean => cid === 'b',
      dutyOn: vi.fn(() => [{ id: 's', name: '小舟', note: 'PRIVATE' }]) };
    expect(roomSnapshot(u).duty).toBeUndefined();
    expect(u.dutyOn).not.toHaveBeenCalled();
    expect(roomSnapshot(u, '公开课题', true).duty).toEqual({ date: '2026-11-29', ids: ['s'] });
    expect(u.dutyOn).toHaveBeenCalledWith('b', '2026-11-29');
    u.isHr = () => false;
    expect(roomSnapshot(u, '公开课题', true).duty).toBeUndefined();
  });
  it('round-trips the native event and opt-in point, then removes only that pair by ID', async () => {
    const u = fixture();
    const r = savePraise(u, 's', '协助同伴', '', true);
    const other = savePraise(u, 's', '协助同伴', '', true);
    expect(u.PB.last).toBe('original');
    const rows = Array.from((await workbenchToEntities(u.S, {}, [])).values()) as Entity[];
    expect(rows.find(x => x.kind === 'event' && x.id === r.id)?.data).toMatchObject({ classId: 'b', studentId: 's', summary: '协助同伴' });
    Object.assign(u.S, entitiesToWorkbench({}, rows));
    expect(u.S.records).toContainEqual(r);
    expect(undoPraise(u, r.id)).toBe(true);
    expect(undoPraise(u, r.id)).toBe(false);
    expect(u.S.records).toEqual([other]);
    expect(u.S.points.map(x => x.id)).toEqual([other.pointId, 'original']);
    expect(u.save).toHaveBeenCalledTimes(3);
  });
  it('bounds explicit subject comments to recent factual observations for the selected class and student', () => {
    const u = fixture();
    const base = savePraise(u, 's', '主动举例', '解释了两个步骤', false);
    const relevant = Array.from({ length: 8 }, (_, i) => ({ ...base, text: i + ' ' + '长'.repeat(800) }));
    const others = [{ ...base, cid: 'c' }, { ...base, sid: 'other' }, { ...base, source: 'old' }];
    const context = subjectPraiseContext([...others, ...relevant], 's', 'b');
    expect(context).toContain('0 长');
    expect(context).toContain('5 长');
    expect(context).not.toMatch(/6 长|7 长|主动举例/);
    expect(context.length).toBeLessThan(1650);
    const unicode = subjectPraiseContext([{ ...base, text: '长'.repeat(239) + '🌱' }], 's', 'b');
    expect(unicode).not.toMatch(/[\ud800-\udbff]/);
    expect(subjectPraiseContext(others, 's', 'b')).toBe('');
  });
  it('escapes all editable export content and masks the name inside the edited AI draft', () => {
    const html = birthdayDocument('同学<script>', '祝福 <img src=x> & 快乐', 's');
    expect(html).toContain('同学&lt;script&gt;');
    expect(html).toContain('&lt;img src=x&gt; &amp; 快乐');
    expect(html).not.toContain('<img');
    const u = { S: { settings: { ai: { mask: true } } }, Mask: { apply: () => '【学生07】，快乐！' } };
    expect(birthdayPrompt(u, '小舟，快乐！')[1].content).toBe('同学，快乐！');
    u.S.settings.ai.mask = false;
    expect(birthdayPrompt(u, '小舟，快乐！')[1].content).toBe('小舟，快乐！');
  });
  it('discards late model replies after cancellation or intervening edits, and preserves a failed draft', async () => {
    const job = new DraftRefinement();
    let draft = 'original', resolve!: (text: string) => void;
    const call = (signal: AbortSignal) => new Promise<string>(r => { resolve = r; expect(signal.aborted).toBe(false); });
    const run = () => job.run(() => draft, value => { draft = value; }, call);
    const first = run(); job.cancel(); resolve('late'); await first;
    expect(draft).toBe('original');
    const second = run(); draft = 'edited'; resolve('stale'); await second;
    expect(draft).toBe('edited');
    await expect(job.run(() => draft, value => { draft = value; }, async () => { throw Error('provider'); })).rejects.toThrow('provider');
    expect(draft).toBe('edited');
  });
});
