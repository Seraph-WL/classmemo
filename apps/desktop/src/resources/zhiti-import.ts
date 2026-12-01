import { workstationId, type Entity, type QuestionData, type ZhitiPaper } from '@classmemo/shared';
import { request } from '../api';
import { extensionWrite, grades, libraryCollection, type Extension, type LibraryResource, type ResourceSelection, type Stage } from './model';

export type ZhitiDraft = QuestionData & { zhitiKey: string };

export async function saveZhitiDrafts(paper: ZhitiPaper, selection: ResourceSelection, drafts: QuestionData[]) {
  const allowed = new Set(paper.questions.map(q => q.key));
  const rows = drafts.map(draft => {
    const { zhitiKey, ...data } = draft as ZhitiDraft;
    if (!allowed.has(zhitiKey)) throw Error('找不到题目与原卷的对应关系，请重新选择试卷。');
    return { key: zhitiKey, data };
  });
  if (!rows.length) throw Error('请至少保留一道题。');
  const grade = paper.grade || selection.grade;
  const stage = (Object.keys(grades) as Stage[]).find(s => grades[s].includes(grade)) || selection.stage;
  const subject = paper.subject || selection.subject;
  const key = 'zhiti-' + paper.key + (paper.subject && paper.grade ? '' : '-' + stage + '-' + subject + '-' + grade);
  const resourceId = await workstationId('extension', libraryCollection, key);
  const commit = async () => {
    const prior = await request<Extension<LibraryResource> | null>('entity.get', { id: resourceId });
    const previous = prior && !prior.deletedAt ? prior.data.value : undefined;
    const ids = new Set(previous?.questionIds || []);
    const ops = [];
    for (const { key: id, data } of rows) {
      const q = await request<Entity<QuestionData> | null>('entity.get', { id });
      if (q?.deletedAt) throw Error('有题目已在另一处删除，请重新选择本卷核对。');
      ids.add(id);
      if (!q) ops.push({ method: 'entity.put', params: { kind: 'question', id, expectedRevision: 0, data: { ...data, reviewed: true } } });
    }
    if (previous && !ops.length && ids.size === previous.questionIds.length) return true;
    const order = new Map(paper.questions.map((q, index) => [q.key, index]));
    const questionIds = [...ids].sort((a, b) => (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity));
    const value: LibraryResource = previous ? { ...previous, questionIds } : {
      stage, grade, subject, edition: '', volume: '', chapter: '', syllabus: '', knowledgePoints: [],
      source: '知题 · ' + paper.title, title: paper.title, year: paper.year, type: 'practice', questionIds, attachmentIds: [], answerIds: [],
    };
    let revision = prior?.revision || 0;
    if (prior?.deletedAt) {
      ops.push({ method: 'entity.restore', params: { id: resourceId, expectedRevision: revision } });
      revision++;
    }
    const write = await extensionWrite(libraryCollection, key, value, revision);
    await request('entity.batch', { operations: [...ops, write] });
    return true;
  };
  try { return await commit(); } catch (error) {
    if (!/revision conflict/i.test(String(error))) throw error;
    return commit();
  }
}
