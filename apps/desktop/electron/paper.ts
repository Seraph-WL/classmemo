import katex from 'katex';
import { assertStudentPaper, checkLayout, studentPaper, splitMath, taxonomyRepo, taxonomyLicense, type StudentPaper, type PaperLayout } from '@classmemo/shared';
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
export function publication(paper: Entity<PaperData>, questions: Entity<QuestionData>[]) {
  const rows = exportablePaperQuestions(paper, questions);
  const items = rows.map((row,i) => ({...row, questionId:paper.data.items[i].questionId}));
  const data = studentPaper({...paper.data,items});
  const credits = [...new Set(rows.flatMap(({question:q})=>q.externalSource?.repository === taxonomyRepo ? [q.externalSource.version] : []))];
  return { data, credits };
}

export function createPaperHtml(paper: Entity<PaperData>, questions: Entity<QuestionData>[], answers = false, mathCss = '', layout?: unknown): string {
  const {data,credits} = publication(paper,questions);
  const settings = checkLayout(layout);
  if (!answers) return renderStudentPaper(data,settings,credits,mathCss);
  return typeset(data,settings,credits,mathCss,exportablePaperQuestions(paper,questions).map(item=>item.question));
}

// Student renderers cannot accept bank entities or private solution fields.
export function renderStudentPaper(data: StudentPaper, layout: PaperLayout, credits: string[]=[], mathCss='') {
  assertStudentPaper(data);
  return typeset(data,checkLayout(layout),credits,mathCss);
}

function figures(ids: string[], alt: string) {
  return [...new Set(ids)].filter(id => /^[a-zA-Z0-9_-]{1,128}$/.test(id))
    .map(id => '<img class="source-image" src="classmemo://attachment/'+id+'" alt="'+alt+'">').join('');
}
function solution(q: QuestionData) {
  return '<div class="solution"><strong>参考答案</strong><p>'+richText(q.answer)+'</p>'+figures(q.answerFigureAttachmentIds || [],'参考答案图')+
    (q.explanation ? '<strong>解析</strong><p>'+richText(q.explanation)+'</p>' : '')+'</div>';
}
function typeset(data: StudentPaper, layout: PaperLayout, credits:string[], mathCss:string, solutions?:QuestionData[]) {
  const total = data.items.reduce((sum, item) => sum + Math.round(item.points*100), 0)/100;
  const sections = data.items.map(({ points, question }, index) => {
    const options = question.options.length ? '<ol class="options">'+question.options.map(option=>'<li>'+richText(option)+'</li>').join('')+'</ol>' : '';
    const blank = ['short','essay'].includes(question.type) ? '<div class="writing-space"></div>' : '';
    return '<section class="question"><div class="question-heading"><b>'+(index+1)+'.</b><span>'+points+' 分</span></div><div>'+
      richText(question.stem)+'</div>'+figures(question.figureAttachmentIds,'题目附图')+options+(solutions ? solution(solutions[index]) : blank)+'</section>';
  }).join('');
  const credit = credits.length ? '<p>部分诊断练习来源于 xiaoyang111222/cn-math-taxonomy（'+credits.map(escapeHtml).join('、')+'），已转为试卷格式。<br>'+taxonomyRepo+'<br>CC BY-NC 4.0 · '+taxonomyLicense+'</p>' : '';
  const paper = {A4:'210mm 297mm',A3:'420mm 297mm','8K':'368mm 260mm'}[layout.size];
  const two = layout.size !== 'A4';
  const seal = layout.seal && !solutions;
  return `<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src classmemo: data:; style-src 'unsafe-inline'; font-src data:;"><title>${escapeHtml(data.title)}</title><style>${mathCss}
@page{size:${paper};margin:14mm 14mm 15mm ${seal?'8':'14'}mm}
*{box-sizing:border-box}body{margin:0;font-family:'PingFang SC','Noto Serif CJK SC',SimSun,serif;font-size:11pt;color:#151515;line-height:1.72;overflow-wrap:anywhere}
main{margin-left:${seal?'21':'0'}mm;column-count:${two?2:1};column-fill:auto;column-gap:16mm;column-rule:.25mm dashed #aaa}
h1{font-size:19pt;letter-spacing:.02em;text-align:center;margin:0 0 3mm;line-height:1.35}
.meta{text-align:center;font:10pt/1.6 sans-serif;color:#333}.student{display:flex;justify-content:space-between;margin:5mm 0;border-bottom:.25mm solid #777;padding-bottom:4mm}
.instructions{white-space:pre-wrap;font-size:10pt;margin:4mm 0}
header{break-after:avoid}header,.question{break-inside:avoid}.question{margin:5mm 0 6mm}.question-heading{display:flex;justify-content:space-between;font:10pt/1.4 sans-serif;color:#444}
.question-heading b{font-size:12pt;color:#111}.options{list-style-type:upper-alpha;padding-left:8mm}.options li{padding-left:2mm;margin:1mm 0}
.writing-space{height:26mm}.solution{background:#f5f6f8;padding:4mm;margin-top:4mm}.solution p{margin:1mm 0 3mm}
.source-image{display:block;max-width:100%;max-height:70mm;margin:4mm auto;object-fit:contain}.katex{font-size:1.05em}
.seal{position:fixed;top:0;bottom:0;left:0;width:15mm;writing-mode:vertical-rl;display:flex;align-items:center;justify-content:space-around;border-right:.3mm dashed #333;letter-spacing:2mm;font-size:10pt}
footer{font-size:9pt;color:#535353;text-align:center;margin-top:9mm}
</style></head><body>${seal?'<aside class="seal"><span>班级 ________　姓名 ________　学号 ________</span><b>密　封　线</b><span>线内请勿答题</span></aside>':''}
<main><header><h1>${escapeHtml(data.title)}${solutions?' · 教师参考':''}</h1><div class="meta">${escapeHtml(data.subject)}${data.duration?' · '+data.duration+' 分钟':''} · 满分 ${total} 分</div>
${!solutions && !seal?'<div class="student"><span>班级：____________</span><span>姓名：____________</span><span>学号：________</span></div>':''}
${data.instructions?'<div class="instructions">'+escapeHtml(data.instructions)+'</div>':''}</header>${sections}<footer>${credit}ClassMemo · 教学资料</footer></main></body></html>`;
}
