// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { workstationId, WORKBENCH_NAMESPACE, type Entity } from '@classmemo/shared';
import { seal } from './homework-wire';
import { TeacherRoomHost } from './teacher-room-host';
import {
  checkTeacher, createTeacherCredential, enrollTeacher, invitationCode, parseInvitation, teacherRequest,
  TEACHER_PORT, teacherPath, TeacherAccessError, TeacherObservationError, type SharedObservation,
} from './teacher-room-wire';

describe('teacher room over an authenticated LAN connection', () => {
  const classId = 'canonical-class', rawClassId = 'workstation-class';
  let dir: string, host: TeacherRoomHost;
  let db: Map<string, Entity>;
  const cls = () => db.get(classId)!;
  const settingsKey = (key: string) => workstationId('extension', 'settings', key);
  function put(id: string, kind: Entity['kind'], data: Record<string, unknown>) {
    const row = { id, kind, data, revision: (db.get(id)?.revision ?? 0) + 1, changeId: randomUUID(), updatedAt: new Date().toISOString() };
    db.set(id, row);
  }
  async function set(key: string, value: unknown) {
    put(await settingsKey(key), 'workstation', { namespace: WORKBENCH_NAMESPACE, collection: 'settings', key, value });
  }
  const worker = {
    async request<T>(method: string, params: Record<string, any> = {}): Promise<T> {
      if (method === 'entity.get') return (db.get(params.id) || null) as T;
      if (method === 'entity.list') {
        const items = [...db.values()].filter(e => !e.deletedAt && e.kind === params.kind);
        return { items, total: items.length } as T;
      }
      if (method === 'entity.batch') {
        for (const g of params.preconditions) if (db.get(g.id)?.changeId !== g.changeId) throw Error('conflict');
        for (const { params: p } of params.operations) {
          if ((db.get(p.id)?.revision ?? 0) !== p.expectedRevision) throw Error('conflict');
          put(p.id, p.kind, p.data);
        }
        return {} as T;
      }
      throw Error('unexpected method');
    },
  };
  const future = new Date(Date.now() + 5 * 86400_000).toISOString().slice(0,10);
  const issue = () => host.issue({ classId, subject: '数学', teacherName: '刘老师', term: '秋学期', expiresAt: future });
  const observation = (): SharedObservation => ({ id: randomUUID(), studentNo: '007', studentName: '王宁',
    text: '解释了第二种解法。', date: new Date().toISOString().slice(0, 10), followUp: true, note: '下次小组活动再观察。' });
  async function enroll() {
    const invitation = parseInvitation(await issue()), credential = createTeacherCredential(invitation);
    await enrollTeacher(invitation, credential);
    return { invitation, credential };
  }
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'teacher-room-'));
    db = new Map();
    await set('hr', rawClassId);
    await set('teacher', { name: '黄老师' });
    await set('term', '秋学期');
    await set('termEnd', future);
    put(classId, 'class', { name: '三班', upstream: { namespace: WORKBENCH_NAMESPACE, key: rawClassId } });
    put('student', 'student', { number: '007', name: '王宁', classIds: [classId] });
    host = new TeacherRoomHost(dir, worker, () => ['127.0.0.1']);
    await host.start();
  });
  afterEach(async () => { host.stop(); await rm(dir, { recursive: true, force: true }); });
  it('pins one device, authenticates the invitation scope, and retries a lost enrollment acknowledgment', async () => {
    const invitation = parseInvitation(await issue());
    const credential = createTeacherCredential(invitation);
    const altered = { ...invitation, scope: { ...invitation.scope, teacherName: '其他老师' } };
    await expect(enrollTeacher(altered, credential)).rejects.toBeInstanceOf(TeacherAccessError);
    await expect(enrollTeacher(invitation, credential)).resolves.toEqual(invitation.scope);
    await expect(enrollTeacher(invitation, credential)).resolves.toEqual(invitation.scope);
    const copied = createTeacherCredential(invitation);
    await expect(enrollTeacher(invitation, copied)).rejects.toBeInstanceOf(TeacherAccessError);
    await expect(checkTeacher(copied)).rejects.toBeInstanceOf(TeacherAccessError);
    const malicious = { ...invitation, hosts: ['example.com/path'] };
    expect(() => parseInvitation(invitationCode(malicious))).toThrow();
    expect(() => parseInvitation(invitationCode({ ...invitation, hosts: ['169.254.169.254'] }))).toThrow();
    expect(await readFile(join(dir,'teacher-room-v1.json'),'utf8')).not.toContain(invitation.secret);
  });
  it('delivers one scoped copy across retries and restart, creates one native todo, and returns the response', async () => {
    const { credential } = await enroll();
    const o = observation();
    await Promise.all([1,2].map(() => teacherRequest(credential, { op: 'deliver', observation: o })));
    await expect(teacherRequest(credential, { op: 'deliver', observation: { ...o, text: '改写' } })).rejects.toBeInstanceOf(TeacherObservationError);
    host.stop();
    host = new TeacherRoomHost(dir, worker, () => ['127.0.0.1']);
    await host.start();
    await teacherRequest(credential, { op: 'deliver', observation: o });
    const { items } = await host.list();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ studentId: 'student', classId, teacherName: '刘老师', status: 'delivered' });
    await Promise.all([1,2].map(() => host.followUp(classId, items[0].id, future)));
    const todos = [...db.values()].filter(e => e.kind === 'todo');
    expect(todos).toHaveLength(1);
    expect(todos[0].data).toMatchObject({ studentId: 'student', done: false, dueAt: future });
    expect(await teacherRequest(credential, { op: 'status', id: o.id })).toMatchObject({ status:'followup' });
    await host.reply(classId, items[0].id, '已当面表扬。');
    expect(db.get(todos[0].id)?.data.done).toBe(true);
    expect(await teacherRequest(credential, { op:'status', id: o.id })).toMatchObject({ status: 'replied', reply: '已当面表扬。' });
  });
  it('validates the remote student before the sender transmits the observation body', async () => {
    const { credential } = await enroll(), o = observation();
    const check = { op: 'status' as const, id: o.id, studentName: o.studentName, studentNo: o.studentNo };
    expect(await teacherRequest(credential,check)).toMatchObject({status:'unknown'});
    await expect(teacherRequest(credential,{ ...check, studentName:'其他学生' })).rejects.toBeInstanceOf(TeacherObservationError);
    await expect(teacherRequest(credential,{ ...check, studentNo:undefined })).rejects.toBeInstanceOf(TeacherObservationError);
    await teacherRequest(credential,{ op:'deliver', observation:o });
    put('other','student',{name:'其他学生',number:'100',classIds:[classId]});
    await expect(teacherRequest(credential,{ ...check, studentName:'其他学生', studentNo:'100' })).rejects.toBeInstanceOf(TeacherObservationError);
  });
  it.each(['delivered','followup','replied'] as const)('withdraws an observation at %s and preserves its shell and an edited todo', async status => {
    const { credential } = await enroll(), other = await enroll(), o = observation();
    await teacherRequest(credential,{ op:'deliver', observation:o });
    const item = (await host.list()).items[0];
    expect(await teacherRequest(other.credential,{op:'withdraw',id:o.id})).toMatchObject({status:'unknown'});
    if (status !== 'delivered') await host.followUp(classId,item.id,future);
    const todoId = await workstationId('teacher-followup',item.id);
    const todo = db.get(todoId);
    if (status === 'replied') {
      await host.reply(classId,item.id,'已观察。');
      put(todoId,'todo',{...db.get(todoId)!.data, content:'教师自己的后续计划'});
    } else if (todo) {
      put(todoId,'todo',{...todo.data, upstream:{ namespace:WORKBENCH_NAMESPACE,collection:'todos',value:{text:todo.data.content} }});
    }
    const result = { id:o.id,status:'withdrawn',reply:'' };
    expect(await teacherRequest(credential,{op:'withdraw',id:o.id})).toEqual(result);
    expect(await teacherRequest(credential,{op:'withdraw',id:o.id})).toEqual(result);
    expect(await teacherRequest(credential,{op:'deliver',observation:o})).toEqual(result);
    expect(await teacherRequest(credential,{op:'status',id:o.id})).toEqual(result);
    expect((await host.list()).items).toEqual([{...item, ...(status === 'delivered' ? {} : { dueDate:future }),
      text:'',note:'',reply:'',status:'withdrawn'}]);
    await expect(host.reply(classId,item.id,'继续回复')).rejects.toThrow('作废');
    await expect(host.followUp(classId,item.id)).rejects.toThrow('作废');
    if (status === 'delivered') expect(db.has(todoId)).toBe(false);
    if (status === 'followup') {
      expect(db.get(todoId)?.data).toMatchObject({done:false, dueAt:future,
        content:'原观察已作废，请确认是否继续跟进。', upstream:{value:{text:'原观察已作废，请确认是否继续跟进。'}}});
    }
    if (status === 'replied') expect(db.get(todoId)?.data).toMatchObject({done:true,content:'教师自己的后续计划',dueAt:future});
    expect(await readFile(join(dir,'teacher-room-v1.json'),'utf8')).not.toContain(o.text);
    expect(await readFile(join(dir,'teacher-room-v1.json'),'utf8')).not.toContain(o.note);
  });
  it('requires a unique number and current enrolled student on every read and write', async () => {
    const { credential } = await enroll(), o = observation();
    await expect(teacherRequest(credential, { op: 'deliver', observation: { ...o, studentNo: '999' } })).rejects.toBeInstanceOf(TeacherObservationError);
    put('duplicate', 'student', { number: '007', name: '不同姓名', classIds: [classId] });
    await expect(teacherRequest(credential, { op: 'deliver', observation: o })).rejects.toBeInstanceOf(TeacherObservationError);
    db.delete('duplicate');
    await teacherRequest(credential, { op: 'deliver', observation: o });
    const item = (await host.list(classId)).items[0];
    put('student', 'student', { number: '007', name: '王宁', classIds: ['other'] });
    put('reassigned', 'student', { number: '007', name: '王宁', classIds: [classId] });
    expect((await host.list()).items).toEqual([]);
    await expect(host.reply(classId, item.id, '已跟进')).rejects.toBeInstanceOf(TeacherObservationError);
    await expect(teacherRequest(credential, { op:'status', id:o.id })).rejects.toBeInstanceOf(TeacherObservationError);
  });
  it('isolates teachers sharing the same class, remembers cancellations, revokes invited and paired access', async () => {
    const { credential, invitation } = await enroll(), other = await enroll(), o = observation();
    await teacherRequest(credential, { op: 'cancel', id: o.id });
    expect(await teacherRequest(credential, { op:'deliver', observation:o })).toMatchObject({status:'cancelled'});
    expect(await teacherRequest(other.credential,{ op:'status', id:o.id })).toMatchObject({status:'unknown'});
    await teacherRequest(other.credential, { op:'deliver', observation:o });
    await host.revoke(classId, invitation.id);
    await expect(checkTeacher(credential)).rejects.toBeInstanceOf(TeacherAccessError);
    const pending = parseInvitation(await issue());
    await host.revoke(classId,pending.id);
    await expect(enrollTeacher(pending, createTeacherCredential(pending))).rejects.toBeInstanceOf(TeacherAccessError);
    expect((await host.list()).items).toHaveLength(1);
    await host.revoke(classId,other.invitation.id);
    expect((await host.list()).items).toHaveLength(0);
  });
  it('expires unused invitations after 24 hours and keeps established membership within its term', async () => {
    const unused = parseInvitation(await issue()), { credential } = await enroll();
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Date.now() + 25 * 60 * 60 * 1000);
      await expect(enrollTeacher(unused, createTeacherCredential(unused))).rejects.toBeInstanceOf(TeacherAccessError);
      await expect(checkTeacher(credential)).resolves.toMatchObject({ classId });
    } finally { vi.useRealTimers(); }
  });
  it('consumes each server challenge once and rejects stale requests after restart', async () => {
    const { credential } = await enroll();
    const url = 'http://127.0.0.1:' + TEACHER_PORT + teacherPath + credential.id;
    const headers = { connection: 'close' };
    const challenge = await (await fetch(url, { headers })).text();
    const payload = seal(credential.key, 'teacher-request:' + credential.id + ':' + challenge,
      { nonce: 'a'.repeat(32), action: { op: 'check' } });
    const packet = { method: 'POST', headers, body: JSON.stringify({ publicKey: credential.publicKey, challenge, payload }) };
    expect((await fetch(url, packet)).status).toBe(200);
    expect((await fetch(url, packet)).status).toBe(403);
    host.stop();
    host = new TeacherRoomHost(dir, worker, () => ['127.0.0.1']);
    await host.start();
    expect((await fetch(url, packet)).status).toBe(403);
  });
  it('rechecks the assigned homeroom, term dates, and current teacher identity', async () => {
    let { credential } = await enroll();
    await set('termEnd', '2000-01-01');
    await expect(checkTeacher(credential)).rejects.toBeInstanceOf(TeacherAccessError);
    await set('termEnd', future);
    await set('term','另一学期');
    await expect(checkTeacher(credential)).rejects.toBeInstanceOf(TeacherAccessError);
    await set('term','秋学期');
    await expect(checkTeacher(credential)).rejects.toBeInstanceOf(TeacherAccessError);
    credential = (await enroll()).credential;
    await set('teacher',{name:'新班主任'});
    await expect(checkTeacher(credential)).rejects.toBeInstanceOf(TeacherAccessError);
    await set('teacher',{name:'黄老师'});
    credential = (await enroll()).credential;
    await set('hr','other');
    await expect(checkTeacher(credential)).rejects.toBeInstanceOf(TeacherAccessError);
    expect((await host.list(classId)).members).toEqual([]);
    await set('hr',rawClassId);
    await expect(checkTeacher(credential)).rejects.toBeInstanceOf(TeacherAccessError);
    cls().data.archived = true;
    await expect(issue()).rejects.toBeInstanceOf(TeacherAccessError);
  });
});
