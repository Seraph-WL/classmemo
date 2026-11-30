type Wings = { l: number; r: number };
type SeatPosition = { x: number; y: number; cx: number; cy: number; t?: number };

const DW = 92;
const ROW = 118;
const AISLE = 44;
const WT = 22;
const FRONT = 225;
const BACK = 110;
const sideAisle = 176;
const lecternClearance = 162;
const platformDepth = 126;

// Each seat occupies one bay. Rows that join their desks differently replace
// seatX with the shared per-row track calculation before drawing the scene.
export function inkLayout(rows: number, pairs: number, extra = 0, per = 2, side: Wings = { l: 0, r: 0 }, flip = false) {
  const gridW = pairs * per * DW + (pairs - 1) * AISLE;
  const wings = Math.max(side.l, side.r);
  // Even the outermost lectern seat leaves a wall-side passage. Both views
  // retain this physical width when the teacher turns the room around.
  const frontWidth = wings ? 2 * (WT + 115 + lecternClearance + wings * DW) : 580;
  const W = Math.max(gridW + 2 * (WT + sideAisle), frontWidth) + extra;
  const gx0 = (W - gridW) / 2;
  const row0 = FRONT + platformDepth;
  const H = row0 + rows * ROW + BACK + WT;
  const lecY = flip ? H - WT - 88 : FRONT + 12;
  const layout = {
    W, H, WT, DW, ROW, FRONT, BACK, AISLE, rows, pairs, per, side, flip, gridW,
    gx0, gx1: gx0 + gridW, row0, lecY,
    seatX(column: number, _row = 0) {
      return gx0 + column * DW + Math.floor(column / per) * AISLE;
    },
    pos(key: string): SeatPosition {
      const wing = key[0] === 'L' || key[0] === 'R';
      let left: number, top: number;
      if (wing) {
        const index = Number(key.slice(1));
        const start = lecternClearance + index * DW;
        left = W / 2 + (key[0] === 'L' ? -start - DW : start);
        top = flip ? H - WT - ROW : row0 - ROW;
      } else {
        const [row, column] = key.split('-').map(Number);
        left = layout.seatX(column, row);
        top = flip ? FRONT + BACK + (rows - 1 - row) * ROW : row0 + row * ROW;
      }
      const x = flip ? W - left - DW : left;
      const cx = x + DW / 2;
      return flip
        ? { x, cx, t: top, y: top + 54, cy: top + 34 }
        : { x, cx, y: top, cy: top + 46 };
    },
  };
  return layout;
}

export type InkLayout = ReturnType<typeof inkLayout>;
