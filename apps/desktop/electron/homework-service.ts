import {
  allHomeworkRows,
  homeworkEntityId,
  workstationKey,
  homeworkData,
  isMark,
  MARK_COLLECTION,
  markData,
  projectHomework,
  workstationId,
  WORKBENCH_NAMESPACE,
  workbenchRawId,
  type Entity,
  type HomeworkReply,
  type HomeworkScope,
  type MarkRequest,
} from '@classmemo/shared';
import type { WorkerClient } from './worker-client';

export class GrantUnavailable extends Error {}
async function readAssignment(worker: Pick<WorkerClient, 'request'>, scope: HomeworkScope) {
  const metadataId = await homeworkEntityId(scope.assignmentId);
  const metadata = await worker.request<Entity | null>('entity.get', { id: metadataId });
  const assignment = metadata && homeworkData(metadata);
  if (
    !metadata ||
    !assignment ||
    assignment.cid !== scope.classId ||
    assignment.id !== scope.assignmentId ||
    !metadata.data.classId
  )
    throw new GrantUnavailable();
  const cid = String(metadata.data.classId),
    cls = await worker.request<Entity | null>('entity.get', { id: cid });
  if (!cls || cls.kind !== 'class' || cls.deletedAt || workbenchRawId(cls) !== scope.classId)
    throw new GrantUnavailable();
  return { metadata, assignment, cid, cls };
}

export async function enrollmentFilename(worker: Pick<WorkerClient, 'request'>, scope: HomeworkScope) {
  const { assignment, cls } = await readAssignment(worker, scope);
  const part = (text: string) => {
    const chars = Array.from(text.replace(/[<>:"/\\|?*\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, '_').trim());
    return chars.length <= 24 ? chars.join('') : chars.slice(0, 12).join('') + '…' + chars.slice(-11).join('');
  };
  const date = /^\d{4}-\d{2}-\d{2}$/.test(assignment.date) ? assignment.date : '';
  return ['作业登记', part(String(cls.data.name)), part(assignment.title), date].filter(Boolean).join('-') + '.cmhomework';
}

export async function serveHomework(
  worker: Pick<WorkerClient, 'request'>,
  scope: HomeworkScope,
  edits: unknown,
): Promise<HomeworkReply> {
  if (
    !Array.isArray(edits) ||
    edits.length > 1000 ||
    edits.some(
      (e) => !e || typeof e.id !== 'string' || typeof e.version !== 'string' || !isMark(e.before) || !isMark(e.after),
    ) ||
    new Set(edits.map((e) => e.id)).size !== edits.length
  )
    throw new Error('登记清单无效。');
  const { metadata, assignment, cid, cls } = await readAssignment(worker, scope);
  const read = worker.request.bind(worker);
  const [students, marks] = await Promise.all([
    allHomeworkRows(read, { kind: 'student', classId: cid }),
    allHomeworkRows(read, {
      kind: 'workstation',
      classId: cid,
      filters: { collection: MARK_COLLECTION, homeworkId: scope.assignmentId },
    }),
  ]);
  const snapshot = projectHomework(assignment, cls, students, marks);
  const members = new Map(snapshot.students.map((s) => [s.id, s]));
  const native = new Map(students.map((s) => [workbenchRawId(s), s]));
  const previous = new Map(
    marks
      .filter((e) => {
        const m = markData(e);
        return m?.aid === assignment.id && m.cid === scope.classId;
      })
      .map((e) => [markData(e)!.sid, e]),
  );
  const operations = [],
    preconditions: { id: string; changeId?: string }[] = [metadata, cls].map(({ id, changeId }) => ({ id, changeId }));
  const conflicts: string[] = [];
  for (const edit of edits as MarkRequest[]) {
    const student = members.get(edit.id);
    if (!student) {
      conflicts.push(edit.id);
      continue;
    }
    // A retry after an acknowledgement was lost must not write again.
    if (student.mark === edit.after) continue;
    if (student.version !== edit.version || student.mark !== edit.before) {
      conflicts.push(edit.id);
      continue;
    }
    const member = native.get(edit.id)!;
    const key = await workstationKey(MARK_COLLECTION, JSON.stringify([scope.classId, scope.assignmentId, edit.id]));
    const id = await workstationId('extension', MARK_COLLECTION, key);
    const expected = previous.get(edit.id) || (await worker.request<Entity | null>('entity.get', { id }));
    // Another writer may have installed a first override since the snapshot.
    if (expected && !previous.has(edit.id) && !expected.deletedAt) {
      conflicts.push(edit.id);
      continue;
    }
    preconditions.push({ id: member.id, changeId: member.changeId }, { id, changeId: expected?.changeId });
    let revision = expected?.revision ?? 0;
    if (expected?.deletedAt)
      operations.push({ method: 'entity.restore', params: { id, expectedRevision: revision++ } });
    operations.push({
      method: 'entity.put',
      params: {
        id,
        kind: 'workstation',
        expectedRevision: revision,
        data: {
          namespace: WORKBENCH_NAMESPACE,
          collection: MARK_COLLECTION,
          key,
          value: { cid: scope.classId, aid: scope.assignmentId, sid: edit.id, status: edit.after },
          classId: cid,
          studentId: member.id,
        },
      },
    });
  }
  if (operations.length) {
    await worker.request('entity.batch', { operations, preconditions });
    return { ...(await serveHomework(worker, scope, [])), conflicts };
  }
  return { snapshot, conflicts };
}
