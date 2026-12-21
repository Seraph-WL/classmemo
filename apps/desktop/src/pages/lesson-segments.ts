import { timerSeconds, type LessonData, type LessonSegment, type LessonTimer } from '@classmemo/shared';

type Mode = NonNullable<LessonData['lessonType']>;
export const modes: Mode[] = ['新授课', '复习课', '实验课', '讲评课'];

const templates = {
  新授课: ['情境导入', '新知探究', '课堂练习', '小结与作业'],
  复习课: ['回忆旧知', '梳理联系', '分层训练', '查漏补缺'],
  实验课: ['安全与准备', '提出假设', '分组实验', '整理与交流'],
  讲评课: ['共性问题', '错因分析', '变式练习', '订正小结'],
  阅读: ['导读', '初读感知', '精读交流', '表达迁移'],
  语言: ['听说热身', '语境输入', '结对练习', '交流反馈'],
  数学: ['问题导入', '推理与示范', '独立练习', '归纳方法'],
  科学: ['观察现象', '建立模型', '探究验证', '归纳反思'],
};

function time(value?: string) {
  if (!value || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return NaN;
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
}
export function lessonDuration(data: Pick<LessonData,'startTime'|'endTime'>) {
  const diff = time(data.endTime) - time(data.startTime);
  return diff > 0 ? diff : undefined;
}
export function segmentSummary(rows: LessonSegment[], target: number) {
  const total = rows.reduce((sum, row) => sum + row.minutes, 0);
  return { total, overflow: total > target, delta: total - target };
}

// Constrained largest remainder. Reserve a whole minute for short activities,
// then recalculate the ratio of the others so rounding never loses class time.
export function fitMinutes(rows: LessonSegment[], target: number) {
  if (!rows.length || !Number.isSafeInteger(target) || target < rows.length ||
      rows.some(r => !Number.isSafeInteger(r.minutes) || r.minutes <= 0 || r.minutes > 1440)) {
    throw Error('每个环节至少需要 1 分钟，请调整时长或合并环节。');
  }
  const result = rows.map(r => ({ ...r }));
  let free = target;
  let indexes = rows.map((_, i) => i);
  while (indexes.length) {
    const sum = indexes.reduce((s, i) => s + rows[i].minutes, 0);
    const small = indexes.filter(i => free * rows[i].minutes < sum);
    if (small.length) {
      for (const i of small) result[i].minutes = 1;
      free -= small.length;
      indexes = indexes.filter(i => !small.includes(i));
      continue;
    }
    const parts = indexes.map(i => ({ i, share: free * rows[i].minutes / sum }));
    for (const {i, share} of parts) {
      result[i].minutes = Math.floor(share);
      free -= result[i].minutes;
    }
    parts.sort((a,b) => (b.share % 1) - (a.share % 1) || a.i - b.i);
    for (const {i} of parts.slice(0,free)) result[i].minutes++;
    break;
  }
  return result;
}
export function lessonPreset(subject = '', mode: Mode = '新授课', minutes = 45) {
  const key = mode !== '新授课' ? mode : /语文/.test(subject) ? '阅读' : /英语|外语/.test(subject) ? '语言'
    : /数学/.test(subject) ? '数学' : /物理|化学|生物|科学/.test(subject) ? '科学' : '新授课';
  const weights = mode === '实验课' ? [5, 5, 25, 10] : [5, 20, 15, 5];
  return fitMinutes(templates[key].slice(0, minutes).map((name, i) => ({ name, minutes: weights[i] })), minutes);
}
export function lessonPlan(data: LessonData, subject?: string) {
  return data.segments?.length ? data.segments :
    lessonPreset(data.subject || subject, data.lessonType, lessonDuration(data));
}
export function segmentClock(minutes: number, now: number): LessonTimer {
  return { mode: 'countdown', milliseconds: minutes * 60_000, runningSince: now };
}
export function segmentStatus(clock: LessonTimer, now: number) {
  const seconds = timerSeconds(clock, now);
  return { seconds, ending: seconds > 0 && seconds <= 30, finished: seconds === 0 };
}
