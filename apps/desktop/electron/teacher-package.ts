import { seal, unseal } from './homework-wire';
import { grantId, maxPacket, publicKeyValid, type TeacherCredential, type TeacherScope } from './teacher-room-wire';

export type PackageKind = 'enroll' | 'action' | 'connected' | 'receipt';
export interface TeacherPackage {
  kind: PackageKind;
  id: string;
  publicKey: string;
  payload: string;
}
export type ConfirmImport = (title: string, scope: TeacherScope) => Promise<boolean>;
const format = 'ClassMemo-teacher-v1';
const invalid = () => Error('协作包无效，或与这台电脑上的任教授权不匹配。');

// Keep the hand-carried file distinct from LAN requests, responses and homework
// packets. Bind the direction, peer and complete approved scope to each payload.
function context({ kind, id, publicKey }: Omit<TeacherPackage, 'payload'>, scope: TeacherScope) {
  const { classId, className, term, teacherName, homeroomName, subject, expiresAt } = scope;
  return JSON.stringify([format, kind, id, publicKey, classId, className, term, teacherName, homeroomName, subject, expiresAt]);
}

export function encodeTeacherPackage(cred: TeacherCredential, scope: TeacherScope, kind: PackageKind, body: unknown) {
  const header = { kind, id: cred.id, publicKey: cred.publicKey };
  const payload = seal(cred.key, context(header, scope), body);
  const text = JSON.stringify({ format, ...header, payload });
  if (Buffer.byteLength(text) > maxPacket) throw Error('协作包过大，请缩短观察或反馈内容。');
  return text;
}

export function parseTeacherPackage(text: string): TeacherPackage {
  try {
    if (Buffer.byteLength(text) > maxPacket) throw invalid();
    const data = JSON.parse(text);
    const { kind, id, publicKey, payload } = data;
    if (data.format !== format || !['enroll', 'action', 'connected', 'receipt'].includes(kind) ||
        !grantId(id) || !publicKeyValid(publicKey) || typeof payload !== 'string' || payload.length < 40 ||
        Buffer.from(payload, 'base64url').toString('base64url') !== payload) throw invalid();
    return { kind, id, publicKey, payload };
  } catch { throw invalid(); }
}

export function decodeTeacherPackage(packet: TeacherPackage, cred: TeacherCredential, scope: TeacherScope) {
  if (packet.id !== cred.id || packet.publicKey !== cred.publicKey) throw invalid();
  try { return unseal(cred.key, context(packet, scope), packet.payload); }
  catch { throw invalid(); }
}
