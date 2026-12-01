import type { Upstream } from './runtime';

export interface DayPeriod {
  id: string;
  period: string;
  start: string;
  end: string;
  title: string;
  room: string;
  kind: string;
  classId?: string;
  changed: boolean;
  cancelled: boolean;
}
export interface TeacherAgenda {
  periods: DayPeriod[];
  nextDay?: { date: string; periods: DayPeriod[] };
  term: string;
  week: number | null;
  weeklyRegular: number;
  closure?: string;
  classCount: number;
}

export function periodChangeLabel(p: DayPeriod) {
  if (p.cancelled) return p.classId ? '停课' : '已取消';
  if (p.changed) return p.classId ? '调课' : '调整';
  return '';
}

export function teacherPeriods(u: Upstream, date: string): DayPeriod[] {
  return u.lessonsOn(date).map((entry: Upstream): DayPeriod => {
    // On a whole-day closure, lessonsOn clears even a replacement slot. Keep
    // the replacement's teacher/class and room when displaying the cancelled row.
    const change = entry.change;
    const slot = entry.slot ?? (change && change.act !== 'cancel' ? change : entry.base) ?? {};
    const cls = slot.cid && u.clsById(slot.cid);
    const kind = slot.kind || (cls ? '正课' : '');
    const teaching = cls && u.CLASS_KINDS.includes(kind);
    return {
      id: entry.pid, period: entry.p.name, start: entry.p.start, end: entry.p.end,
      title: teaching ? cls.name : slot.note || kind || '其他安排', kind, room: slot.room || '',
      classId: teaching ? cls.id : undefined, changed: !!entry.changed, cancelled: !!entry.cancelled,
    };
  }).sort((a: DayPeriod, b: DayPeriod) => u.timeMin(a.start) - u.timeMin(b.start));
}

function clockMinutes(time: string) {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}
function localMinutes(now: Date) { return now.getHours() * 60 + now.getMinutes(); }

export function currentPeriod(periods: DayPeriod[], now: Date) {
  const minutes = localMinutes(now);
  return periods.find(p => !p.cancelled && clockMinutes(p.start) <= minutes && minutes < clockMinutes(p.end));
}

export function currentTeachingPeriod(periods: DayPeriod[], now: Date) {
  return currentPeriod(periods.filter(p => p.classId), now);
}

export function nextTeachingPeriod(periods: DayPeriod[], now: Date) {
  const minutes = localMinutes(now);
  return periods.find(p => p.classId && !p.cancelled && clockMinutes(p.start) > minutes);
}

export function teacherAgenda(u: Upstream, now: Date, getPeriods: (day: string) => DayPeriod[]): TeacherAgenda {
  const date = u.todayStr(now);
  const periods = getPeriods(date);
  let nextDay: TeacherAgenda['nextDay'];
  const minutes = localMinutes(now);
  if (!periods.some(p => p.classId && !p.cancelled && clockMinutes(p.end) > minutes)) {
    for (let i = 1; i <= 14; i++) {
      const nextDate = u.addDays(date, i);
      const next = getPeriods(nextDate);
      if (next.some(p => p.classId && !p.cancelled)) {
        nextDay = { date: nextDate, periods: next };
        break;
      }
    }
  }
  const st = u.S.settings;
  const off = u.S.changes?.findLast((c: { date: string; pid: string }) => c.date === date && c.pid === '*');
  return {
    periods, nextDay, term: st.term, week: st.termEnd && date > st.termEnd ? null : u.weekNo(date),
    closure: off ? ['全天停课', off.note && off.note !== '全天停课' && off.note].filter(Boolean).join(' · ') : undefined,
    classCount: u.S.classes.length,
    weeklyRegular: u.S.classes.reduce((sum: number, cls: { id: string }) => sum + u.weeklyCount(cls.id, '正课'), 0),
  };
}
