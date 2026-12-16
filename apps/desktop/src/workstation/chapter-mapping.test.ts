// @vitest-environment node
import { expect, it } from 'vitest';
import { entitiesToWorkbench, workbenchToEntities, type Entity, type WorkbenchState } from '@classmemo/shared';

it('maps the desktop teaching range and saves an explicitly assigned older question without changing existing papers', async () => {
  const chapter = {stage:'初中',grade:'七年级',subject:'数学',edition:'甲版',volume:'上册',chapter:'有理数',knowledgePoints:['数轴'],syllabus:''};
  const defaults:WorkbenchState={settings:{},qb:[],classes:[],papers:[],attendance:{}};
  const rows:Entity[]=[
    {kind:'question',id:'old',revision:1,updatedAt:'2026-06-01',data:{stem:'画数轴',type:'short',reviewed:true,knowledgePoints:['数轴'],subject:'数学',grade:'七年级',teachingRange:chapter}},
    {kind:'lesson',id:'plan',revision:1,updatedAt:'2026-06-01',data:{title:'画数轴',date:'2026-06-01',teachingRange:chapter}},
    {kind:'assessment',id:'exam',revision:1,updatedAt:'2026-06-01',data:{title:'实数',date:'2026-06-01',maxScore:100,teachingRanges:[chapter]}},
    {kind:'paper',id:'paper',revision:1,updatedAt:'2026-06-01',data:{title:'旧试卷',items:[{questionId:'old',points:10,question:{stem:'旧版',type:'short',teachingRange:chapter}}]}},
  ];
  const snapshot=entitiesToWorkbench(defaults,rows);
  expect(snapshot.qb[0]).toMatchObject({grade:'七年级',teachingRange:chapter});
  expect(snapshot.lessons[0].teachingRange).toEqual(chapter);
  expect(snapshot.exams[0].teachingRanges).toEqual([chapter]);
  const edited = structuredClone(snapshot);
  edited.qb[0].teachingRange.edition = '乙版';
  const projected=await workbenchToEntities(edited,snapshot,rows);
  expect(projected.get('old')?.data.teachingRange.edition).toBe('乙版');
  expect(projected.get('paper')?.data.items[0].question.teachingRange.edition).toBe('甲版');
  const reloaded=entitiesToWorkbench(defaults,[...projected.values()].map(row=>({...row,revision:2,updatedAt:'2026-06-02'})));
  expect(reloaded.qb[0].teachingRange.edition).toBe('乙版');
});
