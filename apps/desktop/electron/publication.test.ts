// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { entitiesToWorkbench, workbenchToEntities, type Entity, type PaperData, blueprint, checkLayout, cleanQuestion, cleanRadicals, snapshotQuestion, sourceChanged, studentPaper, type QuestionData } from '@classmemo/shared';
import { repairCMap, paperUnicode } from './paper-unicode';
import { renderStudentPaper } from './paper';
import { publicPrint } from '../src/workstation/paper-publication';

const q:QuestionData = {type:'short',stem:'⼆⼦⽅ $x²$ ①',answer:'机密答案',explanation:'教师解析',options:['甲','乙'],
  knowledgePoints:['函数','式子','函数'],difficulty:'hard',reviewed:true,figureAttachmentIds:['fig','key'],answerFigureAttachmentIds:['key'],attachmentIds:['raw']};
const paper = {title:'验收',items:[snapshotQuestion('q',q,3.5)]};
describe('publication',()=>{
  it('repairs Chromium reverse glyph maps without changing source glyphs, other Unicode or unknown PDF encodings',()=>{
    const input='1 beginbfchar\n<2F06> <2F06>\nendbfchar\n1 beginbfrange\n<0200> <0202> <2F00>\nendbfrange\n<0001> <2F06>';
    expect(repairCMap(input)).toBe('1 beginbfchar\n<2F06> <4E8C>\nendbfchar\n1 beginbfrange\n<0200> <0202> [<4E00> <4E28> <4E36>]\nendbfrange\n<0001> <2F06>');
    const other=Buffer.from('other');
    expect(paperUnicode(other)).toBe(other);
  });
  it('cleans Kangxi radicals in copied questions without altering math',()=>{
    expect(cleanRadicals(q.stem)).toBe('二子方 $x²$ ①');
    expect(cleanQuestion({stem:q.stem,opts:['⼆'],img:'⼆'})).toEqual({stem:'二子方 $x²$ ①',opts:['二'],img:'⼆'});
  });
  it('takes detached snapshots and distinguishes a bank edit from a paper edit',()=>{
    const source=structuredClone(q);
    const copy=snapshotQuestion('q',source,3);
    copy.question!.stem='卷内修改';
    expect(sourceChanged(copy,source)).toBe(false);
    source.options![0]='题库修改';
    expect(copy.question!.options).toEqual(['甲','乙']);
    expect(sourceChanged(copy,source)).toBe(true);
  });
  it('conserves points with duplicate tags, fractional allocation and missing tags and prevents spreadsheet formulas',()=>{
    const sheet=blueprint([...paper.items,{points:1,question:{knowledgePoints:['函数','式子','=X']}},{points:2.5,question:{difficulty:'easy'}}]);
    expect(sheet.total).toMatchObject({points:7,easy:2.5,medium:1,hard:3.5,numbers:[1,2,3]});
    expect(sheet.rows[0].points).toBe(2.09);
    expect(sheet.rows.slice(0,-1).reduce((sum,r)=>sum+r.points,0)).toBeCloseTo(7);
    expect(sheet.tsv).toContain("'=X\t2");
    expect(sheet.tsv).toContain('未标注');
    expect(sheet.tsv.split('\r\n').every(r=>r.split('\t').length===6)).toBe(true);
  });
  it('rejects any teacher-only property at the student renderer boundary',()=>{
    const clean=studentPaper(paper);
    expect(clean.items[0].question).toEqual({stem:q.stem,type:'short',options:['甲','乙'],figureAttachmentIds:['fig']});
    for (const key of ['answer','explanation','reviewed','answerFigureAttachmentIds','upstream','ana','ans','source']) {
      const target=structuredClone(clean);
      Object.assign(target.items[0].question,{[key]:'泄漏'});
      expect(()=>renderStudentPaper(target,{size:'A4',seal:false})).toThrow('拒绝未授权字段');
    }
    expect(()=>checkLayout({size:'A3;display:none',seal:false})).toThrow();
    const html=renderStudentPaper(clean,{size:'8K',seal:true});
    expect(html).toContain('368mm 260mm'); expect(html).toContain('column-count:2');expect(html).toContain('密　封　线');
    expect(html).not.toMatch(/机密答案|教师解析|attachment\/key|reviewed/);
  });
  it('also removes solution aliases in the quick print path',()=>{
    const clean=publicPrint({title:'课堂',kind:'hw',cids:[],items:[{...q,ans:'答案',opts:[],img:'other',extraFigureKeys:['figure'],answerFigureKeys:['key']}]},{key:'same',other:'same',figure:'shown'});
    expect(clean.items[0].img).toBe('figure');
    expect(JSON.stringify(clean)).not.toMatch(/机密|解析|答案|other|reviewed|answer/);
  });
});

it('keeps unreviewed snapshots gated through load, quick print and saving unrelated paper edits', async () => {
  const draft={...q,reviewed:false};
  const rows:Entity[]=[{kind:'paper',id:'draft-paper',revision:1,updatedAt:'2026-12-18',data:{title:'校对中',items:[snapshotQuestion('draft',draft,3)]}}];
  const before=entitiesToWorkbench({settings:{},qb:[],classes:[],papers:[],attendance:{}},rows);
  const edited=structuredClone(before);
  expect(edited.papers[0].items[0].reviewed).toBe(false);
  expect(()=>publicPrint(edited.papers[0],{})).toThrow('尚未校对');
  edited.papers[0].title='改标题';
  const after=await workbenchToEntities(edited,before,rows);
  const reloaded=after.get('draft-paper')!.data as PaperData;
  expect(reloaded.items[0].question?.reviewed).toBe(false);
  expect(()=>studentPaper(reloaded)).toThrow('尚未校对');
});
