import type { PaperData, PaperItem, QuestionData } from './domain';

// NFKC on the entire string would corrupt superscripts, math and circled numbers.
export const cleanRadicals = (text: string) => text.replace(/[\u2F00-\u2FD5]/gu, ch => ch.normalize('NFKC'));
export function cleanQuestion<T extends Record<string, unknown>>(input: T): T {
  const result: Record<string, unknown> = { ...input };
  for (const key of ['stem','title','options','opts','ans','answer','explanation','ana','knowledgePoints','kp','subject','sub','grade']) {
    const value = input[key];
    if (typeof value === 'string') result[key] = cleanRadicals(value);
    if (Array.isArray(value)) result[key] = value.map(v => typeof v === 'string' ? cleanRadicals(v) : v);
  }
  return result as T;
}

export const paperSizes = { A4: 'A4 单栏', A3: 'A3 双栏', '8K': '8 开双栏' } as const;
export type PaperLayout = { size: keyof typeof paperSizes; seal: boolean };
export function checkLayout(value: unknown): PaperLayout {
  if (value === undefined) return {size:'A4',seal:false};
  const layout = value as PaperLayout;
  if (!layout || typeof layout.size !== 'string' || !Object.hasOwn(paperSizes,layout.size) || typeof layout.seal !== 'boolean') throw Error('请选择有效的试卷版式。');
  return {size:layout.size,seal:layout.seal};
}

// A change detector, not an identity or access token. Omit score and local UI metadata.
export function questionStamp(q: QuestionData) {
  return changeStamp([q.stem,q.type,q.options || [],q.answer,q.explanation || '',q.knowledgePoints || [],
    q.difficulty || 'medium',q.figureAttachmentIds || [],q.answerFigureAttachmentIds || []]);
}
export function changeStamp(parts: unknown[]) {
  const data = JSON.stringify(parts);
  let first = 0x811c9dc5, second = 0x12345678;
  for (let i=0;i<data.length;i++) {
    first = Math.imul(first ^ data.charCodeAt(i),16777619);
    second = Math.imul(second ^ data.charCodeAt(i),2246822519);
  }
  return (first>>>0).toString(36) + '.' + (second>>>0).toString(36);
}
export function snapshotQuestion(questionId: string, question: QuestionData, points: number): PaperItem {
  return {questionId, points, question:structuredClone(question), sourceStamp:questionStamp(question)};
}
export function sourceChanged(item: PaperItem, current: QuestionData) {
  return !!item.question && (item.sourceStamp || questionStamp(item.question)) !== questionStamp(current);
}

type Topic = { name:string; numbers:number[]; easy:number; medium:number; hard:number; points:number };
export function blueprint(items: ReadonlyArray<{points:number;question?:Pick<QuestionData,'knowledgePoints'|'difficulty'>}>) {
  const byName = new Map<string,Topic>();
  const row = (name:string):Topic => ({name,numbers:[],easy:0,medium:0,hard:0,points:0});
  const total = row('合计');
  items.forEach(({question,points},i)=>{
    if (!Number.isFinite(points) || points < 0) throw Error('第 '+(i+1)+' 题分值无效。');
    const tags = [...new Set((question?.knowledgePoints || []).map(k=>k.trim()).filter(Boolean))];
    if (!tags.length) tags.push('未标注');
    const level = question?.difficulty === 'easy' || question?.difficulty === 'hard' ? question.difficulty : 'medium';
    const units = Math.round(points * 100);
    total.numbers.push(i+1); total[level]+=units; total.points+=units;
    tags.forEach((tag,index)=>{
      const entry = byName.get(tag) || row(tag);
      const share = Math.floor(units/tags.length) + Number(index < units % tags.length);
      entry.numbers.push(i+1); entry.points+=share; entry[level]+=share;
      byName.set(tag,entry);
    });
  });
  const rows = [...byName.values(),total];
  for (const entry of rows) for (const key of ['easy','medium','hard','points'] as const) entry[key]/=100;
  const table = [['知识点','题号','基础（分）','中等（分）','较难（分）','总分'],
    ...rows.map(r=>[r.name,r===total?items.length+' 题':r.numbers.join('、'),String(r.easy),String(r.medium),String(r.hard),String(r.points)])];
  const cell = (s:string) => s.replace(/[\t\r\n]/g,' ').replace(/^(\s*[=+\-@])/,"'$1");
  return {rows, total, table, tsv:table.map(cells=>cells.map(cell).join('\t')).join('\r\n')};
}

export type StudentQuestion = Pick<QuestionData,'stem'|'type'> & { options:string[]; figureAttachmentIds:string[] };
export type StudentPaper = {
  title:string; subject?:string; duration?:number; instructions?:string;
  items:{points:number;question:StudentQuestion}[];
};

function only(value: unknown, keys: string[], path: string) {
  if (!value || typeof value!=='object' || Array.isArray(value) || Object.getPrototypeOf(value)!==Object.prototype) throw Error('学生卷格式无效 · '+path);
  const unexpected = Object.keys(value).find(key=>!keys.includes(key));
  if (unexpected !== undefined) throw Error('学生卷拒绝未授权字段 · '+path+'.'+unexpected);
}
const strings = (array: unknown) => Array.isArray(array) && array.every(value=>typeof value==='string');
export function assertStudentPaper(data: StudentPaper) {
  only(data,['title','subject','duration','instructions','items'],'paper');
  if (typeof data.title !== 'string' || [data.subject,data.instructions].some(s=>s!==undefined && typeof s!=='string') ||
      (data.duration!==undefined && !Number.isFinite(data.duration)) || !Array.isArray(data.items)) throw Error('学生卷格式无效。');
  for (const [index,item] of data.items.entries()) {
    const path = 'items['+index+']';
    only(item,['points','question'],path);
    const q = item.question;
    only(q,['type','stem','options','figureAttachmentIds'],path+'.question');
    if (typeof q.stem !== 'string' || !['single','multiple','short','essay','fill'].includes(q.type) ||
        !strings(q.options) || !strings(q.figureAttachmentIds) || q.figureAttachmentIds.some(id=>!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) ||
        !Number.isFinite(item.points) || item.points<0) throw Error('学生卷题目格式无效 · '+path);
  }
}

/** This is the sole projection into the student publication renderer. */
export function studentPaper(paper: PaperData): StudentPaper {
  const result:StudentPaper = {
    title:paper.title, subject:paper.subject, duration:paper.duration, instructions:paper.instructions,
    items:paper.items.map(({question:q,points},i)=>{
      if (!q) throw Error('第 '+(i+1)+' 题尚未保存快照，请重新选题。');
      if (q.reviewed===false || q.source==='photo-inbox') throw Error('第 '+(i+1)+' 题尚未校对，请先确认题目。');
      const excluded = new Set(q.answerFigureAttachmentIds);
      const figureAttachmentIds = [...new Set(q.figureAttachmentIds)].filter(id=>!excluded.has(id));
      return {points,question:{type:q.type,stem:q.stem,options:[...(q.options||[])],figureAttachmentIds}};
    })
  };
  assertStudentPaper(result);
  return result;
}
