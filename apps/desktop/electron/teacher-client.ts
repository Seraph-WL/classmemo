import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  checkTeacher, createTeacherCredential, enrollTeacher, parseInvitation, teacherRequest,
  TeacherAccessError, TeacherObservationError, validScope,
  type TeacherAction, type TeacherCredential, type TeacherInvitation, type TeacherReceipt, type TeacherScope,
} from './teacher-room-wire';
import { decodeTeacherPackage, encodeTeacherPackage, type ConfirmImport, type TeacherPackage } from './teacher-package';
import type { TeacherMembership, TeacherOutgoing, TeacherPreview } from '@classmemo/shared';
import { checkLocalScope, observationSource, UnavailableSource, type SourceReader } from './teacher-client-source';

type Source = Awaited<ReturnType<typeof observationSource>>;
type LocalMember = { view: TeacherMembership; invitation?: TeacherInvitation; credential?: TeacherCredential };
type LocalEntry = { view: TeacherOutgoing; approved: string; studentBinding: string; attempted: boolean };
type Store = { version: 1; members: LocalMember[]; entries: LocalEntry[] };
type Draft = {
  membershipId: string; eventId: string; approved: string; previous?: string; expires: number; confirmedId?: string;
};
const transport = { checkTeacher, enrollTeacher, teacherRequest };

function scopeOf({ classId, className, teacherName, homeroomName, subject, term, expiresAt }: TeacherScope): TeacherScope {
  return { classId, className, teacherName, homeroomName, subject, term, expiresAt };
}
export function inspectTeacherInvitation(code: string) {
  return scopeOf(parseInvitation(code).scope);
}
function sameScope(a: TeacherScope, b: TeacherScope) {
  return validScope(b) && JSON.stringify(scopeOf(a)) === JSON.stringify(scopeOf(b));
}
function expired(member: TeacherMembership) {
  const today = new Date();
  const localDate = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, '0'),
    String(today.getDate()).padStart(2, '0')].join('-');
  return localDate > member.expiresAt;
}
const fingerprint = (source: Source) => createHash('sha256').update(JSON.stringify(source)).digest('hex');
const studentBinding = ({ studentId, studentName, studentNo }: Source) =>
  createHash('sha256').update(JSON.stringify([studentId, studentName, studentNo])).digest('hex');
const generation = (entry?: LocalEntry) => entry && entry.view.id + '/' + entry.view.status;
const cleared = { studentName: '', date: '', text: '', note: '', reply: '' };
function pauseEntry(entry: LocalEntry, reason: string) {
  entry.approved = '';
  Object.assign(entry.view, cleared, { status: 'paused', reason });
}
function pauseMember(store: Store, member: LocalMember, reason: string) {
  delete member.invitation;
  delete member.credential;
  member.view.status = 'paused';
  member.view.reason = reason;
  for (const entry of store.entries) {
    if (entry.view.membershipId === member.view.id && !['cancelled', 'withdrawn'].includes(entry.view.status)) pauseEntry(entry, reason);
  }
}
function markReceipt(entry: LocalEntry, receipt: TeacherReceipt) {
  if (receipt.id !== entry.view.id || typeof receipt.reply !== 'string' || receipt.status === 'unknown' ||
      !['cancelled', 'withdrawn', 'delivered', 'followup', 'replied'].includes(receipt.status))
    throw Error('班主任电脑返回了无法识别的回执。');
  const removed = receipt.status === 'cancelled' || receipt.status === 'withdrawn';
  if (removed) {
    entry.approved = '';
    Object.assign(entry.view, cleared);
  }
  Object.assign(entry.view, { status: receipt.status, reply: removed ? '' : receipt.reply, reason: '' });
}

/** Private, device-local state. Only the view objects leave the main process. */
export class TeacherClient {
  private readonly path: string;
  private store?: Store;
  private serial = Promise.resolve();
  private readonly drafts = new Map<string, Draft>();
  private readonly cancelling = new Set<string>();
  private readonly disconnecting = new Set<string>();
  private refreshing?: Promise<ReturnType<TeacherClient['snapshot']>>;

  constructor(dir: string, private readonly worker: SourceReader, private readonly wire = transport) {
    this.path = join(dir, 'teacher-outbox.json');
  }
  private run<T>(work: (store: Store) => Promise<T>): Promise<T> {
    const task = this.serial.then(async () => {
      if (!this.store) {
        try {
          const data: Store = JSON.parse(await readFile(this.path, 'utf8'));
          if (data.version !== 1 || !Array.isArray(data.entries) || !Array.isArray(data.members))
            throw Error('无法读取协作发件箱。');
          this.store = data;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
          this.store = { version: 1, members: [], entries: [] };
        }
      }
      // Edits become visible only after the corresponding atomic rename succeeds.
      return work(structuredClone(this.store));
    });
    this.serial = task.then(() => {}, () => {});
    return task;
  }
  private async persist(store: Store) {
    await mkdir(dirname(this.path), { recursive: true });
    await writeFile(this.path + '.tmp', JSON.stringify(store), { mode: 0o600, flush: true });
    await rename(this.path + '.tmp', this.path);
    this.store = structuredClone(store);
  }
  private snapshot(store: Store) {
    return { memberships: store.members.map(m => m.view), outbox: store.entries.map(e => e.view) };
  }
  private member(store: Store, id: string) {
    const member = store.members.find(m => m.view.id === id);
    if (!member) throw Error('没有找到该任教关系。');
    return member;
  }
  private async expire(store: Store) {
    const ended = store.members.filter(m => m.view.status !== 'paused' && expired(m.view));
    if (!ended.length) return;
    for (const m of ended) pauseMember(store, m, '本次任教授权已到期。');
    await this.persist(store);
  }
  state() {
    return this.run(async store => {
      await this.expire(store);
      // A single view may contain many events for the same class. Share roster and profile
      // reads within this snapshot only. Delivery always queries the worker again.
      const cache = new Map<string, Promise<unknown>>();
      const reader: SourceReader = { request: <T>(method: string, params = {}) => {
        const key = JSON.stringify([method, params]);
        if (!cache.has(key)) cache.set(key, this.worker.request(method, params));
        return cache.get(key)! as Promise<T>;
      } };
      let changed = false;
      for (const member of store.members.filter(m => m.view.status !== 'paused')) {
        try { await checkLocalScope(reader, member.view.localClassId, member.view); }
        catch (error) {
          if (!(error instanceof TeacherAccessError || error instanceof UnavailableSource)) throw error;
          pauseMember(store, member, error.message);
          changed = true;
        }
      }
      for (const entry of store.entries) {
        if (['paused', 'cancelled', 'cancelling', 'withdrawing', 'withdrawn'].includes(entry.view.status)) continue;
        const member = this.member(store, entry.view.membershipId);
        try { await this.currentSource(reader, member, entry); }
        catch (error) {
          if (!(error instanceof UnavailableSource)) throw error;
          pauseEntry(entry, error.message);
          changed = true;
        }
      }
      if (changed) await this.persist(store);
      return this.snapshot(store);
    });
  }
  join(code: string, localClassId: string) {
    return this.run(async store => {
      const invitation = parseInvitation(code);
      await checkLocalScope(this.worker, localClassId, invitation.scope);
      let member = store.members.find(m => m.view.id === invitation.id);
      if (member) {
        if (member.view.localClassId !== localClassId || !sameScope(member.view, invitation.scope))
          throw Error('该邀请已绑定其他班级或任教关系。');
        if (member.view.status === 'paused') throw Error('该授权已停用。请向班主任获取新邀请。');
      } else {
        member = { invitation, credential: createTeacherCredential(invitation),
          view: { ...scopeOf(invitation.scope), id: invitation.id, localClassId, status: 'joining', ...(!invitation.hosts.length && { offline: true }) } };
        if (expired(member.view)) throw Error('该邀请已过期。');
        store.members.push(member);
        await this.persist(store);
      }
      await this.check(store, member);
      return member.view;
    });
  }
  private async check(store: Store, member: LocalMember) {
    if (member.view.status === 'paused' || !member.credential || member.view.offline) return false;
    try {
      if (expired(member.view)) throw new TeacherAccessError('本次任教授权已到期。');
      await checkLocalScope(this.worker, member.view.localClassId, member.view);
      const scope = member.invitation
        ? await this.wire.enrollTeacher(member.invitation, member.credential)
        : await this.wire.checkTeacher(member.credential);
      if (!sameScope(member.view, scope)) throw new TeacherAccessError('任教关系已更改，请重新获取邀请。');
    } catch (error) {
      if (error instanceof TeacherAccessError || error instanceof UnavailableSource) {
        pauseMember(store, member, error.message);
        await this.persist(store);
      }
      // An offline invitation remains unverified until the pinned host accepts it.
      return false;
    }
    if (member.invitation) {
      delete member.invitation;
      member.view.status = 'active';
      await this.persist(store);
    }
    return true;
  }
  disconnect(id: string) {
    this.disconnecting.add(id);
    return this.run(async store => {
      pauseMember(store, this.member(store, id), '已在本机断开任教关系。');
      await this.persist(store);
    }).finally(() => this.disconnecting.delete(id));
  }
  preview(membershipId: string, eventId: string) {
    return this.run(async store => {
      await this.expire(store);
      const m = this.member(store, membershipId).view;
      if (m.status !== 'active') throw Error('请先连接有效的任教授权。');
      await checkLocalScope(this.worker, m.localClassId, m);
      const source = await observationSource(this.worker, m.localClassId, eventId);
      const { studentName, studentNo, date, text } = source;
      const { className, homeroomName, teacherName, term, subject } = m;
      const preview: TeacherPreview = { token: randomUUID(), eventId, membershipId, studentName, studentNo,
        date, text, className, homeroomName, teacherName, term, subject };
      for (const [key, draft] of this.drafts) if (draft.expires <= Date.now()) this.drafts.delete(key);
      if (this.drafts.size >= 128) this.drafts.delete(this.drafts.keys().next().value!);
      const existing = store.entries.find(e => e.view.membershipId === membershipId && e.view.eventId === eventId);
      this.drafts.set(preview.token, { membershipId, eventId, approved: fingerprint(source),
        previous: generation(existing), expires: Date.now() + 10 * 60_000 });
      return structuredClone(preview);
    });
  }
  send(token: string, followUp: boolean, note: string) {
    return this.run(async store => {
      const draft = this.drafts.get(token);
      if (!draft || draft.expires <= Date.now()) throw Error('请重新预览这条观察。');
      if (typeof followUp !== 'boolean' || typeof note !== 'string' || note.length > 2000 || (!followUp && note.trim()))
        throw Error('跟进说明最多 2000 字，仅在请求跟进时填写。');
      await this.expire(store);
      const { eventId, membershipId } = draft;
      const member = this.member(store, membershipId);
      if (member.view.status !== 'active') throw Error('任教授权已失效。');
      await checkLocalScope(this.worker, member.view.localClassId, member.view);
      const existing = store.entries.find(e => e.view.membershipId === membershipId && e.view.eventId === eventId);
      if (draft.confirmedId && draft.confirmedId !== existing?.view.id) throw Error('分享状态已变化，请重新预览。');
      if (existing && (draft.confirmedId || !['paused', 'cancelled'].includes(existing.view.status))) return existing.view;
      if (draft.previous !== generation(existing)) throw Error('分享状态已变化，请重新预览。');
      const source = await observationSource(this.worker, member.view.localClassId, eventId);
      if (fingerprint(source) !== draft.approved) throw Error('名单或原记录已变化，请重新预览。');
      if (existing?.view.status === 'paused' && existing.attempted) {
        // Resolve a possibly lost acknowledgement before allocating another delivery ID.
        if (existing.studentBinding !== studentBinding(source))
          throw Error('此前尝试投递的学生信息已变化。请核对此条分享的送达情况。');
        let receipt: TeacherReceipt;
        try {
          receipt = await this.wire.teacherRequest(member.credential!, { op: 'cancel', id: existing.view.id });
        } catch (error) {
          if (error instanceof TeacherAccessError) {
            pauseMember(store, member, error.message);
            await this.persist(store);
          }
          throw error;
        }
        markReceipt(existing, receipt);
        await this.persist(store);
        if (receipt.status !== 'cancelled') return existing.view;
      }
      const view: TeacherOutgoing = { id: randomUUID(), membershipId, eventId, studentId: source.studentId,
        studentName: source.studentName, date: source.date, text: source.text, followUp, note: note.trim(),
        status: 'queued', reply: '', reason: '' };
      const entry = { view, attempted: false, approved: draft.approved, studentBinding: studentBinding(source) };
      if (existing) store.entries[store.entries.indexOf(existing)] = entry;
      else store.entries.unshift(entry);
      await this.persist(store);
      draft.confirmedId = view.id;
      await this.processEntry(store, entry);
      return view;
    });
  }
  cancel(id: string) {
    this.cancelling.add(id);
    return this.run(async store => {
      await this.expire(store);
      const entry = store.entries.find(e => e.view.id === id);
      if (!entry) throw Error('没有找到这条分享。');
      if (entry.view.status === 'cancelled') return;
      if (!['queued', 'paused', 'cancelling'].includes(entry.view.status)) throw Error('班主任已收到这条分享。');
      if (entry.attempted && !this.member(store, entry.view.membershipId).credential)
        throw Error('任教关系已失效，无法核实这条分享是否已送达。');
      if (!entry.attempted) Object.assign(entry.view, cleared);
      Object.assign(entry.view, { status: entry.attempted ? 'cancelling' : 'cancelled', reason: '' });
      await this.persist(store);
      if (entry.view.status === 'cancelling') await this.processEntry(store, entry);
    }).finally(() => this.cancelling.delete(id));
  }
  withdraw(id: string) {
    return this.run(async store => {
      await this.expire(store);
      const entry = store.entries.find(e => e.view.id === id);
      if (!entry) throw Error('没有找到这条分享。');
      if (entry.view.status === 'withdrawn') return;
      if (!['delivered', 'followup', 'replied', 'withdrawing'].includes(entry.view.status))
        throw Error('仅能作废班主任已收到的观察。');
      const member = this.member(store, entry.view.membershipId);
      if (!member.credential || member.view.status !== 'active') throw Error('已失去任教授权。');
      await checkLocalScope(this.worker, member.view.localClassId, member.view);
      // Record the explicit decision before contacting the peer. Cancelling an
      // unacknowledged send never authorizes this operation.
      Object.assign(entry.view, cleared, { status: 'withdrawing', reason: '' });
      await this.persist(store);
      await this.processEntry(store, entry);
    });
  }
  private async currentSource(reader: SourceReader, member: LocalMember, entry: LocalEntry) {
    const view = entry.view;
    const source = await observationSource(reader, member.view.localClassId, view.eventId);
    if (studentBinding(source) !== entry.studentBinding || (view.status === 'queued' && entry.approved !== fingerprint(source)))
      throw new UnavailableSource('名单或原记录已变化，请重新预览。');
    return source;
  }
  private async processEntry(store: Store, entry: LocalEntry) {
    const view = entry.view;
    const member = this.member(store, view.membershipId);
    const cred = member.credential;
    if (!cred || member.view.offline || member.view.status !== 'active' || ['paused', 'cancelled', 'withdrawn'].includes(view.status)) return;
    try {
      if (expired(member.view)) throw new TeacherAccessError('本次任教授权已到期。');
      await checkLocalScope(this.worker, member.view.localClassId, member.view);
      if (view.status === 'withdrawing') {
        const receipt = await this.wire.teacherRequest(cred, { op: 'withdraw', id: view.id });
        if (receipt.status === 'unknown') throw new TeacherObservationError('未找到曾送达的分享，无法确认作废。');
        if (receipt.status !== 'withdrawn') throw Error('尚未收到作废回执。');
        markReceipt(entry, receipt);
      } else if (view.status === 'cancelling') {
        const receipt = await this.wire.teacherRequest(cred, { op: 'cancel', id: view.id });
        if (receipt.status !== 'cancelled') await this.currentSource(this.worker, member, entry);
        markReceipt(entry, receipt);
      } else {
        const { studentNo, studentName } = await this.currentSource(this.worker, member, entry);
        const receipt = await this.wire.teacherRequest(cred, { op: 'status', id: view.id, studentNo, studentName });
        if (receipt.id !== view.id) throw Error('协作回执不匹配。');
        if (receipt.status === 'unknown') {
          if (view.status !== 'queued') return; // Never redeliver an acknowledged item after host data loss.
          await checkLocalScope(this.worker, member.view.localClassId, member.view);
          const latest = await observationSource(this.worker, member.view.localClassId, view.eventId);
          if (entry.approved !== fingerprint(latest)) throw new UnavailableSource('名单或原记录已变化，请重新预览。');
          if (expired(member.view)) throw new TeacherAccessError('本次任教授权已到期。');
          if (this.cancelling.has(view.id) || this.disconnecting.has(member.view.id)) return;
          if (!entry.attempted) { entry.attempted = true; await this.persist(store); }
          if (this.cancelling.has(view.id) || this.disconnecting.has(member.view.id)) return;
          const { studentNo, studentName, text, date } = latest;
          const delivered = await this.wire.teacherRequest(cred, { op: 'deliver', observation: {
            id: view.id, studentNo, studentName, text, date, followUp: view.followUp, note: view.note,
          } });
          markReceipt(entry, delivered);
        } else {
          if (receipt.status === view.status && receipt.reply === view.reply) return;
          markReceipt(entry, receipt);
        }
      }
    } catch (error) {
      if (error instanceof TeacherAccessError) pauseMember(store, member, error.message);
      else if (error instanceof TeacherObservationError || error instanceof UnavailableSource) pauseEntry(entry, error.message);
      else return; // Offline/unknown outcome: keep the durable intent and reuse its ID.
    }
    await this.persist(store);
  }
  exportPackage(kind: 'enroll' | 'action', id: string) {
    return this.run(async store => {
      await this.expire(store);
      if (kind === 'enroll') {
        const { invitation, credential, view } = this.member(store, id);
        if (!invitation || !credential || view.status !== 'joining') throw new TeacherAccessError('这条邀请不再等待绑定。');
        await checkLocalScope(this.worker, view.localClassId, view);
        return encodeTeacherPackage(credential, view, 'enroll', { op: 'enroll', secret: invitation.secret, scope: scopeOf(view) });
      }
      const entry = store.entries.find(row => row.view.id === id);
      if (!entry || kind !== 'action') throw Error('未找到这条分享。');
      const view = entry.view;
      const member = this.member(store, view.membershipId);
      if (!member.credential || member.view.status !== 'active') throw new TeacherAccessError();
      await checkLocalScope(this.worker, member.view.localClassId, member.view);
      let action: TeacherAction;
      if (view.status === 'queued') {
        const { studentNo, studentName, text, date } = await this.currentSource(this.worker, member, entry);
        action = { op: 'deliver', observation: { id, studentNo, studentName, text, date, followUp: view.followUp, note: view.note } };
      } else if (view.status === 'cancelling') action = { op: 'cancel', id };
      else if (view.status === 'withdrawing') action = { op: 'withdraw', id };
      else throw Error('分享状态已变化，请先刷新。');
      const packet = encodeTeacherPackage(member.credential, member.view, 'action', action);
      // After a file can leave this device, cancellation must be acknowledged
      // by the host, even if the LAN transport never transmitted this item.
      if (!entry.attempted) { entry.attempted = true; await this.persist(store); }
      return packet;
    });
  }
  markPackageSaved(id: string) {
    return this.run(async store => {
      const entry = store.entries.find(row => row.view.id === id);
      if (entry?.view.status !== 'queued' || entry.view.packageSaved) return;
      entry.view.packageSaved = true;
      await this.persist(store);
    });
  }
  importPackage(packet: TeacherPackage, confirm: ConfirmImport) {
    return this.run(async store => {
      await this.expire(store);
      const m = this.member(store, packet.id);
      if (m.view.status === 'paused' || !m.credential || !['connected', 'receipt'].includes(packet.kind)) throw new TeacherAccessError();
      const body = decodeTeacherPackage(packet, m.credential, m.view);
      await checkLocalScope(this.worker, m.view.localClassId, m.view);
      const connected = packet.kind === 'connected';
      if (connected ? !body || !sameScope(m.view, body) : m.view.status !== 'active') throw new TeacherAccessError();
      if (!await confirm(connected ? '确认启用这份任教授权？' : '接收班主任的回执？', m.view)) return false;
      await this.expire(store);
      await checkLocalScope(this.worker, m.view.localClassId, m.view);
      if (!m.credential) throw new TeacherAccessError();
      if (connected) {
        delete m.invitation;
        m.view.status = 'active';
      } else {
        const entry = store.entries.find(row => row.view.membershipId === packet.id && row.view.id === body?.id);
        if (!entry?.attempted || !['delivered', 'followup', 'replied', 'withdrawn', 'cancelled'].includes(body.status) ||
            typeof body.reply !== 'string' || body.reply.length > 2000 || (body.status === 'replied' ? !body.reply.trim() : !!body.reply))
          throw Error('未找到与这份回执匹配的分享。');
        const current = entry.view.status;
        if (current === 'paused') throw Error('此分享已暂停，请重新核对。');
        // Receipts can arrive out of order, or after a newer LAN response.
        const order = ['queued', 'cancelling', 'delivered', 'followup', 'replied', 'withdrawing', 'withdrawn'];
        if (current === 'cancelled' || current === 'withdrawn' ||
            (body.status === 'cancelled' ? !['queued','cancelling'].includes(current) :
              order.indexOf(body.status) <= order.indexOf(current))) return true;
        if (body.status !== 'withdrawn' && body.status !== 'cancelled') await this.currentSource(this.worker, m, entry);
        markReceipt(entry, body);
      }
      await this.persist(store);
      return true;
    });
  }
  sync() {
    if (this.refreshing) return this.refreshing;
    this.refreshing = this.refresh().finally(() => { this.refreshing = undefined; });
    return this.refreshing;
  }
  private async refresh() {
    const state = await this.state();
    for (const m of state.memberships.filter(m => m.status !== 'paused')) {
      const online = await this.run(store => this.check(store, this.member(store, m.id)));
      if (!online) continue;
      for (const item of state.outbox.filter(item => item.membershipId === m.id && !['paused', 'cancelled', 'withdrawn'].includes(item.status))) {
        // Release the serial queue between observations so a cancellation can win the next delivery.
        await this.run(async store => {
          const entry = store.entries.find(e => e.view.id === item.id);
          if (entry) await this.processEntry(store, entry);
        });
      }
    }
    return this.state();
  }
}
