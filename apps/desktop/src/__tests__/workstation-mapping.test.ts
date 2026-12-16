// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { Attachment, DesktopBridge, Entity, WorkbenchState } from '@classmemo/shared';
import { workbenchToEntities, WORKBENCH_NAMESPACE, MARK_COLLECTION } from '@classmemo/shared';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { WorkerClient } from '../../electron/worker-client';

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
const entity = (id: string, kind: Entity['kind'], data: Record<string, unknown>, revision = 1): Entity =>
  ({ id, kind, data, revision, updatedAt: '2026-11-29T10:00:00.000Z', deletedAt: null });

/** In-memory implementation of the external RPC boundary, including atomic revisions. */
class Database {
  rows = new Map<string, Entity>();
  images = new Map<string, string>();
  batches: { method: string; params: Record<string, any> }[][] = [];
  listRequests: Record<string, unknown>[] = [];
  failNext = false;
  pauseNext?: Promise<void>;
  imported = 0;
  bridge: DesktopBridge = {
    platform: 'test', subscribe: () => () => {}, pickFiles: async () => [],
    openExternal: async () => {}, exportPaper: async () => ({ cancelled: false }),
    attachmentUrl: id => `classmemo://attachment/${id}`,
    importImage: async (dataUrl: string, name?: string): Promise<Attachment> => {
      const id = `image-${++this.imported}`;
      this.images.set(id, dataUrl);
      return { id, name: name || 'image.png', mimeType: 'image/png', size: 3, sha256: id, createdAt: '2026-11-29' };
    },
    readAttachmentDataUrl: async (id: string) => {
      if (!this.images.has(id)) throw new Error('Missing image');
      return this.images.get(id)!;
    },
    printDocument: async () => ({ cancelled: false }),
    request: async <T,>(method: string, params: Record<string, any> = {}): Promise<T> => {
      if (method === 'entity.list') {
        this.listRequests.push(clone(params));
        const rows = [...this.rows.values()].filter(e => (!params.kind || e.kind === params.kind) && (params.includeDeleted || !e.deletedAt));
        const offset = params.offset || 0;
        return clone({ items: rows.slice(offset, offset + Math.min(params.limit || 100, 500)), total: rows.length }) as T;
      }
      if (method === 'entity.get') return clone(this.rows.get(params.id) || null) as T;
      if (method !== 'entity.batch') throw new Error(`Unexpected RPC: ${method}`);
      this.batches.push(clone(params.operations));
      const pause = this.pauseNext; this.pauseNext = undefined;
      if (pause) await pause;
      if (this.failNext) { this.failNext = false; throw new Error('Disk unavailable'); }
      const next = new Map([...this.rows].map(([id, value]) => [id, clone(value)]));
      const results: Entity[] = [];
      for (const operation of params.operations) {
        const p = operation.params, old = next.get(p.id);
        if (p.expectedRevision === undefined) throw new Error('Missing expectedRevision');
        if (p.expectedRevision !== (old?.revision || 0)) throw new Error('Revision conflict');
        if (operation.method === 'entity.put' && old?.deletedAt) throw new Error('Restore before editing');
        if (old && p.kind && old.kind !== p.kind) throw new Error('Entity kind cannot change');
        const row = operation.method === 'entity.put'
          ? entity(p.id, p.kind, clone(p.data), (old?.revision || 0) + 1)
          : { ...old!, revision: old!.revision + 1, deletedAt: operation.method === 'entity.delete' ? '2026-11-29T11:00:00.000Z' : null };
        next.set(row.id, row); results.push(row);
      }
      this.rows = next;
      return clone({ results }) as T;
    },
  };
  add(...rows: Entity[]) { rows.forEach(row => this.rows.set(row.id, clone(row))); }
  active(kind?: Entity['kind']) { return [...this.rows.values()].filter(e => !e.deletedAt && (!kind || e.kind === kind)); }
}

function defaults(): WorkbenchState {
  return { v: 1, demo: false, settings: { teacher: { name: '老师', subject: '数学' }, onboarded: false, ai: { mask: true, temp: 0.7 } },
    classes: [], tt: {}, changes: [], units: [], prog: {}, hw: [], exams: [], points: [], todos: [], chats: [], attendance: {}, records: [], ctt: {}, duty: {}, qb: [], papers: [], marks: [], qimg: {} };
}
function completeState(): WorkbenchState {
  const s = defaults();
  s.settings.onboarded = true;
  s.settings.view = 'teacher';
  s.classes = [{ id: 'c1', name: '七年级一班', color: 2, room: '301', layout: { per: 2, groups: 3, rows: 4, auto: false, order: 'row', side: { l: 1, r: 0 } },
    seats: { s1: 'L0' }, students: [{ id: 's1', name: '小林', no: '07', gender: 'F', tags: ['课代表'], comments: ['进步了'], note: '保留档案', family: { type: '双亲家庭', address: '东街' } }] }];
  s.qb = [{ id: 'q1', sub: '数学', type: 'judge', stem: '两条平行线相交。', opts: [], ans: '错', ana: '永不相交', kp: ['平行线'], diff: 1, score: 2, img: '', src: '自编', ct: 12, custom: { retained: true } }];
  s.papers = [{ id: 'p1', title: '周测', kind: 'quiz', sub: '数学', cids: ['c1'], date: '2026-11-29', note: '独立完成', items: [{ ...s.qb[0], id: 'item1', qid: 'q1', score: 3 }], key: true, pub: { exam: 'exam1', hw: {} }, ct: 20, ut: 21 }];
  s.exams = [{ id: 'exam1', name: '期中', date: '2026-11-20', type: '期中', cids: ['c1'], parts: [{ name: '选择', full: 40 }, { name: '解答', full: 60 }], scores: { s1: { 选择: 35, 解答: 50 }, absent: { 选择: null, 解答: null } }, subs: [{ name: '语文', full: 100 }], ss: { s1: { 语文: 88 } }, paper: 'p1' }];
  s.records = [{ id: 'ob1', sid: 's1', type: '表扬', text: '主动讲题', date: '2026-11-28', custom: '观察原字段' }];
  s.todos = [{ id: 'todo1', text: '回访家长', done: false, cid: 'c1', sid: 's1', due: '2026-11-30' }];
  s.attendance = { '2026-11-29': { s1: 'late' } };
  s.lessons = [{ id: 'lesson1', title: '几何', cid: 'c1', date: '2026-11-30', start: '08:00', end: '08:45', status: 'planned', extra: '课时字段' }];
  s.hw = [{ id: 'hw1', cid: 'c1', title: '练习册', date: '2026-11-29', due: '2026-11-30', st: { s1: 'ok' } }];
  s.points = [{ id: 'point1', cid: 'c1', sid: 's1', d: 2, r: '积极发言', t: 1234 }];
  s.tt = { '1|p1': { cid: 'c1', kind: '正课', room: '301' } };
  s.units = [{ id: 'u2', name: '第二单元' }, { id: 'u1', name: '第一单元' }];
  s.prog = { c1: { u1: '2026-11-29' } };
  s.chats = [{ id: 'chat1', title: '备课', msgs: [{ role: 'user', content: '讲解平行线' }] }];
  s.marks = [{ id: 'mark1', pid: 'p1', cid: 'c1', rows: { s1: { a: ['错'], g: [3], src: 'hand', at: 99 } } }];
  s.unknown = { 'a/b': { x: 1 }, 'a?b': { x: 2 } };
  s.customSequence = ['第二', '第一', '第二'];
  return s;
}

async function repository(db: Database) {
  // A missing implementation is an assertion failure during the first RED run.
  const module = await import('../workstation/repository').catch(() => null);
  expect(module, 'WorkstationRepository must implement the persistence boundary').not.toBeNull();
  return new module!.WorkstationRepository(db.bridge);
}

describe('workbench entity mapping', () => {
  it('preserves imported array order and uses the first prior match when IDs repeat', async () => {
    const extra = [{id: 'one'}, {id: 'one'}, null, {id: 'one'}, {id: ''}, {id: 7}];
    const todo = {id: 't', text: '家访', done: false};
    const old = entity('t', 'todo', {content: '家访', done: false, dueAt: '2026-12-03'});
    const state = {todos: [todo], extra};
    for (const firstHadDue of [true, false]) {
      const dated = {...todo, due: '2026-12-03'};
      const previous = {todos: firstHadDue ? [dated, todo] : [todo, dated]};
      const mapped = await workbenchToEntities(state, previous, [old]);
      expect(mapped.get('t')?.data.dueAt).toBe(firstHadDue ? undefined : '2026-12-03');
      const order = [...mapped.values()].find(row => row.data.collection === '__order' && row.data.key === 'extra');
      expect(order?.data.value).toEqual(['id:one:0', 'id:one:1', 'index:2', 'id:one:2', 'id::0', 'index:5']);
    }
  });

  it('keeps list order separate from record edits across bulk insert, reorder and delete', async () => {
    const db = new Database(), repo = await repository(db);
    await repo.load(defaults());
    const state = completeState();
    await repo.save(state);
    const before = db.rows.get('ob1');
    const batch = Array.from({length:35}, (_,i) => ({
      ...state.records[0], id:i ? 'extra' + i : '异'.repeat(200), text:'记录' + i,
    }));
    state.records.unshift(...batch);
    await repo.save(state);
    expect(db.rows.get('ob1')).toEqual(before);
    expect((await repo.load(defaults())).records).toEqual(state.records);
    state.records.reverse();
    await repo.save(state);
    expect(db.batches.at(-1)?.map(op => op.params.data.collection)).toEqual(['__order']);
    expect((await repo.load(defaults())).records).toEqual(state.records);
    state.records.splice(1,12);
    await repo.save(state);
    expect(db.rows.get('ob1')).toEqual(before);
    expect((await repo.load(defaults())).records).toEqual(state.records);
  });

  it('round trips upstream records without a whole-state entity and maps shared teaching data', async () => {
    const db = new Database(), repo = await repository(db);
    await repo.load(defaults());
    const original = completeState();
    await repo.save(original);
    const loaded = await (await repository(db)).load(defaults());
    for (const key of ['classes', 'qb', 'papers', 'exams', 'records', 'todos', 'attendance', 'lessons', 'hw', 'points', 'tt', 'units', 'prog', 'chats', 'marks', 'unknown', 'customSequence']) {
      expect(loaded[key], key).toEqual(original[key]);
    }
    expect(db.rows.get('c1')?.kind).toBe('class');
    expect(db.rows.get('s1')?.data).toMatchObject({ name: '小林', classIds: ['c1'], number: '07' });
    expect(db.rows.get('q1')?.data).toMatchObject({ stem: '两条平行线相交。', reviewed: true, answer: '错' });
    expect(db.rows.get('ob1')?.kind).toBe('event');
    expect(db.rows.get('todo1')?.kind).toBe('todo');
    expect(db.rows.get('exam1')?.kind).toBe('assessment');
    expect(db.rows.get('lesson1')?.kind).toBe('lesson');
    expect(db.active('score')).toHaveLength(1);
    expect(db.active('score')[0].data).toMatchObject({ assessmentId: 'exam1', studentId: 's1', score: 85, maxScore: 100 });
    expect(db.active('attendance')[0].data).toMatchObject({ classId: 'c1', date: '2026-11-29', students: { s1: 'late' } });
    for (const row of db.active('workstation')) {
      expect(row.id).toMatch(/^[A-Za-z0-9_-]{1,128}$/);
      expect(row.data).toMatchObject({ namespace: 'teacher-workbench-v3' });
      expect(row.data.value).not.toHaveProperty('classes');
      expect(row.data.value).not.toHaveProperty('qb');
    }
    const count = db.batches.length;
    await repo.save(original);
    expect(db.batches).toHaveLength(count);
  });

  it('keeps a cleared class, student and due date cleared after checking a todo in the rail', async () => {
    const db = new Database(), repo = await repository(db);
    await repo.load(defaults());
    await repo.save(completeState());
    const row = db.rows.get('todo1')!;
    delete row.data.classId;
    delete row.data.studentId;
    delete row.data.dueAt;
    row.revision++;
    const loaded = await repo.load(defaults());
    expect(loaded.todos[0]).toEqual({ id: 'todo1', text: '回访家长', done: false });
    loaded.todos[0].done = true;
    await repo.save(loaded);
    const updated = db.rows.get('todo1')!;
    expect(updated.data.done).toBe(true);
    for (const field of ['classId', 'studentId', 'dueAt']) expect(updated.data).not.toHaveProperty(field);
  });

  it('counts only the current exam columns while retaining feedback, wrong questions and archived rows', async () => {
    const db = new Database(), repo = await repository(db);
    await repo.load(defaults());
    await repo.save(completeState());
    const score = db.active('score')[0];
    const feedback = { comment: '检查过程', reviewed: true, wrongQuestionIds: ['q1'] };
    Object.assign(score.data, feedback);
    score.revision++;
    const state = await repo.load(defaults()), exam = state.exams[0];
    const archived = clone(exam);
    state.termArchiveData = { 'past:exams': [archived] };
    // The workbench adds the total and keeps the old columns when switching format.
    exam.parts = [{ name: '成绩', full: 100 }];
    exam.scores.s1.成绩 = 85;
    await repo.save(state);
    expect(db.active('score')).toHaveLength(1);
    expect(db.rows.get(score.id)?.data).toMatchObject({ score: 85, maxScore: 100, ...feedback });
    const reopened = await repo.load(defaults());
    expect(reopened.exams[0].scores.s1).toEqual(exam.scores.s1);
    expect(reopened.termArchiveData['past:exams']).toEqual([archived]);
    reopened.exams[0].scores.s1.成绩 = 0;
    await repo.save(reopened);
    expect(db.rows.get(score.id)?.data).toMatchObject({ score: 0, ...feedback });
    reopened.exams[0].scores.s1.成绩 = null;
    await repo.save(reopened);
    expect(db.active('score')).toEqual([]);
    const absent = await repo.load(defaults());
    expect(absent.exams[0].scores.s1.成绩).toBeNull();
    absent.exams[0].scores.s1.成绩 = 7;
    await repo.save(absent);
    expect(db.rows.get(score.id)?.data).toMatchObject({ score: 7, ...feedback });
  });

  it('never includes stale totals in split scores', async () => {
    const db = new Database(), repo = await repository(db), state = completeState();
    await repo.load(defaults());
    state.exams[0].scores.s1 = { 成绩: 20, 选择: 5, 解答: 10 };
    await repo.save(state);
    expect(db.active('score').map(s => s.data)).toEqual([
      expect.objectContaining({ assessmentId: 'exam1', score: 15 }),
    ]);
    const reopened = await repo.load(defaults());
    expect(reopened.exams[0].scores.s1).toEqual(state.exams[0].scores.s1);
  });

  it('clears paper references on unlink and deletion without altering other assessment fields', async () => {
    const db = new Database(), repo = await repository(db), state = completeState();
    await repo.load(defaults());
    await repo.save(state);
    expect(db.rows.get('exam1')?.data.paperId).toBe('p1');
    delete state.exams[0].paper;
    await repo.save(state);
    expect(db.rows.get('exam1')?.data).not.toHaveProperty('paperId');
    const reopened = await repo.load(defaults());
    expect(reopened.exams[0]).not.toHaveProperty('paper');
    reopened.exams[0].paper = 'p1';
    await repo.save(reopened);
    reopened.papers = [];
    await repo.save(reopened);
    expect(db.rows.get('exam1')?.data).not.toHaveProperty('paperId');
    expect(db.rows.get('exam1')?.data).not.toHaveProperty('upstream.value.paper');
    const unlinked = await repo.load(defaults());
    expect(unlinked.exams[0]).toEqual(state.exams[0]);
  });

  it('stores initial homework marks and clears as independent synced rows without rewriting the assignment', async () => {
    const db = new Database(), repo = await repository(db);
    await repo.load(defaults());
    await repo.save(completeState());
    const assignment = db.active('workstation').find(e => e.data.collection === 'hw')!;
    const mark = db.active('workstation').find(e => e.data.collection === MARK_COLLECTION)!;
    expect(assignment.data.value).not.toHaveProperty('st');
    expect(mark.data.value).toEqual({ cid: 'c1', aid: 'hw1', sid: 's1', status: 'ok' });
    const loaded = await repo.load(defaults());
    expect(loaded.hw[0].st).toEqual({ s1: 'ok' });
    delete loaded.hw[0].st.s1;
    await repo.save(loaded);
    expect(db.rows.get(mark.id)?.data.value).toMatchObject({ status: null });
    expect(db.rows.get(assignment.id)?.revision).toBe(assignment.revision);
    expect((await repo.load(defaults())).hw[0].st).toEqual({});
  });

  it('pages through existing entities, preserves multi-class students and protects all unreviewed questions', async () => {
    const db = new Database();
    db.add(entity('a', 'class', { name: '一班', seatColumns: 6 }), entity('b', 'class', { name: '二班' }),
      entity('student', 'student', { name: '小明', classIds: ['a', 'b'], number: '02', summary: '既有总结', aliases: ['明明'] }),
      entity('photo', 'question', { stem: '待识别', type: 'short', answer: '', source: 'photo-inbox', reviewed: false, attachmentIds: ['photo-file'] }),
      entity('unsure', 'question', { stem: '未确认', type: 'short', answer: '', source: 'manual' }),
      entity('ready', 'question', { stem: '已确认', type: 'single', answer: 'A', options: ['甲', '乙'], reviewed: true }),
      entity('audio', 'record', { text: '录音原文', source: 'recording', status: 'pending', attachmentId: 'audio-file' }));
    for (let index = 0; index < 510; index++) db.add(entity(`task-${index}`, 'todo', { content: `任务 ${index}`, done: false }));
    const repo = await repository(db), state = await repo.load(defaults());
    expect(state.todos).toHaveLength(510);
    expect(db.listRequests.some(p => Number(p.offset) > 0)).toBe(true);
    expect(db.listRequests.every(p => p.includeDeleted)).toBe(true);
    expect(state.classes.map((c: any) => c.students[0].id)).toEqual(['student', 'student']);
    expect(state.qb.map((q: any) => q.id)).toEqual(['ready']);
    const protectedBefore = clone([db.rows.get('photo'), db.rows.get('unsure'), db.rows.get('audio')]);
    state.classes[0].students[0].name = '小明同学';
    await repo.save(state);
    expect(db.rows.get('student')?.data).toMatchObject({ name: '小明同学', classIds: ['a', 'b'], summary: '既有总结', aliases: ['明明'] });
    expect([db.rows.get('photo'), db.rows.get('unsure'), db.rows.get('audio')]).toEqual(protectedBefore);
  });

  it('captures each rapid save before asynchronous work and serializes the resulting revisions', async () => {
    const db = new Database(), repo = await repository(db), state = await repo.load(defaults());
    let release!: () => void;
    db.pauseNext = new Promise<void>(resolve => { release = resolve; });
    state.todos.push({ id: 'quick', text: '第一笔', done: false });
    const first = repo.save(state);
    state.todos[0].text = '第二笔';
    const second = repo.save(state);
    state.todos[0].text = '尚未保存的第三笔';
    release();
    await Promise.all([first, second]);
    expect(db.batches[0].find(op => op.params.id === 'quick')?.params.data.content).toBe('第一笔');
    expect(db.rows.get('quick')?.data.content).toBe('第二笔');
    expect(db.rows.get('quick')?.revision).toBe(2);
  });

  it('does not revert a shared student name when the teacher reorders their two classes', async () => {
    const db = new Database();
    db.add(entity('a', 'class', { name: '一班' }), entity('b', 'class', { name: '二班' }),
      entity('student', 'student', { name: '原姓名', classIds: ['a', 'b'] }));
    const repo = await repository(db), state = await repo.load(defaults());
    state.classes[0].students[0].name = '改过的姓名';
    await repo.save(state);
    state.classes.reverse();
    await repo.save(state);
    expect(db.rows.get('student')?.data.name).toBe('改过的姓名');
    expect(db.rows.get('student')?.data.classIds).toEqual(['b', 'a']);
  });

  it('retries a failed save without advancing the snapshot or losing the failed edit', async () => {
    const db = new Database(), repo = await repository(db), state = await repo.load(defaults());
    state.todos.push({ id: 'retry', text: '应重试', done: false });
    db.failNext = true;
    await expect(repo.save(state)).rejects.toThrow('Disk unavailable');
    expect(db.rows.has('retry')).toBe(false);
    await repo.save(state);
    expect(db.rows.get('retry')?.data.content).toBe('应重试');
    expect(db.rows.get('retry')?.revision).toBe(1);
  });

  it('rejects stale edits atomically and never rebases over concurrent external changes', async () => {
    const db = new Database();
    db.add(entity('same', 'todo', { content: '原文', done: false }, 3));
    const repo = await repository(db), state = await repo.load(defaults());
    state.todos[0].text = '桌面编辑';
    state.todos.push({ id: 'other', text: '同事务新记录', done: false });
    db.add(entity('same', 'todo', { content: '手机编辑', done: true }, 4));
    await expect(repo.save(state)).rejects.toThrow('Revision conflict');
    await expect(repo.save(state)).rejects.toThrow('Revision conflict');
    expect(db.rows.get('same')?.data).toEqual({ content: '手机编辑', done: true });
    expect(db.rows.has('other')).toBe(false);
  });

  it('strips credentials and machine provider configuration from all persisted and portable data', async () => {
    const db = new Database(), repo = await repository(db);
    await repo.load(defaults());
    const state = completeState();
    state.settings.ai = { key: 'sk-secret', provider: 'local', base: 'http://localhost:11434', model: '/models/private.gguf', vmodel: 'private', mask: false, temp: 0.4 };
    state.settings.providers = [{ id: 'provider', modelPath: '/home/private/model', apiKey: 'provider-secret' }];
    state.syncConfig = { password: 'sync-secret', passphrase: 'encrypt-secret', endpoint: 'https://private' };
    state.custom = { note: '保留此句', nested: { api_key: 'nested-secret', authorization: 'Bearer private', filePath: '/home/private/test.png', token: 'token-secret', privateKey: 'private-key-secret', accessKey: 'access-key-secret' } };
    await repo.save(state);
    const portable = await repo.exportState(state);
    for (const data of [JSON.stringify(db.active()), JSON.stringify(portable)]) {
      expect(data).not.toMatch(/sk-secret|provider-secret|sync-secret|encrypt-secret|nested-secret|Bearer private|\/home\/private|localhost:11434|private\.gguf|token-secret|private-key-secret|access-key-secret/);
    }
    expect(portable.settings.ai).toEqual({ mask: false, temp: 0.4 });
    expect(portable.papers[0].key).toBe(true);
    expect(portable.custom.note).toBe('保留此句');
  });

  it('restores both character views and reuses their attachments across new sessions and JSON export', async () => {
    const db = new Database(), first = await repository(db);
    await first.load(defaults());
    const state = completeState();
    const frontImage = 'data:image/webp;base64,UklGRhwAAABXRUJQVlA4TA8AAAAvD8ADAAcQ/Y/+ByKi/wEA';
    const backImage = 'data:image/webp;base64,UklGRhwAAABXRUJQVlA4TA8AAAAvD8ADAAfQ/4j+ByKi/wEA';
    const role = { id: 'custom-color', name: '年级联络员', baseId: 'committee-monitor-F', accent: '#005544', frontImage, backImage };
    state.settings.characterLibrary = [role];
    state.classes[0].students[0].characterId = role.id;
    await first.save(state);
    const stored = db.active('workstation').find(e => e.data.key === 'characterLibrary')!;
    expect(stored.data.attachmentIds).toEqual(['image-1', 'image-2']);
    expect(JSON.stringify(stored)).not.toContain('base64');
    const reopened = await repository(db);
    const hydrated = await reopened.load(defaults());
    expect(hydrated.settings.characterLibrary).toEqual([role]);
    expect(hydrated.classes[0].students[0].characterId).toEqual(role.id);
    await reopened.save(hydrated);
    expect(db.imported).toBe(2);
    expect((await reopened.exportState(hydrated)).settings.characterLibrary).toEqual([role]);
    db.images.delete('image-2');
    const partial = await reopened.load(defaults());
    expect(partial.settings.characterLibrary[0].backImage).toBe('classmemo://attachment/image-2');
    await expect(reopened.exportState(partial)).rejects.toThrow();
  });

  it('imports each image once, links question attachments and exports portable image contents', async () => {
    const db = new Database(), repo = await repository(db);
    await repo.load(defaults());
    const state = completeState(), dataUrl = 'data:image/png;base64,YWJj';
    state.qimg = { original: dataUrl, duplicate: dataUrl };
    state.qb[0].img = 'original';
    await repo.save(state);
    expect(db.imported).toBe(1);
    expect(db.rows.get('q1')?.data.attachmentIds).toEqual(['image-1']);
    expect(db.rows.get('q1')?.data.figureAttachmentIds).toEqual(['image-1']);
    expect(db.active('workstation').filter(e => e.data.collection === 'qimg')).toHaveLength(2);
    expect(JSON.stringify(db.active())).not.toContain(dataUrl);
    await repo.save(state);
    expect(db.imported).toBe(1);
    const loaded = await (await repository(db)).load(defaults());
    expect(loaded.qimg.original).toBe('classmemo://attachment/image-1');
    const portable = await repo.exportState(loaded);
    expect(portable.qimg).toEqual({ original: dataUrl, duplicate: dataUrl });
    expect(state.qimg.original).toBe(dataUrl);
  });

  it('keeps active images deduplicated above the recent-image limit and reuses imports after a failed save', async () => {
    const db = new Database(), repo = await repository(db), state = await repo.load(defaults());
    const data = Array.from({ length: 80 }, (_, i) => 'data:image/png;base64,' + btoa('picture-' + i));
    state.qimg = Object.fromEntries(data.map((url, i) => [String(i), url]));
    db.failNext = true;
    await expect(repo.save(state)).rejects.toThrow();
    await repo.save(state);
    await repo.save(state);
    expect(db.imported).toBe(80);

    state.qimg = {};
    await repo.save(state);
    state.qimg.restored = data[79];
    await repo.save(state);
    expect(db.imported).toBe(80);
    const restored = await repo.load(defaults());
    expect((await repo.exportState(restored)).qimg).toEqual({ restored: data[79] });
  });

  it('retries failed attachment imports and shares the same picture between questions and character views', async () => {
    const db = new Database(), repo = await repository(db), state = await repo.load(defaults());
    const art = 'data:image/webp;base64,UklGRhwAAABXRUJQVlA4TA8AAAAvD8ADAAcQ/Y/+ByKi/wEA';
    state.qimg = { lesson: art };
    state.settings.characterLibrary = [
      { id: 'role-a', frontImage: art },
      { id: 'role-b', frontImage: art, backImage: art },
    ];
    vi.spyOn(db.bridge, 'importImage').mockRejectedValueOnce(new Error('导入失败'));
    await expect(repo.save(state)).rejects.toThrow('导入失败');
    await repo.save(state);
    expect(db.imported).toBe(1);
    const display = await repo.load(defaults());
    const exported = await repo.exportState(display);
    expect(exported.settings.characterLibrary).toEqual(state.settings.characterLibrary);
    expect(exported.qimg).toEqual(state.qimg);
  });

  it('deletes only editable baseline records and can restore a removed deterministic dictionary entry', async () => {
    const db = new Database(), repo = await repository(db);
    db.add(entity('hidden', 'record', { text: '录音', source: 'recording', status: 'pending' }),
      entity('outside', 'workstation', { namespace: 'another-tool', collection: 'notes', key: 'a', value: '外部内容' }));
    await repo.load(defaults());
    const state = defaults(); state.unknown = { 'key/one': { text: '原内容' } };
    await repo.save(state);
    const original = db.active('workstation').find(e => e.data.collection === 'unknown')!;
    delete state.unknown['key/one'];
    await repo.save(state);
    expect(db.rows.get(original.id)?.deletedAt).toBeTruthy();
    state.unknown['key/one'] = { text: '恢复内容' };
    await repo.save(state);
    expect(db.rows.get(original.id)?.deletedAt).toBeNull();
    expect(db.rows.get(original.id)?.data.value).toEqual({ text: '恢复内容' });
    expect(db.rows.get('hidden')?.deletedAt).toBeNull();
    expect(db.rows.get('outside')?.deletedAt).toBeNull();
  });

  it('does not commit the baseline of a discarded external refresh', async () => {
    const db = new Database(); db.add(entity('same', 'todo', { content: '原文', done: false }));
    const repo = await repository(db), state = await repo.load(defaults());
    db.add(entity('same', 'todo', { content: '外部更新', done: false }, 2));
    await repo.load(defaults(), () => false);
    state.todos[0].text = '用户刚输入';
    await expect(repo.save(state)).rejects.toThrow('Revision conflict');
  });

  it('keeps native IDs when editing scores, attendance and lessons and honors cleared relations', async () => {
    const db = new Database();
    db.add(entity('class', 'class', { name: '原班级' }), entity('student', 'student', { name: '原学生', classIds: ['class'] }),
      entity('native-exam', 'assessment', { title: '原测评', date: '2026-11-29', maxScore: 100, classId: 'class' }),
      entity('native-score', 'score', { assessmentId: 'native-exam', studentId: 'student', score: 80, comment: '保留评语', reviewed: false }),
      entity('native-att', 'attendance', { classId: 'class', date: '2026-11-29', students: { student: 'late' } }),
      entity('native-lesson', 'lesson', { title: '原课时', classId: 'class', date: '2026-11-30', startTime: '08:00', endTime: '08:45', status: 'planned', objectives: '保留教学目标' }),
      entity('native-todo', 'todo', { content: '待办', studentId: 'student', classId: 'class', done: false, dueAt: '2026-11-30' }));
    db.add(entity('with-profile', 'student', { name: '完整资料', classIds: ['class'], gender: 'F', family: '双亲家庭' }));
    const repo = await repository(db), state = await repo.load(defaults());
    const roster = state.classes[0].students as { id: string; gender?: string; family?: string }[];
    expect(roster.find(s => s.id === 'student')?.gender).toBeUndefined();
    expect(roster.find(s => s.id === 'student')?.family).toBeUndefined();
    expect(roster.find(s => s.id === 'with-profile')).toMatchObject({ gender: 'F', family: '双亲家庭' });
    state.exams[0].scores.student.成绩 = 90;
    state.attendance['2026-11-29'] = {};
    state.lessons[0].title = '改过的课时'; delete state.lessons[0].start;
    delete state.todos[0].sid; delete state.todos[0].cid; delete state.todos[0].due;
    await repo.save(state);
    expect(db.rows.get('native-score')?.data).toMatchObject({ score: 90, comment: '保留评语', reviewed: false });
    expect(db.rows.get('native-att')?.data.students).toEqual({});
    expect(db.rows.get('native-lesson')?.data).toMatchObject({ title: '改过的课时', objectives: '保留教学目标' });
    expect(db.rows.get('native-lesson')?.data).not.toHaveProperty('startTime');
    expect(db.rows.get('native-todo')?.data).not.toHaveProperty('studentId');
    expect(db.rows.get('native-todo')?.data).not.toHaveProperty('classId');
    expect(db.rows.get('native-todo')?.data).not.toHaveProperty('dueAt');
  });

  it('preserves explicit presence and isolates attendance for students on two rosters', async () => {
    const db = new Database(), date = '2026-11-29';
    db.add(entity('a', 'class', { name: '一班' }), entity('b', 'class', { name: '英语走班' }),
      entity('shared', 'student', { name: '小林', classIds: ['a', 'b'] }),
      entity('single', 'student', { name: '小明', classIds: ['a'] }),
      entity('morning', 'attendance', { date, classId: 'a', students: { shared: 'late', single: 'present' } }),
      entity('afternoon', 'attendance', { date, classId: 'b', students: { shared: 'absent' } }));
    const repo = await repository(db), state = await repo.load(defaults());
    expect(state.attendance[date]).toEqual({single: 'present'});
    expect(state.attendanceByClass[date]).toEqual({a: {shared: 'late'}, b: {shared: 'absent'}});
    state.attendanceByClass[date].a.shared = 'present';
    delete state.attendance[date].single;
    await repo.save(state);
    expect(db.rows.get('morning')?.data.students).toEqual({shared: 'present'});
    expect(db.rows.get('afternoon')?.data.students).toEqual({shared: 'absent'});
    expect(db.rows.get('afternoon')?.revision).toBe(1);
    const reopened = await (await repository(db)).load(defaults());
    expect(reopened.attendance[date]).toEqual({});
    expect(reopened.attendanceByClass[date]).toEqual({a: {shared: 'present'}, b: {shared: 'absent'}});
  });

  it('does not move historical attendance into a transferred student’s new class or resurrect a deleted roster', async () => {
    const db = new Database(), date = '2026-11-29';
    db.add(entity('a', 'class', { name: '原班' }), entity('b', 'class', { name: '新班' }),
      entity('s', 'student', { name: '小林', classIds: ['b'] }),
      entity('old-sheet', 'attendance', { date, classId: 'a', students: { s: 'leave' } }));
    const repo = await repository(db), state = await repo.load(defaults());
    expect(state.attendance[date].s).toBeUndefined();
    expect(state.attendanceByClass[date].a.s).toBe('leave');
    state.settings.teacher.name = '张老师';
    await repo.save(state);
    expect(db.rows.get('old-sheet')?.revision).toBe(1);
    expect(db.active('attendance')).toHaveLength(1);
    state.attendance[date].s = 'present'; // The single current roster is B.
    await repo.save(state);
    expect(db.rows.get('old-sheet')?.revision).toBe(1);
    expect(db.active('attendance').find(r => r.data.classId === 'b')?.data.students).toEqual({s:'present'});
    const loaded = await repo.load(defaults());
    expect(loaded.attendanceByClass[date].a.s).toBe('leave');
    loaded.classes = loaded.classes.filter((c: any) => c.id !== 'a');
    await repo.save(loaded);
    expect(db.rows.get('old-sheet')?.deletedAt).toBeTruthy();
    expect(db.active('attendance').find(r => r.data.classId === 'b')?.data.students).toEqual({s:'present'});
    // A native soft delete can leave calendar rows behind. Do not expose those marks
    // as current roster data or restore either entity while saving another preference.
    db.rows.get('s')!.deletedAt = '2026-11-30T10:00:00Z';
    const afterDelete = await repo.load(defaults());
    expect(afterDelete.attendance[date]).toEqual({});
    afterDelete.settings.teacher.name = '李老师';
    await repo.save(afterDelete);
    expect(db.rows.get('s')?.deletedAt).toBeTruthy();
    expect(db.rows.get('old-sheet')?.deletedAt).toBeTruthy();
  });

  it('refuses an imported library entry that reuses an unreviewed photo ID', async () => {
    const db = new Database();
    db.add(entity('photo', 'question', { stem: '手机照片', type: 'short', answer: '', source: 'photo-inbox', reviewed: false }));
    const repo = await repository(db), state = await repo.load(defaults());
    state.qb.push({ id: 'photo', type: 'short', stem: '导入内容', ans: '不能直接覆盖' });
    await expect(repo.save(state)).rejects.toThrow(/未校对/);
    expect(db.rows.get('photo')?.data.reviewed).toBe(false);
    expect(db.rows.get('photo')?.revision).toBe(1);
  });

  it('keeps printed snapshots, custom fields and sources with the same question when reordering', async () => {
    const db = new Database(), repo = await repository(db);
    await repo.load(defaults());
    const state = completeState();
    state.papers[0].items.push({
      ...state.papers[0].items[0], id: 'item2', qid: 'q2', type: 'calc', stem: '另一道题', custom: { second: true },
    });
    await repo.save(state);
    const row = db.rows.get('p1')!;
    const items = row.data.items as { question: Record<string, any>; questionId: string }[];
    items[0].question.attachmentIds = ['source1'];
    items[1].question.attachmentIds = ['source2'];
    const loaded = await repo.load(defaults());
    loaded.papers[0].items.reverse();
    await repo.save(loaded);
    const updated = db.rows.get('p1')!.data.items as typeof items;
    expect(updated.map(item => item.question.attachmentIds)).toEqual([['source2'], ['source1']]);
    // A second reorder by a native client must also retain upstream snapshot IDs.
    updated.reverse();
    const native = await repo.load(defaults());
    expect(native.papers[0].items.map((q: any) => [q.id, q.qid, q.custom])).toEqual([
      ['item1', 'q1', { retained: true }], ['item2', 'q2', { second: true }],
    ]);
  });

  it('preserves new and cleared dated lesson fields across the workbench', async () => {
    const db = new Database(), repo = await repository(db);
    await repo.load(defaults());
    await repo.save(completeState());
    const lesson = db.rows.get('lesson1')!.data;
    delete lesson.startTime; delete lesson.endTime; delete lesson.classId;
    lesson.content = '新的课堂内容'; lesson.subject = '数学';
    const loaded = await repo.load(defaults());
    expect(loaded.lessons[0]).toMatchObject({ content: '新的课堂内容', subject: '数学' });
    for (const key of ['start', 'end', 'cid']) expect(loaded.lessons[0]).not.toHaveProperty(key);
    loaded.lessons[0].title = '更新课题';
    await repo.save(loaded);
    expect(db.rows.get('lesson1')!.data).not.toHaveProperty('classId');
  });

  it('keeps distinct long dictionary keys and duplicate array values without truncating identifiers', async () => {
    const db = new Database(), repo = await repository(db), state = await repo.load(defaults());
    const key = '长键'.repeat(300), rootKey = '扩展集合'.repeat(80);
    state[rootKey] = { [key + '甲']: { content: '甲' }, [key + '乙']: { content: '乙' } };
    state.ordered = [{ id: 'same', content: '甲' }, { id: 'same', content: '乙' }, 0, 0];
    await repo.save(state);
    const loaded = await (await repository(db)).load(defaults());
    expect(loaded[rootKey]).toEqual(state[rootKey]);
    expect(loaded.ordered).toEqual(state.ordered);
    expect(new Set(db.active().map(e => e.id)).size).toBe(db.active().length);
    expect(db.active().every(e => /^[A-Za-z0-9_-]{1,128}$/.test(e.id))).toBe(true);
  });

  it('exposes only teacher-confirmed figures while preserving source PDFs and answer photographs', async () => {
    const db = new Database(); db.images.set('diagram', 'data:image/png;base64,YWJj');
    db.add(entity('source-only', 'question', { stem: '仅原件', type: 'short', answer: '答案', reviewed: true, attachmentIds: ['source-pdf', 'answer-photo'] }),
      entity('figure', 'question', { stem: '附图题', type: 'short', answer: '答案', reviewed: true, attachmentIds: ['source-pdf', 'answer-photo', 'diagram'], figureAttachmentIds: ['diagram'] }));
    const repo = await repository(db), state = await repo.load(defaults());
    expect(state.qb.find((q: any) => q.id === 'source-only').img).toBe('');
    expect(Object.values(state.qimg)).toEqual(['classmemo://attachment/diagram']);
    const portable = await repo.exportState(state);
    expect(Object.values(portable.qimg)).toEqual(['data:image/png;base64,YWJj']);
    state.qb.find((q: any) => q.id === 'figure').stem = '教师修改题干';
    state.qb.find((q: any) => q.id === 'figure').img = '';
    await repo.save(state);
    expect(db.rows.get('figure')?.data.attachmentIds).toEqual(['source-pdf', 'answer-photo', 'diagram']);
    expect(db.rows.get('figure')?.data.figureAttachmentIds).toEqual([]);
    state.qb.find((q: any) => q.id === 'figure').img = 'attachment-diagram';
    await repo.save(state);
    expect(db.rows.get('figure')?.data.figureAttachmentIds).toEqual(['diagram']);
    expect(db.rows.get('figure')?.data.attachmentIds).toEqual(['source-pdf', 'answer-photo', 'diagram']);
  });

  it('maps dated timetable changes to lessons and leaves recurring slots and cancellations intact', async () => {
    const db = new Database(), repo = await repository(db), state = completeState();
    state.settings.periods = [{ id: 'p1', name: '第一节', start: '08:00', end: '08:45' }];
    state.changes = [{ id: 'changed-lesson', date: '2026-11-29', pid: 'p1', act: 'set', cid: 'c1', kind: '正课', room: '301', note: '调课到今天' },
      { id: 'cancelled-lesson', date: '2026-11-30', pid: 'p1', act: 'cancel', note: '校运会' }];
    await repo.load(defaults()); await repo.save(state);
    expect(db.rows.get('changed-lesson')?.kind).toBe('lesson');
    expect(db.rows.get('changed-lesson')?.data).toMatchObject({ date: '2026-11-29', title: '调课到今天', startTime: '08:00', endTime: '08:45', classId: 'c1' });
    const loaded = await (await repository(db)).load(defaults());
    expect(loaded.changes).toEqual(state.changes);
    expect(loaded.tt).toEqual(state.tt);
  });

  it('preserves native observation timestamps and tags when changing only the visible text', async () => {
    const db = new Database();
    db.add(entity('class', 'class', { name: '一班' }), entity('student', 'student', { name: '小林', classIds: ['class'] }),
      entity('observed', 'event', { summary: '原观察', studentId: 'student', classId: 'class', occurredAt: '2026-11-29T08:12:30+08:00', tags: ['课堂发言'] }));
    const repo = await repository(db), state = await repo.load(defaults());
    state.records[0].text = '教师编辑观察'; await repo.save(state);
    expect(db.rows.get('observed')?.data).toMatchObject({ summary: '教师编辑观察', occurredAt: '2026-11-29T08:12:30+08:00', tags: ['课堂发言'] });
  });

  it('cites an archived UTC observation on the local school day', async () => {
    const db = new Database();
    const morning = new Date(2026, 10, 29, 1, 15);
    db.add(entity('student', 'student', { name: '小林' }),
      entity('observed', 'event', { summary: '朗读', studentId: 'student', recordId: 'record', occurredAt: morning.toISOString() }));
    const state = await (await repository(db)).load(defaults());
    expect(state.records[0]).toMatchObject({ date: '2026-11-29', source: 'classmemo-observation' });
  });

  it.skipIf(!process.env.CLASSMEMO_TEST_WORKER)('saves the full mapped state through the real SQLite worker and reloads it', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'classmemo-workstation-mapping-'));
    const worker = new WorkerClient({ command: process.env.CLASSMEMO_TEST_WORKER!, dataDir, timeoutMs: 8_000 });
    try {
      const db = new Database();
      db.bridge = { ...db.bridge, request: <T,>(method: any, params?: Record<string, unknown>) => worker.request<T>(method, params) };
      const repo = await repository(db), state = completeState();
      await repo.load(defaults());
      await repo.save(state);
      const loaded = await (await repository(db)).load(defaults());
      expect(loaded.classes).toEqual(state.classes);
      expect(loaded.exams).toEqual(state.exams);
      expect(loaded.papers).toEqual(state.papers);
      expect(loaded.attendance).toEqual(state.attendance);
      loaded.todos[0].text = 'SQLite 修改已保存';
      await repo.save(loaded);
      expect((await worker.request<{ items: Entity[] }>('entity.list', { kind: 'todo' })).items[0].data.content).toBe('SQLite 修改已保存');
      const [score] = (await worker.request<{ items: Entity[] }>('entity.list', { kind: 'score' })).items;
      const feedback = { comment: '审题细致', reviewed: true, wrongQuestionIds: ['q1'] };
      await worker.request('entity.put', { kind: score.kind, id: score.id, expectedRevision: score.revision, data: { ...score.data, ...feedback } });
      const edited = await repo.load(defaults());
      edited.exams[0].parts = [{ name: '成绩', full: 100 }];
      edited.exams[0].scores.s1.成绩 = 88;
      edited.papers = [];
      await repo.save(edited);
      const saved = await worker.request<Entity>('entity.get', { id: score.id });
      expect(saved.deletedAt).toBeFalsy();
      expect(saved.data).toMatchObject({ score: 88, ...feedback });
      expect((await worker.request<Entity>('entity.get', { id: 'exam1' })).data).not.toHaveProperty('paperId');
      const reopened = await repo.load(defaults());
      expect(reopened.exams[0]).not.toHaveProperty('paper');
      expect(reopened.exams[0].scores.s1.成绩).toBe(88);
    } finally { await worker.stop(); await rm(dataDir, { recursive: true, force: true }); }
  });
});
