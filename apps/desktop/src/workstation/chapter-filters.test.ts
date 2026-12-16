import { afterEach, expect, it, vi } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import type { CurriculumRange, WorkbenchState } from '@classmemo/shared';
import { chapterIndex } from './chapter-index';
import { installChapterFilters } from './chapter-filters';
import type { Upstream } from './runtime';

const range: CurriculumRange = {subject:'数学',stage:'初中',grade:'七年级',edition:'甲版',volume:'上册',
  chapter:'第一章 实数',knowledgePoints:['平方根'],syllabus:''};

function seed(): WorkbenchState {
  return {settings:{teacher:{subject:'数学'},stage:'初中',grade:'七年级'}, qb:[
    {id:'first',sub:'数学',kp:['平方根'],teachingRange:range},
    {id:'other',sub:'数学',kp:['平方根'],teachingRange:{...range,edition:'乙版',chapter:'第二章 函数',volume:'下册',knowledgePoints:['正比例函数']}},
    {id:'old',sub:'数学',grade:'初一',kp:[' 平方根 ']},
    {id:'grade',sub:'数学',grade:'八年级',kp:['平方根']},
    {id:'chinese',sub:'语文',kp:['平方根']},
    {id:'partial',sub:'数学',kp:['平方']},
    {id:'fromResource',sub:'数学',kp:[]},
  ], teachingResources:{book:{...range, questionIds:['nativeResourceQuestion']}}};
}
afterEach(() => { document.body.replaceChildren(); });

it('respects direct links and aliases, never assigns on partial, cross-subject or cross-grade evidence', () => {
  const state = seed(), original = structuredClone(state);
  const {matches} = chapterIndex(state,id => id === 'nativeResourceQuestion' ? 'fromResource' : id);
  expect(matches.get('old')).toEqual([{source:'按知识点推测',range}]);
  expect(matches.get('fromResource')).toEqual([{source:'资源关联',range}]);
  expect(matches.get('other')).toMatchObject([{source:'题目关联',range:{edition:'乙版'}}]);
  for (const id of ['partial','grade','chinese']) expect(matches.get(id)).toEqual([]);
  expect(state).toEqual(original);
});

it('uses local lesson ranges and chapter preferences as hints and does not label independent banks as sample material', () => {
  const state = {qb:[{id:'q',sub:'数学',kp:['平方根']},{id:'demo',src:'示例题库',sub:'数学',kp:['平方差公式']}]};
  const index = chapterIndex({...state,lessons:[{teachingRange:range}],teachingPreferences:{teacher:{range:{...range,edition:'乙版'}}}});
  expect(index.matches.get('q')).toHaveLength(2);
  expect(index.matches.get('demo')).toEqual([]);
  expect(chapterIndex({...state,demo:true}).matches.get('demo')).toMatchObject([{source:'按知识点推测',range:{edition:'示例教材'}}]);
});

function setup() {
  const state=seed();
  document.body.innerHTML='<main id="main"></main><aside id="qpBank"></aside><div id="modalHost"></div>';
  const main=document.querySelector<HTMLElement>('#main')!, picker=document.querySelector<HTMLElement>('#qpBank')!;
  const paginate=vi.fn((_surface:string, rows:Upstream[], size:number, _filters:unknown)=>({rows:rows.slice(0,size)}));
  function render(target:HTMLElement, bank:boolean) {
    const list = state.qb.filter((q: Upstream) => q.id !== 'partial');
    const {rows} = u.UI.cmPaginate(bank ? 'qbank' : 'qpaper',list,2,{q:''});
    target.innerHTML=(bank ? '<div class="q-filter"></div><button data-act="qb-sel-kp">设知识点</button>' : '<div class="qp-bank-f"></div>') +
      rows.map((q: Upstream) => '<div class="' + (bank?'q-card':'qp-bq') + '"><span class="q-tags"></span><input data-id="'+q.id+'"></div>').join('');
  }
  const u:Upstream = {
    S:state,QB:{sel:{old:true}},save:vi.fn(),qbSelected:()=>[state.qb[2]],
    UI:{cmPaginate:paginate,pages:{qbank:{render:(el:HTMLElement)=>render(el,true)}},go:()=>u.UI.pages.qbank.render(main),toast:vi.fn(),
      modal:(o:Upstream)=>{const host=document.querySelector('#modalHost')!;host.innerHTML=o.body;o.mount(host);},
      closeModal:()=>document.querySelector('#modalHost')!.replaceChildren()},
    renderQpBank:()=>render(picker,false),
  };
  const restore = installChapterFilters(u);
  u.UI.go('qbank');
  return {u,paginate,restore,main,picker};
}

it('cascades before pagination on both lists and keeps the underlying questions unchanged', () => {
  const {u,main,picker,restore,paginate} = setup();
  function choose(target:HTMLElement,key:string,value:string) { fireEvent.change(within(target).getByLabelText(key),{target:{value}}); }
  expect(main.querySelector('.cm-chapter-hint')).toBeNull();
  choose(main,'教材版本','甲版');
  expect(within(main).getByLabelText('册次').textContent).not.toContain('下册');
  choose(main,'册次','数学 · 七年级 · 上册');
  choose(main,'章节','第一章 实数');
  expect(within(main).getByText('约属 第一章 实数').title).toContain('按知识点推测');
  expect(paginate.mock.calls.at(-1)![1].map(q=>q.id)).toEqual(['first','old']);
  fireEvent.click(within(main).getByLabelText('仅看已关联'));
  expect(paginate.mock.calls.at(-1)![1].map(q=>q.id)).toEqual(['first']);
  choose(main,'教材版本','乙版');
  expect((within(main).getByLabelText('章节') as HTMLSelectElement).value).toBe('');
  expect(within(main).getByLabelText('章节').textContent).toContain('第二章 函数');
  u.renderQpBank();
  expect(picker.querySelector('details')?.open).toBe(false);
  fireEvent.click(within(picker).getByText('按教材筛选'));
  choose(picker,'教材版本','甲版');
  expect(picker.querySelector('details')?.open).toBe(true);
  expect(picker.querySelector('summary span')?.textContent).toBe('甲版');
  choose(picker,'章节','第一章 实数');
  expect(paginate.mock.calls.at(-1)![1].map(q=>q.id)).toEqual(['first','old']);
  expect(u.S).toEqual(seed());
  expect(u.save).not.toHaveBeenCalled();
  restore();
  expect(u.UI.cmPaginate).toBe(paginate);
});

it('turns a suggestion into an explicit link only on submit', () => {
  const {u,restore}=setup();
  fireEvent.click(screen.getByText('关联教材章节'));
  expect(u.S.qb[2].teachingRange).toBeUndefined();
  fireEvent.click(screen.getByText('保存关联'));
  expect(u.S.qb[2].teachingRange).toMatchObject({edition:'甲版',volume:'上册',chapter:'第一章 实数'});
  expect(u.S.qb[2].kp).toEqual([' 平方根 ']);
  expect(u.save).toHaveBeenCalledOnce();
  restore();
});
