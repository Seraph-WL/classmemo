import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { createCanvas } from '@napi-rs/canvas';
import { taxonomyRepo, type Entity, type PaperData, type QuestionData } from '@classmemo/shared';
import { createCourseware } from './courseware';
import { createPaperDeck } from './paper-deck';

const question: QuestionData = {
  stem: '计算 $\\frac{1}{2}$。', type: 'single', options: ['甲', '乙'], answer: '此处是答案',
  explanation: '此处是解析', attachmentIds: ['uncropped-source'], figureAttachmentIds: ['figure', 'answer-image'],
  answerFigureAttachmentIds: ['answer-image'],
};
function paper(...questions: QuestionData[]): Entity<PaperData> {
  return {id: 'p', kind: 'paper', updatedAt: '', revision: 1, data: {title: '当堂讲评',
    items: questions.map((question, n) => ({points: n + 2, question, questionId: 'q' + n}))}};
}
describe('paper review slides', () => {
  it('uses the ordered snapshots, never reads answer images for student files and exports editable equations', async () => {
    const original = paper(question, { ...question, stem: '第二道题' });
    const image = createCanvas(20, 12).toDataURL('image/png');
    for (const answers of [false, true]) {
      const deck = createPaperDeck(original, [], answers);
      const read: string[] = [];
      const zip = await JSZip.loadAsync(await createCourseware(deck, async id => { read.push(id); return image; }));
      expect(read).toEqual(answers ? ['figure', 'answer-image', 'figure', 'answer-image'] : ['figure', 'figure']);
      const slide = await zip.file('ppt/slides/slide1.xml')!.async('string');
      expect(slide).toContain('<m:f>');
      expect(slide).toContain('A. 甲');
      expect(slide).not.toContain('此处是答案');
      expect(slide).toContain('第 1 题 · 2 分');
      const second = await zip.file('ppt/slides/slide2.xml')!.async('string');
      expect(second).toContain(answers ? '此处是答案' : '第二道题');
      expect(second).toContain(answers ? '此处是解析' : '第 2 题 · 3 分');
      expect(deck.slides.every(s => !s.notes)).toBe(true);
    }
  });

  it('continues long material and all cropped regions without separating a formula or dropping text', () => {
    const stem = '逐一观察并记录。'.repeat(600) + '$\\frac{12}{13}$';
    const ids = ['a','b','c','d','e','f'];
    const deck = createPaperDeck(paper({ ...question, stem, options: [], figureAttachmentIds: ids }), [], false);
    expect(deck.slides.length).toBeGreaterThan(6);
    expect(deck.slides.map(s => s.body).join('')).toBe(stem);
    expect(deck.slides.flatMap(s => s.figureIds)).toEqual(ids);
    expect(deck.slides.at(-1)?.body).toContain('$\\frac{12}{13}$');
  });

  it('handles full papers with over 100 answer-inclusive slides, respects draft review and preserves taxonomy credit', () => {
    const original = { ...question, externalSource: { repository: taxonomyRepo, commit:'abc', version:'v1', recordId:'r1', topicId:'t1' } };
    const deck = createPaperDeck(paper(...Array(52).fill(original)), [], true);
    expect(deck.slides).toHaveLength(105);
    expect(deck.slides.at(-1)?.body).toContain('CC BY-NC 4.0');
    expect(() => createPaperDeck(paper({ ...question, reviewed:false }), [], true)).toThrow(/校对/);
  });
});
