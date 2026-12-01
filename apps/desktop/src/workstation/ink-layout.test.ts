import { expect, it } from 'vitest';
import { daisDepth, daisHeight, inkLayout, writingWall } from './ink-layout';

it('reserves the lectern and side passages for a one-seat class with four extra desks', () => {
  const layout = inkLayout(1, 1, 0, 1, { l: 2, r: 2 });
  const wings = ['L0', 'L1', 'R0', 'R1'].map(layout.worldSeat);
  expect(new Set(wings.map(s => s.x)).size).toBe(4);
  for (const seat of wings) {
    expect(Math.abs(seat.x + layout.DW / 2 - layout.W / 2) - layout.DW / 2).toBeGreaterThan(150);
    expect(Math.min(seat.x, layout.W - seat.x - layout.DW) - layout.WT).toBeGreaterThan(100);
    const wall = writingWall(layout.W);
    expect(seat.height).toBe(daisHeight);
    expect(seat.x).toBeGreaterThanOrEqual((layout.W-wall.dais)/2);
    expect(seat.x+layout.DW).toBeLessThanOrEqual((layout.W+wall.dais)/2);
    expect(layout.worldSeat('0-0').z).toBeGreaterThan(daisDepth+70);
  }
});

it('turns the camera without changing the desks or the physical corners of the room', () => {
  const forward = inkLayout(3, 2, 120, 1.5), reverse = inkLayout(3, 2, 120, 1.5, undefined, true);
  for (const layout of [forward, reverse]) {
    layout.seatX = (col, row = 0) => layout.gx0 + 20 * row + col * layout.DW;
  }
  for (const key of ['0-1', '1-1', '2-1', 'L0', 'R0']) {
    expect(reverse.worldSeat(key)).toEqual(forward.worldSeat(key));
  }
  expect(forward.worldSeat('2-1').x - forward.worldSeat('0-1').x).toBe(40);
  for (const [x, z, h] of [[forward.WT, 16, 10], [128, forward.depth - 41, 99], [452, 180, 48]]) {
    expect(reverse.project(x, z, h)).toEqual(forward.project(forward.W - x, forward.depth - z, h));
  }
  expect(forward.pos('2-1').cy).toBeGreaterThan(forward.pos('1-1').cy);
  expect(reverse.pos('2-1').cy).toBeLessThan(reverse.pos('1-1').cy);
});

it('keeps the full length of every sill, rail and wall joint on a straight projected line', () => {
  for (const rows of [1, 6, 18]) for (const flip of [false, true]) {
    const l = inkLayout(rows, 3, 320, 2, undefined, flip);
    for (const x of [l.WT, l.W - l.WT]) for (const h of [0, 72, 196]) {
      const a = l.project(x, 0, h), b = l.project(x, l.depth * .41, h), c = l.project(x, l.depth, h);
      const area = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
      expect(area).toBeCloseTo(0, 6);
    }
  }
});

it('keeps the wall rectangular and the dais against the board wall with standing room at both ends', () => {
  for (const flip of [false,true]) for (const extra of [0,700]) {
    const room = inkLayout(7,3,extra,2,undefined,flip);
    const { board, dais } = writingWall(room.W);
    expect((dais-board)/2).toBeGreaterThanOrEqual(room.DW*2/3);
    expect((room.W-dais)/2).toBeGreaterThan(100);
    const wall = room.project(room.WT,0), rear = room.project(room.WT,room.depth);
    expect(wall.x).toBe(rear.x);
    expect(room.project(room.W-room.WT,0).y).toBe(wall.y);
    expect(wall.y-room.project(room.WT,0,daisHeight).y).toBe(daisHeight);
  }
});
