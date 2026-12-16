// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { workbenchToEntities, workstationId, type Entity } from '@classmemo/shared';
import { TeacherClient } from './teacher-client';
import { parseTeacherPackage } from './teacher-package';
import { TeacherRoomHost } from './teacher-room-host';
import { parseInvitation } from './teacher-room-wire';

async function workspace(id: string, host: boolean) {
  const event = { id: 'event', cid: id, sid: 'student', source: 'classmemo-praise', date: '2026-09-01',
    type: '表扬', reason: '示范解题步骤', detail: '不应分享', text: '示范解题步骤：不应分享' };
  const rows = await workbenchToEntities({
    classes: [{ id, name:'测试班', students:[{ id:'student', name:'测试同学', no:'01' }] }],
    settings: { teacher: { name:host ? '班主任甲' : '任课乙', subject:'数学' }, hr:host ? id : '', term:'初一上学期' },
    records: host ? [] : [event],
  }, {}, []);
  const db = new Map<string, Entity>();
  for (const [id, row] of rows) db.set(id, { ...row, revision: 1, changeId:'rev-1', updatedAt: '' });
  const worker = {
    async request<T>(method: string, p: Record<string, any> = {}): Promise<T> {
      if (method === 'entity.get') return structuredClone(db.get(p.id) || null) as T;
      if (method === 'entity.list') {
        const items = [...db.values()].filter(e => e.kind === p.kind && (!p.classId || (e.data.classIds as string[]).includes(p.classId)));
        return structuredClone({ items, total: items.length }) as T;
      }
      if (method === 'entity.batch') {
        expect(p.operations).toEqual([]);
        for (const guard of p.preconditions) expect(db.get(guard.id)?.changeId).toBe(guard.changeId);
        return {} as T;
      }
      throw Error('unexpected method');
    },
  };
  return { db, worker };
}

const yes = async () => true;
const no = async () => false;

describe('file-only teacher collaboration in independent workspaces', () => {
  let dir: string, host: TeacherRoomHost, client: TeacherClient, hostDb: Map<string, Entity>, sender: Awaited<ReturnType<typeof workspace>>;
  let code: string, grant: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'cm-offline-teachers-'));
    const room = await workspace('host', true);
    hostDb = room.db;
    host = new TeacherRoomHost(dir, room.worker, () => []);
    await host.start();
    sender = await workspace('local', false);
    client = new TeacherClient(join(dir, 'sender'), sender.worker);
    code = await host.issue({ classId:'host', teacherName:'任课乙', subject:'数学', term:'初一上学期', expiresAt:'2099-01-01', offline:true });
    expect(parseInvitation(code).hosts).toEqual([]);
    const view = await client.join(code, 'local');
    expect(view.status).toBe('joining');
    grant = view.id;
  });
  afterEach(async () => {
    vi.useRealTimers();
    host.stop();
    await rm(dir, { recursive:true, force:true });
  });
  async function pair() {
    const file = await client.exportPackage('enroll', grant);
    const ack = await host.importPackage(parseTeacherPackage(file), yes);
    await client.importPackage(parseTeacherPackage(ack!), yes);
    expect((await client.state()).memberships[0].status).toBe('active');
  }
  async function share() {
    const draft = await client.preview(grant, 'event');
    const queued = await client.send(draft.token, true, '跟进说明');
    expect(queued.status).toBe('queued');
    const body = await client.exportPackage('action', queued.id);
    expect(body).not.toMatch(/跟进说明|示范解题步骤|测试同学|班主任甲|不应分享|数学/);
    return { id: queued.id, packet:parseTeacherPackage(body) };
  }
  it('requires a confirmed one-device pairing and rejects another workspace, another peer and expired invitations', async () => {
    const competing = new TeacherClient(join(dir,'other'), sender.worker);
    await competing.join(code,'local');
    const file = await client.exportPackage('enroll', grant);
    expect(file).not.toContain(parseInvitation(code).secret);
    const packet = parseTeacherPackage(file);
    expect(await host.importPackage(packet, no)).toBeUndefined();
    await expect(client.preview(grant,'event')).rejects.toThrow();
    const ack = await host.importPackage(packet, yes);
    await expect(competing.importPackage(parseTeacherPackage(ack!), yes)).rejects.toThrow();
    await expect(host.importPackage(parseTeacherPackage(await competing.exportPackage('enroll', grant)), yes)).rejects.toThrow();
    const other = new TeacherRoomHost(join(dir, 'unrelated'), sender.worker, () => []);
    await expect(other.importPackage(packet, yes)).rejects.toThrow();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2100-01-01'));
    await expect(client.importPackage(parseTeacherPackage(ack!), yes)).rejects.toThrow();
  });
  it('round trips an approved observation, persists feedback and ignores duplicate and stale receipts', async () => {
    await pair();
    const { packet } = await share();
    const ack = await host.importPackage(packet, yes);
    await host.importPackage(packet, yes);
    const inbox = (await host.list()).items;
    expect(inbox).toHaveLength(1);
    expect(inbox[0]).toMatchObject({ text:'示范解题步骤', note:'跟进说明', studentName:'测试同学' });
    expect(JSON.stringify(inbox)).not.toContain('不应分享');
    await host.reply('host', inbox[0].id, '已跟进');
    const reply = await host.exportReceipt(inbox[0].id);
    expect(reply).not.toContain('已跟进');
    const fresh = new TeacherClient(join(dir,'sender'), sender.worker);
    await fresh.importPackage(parseTeacherPackage(reply), yes);
    await fresh.importPackage(parseTeacherPackage(ack!), yes);
    expect((await fresh.state()).outbox[0]).toMatchObject({ status:'replied', reply:'已跟进' });
    const id = (await fresh.state()).outbox[0].id;
    await fresh.withdraw(id);
    const withdrawal = await fresh.exportPackage('action', id);
    const last = await host.importPackage(parseTeacherPackage(withdrawal), yes);
    await fresh.importPackage(parseTeacherPackage(last!), yes);
    await fresh.importPackage(parseTeacherPackage(reply), yes);
    await host.importPackage(packet, yes);
    expect((await host.list()).items[0]).toMatchObject({ status:'withdrawn', text:'', reply:'' });
    expect((await fresh.state()).outbox[0]).toMatchObject({ status:'withdrawn', text:'', reply:'' });
  });
  it('rejects a changed source, a tampered file, an invalid roster and a revoked authorization', async () => {
    await pair();
    const { id, packet } = await share();
    sender.db.get('student')!.data.number = 'changed';
    await expect(client.exportPackage('action', id)).rejects.toThrow();
    await expect(host.importPackage({ ...packet, payload: 'aa' + packet.payload.slice(2) + 'A' }, yes)).rejects.toThrow();
    await expect(host.importPackage({ ...packet, kind: 'enroll' }, yes)).rejects.toThrow();
    hostDb.get('student')!.data.name = '新同学';
    await expect(host.importPackage(packet, yes)).rejects.toThrow();
    hostDb.get('student')!.data.name = '测试同学';
    await host.revoke('host', grant);
    await expect(host.importPackage(packet, yes)).rejects.toThrow();
    expect((await host.list()).items).toEqual([]);
  });
  it('records cancellation before a delayed file arrives and never displays the cancelled observation', async () => {
    await pair();
    const { id, packet } = await share();
    await client.cancel(id);
    const cancellation = await client.exportPackage('action', id);
    const ack = await host.importPackage(parseTeacherPackage(cancellation), yes);
    await client.importPackage(parseTeacherPackage(ack!), yes);
    await host.importPackage(packet, yes);
    expect((await host.list()).items).toEqual([]);
    expect((await client.state()).outbox[0].status).toBe('cancelled');
  });
  it('rechecks active class authorization after the import confirmation', async () => {
    await pair();
    const { packet } = await share();
    const key = await workstationId('extension', 'settings', 'hr');
    await expect(host.importPackage(packet, async () => { hostDb.get(key)!.data.value = 'another-class'; return true; })).rejects.toThrow();
    expect((await host.list()).items).toEqual([]);
  });
});
