export const MAX_SEAT_COLUMNS = 24;
export type RoomSeating = { desks: number[]; rows: number; side: { l: number; r: number } };

export function validDeskSizes(value: unknown): value is number[] {
  return Array.isArray(value) && value.length > 0 && value.length <= MAX_SEAT_COLUMNS &&
    value.every(n => Number.isInteger(n) && n >= 1 && n <= 3) && seatColumns(value) <= MAX_SEAT_COLUMNS;
}

export function seatColumns(desks: readonly number[]) {
  return desks.reduce((total, size) => total + size, 0);
}

// The original automatic classroom layout also determines native seat numbers.
export function automaticDeskLayout(count: number, per: number) {
  let groups: number;
  if (per === 1) groups = Math.min(10, Math.max(4, Math.ceil(Math.sqrt(count * 1.2))));
  else if (per === 3) groups = count > 54 ? 4 : count > 24 ? 3 : 2;
  else groups = count > 72 ? 5 : count <= 24 ? 3 : 4;
  let rows = Math.min(10, Math.max(4, Math.ceil((count + 1) / (groups * per))));
  while (rows * groups * per < count && groups < 12 / per) groups++;
  rows = Math.max(rows, Math.ceil(count / (groups * per)));
  return { groups, rows };
}

export function packDesks(columns: number, per: number): number[] {
  const result: number[] = [];
  const width = Math.min(3, Math.max(1, Math.floor(per) || 1));
  for (let rest = Math.min(MAX_SEAT_COLUMNS, Math.max(1, Math.floor(columns) || 1)); rest > 0; rest -= width) {
    result.push(Math.min(rest, width));
  }
  return result;
}

export function deskAt(desks: readonly number[], column: number) {
  let end = 0;
  for (const [desk, width] of desks.entries()) {
    end += width;
    if (column < end) return desk;
  }
  return desks.length - 1;
}

export function resizeDesks(desks: readonly number[], columns: number, per: number) {
  let remaining = Math.min(MAX_SEAT_COLUMNS, Math.max(1, columns));
  const result: number[] = [];
  for (const width of desks) {
    if (remaining <= 0) break;
    const size = Math.min(remaining, width);
    result.push(size);
    remaining -= size;
  }
  if (remaining > 0 && result.length) {
    const extra = Math.min(remaining, Math.max(0, per - result[result.length - 1]));
    result[result.length - 1] += extra;
    remaining -= extra;
  }
  if (remaining > 0) result.push(...packDesks(remaining, per));
  return result;
}
