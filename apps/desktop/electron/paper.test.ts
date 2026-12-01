// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { Entity, PaperData, QuestionData } from '@classmemo/shared';
import { createPaperHtml } from './paper';
import { taxonomyRepo, taxonomyLicense } from '@classmemo/shared';

const question: Entity<QuestionData> = {id:'q1',kind:'question',revision:1,updatedAt:'2026-11-29T00:00:00Z',data:{stem:'计算 $x^2$，说明 <script>alert(1)</script> 的含义',type:'short',answer:'答案 <img src=x onerror=alert(1)>',explanation:'先平方'}};
const paper: Entity<PaperData> = {id:'p1',kind:'paper',revision:1,updatedAt:'2026-11-29T00:00:00Z',data:{title:'单元练习 </title><script>bad()</script>',items:[{questionId:'q1',points:5,question:question.data}]}};
describe('paper export',()=>{
  it('refuses to print pending photo drafts or unreviewed snapshots',()=>{
    for (const draft of [{ ...question.data, source: 'photo-inbox', reviewed: false }, { ...question.data, reviewed: false }]) {
      const unreviewed = { ...paper, data: { ...paper.data, items: [{ ...paper.data.items[0], question: draft }] } };
      expect(() => createPaperHtml(unreviewed, [], false)).toThrow(/校对/);
    }
  });
  it('escapes untrusted text while rendering supported math and suppressing answers on student copies',()=>{
    const html=createPaperHtml(paper,[question],false);
    expect(html).not.toContain('<script>'); expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('katex'); expect(html).toContain('5 分');
    expect(html).not.toContain('答案 &lt;img');
  });
  it('prints inline and display TeX with the same delimiters as the preview', () => {
    const snapshot = { ...question.data, stem: String.raw`计算 \(x^2\) 和 \[\frac{a}{b}\]` };
    const html = createPaperHtml({ ...paper, data: { ...paper.data, items: [{ questionId:'q1', points:3, question:snapshot }] } }, []);
    expect(html).toContain('<msup>');
    expect(html).toContain('<mfrac>');
  });
  it('uses a saved question snapshot so a later question edit cannot silently change a paper',()=>{
    const changed={...question,data:{...question.data,stem:'已经修改的题目'}};
    const html=createPaperHtml(paper,[changed],true);
    expect(html).toContain('计算'); expect(html).not.toContain('已经修改的题目');
    expect(html).toContain('答案 &lt;img'); expect(html).not.toContain('<img src=x');
  });
  it('credits the originating data release on both student and teacher copies after local source edits',()=>{
    const item = { ...question.data, source:'校内改编', externalSource: { repository:taxonomyRepo, version:'v2026.11.27',
      commit:'a'.repeat(40), recordId:'topic_q1', topicId:'topic' } };
    const credited = { ...paper, data: { ...paper.data, items: [{questionId:question.id,points:5,question:item}] } };
    for (const answers of [true,false]) {
      const html = createPaperHtml(credited, [], answers);
      expect(html).toContain(taxonomyRepo); expect(html).toContain(taxonomyLicense); expect(html).toContain('v2026.11.27');
    }
  });
  it('prints answer crops only on the teacher copy even when a source assigns both roles', () => {
    const data = { ...question.data, figureAttachmentIds: ['step-one','answer-image','step-two'], answerFigureAttachmentIds: ['answer-image'] };
    const saved = { ...paper, data: { ...paper.data, items: [{ questionId:question.id, points:3, question:data }] } };
    const student = createPaperHtml(saved, [], false);
    expect(student).not.toContain('classmemo://attachment/answer-image');
    expect(student.indexOf('classmemo://attachment/step-two')).toBeGreaterThan(student.indexOf('classmemo://attachment/step-one'));
    const teacher = createPaperHtml(saved, [], true);
    expect(teacher.match(/classmemo:\/\/attachment\/answer-image/g)).toHaveLength(1);
    expect(teacher.indexOf('classmemo://attachment/answer-image')).toBeGreaterThan(teacher.indexOf('<strong>参考答案</strong>'));
  });
  it('never prints unreviewed source pages that may contain reference answers',()=>{
    const withSource = { ...paper, data: { ...paper.data, items: [{ ...paper.data.items[0], question: { ...question.data, attachmentIds: ['source-with-answers'], figureAttachmentIds: ['teacher-checked-diagram'] } }] } };
    const html = createPaperHtml(withSource, [], false);
    expect(html).not.toContain('classmemo://attachment/source-with-answers');
    expect(html).toContain('classmemo://attachment/teacher-checked-diagram');
  });
});
