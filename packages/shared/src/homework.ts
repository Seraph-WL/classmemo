import type { Entity, ListResult } from './domain';
import { WORKBENCH_NAMESPACE, workbenchRawId } from './workstation-identity';

export const homeworkLabels = { ok: '已交', good: '优秀', redo: '需订正', miss: '未交' } as const;
export type HomeworkStatus = keyof typeof homeworkLabels;
export type Mark = HomeworkStatus | null;
export const isMark = (v: unknown): v is Mark =>
  v === null || (typeof v === 'string' && Object.hasOwn(homeworkLabels, v));
export const MARK_COLLECTION = '__hwStatus';
export interface HomeworkScope {
  classId: string;
  assignmentId: string;
}
export interface RosterStudent {
  id: string;
  no: string;
  name: string;
}
export interface HomeworkMember extends RosterStudent {
  mark: Mark;
  version: string;
}
export interface HomeworkSnapshot {
  className: string;
  title: string;
  date: string;
  students: HomeworkMember[];
}
export interface MarkRequest {
  id: string;
  before: Mark;
  after: Mark;
  version: string;
}
export interface HomeworkReply {
  snapshot: HomeworkSnapshot;
  conflicts: string[];
}
export interface Enrollment {
  format: 'ClassMemo-Homework-1';
  grant: string;
  key: string;
  endpoints: string[];
  snapshot: HomeworkSnapshot;
}
export interface MarkChange {
  id: string;
  before: Mark;
  after: Mark;
}
export function applyMarks(st: Record<string, Mark>, roster: readonly RosterStudent[], changes: readonly MarkChange[]) {
  const members = new Set(roster.map((s) => s.id)),
    applied: MarkChange[] = [];
  for (const change of changes) {
    if (
      !members.has(change.id) ||
      !isMark(change.after) ||
      (st[change.id] ?? null) !== change.before ||
      change.before === change.after
    )
      continue;
    if (change.after === null) delete st[change.id];
    else st[change.id] = change.after;
    applied.push(change);
  }
  return applied;
}
export function markCounts(members: readonly { mark: Mark }[]) {
  const counts = { ok: 0, good: 0, redo: 0, miss: 0, none: 0 };
  for (const member of members) counts[member.mark || 'none']++;
  return counts;
}
interface AssignmentInfo {
  id: string;
  cid: string;
  title: string;
  date: string;
}
export interface Assignment extends AssignmentInfo {
  st: Record<string, Mark>;
}
export function homeworkData(entity: Entity): AssignmentInfo | undefined {
  const value = entity.data.value as AssignmentInfo | undefined;
  return !entity.deletedAt &&
    entity.kind === 'workstation' &&
    entity.data.namespace === WORKBENCH_NAMESPACE &&
    entity.data.collection === 'hw' &&
    typeof value?.id === 'string' &&
    typeof value.cid === 'string' &&
    typeof value.title === 'string'
    ? value
    : undefined;
}
export interface MarkRow {
  cid: string;
  aid: string;
  sid: string;
  status: Mark;
}
export function markData(entity: Entity): MarkRow | undefined {
  const value = entity.data.value as MarkRow | undefined;
  if (
    !entity.deletedAt &&
    entity.kind === 'workstation' &&
    entity.data.namespace === WORKBENCH_NAMESPACE &&
    entity.data.collection === MARK_COLLECTION &&
    typeof value?.cid === 'string' &&
    typeof value.aid === 'string' &&
    typeof value.sid === 'string' &&
    isMark(value.status)
  )
    return value;
}
export async function allHomeworkRows(
  request: <T>(method: 'entity.list', params: Record<string, unknown>) => Promise<T>,
  params: Record<string, unknown>,
): Promise<Entity[]> {
  const rows: Entity[] = [];
  for (;;) {
    const { items, total } = await request<ListResult>('entity.list', { ...params, offset: rows.length, limit: 500 });
    rows.push(...items);
    if (rows.length >= total) break;
    if (!items.length) throw Error('读取作业期间数据有变，请重试。');
  }
  if (new Set(rows.map((r) => r.id)).size !== rows.length) throw Error('读取作业期间数据有变，请重试。');
  return rows;
}
export function projectHomework(
  assignment: AssignmentInfo,
  cls: Entity,
  members: Entity[],
  marks: Entity[],
): HomeworkSnapshot {
  const marksByStudent = new Map<string, Entity>();
  for (const e of marks) {
    const m = markData(e);
    if (m?.aid === assignment.id && m.cid === assignment.cid && e.data.classId === cls.id) marksByStudent.set(m.sid, e);
  }
  return {
    className: String(cls.data.name),
    title: assignment.title,
    date: assignment.date,
    students: members
      .filter(
        (s) =>
          !s.deletedAt && s.kind === 'student' && Array.isArray(s.data.classIds) && s.data.classIds.includes(cls.id),
      )
      .map((s) => {
        const id = workbenchRawId(s),
          row = marksByStudent.get(id);
        const mark = row ? markData(row)!.status : null;
        return {
          id,
          name: String(s.data.name),
          no: String(s.data.number ?? ''),
          mark,
          version: row?.changeId || (row ? 'rev-' + row.revision : 'base-none'),
        };
      }),
  };
}

/** Teacher view built from the same synced entities as the desktop workstation. */
export async function homeworkOverview(request: Parameters<typeof allHomeworkRows>[0], cls: Entity) {
  const [assignments, students, marks] = await Promise.all([
    allHomeworkRows(request, { kind: 'workstation', classId: cls.id, filters: { collection: 'hw' } }),
    allHomeworkRows(request, { kind: 'student', classId: cls.id }),
    allHomeworkRows(request, { kind: 'workstation', classId: cls.id, filters: { collection: MARK_COLLECTION } }),
  ]);
  return assignments
    .flatMap((row) => {
      const assignment = homeworkData(row);
      return assignment && assignment.cid === workbenchRawId(cls)
        ? [{ id: row.id, ...projectHomework(assignment, cls, students, marks) }]
        : [];
    })
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
}
