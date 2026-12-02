import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { installParentEvidence, parentEvidence } from './parent-evidence';
import type { Upstream } from './runtime';

const roster = { students: [{ id: 'a', name: '林同名' }, { id: 'b', name: '林同名' }, { id: 'c', name: '陈小月' }] };
const fake = () => ({
  classes: [roster], attendance: { '2026-11-20': { a:'late', b:'absent' } },
  hw: [{ id:'h', st:{ a:'miss', b:'ok' }, title:'作业一', date:'2026-11-27', due:'2026-11-30' }],
  records: [
    { id:'p', sid:'a', date:'2026-12-01', source:'classmemo-praise', type:'表扬', reason:'主动给陈小月讲题',
      text:'主动给陈小月讲题：仅教师看的情境', detail:'仅教师看的情境' },
    { id:'o', sid:'a', date:'2026-11-01', type:'其他', text:'能解释第二种方法' },
    { id:'v', sid:'a', date:'2026-12-01', type:'家访', text:'家庭住址' },
    { id:'q', sid:'b', date:'2026-12-01', type:'表扬', text:'同名学生私密记录' },
  ],
});
it('keeps explicit facts and date provenance while protecting peer identities, teacher notes and family details', () => {
  const state = fake();
  expect(parentEvidence(state,'a').map(r => [r.date,r.source,r.text])).toEqual([
    ['2026-12-01','课堂表现','主动给其他同学讲题'],['2026-11-30','作业登记 · 截止日','《作业一》登记为未交'],
    ['2026-11-20','考勤登记','迟到'],['2026-11-01','学生档案 · 其他','能解释第二种方法'],
  ]);
  expect(parentEvidence(state,'b').map(r=>r.id)).toEqual(['record:q']);
  expect(parentEvidence(state,'other')).toEqual([]);
});
it('attributes an overlapping roster mark to its own class, including past enrollments', () => {
  const state = {...fake(), classes: [{...roster,id:'current',name:'现班'}, {id:'previous',name:'原班',students:[]}],
    attendanceByClass: { '2026-11-20': { current: {a:'present'}, previous:{a:'late'} } }};
  expect(parentEvidence(state,'a').filter(r=>r.text==='迟到')).toEqual([{ id:'att:2026-11-20:previous',date:'2026-11-20',source:'原班 · 考勤登记',text:'迟到' }]);
});
let u: Upstream;
let dispose: () => void;
const template = { id:'parent', build: vi.fn(), desc:'' };
const head = { id:'hr-parent', build: vi.fn(), desc:'' };
const read = (key: string) => document.querySelector<HTMLSelectElement>('[data-f="' + key + '"]')!;
const checkbox = (id: string) => document.querySelector<HTMLInputElement>('.cm-parent-evidence input[value="'+id+'"]')!;
beforeEach(() => {
  u = { S:fake(), todayStr:()=> '2026-12-02', copyText:vi.fn(), tplById:(id:string) => id==='parent'?template:head,
    readTplForm:()=>({student:read('student').value,detail:read('detail').value,channel:'微信消息',reason:'课堂表现'}),
    stuNm:(s:{name:string})=>s.name,stuById:(sid:string)=>roster.students.find(s=>s.id===sid),UI:{toast:vi.fn(),act:{'ai-tpl':()=>{
      document.body.innerHTML='<div id="modalHost"><div class="modal"><div class="field"><select data-f="student"><option value="a">甲</option><option value="b">乙</option></select></div><div class="field"><textarea data-f="detail"></textarea></div></div></div>';
    }}} };
  dispose = installParentEvidence(u);
});
afterEach(() => { dispose(); document.body.replaceChildren(); });

it.each([template,head])('opens the $id family workflow, filters, quotes, rechecks corrections, undoes and switches students', t=>{
  const el=document.createElement('button');el.dataset.tpl=t.id;u.UI.act['ai-tpl'](el);
  expect(checkbox('record:o')).toBeNull();
  const date=document.querySelector<HTMLSelectElement>('[aria-label="记录时间范围"]')!;
  date.value='all';date.dispatchEvent(new Event('change'));expect(checkbox('record:o')).not.toBeNull();
  checkbox('record:p').click();checkbox('hw:h').click();checkbox('record:p').click();
  const copy = document.querySelector<HTMLButtonElement>('[data-copy]')!;
  copy.click();expect(u.copyText).toHaveBeenCalledWith('2026-11-30 · 作业登记 · 截止日 · 《作业一》登记为未交');
  const data=t.build(u.readTplForm(t));expect(data.ctx[0]).toMatch(/2026-11-30/);
  expect(JSON.stringify(data)).not.toMatch(/陈小月|仅教师|同名学生私密|家庭住址|迟到/);
  u.S.hw[0].st.a='ok';
  expect(u.readTplForm(t)).toBeNull();expect(copy.hidden).toBe(true);
  read('detail').value='甲的备注';read('student').value='b';read('student').dispatchEvent(new Event('change'));
  expect(read('detail').value).toBe('');expect(checkbox('record:p')).toBeNull();
  expect(t.build(u.readTplForm(t)).ctx).toEqual([]);
});

it.each([template,head])('restores each student’s current citations and draft after revisiting $id', t => {
  const el = document.createElement('button'); el.dataset.tpl = t.id; u.UI.act['ai-tpl'](el);
  const choose = (id: string) => { read('student').value = id; read('student').dispatchEvent(new Event('change')); };
  const date = document.querySelector<HTMLSelectElement>('[aria-label="记录时间范围"]')!;
  checkbox('record:p').click(); checkbox('hw:h').click(); checkbox('att:2026-11-20').click();
  read('detail').value = '甲的沟通草稿';
  choose('b');
  expect(u.readTplForm(t)).toMatchObject({ detail: '', references: [] });
  date.value = '7'; date.dispatchEvent(new Event('change'));
  checkbox('record:q').click(); read('detail').value = '乙的沟通草稿';
  // While reviewing B, A's assignment was renamed and the observation moved outside the period.
  u.S.hw[0].title = '更正的作业';
  u.S.records.find((r: { id: string }) => r.id === 'p').date = '2026-10-01';
  choose('a');
  expect(date.value).toBe('30');
  expect(checkbox('att:2026-11-20').checked).toBe(true);
  expect(checkbox('hw:h').checked).toBe(false);
  expect(checkbox('record:p')).toBeNull();
  expect(u.readTplForm(t)).toMatchObject({ detail: '甲的沟通草稿', references: ['2026-11-20 · 考勤登记 · 迟到'] });
  choose('b');
  expect(date.value).toBe('7');
  expect(checkbox('record:q').checked).toBe(true);
  expect(u.readTplForm(t)).toMatchObject({ detail: '乙的沟通草稿', references: ['2026-12-01 · 学生档案 · 表扬 · 同名学生私密记录'] });
});
