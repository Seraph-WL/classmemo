import type { Entity, EntityKind } from './domain';
import { MARK_COLLECTION, markData, isMark } from './homework';
import { automaticDeskLayout, packDesks, seatColumns, validDeskRows, validDeskSizes } from './seating';

/** The upstream application deliberately permits additional JSON fields. */
export type WorkbenchState = Record<string, any>;
type JsonObject = Record<string, any>;
export interface WorkbenchEntity { id: string; kind: EntityKind; data: JsonObject; }
import { WORKBENCH_NAMESPACE, workstationMetadata as meta, workbenchRawId as rawId } from './workstation-identity';
export { WORKBENCH_NAMESPACE, workbenchRawId } from './workstation-identity';

const standardCollections = new Set(['classes', 'qb', 'papers', 'records', 'todos', 'exams', 'attendance', 'lessons', 'changes']);
const secretFields = new Set(['apikey', 'apikeys', 'password', 'passwords', 'secret', 'secretkey', 'privatekey', 'secretaccesskey', 'accesskey', 'accesskeyid', 'clientsecret', 'passphrase', 'authorization', 'token', 'accesstoken', 'refreshtoken', 'credential', 'credentials']);
const pathFields = new Set(['path', 'audiopath', 'filepath', 'modelpath', 'absolutepath', 'localpath']);
const localSettings = new Set(['providers', 'providerprofiles', 'providerconfig', 'providerconfiguration', 'syncconfig', 'syncconfiguration', 'modelconfig', 'modelconfiguration']);
const forbiddenProperties = new Set(['__proto__', 'prototype', 'constructor']);
const normalizeKey = (key: string) => key.replace(/[_-]/g, '').toLowerCase();
const object = (value: unknown): JsonObject => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : {};
const array = (value: unknown): any[] => Array.isArray(value) ? value : [];
const text = (value: unknown, fallback = '') => typeof value === 'string' ? value : fallback;
const has = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key);
const validId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const same = (a: unknown, b: unknown) => stableJson(a) === stableJson(b);
const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

/** Key ordering must not turn a harmless JSON round trip into a database write. */
export function stableJson(value: unknown): string {
  const sort = (v: any): any => Array.isArray(v) ? v.map(sort) : v && typeof v === 'object'
    ? Object.fromEntries(Object.keys(v).sort().map(key => [key, sort(v[key])])) : v;
  return JSON.stringify(sort(value));
}

/** Strip only configuration/credential fields; ordinary paper.key booleans remain intact. */
export function sanitizeWorkbenchState(state: WorkbenchState): WorkbenchState {
  const clean = (value: any, path: string[]): any => {
    if (Array.isArray(value)) return value.map(item => clean(item, path));
    if (!value || typeof value !== 'object') return value;
    const result: JsonObject = {};
    for (const [key, child] of Object.entries(value)) {
      const normalized = normalizeKey(key);
      if (forbiddenProperties.has(key) || secretFields.has(normalized) || localSettings.has(normalized)) continue;
      if (pathFields.has(normalized)) continue;
      if (path.length === 1 && path[0] === 'settings' && normalized === 'ai') {
        const ai = object(child);
        result[key] = Object.fromEntries(['mask', 'temp'].filter(k => has(ai, k)).map(k => [k, clean(ai[k], [...path, key, k])]));
      } else result[key] = clean(child, [...path, key]);
    }
    return result;
  };
  return clean(state, []);
}

/** Full SHA-256 avoids lossy escaping and keeps identifiers under the native 128-byte limit. */
export async function workstationId(...parts: string[]): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify([WORKBENCH_NAMESPACE, ...parts]));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return `ws_${Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')}`;
}

/** Uses the existing extension key encoding for arbitrary imported upstream identifiers. */
export async function workstationKey(collection: string, originalKey: string) {
  return new TextEncoder().encode(originalKey).length > 400 || originalKey.startsWith('@@')
    ? `@@${(await workstationId(collection, originalKey)).slice(3)}` : originalKey;
}
export async function homeworkEntityId(assignmentId: string) {
  return workstationId('extension', 'hw', await workstationKey('hw', 'id:' + assignmentId + ':0'));
}

export function attachmentIdFromUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  return /^classmemo:\/\/attachment\/([A-Za-z0-9_-]{1,128})$/.exec(value)?.[1];
}

const questionType: Record<string, string> = { choice: 'single', multi: 'multiple', blank: 'fill', write: 'essay', single: 'single', multiple: 'multiple', fill: 'fill', essay: 'essay' };
const upstreamType: Record<string, string> = { single: 'choice', multiple: 'multi', fill: 'blank', short: 'short', essay: 'write' };
const difficulty = ['easy', 'medium', 'hard'];
const numberOr = (value: unknown, fallback: number): number => typeof value === 'number' && Number.isFinite(value) ? value : fallback;
function layoutColumns(layout: JsonObject | undefined, count: number, fallback: number) {
  if (validDeskSizes(layout?.deskSizes)) {
    const widths = validDeskRows(layout.deskRows, layout.rows) ? Object.values(layout.deskRows).map(seatColumns) : [];
    return Math.max(seatColumns(layout.deskSizes), ...widths);
  }
  if (layout && layout.auto !== false) {
    const per = [1, 2, 3].includes(layout.per) ? layout.per : 2;
    return automaticDeskLayout(count, per).groups * per;
  }
  return numberOr(layout?.groups, 0) * numberOr(layout?.per, 0) || fallback;
}
const dateOf = (value: unknown, fallback = '1970-01-01') => /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) ? String(value) : fallback;
function observationDay(timestamp: string) {
  // Native records are saved in UTC. Dates written by teachers and explicit offsets already carry their calendar day.
  if (!timestamp.endsWith('Z')) return timestamp.slice(0, 10);
  const instant = new Date(timestamp);
  if (!Number.isFinite(instant.getTime())) return '';
  const month = String(instant.getMonth() + 1).padStart(2, '0');
  return `${instant.getFullYear()}-${month}-${String(instant.getDate()).padStart(2, '0')}`;
}
// Changing the input format leaves previous columns in the row. Keep them in
// upstream metadata, but count only the displayed columns, just like stuTotal.
function scoreTotal(value: unknown, exam: JsonObject): number | undefined {
  const row = object(value);
  const keys = new Set(array(exam.parts).map(part => text(part?.name)).filter(Boolean));
  let sum: number | undefined;
  for (const key of keys) {
    const score = row[key];
    if (typeof score === 'number' && Number.isFinite(score)) sum = (sum ?? 0) + score;
  }
  return sum;
}
const examFull = (exam: JsonObject) => array(exam.parts).reduce((sum, part) => sum + Math.max(0, numberOr(part?.full, 0)), 0)
  || 100;
const link = (value: string | undefined, key: string): JsonObject => value ? { [key]: value } : {};

function questionData(q: JsonObject, existing: JsonObject, state: WorkbenchState): JsonObject {
  const imageId = (key: unknown) => attachmentIdFromUrl(object(state.qimg)[String(key || '')]);
  const answerFigureAttachmentIds = array(q.answerFigureKeys).map(imageId).filter((id): id is string => !!id);
  const figureAttachmentIds = [...new Set([q.img, ...array(q.extraFigureKeys)].map(imageId)
    .filter((id): id is string => !!id && !answerFigureAttachmentIds.includes(id)))];
  const attachmentIds = [...new Set([...array(existing.attachmentIds), ...figureAttachmentIds, ...answerFigureAttachmentIds])];
  return { ...existing, stem: text(q.stem) || '（图片题目）', type: questionType[text(q.type)] || 'short', answer: text(q.ans),
    options: array(q.opts), explanation: text(q.ana), subject: text(q.sub), knowledgePoints: array(q.kp),
    ...(q.teachingRange ? { teachingRange: q.teachingRange } : {}), ...(typeof q.grade === 'string' ? {grade: q.grade} : {}),
    difficulty: difficulty[Math.max(0, Math.min(2, numberOr(q.diff, 2) - 1))], source: text(q.src), reviewed: q.reviewed !== false,
    ...(attachmentIds.length || has(existing, 'attachmentIds') ? { attachmentIds } : {}),
    ...(answerFigureAttachmentIds.length || has(existing, 'answerFigureAttachmentIds') ? { answerFigureAttachmentIds } : {}),
    ...(figureAttachmentIds.length || has(existing, 'figureAttachmentIds') ? { figureAttachmentIds } : {}) };
}

function readQuestion(data: JsonObject, fallback: JsonObject, id: string, state: WorkbenchState): JsonObject {
  const original = object(object(data.upstream).value), raw = Object.keys(fallback).length ? fallback : original;
  const hasRaw = Object.keys(raw).length > 0;
  const result: JsonObject = hasRaw ? copy(raw) : { id, sub: '', type: 'short', stem: '', opts: [], ans: '', ana: '', kp: [], diff: 2, score: 5, img: '', src: '', ct: 0 };
  result.id ||= id;
  if (data.teachingRange) result.teachingRange = copy(data.teachingRange);
  if (typeof data.grade === 'string') result.grade = data.grade;
  result.stem = data.stem === '（图片题目）' && raw.stem === '' ? '' : text(data.stem, text(raw.stem));
  result.type = (questionType[text(raw.type)] || 'short') === data.type && raw.type ? raw.type : upstreamType[text(data.type)] || 'short';
  for (const [upstream, standard] of [['ans', 'answer'], ['ana', 'explanation'], ['sub', 'subject'], ['opts', 'options'], ['kp', 'knowledgePoints'], ['src', 'source']]) {
    if (data[standard] !== undefined && (!hasRaw || has(raw, upstream) || (Array.isArray(data[standard]) ? data[standard].length : data[standard]))) result[upstream] = copy(data[standard]);
  }
  if (data.difficulty && (!hasRaw || has(raw, 'diff'))) result.diff = difficulty.indexOf(data.difficulty) + 1 || 2;
  // A projected paper can contain a draft, even though drafts are never
  // included in the editable bank. Preserve its review gate on a round trip.
  if (data.reviewed === false) result.reviewed = false;
  else if (data.reviewed === true && result.reviewed === false) delete result.reviewed;
  // Source PDFs/photos can contain answers. Only explicitly confirmed figures enter papers.
  const answers = array(data.answerFigureAttachmentIds).filter(validId);
  const figures = array(data.figureAttachmentIds).filter(id => validId(id) && !answers.includes(id));
  function imageKey(attachmentId: string, oldKey?: string): string {
    const url = `classmemo://attachment/${attachmentId}`;
    if (oldKey && state.qimg[oldKey] === url) return oldKey;
    const key = `attachment-${attachmentId}`;
    state.qimg[key] = url;
    return key;
  }
  result.img = figures.length ? imageKey(figures[0], result.img) : '';
  if (figures.length > 1) result.extraFigureKeys = figures.slice(1).map((id, i) => imageKey(id, raw.extraFigureKeys?.[i]));
  else delete result.extraFigureKeys;
  if (answers.length) result.answerFigureKeys = answers.map((id, i) => imageKey(id, raw.answerFigureKeys?.[i]));
  else delete result.answerFigureKeys;
  return result;
}

/** Reconstruct only records that this front end can edit; unrelated native records remain native. */
export function entitiesToWorkbench(defaultState: WorkbenchState, all: Entity[]): WorkbenchState {
  const state = sanitizeWorkbenchState(copy(defaultState));
  const active = all.filter(e => !e.deletedAt);
  const upstream = active.filter(e => e.kind === 'workstation' && e.data.namespace === WORKBENCH_NAMESPACE);
  const shapes = new Map<string, JsonObject>();
  const orders = new Map<string, string[]>();
  const keyNames = new Map<string, string>();
  const indexed = new Map<string, { value: any; index: number }[]>();
  const push = (collection: string, value: any, index: number) => {
    const entries = indexed.get(collection) || []; entries.push({ value, index }); indexed.set(collection, entries);
  };
  for (const e of upstream) {
    if (e.data.collection === '__shape') shapes.set(String(e.data.key), object(e.data.value));
    if (e.data.collection === '__order') orders.set(String(e.data.key), array(e.data.value));
    if (e.data.collection === '__keyNames') { const v = object(e.data.value); keyNames.set(`${v.collection}\0${v.key}`, text(v.name)); }
  }
  // Observation order belongs to the list, not each observation. A new
  // classroom entry must not revise every existing student's observations.
  const recordOrder = new Map((orders.get('records') || []).map((key, index) =>
    [keyNames.get('records\0' + key) || key, index]));
  for (const [collection, shape] of shapes) {
    const name = text(shape.name, collection);
    if (forbiddenProperties.has(name)) continue;
    if (shape.kind === 'array') state[name] = [];
    if (shape.kind === 'object') state[name] = name === 'settings' ? object(state.settings) : {};
  }
  state.qimg = object(state.qimg);
  for (const e of upstream) {
    const collection = String(e.data.collection), key = String(e.data.key), value = copy(e.data.value);
    if (collection.startsWith('__')) {
      if (collection === '__state' && !forbiddenProperties.has(key)) state[key] = value;
      continue;
    }
    if (collection === 'examScores' || collection === 'examSubjectScores' || collection === 'attendanceUnassigned') continue;
    const name = text(shapes.get(collection)?.name, collection);
    const decodedKey = keyNames.get(`${collection}\0${key}`) || key;
    if (forbiddenProperties.has(name) || forbiddenProperties.has(decodedKey)) continue;
    const shape = shapes.get(collection)?.kind || (Array.isArray(state[name]) ? 'array' : 'object');
    if (shape === 'array') push(name, value, orders.get(collection)?.indexOf(key) ?? Number.MAX_SAFE_INTEGER);
    else { state[name] = object(state[name]); state[name][decodedKey] = value; }
  }
  const idMaps = new Map<EntityKind, Map<string, string>>();
  for (const e of active) { const entries = idMaps.get(e.kind) || new Map<string, string>(); entries.set(e.id, rawId(e)); idMaps.set(e.kind, entries); }
  const upstreamId = (kind: EntityKind, id: unknown) => typeof id === 'string' ? idMaps.get(kind)?.get(id) || id : '';
  const classes = new Map<string, JsonObject>();
  const rosterCounts = new Map<string, number>();
  const membershipsByStudent = new Map<string, string[]>();
  for (const e of active.filter(e => e.kind === 'student')) {
    const memberships = array(e.data.classIds);
    membershipsByStudent.set(e.id, memberships);
    for (const cid of memberships) rosterCounts.set(cid, (rosterCounts.get(cid) || 0) + 1);
  }
  for (const e of active.filter(e => e.kind === 'class')) {
    const m = meta(e), raw = object(m?.value), d = e.data;
    const desks = packDesks(numberOr(d.seatColumns, 6), 2);
    const value: JsonObject = m ? copy(raw) : { id: e.id, name: d.name, color: classes.size, room: '', seats: {}, layout: { per: 2, auto: false, groups: desks.length, deskSizes: desks, rows: 6, order: 'row', side: { l: 0, r: 0 } } };
    value.id = rawId(e); value.name = d.name; value.students = [];
    if (typeof d.grade === 'string') value.grade = d.grade;
    if (d.note !== undefined && (has(raw, 'note') || d.note)) value.note = d.note;
    value.seats = object(value.seats);
    classes.set(e.id, value); push('classes', value, numberOr(m?.index, Number.MAX_SAFE_INTEGER));
  }
  for (const e of active.filter(e => e.kind === 'student')) {
    const m = meta(e), d = e.data;
    for (const cid of array(d.classIds)) {
      const cls = classes.get(cid); if (!cls) continue;
      const raw = object(object(m?.classValues)[cls.id] || m?.value);
      const value: JsonObject = m ? copy(raw) : { id: e.id, name: d.name, no: text(d.number), tags: [], comments: [], note: text(d.note) };
      if (!m && typeof d.gender === 'string') value.gender = d.gender;
      if (!m && typeof d.family === 'string') value.family = d.family;
      value.id = rawId(e); value.name = d.name;
      if (d.number !== undefined) value.no = d.number;
      if (d.note !== undefined) value.note = d.note;
      value.tags ||= []; value.comments ||= []; value.note ??= '';
      cls.students.push({ value, index: numberOr(object(m?.classIndexes)[cls.id], Number.MAX_SAFE_INTEGER) });
      if (!m && typeof d.seat === 'number' && d.seat > 0 && !cls.seats[value.id]) {
        const columns = layoutColumns(cls.layout, rosterCounts.get(cid) || 0, 6);
        cls.seats[value.id] = `${Math.floor((d.seat - 1) / columns)}-${(d.seat - 1) % columns}`;
      }
    }
  }
  for (const cls of classes.values()) cls.students = cls.students.sort((a: any, b: any) => a.index - b.index).map((entry: any) => entry.value);
  const exams = new Map<string, JsonObject>();
  const questionEntities = new Map(active.filter(e => e.kind === 'question').map(e => [e.id, e]));
  for (const e of active) {
    const m = meta(e), raw = object(m?.value), d = e.data, index = numberOr(m?.index, Number.MAX_SAFE_INTEGER);
    // Closed attendance and timetable exceptions remain ordinary native rows
    // for historical queries. Only the active workbench excludes them.
    if (m?.archivedTerm && (e.kind === 'attendance' || (e.kind === 'lesson' && m.collection === 'changes'))) continue;
    const value: JsonObject = m ? copy(raw) : {};
    if (e.kind === 'question' && d.reviewed === true) {
      const question = readQuestion(d, raw, rawId(e), state);
      if (!m) question.ct = Date.parse(e.updatedAt) || 0;
      push('qb', question, index);
    }
    if (e.kind === 'todo') {
      Object.assign(value, { id: rawId(e), text: d.content, done: d.done });
      for (const [up, native, kind] of [['cid', 'classId', 'class'], ['sid', 'studentId', 'student']] as const) {
        if (d[native]) value[up] = upstreamId(kind, d[native]);
        else delete value[up];
      }
      if (d.dueAt) value.due = d.dueAt;
      else delete value.due;
      push('todos', value, index);
    }
    if (e.kind === 'event' && d.studentId) {
      Object.assign(value, { id: rawId(e), sid: upstreamId('student', d.studentId), text: d.summary });
      if (d.recordId && !value.source) value.source = 'classmemo-observation';
      if (!m) value.type = '其他';
      if (d.occurredAt || !m) value.date = observationDay(text(d.occurredAt, e.updatedAt));
      if (d.classId && (has(raw, 'cid') || !m)) value.cid = upstreamId('class', d.classId);
      if (!d.classId) delete value.cid;
      push('records', value, recordOrder.get(`id:${value.id}:0`) ?? Number.MAX_SAFE_INTEGER);
    }
    if (e.kind === 'paper') {
      Object.assign(value, { id: rawId(e), title: d.title });
      if (!m) Object.assign(value, { kind: 'quiz', sub: text(d.subject), cids: d.classId ? [upstreamId('class', d.classId)] : [], date: e.updatedAt.slice(0, 10), note: text(d.instructions), key: false, pub: { exam: '', hw: {} }, ct: Date.parse(e.updatedAt) || 0, ut: Date.parse(e.updatedAt) || 0 });
      if (d.subject !== undefined && (has(raw, 'sub') || d.subject)) value.sub = d.subject;
      if (d.instructions !== undefined && (has(raw, 'note') || d.instructions)) value.note = d.instructions;
      value.items = array(d.items).map(item => {
        const qdata = object(item.question || questionEntities.get(item.questionId)?.data);
        const qid = upstreamId('question', item.questionId);
        const itemId = qdata.upstream?.collection === 'paperItems' ? qdata.upstream.value?.id : undefined;
        const original = object(array(raw.items).find(q => itemId && q.id === itemId)
          || array(raw.items).find(q => (q.qid || q.id) === qid));
        const q = readQuestion(qdata, original, text(original.id, String(qid)), state);
        if (!original.id) q.id = String(itemId || qid);
        q.qid = has(original, 'qid') ? original.qid : qid;
        q.score = item.points; return q;
      });
      push('papers', value, index);
    }
    if (e.kind === 'assessment') {
      Object.assign(value, { id: rawId(e), name: d.title, date: d.date, scores: {}, ss: {} });
      if (Array.isArray(d.teachingRanges)) value.teachingRanges = copy(d.teachingRanges);
      if (!m) Object.assign(value, { type: '其他', cids: d.classId ? [upstreamId('class', d.classId)] : [], parts: [{ name: '成绩', full: d.maxScore }], subs: [] });
      const paper = idMaps.get('paper')?.get(String(d.paperId || ''));
      if (paper) value.paper = paper;
      else delete value.paper;
      exams.set(e.id, value); push('exams', value, index);
    }
    if (e.kind === 'lesson') {
      if (m?.collection === 'changes') {
        Object.assign(value, { id: rawId(e), date: d.date });
        if (d.classId) value.cid = upstreamId('class', d.classId);
        if (d.title !== (raw.title || raw.note || raw.kind || '课程')) value.note = d.title;
        push('changes', value, index);
        continue;
      }
      Object.assign(value, { id: rawId(e), title: d.title, date: d.date, status: d.status });
      if (d.teachingRange) value.teachingRange = copy(d.teachingRange);
      if (d.classId) value.cid = upstreamId('class', d.classId);
      else delete value.cid;
      for (const [native, up] of [['startTime', 'start'], ['endTime', 'end'], ['content', 'content'], ['subject', 'subject']]) {
        if (d[native]) value[up] = d[native];
        else if (value[up]) delete value[up];
      }
      for (const key of ['periodId', 'unitId', 'progressCompletion']) {
        if (d[key]) value[key] = d[key];
        else delete value[key];
      }
      push('lessons', value, index);
    }
    if (e.kind === 'attendance') {
      if (!classes.has(String(d.classId))) continue;
      const day = state.attendance[d.date as string] ||= {};
      for (const [sid, status] of Object.entries(object(d.students))) {
        const memberships = membershipsByStudent.get(sid);
        if (!memberships) continue;
        let target = day;
        if (memberships.length !== 1 || memberships[0] !== d.classId) {
          // The original class owns the record even if the student transfers or shares two rosters.
          const scoped = state.attendanceByClass ??= {};
          const date = scoped[d.date as string] ??= {};
          target = date[upstreamId('class', d.classId)] ??= {};
        }
        target[upstreamId('student', sid)] = status;
      }
    }
  }
  for (const e of active.filter(e => e.kind === 'score')) {
    const exam = exams.get(String(e.data.assessmentId)); if (!exam) continue;
    const raw = object(meta(e)?.value), part = text(array(exam.parts)[0]?.name, '成绩');
    const matches = scoreTotal(raw, exam) === e.data.score;
    exam.scores[upstreamId('student', e.data.studentId)] = matches ? copy(raw) : { [part]: e.data.score };
  }
  for (const e of upstream) {
    if (e.data.collection === 'examScores' || e.data.collection === 'examSubjectScores') {
      try {
        const [eid, sid] = JSON.parse(String(e.data.key));
        const exam = [...exams.values()].find(ex => ex.id === eid);
        if (exam) exam[e.data.collection === 'examScores' ? 'scores' : 'ss'][sid] = copy(e.data.value);
      } catch { /* An unknown/malformed foreign extension is preserved in the database. */ }
    }
    if (e.data.collection === 'attendanceUnassigned') state.attendance[String(e.data.key)] = { ...object(state.attendance[String(e.data.key)]), ...object(e.data.value) };
  }
  for (const [collection, entries] of indexed) state[collection] = entries.sort((a, b) => a.index - b.index).map(entry => entry.value);
  // The classroom edits a map in memory. Only the individual status rows are persisted.
  const assignments = new Map<string, JsonObject>();
  for (const hw of array(state.hw)) {
    hw.st = {};
    assignments.set(JSON.stringify([hw.cid, hw.id]), hw);
  }
  for (const entity of upstream) {
    const mark = markData(entity);
    if (!mark) continue;
    const hw = assignments.get(JSON.stringify([mark.cid, mark.aid]));
    if (!hw || forbiddenProperties.has(mark.sid)) continue;
    if (mark.status) hw.st[mark.sid] = mark.status;
  }
  // Existing native classes should open directly; no demonstration data is generated.
  if (classes.size) { state.settings = object(state.settings); state.settings.onboarded = true; state.settings.cur ||= classes.values().next().value?.id || ''; }
  return sanitizeWorkbenchState(state);
}

/** Build per-record drafts. Revisions and atomic commit belong to the repository. */
export async function workbenchToEntities(state: WorkbenchState, previous: WorkbenchState, all: Entity[]): Promise<Map<string, WorkbenchEntity>> {
  const result = new Map<string, WorkbenchEntity>();
  const existing = new Map(all.map(e => [e.id, e]));
  const idMaps = new Map<string, Map<string, string>>();
  for (const e of all) { const entries = idMaps.get(e.kind) || new Map<string, string>(); entries.set(rawId(e), e.id); idMaps.set(e.kind, entries); }
  const resolve = async (kind: EntityKind, id: unknown, context = '') => {
    const key = String(id || context); const known = idMaps.get(kind)?.get(key);
    if (known) return known;
    const value = validId(key) ? key : await workstationId('entity', kind, key);
    const entries = idMaps.get(kind) || new Map<string, string>(); entries.set(key, value); idMaps.set(kind, entries); return value;
  };
  const add = (id: string, kind: EntityKind, data: JsonObject) => {
    const old = existing.get(id), duplicate = result.get(id);
    if ((old && old.kind !== kind) || (duplicate && (duplicate.kind !== kind || !same(duplicate.data, data)))) throw new Error(`标识冲突，无法保存 ${id}`);
    result.set(id, { id, kind, data });
  };
  const extension = async (collection: string, key: string, value: any, links: JsonObject = {}) => {
    const id = await workstationId('extension', collection, key);
    add(id, 'workstation', { namespace: WORKBENCH_NAMESPACE, collection, key, value, ...links });
  };
  const metadata = (collection: string, key: string, value: any, index?: number) => ({ namespace: WORKBENCH_NAMESPACE, collection, key, value, ...(index !== undefined ? { index } : {}) });
  const handled = new Map<string, Set<number>>();
  const mark = (collection: string, index: number) => { const set = handled.get(collection) || new Set<number>(); set.add(index); handled.set(collection, set); };
  const classes = array(state.classes);
  const classIds = new Map<string, string>();
  const students = new Map<string, { raw: JsonObject; cid: string; index: number }[]>();
  const nativeStudentIds = new Map<string, string>();
  for (let index = 0; index < classes.length; index++) {
    const cls = object(classes[index]); if (!cls.id || !cls.name) continue;
    const id = await resolve('class', cls.id); classIds.set(String(cls.id), id);
    const { students: ignored, ...raw } = cls;
    const base = object(existing.get(id)?.data);
    const columns = layoutColumns(cls.layout, array(cls.students).length, 0);
    add(id, 'class', { ...base, name: cls.name, ...(has(cls, 'grade') ? {grade: cls.grade} : {}), ...(has(cls, 'note') ? { note: cls.note } : {}), ...(columns > 0 ? { seatColumns: columns } : {}), upstream: metadata('classes', String(cls.id), raw, index) });
    mark('classes', index);
    for (const [studentIndex, value] of array(cls.students).entries()) {
      const student = object(value); if (!student.id || !student.name) continue;
      const entries = students.get(String(student.id)) || []; entries.push({ raw: student, cid: String(cls.id), index: studentIndex }); students.set(String(student.id), entries);
    }
  }
  const previousClasses = new Set(array(previous.classes).map(c => String(c.id)));
  for (const [sid, entries] of students) {
    const id = await resolve('student', sid); nativeStudentIds.set(sid, id);
    const base = object(existing.get(id)?.data);
    const changed = entries.filter(entry => {
      const before = array(array(previous.classes).find(c => c.id === entry.cid)?.students).find(s => s.id === sid);
      return before && !same(before, entry.raw);
    });
    const primary = (changed[0] || entries[0]).raw;
    const sharedField = (source: string, canonical: string) => {
      let previouslyVisible = false;
      for (const entry of entries) {
        const before = array(array(previous.classes).find(c => c.id === entry.cid)?.students).find(s => s.id === sid);
        if (!before) continue;
        previouslyVisible = true;
        if (!same(before[source], entry.raw[source])) return entry.raw[source];
      }
      // Several upstream class rows can represent one native student. Reordering
      // those rows must not let an untouched stale copy undo a saved common field.
      return previouslyVisible && has(base, canonical) ? base[canonical] : primary[source];
    };
    const preserved = array(base.classIds).filter(cid => !previousClasses.has(rawId(existing.get(cid) || { id: cid, data: {} } as Entity)) && ![...classIds.values()].includes(cid));
    const memberships = [...new Set([...entries.map(entry => classIds.get(entry.cid)!), ...preserved])];
    const classValues = Object.fromEntries(entries.map(entry => [entry.cid, entry.raw]));
    const classIndexes = Object.fromEntries(entries.map(entry => [entry.cid, entry.index]));
    const owner = classes.find(c => c.id === entries[0].cid), key = String(object(owner?.seats)[sid] || '');
    const position = key.match(/^(\d+)-(\d+)$/);
    const columns = layoutColumns(owner?.layout, array(owner?.students).length, 6);
    const studentData = { ...base };
    if (/^[LR][01]$/.test(key)) delete studentData.seat;
    add(id, 'student', { ...studentData, name: sharedField('name', 'name'), classIds: memberships,
      ...(has(primary, 'no') ? { number: String(sharedField('no', 'number') ?? '') } : {}), ...(has(primary, 'note') ? { note: sharedField('note', 'note') ?? '' } : {}),
      ...(position ? { seat: Number(position[1]) * columns + Number(position[2]) + 1 } : {}),
      upstream: { ...metadata('students', sid, primary), classValues, classIndexes } });
  }
  // Hidden membership must survive removal from the classes shown by this front end.
  for (const e of all.filter(e => e.kind === 'student' && !e.deletedAt && !nativeStudentIds.has(rawId(e)))) {
    const memberships = array(e.data.classIds), previouslyVisible = memberships.some(cid => previousClasses.has(rawId(existing.get(cid) || { id: cid, data: {} } as Entity)));
    const remaining = memberships.filter(cid => !previousClasses.has(rawId(existing.get(cid) || { id: cid, data: {} } as Entity)));
    if (previouslyVisible && remaining.length) add(e.id, 'student', { ...e.data, classIds: remaining });
  }
  const classLink = (raw: JsonObject) => classIds.get(String(raw.cid || raw.classId || ''));
  const studentLink = (raw: JsonObject) => nativeStudentIds.get(String(raw.sid || raw.studentId || ''));
  const relationLinks = (raw: unknown): JsonObject => ({ ...link(classLink(object(raw)), 'classId'), ...link(studentLink(object(raw)), 'studentId') });
  for (const [index, raw] of array(state.qb).entries()) {
    const q = object(raw); if (!q.id || !(q.stem || q.ans || q.img)) continue;
    const id = await resolve('question', q.id), base = existing.get(id);
    if (base && !base.deletedAt && base.data.reviewed !== true) throw new Error('未校对题目必须先在题目收件箱确认，不能直接写入已校对题库。');
    add(id, 'question', { ...questionData(q, object(base?.data), state), upstream: metadata('qb', String(q.id), q, index) });
    mark('qb', index);
  }
  for (const [index, raw] of array(state.papers).entries()) {
    const p = object(raw); if (!p.id) continue;
    const id = await resolve('paper', p.id), base = object(existing.get(id)?.data), items = [];
    for (const [itemIndex, value] of array(p.items).entries()) {
      const q = object(value), questionId = await resolve('question', q.qid || q.id, `${p.id}-item-${itemIndex}`);
      const oldItem = object(array(base.items).find(item => item.question?.upstream?.value?.id === q.id)
        || array(base.items).find(item => item.questionId === questionId));
      items.push({ questionId, points: Math.max(0, numberOr(q.score, 5)),
        ...(oldItem.bankSnapshot ? {bankSnapshot:true} : {}), ...(oldItem.sourceStamp ? {sourceStamp:oldItem.sourceStamp} : {}), question: { ...questionData(q, object(oldItem.question || existing.get(questionId)?.data), state), upstream: metadata('paperItems', String(q.id || itemIndex), q, itemIndex) } });
    }
    const cids = array(p.cids).map(cid => classIds.get(String(cid))).filter(Boolean);
    add(id, 'paper', { ...base, title: text(p.title, '未命名试卷'), subject: text(p.sub), instructions: text(p.note), items,
      ...(cids.length ? { classId: cids[0], classIds: cids } : {}), upstream: metadata('papers', String(p.id), p, index) });
    mark('papers', index);
  }
  for (const collection of ['records', 'todos', 'lessons', 'changes']) {
    const previousById = new Map<unknown, JsonObject>();
    for (const item of array(previous[collection])) {
      if (item?.id && !previousById.has(item.id)) previousById.set(item.id, item);
    }
    for (const [index, value] of array(state[collection]).entries()) {
      const raw = object(value), kind = collection === 'records' ? 'event' : collection === 'todos' ? 'todo' : 'lesson';
      if (!raw.id || (collection === 'records' && (!raw.text || !studentLink(raw))) || (collection === 'todos' && !raw.text) || (collection === 'changes' && (raw.act !== 'set' || !raw.pid || !raw.date))) continue;
      const id = await resolve(kind, raw.id), base = object(existing.get(id)?.data), data: JsonObject = { ...base, ...relationLinks(raw), upstream: metadata(collection, String(raw.id), raw, collection === 'records' ? undefined : index) };
      const previousRaw = object(previousById.get(raw.id));
      for (const [source, target] of [['cid', 'classId'], ['sid', 'studentId'], ['due', 'dueAt'], ['start', 'startTime'], ['end', 'endTime'], ['content', 'content'], ['subject', 'subject']]) {
        if (has(previousRaw, source) && !raw[source]) delete data[target];
      }
      if (collection === 'records') Object.assign(data, { summary: raw.text,
        occurredAt: base.occurredAt && raw.date === previousRaw.date ? base.occurredAt : dateOf(raw.date),
        ...(raw.type && (!base.summary || raw.type !== previousRaw.type) ? { tags: [...new Set([...array(base.tags), String(raw.type)])] } : {}) });
      if (collection === 'todos') Object.assign(data, { content: raw.text, done: !!raw.done, ...(raw.due ? { dueAt: raw.due } : {}) });
      if (collection === 'lessons') for (const key of ['periodId','unitId','progressCompletion']) {
        if (raw[key]) data[key] = raw[key];
        else delete data[key];
      }
      if (collection === 'lessons') Object.assign(data, { title: text(raw.title, '课程'), date: dateOf(raw.date), status: raw.status === 'completed' ? 'completed' : 'planned', ...(raw.start ? { startTime: raw.start } : {}), ...(raw.end ? { endTime: raw.end } : {}), ...(raw.content ? { content: raw.content } : {}), ...(raw.subject ? { subject: raw.subject } : {}) });
      if (collection === 'changes') {
        const period = object(array(state.settings?.periods).find(p => p.id === raw.pid));
        Object.assign(data, { title: raw.title || raw.note || raw.kind || '课程', date: dateOf(raw.date), status: base.status || 'planned',
          ...(period.start ? { startTime: period.start } : {}), ...(period.end ? { endTime: period.end } : {}) });
      }
      add(id, kind, data); mark(collection, index);
    }
  }
  const storedScores = new Map<string, Entity>();
  for (const row of all) {
    if (row.kind === 'score') {
      const key = JSON.stringify([row.data.assessmentId, row.data.studentId]);
      if (!row.deletedAt || !storedScores.has(key)) storedScores.set(key, row);
    }
  }
  for (const [index, value] of array(state.exams).entries()) {
    const exam = object(value); if (!exam.id) continue;
    const id = await resolve('assessment', exam.id), base = object(existing.get(id)?.data), cids = array(exam.cids).map(cid => classIds.get(String(cid))).filter(Boolean);
    const { scores: ignoredScores, ss: ignoredSubjects, ...raw } = exam;
    const paperId = exam.paper ? idMaps.get('paper')?.get(String(exam.paper)) : undefined;
    const maxScore = examFull(exam);
    const data: JsonObject = { ...base, title: text(exam.name, '考试'), date: dateOf(exam.date), maxScore, ...(cids.length ? { classId: cids[0], classIds: cids } : {}) };
    // idMaps also contains deleted papers and papers removed in this batch.
    if (paperId && result.get(paperId)?.kind === 'paper') data.paperId = paperId;
    else { delete data.paperId; delete raw.paper; }
    add(id, 'assessment', { ...data, upstream: metadata('exams', String(exam.id), raw, index) });
    mark('exams', index);
    for (const [sid, row] of Object.entries(object(exam.scores))) {
      const studentId = nativeStudentIds.get(sid), key = JSON.stringify([exam.id, sid]);
      const score = scoreTotal(row, exam);
      if (studentId && score !== undefined && score >= 0 && score <= maxScore) {
        const native = storedScores.get(JSON.stringify([id, studentId]));
        const scoreId = native?.id || await workstationId('score', String(exam.id), sid);
        const cid = students.get(sid)?.map(s => classIds.get(s.cid)).find(c => cids.includes(c));
        add(scoreId, 'score', { ...object(native?.data), assessmentId: id, studentId, score, maxScore, ...link(cid, 'classId'), upstream: metadata('examScores', key, row) });
      } else await extension('examScores', key, row, studentId ? { studentId } : {});
    }
    for (const [sid, row] of Object.entries(object(exam.ss))) await extension('examSubjectScores', JSON.stringify([exam.id, sid]), row, link(nativeStudentIds.get(sid), 'studentId'));
  }
  const dates = new Set([...Object.keys(object(state.attendance)), ...Object.keys(object(state.attendanceByClass))]);
  for (const date of dates) {
    const statuses = state.attendance?.[date];
    const byClass = new Map<string, JsonObject>(), unassigned: JsonObject = {};
    function putStatus(cid: string, sid: string, status: unknown) {
      const values = byClass.get(cid) ?? {};
      values[sid] = status;
      byClass.set(cid, values);
    }
    for (const [sid, status] of Object.entries(object(statuses))) {
      const member = students.get(sid), studentId = nativeStudentIds.get(sid);
      if (!member?.length || !studentId || !['present', 'absent', 'late', 'leave'].includes(String(status))) { unassigned[sid] = status; continue; }
      // An unscoped mark belongs to one roster even when a student joins a second class.
      const owner = member.find(m => m.cid === state.settings?.hr) || member[0];
      putStatus(classIds.get(owner.cid)!, studentId, status);
    }
    for (const [classKey, marks] of Object.entries(object(state.attendanceByClass?.[date]))) {
      const cid = classIds.get(classKey);
      if (!cid) continue;
      for (const [sid, status] of Object.entries(object(marks))) {
        const id = nativeStudentIds.get(sid);
        if (id) putStatus(cid, id, status);
      }
    }
    for (const e of all.filter(e => e.kind === 'attendance' && !e.deletedAt && e.data.date === date && [...classIds.values()].includes(String(e.data.classId)))) {
      const cid = String(e.data.classId);
      if (!byClass.has(cid)) byClass.set(cid, {});
    }
    for (const [cid, values] of byClass) {
      const native = all.find(e => e.kind === 'attendance' && e.data.classId === cid && e.data.date === date);
      const id = native?.id || await workstationId('attendance', cid, date);
      add(id, 'attendance', { ...object(native?.data), classId: cid, date, students: values, upstream: metadata('attendance', JSON.stringify([date, cid]), values) });
    }
    if (Object.keys(unassigned).length || !byClass.size) await extension('attendanceUnassigned', date, unassigned);
  }
  const persistedMarks = new Map<string, Set<string>>();
  for (const entity of all) {
    const m = markData(entity);
    if (!m) continue;
    const key = JSON.stringify([m.cid, m.aid]);
    const ids = persistedMarks.get(key) || new Set<string>();
    ids.add(m.sid); persistedMarks.set(key, ids);
  }
  const encodeCollection = async (name: string) => new TextEncoder().encode(name).length <= 100 && !name.startsWith('__') ? name : `root-${(await workstationId(name)).slice(3)}`;
  for (const [name, value] of Object.entries(state)) {
    if (name === 'attendanceByClass') continue; // Represented by the native per-class attendance rows.
    if (name === 'attendance') { await extension('__shape', name, { name, kind: 'object' }); continue; }
    if (Array.isArray(value) || (value && typeof value === 'object')) {
      const collection = await encodeCollection(name), isArray = Array.isArray(value), kind = isArray ? 'array' : 'object';
      await extension('__shape', collection, { name, kind });
      const occurrences = new Map<string, number>();
      const entries: [string, any][] = isArray ? value.map((entry, index) => {
        if (typeof entry?.id !== 'string') return [`index:${index}`, entry];
        const count = occurrences.get(entry.id) ?? 0;
        occurrences.set(entry.id, count + 1);
        return [`id:${entry.id}:${count}`, entry];
      }) : Object.entries(value);
      const keys: string[] = [];
      for (const [index, [originalKey, entry]] of entries.entries()) {
        const key = await workstationKey(collection, originalKey);
        keys.push(key);
        if (originalKey !== key) await extension('__keyNames', await workstationId(collection, key), { collection, key, name: originalKey });
        if (isArray && standardCollections.has(name) && handled.get(name)?.has(index)) continue;
        if (name === 'classes' && handled.get(name)?.has(index)) continue;
        if (name === 'hw' && entry?.id && entry.cid) {
          const { st, ...assignment } = entry;
          const statuses = object(st);
          await extension(collection, key, assignment, relationLinks(entry));
          const known = persistedMarks.get(JSON.stringify([entry.cid, entry.id])) || new Set<string>();
          for (const sid of new Set([...Object.keys(statuses), ...known])) {
            const status = statuses[sid] ?? null;
            // A cleared status must reach peers, including devices that were offline.
            if (!isMark(status) || (status === null && !known.has(sid))) continue;
            await extension(MARK_COLLECTION, await workstationKey(MARK_COLLECTION, JSON.stringify([entry.cid, entry.id, sid])), { cid: entry.cid, aid: entry.id, sid, status },
              { ...relationLinks(entry), ...link(nativeStudentIds.get(sid), 'studentId') });
          }
          continue;
        }
        const image = name === 'qimg' ? attachmentIdFromUrl(entry) : undefined;
        const libraryFiles = name === 'settings' && key === 'characterLibrary'
          ? [...new Set(array(entry).flatMap(role => [object(role).frontImage, object(role).backImage]).map(attachmentIdFromUrl).filter(validId))]
          : name === 'teachingResources' ? array(object(entry).attachmentIds).filter(validId) : [];
        await extension(collection, key, entry, { ...relationLinks(entry), ...(libraryFiles.length ? { attachmentIds: libraryFiles } : {}), ...(image ? { attachmentIds: [image] } : {}) });
      }
      if (isArray) await extension('__order', collection, keys);
    } else await extension('__state', name, value);
  }
  return result;
}
