import { expect, it } from 'vitest';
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

it('keeps private bulletin items out of the public rear wall and accepts explicitly shared duty', () => {
  const data = {board:{leftItems:[{t:'数学'}],rightLines:['班主任手记']}};
  const duty = {names:['值日学生']};
  expect(rearBulletin(800,data,duty)).toContain('数学');
  const pub = {...data,publicRoom:true,publicTitle:'合作讨论'};
  const hidden = rearBulletin(800,pub,duty);
  expect(hidden).toContain('合作讨论');
  expect(hidden).not.toMatch(/数学|值日学生|班主任手记|data-sact/);
  expect(rearBulletin(800,pub,{...duty,readOnly:true})).toContain('值日学生');
});
