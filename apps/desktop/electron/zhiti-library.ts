import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Attachment, QuestionData, ZhitiCatalog, ZhitiPaper } from '@classmemo/shared';

type Row = Record<string, unknown>;
type SaveImage = (src: string, label: string) => Promise<Pick<Attachment, 'id'>>;
const row = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {};
const str = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const keyFor = (...args: unknown[]) => 'zt_' + createHash('sha256').update(JSON.stringify(args)).digest('hex');
const errorText = (error: unknown) => error instanceof Error ? error.message : '读取失败';

// The upstream directory also holds API settings. Read only numeric records under the two teaching stores.
async function records(folder: string) {
  if (!(await lstat(folder)).isDirectory()) throw Error('资料目录无效。');
  return (await readdir(folder, { withFileTypes: true })).filter(entry => entry.isFile() && /^\d+\.json$/i.test(entry.name));
}

async function readRow(folder: string, name: string) {
  const file = await open(join(folder, name), constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    if ((await file.stat()).size > 64 * 1024 * 1024) throw Error('单条记录超过 64 MiB，请先在知题中缩小原图。');
    const raw = await file.readFile('utf8');
    let data: Row;
    try { data = row(JSON.parse(raw)); } catch { throw Error('JSON 文件不完整。'); }
    if (!Number.isSafeInteger(data.id) || data.id !== Number(name.slice(0, -5))) throw Error('编号与文件名不一致。');
    return data;
  } finally {
    await file.close();
  }
}

const questionKey = (q: Row, paper: ZhitiPaper) => keyFor('question', paper.key, q.id, str(q.created_at) || [q.text, q.image, q.content]);

export async function openZhitiLibrary(folder: string) {
  const qDir = join(folder, 'questions'), pDir = join(folder, 'papers');
  const files = await records(qDir).catch(() => { throw Error('请选择包含 questions 子目录的知题数据目录（通常叫 StudySI数据）。'); });
  const papers = new Map<number, ZhitiPaper>(), paths = new Map<string, { name: string; order: number; paper: ZhitiPaper }>();
  const issues: string[] = [];
  const paperFiles = await records(pDir).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw Error('无法读取知题的 papers 目录。');
    return [];
  });
  for (const file of paperFiles) {
    try {
      const p = await readRow(pDir, file.name);
      papers.set(Number(p.id), { key: keyFor('paper', p.id, str(p.created_at) || p.title), title: str(p.title) || '试卷 ' + p.id,
        subject: str(p.subject), grade: str(p.grade), year: Number.isInteger(p.year) ? Number(p.year) : undefined, questions: [] });
    } catch (error) { issues.push('papers/' + file.name + ' · ' + errorText(error)); }
  }
  for (const file of files) {
    try {
      const q = await readRow(qDir, file.name);
      if (!('image' in q || 'text' in q || 'content' in q)) throw Error('找不到知题题干或原图。');
      const id = Number.isSafeInteger(q.paper_id) ? Number(q.paper_id) : -1;
      let paper = papers.get(id);
      if (!paper) {
        paper = { key: keyFor('ungrouped', id), title: id === -1 ? '未归入试卷的题目' : '未找到卷名的试卷 ' + id, subject: '', grade: '', questions: [] };
        papers.set(id, paper);
      }
      const key = questionKey(q, paper);
      paper.questions.push({ key, number: Number(q.id) });
      paths.set(key, { name: file.name, order: Number.isFinite(q.order) ? Number(q.order) : Number(q.id), paper });
    } catch (error) { issues.push('questions/' + file.name + ' · ' + errorText(error)); }
  }
  for (const p of papers.values()) p.questions.sort((a,b) => paths.get(a.key)!.order - paths.get(b.key)!.order || a.number - b.number);
  const catalog: ZhitiCatalog = { token: randomUUID(), papers: [...papers.values()].filter(p => p.questions.length).sort((a,b) => a.title.localeCompare(b.title, 'zh-CN')), issues };
  return { catalog, async read(key: string, save: SaveImage) {
    const entry = paths.get(key);
    if (!entry) throw Error('题目不在当前选择的知题目录中。');
    const q = await readRow(qDir, entry.name);
    if (questionKey(q, entry.paper) !== key) throw Error('源题已更换，请重新选择知题目录。');
    return convertZhitiQuestion(q, entry.paper, save);
  }};
}

function readContent(content: unknown) {
  const figures: string[] = [];
  let sourceFigureNeeded = false;
  function inline(input: unknown, depth: number): string {
    if (depth > 40) throw Error('题目文档层级过深。');
    const n = row(input), a = row(n.attrs);
    if (n.type === 'text') return typeof n.text === 'string' ? n.text : '';
    if (n.type === 'hardBreak') return '\n';
    if (n.type === 'mathInline') return '$' + str(a.latex) + '$';
    if (n.type === 'mathBlock') return '$$' + str(a.latex) + '$$';
    if (n.type === 'figure') {
      if (str(a.src)) figures.push(str(a.src)); else sourceFigureNeeded = true;
      return '';
    }
    return Array.isArray(n.content) ? n.content.map(child => inline(child, depth + 1)).join(n.type === 'paragraph' ? '' : '\n') : '';
  }
  return { text: inline(content, 0).trim(), figures, sourceFigureNeeded };
}

const types: Record<string, QuestionData['type']> = { 单选题: 'single', 多选题: 'multiple', 填空题: 'fill', 作文题: 'essay' };
function choiceParts(stem: string, type: QuestionData['type']) {
  if (type !== 'single' && type !== 'multiple') return { stem };
  // Split only a complete consecutive list. Other layouts remain intact for review.
  const parts = [...stem.matchAll(/(?:^|\n|[ \t]+)([A-H])[．.、）)]\s*/g)];
  if (parts.length < 2 || !parts[0].index || parts.some((m,i) => m[1] !== String.fromCharCode(65 + i))) return { stem };
  const options = parts.map((m,i) => stem.slice(m.index! + m[0].length, parts[i+1]?.index).trim());
  return options.every(Boolean) ? { stem: stem.slice(0, parts[0].index).trim(), options } : { stem };
}

export async function convertZhitiQuestion(q: Row, paper: ZhitiPaper, save: SaveImage): Promise<QuestionData> {
  const doc = readContent(q.content);
  const stem = doc.text || str(q.text), image = str(q.image), answerImage = str(q.answerImage);
  if (!stem && !image && !doc.figures.length) throw Error('题干文字和原图都为空。');
  if (doc.sourceFigureNeeded && !image) throw Error('缺少用于还原插图的题目原图。');
  const answerBlocks = Array.isArray(q.answerBlocks) ? q.answerBlocks.map(row) : [];
  if (answerBlocks.some(b => b.type === 'image') && !answerImage) throw Error('缺少用于还原答案插图的参考答案原图。');
  const saved = new Map<string, string>();
  const saveOne = async (src: string, name: string) => {
    if (!src) return '';
    if (!saved.has(src)) saved.set(src, (await save(src, '知题-' + q.id + '-' + name)).id);
    return saved.get(src)!;
  };
  const original = await saveOne(image, '原题');
  const figures: string[] = [];
  for (const [i,src] of doc.figures.entries()) figures.push(await saveOne(src, '附图' + (i + 1)));
  if (original && (doc.sourceFigureNeeded || !doc.text && !doc.figures.length || !stem)) figures.push(original);
  const answerId = await saveOne(answerImage, '参考答案');
  const type = types[str(q.question_type)] || 'short';
  return {
    ...choiceParts(stem, type), type,
    answer: str(q.answer) || answerBlocks.filter(b => b.type === 'text').map(b => str(b.text)).filter(Boolean).join('\n'),
    explanation: str(q.analysis), difficulty: Number(q.difficulty) >= 4 ? 'hard' : Number(q.difficulty) > 0 && Number(q.difficulty) <= 2 ? 'easy' : 'medium',
    source: paper.title, subject: paper.subject, grade: paper.grade,
    knowledgePoints: Array.isArray(q.knowledge) ? [...new Set(q.knowledge.map(str).filter(Boolean))] : [],
    reviewed: false, attachmentIds: [...new Set(saved.values())], figureAttachmentIds: [...new Set(figures)].filter(id => id !== answerId),
    ...(answerId ? { answerFigureAttachmentIds: [answerId] } : {}),
  };
}
