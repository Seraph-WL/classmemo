import { expect, it } from 'vitest';
import { deskAt, mixedSeatKeys, packDesks, resizeDesks, seatColumns, seatOffset, seatingMetrics, validDeskSizes } from './seating';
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

it('counts only real seats and fills desk columns without inventing chairs in shorter rows', () => {
  const base = [1, 3, 2], rows = { 1: [2, 1, 1] };
  const metrics = seatingMetrics(base, rows, 3);
  expect(metrics).toEqual({ capacity: 16, columns: 6, tracks: [2, 3, 2] });
  const keys = mixedSeatKeys(base, rows, 3, 'col');
  expect(keys.slice(0, 4)).toEqual(['0-0', '1-0', '1-1', '2-0']);
  expect(keys.slice(4, 11)).toEqual(['0-1', '0-2', '0-3', '1-2', '2-1', '2-2', '2-3']);
  expect(new Set(keys).size).toBe(16);
  expect(keys).not.toContain('1-4');
  expect(mixedSeatKeys(base, rows, 3, 'row').slice(6, 10)).toEqual(['1-0', '1-1', '1-2', '1-3']);
  expect(seatOffset(base, metrics.tracks, 0, 92, 24)).toBe(46);
  expect(seatOffset(rows[1], metrics.tracks, 2, 92, 24)).toBe(seatOffset(base, metrics.tracks, 2, 92, 24));
  const room = {kind:'classroom',view:'teacher',title:'教室',className:'一班',seating:{desks:base,deskRows:rows,rows:3,side:{l:0,r:0}}};
  expect(sanitizeClassroomSnapshot(room).seating?.deskRows).toEqual(rows);
  for (const invalid of [{3:[1]}, {'01':[1]}, {1:[4]}, {1:['备注']}, []])
    expect(() => sanitizeClassroomSnapshot({...room,seating:{...room.seating,deskRows:invalid}})).toThrow();
});

it('persists row-specific desks and uses the widest actual row for native seat numbering', async () => {
  const stamp = { revision:1, updatedAt:'2026-11-30' };
  const source: Entity[] = [
    {...stamp,kind:'class',id:'c',data:{name:'一班',seatColumns:5}},
    {...stamp,kind:'student',id:'s',data:{name:'同学',classIds:['c'],seat:10}},
  ];
  const state = entitiesToWorkbench({}, source), cls = state.classes[0];
  cls.layout.deskSizes = [1,3,1]; cls.layout.deskRows = {1:[2,3,1]}; cls.seats.s = '1-5';
  const mapped = [...(await workbenchToEntities(state, {}, source)).values()].map(row => ({...stamp,...row}));
  expect(mapped.find(e => e.id === 'c')?.data.seatColumns).toBe(6);
  expect(mapped.find(e => e.id === 's')?.data.seat).toBe(12);
  const restored = entitiesToWorkbench({}, mapped).classes[0];
  expect(restored.layout.deskRows).toEqual({1:[2,3,1]});
  expect(restored.seats.s).toBe('1-5');
});
