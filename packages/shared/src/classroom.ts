import { validDeskRows, validDeskSizes, type RoomSeating } from './seating';

export interface ClassroomSnapshot {
  kind: 'classroom' | 'praise' | 'birthday' | 'timer' | 'slide' | 'blank';
  className: string;
  view: 'teacher' | 'student';
  title: string;
  message?: string;
  studentName?: string;
  studentSeed?: string;
  figures?: string[];
  students?: Array<{ id: string; name: string; seat: string }>;
  seating?: RoomSeating;
  duty?: { date: string; ids: string[] };
  scenery?: { sideSpace: number; teacherIcon: 'bun' | 'swoop' };
  secondsRemaining?: number;
  celebrating?: boolean;
}

export interface ClassroomPresentationBridge {
  subscribe(listener: (snapshot: ClassroomSnapshot) => void): () => void;
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('课堂展示数据无效。');
  return value as Record<string, unknown>;
}

function text(value: unknown, max: number) {
  if (typeof value !== 'string') throw new Error('课堂展示文字无效。');
  return value.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '').slice(0, max).replace(/[\ud800-\udbff]$/, '');
}

export function sanitizeClassroomSnapshot(input: unknown): ClassroomSnapshot {
  const source = record(input);
  const { kind, view } = source;
  if (kind !== 'classroom' && kind !== 'praise' && kind !== 'birthday' && kind !== 'timer' && kind !== 'slide' && kind !== 'blank') throw new Error('未知的课堂展示类型。');
  if (view !== 'teacher' && view !== 'student') throw new Error('课堂视角无效。');
  if (kind === 'blank') return { kind, view, title: '', className: '' };

  const result: ClassroomSnapshot = { kind, view, className: text(source.className, 80), title: text(source.title, 120) };
  if (source.message !== undefined) result.message = text(source.message, kind === 'slide' ? 12000 : 1200);
  if (kind === 'slide' && source.figures !== undefined) {
    if (!Array.isArray(source.figures) || source.figures.length > 4 || !source.figures.every(value =>
        typeof value === 'string' && value.length <= 12 * 1024 * 1024 && /^data:image\/(?:png|jpe?g|webp|gif);base64,[a-zA-Z0-9+/]+=*$/.test(value))) throw Error('课件题图无效或过大，请缩小后重试。');
    result.figures = [...source.figures];
  }
  if (kind === 'classroom' && source.students !== undefined) {
    if (!Array.isArray(source.students) || source.students.length > 200) throw new Error('展示名单最多支持 200 人。');
    result.students = Array.from(source.students, item => {
      const student = record(item);
      return { id: text(student.id, 128), name: text(student.name, 80), seat: text(student.seat, 24) };
    });
  }
  if (kind === 'classroom' && source.duty !== undefined) {
    const { date, ids } = record(source.duty);
    const roster = new Set(result.students?.map(student => student.id));
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date ||
        !Array.isArray(ids) || ids.length > 200 || ids.some(id => typeof id !== 'string' || !roster.has(id)) ||
        new Set(ids).size !== ids.length) throw Error('今日值日名单无效。');
    result.duty = { date, ids: [...ids] };
  }
  if (kind === 'classroom' && source.scenery !== undefined) {
    const shape = record(source.scenery);
    if (typeof shape.sideSpace !== 'number' || !Number.isInteger(shape.sideSpace) || shape.sideSpace < 0 || shape.sideSpace > 1000 ||
        (shape.teacherIcon !== 'bun' && shape.teacherIcon !== 'swoop')) throw Error('教室外观无效。');
    result.scenery = { sideSpace: shape.sideSpace, teacherIcon: shape.teacherIcon };
  }
  if (kind === 'classroom' && source.seating !== undefined) {
    const shape = record(source.seating), side = record(shape.side);
    const integer = (v: unknown, min: number, max: number): v is number =>
      typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
    if (!validDeskSizes(shape.desks) || !integer(shape.rows, 1, 200) || !integer(side.l, 0, 2) || !integer(side.r, 0, 2)) {
      throw Error('座位布局无效。');
    }
    result.seating = { desks: [...shape.desks], rows: shape.rows, side: { l: side.l, r: side.r } };
    if (shape.deskRows !== undefined) {
      if (!validDeskRows(shape.deskRows, shape.rows)) throw Error('逐排桌组无效。');
      result.seating.deskRows = Object.fromEntries(Object.entries(shape.deskRows).map(([row, desks]) => [row, [...desks]]));
    }
  }
  if (kind === 'praise' || kind === 'birthday') {
    if (source.studentName !== undefined) result.studentName = text(source.studentName, 80);
    if (source.studentSeed !== undefined) result.studentSeed = text(source.studentSeed, 128);
    if (typeof source.celebrating === 'boolean') result.celebrating = source.celebrating;
  }
  if (kind === 'timer' && source.secondsRemaining !== undefined) {
    const seconds = source.secondsRemaining;
    if (typeof seconds !== 'number' || !Number.isFinite(seconds)) throw new Error('倒计时时间无效。');
    result.secondsRemaining = Math.min(86400, Math.max(0, Math.floor(seconds)));
  }
  return result;
}
