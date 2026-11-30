import { characterSvg, readCustomCharacters, resolveCharacterLook, sameCharacterLook, sanitizeClassroomSnapshot, type CharacterLook, type ClassroomSnapshot } from '@classmemo/shared';
import type { Upstream } from './runtime';
import { roomSeating } from './seating';

type Student = { id: string; name: string; gender?: string; role?: string; characterId?: string };
type Class = { id: string; name: string; students: Student[]; cmChalkboard?: ClassroomSnapshot['chalkboard'] };
export type Praise = { id: string; cid: string; sid: string; type: '表扬'; text: string; date: string; source: 'classmemo-praise'; reason: string; detail?: string; pointId?: string };

export function preferences(u: Upstream) {
  const value = u.S.settings.classroom ?? {};
  return { birthdays: value.birthdays !== false, pointByDefault: value.pointByDefault === true, motion: value.motion !== false };
}

export function studentClass(u: Upstream, sid?: string): Class | undefined {
  const current: Class | undefined = u.curCls();
  return !sid || current?.students.some(s => s.id === sid) ? current : u.clsOfStu(sid);
}

export function savePraise(u: Upstream, sid: string, reason: string, detail: string, plusOne: boolean): Praise {
  const cls = studentClass(u, sid);
  reason = reason.trim(); detail = detail.trim();
  if (!cls?.students.some(s => s.id === sid)) throw Error('请先选择学生。');
  if (!reason) throw Error('请填写具体表现。');
  const record: Praise = {
    id: u.uid('r'), cid: cls.id, sid, type: '表扬', text: reason + (detail ? '：' + detail : ''),
    reason, ...(detail ? { detail } : {}), date: u.todayStr(), source: 'classmemo-praise',
  };
  if (plusOne) {
    record.pointId = u.uid('p');
    u.S.points.unshift({ id: record.pointId, cid: cls.id, sid, d: 1, r: reason, t: Date.now() });
  }
  u.S.records.unshift(record);
  u.save();
  return record;
}

export function undoPraise(u: Upstream, id: string) {
  const record: Praise | undefined = u.S.records.find((r: Praise) => r.id === id && r.source === 'classmemo-praise');
  if (!record) return false;
  if (record.pointId) u.S.points = u.S.points.filter((p: { id: string }) => p.id !== record.pointId);
  u.S.records = u.S.records.filter((r: Praise) => r.id !== id);
  u.save();
  return true;
}

export const classroomView = (u: Upstream) => u.viewFlip() ? 'teacher' as const : 'student' as const;
export function roomSnapshot(u: Upstream, title = '我们的教室', shareDuty = false): ClassroomSnapshot {
  const cls: Class | undefined = u.curCls();
  const layout = u.clsLayout(cls);
  const date = shareDuty && cls && u.isHr(cls.id) ? u.todayStr() : undefined;
  const seats = u.seatMapOf(cls, layout).of;
  const library = readCustomCharacters(u.S.settings?.characterLibrary);
  const looks: CharacterLook[] = [];
  const indexOfLook = (look: CharacterLook | undefined) => {
    if (!look) return;
    const index = looks.findIndex(item => sameCharacterLook(item, look));
    return index < 0 ? looks.push(look) - 1 : index;
  };
  const teacher = u.S.settings?.teacher;
  const teacherLookIndex = teacher ? indexOfLook(resolveCharacterLook(teacher, 'teacher', library)) : undefined;
  const students = (cls?.students ?? []).map(s => ({ id: s.id, name: s.name, seat: seats[s.id] ?? '',
    lookIndex: indexOfLook(resolveCharacterLook(s, 'student', library)) }));
  return sanitizeClassroomSnapshot({ kind: 'classroom', className: cls?.name ?? '', view: classroomView(u), title,
    chalkboard: cls?.cmChalkboard,
    seating: cls ? roomSeating(layout) : undefined,
    duty: date && cls ? {
      date, ids: u.dutyOn(cls.id, date).map((student: Student) => student.id),
    } : undefined,
    scenery: Number.isInteger(u.Cls?.extra) ? { sideSpace: u.Cls.extra,
      teacherIcon: u.S.settings?.teacher?.gender === 'M' ? 'swoop' : 'bun' } : undefined,
    students, looks, teacherLookIndex });
}

export function studentCharacterLook(u: Upstream, student: Student) {
  return resolveCharacterLook(student, 'student', readCustomCharacters(u.S.settings?.characterLibrary));
}

export function cardSnapshot(u: Upstream, kind: 'birthday' | 'praise', cls: Class, sid: string, message: string) {
  const s = cls.students.find(s => s.id === sid);
  if (!s || !message.trim()) throw Error('请选择学生并填写展示内容。');
  return sanitizeClassroomSnapshot({ kind, view: classroomView(u), className: cls.name, title: kind === 'praise' ? '课堂表扬' : '生日快乐',
    studentName: s.name, studentSeed: s.id, studentLook: studentCharacterLook(u, s), message: message.trim(), celebrating: preferences(u).motion });
}

export function praiseSnapshot(u: Upstream, record: Praise) {
  const cls = u.S.classes.find((c: Class) => c.id === record.cid);
  if (!cls) throw Error('未找到记录所属班级。');
  return cardSnapshot(u, 'praise', cls, record.sid, record.reason);
}

export function subjectPraiseContext(records: readonly Upstream[], sid: string, cid: string) {
  const lines = records.filter(r => r.source === 'classmemo-praise' && r.sid === sid && r.cid === cid && typeof r.text === 'string')
    .slice(0, 6).map(r => String(r.date ?? '').slice(0, 10) + ' ' + r.text.slice(0, 240).replace(/[\ud800-\udbff]$/, ''));
  return lines.length ? '最近的课堂表现记录：\n' + lines.join('\n') + '\n' : '';
}

export function birthdayPrompt(u: Upstream, draft: string) {
  // Use the existing roster-aware name masking locally. The provider needs no
  // persistent pseudonym, even when the teacher mentions more than one student.
  const material = u.S.settings.ai?.mask !== false ? u.Mask.apply(draft).replace(/【学生\d+】/g, '同学') : draft;
  return [{ role: 'system', content: '用中文润色老师写的生日祝福，保留原意，不补充个人事实。只返回一段简短的祝福正文。' },
    { role: 'user', content: material }];
}

export class DraftRefinement {
  private active?: AbortController;
  cancel() { this.active?.abort(); this.active = undefined; }
  async run(read: () => string, apply: (result: string) => void, complete: (signal: AbortSignal) => Promise<string>) {
    if (this.active) return false;
    const start = read(), controller = new AbortController();
    this.active = controller;
    try {
      const result = (await complete(controller.signal)).trim();
      if (controller.signal.aborted || read() !== start) return false;
      if (!result) throw Error('模型返回了空内容。');
      apply(result); return true;
    } catch (error) {
      if (controller.signal.aborted) return false;
      throw error;
    } finally { if (this.active === controller) this.active = undefined; }
  }
}

export function escapeMarkup(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

export function birthdayDocument(name: string, message: string, seed: string, look?: CharacterLook) {
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>生日祝福</title><style>' +
    '@page{size:A5 landscape;margin:12mm}*{box-sizing:border-box}body{margin:0;font-family:sans-serif;color:#33342f}article{padding:9mm 11mm;border:1px solid #c9c0b1;border-top:4px solid #cc6947;border-radius:8px;background:#fcf8ef}header{display:flex;align-items:center;gap:7mm}h1{margin:2mm 0;font-size:24pt}small{font-size:11pt;color:#745e4d}p{font-size:14pt;line-height:1.65;white-space:pre-wrap;overflow-wrap:anywhere}</style></head><body><article><header>' +
    characterSvg({ seed, look, pose: 'wave' }, 85) + '<div><small>生日快乐</small><h1>' + escapeMarkup(name) + '</h1></div></header><p>' +
    escapeMarkup(message) + '</p></article></body></html>';
}
