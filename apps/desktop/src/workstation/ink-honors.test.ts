import { expect, it } from 'vitest';
import { boardFrames, publicClassBoard, type BoardFacts } from '@classmemo/shared';
import { classroomHonors } from './ink-honors';
import { rearBulletin } from './ink-board';

it('counts net points from Monday and month start independently, including weeks spanning two months', () => {
  const now = new Date(2026,11,1,12), cls = {id:'c',students:[{id:'a',name:'安'},{id:'b',name:'博'}]};
  const sample = (sid:string, day:number, d:number, cid='c') => ({cid,sid,d,t:new Date(2026,11,day,9).getTime()});
  expect(classroomHonors(cls,[sample('a',0,8),sample('a',1,-1),sample('b',1,4),sample('b',-1,7),
    sample('a',1,100,'other'),sample('gone',1,300),sample('a',2,90)],now)).toEqual({
    week:[{sid:'a',name:'安',pts:7},{sid:'b',name:'博',pts:4}],month:[{sid:'b',name:'博',pts:4}],
  });
});

it('keeps private bulletin items off the offline board and accepts explicitly shared duty', () => {
  const data = {board:{leftItems:[{t:'数学'}],rightLines:['班主任手记']}};
  const duty = {names:['值日学生']};
  expect(rearBulletin(800,data)).toContain('数学');
  expect(rearBulletin(800,data)).toContain('班主任手记');
  const contents = { ...data, className:'合作讨论',date:'2026-12-23',students:1,honorees:[],exam:'',assessed:0,
    homeworkCount:0,submitted:0,checked:0,periods:[],assignments:[],duty:duty.names,observations:0,praise:0,reached:0 };
  const facts: BoardFacts = contents;
  const html = (showDuty:boolean) => boardFrames(publicClassBoard(facts, {
    theme:'chalk', scenes:['day'],hideScores:true,showDuty,deadline:0,
  }))[0].html;
  expect(html(false)).toContain('合作讨论');
  expect(html(false)).not.toMatch(/数学|值日学生|班主任手记|data-sact/);
  expect(html(true)).toContain('值日学生');
  expect(html(true)).not.toMatch(/数学|班主任手记|data-sact/);
});
