import { expect, it } from 'vitest';
import { deskAt, packDesks, resizeDesks, seatColumns, validDeskSizes } from './seating';
import { sanitizeClassroomSnapshot } from './classroom';
import { entitiesToWorkbench, workbenchToEntities } from './workstation';
import type { Entity } from './domain';

it('fits the exact seat-column count, keeps mixed columns at the left and never creates an oversized desk', () => {
  expect(packDesks(7, 3)).toEqual([3, 3, 1]);
  expect(resizeDesks([1, 3, 1], 7, 2)).toEqual([1, 3, 2, 1]);
  expect(resizeDesks([1, 3, 1], 3, 2)).toEqual([1, 2]);
  expect([0, 1, 2, 3, 4].map(c => deskAt([1, 3, 1], c))).toEqual([0, 1, 1, 1, 2]);
  for (const width of [1, 2, 3]) for (let total = 1; total <= 24; total++) {
    const desks = packDesks(total, width);
    expect(validDeskSizes(desks)).toBe(true);
    expect(seatColumns(desks)).toEqual(total);
  }
});

it('round-trips odd native columns and a mixed desk layout, keeping student seat numbering consistent', async () => {
  const stamp = { revision: 1, updatedAt: '2026-11-30' };
  const rows: Entity[] = [
    {...stamp, kind:'class', id:'c', data:{name:'班级',seatColumns:5}},
    {...stamp, kind:'student', id:'s', data:{name:'同学',classIds:['c'],seat:9}},
  ];
  const state = entitiesToWorkbench({}, rows);
  const c = state.classes[0];
  expect(c.layout.deskSizes).toEqual([2, 2, 1]);
  expect(c.seats.s).toBe('1-3');
  c.layout.deskSizes = [1, 3, 1];
  const mapped = [...(await workbenchToEntities(state, {}, rows)).values()].map(row => ({...stamp, ...row}));
  expect(mapped.find(row => row.id === 'c')?.data.seatColumns).toBe(5);
  expect(mapped.find(row => row.id === 's')?.data.seat).toBe(9);
  expect(entitiesToWorkbench({}, mapped).classes[0].layout.deskSizes).toEqual([1, 3, 1]);
  c.layout = {per: 2, groups: 4, rows: 6, auto: true};
  const automatic = await workbenchToEntities(state, {}, rows);
  expect(automatic.get('c')?.data.seatColumns).toBe(6);
  expect(automatic.get('s')?.data.seat).toBe(10);
});

it('only sends bounded geometry to a classroom display', () => {
  const input = {kind:'classroom',title:'教室',className:'一班',view:'student',seating:{rows:2,desks:[1, 3, 1],side:{l:1,r:0,notes:'private'},notes:'private'}};
  expect(sanitizeClassroomSnapshot(input).seating).toEqual({rows:2,desks:[1, 3, 1],side:{l:1,r:0}});
  for (const desks of [[], [4], [1.5], ['1'], Array(9).fill(3)]) {
    expect(() => sanitizeClassroomSnapshot({...input,seating:{...input.seating,desks}})).toThrow();
  }
  expect(sanitizeClassroomSnapshot({...input,kind:'praise'}).seating).toBeUndefined();
});
