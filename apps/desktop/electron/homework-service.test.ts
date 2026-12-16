// @vitest-environment node
import { expect, it } from 'vitest';
import { MARK_COLLECTION, workstationId, WORKBENCH_NAMESPACE, type Entity } from '@classmemo/shared';
import { enrollmentFilename, serveHomework } from './homework-service';
import { seal, unseal } from './homework-wire';

async function fixture() {
  const scope = { classId: 'one', assignmentId: 'math' };
  const rows = new Map<string, Entity>();
  const put = (id: string, kind: Entity['kind'], data: Entity['data']) => {
    const revision = (rows.get(id)?.revision || 0) + 1;
    rows.set(id, { id, kind, data, revision, changeId: 'ver-' + revision, updatedAt: 'today' });
  };
  put('one', 'class', { name: '一班', note: '内部' });
  put('two', 'class', { name: '二班' });
  put('s1', 'student', { name: '甲', number: '01', classIds: ['one'], note: '教师观察' });
  put('s2', 'student', { name: '乙', number: '02', classIds: ['one'] });
  put('out', 'student', { name: '其他学生', classIds: ['two'] });
  const hw = { id: 'math', cid: 'one', title: '练习册', date: '2026-11-29', note: '教师批注' };
  const id = await workstationId('extension', 'hw', 'id:math:0');
  put(id, 'workstation', {
    namespace: WORKBENCH_NAMESPACE,
    collection: 'hw',
    key: 'id:math:0',
    classId: 'one',
    value: hw,
  });
  const key = JSON.stringify(['one', 'math', 's1']);
  put(await workstationId('extension', MARK_COLLECTION, key), 'workstation', {
    namespace: WORKBENCH_NAMESPACE, collection: MARK_COLLECTION, key, classId: 'one', studentId: 's1',
    value: { cid: 'one', aid: 'math', sid: 's1', status: 'good' },
  });
  let beforeWrite: undefined | (() => void);
  const mock = {
    async request<T>(method: string, p: Record<string, any> = {}): Promise<T> {
      if (method === 'entity.get') return structuredClone(rows.get(p.id) || null) as T;
      if (method === 'entity.list') {
        const items = [...rows.values()].filter(
          (e) =>
            e.kind === p.kind &&
            (p.kind === 'student'
              ? (e.data.classIds as string[]).includes(p.classId)
              : e.data.classId === p.classId && e.data.collection === p.filters.collection),
        );
        return structuredClone({ items, total: items.length }) as T;
      }
      if (method === 'entity.batch') {
        beforeWrite?.();
        for (const guard of p.preconditions)
          if (guard.changeId !== rows.get(guard.id)?.changeId) throw Error('Revision conflict');
        for (const op of p.operations) put(op.params.id, op.params.kind, op.params.data);
        return {} as T;
      }
      throw Error(method);
    },
  };
  return {
    scope,
    mock,
    rows,
    moveDuringWrite() {
      beforeWrite = () => put('s2', 'student', { name: '乙', classIds: ['two'] });
    },
  };
}
it('projects only authorized assignment and roster, merges disjoint offline edits, and reports stale same-student edits', async () => {
  const { scope, mock, rows } = await fixture();
  const { snapshot } = await serveHomework(mock, scope, []);
  expect(snapshot.students.map((s) => s.name)).toEqual(['甲', '乙']);
  expect(JSON.stringify(snapshot)).not.toMatch(/教师观察|内部|教师批注|其他学生/);
  await expect(serveHomework(mock, { ...scope, classId: 'two' }, [])).rejects.toThrow();
  const change = { id: 's1', before: 'good', after: 'ok', version: snapshot.students[0].version };
  await serveHomework(mock, scope, [change]);
  const result = await serveHomework(mock, scope, [
    { ...change, after: 'redo' },
    { id: 's2', before: null, after: 'miss', version: snapshot.students[1].version },
    { id: 'out', before: null, after: 'ok', version: 'base-none' },
  ]);
  expect(result.conflicts).toEqual(['s1', 'out']);
  expect(result.snapshot.students.map((s) => s.mark)).toEqual(['ok', 'miss']);
  expect([...rows.values()].filter((e) => e.data.collection === MARK_COLLECTION)).toHaveLength(2);
  const revisions = [...rows.values()].map((e) => e.revision);
  expect((await serveHomework(mock, scope, [change])).conflicts).toEqual([]);
  expect([...rows.values()].map((e) => e.revision)).toEqual(revisions);
});
it('names registration files by the stored class, assignment and date using a portable single path component', async () => {
  const { scope, mock, rows } = await fixture();
  expect(await enrollmentFilename(mock, scope)).toBe('作业登记-一班-练习册-2026-11-29.cmhomework');
  const previous = [...rows.values()].find(row => row.data.collection === 'hw')!;
  const old = previous.data.value as { id: string; cid: string; date: string };
  const next = { ...old, id: 'another', cid: 'two', title: '练习册' };
  const key = 'id:another:0', id = await workstationId('extension', 'hw', key);
  rows.set(id, { ...previous, id, data: { ...previous.data, key, classId:'two', value: next } });
  const second = { classId:'two', assignmentId:'another' };
  expect(await enrollmentFilename(mock, second)).toBe('作业登记-二班-练习册-2026-11-29.cmhomework');
  next.title = '../秘密\\A:*?<>|' + '练'.repeat(300);
  const filename = await enrollmentFilename(mock, second);
  expect(filename).not.toMatch(/[<>:"/\\|?*]/);
  expect(Buffer.byteLength(filename)).toBeLessThan(255);
  await expect(enrollmentFilename(mock, { ...second, classId:'one' })).rejects.toThrow();
});
it('guards student membership inside the same transaction as a status write', async () => {
  const { scope, mock, moveDuringWrite, rows } = await fixture();
  moveDuringWrite();
  await expect(
    serveHomework(mock, scope, [{ id: 's2', before: null, after: 'ok', version: 'base-none' }]),
  ).rejects.toThrow('Revision conflict');
  expect([...rows.values()].filter((e) => e.data.collection === MARK_COLLECTION).map(e => e.data.studentId)).toEqual(['s1']);
});
it('authenticates the grant, message direction and reply nonce', () => {
  const key = Buffer.alloc(32, 1).toString('base64url'),
    payload = seal(key, 'grant:a', { edits: [1] });
  expect(unseal(key, 'grant:a', payload)).toEqual({ edits: [1] });
  expect(() => unseal(key, 'reply:a', payload)).toThrow();
  expect(() => unseal(Buffer.alloc(32, 2).toString('base64url'), 'grant:a', payload)).toThrow();
});
