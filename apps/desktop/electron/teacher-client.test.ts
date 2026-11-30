// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { workbenchToEntities, type Entity } from '@classmemo/shared';
import { inspectTeacherInvitation, TeacherClient } from './teacher-client';
import {
  invitationCode, newKeyPair, TeacherAccessError, TeacherObservationError, type SharedObservation, type TeacherAction, type TeacherCredential,
  type TeacherReceipt,
} from './teacher-room-wire';

describe('private device outbox', () => {
  let dir: string;
  const memberId = 'a'.repeat(32);
  function makeInvite() {
    return { id: memberId, secret: randomBytes(32).toString('base64url'), publicKey: newKeyPair().publicKey,
      hosts: ['127.0.0.1'], scope: { classId: 'host', className: '二班', teacherName: '李老师', homeroomName: '张老师',
        subject: '数学', term: '秋季', expiresAt: '2099-12-31' } };
  }
  async function fixture() {
    const saved = { id: 'r1', cid: 'class', sid: 's', reason: '主动解释了两种解法', detail: 'PRIVATE DETAIL', date: '2026-11-27',
      text: '主动解释了两种解法：PRIVATE DETAIL', type: '表扬', source: 'classmemo-praise' };
    const rows = await workbenchToEntities({
      classes: [{ id: 'class', name: '二班', students: [{ id:'s', no: '001', name: '小舟', note: 'PRIVATE STUDENT' }] }],
      records: [saved], settings: { teacher: { name:'李老师', subject: '数学、科学' }, term: '秋季' },
    }, {}, []);
    const db = new Map<string, Entity>();
    for (const [id, row] of rows) db.set(id, { ...row, revision: 1, updatedAt: '' });
    const worker = {
      async request<T>(method: string, p: Record<string, any> = {}) {
        if (method === 'entity.get') return structuredClone(db.get(p.id) || null) as T;
        if (method === 'entity.list') {
          const items = [...db.values()].filter(e => e.kind === p.kind && (e.data.classIds as string[]).includes(p.classId));
          return structuredClone({ items, total: items.length }) as T;
        }
        throw Error(method);
      },
    };
    const invite = makeInvite();
    const received = new Map<string, SharedObservation>();
    const receipts = new Map<string, TeacherReceipt>();
    const online = { value: true, revoked: false, loseAck: false };
    const guard = () => {
      if (!online.value) throw Error('offline');
      if (online.revoked) throw new TeacherAccessError();
    };
    const wire = {
      enrollTeacher: vi.fn(async () => { guard(); return invite.scope; }),
      checkTeacher: vi.fn(async () => { guard(); return invite.scope; }),
      teacherRequest: vi.fn(async (_c: TeacherCredential, a: TeacherAction): Promise<TeacherReceipt> => {
        guard();
        if (a.op === 'deliver') {
          const o = a.observation;
          if (!receipts.has(o.id)) {
            received.set(o.id, o);
            receipts.set(o.id, { id: o.id, status:'delivered', reply: '' });
          }
          if (online.loseAck) { online.loseAck = false; throw Error('ack lost'); }
          return receipts.get(o.id)!;
        }
        if (a.op === 'withdraw' && received.has(a.id)) {
          receipts.set(a.id, { id: a.id, status: 'withdrawn', reply: '' });
        }
        if (a.op === 'cancel' && !receipts.has(a.id)) receipts.set(a.id, { id:a.id, status:'cancelled', reply: '' });
        return receipts.get(a.id) || { id:a.id, status: 'unknown', reply: '' };
      }),
    };
    const restart = () => new TeacherClient(dir, worker, wire);
    const client = restart();
    const enroll = () => client.join(invitationCode(invite), 'class');
    const preview = () => client.preview(memberId, 'r1');
    return { client, restart, enroll, preview, saved, online, wire, db, invite, receipts, received };
  }
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'teacher-client-')); });
  afterEach(async () => { vi.useRealTimers(); await rm(dir, { recursive: true, force: true }); });
  it('persists the pairing key across offline enrollment and returns only public source fields', async () => {
    const f = await fixture();
    f.online.value = false;
    expect((await f.enroll()).status).toBe('joining');
    await expect(f.preview()).rejects.toThrow('有效');
    f.online.value = true;
    const fresh = f.restart();
    expect((await fresh.sync()).memberships[0].status).toBe('active');
    expect(f.wire.enrollTeacher.mock.calls[0]).toEqual(f.wire.enrollTeacher.mock.calls[1]);
    const preview = await fresh.preview(memberId, 'r1');
    expect(preview).toMatchObject({ studentName: '小舟', studentNo: '001', text: f.saved.reason, date: f.saved.date,
      subject: '数学', homeroomName: '张老师', teacherName: '李老师' });
    expect(f.received.size).toBe(0);
    const sent = await fresh.send(preview.token, true, '下次再观察');
    expect(sent.status).toBe('delivered');
    expect(f.received.get(sent.id)).toEqual({ id: sent.id, studentNo: '001', studentName: '小舟', date: f.saved.date,
      text: f.saved.reason, note: '下次再观察', followUp: true });
    expect(JSON.stringify(await fresh.state())).not.toMatch(/PRIVATE|credential|secret|publicKey/);
    expect(await readFile(join(dir,'teacher-outbox.json'), 'utf8')).not.toContain(f.invite.secret);
  });
  it('rechecks both local identities before sending and excludes edited summaries and drafts', async () => {
    const f = await fixture();
    await f.enroll();
    const draft = await f.preview();
    const event = f.db.get('r1')!;
    event.data.summary = 'AI DRAFT';
    await expect(f.client.send(draft.token, false, '')).rejects.toThrow();
    event.data.summary = f.saved.text;
    const student = f.db.get('s')!;
    student.data.classIds = ['other'];
    await expect(f.preview()).rejects.toThrow();
    student.data.classIds = ['class'];
    f.db.set('duplicate', { ...student, id:'duplicate' });
    await expect(f.preview()).rejects.toThrow('唯一学号');
    f.db.delete('duplicate');
    student.data.name = '不同学生';
    await expect(f.client.send(draft.token, false, '')).rejects.toThrow('重新预览');
    expect(f.received.size).toBe(0);
  });
  it('pauses a changed queued observation on reconnection and allows fresh confirmation', async () => {
    const f = await fixture();
    await f.enroll();
    f.online.value = false;
    const queued = await f.client.send((await f.preview()).token, false, '');
    expect(queued.status).toBe('queued');
    f.db.get('s')!.data.name = '周同学';
    f.online.value = true;
    const client = f.restart();
    expect((await client.sync()).outbox[0]).toMatchObject({ status: 'paused', text:'', note:'', reply:'' });
    expect(f.received.size).toBe(0);
    const next = await client.preview(memberId, 'r1');
    expect((await client.send(next.token, false, '')).status).toBe('delivered');
    expect(f.received.size).toBe(1);
  });
  it('recovers a lost acknowledgement after restart and fetches a reply for the original event', async () => {
    const f = await fixture();
    await f.enroll();
    const draft = await f.preview();
    f.online.loseAck = true;
    const [a,b] = await Promise.all([f.client.send(draft.token, true, '请跟进'), f.client.send(draft.token, true, '请跟进')]);
    expect(a.id).toBe(b.id);
    expect(a.status).toBe('queued');
    const renewed = f.restart();
    expect((await renewed.sync()).outbox).toMatchObject([{ id: a.id, status:'delivered' }]);
    f.receipts.set(a.id, { id:a.id, status:'replied', reply:'已当面表扬' });
    expect((await renewed.sync()).outbox).toMatchObject([{ eventId:'r1', studentId: 's', status:'replied', reply:'已当面表扬' }]);
    expect(f.wire.teacherRequest.mock.calls.filter(([,a]) => a.op === 'deliver')).toHaveLength(1);
    f.online.revoked = true;
    const state = await renewed.sync();
    expect(state.memberships[0].status).toBe('paused');
    expect(state.outbox[0]).toMatchObject({ status:'paused', text:'', reply:'', note:'' });
    expect(await readFile(join(dir,'teacher-outbox.json'),'utf8')).not.toMatch(/"credential"|已当面表扬|请跟进/);
  });
  it('cancels offline intents and distinguishes still-queued from already delivered after lost acknowledgement', async () => {
    const f = await fixture();
    await f.enroll();
    f.online.value = false;
    const draft = await f.preview();
    const first = await f.client.send(draft.token, true, '下周观察');
    await f.client.cancel(first.id);
    expect((await f.client.send(draft.token, true, '下周观察')).status).toBe('cancelled');
    f.online.value = true;
    expect((await f.client.sync()).outbox[0].status).toBe('cancelled');
    expect(f.received.size).toBe(0);
    f.online.loseAck = true;
    const submitted = await f.client.send((await f.preview()).token, false, '');
    f.online.value = false;
    await f.client.cancel(submitted.id);
    expect((await f.client.state()).outbox[0].status).toBe('cancelling');
    f.online.value = true;
    expect((await f.restart().sync()).outbox[0]).toMatchObject({ id: submitted.id, status:'delivered', text: f.saved.reason });
    expect(f.received.size).toBe(1);
  });
  it('checks the receiving roster before any observation text leaves the sender', async () => {
    const f = await fixture();
    await f.enroll();
    f.wire.teacherRequest.mockImplementationOnce(async () => { throw new TeacherObservationError(); });
    const row = await f.client.send((await f.preview()).token, true, '下周再观察');
    expect(row).toMatchObject({ status:'paused', text:'', note:'' });
    expect(f.wire.teacherRequest.mock.calls.map(([, action]) => action)).toEqual([
      { op:'status', id:row.id, studentNo:'001', studentName:'小舟' },
    ]);
    expect((await f.client.state()).memberships[0].status).toBe('active');
  });
  it('requires explicit withdrawal after delivery, retries offline and keeps the original local event', async () => {
    const f = await fixture();
    await f.enroll();
    f.online.value = false;
    const draft = await f.preview();
    const row = await f.client.send(draft.token, true, '下周再观察');
    await expect(f.client.withdraw(row.id)).rejects.toThrow('仅能作废');
    f.online.value = true;
    expect((await f.client.sync()).outbox[0].status).toBe('delivered');
    expect(f.wire.teacherRequest.mock.calls.find(([,a]) => a.op === 'status')![1]).toMatchObject({
      op: 'status', studentNo:'001', studentName:'小舟',
    });
    f.receipts.set(row.id, { id:row.id, status:'replied', reply:'已跟进' });
    expect((await f.client.sync()).outbox[0].reply).toBe('已跟进');
    await expect(f.client.cancel(row.id)).rejects.toThrow('已收到');
    expect(f.wire.teacherRequest.mock.calls.some(([,a]) => a.op === 'withdraw')).toBe(false);
    f.online.value = false;
    await f.client.withdraw(row.id);
    expect((await f.client.state()).outbox[0]).toMatchObject({ status:'withdrawing', text:'', reply:'' });
    f.online.value = true;
    const fresh = f.restart();
    expect((await fresh.sync()).outbox[0]).toMatchObject({ status:'withdrawn', eventId:'r1', text:'', reply:'', note:'' });
    await fresh.withdraw(row.id);
    expect(f.received.size).toBe(1);
    expect(f.db.get('r1')!.data.summary).toBe(f.saved.text);
    expect(await readFile(join(dir,'teacher-outbox.json'),'utf8')).not.toMatch(/已跟进|下周再观察/);
  });
  it('checks the saved teacher identity, subject and configured term at pairing and when offline', async () => {
    const f = await fixture();
    const profile = [...f.db.values()].find(row => row.data.key === 'teacher')!;
    const term = [...f.db.values()].find(row => row.data.key === 'term')!;
    expect(inspectTeacherInvitation(invitationCode(f.invite))).toEqual(f.invite.scope);
    profile.data.value = { name: '其他老师', subject: '数学' };
    await expect(f.enroll()).rejects.toThrow('教师姓名');
    profile.data.value = { name: '李老师', subject: '英语' };
    await expect(f.enroll()).rejects.toThrow('学科');
    profile.data.value = { name: '李老师', subject: '数学' };
    await f.enroll();
    const draft = await f.preview();
    f.online.value = false;
    await f.client.send(draft.token, true, '留意下一节课');
    term.data.value = '春季';
    const state = await f.client.state();
    expect(state.memberships[0]).toMatchObject({ status: 'paused', reason: expect.stringContaining('学期') });
    expect(state.outbox[0]).toMatchObject({ status: 'paused', text:'', note:'' });
  });
  it('expires a membership offline without making another remote request', async () => {
    const f = await fixture();
    await f.enroll();
    const draft = await f.preview();
    f.online.value = false;
    await f.client.send(draft.token, false, '');
    const calls = f.wire.teacherRequest.mock.calls.length;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2100-01-02T12:00:00Z'));
    expect((await f.restart().sync()).memberships[0]).toMatchObject({ status: 'paused', reason:'本次任教授权已到期。' });
    expect(f.wire.teacherRequest.mock.calls.length).toBe(calls);
    expect(await readFile(join(dir,'teacher-outbox.json'),'utf8')).not.toContain(f.saved.reason);
  });
  it('honors a cancellation received while a retry is checking for lost acknowledgements', async () => {
    const f = await fixture();
    await f.enroll();
    f.online.value = false;
    const draft = await f.preview();
    const row = await f.client.send(draft.token, false, '');
    f.online.value = true;
    let checking!: () => void;
    let resume!: () => void;
    const started = new Promise<void>(r => { checking = r; });
    const wait = new Promise<void>(r => { resume = r; });
    f.wire.teacherRequest.mockImplementationOnce(async () => {
      checking();
      await wait;
      return { id: row.id, status:'unknown', reply:'' };
    });
    const retry = f.client.sync();
    await started;
    const cancelled = f.client.cancel(row.id);
    resume();
    await Promise.all([cancelled, retry]);
    expect((await f.client.state()).outbox[0].status).toBe('cancelled');
    expect(f.received.size).toBe(0);
  });
  it('disconnects the local membership and removes reusable keys and pending contents', async () => {
    const f = await fixture();
    await f.enroll();
    const draft = await f.preview();
    f.online.value = false;
    await f.client.send(draft.token, false, '');
    await f.client.disconnect(memberId);
    f.online.value = true;
    expect((await f.restart().sync()).outbox[0]).toMatchObject({ status:'paused', text:'' });
    expect(await readFile(join(dir,'teacher-outbox.json'),'utf8')).not.toMatch(/"credential"|主动解释/);
    expect(f.received.size).toBe(0);
    await expect(f.preview()).rejects.toThrow();
  });
});
