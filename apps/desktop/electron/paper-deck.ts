import {
  splitMath, taxonomyLicense, taxonomyRepo, validateDeck,
  type CoursewareDocument, type CoursewareSlide, type Entity, type PaperData, type QuestionData,
} from '@classmemo/shared';
import { exportablePaperQuestions } from './paper';

// A full paper can contain up to 1,000 questions, each with an answer page.
export const MAX_PAPER_SLIDES = 2200;

// Estimate occupied lines in half-width characters. Let PowerPoint do final line layout
// and fit; only break the page between words or complete equations.
function bodyPages(text: string, figureCount: number) {
  const pages: string[] = [];
  let body = '', column = 0, row = 0;
  for (const part of splitMath(text)) {
    const delimiter = part.display ? '$$' : '$';
    const tokens = part.math ? [delimiter + part.text + delimiter] : part.text.match(/\r\n|\n|[\w'-]{1,28}|./gsu) ?? [];
    for (const token of tokens) {
      const columns = pages.length < figureCount ? 36 : 62;
      const newline = token === '\n' || token === '\r\n';
      const width = part.math
        ? Math.max(2, Math.min(columns, part.text.length + 2))
        : Array.from(token).reduce((n, char) => n + (char.codePointAt(0)! > 255 ? 2 : 1), 0);
      if (newline || (column > 0 && column + width > columns)) {
        row++;
        column = 0;
      }
      if (row >= 9 && body) {
        pages.push(body);
        body = '';
        row = 0;
      }
      body += token;
      if (!newline) column += width;
    }
  }
  if (body || !pages.length) pages.push(body);
  return pages;
}

function addQuestionPages(slides: CoursewareSlide[], title: string, body: string, figures: string[]) {
  const parts = bodyPages(body, figures.length);
  for (let index = 0; index < Math.max(parts.length, figures.length); index++) {
    slides.push({
      title: index ? title + '（续 ' + (index + 1) + '）' : title,
      body: parts[index] ?? '',
      notes: '',
      figureIds: figures[index] ? [figures[index]] : [],
    });
    if (slides.length > MAX_PAPER_SLIDES) throw Error('这份试卷生成的课件过长，请分成两份试卷后导出。');
  }
}

export function createPaperDeck(paper: Entity<PaperData>, questions: Entity<QuestionData>[], answers: boolean): CoursewareDocument {
  const slides: CoursewareSlide[] = [];
  const versions = new Set<string>();
  for (const [index, { question, points }] of exportablePaperQuestions(paper, questions).entries()) {
    const title = '第 ' + (index + 1) + ' 题';
    const answerIds = new Set(question.answerFigureAttachmentIds ?? []);
    const figureIds = [...new Set(question.figureAttachmentIds)].filter(id => !answerIds.has(id));
    const stem = [question.stem, ...(question.options ?? []).map((s, i) => String.fromCharCode(65 + i) + '. ' + s)].join('\n');
    addQuestionPages(slides, title + ' · ' + points + ' 分', stem, figureIds);
    if (answers) {
      const solution = [question.answer, question.explanation && '解析\n' + question.explanation].filter(Boolean).join('\n\n');
      if (solution || answerIds.size) addQuestionPages(slides, title + ' · 参考答案', solution, [...answerIds]);
    }
    if (question.externalSource?.repository === taxonomyRepo) versions.add(question.externalSource.version);
  }
  if (versions.size) {
    slides.push({ title: '题目来源', body: [
      '部分诊断练习来源于 xiaoyang111222/cn-math-taxonomy（' + [...versions].join('、') + '），已排为讲评课件。',
      taxonomyRepo, 'CC BY-NC 4.0', taxonomyLicense,
    ].join('\n'), notes: '' });
  }
  const deck = { title: paper.data.title, slides };
  validateDeck(deck, MAX_PAPER_SLIDES);
  return deck;
}
