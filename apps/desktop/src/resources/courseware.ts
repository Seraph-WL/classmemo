import { type CoursewareSlide, type Entity, type LessonData, type QuestionData } from '@classmemo/shared';
import { localDate, request } from '../api';
import { loadResourceSelection, type ResourceSelection, type LibraryResource, type Extension } from './model';

export type DeckLesson = LessonData & { slides: CoursewareSlide[] };
export const emptyPage = (): CoursewareSlide => ({
  title: '',
  body: '',
  notes: '',
});
export function exercisePages(q: QuestionData, number: number): CoursewareSlide[] {
  if (q.reviewed === false || q.source === 'photo-inbox') throw Error('第 ' + number + ' 题尚未校对，请先确认题目。');
  const figures = [...new Set(q.figureAttachmentIds)].filter(id => !q.answerFigureAttachmentIds?.includes(id));
  const pages: CoursewareSlide[] = [{
    title: '课堂练习 ' + number,
    body: [q.stem, ...(q.options || []).map((text, i) => String.fromCharCode(65 + i) + '. ' + text)].join(
      '\n',
    ),
    notes: [q.answer && '参考答案　' + q.answer, q.explanation, q.source].filter(Boolean).join('\n'),
    ...(q.answer ? { revealText: q.answer } : {}),
    figureIds: figures.slice(0, 4),
    ...(q.answerFigureAttachmentIds?.length ? {teacherFigureIds:[...new Set(q.answerFigureAttachmentIds)]} : {}),
  }];
  for (let i = 4; i < figures.length; i += 4) {
    pages.push({ title: '课堂练习 ' + number + ' · 续图', body: '', notes: '', figureIds: figures.slice(i, i + 4) });
  }
  return pages;
}

export async function openDeck(id?: string, selected?: ResourceSelection, classId?: string) {
  const lessonId = id || selected?.lessonId;
  const original = lessonId ? await request<Entity<LessonData> | null>('entity.get', { id: lessonId }) : null;
  if (lessonId && (!original || original.deletedAt || original.kind !== 'lesson'))
    throw Error('这节课程已移除，请从课程列表重新选择。');
  const saved = original?.data;
  const linked = saved?.teachingRange;
  const material = selected || linked || (!saved ? await loadResourceSelection() : undefined);
  const addedIds = [...new Set(material?.questionIds ?? [])].filter(
    (id) => !saved?.slides || !saved.teachingQuestionIds?.includes(id),
  );
  const questionRows = await Promise.all(
    addedIds.map((id) => request<Entity<QuestionData> | null>('entity.get', { id })),
  );
  if (questionRows.some((r) => !r || r.deletedAt || r.kind !== 'question'))
    throw Error('所选题目已发生变化，请返回科目资源重新选题。');
  const subject = selected?.subject || saved?.subject || material?.subject || '';
  const chapter = material?.chapter || saved?.chapter || '';
  const title = saved?.title || chapter || (subject ? subject + '课件' : '新课件');
  const syllabus = material?.syllabus || saved?.syllabus || '';
  const knowledgePoints = [
    ...new Set([...(saved?.knowledgePoints || []), ...(material?.knowledgePoints || [])]),
  ];
  const resources = [...new Set([...(saved?.teachingResourceIds || []), ...(material?.resourceIds || [])])];
  const sourceRows = await Promise.all(
    resources.map((id) => request<Extension<LibraryResource> | null>('entity.get', { id })),
  );
  const sources = sourceRows
    .filter((row): row is Extension<LibraryResource> => !!row && !row.deletedAt && row.kind === 'workstation')
    .map((row) => row.data.value);
  const basis = [saved?.objectives, syllabus, ...knowledgePoints].filter(Boolean).join('\n');
  const slides = saved?.slides?.length
    ? [...saved.slides]
    : [
        {
          title,
          body: basis,
          notes: sources.map((r) => [r.title, r.source, r.sourceUrl].filter(Boolean).join(' · ')).join('\n'),
        },
        ...(saved?.content ? [{ title: '课堂活动', body: saved.content, notes: '' }] : []),
      ];
  for (const [i, row] of questionRows.entries())
    slides.push(...exercisePages(row!.data, (saved?.teachingQuestionIds?.length || 0) + i + 1));
  if (slides.length > 100) throw Error('课件最多 100 页，请减少一次选入的题目。');
  const questionIds = [...new Set([...(saved?.teachingQuestionIds || []), ...addedIds])];
  const lesson: DeckLesson = {
    ...saved,
    title,
    date: saved?.date || localDate(),
    status: saved?.status || 'planned',
    classId: saved ? saved.classId : classId || undefined,
    subject,
    chapter,
    syllabus,
    knowledgePoints,
    slides,
    ...(material
      ? {
          teachingRange: {
            stage: material.stage,
            grade: material.grade,
            edition: material.edition,
            volume: material.volume,
            subject,
            chapter,
            syllabus,
            knowledgePoints,
            resourceIds: resources,
            questionIds,
          },
        }
      : {}),
    teachingQuestionIds: questionIds,
    teachingResourceIds: resources,
  };
  return { original, lesson, sources };
}
