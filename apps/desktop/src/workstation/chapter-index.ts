import type { CurriculumRange, WorkbenchState } from '@classmemo/shared';

export type ChapterQuestion = {
  id: string; sub?: string; grade?: string; kp?: string[]; src?: string; teachingRange?: CurriculumRange;
};
export type ChapterMatch = { range: CurriculumRange; source: '题目关联' | '资源关联' | '按知识点推测' };
export type ChapterFilter = { edition: string; volume: string; chapter: string; confirmed: boolean };

const clean = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const normalized = (value: string) => clean(value).normalize('NFKC').replace(/\s+/g,'').toLowerCase();
const grades: Record<string,string> = {初一:'七年级',初二:'八年级',初三:'九年级'};
const gradeOf = (value: string) => grades[value] || value;
const pointKey = (subject: string, point: string) => JSON.stringify([normalized(subject),normalized(point)]);
const points = (value: unknown) => Array.isArray(value) ? value.map(clean).filter(Boolean) : [];
export const volumeLabel = (range: CurriculumRange) =>
  [range.subject, gradeOf(range.grade),range.volume].filter(Boolean).join(' · ') || '未填册次';
export const editionLabel = (range: CurriculumRange) => range.edition || '未填版本';
export const chapterLabel = (range: CurriculumRange) => range.chapter || '未填章节';

export function chapterRange(value: unknown): CurriculumRange | undefined {
  if (!value || typeof value !== 'object') return;
  const data = value as CurriculumRange;
  const subject = clean(data.subject), edition = clean(data.edition), volume = clean(data.volume), chapter = clean(data.chapter);
  if (!subject || ![edition, volume, chapter].some(Boolean)) return;
  return {subject,edition,volume,chapter,stage:data.stage,grade:clean(data.grade),syllabus:clean(data.syllabus),
    knowledgePoints:points(data.knowledgePoints)};
}

// The bundled sample's own lesson plan groups its exercises by topic. Do not
// claim a publisher, or apply these groups to a teacher's independent bank.
const sampleGroups: [string, string[]][] = [
  ['三角形',['三角形三边关系','多边形内角和','多边形外角和','三角形内角和']],
  ['全等三角形',['全等三角形的判定','角平分线的性质']],
  ['轴对称',['关于坐标轴对称的点','等腰三角形的性质','轴对称图形']],
  ['整式的乘法与因式分解',['幂的运算','积的乘方','同底数幂的乘法','多项式乘多项式','平方差公式','完全平方公式','整式的混合运算','因式分解的概念','公式法分解因式','十字相乘法','提公因式法']],
  ['分式',['分式有意义的条件','分式的值为零','分式的运算','分式方程','分式方程的应用','分式的基本性质']],
];

function compatible(q: ChapterQuestion, range: CurriculumRange) {
  return (!q.sub || normalized(q.sub) === normalized(range.subject)) &&
    (!q.grade || !range.grade || gradeOf(q.grade) === gradeOf(range.grade));
}

export function chapterIndex(state: WorkbenchState, rawId: (id:string) => string = id => id) {
  const questions: ChapterQuestion[] = state.qb || [];
  const linked = new Map<string, CurriculumRange[]>();
  const topics = new Map<string, Map<string, CurriculumRange>>();
  const catalog = new Map<string, CurriculumRange>();
  function register(value: unknown, questionIds?: unknown) {
    const range = chapterRange(value);
    if (!range) return;
    const key = JSON.stringify([range.stage,range.subject,range.edition,range.grade,range.volume,range.chapter]);
    catalog.set(key,range);
    for (const id of points(questionIds)) {
      const raw = rawId(id), prior = linked.get(raw) || [];
      prior.push(range);
      linked.set(raw, prior);
    }
    if (!range.chapter) return;
    // Exact labels only. A word in the stem or another subject is insufficient
    // evidence for assigning a textbook chapter.
    for (const point of [range.chapter, ...range.knowledgePoints]) {
      const id = pointKey(range.subject,point);
      const matches = topics.get(id) || new Map<string,CurriculumRange>();
      matches.set(key, range);
      topics.set(id, matches);
    }
  }
  for (const resource of Object.values<WorkbenchState>(state.teachingResources || {})) register(resource,resource?.questionIds);
  for (const preferences of Object.values<WorkbenchState>(state.teachingPreferences || {})) register(preferences?.range);
  for (const lesson of state.lessons || []) register(lesson.teachingRange,lesson.teachingRange?.questionIds);
  for (const exam of state.exams || []) for (const range of exam.teachingRanges || []) register(range,range?.questionIds);
  for (const q of questions) register(q.teachingRange);

  const matches = new Map<string,ChapterMatch[]>();
  for (const q of questions) {
    const own = chapterRange(q.teachingRange);
    if (own) {
      matches.set(q.id,[{range:own,source:'题目关联'}]);
      continue;
    }
    const resources = linked.get(q.id)?.filter(range => compatible(q,range));
    if (resources?.length) {
      matches.set(q.id,resources.map(range => ({range,source:'资源关联'})));
      continue;
    }
    const candidates = new Map<string,CurriculumRange>();
    for (const point of points(q.kp)) {
      const related = topics.get(pointKey(q.sub || '',point));
      related?.forEach((range,key) => { if (compatible(q,range)) candidates.set(key,range); });
    }
    if (!candidates.size && state.demo && q.src === '示例题库' && q.sub === '数学') {
      for (const [chapter, labels] of sampleGroups) {
        if (!q.kp?.some(point => labels.includes(point))) continue;
        candidates.set(chapter,{edition:'示例教材',stage:'初中',grade:'八年级',subject:'数学',volume:'上册',
          chapter,knowledgePoints:q.kp,syllabus:''});
      }
    }
    matches.set(q.id,Array.from(candidates.values(),range => ({range,source:'按知识点推测'})));
  }
  return {matches, catalog:[...catalog.values()]};
}

export function chapterMatches(item: ChapterMatch, filter: ChapterFilter) {
  return (!filter.confirmed || item.source !== '按知识点推测') &&
    (!filter.edition || editionLabel(item.range) === filter.edition) &&
    (!filter.volume || volumeLabel(item.range) === filter.volume) &&
    (!filter.chapter || chapterLabel(item.range) === filter.chapter);
}

export function matchesQuestion(matches: ChapterMatch[], filter: ChapterFilter) {
  if (!filter.edition && !filter.volume && !filter.chapter && !filter.confirmed) return true;
  return matches.some(item => chapterMatches(item,filter));
}
