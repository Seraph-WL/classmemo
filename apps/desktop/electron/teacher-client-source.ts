import { allHomeworkRows, WORKBENCH_NAMESPACE, workbenchRawId, workstationId, type Entity } from '@classmemo/shared';
import { TeacherAccessError, validDate, type TeacherScope } from './teacher-room-wire';
import type { WorkerClient } from './worker-client';

export type SourceReader = Pick<WorkerClient, 'request'>;
export class UnavailableSource extends Error {}

async function getRow(worker: SourceReader, kind: 'class' | 'event', suppliedId: string) {
  if (typeof suppliedId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(suppliedId))
    throw new UnavailableSource('记录标识无效。');
  const entity = await worker.request<Entity | null>('entity.get', { id: suppliedId });
  if (entity?.kind !== kind || entity.deletedAt) throw new UnavailableSource('原记录或班级已移除。');
  return entity;
}

async function localTeacherClass(worker: SourceReader, id: string) {
  const cls = await getRow(worker, 'class', id);
  if (cls.data.archived === true) throw new UnavailableSource('该班级已经归档。');
  return cls;
}

async function savedSetting(worker: SourceReader, key: string) {
  const id = await workstationId('extension', 'settings', key);
  const row = await worker.request<Entity | null>('entity.get', { id });
  if (row?.kind === 'workstation' && !row.deletedAt && row.data.namespace === WORKBENCH_NAMESPACE &&
      row.data.collection === 'settings' && row.data.key === key) return row.data.value;
}

export async function checkLocalScope(worker: SourceReader, localClassId: string, scope: TeacherScope) {
  const [cls, teacher, term] = await Promise.all([
    localTeacherClass(worker, localClassId), savedSetting(worker, 'teacher'), savedSetting(worker, 'term'),
  ]);
  if (!teacher || typeof teacher !== 'object' || !('name' in teacher) ||
      typeof teacher.name !== 'string' || teacher.name.trim() !== scope.teacherName)
    throw new TeacherAccessError('本机教师姓名与受邀老师不一致。请在设置的个人信息中核对姓名。');
  if (typeof term === 'string' && term.trim() && term.trim() !== scope.term)
    throw new TeacherAccessError('本地教学学期与邀请不一致，请核对学期。');
  const subject = cls.data.subject || ('subject' in teacher ? teacher.subject : '');
  if (typeof subject === 'string' && subject.trim() &&
      !subject.split(/[,，、/；;]+/).some(s => s.trim() === scope.subject))
    throw new TeacherAccessError('本地任教学科与邀请不一致，请核对教学班和个人信息。');
}

export async function observationSource(worker: SourceReader, classId: string, eventId: string) {
  const [cls, event] = await Promise.all([localTeacherClass(worker, classId), getRow(worker, 'event', eventId)]);
  const metadata = event.data.upstream as Record<string, unknown> | undefined;
  const saved = metadata?.value as Record<string, unknown> | undefined;
  if (event.data.classId !== cls.id || metadata?.namespace !== WORKBENCH_NAMESPACE ||
      metadata.collection !== 'records' || saved?.source !== 'classmemo-praise' || typeof saved.id !== 'string' ||
      metadata.key !== saved.id || saved.cid !== workbenchRawId(cls) ||
      typeof saved.reason !== 'string' || !saved.reason.trim() || saved.reason.trim().length > 240 ||
      saved.text !== event.data.summary || saved.text !== saved.reason + (saved.detail ? '：' + saved.detail : '') ||
      !validDate(saved.date) || String(event.data.occurredAt ?? '').slice(0, 10) !== saved.date)
    throw new UnavailableSource('请选择该班已保存的课堂表现记录。');
  const rows = await allHomeworkRows(worker.request.bind(worker), { kind: 'student', classId: cls.id });
  const members = rows.filter(row => row.kind === 'student' && !row.deletedAt &&
    Array.isArray(row.data.classIds) && row.data.classIds.includes(cls.id));
  const student = members.find(row => row.id === event.data.studentId && workbenchRawId(row) === saved.sid);
  if (!student) throw new UnavailableSource('这位学生已不在所绑定班级。');
  const studentNo = typeof student.data.number === 'string' ? student.data.number.trim() : '';
  const studentName = typeof student.data.name === 'string' ? student.data.name.trim() : '';
  if (!studentName || !studentNo ||
      members.filter(row => String(row.data.number ?? '').trim() === studentNo).length !== 1)
    throw new UnavailableSource('请先核对班内学号，确保每位学生有唯一学号。');
  return { studentId: student.id, studentNo, studentName, text: saved.reason.trim(), date: saved.date };
}
