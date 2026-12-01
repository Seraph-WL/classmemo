type Student = { id: string; name: string };
type Class = { id: string; students: Student[] };
export type Point = { cid: string; sid: string; t: number; d: number; r?: string };
export type Honor = { sid: string; name: string; pts: number };
export type ClassroomHonors = { week: Honor[]; month: Honor[] };

export function periodStart(period: 'week' | 'month', now: Date) {
  const day = period === 'week' ? now.getDate() - (now.getDay()+6)%7 : 1;
  return new Date(now.getFullYear(),now.getMonth(),day).getTime();
}

export function classroomHonors(cls: Class | null | undefined, points: Point[] = [], now = new Date()): ClassroomHonors {
  const startOfWeek = periodStart('week',now);
  const startOfMonth = periodStart('month',now);
  const week = new Map<string, number>(), month = new Map<string, number>();
  for (const point of points) {
    if (point.cid !== cls?.id || !Number.isFinite(point.d) || point.t > now.getTime()) continue;
    if (point.t >= startOfWeek) week.set(point.sid, (week.get(point.sid) ?? 0) + point.d);
    if (point.t >= startOfMonth) month.set(point.sid, (month.get(point.sid) ?? 0) + point.d);
  }
  function rank(totals: Map<string, number>) {
    return (cls?.students ?? []).map(s => ({sid: s.id, name: s.name, pts: totals.get(s.id) ?? 0}))
      .filter(item => item.pts > 0).sort((a,b) => b.pts - a.pts);
  }
  return {week: rank(week), month: rank(month)};
}
