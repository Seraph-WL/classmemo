import type { QuestionData } from '@classmemo/shared';

// Match question numbers at the start of a line. Decimal numbers, numbered
// subparts in parentheses and lettered options remain with their question.
const questionNumber = /^\s*(?:第\s*[\d０-９一二三四五六七八九十百]+\s*题|[\d０-９]{1,3}(?:[、．。](?![\d０-９])|\.(?![\d０-９])))/u;

export function localQuestionDrafts(text: string, attachmentId?: string): QuestionData[] {
  if (!text.trim()) throw Error('没有读到文字，请检查原件清晰度，或粘贴题目文字。');
  if (text.length > 180_000) throw Error('单次识别最多 18 万字符，请拆分后导入。');
  const groups: string[] = [];
  let lines: string[] = [], numbered = false;
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    if (questionNumber.test(line)) {
      if (numbered) { groups.push(lines.join('\n').trim()); lines = []; }
      numbered = true;
    }
    lines.push(line);
  }
  groups.push(lines.join('\n').trim());
  return groups.map(stem => ({
    stem, type: 'short', answer: '', reviewed: false, source: '本地识别',
    ...(attachmentId ? { attachmentIds: [attachmentId] } : {}),
  }));
}
