import katex from 'katex';
import { splitMath, taxonomyRepo, taxonomyLicense } from '@classmemo/shared';
import type { Entity, PaperData, QuestionData } from '@classmemo/shared';

export function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
}
function richText(value: string | undefined): string {
  return splitMath(value ?? '').map(part => part.math
    ? katex.renderToString(part.text, { displayMode: part.display, throwOnError: false, trust: false, strict: 'ignore', output: 'htmlAndMathml' })
    : escapeHtml(part.text).replace(/\n/g, '<br>')
  ).join('');
}
export function exportablePaperQuestions(paper: Entity<PaperData>, questions: Entity<QuestionData>[]) {
  const byId = new Map(questions.filter(q => q.kind === 'question' && !q.deletedAt).map(q => [q.id, q.data]));
  return paper.data.items.map((item, index) => {
    const question = item.question ?? byId.get(item.questionId);
    if (!question) throw new Error(`第 ${index + 1} 题已不存在，请重新选择。`);
    if (question.reviewed === false || question.source === 'photo-inbox') throw new Error(`第 ${index + 1} 题尚未校对，请先在习题库确认题目后重新选入。`);
    return { points: item.points, question };
  });
}
export function createPaperHtml(paper: Entity<PaperData>, questions: Entity<QuestionData>[], answers = false, mathCss = ''): string {
  const data = paper.data;
  const total = data.items.reduce((sum, item) => sum + (Number.isFinite(item.points) ? item.points : 0), 0);
  const attribution = new Set<string>();
  const sections = exportablePaperQuestions(paper, questions).map(({ points, question }, index) => {
    if (question.externalSource?.repository === taxonomyRepo) {
      attribution.add(escapeHtml(question.externalSource.version));
    }
    const answerIds = question.answerFigureAttachmentIds ?? [];
    const figures = (ids: string[], alt: string) => [...new Set(ids)].filter(id => /^[a-zA-Z0-9_-]{1,128}$/.test(id))
      .map(id => `<img class="source-image" src="classmemo://attachment/${id}" alt="${alt}">`).join('');
    const images = figures((question.figureAttachmentIds ?? []).filter(id => !answerIds.includes(id)), '题目附图');
    const options = question.options?.length ? `<ol class="options">${question.options.map(option => `<li>${richText(option)}</li>`).join('')}</ol>` : '';
    return `<section class="question"><div class="question-heading"><b>${index + 1}.</b><span>${points} 分</span></div><div>${richText(question.stem)}</div>${images}${options}${['short', 'essay'].includes(question.type) && !answers ? '<div class="answer-space"></div>' : ''}${answers ? `<div class="solution"><strong>参考答案</strong><p>${richText(question.answer)}</p>${figures(answerIds, '参考答案图')}${question.explanation ? `<strong>解析</strong><p>${richText(question.explanation)}</p>` : ''}</div>` : ''}</section>`;
  }).join('');
  const credit = attribution.size ? `<p>部分诊断练习来源于 xiaoyang111222/cn-math-taxonomy（${[...attribution].join('、')}），已转为试卷格式。<br>${taxonomyRepo}<br>CC BY-NC 4.0 · ${taxonomyLicense}</p>` : '';
  return `<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src classmemo: data:; style-src 'unsafe-inline' file:; font-src file: data:;"><title>${escapeHtml(data.title)}</title><style>${mathCss}
@page{size:A4;margin:16mm 17mm}*{box-sizing:border-box}body{font-family:'Noto Sans CJK SC','PingFang SC','Microsoft YaHei',sans-serif;font-size:11pt;color:#171b24;line-height:1.75}h1{font-size:21pt;text-align:center;margin:0 0 8mm;line-height:1.4}.meta{text-align:center;font-size:10pt;color:#525866}.student{display:flex;justify-content:space-between;margin:8mm 0;border-bottom:1px solid #ddd;padding-bottom:5mm}.instructions{white-space:pre-wrap;font-size:10pt;margin:5mm 0}.question{margin:7mm 0;break-inside:avoid}.question-heading{display:flex;justify-content:space-between;color:#505865}.question-heading b{color:#111}.options{list-style-type:upper-alpha;padding-left:8mm}.options li{padding-left:2mm;margin:2mm 0}.answer-space{height:26mm}.solution{background:#f5f6f8;padding:4mm;margin-top:4mm}.solution p{margin:1mm 0 3mm}.source-image{display:block;max-width:100%;max-height:70mm;margin:4mm 0;object-fit:contain}.katex{font-size:1.05em}footer{font-size:9pt;color:#828794;text-align:center;margin-top:10mm}
</style></head><body><h1>${escapeHtml(data.title)}${answers ? ' · 教师参考' : ''}</h1><div class="meta">${escapeHtml(data.subject)}${data.duration ? ` · ${data.duration} 分钟` : ''} · 满分 ${total} 分</div>${!answers ? '<div class="student"><span>班级：____________</span><span>姓名：____________</span><span>学号：________</span></div>' : ''}${data.instructions ? `<div class="instructions">${escapeHtml(data.instructions)}</div>` : ''}${sections}<footer>${credit}ClassMemo · 教学资料</footer></body></html>`;
}
