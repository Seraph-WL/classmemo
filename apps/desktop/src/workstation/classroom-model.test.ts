import { describe, it, expect, vi } from 'vitest';
import { characterSvg, entitiesToWorkbench, workbenchToEntities, publicClassBoard, resolveCharacterLook,
  sanitizeClassroomSnapshot, type DesktopBridge, type Entity } from '@classmemo/shared';
import { classBoardFacts } from './class-board';
import { readInkBoard } from './ink-class-actions';
import { birthdayDialog } from './classroom-dialogs';
import { savePraise, undoPraise, subjectPraiseContext, studentCharacterLook, birthdayDocument, birthdayPrompt, DraftRefinement } from './classroom-model';

function fixture() {
  const student = { id: 's', name: '小舟', note: 'PRIVATE', familyNote: 'FAMILY' };
  const first = { id: 'c', name: '一班', students: [student] };
  const current = { ...first, id: 'b', name: '二班' };
  let id = 0;
  return {
    S: { classes: [first, current], settings: { cur: 'b', classroom: { pointByDefault: false } }, points: [{ id: 'original', sid: 's', d: 1 }], records: [] as any[] },
    uid: () => 'entry' + ++id, todayStr: () => '2026-11-29', curCls: () => current, clsOfStu: () => first,
    studentsOf: (id:string) => (id === current.id ? current : first).students,
    latestExam: () => undefined, hwOf: () => [], lessonsOn: () => [], isHr: () => false,
    PB: { last: 'original' }, save: vi.fn(),
  };
}
describe('teacher classroom actions', () => {
  it('saves an observation in the class being taught without awarding or displaying anything', () => {
    const u = fixture();
    const r = savePraise(u, 's', ' 提出问题 ', ' PRIVATE detail ', false);
    expect(r).toEqual({ id: 'entry1', cid: 'b', sid: 's', type: '表扬', text: '提出问题：PRIVATE detail', reason: '提出问题', detail: 'PRIVATE detail', date: '2026-11-29', source: 'classmemo-praise' });
    expect(u.S.points).toHaveLength(1);
    expect(u.save).toHaveBeenCalledTimes(1);
    expect(u.S.records).toEqual([r]);
    const facts = classBoardFacts(u, u.curCls(), u.todayStr());
    expect(facts.className).toBe('二班');
    expect(facts.honorees).toEqual([{name:'小舟'}]);
    expect(r.reason).toBe('提出问题');
    const board = publicClassBoard(facts, {theme:'ink', scenes:['honors','month'], hideScores:true, showDuty:false, deadline:0});
    expect(board.honors).toEqual([{name:'小舟'}]);
    expect(JSON.stringify(board)).not.toMatch(/PRIVATE|FAMILY|提出问题|detail|familyNote/);
  });
  it('reads only the current class’s explicitly saved board, including intentionally empty fields', () => {
    const u = fixture(), cls = u.curCls();
    Object.assign(cls, { screen: { title: 'PRIVATE', calendar: 'PRIVATE' }, notes: 'PRIVATE' });
    Object.assign(u.S.classes[0], { cmChalkboard: { left: 'PRIVATE', right: '', screen: '', open: true } });
    expect(readInkBoard(cls)).toEqual({left:'',right:'',screen:'',open:false});
    Object.assign(cls, { cmChalkboard: { left: '', right: '今\0天', screen: '例题', open: true, notes: 'PRIVATE' } });
    const snapshot = sanitizeClassroomSnapshot({kind:'classroom',view:'teacher',className:cls.name,title:'板书',chalkboard:readInkBoard(cls)});
    expect(snapshot.chalkboard).toEqual({ left: '', right: '今天', screen: '例题', open: true });
    expect(JSON.stringify(snapshot)).not.toContain('PRIVATE');
  });
  it('shares the current day only when the teacher selects their homeroom roster', () => {
    const u = { ...fixture(), isHr: (cid: string): boolean => cid === 'b',
      dutyOn: vi.fn(() => [{ id: 's', name: '小舟', note: 'PRIVATE' }]) };
    const facts = () => classBoardFacts(u, u.curCls(), u.todayStr());
    const day = (showDuty:boolean) => publicClassBoard(facts(), {theme:'chalk',scenes:['day'],hideScores:true,showDuty,deadline:0});
    expect(day(false).day?.duty).toEqual([]);
    expect(day(true)).toMatchObject({ date:'2026-11-29', day:{duty:['小舟']} });
    expect(JSON.stringify(day(true))).not.toContain('PRIVATE');
    expect(u.dutyOn).toHaveBeenCalledWith('b', '2026-11-29');
    u.dutyOn.mockClear();
    u.isHr = () => false;
    expect(day(true).day?.duty).toEqual([]);
    expect(u.dutyOn).not.toHaveBeenCalled();
  });
  it('keeps the shared look consistent across a crowded room, praise, birthday and print', () => {
    const u = fixture();
    // Two distinct 16 × 16 WebP images as produced by the role library importer.
    const frontImage = 'data:image/webp;base64,UklGRhwAAABXRUJQVlA4TA8AAAAvD8ADAAcQ/Y/+ByKi/wEA';
    const backImage = 'data:image/webp;base64,UklGRhwAAABXRUJQVlA4TA8AAAAvD8ADAAfQ/4j+ByKi/wEA';
    const custom = { id: 'custom-private', name: 'PRIVATE NAME', baseId: 'committee-monitor-F', accent: '#123456', frontImage, backImage };
    const student = { ...u.curCls().students[0], characterId: custom.id, role: 'PRIVATE' };
    const cls = u.curCls();
    cls.students = Array.from({ length: 200 }, (_, i) => ({ ...student, id: String(i) }));
    const teacher = { gender: 'M', subject: '数学', name: 'PRIVATE TEACHER' };
    Object.assign(u.S.settings, { teacher, characterLibrary: [custom] });
    const look = studentCharacterLook(u, student);
    for (const member of cls.students) expect(studentCharacterLook(u, member)).toEqual(look);
    const room = sanitizeClassroomSnapshot({kind:'classroom', view:'teacher', title:'座位', className:cls.name,
      looks: [resolveCharacterLook(teacher, 'teacher', []), look], teacherLookIndex:0,
      students:cls.students.map(member => ({...member,seat:'',lookIndex:1}))});
    const lookIndex = room.students![0].lookIndex!;
    expect(room.students!.every(s => s.lookIndex === lookIndex)).toBe(true);
    expect(room.looks).toHaveLength(2);
    expect(room.looks![lookIndex]).toEqual({ baseId: custom.baseId, accent: custom.accent, frontImage, backImage });
    expect(JSON.stringify(room).split(frontImage)).toHaveLength(2);
    expect(JSON.stringify(room).split(backImage)).toHaveLength(2);
    expect(room.looks![room.teacherLookIndex!].baseId).toBe('teacher-math-M');
    const record = savePraise(u, '0', '认真听讲', 'PRIVATE DETAIL', false);
    const card = { view:'teacher', title:'贺卡', className:cls.name, studentLook:look };
    const praise = sanitizeClassroomSnapshot({ ...card, kind:'praise', message:record.reason, detail:record.detail });
    const birthday = sanitizeClassroomSnapshot({ ...card, kind:'birthday', message:'生日快乐' });
    for (const snapshot of [room, praise, birthday]) expect(JSON.stringify(snapshot)).not.toMatch(/PRIVATE|FAMILY|custom-private/);
    for (const card of [praise, birthday]) expect(card.studentLook).toEqual({ baseId: custom.baseId, accent: custom.accent, frontImage });
    const html = birthdayDocument(student.name, '生日快乐', '0', look);
    expect(html).not.toContain(backImage);
    expect(html).not.toMatch(/PRIVATE|FAMILY|custom-private/);
    expect(html).toContain(characterSvg({ seed: '0', look: room.looks![lookIndex], pose: 'wave' }, 85));
    expect(html).toContain(frontImage);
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
  it('replaces the birthday preview when choosing a recipient and prints and exports their current card', () => {
    const u = fixture(), host = document.createElement('div');
    u.curCls().students.push({ ...u.curCls().students[0], id: 'second', name: '阿月' });
    Object.assign(u.curCls().students[1], { gender: 'F', role: '数学课代表' });
    const ui = { hideCard: vi.fn(), modal({ body, mount }: { body: string; mount(el: HTMLElement): void }) {
      host.innerHTML = body;
      mount(host);
    } };
    const printDocument = vi.fn(async () => ({ cancelled: false }));
    birthdayDialog({ ...u, UI: ui, stuNm: (s: {name: string}) => s.name }, { printDocument } as unknown as DesktopBridge);
    const recipient = host.querySelector('select')!;
    recipient.value = 'second';
    recipient.dispatchEvent(new Event('change'));
    const look = { baseId: 'representative-math-F' };
    const svg = document.createElement('template');
    svg.innerHTML = characterSvg({ seed: 'second', look, pose: 'wave' }, 76);
    expect(host.querySelector('.cm-portrait svg')!.isEqualNode(svg.content.firstElementChild)).toBe(true);
    const wish = host.querySelector('textarea')!;
    wish.value = '愿你继续探索！';
    wish.dispatchEvent(new Event('input'));
    expect(host.querySelector('.cm-birthday-preview p')!.textContent).toBe(wish.value);
    for (const format of ['pdf', 'print']) host.querySelector<HTMLButtonElement>(`[data-cm="${format}"]`)!.click();
    for (const format of ['pdf', 'print']) expect(printDocument).toHaveBeenCalledWith({
      html: birthdayDocument('阿月', wish.value, 'second', look), title: '阿月 · 生日祝福', format,
    });
    expect(printDocument).toHaveBeenCalledTimes(2);
    expect(host.querySelector('.cm-birthday-preview strong')!.textContent).toBe('阿月');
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
