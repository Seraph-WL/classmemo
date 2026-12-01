type Wings = { l: number; r: number };
export type ProjectedPoint = { x: number; y: number; scale: number };

// Local depth and height of an occupied chair, shared by its drawing and hit effects.
export const chairPose = { front: 47, rear: 72, hip: 62, pan: 28, head: 61 };

const DW = 92;
const ROW = 146;
const AISLE = 44;
const WT = 22;
export const wallHeight = 270;
export const daisHeight = 16;
const BACK = 110;
const sideAisle = 176;
const lecternClearance = 162;

// With the scene's 92-unit single desk representing about 60 cm, a 62-unit
// end margin leaves roughly 40 cm of board-side standing room at either end.
export function writingWall(width: number) {
  const board = Math.min(900, width * .62, width - 216);
  return { board, dais: board + 124 };
}
export const daisDepth = 139;
const firstRowDepth = daisDepth + 83;
const floorForeshortening = .78;

// x runs from the windows on the left to the right, z from the blackboard to
// the rear wall. All coordinates and assignments stay in this frame when the
// camera turns around. Height is measured up from the floor.
export function inkLayout(rows: number, pairs: number, extra = 0, per = 2, side: Wings = { l: 0, r: 0 }, flip = false) {
  const gridW = pairs * per * DW + (pairs - 1) * AISLE;
  const wings = Math.max(side.l, side.r);
  const frontWidth = wings ? 2 * (WT + 115 + lecternClearance + wings * DW) : 900;
  const W = Math.max(900, gridW + 2 * (WT + sideAisle), frontWidth) + extra;
  const gx0 = (W - gridW) / 2;
  const depth = firstRowDepth + rows * ROW + BACK;
  const FRONT = wallHeight + 26;
  const H = FRONT + floorForeshortening * depth + WT;
  // Parallel projection keeps the walls square and rows aligned. The tabletop
  // and tread depth still read clearly from the elevated viewpoint.
  function project(x: number, z: number, height = 0): ProjectedPoint {
    return { x: flip ? W - x : x,
      y: FRONT + floorForeshortening * (flip ? depth - z : z) - height, scale: 1 };
  }
  const layout = {
    W, H, WT, DW, ROW, FRONT, BACK, AISLE, rows, pairs, per, side, flip, gridW,
    gx0, gx1: gx0 + gridW, depth, project,
    seatX(column: number, _row = 0) {
      return gx0 + column * DW + Math.floor(column / per) * AISLE;
    },
    worldSeat(key: string) {
      if (key[0] === 'L' || key[0] === 'R') {
        const offset = lecternClearance + Number(key.slice(1)) * DW;
        return { x: W / 2 + (key[0] === 'L' ? -offset - DW : offset), z: 8, height: daisHeight };
      }
      const [row, col] = key.split('-').map(Number);
      return { x: layout.seatX(col, row), z: firstRowDepth + row * ROW, height: 0 };
    },
    pos(key: string) {
      const seat = layout.worldSeat(key);
      const head = project(seat.x + DW / 2, seat.z + chairPose.hip, seat.height + chairPose.head);
      const start = project(seat.x + (flip ? DW : 0), seat.z + (flip ? ROW : 0), seat.height);
      return { x: start.x, y: start.y, cx: head.x, cy: head.y };
    },
  };
  return layout;
}

export type InkLayout = ReturnType<typeof inkLayout>;
