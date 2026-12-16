import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { allHomeworkRows, workbenchRawId, workstationId, WORKBENCH_NAMESPACE, type Entity, type TeacherMember, type TeacherInboxItem } from '@classmemo/shared';
import type { WorkerClient } from './worker-client';
import { seal, unseal } from './homework-wire';
import { decodeTeacherPackage, encodeTeacherPackage, type ConfirmImport, type TeacherPackage } from './teacher-package';
import {
  channelKey, grantId, invitationCode, maxPacket, newKeyPair, observationId, privateHost, publicKeyValid,
  shortText, TEACHER_PORT, teacherPath, TeacherAccessError, TeacherObservationError, validDate, validScope,
  type SharedObservation, type TeacherReceipt, type TeacherScope,
} from './teacher-room-wire';

export type { TeacherMember, TeacherInboxItem } from '@classmemo/shared';
export type TeacherIssue = Omit<TeacherScope, 'className' | 'homeroomName'> & { homeroomName?: string; offline?: boolean };
interface Grant {
  id: string;
  scope: TeacherScope;
  privateKey: string;
  invitationHash: string;
  inviteUntil: number;
  hrVersion: string;
  termVersion?: string;
  revoked?: boolean;
  peer?: string;
  offline?: boolean;
}
interface InboxRecord {
  grant: string;
  sourceId: string;
  item: TeacherInboxItem;
}
interface RoomStore {
  grants: Grant[];
  inbox: InboxRecord[];
  cancelled: { grant: string; id: string }[];
}
interface Homeroom {
  cls: Entity;
  hr: Entity;
  profile: Entity;
  term?: Entity;
  start?: Entity;
  end?: Entity;
}
const localDate = () => {
  const d = new Date();
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
};
function lanHosts() {
  return [...new Set(Object.values(networkInterfaces()).flat().filter(n => n && !n.internal && privateHost(n.address))
    .map(n => n!.address))].slice(0, 8);
}
const hash = (s: string) => createHash('sha256').update(s).digest();
const sameScope = (a: TeacherScope, b: TeacherScope) =>
  validScope(b) && (Object.keys(a) as (keyof TeacherScope)[]).every(k => a[k] === b[k]);

function profileName(row: Entity) {
  const value = row.data.value;
  if (value && typeof value === 'object' && 'name' in value && shortText(value.name, 128)) return value.name;
  return '';
}
const version = (row: Entity) => row.changeId || 'revision-' + row.revision;
function grantState(g: Grant, room: Homeroom): TeacherMember['state'] {
  const today = localDate();
  if (g.revoked || g.hrVersion !== version(room.hr) || profileName(room.profile) !== g.scope.homeroomName) return 'revoked';
  if (g.termVersion !== (room.term && version(room.term)) || (room.term?.data.value && room.term.data.value !== g.scope.term)) return 'expired';
  if (today > g.scope.expiresAt || (room.end?.data.value && today > room.end.data.value)
      || (room.start?.data.value && today < room.start.data.value) || (!g.peer && Date.now() >= g.inviteUntil)) return 'expired';
  return g.peer ? 'active' : 'invited';
}
function checkedObservation(raw: SharedObservation): SharedObservation {
  if (!raw || !observationId(raw.id) || !shortText(raw.studentNo, 128) || !shortText(raw.studentName, 160)
      || typeof raw.text !== 'string' || !raw.text.trim() || raw.text.length > 8000 || !validDate(raw.date)
      || typeof raw.followUp !== 'boolean' || typeof raw.note !== 'string' || raw.note.length > 2000 || (!raw.followUp && raw.note))
    throw new TeacherObservationError('分享内容不完整，或超过长度限制。');
  const { id, studentNo, studentName, text, date, followUp, note } = raw;
  return { id, studentNo, studentName, text, date, followUp, note };
}
function followUpContent(item: TeacherInboxItem) {
  return item.studentName + ' · ' + item.subject + '跟进：' + (item.note || item.text);
}
const receipt = (r: InboxRecord): TeacherReceipt => ({ id: r.sourceId, status: r.item.status, reply: r.item.reply });
function scopeGuards(room: Homeroom, student: Entity) {
  return [room.cls, room.hr, room.profile, room.term, room.start, room.end, student]
    .filter((e): e is Entity => !!e).map(e => ({ id: e.id, changeId: e.changeId }));
}

export class TeacherRoomHost {
  private store: RoomStore = { grants: [], inbox: [], cancelled: [] };
  private readonly path: string;
  private serial: Promise<unknown> = Promise.resolve();
  private readonly servers = new Map<string, Server>();
  private stopped = false;
  private retry?: ReturnType<typeof setTimeout>;
  private readonly challenges = new Map<string, { grant: string; expires: number }>();
  constructor(dir: string, private readonly worker: Pick<WorkerClient, 'request'>,
    private readonly addresses: () => string[] = lanHosts) {
    this.path = join(dir, 'teacher-room-v1.json');
  }
  start() {
    return this.run(async () => {
      try { this.store = JSON.parse(await readFile(this.path, 'utf8')); }
      catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
      if (this.store.grants.length) {
        const room = await this.homeroom();
        if (room && this.store.grants.some(g => !g.offline && g.scope.classId === room.cls.id
            && ['active','invited'].includes(grantState(g, room)))) await this.resume();
      }
    });
  }
  private async resume() {
    try { await this.listen(); }
    catch { if (!this.stopped) this.retry = setTimeout(() => { void this.run(() => this.resume()); }, 15_000); }
  }
  private run<T>(work: () => Promise<T>): Promise<T> {
    const result = this.serial.then(work);
    this.serial = result.catch(() => {});
    return result;
  }
  private async save(next: RoomStore) {
    await writeFile(this.path + '.tmp', JSON.stringify(next), { mode: 0o600 });
    await rename(this.path + '.tmp', this.path);
    this.store = next;
  }
  private async setting(key: string) {
    const id = await workstationId('extension', 'settings', key);
    const e = await this.worker.request<Entity | null>('entity.get', { id });
    if (e && !e.deletedAt && e.kind === 'workstation' && e.data.namespace === WORKBENCH_NAMESPACE
        && e.data.collection === 'settings' && e.data.key === key) return e;
  }
  private async homeroom(classId?: string): Promise<Homeroom | undefined> {
    const [hr, profile, term, start, end] = await Promise.all(
      ['hr', 'teacher', 'term', 'termStart', 'termEnd'].map(k => this.setting(k)),
    );
    if (!hr || !profile || !hr.data.value || !profileName(profile)) return;
    const cls = classId ? await this.worker.request<Entity | null>('entity.get', { id: classId }) :
      (await allHomeworkRows(this.worker.request.bind(this.worker), { kind: 'class' }))
        .find(c => workbenchRawId(c) === hr.data.value);
    if (!cls || cls.kind !== 'class' || cls.deletedAt || cls.data.archived || workbenchRawId(cls) !== hr.data.value) return;
    return { cls, hr, profile, term, start, end };
  }
  private async roster(room: Homeroom) {
    const rows = await allHomeworkRows(this.worker.request.bind(this.worker), { kind: 'student', classId: room.cls.id });
    const byNumber = new Map<string, Entity | null>();
    for (const s of rows) {
      if (s.kind !== 'student' || s.deletedAt || !Array.isArray(s.data.classIds) || !s.data.classIds.includes(room.cls.id)) continue;
      const number = String(s.data.number ?? '').trim();
      if (number) byNumber.set(number, byNumber.has(number) ? null : s);
    }
    return byNumber;
  }
  private checkedStudent(roster: Map<string, Entity | null>, o: Pick<SharedObservation, 'studentNo' | 'studentName'>, expectedId?: string) {
    const student = roster.get(o.studentNo);
    if (!student || String(student.data.name).trim() !== o.studentName || (expectedId && expectedId !== student.id))
      throw new TeacherObservationError();
    return student;
  }
  issue(input: TeacherIssue) {
    return this.run(async () => {
      if (!input || !shortText(input.classId, 256)) throw new TeacherAccessError();
      const room = await this.homeroom(input.classId);
      if (!room) throw new TeacherAccessError('请先在设置中指定本人担任班主任的班级和教师姓名。');
      const name = profileName(room.profile);
      const scope: TeacherScope = { classId: room.cls.id, className: String(room.cls.data.name), homeroomName: name,
        teacherName: input.teacherName, subject: input.subject, term: input.term, expiresAt: input.expiresAt };
      if (input.homeroomName && input.homeroomName !== name) throw new TeacherAccessError();
      if (!validScope(scope) || (room.term?.data.value && input.term !== room.term.data.value)
          || (room.end?.data.value && input.expiresAt > room.end.data.value) || input.expiresAt < localDate()
          || (room.start?.data.value && localDate() < room.start.data.value))
        throw Error('请核对任课老师、学科、当前学期和本学期内的授权截止日期。');
      const hosts = input.offline === true ? [] : await this.listen();
      const { publicKey, privateKey } = newKeyPair();
      const id = randomBytes(16).toString('hex'), secret = randomBytes(32).toString('base64url');
      const g: Grant = { id, scope, privateKey, offline: !hosts.length, invitationHash: hash(secret).toString('hex'), hrVersion: version(room.hr),
        termVersion: room.term && version(room.term), inviteUntil: Date.now() + 24 * 60 * 60 * 1000 };
      await this.save({ ...this.store, grants: [...this.store.grants, g] });
      return invitationCode({ id, hosts, publicKey, secret, scope });
    });
  }
  list(classId?: string) {
    return this.run(async () => {
      const members: TeacherMember[] = [], items: TeacherInboxItem[] = [];
      if (!this.store.grants.length) return { members, items };
      const room = await this.homeroom(classId);
      if (!room) return { members, items };
      const grants = this.store.grants.filter(g => g.scope.classId === room.cls.id);
      const active = new Set<string>();
      for (const g of grants) {
        const state = grantState(g, room);
        members.push({ ...g.scope, id: g.id, state, ...(g.offline && { offline: true }) });
        if (state === 'active') active.add(g.id);
      }
      const inbox = this.store.inbox.filter(r => active.has(r.grant));
      if (inbox.length) {
        const roster = await this.roster(room);
        for (const { item } of inbox) {
          const student = roster.get(item.studentNo);
          if (student?.id === item.studentId && String(student.data.name).trim() === item.studentName) items.push({ ...item });
        }
      }
      return { members, items: items.reverse() };
    });
  }
  revoke(classId: string, memberId: string) {
    return this.run(async () => {
      const g = this.store.grants.find(g => g.id === memberId && g.scope.classId === classId);
      if (!g || !await this.homeroom(classId)) throw new TeacherAccessError();
      await this.save({ ...this.store, grants: this.store.grants.map(row => row === g ? { ...row, revoked: true } : row) });
    });
  }
  private async authorize(g: Grant, peer: string, action: any) {
    if (g.revoked || !action) throw new TeacherAccessError();
    if (action.op === 'enroll') {
      if ((g.peer && g.peer !== peer) || !shortText(action.secret, 64)
          || !timingSafeEqual(hash(action.secret), Buffer.from(g.invitationHash, 'hex'))
          || !sameScope(g.scope, action.scope)) throw new TeacherAccessError();
    } else if (g.peer !== peer) throw new TeacherAccessError();
    const room = await this.homeroom(g.scope.classId);
    if (!room || !['active','invited'].includes(grantState(g, room))) throw new TeacherAccessError();
    return room;
  }
  private async receive(g: Grant, peer: string, action: any): Promise<TeacherScope | TeacherReceipt> {
    const room = await this.authorize(g, peer, action);
    if (action.op === 'enroll') {
      if (!g.peer) await this.save({ ...this.store, grants: this.store.grants.map(row => row === g ? { ...g, peer } : row) });
      return g.scope;
    }
    if (action.op === 'check') return g.scope;
    if (!['deliver','cancel','status','withdraw'].includes(action.op)) throw new TeacherObservationError('协作操作无效。');
    const o = action.op === 'deliver' ? checkedObservation(action.observation) : undefined;
    const id = o?.id ?? action.id;
    if (!observationId(id)) throw new TeacherObservationError('观察编号无效。');
    const row = this.store.inbox.find(r => r.grant === g.id && r.sourceId === id);
    const hasPreflight = action.op === 'status' && (action.studentNo !== undefined || action.studentName !== undefined);
    if (hasPreflight || row) {
      const roster = await this.roster(room);
      if (hasPreflight) {
        if (!shortText(action.studentNo, 128) || !shortText(action.studentName, 160)) throw new TeacherObservationError();
        this.checkedStudent(roster, { studentNo: action.studentNo, studentName: action.studentName }, row?.item.studentId);
      }
      if (row) {
        const student = this.checkedStudent(roster, row.item, row.item.studentId);
        if (row.item.status === 'withdrawn') return receipt(row);
        if (action.op === 'withdraw') return this.withdraw(room, student, row);
      }
    }
    if (row) {
      if (o && (['studentName','studentNo','date','followUp','text','note'] as const).some(k => row.item[k] !== o[k]))
        throw new TeacherObservationError('已送达的观察和本次发送内容不同。');
      return receipt(row);
    }
    if (this.store.cancelled.some(c => c.grant === g.id && c.id === id)) return { id, status: 'cancelled', reply: '' };
    if (action.op === 'cancel') {
      await this.save({ ...this.store, cancelled: [...this.store.cancelled, { grant: g.id, id }] });
      return { id, status: 'cancelled', reply: '' };
    }
    if (!o) return { id, status: 'unknown', reply: '' };
    if ((typeof room.start?.data.value === 'string' && room.start.data.value && o.date < room.start.data.value)
        || (typeof room.end?.data.value === 'string' && room.end.data.value && o.date > room.end.data.value)
        || o.date > g.scope.expiresAt) throw new TeacherObservationError('这条课堂观察的日期超出任教学期。');
    const student = this.checkedStudent(await this.roster(room), o);
    const { classId, homeroomName, teacherName, subject, term } = g.scope;
    const item: TeacherInboxItem = { ...o, id: await workstationId('teacher-observation', g.id, id),
      classId, studentId: student.id, homeroomName, teacherName, subject, term,
      receivedAt: new Date().toISOString(), reply: '', status: 'delivered' };
    const record = { grant: g.id, sourceId: id, item };
    // Pin this delivery to one consistent membership snapshot. A concurrent
    // transfer must invalidate acceptance before the inbox copy is exposed.
    await this.worker.request('entity.batch', { operations: [], preconditions: scopeGuards(room, student) });
    await this.save({ ...this.store, inbox: [...this.store.inbox, record] });
    return receipt(record);
  }
  private async withdraw(room: Homeroom, student: Entity, row: InboxRecord) {
    const { item } = row;
    const todoId = await workstationId('teacher-followup', item.id);
    const todo = await this.worker.request<Entity | null>('entity.get', { id: todoId });
    const operations = [];
    if (todo && !todo.deletedAt && todo.kind === 'todo' && todo.data.classId === item.classId && todo.data.studentId === student.id) {
      const original = followUpContent(item);
      const replacement = '原观察已作废，请确认是否继续跟进。';
      const data = { ...todo.data };
      const metadata = todo.data.upstream as Record<string, any> | undefined;
      if (data.content === original) data.content = replacement;
      // Workstation saves can retain a second copy of the generated text in their
      // native round-trip metadata. Preserve either copy if the teacher edited it.
      if (metadata?.namespace === WORKBENCH_NAMESPACE && metadata.collection === 'todos' && metadata.value?.text === original)
        data.upstream = { ...metadata, value: { ...metadata.value, text: replacement } };
      if (data.content !== todo.data.content || data.upstream !== todo.data.upstream)
        operations.push({ method: 'entity.put', params: { id: todoId, kind: 'todo', expectedRevision: todo.revision, data } });
    }
    await this.worker.request('entity.batch', { operations,
      preconditions: [...scopeGuards(room, student), { id: todoId, changeId: todo?.changeId }] });
    const withdrawn: InboxRecord = { ...row, item: { ...item, text: '', note: '', reply: '', status: 'withdrawn' } };
    await this.save({ ...this.store, inbox: this.store.inbox.map(r => r === row ? withdrawn : r) });
    return receipt(withdrawn);
  }
  private async handleItem(classId: string, itemId: string, update: { dueDate: string } | { reply: string }) {
    const row = this.store.inbox.find(r => r.item.id === itemId && r.item.classId === classId);
    const room = await this.homeroom(classId);
    const g = row && this.store.grants.find(g => g.id === row.grant);
    if (!room || !row || !g || grantState(g, room) !== 'active') throw new TeacherAccessError();
    const item = row.item;
    if (item.status === 'withdrawn') throw Error('这条观察已经作废。');
    const student = this.checkedStudent(await this.roster(room), item, item.studentId);
    const todoId = await workstationId('teacher-followup', item.id);
    const todo = await this.worker.request<Entity | null>('entity.get', { id: todoId });
    if (todo && (todo.kind !== 'todo' || todo.data.classId !== classId || todo.data.studentId !== student.id))
      throw Error('关联待办已变更，请先核对班级和学生。');
    const operations = [];
    let next: TeacherInboxItem;
    if ('dueDate' in update) {
      if (!item.followUp || (update.dueDate && !validDate(update.dueDate))) throw Error('请核对跟进请求和提醒日期。');
      if (item.status !== 'delivered') return;
      if (todo?.deletedAt) throw Error('对应待办已被删除。');
      if (!todo) operations.push({ method: 'entity.put', params: { id: todoId, kind: 'todo', expectedRevision: 0,
        data: { classId, studentId: student.id, done: false, ...(update.dueDate && { dueAt: update.dueDate }),
          content: followUpContent(item) } } });
      const dueDate = String(todo?.data.dueAt || update.dueDate);
      next = { ...item, ...(dueDate && { dueDate }), status: 'followup' };
    } else {
      if (!shortText(update.reply, 2000)) throw Error('请填写不超过 2000 字的反馈。');
      if (item.status === 'replied') {
        if (item.reply === update.reply) return;
        throw Error('该观察已有反馈。');
      }
      if (todo && !todo.deletedAt && !todo.data.done) operations.push({ method: 'entity.put', params: {
        id: todo.id, kind: 'todo', expectedRevision: todo.revision, data: { ...todo.data, done: true },
      } });
      next = { ...item, status: 'replied', reply: update.reply };
    }
    await this.worker.request('entity.batch', { operations,
      preconditions: [...scopeGuards(room, student), { id: todoId, changeId: todo?.changeId }] });

    await this.save({ ...this.store, inbox: this.store.inbox.map(r => r === row ? { ...r, item: next } : r) });
  }
  followUp(classId: string, itemId: string, dueDate = '') {
    return this.run(() => this.handleItem(classId, itemId, { dueDate }));
  }
  reply(classId: string, itemId: string, text: string) {
    return this.run(() => this.handleItem(classId, itemId, { reply: text }));
  }
  importPackage(packet: TeacherPackage, confirm: ConfirmImport) {
    return this.run(async () => {
      const g = this.store.grants.find(g => g.id === packet.id);
      if (!g || g.revoked || (g.peer && g.peer !== packet.publicKey) || (!g.peer && packet.kind !== 'enroll'))
        throw new TeacherAccessError('此协作包不属于本机的有效邀请。');
      const cred = this.packageCredential(g, packet.publicKey);
      const action = decodeTeacherPackage(packet, cred, g.scope);
      const enroll = packet.kind === 'enroll';
      if (!action || (enroll ? action.op !== 'enroll' :
          packet.kind !== 'action' || !['deliver', 'cancel', 'withdraw'].includes(action.op))) throw new TeacherAccessError();
      await this.authorize(g, packet.publicKey, action);
      const label = enroll ? '确认绑定这位任课老师的设备？' : action.op === 'deliver' ? '接收这条课堂观察？' :
        action.op === 'withdraw' ? '确认作废这条已送达的观察？' : '接收撤销请求？';
      if (!await confirm(label, g.scope)) return;
      // The dialog can stay open across roster/term edits. Re-run the normal
      // delivery checks after confirmation, including duplicate/tombstone checks.
      const response = await this.receive(g, packet.publicKey, action);
      if ('status' in response && response.status === 'unknown') throw Error('此设备没有对应的已送达观察。');
      return encodeTeacherPackage(cred, g.scope, enroll ? 'connected' : 'receipt', response);
    });
  }
  private packageCredential(grant: Grant, publicKey: string) {
    try { return { id: grant.id, hosts: [], publicKey, key: channelKey(grant.privateKey, publicKey, grant.id) }; }
    catch { throw new TeacherAccessError('协作包的设备信息无效。'); }
  }
  exportReceipt(itemId: string) {
    return this.run(async () => {
      const row = this.store.inbox.find(r => r.item.id === itemId);
      const g = row && this.store.grants.find(g => g.id === row.grant);
      if (!row || !g?.peer) throw new TeacherAccessError();
      const value = await this.receive(g, g.peer, { op: 'status', id: row.sourceId });
      return encodeTeacherPackage(this.packageCredential(g, g.peer), g.scope, 'receipt', value);
    });
  }
  private async handleHttp(req: IncomingMessage, res: ServerResponse) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'text/plain');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (!privateHost(req.socket.remoteAddress) || !privateHost(req.socket.localAddress)) { res.writeHead(403).end(); return; }
    const id = req.url?.slice(teacherPath.length);
    if (!grantId(id) || req.url !== teacherPath + id || !this.store.grants.some(g => !g.offline && g.id === id)) { res.writeHead(404).end(); return; }
    if (req.method === 'GET') {
      const challenge = randomBytes(16).toString('hex');
      // Challenges are deliberately ephemeral: recording an encrypted request cannot
      // replay a delivery or status read, even across a host restart.
      if (this.challenges.size >= 256) this.challenges.delete(this.challenges.keys().next().value!);
      this.challenges.set(challenge, { grant: id, expires: Date.now() + 15_000 });
      res.end(challenge);
      return;
    }
    if (req.method !== 'POST') { res.writeHead(405).end(); return; }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > maxPacket) { res.writeHead(413).end(); return; }
      chunks.push(chunk);
    }
    const { publicKey, challenge, payload } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const ticket = this.challenges.get(challenge);
    if (!ticket || ticket.grant !== id || ticket.expires < Date.now() || !publicKeyValid(publicKey)) { res.writeHead(403).end(); return; }
    this.challenges.delete(challenge);
    const grant = this.store.grants.find(g => g.id === id)!;
    const key = channelKey(grant.privateKey, publicKey, id);
    const { nonce, action } = unseal(key, 'teacher-request:' + id + ':' + challenge, payload);
    if (!grantId(nonce)) { res.writeHead(400).end(); return; }
    let result;
    try {
      const value = await this.run(() => this.receive(this.store.grants.find(g => g.id === id)!, publicKey, action));
      result = { value };
    } catch (e) {
      if (e instanceof TeacherAccessError) result = { error: 'access' };
      else if (e instanceof TeacherObservationError) result = { error: 'observation', message: e.message };
      else result = { error: 'unavailable' };
    }
    res.end(seal(key, 'teacher-reply:' + id + ':' + nonce, result));
  }
  private async listen() {
    if (this.stopped) throw Error('教师协作服务已关闭。');
    const hosts = this.addresses().filter(privateHost).slice(0, 8);
    if (!hosts.length) throw Error('请连接到校园局域网后再创建协作邀请。');
    for (const host of hosts) {
      if (this.servers.get(host)?.listening) continue;
      const server = createServer({ requestTimeout: 8000, headersTimeout: 5000, maxHeaderSize: 4096 }, (req, res) => {
        this.handleHttp(req, res).catch(() => { if (!res.headersSent) res.writeHead(400); res.end(); });
      });
      server.maxConnections = 32;
      server.maxRequestsPerSocket = 10;
      server.setTimeout(10_000, socket => socket.destroy());
      // Never bind to wildcard or public interfaces. A VPN adapter or another
      // application's use of one interface need not block the other LAN address.
      try {
        await new Promise<void>((resolve, reject) => {
          server.once('error', reject);
          server.listen(TEACHER_PORT, host, () => { server.off('error', reject); resolve(); });
        });
      } catch { continue; }
      this.servers.set(host, server);
      if (this.stopped) { this.stop(); throw Error('教师协作服务已关闭。'); }
    }
    const available = hosts.filter(host => this.servers.get(host)?.listening);
    if (!available.length) throw Error('无法启动校园网协作服务，请检查网络和端口占用。');
    return available;
  }
  stop() {
    this.stopped = true;
    clearTimeout(this.retry);
    for (const server of this.servers.values()) {
      server.close();
      server.closeAllConnections();
    }
    this.servers.clear();
    this.challenges.clear();
  }
}
