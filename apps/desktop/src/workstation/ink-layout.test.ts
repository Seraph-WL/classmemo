import { expect, it } from 'vitest';
import { inkLayout } from './ink-layout';

it('keeps all four lectern seats between the teaching area and the wall passages in a one-seat room', () => {
  for (const flip of [false, true]) {
    const layout = inkLayout(1, 1, 0, 1, { l: 2, r: 2 }, flip);
    const wings = ['L0', 'L1', 'R0', 'R1'].map(key => layout.pos(key));
    expect(new Set(wings.map(seat => seat.x)).size).toBe(4);
    for (const seat of wings) {
      expect(Math.abs(seat.cx - layout.W / 2) - layout.DW / 2).toBeGreaterThan(150);
      expect(Math.min(seat.x, layout.W - seat.x - layout.DW) - layout.WT).toBeGreaterThan(100);
      const first = layout.pos('0-0');
      expect(Math.abs((seat.t ?? seat.y) - (first.t ?? first.y))).toBeGreaterThanOrEqual(layout.ROW);
    }
  }
});

it('uses the overridden row positions and mirrors the same physical seat in either view', () => {
  const forward = inkLayout(3, 2, 120, 1.5), reverse = inkLayout(3, 2, 120, 1.5, undefined, true);
  expect(reverse.W).toBe(forward.W);
  expect(reverse.H).toBe(forward.H);
  for (const layout of [forward, reverse]) {
    layout.seatX = (column, row = 0) => layout.gx0 + 20 * row + column * layout.DW;
  }
  for (const key of ['0-1', '1-1', '2-1', 'L0', 'R0']) {
    expect(reverse.pos(key).cx).toBe(forward.W - forward.pos(key).cx);
  }
  expect(forward.pos('2-1').cx - forward.pos('0-1').cx).toBe(40);
  expect(reverse.pos('2-1').cy - reverse.pos('1-1').cy).toBe(-reverse.ROW);
  expect(forward.pos('2-1').cy - forward.pos('1-1').cy).toBe(forward.ROW);
});
