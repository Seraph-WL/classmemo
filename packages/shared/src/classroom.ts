import { compileActivity } from './activity';
import type { LessonTimer } from './lesson-timer';
import { validDeskRows, validDeskSizes, type RoomSeating } from './seating';
import { sanitizeCharacterLook, type CharacterLook } from './character-catalog';

export const maxClassroomSideSpace = 32768;
export const chalkboardTextLimits = { left: 80, right: 80, screen: 160 } as const;

export interface ClassroomSnapshot {
  kind: 'classroom' | 'praise' | 'birthday' | 'timer' | 'slide' | 'read-aloud' | 'blank';
  className: string;
  view: 'teacher' | 'student';
  title: string;
  message?: string;
  studentName?: string;
  studentSeed?: string;
  studentLook?: CharacterLook;
  figures?: string[];
  revealedAnswer?: string;
  interactiveHtml?: string;
  activitySlot?: string;
  sentences?: string[];
  students?: Array<{ id: string; name: string; seat: string; lookIndex?: number }>;
  looks?: CharacterLook[];
  teacherLookIndex?: number;
  seating?: RoomSeating;
  chalkboard?: { left: string; right: string; screen: string; open: boolean };
  duty?: { date: string; ids: string[] };
  scenery?: { sideSpace: number; teacherIcon: 'bun' | 'swoop' };
  secondsRemaining?: number;
  timer?: LessonTimer;
  celebrating?: boolean;
}

export interface ClassroomPresentationBridge {
  subscribe(listener: (snapshot: ClassroomSnapshot) => void): () => void;
}

export function sameCharacterLook(a?: CharacterLook, b?: CharacterLook) {
  return a === b || (!!a && !!b && a.baseId === b.baseId && a.accent === b.accent &&
    a.frontImage === b.frontImage && a.backImage === b.backImage);
}

/** Ignore the timer's remaining seconds so a tick can update its text in place. */
export function samePresentationContent(a: ClassroomSnapshot, b: ClassroomSnapshot) {
  if (a.kind !== b.kind || a.view !== b.view || a.title !== b.title || a.className !== b.className || a.message !== b.message) return false;
  if (a.timer?.mode !== b.timer?.mode || a.timer?.milliseconds !== b.timer?.milliseconds ||
      a.timer?.runningSince !== b.timer?.runningSince) return false;
  if (a.kind === 'classroom') return a.scenery?.sideSpace === b.scenery?.sideSpace &&
    a.scenery?.teacherIcon === b.scenery?.teacherIcon && a.teacherLookIndex === b.teacherLookIndex &&
    a.looks?.length === b.looks?.length && (a.looks ?? []).every((look, i) => sameCharacterLook(look, b.looks![i])) &&
    a.chalkboard?.left === b.chalkboard?.left && a.chalkboard?.right === b.chalkboard?.right &&
    a.chalkboard?.screen === b.chalkboard?.screen && a.chalkboard?.open === b.chalkboard?.open &&
    JSON.stringify(a.duty) === JSON.stringify(b.duty) && JSON.stringify(a.seating) === JSON.stringify(b.seating) &&
    a.students?.length === b.students?.length && (a.students ?? []).every((student, i) => {
      const next = b.students![i];
      return student.id === next.id && student.name === next.name && student.seat === next.seat && student.lookIndex === next.lookIndex;
    });
  if (a.kind === 'read-aloud') return a.sentences?.length === b.sentences?.length &&
    (a.sentences ?? []).every((sentence, i) => sentence === b.sentences?.[i]);
  if (a.kind === 'slide') return a.interactiveHtml === b.interactiveHtml && a.activitySlot === b.activitySlot && a.revealedAnswer === b.revealedAnswer && a.figures?.length === b.figures?.length && (a.figures ?? []).every((figure, i) => figure === b.figures![i]);
  return a.studentName === b.studentName && a.studentSeed === b.studentSeed && a.celebrating === b.celebrating &&
    sameCharacterLook(a.studentLook, b.studentLook);
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('课堂展示数据无效。');
  return value as Record<string, unknown>;
}

function text(value: unknown, max: number) {
  if (typeof value !== 'string') throw new Error('课堂展示文字无效。');
  return value.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '').slice(0, max).replace(/[\ud800-\udbff]$/, '');
}

// Board limits are measured in Unicode characters, as in the class editor.
function boardText(value: unknown, limit: number) {
  return Array.from(text(value, limit * 2)).slice(0, limit).join('');
}

export function sanitizeClassroomSnapshot(input: unknown): ClassroomSnapshot {
  const source = record(input);
  const { kind, view } = source;
  if (kind !== 'classroom' && kind !== 'praise' && kind !== 'birthday' && kind !== 'timer' && kind !== 'slide' && kind !== 'read-aloud' && kind !== 'blank') throw new Error('未知的课堂展示类型。');
  if (view !== 'teacher' && view !== 'student') throw new Error('课堂视角无效。');
  if (kind === 'blank') return { kind, view, title: '', className: '' };

  const result: ClassroomSnapshot = { kind, view, className: text(source.className, 80), title: text(source.title, 120) };
  if (kind === 'read-aloud') {
    if (!Array.isArray(source.sentences) || !source.sentences.length || source.sentences.length > 200)
      throw Error('每次领读可选 1 至 200 句。');
    result.sentences = source.sentences.map(line => {
      if (typeof line !== 'string' || line.length > 600 || !/[a-z]/i.test(line))
        throw Error('请将材料分成含英文字母的短句，每句最多 600 个字符。');
      return text(line, 600).trim();
    });
    return result;
  }
  if (source.message !== undefined) result.message = text(source.message, kind === 'slide' ? 12000 : 1200);
  if (kind === 'slide' && source.interactiveHtml !== undefined) {
    if (typeof source.interactiveHtml !== 'string') throw Error('互动页内容无效。');
    compileActivity(source.interactiveHtml);
    result.interactiveHtml = source.interactiveHtml;
  }
  if (kind === 'slide' && source.revealedAnswer !== undefined) result.revealedAnswer = text(source.revealedAnswer, 12000);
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
  if (kind === 'classroom' && source.looks !== undefined) {
    const looks = source.looks;
    if (!Array.isArray(looks) || looks.length > 201) throw Error('课堂角色形象过多。');
    // Rebuild the table from the visible roster and teacher. Imported snapshots
    // may also contain unassigned artwork or private labels.
    const publicLooks: CharacterLook[] = [];
    const indices = new Map<number, number | undefined>();
    const lookup = (index: unknown) => {
      if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= looks.length) return;
      if (!indices.has(index)) {
        const look = sanitizeCharacterLook(looks[index]);
        indices.set(index, look ? publicLooks.push(look) - 1 : undefined);
      }
      return indices.get(index);
    };
    const teacherIndex = lookup(source.teacherLookIndex);
    if (teacherIndex !== undefined) result.teacherLookIndex = teacherIndex;
    if (Array.isArray(source.students)) {
      const roster = source.students;
      result.students?.forEach((student, i) => {
        const index = lookup(roster[i].lookIndex);
        if (index !== undefined) student.lookIndex = index;
      });
    }
    if (publicLooks.length) result.looks = publicLooks;
  }
  if (kind === 'classroom' && source.chalkboard !== undefined) {
    const { left, right, screen, open } = record(source.chalkboard);
    if (typeof open !== 'boolean') throw Error('黑板开合状态无效。');
    result.chalkboard = {
      left: boardText(left, chalkboardTextLimits.left), right: boardText(right, chalkboardTextLimits.right),
      screen: boardText(screen, chalkboardTextLimits.screen), open,
    };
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
    if (typeof shape.sideSpace !== 'number' || !Number.isInteger(shape.sideSpace) || shape.sideSpace < 0 || shape.sideSpace > maxClassroomSideSpace ||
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
    const look = sanitizeCharacterLook(source.studentLook);
    if (look) {
      // A card shows one portrait. Leave rear artwork on the teacher's device.
      delete look.backImage;
      result.studentLook = look;
    }
    if (typeof source.celebrating === 'boolean') result.celebrating = source.celebrating;
  }
  if ((kind === 'timer' || kind === 'classroom') && source.timer !== undefined) {
    const { mode, milliseconds, runningSince } = record(source.timer);
    if ((mode !== 'stopwatch' && mode !== 'countdown') || typeof milliseconds !== 'number' ||
        !Number.isSafeInteger(milliseconds) || milliseconds < 0 || (runningSince !== null &&
        (typeof runningSince !== 'number' || !Number.isSafeInteger(runningSince) || runningSince < 0))) throw Error('课堂计时时间无效。');
    result.timer = { mode, milliseconds, runningSince };
  }
  if (kind === 'timer' && source.secondsRemaining !== undefined) {
    const seconds = source.secondsRemaining;
    if (typeof seconds !== 'number' || !Number.isFinite(seconds)) throw new Error('倒计时时间无效。');
    result.secondsRemaining = Math.min(86400, Math.max(0, Math.floor(seconds)));
  }
  return result;
}
