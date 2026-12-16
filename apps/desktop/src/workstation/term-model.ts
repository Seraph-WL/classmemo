import type { WorkbenchState } from '@classmemo/shared';

type Row = Record<string, any>;
export type TermClass = {
  id: string; name: string; room?: string; grade?: string; cmChalkboard?: Row;
  students: { id: string; name: string; no?: string }[];
};
export type NextTerm = {
  term: string; termStart: string; termEnd: string; grade: string; names: string[];
};
export type TermArchive = {
  id: string; createdAt: string; closed: boolean; term: string; termStart: string; termEnd: string;
  grade: string; classes: TermClass[]; periods: Row[]; hr?: string; hrNote?: string; boardLeft?: string;
  examIds: string[]; countdown?: Row;
};

// The ordinary workstation mapper persists each object key separately. Keep the
// archive out of the live collections and avoid a single growing history entity.
const arrays = ['changes','hw','units','points','exams'] as const;
const objects = ['tt','ctt','duty','prog','attendance','attendanceByClass'] as const;
export type TermContent = Record<typeof arrays[number], Row[]> & Record<typeof objects[number], Row>;

export function termHistory(state: WorkbenchState): TermArchive[] {
  return Object.values<TermArchive>(state.termArchives ?? {})
    .filter(row => row?.id && typeof row.createdAt === 'string' && Array.isArray(row.classes) && Array.isArray(row.examIds))
    .sort((a,b) => b.createdAt.localeCompare(a.createdAt));
}

export function archivedContent(state: WorkbenchState, id: string): TermContent {
  const entries = state.termArchiveData || {};
  const data = {} as TermContent;
  for (const field of arrays) data[field] = entries[id + ':' + field] || [];
  for (const field of objects) data[field] = entries[id + ':' + field] || {};
  return data;
}

const grades = [
  ['初一','初二','初三'], ['高一','高二','高三'],
  ['一年级','二年级','三年级','四年级','五年级','六年级','七年级','八年级','九年级'],
  ['1年级','2年级','3年级','4年级','5年级','6年级','7年级','8年级','9年级'],
];
export function promote(name: string, stage: string): string {
  for (const series of grades) {
    const from = series.findIndex(g => name.startsWith(g));
    if (from < 0) continue;
    // Graduating classes and unrecognised names require a teacher's decision.
    if (from === 5 && stage === '小学' || !series[from + 1]) return name;
    return series[from + 1] + name.slice(series[from].length);
  }
  return name;
}
function validDate(text: string) {
  const date = new Date(text + 'T00:00:00Z');
  return /^\d{4}-\d{2}-\d{2}$/.test(text) && isFinite(date.getTime()) && date.toISOString().slice(0,10) === text;
}
export function validateNextTerm(state: WorkbenchState, next: NextTerm) {
  if (!next.term.trim()) throw Error('请填写新学期名称。');
  if (!validDate(next.termStart) || !validDate(next.termEnd)) throw Error('请填写有效的开学和结束日期。');
  if (next.termEnd <= next.termStart) throw Error('结束日期应晚于开学日期。');
  const { termStart, termEnd } = state.settings;
  if (next.termStart <= termEnd || next.termStart <= termStart) throw Error('新学期应在当前学期结束后开始。请核对两个学期的日期。');
  if (next.names.length !== state.classes.length || next.names.some(name => !name.trim())) throw Error('请为每个班填写新班名。');
  if (new Set(next.names.map(name => name.trim())).size !== next.names.length) throw Error('班名重复，请为每个班填写不同的名称。');
}

export function prepareTerm(state: WorkbenchState, next?: NextTerm, now = new Date()) {
  if (next) validateNextTerm(state, next);
  const closed = new Set(termHistory(state).filter(item => item.closed).flatMap(item => item.examIds));
  // Grades stay available in student profiles and all-time comparisons. A
  // previously closed exam belongs to its original term only.
  const pending: Row[] = (state.exams || []).filter((exam: Row) => !closed.has(exam.id));
  // A test prepared in advance must still be eligible for the next archive
  // once its results arrive. Keep undated tests in this snapshot.
  const exams = next ? pending.filter(exam => !validDate(exam.date) || exam.date < next.termStart) : pending;
  const { term, termStart, termEnd, grade, hr, periods, countdown, hrNote, boardLeft } = state.settings;
  const classes: TermClass[] = state.classes;
  const archive: TermArchive = {
    id: crypto.randomUUID(), createdAt: now.toISOString(), closed: !!next,
    term: term?.trim() || [termStart, termEnd].filter(Boolean).join(' 至 ') || '未命名学期',
    termStart, termEnd, grade, hr, periods: periods || [], countdown, hrNote, boardLeft,
    classes: classes.map(({ id, name, grade, room, cmChalkboard, students }) => ({
      id, name, grade, room, cmChalkboard, students: students.map(({id, name, no}) => ({id, name, no})),
    })),
    examIds: exams.map(e => e.id),
  };
  const content: Row = {};
  for (const key of [...arrays, ...objects]) {
    const value = key === 'exams' ? exams : state[key];
    if (value && Object.keys(value).length) content[archive.id + ':' + key] = value;
  }
  // Never retain references to mutable classroom rows or capture earlier
  // snapshots, credentials, unrelated attachments or the teacher's chats.
  const result: WorkbenchState = {
    ...state, termArchives: { ...state.termArchives, [archive.id]: structuredClone(archive) },
    termArchiveData: { ...state.termArchiveData, ...structuredClone(content) },
  };
  if (next) {
    result.settings = { ...state.settings, term: next.term.trim(), grade: next.grade.trim(),
      termStart: next.termStart, termEnd: next.termEnd, hrNote: '', boardLeft: '', countdown: { label: '', date: '' } };
    result.classes = classes.map(({cmChalkboard, ...cls}, i) => ({
      ...cls, name: next.names[i].trim(),
      ...(cls.grade && cls.grade === grade ? {grade: next.grade.trim()} : {}),
    }));
    result.papers = (state.papers || []).map((paper: Row) => Object.keys(paper.pub?.hw || {}).length
      ? { ...paper, pub: { ...paper.pub, hw: {} } } : paper);
    for (const key of arrays) if (key !== 'exams') result[key] = [];
    for (const key of objects) result[key] = {};
  }
  return { state: result, archive, futureExams: pending.length - exams.length };
}
