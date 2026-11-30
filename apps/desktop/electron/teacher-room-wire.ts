import { createECDH, hkdfSync, randomBytes } from 'node:crypto';
import { request } from 'node:http';
import { isIPv4 } from 'node:net';
import { seal, unseal } from './homework-wire';

export const TEACHER_PORT = 42938;
export const teacherPath = '/classmemo/teacher/v1/';
export const maxPacket = 64 * 1024;
const prefix = 'CM-TEACHER-1.';

export interface TeacherScope {
  classId: string;
  className: string;
  teacherName: string;
  homeroomName: string;
  term: string;
  subject: string;
  expiresAt: string;
}
export interface TeacherInvitation {
  id: string;
  hosts: string[];
  publicKey: string;
  secret: string;
  scope: TeacherScope;
}
export interface TeacherCredential {
  id: string;
  hosts: string[];
  publicKey: string;
  key: string;
}
export interface SharedObservation {
  id: string;
  studentNo: string;
  studentName: string;
  text: string;
  date: string;
  followUp: boolean;
  note: string;
}
export type TeacherAction =
  | { op: 'deliver'; observation: SharedObservation }
  | { op: 'status'; id: string; studentNo?: string; studentName?: string }
  | { op: 'cancel' | 'withdraw'; id: string };
export interface TeacherReceipt {
  id: string;
  status: 'delivered' | 'followup' | 'replied' | 'cancelled' | 'withdrawn' | 'unknown';
  reply: string;
}
export class TeacherAccessError extends Error {
  constructor(message = '任教授权已失效，请联系班主任重新邀请。') { super(message); }
}
export class TeacherObservationError extends Error {
  constructor(message = '学生学号、姓名或班级已变化，请核对后再分享。') { super(message); }
}
export function shortText(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value === value.trim() && value.length <= limit;
}
export function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
export function validScope(s: TeacherScope) {
  return !!s && shortText(s.classId, 256) && shortText(s.className, 256) && shortText(s.teacherName, 128)
    && shortText(s.homeroomName, 128) && shortText(s.subject, 128) && shortText(s.term, 160) && validDate(s.expiresAt);
}
export function privateHost(host: unknown): host is string {
  if (typeof host !== 'string' || !isIPv4(host)) return false;
  const [a,b] = host.split('.').map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || host === '127.0.0.1';
}
export function grantId(value: unknown): value is string {
  return typeof value === 'string' && /^[\da-f]{32}$/.test(value);
}
export function observationId(value: unknown): value is string {
  return grantId(value) || (typeof value === 'string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value));
}
export function publicKeyValid(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{44}$/.test(value);
}
export const invitationCode = (packet: TeacherInvitation) => prefix + Buffer.from(JSON.stringify(packet)).toString('base64url');

export function parseInvitation(code: string): TeacherInvitation {
  try {
    if (typeof code !== 'string' || code.length > 8000 || !code.trim().startsWith(prefix)) throw Error();
    const p: TeacherInvitation = JSON.parse(Buffer.from(code.trim().slice(prefix.length), 'base64url').toString('utf8'));
    if (!grantId(p.id) || !publicKeyValid(p.publicKey) || !/^[A-Za-z0-9_-]{43}$/.test(p.secret) || !validScope(p.scope)
        || !Array.isArray(p.hosts) || !p.hosts.length || p.hosts.length > 8 || !p.hosts.every(privateHost)) throw Error();
    return p;
  } catch { throw Error('协作邀请格式无效。请粘贴班主任发来的完整邀请码。'); }
}
export function newKeyPair() {
  const pair = createECDH('prime256v1');
  pair.generateKeys();
  const publicKey = pair.getPublicKey(undefined, 'compressed').toString('base64url');
  return { publicKey, privateKey: pair.getPrivateKey().toString('base64url') };
}
// Each enrollment pins the host public key and generates a fresh sender key. A copied
// invitation cannot derive the channel used by the device that redeemed it.
export function channelKey(privateKey: string, remotePublicKey: string, id: string) {
  const pair = createECDH('prime256v1');
  pair.setPrivateKey(Buffer.from(privateKey, 'base64url'));
  const shared = pair.computeSecret(Buffer.from(remotePublicKey, 'base64url'));
  return Buffer.from(hkdfSync('sha256', shared, Buffer.from(id, 'hex'), 'ClassMemo teacher room v1', 32)).toString('base64url');
}
export function createTeacherCredential(invitation: TeacherInvitation): TeacherCredential {
  const pair = newKeyPair();
  return { id: invitation.id, hosts: [...invitation.hosts], publicKey: pair.publicKey,
    key: channelKey(pair.privateKey, invitation.publicKey, invitation.id) };
}
function exchange(host: string, id: string, body?: string): Promise<string> {
  if (!privateHost(host) || !grantId(id)) throw Error('协作地址无效。');
  return new Promise((resolve, reject) => {
    const req = request({ hostname: host, port: TEACHER_PORT, path: teacherPath + id, method: body ? 'POST' : 'GET',
      agent: false, maxHeaderSize: 4096 }, res => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('error', reject);
      res.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > maxPacket) req.destroy(Error('协作响应过大。'));
        else chunks.push(chunk);
      });
      res.on('end', () => res.statusCode === 200 ? resolve(Buffer.concat(chunks).toString()) : reject(Error('协作连接未完成。')));
    });
    const timer = setTimeout(() => req.destroy(Error('班主任电脑暂未连接。')), 6000);
    req.once('error', reject);
    req.once('close', () => clearTimeout(timer));
    req.end(body);
  });
}
async function call<T>(credential: TeacherCredential, action: TeacherAction | { op: 'check' } | { op: 'enroll'; secret: string; scope: TeacherScope }): Promise<T> {
  const { key, publicKey, id } = credential;
  for (const host of credential.hosts) {
    try {
      const challenge = await exchange(host, id);
      if (!grantId(challenge)) continue;
      // The server chooses a single-use challenge, and the client nonce prevents a
      // stale answer even if an intermediary replays an earlier challenge.
      const nonce = randomBytes(16).toString('hex');
      const payload = seal(key, 'teacher-request:' + id + ':' + challenge, { nonce, action });
      const answer = await exchange(host, id, JSON.stringify({ publicKey, challenge, payload }));
      const message = unseal(key, 'teacher-reply:' + id + ':' + nonce, answer);
      if (message.error === 'access') throw new TeacherAccessError();
      if (message.error === 'observation') throw new TeacherObservationError(message.message);
      if (message.error || !message.value) throw Error();
      return message.value as T;
    } catch (error) {
      if (error instanceof TeacherAccessError || error instanceof TeacherObservationError) throw error;
    }
  }
  throw Error('暂未连接到班主任电脑。请确认两台设备已连接同一校园网并打开 ClassMemo。');
}
export function enrollTeacher(invitation: TeacherInvitation, credential: TeacherCredential): Promise<TeacherScope> {
  return call(credential, { op: 'enroll', secret: invitation.secret, scope: invitation.scope });
}
export function teacherRequest(credential: TeacherCredential, action: TeacherAction): Promise<TeacherReceipt> {
  return call(credential, action);
}
export function checkTeacher(credential: TeacherCredential): Promise<TeacherScope> {
  return call(credential, { op: 'check' });
}
