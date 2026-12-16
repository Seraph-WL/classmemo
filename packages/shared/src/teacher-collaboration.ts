/** Private teacher desktop contract. Projection and homework terminals have separate preloads. */
export interface TeacherMember {
  offline?: boolean;
  id: string;
  classId: string;
  className: string;
  teacherName: string;
  homeroomName: string;
  subject: string;
  term: string;
  expiresAt: string;
  state: 'invited' | 'active' | 'expired' | 'revoked';
}

export interface TeacherInboxItem {
  id: string;
  classId: string;
  studentId: string;
  studentNo: string;
  studentName: string;
  teacherName: string;
  homeroomName: string;
  subject: string;
  term: string;
  text: string;
  date: string;
  followUp: boolean;
  note: string;
  status: 'delivered' | 'followup' | 'replied' | 'withdrawn';
  dueDate?: string;
  reply: string;
  receivedAt: string;
}

export interface TeacherMembership {
  offline?: boolean;
  id: string;
  localClassId: string;
  classId: string;
  className: string;
  teacherName: string;
  homeroomName: string;
  subject: string;
  term: string;
  expiresAt: string;
  status: 'active' | 'joining' | 'paused';
  reason?: string;
}

export interface TeacherOutgoing {
  packageSaved?: boolean;
  id: string;
  membershipId: string;
  eventId: string;
  studentId: string;
  studentName: string;
  date: string;
  text: string;
  followUp: boolean;
  note: string;
  status: 'queued' | 'cancelling' | 'cancelled' | 'delivered' | 'followup' | 'replied' | 'paused' | 'withdrawing' | 'withdrawn';
  reply: string;
  reason: string;
}

export interface TeacherPreview {
  token: string;
  membershipId: string;
  eventId: string;
  studentName: string;
  studentNo: string;
  date: string;
  text: string;
  className: string;
  teacherName: string;
  homeroomName: string;
  subject: string;
  term: string;
}

export type TeacherCollaborationRequest =
  | { op: 'state' | 'sync' }
  | { op: 'importPackage' }
  | { op: 'exportPackage'; kind: 'enroll' | 'action' | 'receipt'; id: string }
  | { op: 'issue'; offline?: boolean; classId: string; teacherName: string; homeroomName?: string; subject: string; term: string; expiresAt: string }
  | { op: 'join'; code: string; localClassId: string }
  | { op: 'inspect'; code: string }
  | { op: 'preview'; membershipId: string; eventId: string }
  | { op: 'send'; token: string; followUp: boolean; note: string }
  | { op: 'cancel' | 'withdraw'; id: string }
  | { op: 'revoke'; classId: string; memberId: string }
  | { op: 'disconnect'; membershipId: string }
  | { op: 'todo'; classId: string; itemId: string; dueDate?: string }
  | { op: 'reply'; classId: string; itemId: string; text: string };

export interface TeacherCollaborationResult {
  members: TeacherMember[];
  items: TeacherInboxItem[];
  memberships: TeacherMembership[];
  outbox: TeacherOutgoing[];
  invitation?: string;
  packageMessage?: string;
  invitationScope?: Pick<TeacherMember, 'classId' | 'className' | 'homeroomName' | 'teacherName' | 'subject' | 'term' | 'expiresAt'>;
  preview?: TeacherPreview;
}
