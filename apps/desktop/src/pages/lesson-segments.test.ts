import { describe, expect, it } from 'vitest';
import { fitMinutes, lessonDuration, lessonPlan, lessonPreset, segmentClock, segmentStatus, segmentSummary } from './lesson-segments';
import type { LessonData } from '@classmemo/shared';

describe('lesson segments', () => {
  it('uses an optional plan for existing lessons without mutating their data', () => {
    const old: LessonData = { title: '课程', date: '2026-12-18', status: 'planned', content: '旧教案', subject: '数学' };
    const frozen = Object.freeze(old);
    expect(lessonPlan(frozen)[1].name).toMatch(/推理/);
    expect(old).not.toHaveProperty('segments');
    expect(lessonPreset('英语')[0].name).toMatch(/听说/);
    expect(lessonPreset('物理','实验课')[2].name).toMatch(/实验/);
    expect(lessonDuration({startTime:'08:48',endTime:'09:28'})).toBe(40);
    expect(lessonDuration({startTime:'24:00',endTime:'08:20'})).toBeUndefined();
  });
  it('apportions whole minutes deterministically without rounding away short steps', () => {
    const steps = [1,1,58].map((minutes,i) => ({name:String(i),minutes,slideId:'s'+i}));
    expect(segmentSummary(steps, 40)).toEqual({total:60,overflow:true,delta:20});
    expect(fitMinutes(steps, 40).map(s => s.minutes)).toEqual([1,1,38]);
    expect(fitMinutes(steps, 120)[2]).toEqual({ name:'2',minutes:116,slideId:'s2' });
    expect(steps[2].minutes).toBe(58);
    for (let n=3;n<=120;n++) {
      const rows = fitMinutes(steps,n);
      expect(segmentSummary(rows,n)).toEqual({total:n,overflow:false,delta:0});
      expect(rows.every(s=>Number.isInteger(s.minutes)&&s.minutes>=1)).toBe(true);
    }
    expect(() => fitMinutes(steps, 2)).toThrow(/合并/);
    expect(() => fitMinutes([{name:'',minutes:0}], 3)).toThrow();
  });
  it('warns in the last 30 seconds and tolerates a suspended renderer', () => {
    const start = segmentClock(1, 1000);
    expect(segmentStatus(start,30999).ending).toBe(false);
    expect(segmentStatus(start,31000)).toEqual({seconds:30,ending:true,finished:false});
    expect(segmentStatus(start,999999)).toEqual({seconds:0,ending:false,finished:true});
  });
});
