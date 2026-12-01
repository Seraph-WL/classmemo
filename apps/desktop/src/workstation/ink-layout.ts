type Wings = { l: number; r: number };
export type ProjectedPoint = { x: number; y: number; scale: number };

// Local depth and height of an occupied chair, shared by its drawing and hit effects.
export const chairPose = { front: 47, rear: 72, hip: 62, pan: 28, head: 61 };

const DW = 92;
const ROW = 146;
const AISLE = 44;
const WT = 22;
const minWallBand = 225;
const BACK = 110;
const sideAisle = 176;
const lecternClearance = 162;
const platformDepth = ROW + 8;
const floorForeshortening = .78;

// x runs from the windows on the left to the right, z from the blackboard to
// the rear wall. All coordinates and assignments stay in this frame when the
// camera turns around. Height is measured up from the floor.
export function inkLayout(rows: number, pairs: number, extra = 0, per = 2, side: Wings = { l: 0, r: 0 }, flip = false) {
  const gridW = pairs * per * DW + (pairs - 1) * AISLE;
  const wings = Math.max(side.l, side.r);
  const frontWidth = wings ? 2 * (WT + 115 + lecternClearance + wings * DW) : 580;
  const W = Math.max(gridW + 2 * (WT + sideAisle), frontWidth) + extra;
  const gx0 = (W - gridW) / 2;
  const depth = platformDepth + rows * ROW + BACK;
  const farScale = 1 - Math.min(.22, .6 * depth / W);
  const FRONT = Math.max(minWallBand, Math.ceil(269 * farScale + 3));
  const H = FRONT + floorForeshortening * depth + WT;
  function project(x: number, z: number, height = 0): ProjectedPoint {
    const distance = flip ? depth - z : z;
    const scale = farScale / (1 - (1 - farScale) * distance / depth);
    return { x: W / 2 + (flip ? W / 2 - x : x - W / 2) * scale,
      y: FRONT + (floorForeshortening * distance - height) * scale, scale };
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
        return { x: W / 2 + (key[0] === 'L' ? -offset - DW : offset), z: platformDepth - ROW };
      }
      const [row, col] = key.split('-').map(Number);
      return { x: layout.seatX(col, row), z: platformDepth + row * ROW };
    },
    pos(key: string) {
      const seat = layout.worldSeat(key);
      const head = project(seat.x + DW / 2, seat.z + chairPose.hip, chairPose.head);
      const start = project(seat.x + (flip ? DW : 0), seat.z + (flip ? ROW : 0));
      return { x: start.x, y: start.y, cx: head.x, cy: head.y };
    },
  };
  return layout;
}

export type InkLayout = ReturnType<typeof inkLayout>;
