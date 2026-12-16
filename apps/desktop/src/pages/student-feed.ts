import type {
  Entity, EventData, RecordData, TeacherCollaborationResult, TeacherInboxItem, TeacherOutgoing, TodoData,
} from "@classmemo/shared";

export type GrowthEntry =
  | (Entity<RecordData> & {kind:"record"})
  | (Entity<EventData> & {kind:"event"})
  | (Entity<TodoData> & {kind:"todo"});

export type Activity =
  | {kind:"attendance"; id:string; date:string; className?:string; status:string}
  | {kind:"incoming"; id:string; date:string; data:TeacherInboxItem}
  | {kind:"outgoing"; id:string; date:string; data:TeacherOutgoing; recipient:string};

export type FeedEntry = GrowthEntry | Activity;
export type FeedFilter = "all" | "observations" | "cooperation" | "follow" | "attendance";

const labels = { present:"出勤", absent:"缺勤", leave:"请假", late:"迟到" };
type Marks = Record<string, unknown>;
interface AttendanceState {
  classes: {id:string; name:string; students:{id:string}[]}[];
  settings?: {hr?:string};
  attendance?: Record<string, Marks>;
  attendanceByClass?: Record<string, Record<string, Marks>>;
}

export function attendanceEntries(state: AttendanceState, sid: string): Activity[] {
  const items: Activity[] = [];
  const roster = state.classes.filter(cls => cls.students.some(student => student.id === sid));
  const primary = roster.find(cls => cls.id === state.settings?.hr) ?? roster[0];
  const names = new Map(state.classes.map(cls => [cls.id, cls.name]));
  const dates = new Set([...Object.keys(state.attendance ?? {}), ...Object.keys(state.attendanceByClass ?? {})]);
  for (const date of dates) {
    const sheets = state.attendanceByClass?.[date] ?? {};
    const marks = new Map<string, unknown>();
    if (primary) marks.set(primary.id, state.attendance?.[date]?.[sid]);
    for (const [classId, students] of Object.entries(sheets)) {
      if (Object.hasOwn(students, sid)) marks.set(classId, students[sid]);
    }
    for (const [classId, value] of marks) {
      if (typeof value !== "string" || !Object.hasOwn(labels, value)) continue;
      items.push({kind:"attendance", id:"attendance:" + date + ":" + classId, date,
        className:names.get(classId), status:labels[value as keyof typeof labels]});
    }
  }
  return items;
}

export function collaborationEntries(state: TeacherCollaborationResult | undefined, studentId: string): Activity[] {
  if (!state) return [];
  const items: Activity[] = [];
  for (const data of state.items) {
    if (data.studentId === studentId) items.push({kind:"incoming", id:"incoming:" + data.id, date:data.date, data});
  }
  const recipients = new Map(state.memberships.map(m => [m.id, m.homeroomName]));
  for (const data of state.outbox) {
    if (data.studentId === studentId) items.push({kind:"outgoing", id:"outgoing:" + data.id, date:data.date,
      data, recipient:recipients.get(data.membershipId) || "原班主任"});
  }
  return items;
}

export function occurrenceOf(entry: FeedEntry) {
  return "date" in entry ? entry.date : (entry.kind === "event" && entry.data.occurredAt) || entry.updatedAt;
}

export const pageSize = 20;

// A local item can displace at most one SQLite row. Only fetch the window
// that can contribute to this page, keeping the server's order on ties.
export function feedWindow(page: number, extraCount: number) {
  const end = (page + 1) * pageSize;
  const start = Math.max(0, page * pageSize - extraCount);
  return { start, end };
}

export function feedPage(page: number, rows: {items:GrowthEntry[]; total:number; start:number}, extras: Activity[]) {
  const offset = page * pageSize - rows.start;
  const all = [...rows.items, ...extras];
  if (extras.length) all.sort((a,b) => Date.parse(occurrenceOf(b)) - Date.parse(occurrenceOf(a)));
  return {items:all.slice(offset, offset + pageSize), total:rows.total + extras.length};
}
