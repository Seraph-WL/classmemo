import { describe, expect, it } from "vitest";
import {
  computeInitialPosition,
  computeSnapTarget,
  easeOutCubic,
  lerpPoint,
  monitorBounds,
  snapStepPosition,
  SNAP_DURATION_MS,
  SNAP_EDGE_MARGIN_PX,
} from "./ballSnap";

// 主屏:1920×1080,原点在 (0,0)——大多数用例的默认舞台。
const MAIN = monitorBounds({ x: 0, y: 0 }, { width: 1920, height: 1080 });
const BALL = { width: 88, height: 88 };

describe("monitorBounds", () => {
  it("converts monitor position + size into absolute edges", () => {
    expect(MAIN).toEqual({ left: 0, top: 0, right: 1920, bottom: 1080 });
  });

  it("keeps a non-zero origin for a secondary monitor (e.g. placed to the right)", () => {
    // 副屏贴在主屏右侧:position.x = 1920。
    const secondary = monitorBounds({ x: 1920, y: 0 }, { width: 1280, height: 800 });
    expect(secondary).toEqual({ left: 1920, top: 0, right: 3200, bottom: 800 });
  });
});

describe("computeSnapTarget", () => {
  it("snaps to the left edge when dropped closer to the left", () => {
    const pos = { x: 100, y: 400 };
    const target = computeSnapTarget(pos, BALL, MAIN);
    expect(target.x).toBe(MAIN.left + SNAP_EDGE_MARGIN_PX);
    expect(target.y).toBe(400); // y 不吸边,保持松手时的位置
  });

  it("snaps to the right edge when dropped closer to the right", () => {
    const pos = { x: 1700, y: 400 };
    const target = computeSnapTarget(pos, BALL, MAIN);
    expect(target.x).toBe(MAIN.right - BALL.width - SNAP_EDGE_MARGIN_PX);
    expect(target.y).toBe(400);
  });

  it("mid-screen tie breaks to the left edge (distLeft <= distRight)", () => {
    // 窗口左边到左屏边、右边到右屏边距离相等时:
    // distLeft = pos.x, distRight = 1920 - (pos.x + 88) => 相等时 pos.x = 916。
    const pos = { x: 916, y: 200 };
    const distLeft = Math.abs(pos.x - MAIN.left);
    const distRight = Math.abs(MAIN.right - (pos.x + BALL.width));
    expect(distLeft).toBe(distRight); // 前提:这一帧确实是正中央
    const target = computeSnapTarget(pos, BALL, MAIN);
    expect(target.x).toBe(MAIN.left + SNAP_EDGE_MARGIN_PX);
  });

  it("clamps y to the top margin when dropped above the monitor", () => {
    const pos = { x: 50, y: -20 };
    const target = computeSnapTarget(pos, BALL, MAIN);
    expect(target.y).toBe(MAIN.top + SNAP_EDGE_MARGIN_PX);
  });

  it("clamps y to the bottom margin when dropped below the monitor", () => {
    const pos = { x: 50, y: 1200 };
    const target = computeSnapTarget(pos, BALL, MAIN);
    expect(target.y).toBe(MAIN.bottom - BALL.height - SNAP_EDGE_MARGIN_PX);
  });

  it("leaves y untouched when it is already within bounds", () => {
    const pos = { x: 50, y: 733 };
    const target = computeSnapTarget(pos, BALL, MAIN);
    expect(target.y).toBe(733);
  });

  it("computes correctly against a secondary monitor with a non-zero origin", () => {
    // 副屏:贴在主屏正下方,position.y = 1080,尺寸 1280×800。
    const secondary = monitorBounds({ x: 0, y: 1080 }, { width: 1280, height: 800 });
    const pos = { x: 40, y: 1400 }; // 落在副屏靠左侧
    const target = computeSnapTarget(pos, BALL, secondary);
    expect(target.x).toBe(secondary.left + SNAP_EDGE_MARGIN_PX);
    expect(target.y).toBe(1400);
  });

  it("respects a custom margin argument", () => {
    const pos = { x: 100, y: 400 };
    const target = computeSnapTarget(pos, BALL, MAIN, 20);
    expect(target.x).toBe(MAIN.left + 20);
  });

  it("rounds the result to whole pixels", () => {
    const oddBounds = monitorBounds({ x: 0, y: 0 }, { width: 1921, height: 1081 });
    const pos = { x: 10, y: 500.5 };
    const target = computeSnapTarget(pos, BALL, oddBounds);
    expect(Number.isInteger(target.x)).toBe(true);
    expect(Number.isInteger(target.y)).toBe(true);
  });
});

describe("computeInitialPosition", () => {
  it("docks flush against the right edge, same x as computeSnapTarget's right-edge target", () => {
    const initial = computeInitialPosition(BALL, MAIN);
    const snapped = computeSnapTarget({ x: 1700, y: 400 }, BALL, MAIN); // 拖拽后落在右侧
    expect(initial.x).toBe(snapped.x);
    expect(initial.x).toBe(MAIN.right - BALL.width - SNAP_EDGE_MARGIN_PX);
  });

  it("defaults to 60% of the monitor's height", () => {
    const initial = computeInitialPosition(BALL, MAIN);
    expect(initial.y).toBe(Math.round(0.6 * MAIN.bottom));
  });

  it("honors a custom heightRatio", () => {
    const initial = computeInitialPosition(BALL, MAIN, SNAP_EDGE_MARGIN_PX, 0.25);
    expect(initial.y).toBe(Math.round(0.25 * MAIN.bottom));
  });

  it("accounts for a non-zero monitor origin (secondary monitor)", () => {
    const secondary = monitorBounds({ x: 1920, y: 0 }, { width: 1280, height: 800 });
    const initial = computeInitialPosition(BALL, secondary);
    expect(initial.x).toBe(secondary.right - BALL.width - SNAP_EDGE_MARGIN_PX);
    expect(initial.y).toBe(Math.round(secondary.top + 0.6 * (secondary.bottom - secondary.top)));
  });

  it("clamps y when a very short monitor would push 60% height past the bottom margin", () => {
    const shortMonitor = monitorBounds({ x: 0, y: 0 }, { width: 1920, height: 120 });
    const initial = computeInitialPosition(BALL, shortMonitor);
    expect(initial.y).toBe(shortMonitor.bottom - BALL.height - SNAP_EDGE_MARGIN_PX);
  });

  it("respects a custom margin argument", () => {
    const initial = computeInitialPosition(BALL, MAIN, 20);
    expect(initial.x).toBe(MAIN.right - BALL.width - 20);
  });

  it("rounds the result to whole pixels", () => {
    const oddBounds = monitorBounds({ x: 0, y: 0 }, { width: 1921, height: 1081 });
    const initial = computeInitialPosition(BALL, oddBounds);
    expect(Number.isInteger(initial.x)).toBe(true);
    expect(Number.isInteger(initial.y)).toBe(true);
  });
});

describe("easeOutCubic", () => {
  it("starts at 0 and ends at 1", () => {
    expect(easeOutCubic(0)).toBe(0);
    expect(easeOutCubic(1)).toBe(1);
  });

  it("is already 87.5% of the way there at the midpoint (fast-start, gentle-settle feel)", () => {
    expect(easeOutCubic(0.5)).toBeCloseTo(0.875, 10);
  });

  it("clamps inputs below 0 to the value at 0", () => {
    expect(easeOutCubic(-1)).toBe(0);
  });

  it("clamps inputs above 1 to the value at 1", () => {
    expect(easeOutCubic(2)).toBe(1);
  });

  it("is monotonically non-decreasing across the domain", () => {
    const samples = Array.from({ length: 21 }, (_, i) => i / 20);
    const values = samples.map(easeOutCubic);
    for (let i = 1; i < values.length; i++) {
      expect(values[i]).toBeGreaterThanOrEqual(values[i - 1]);
    }
  });
});

describe("lerpPoint", () => {
  const start = { x: 0, y: 100 };
  const target = { x: 200, y: 0 };

  it("returns start at t=0", () => {
    expect(lerpPoint(start, target, 0)).toEqual(start);
  });

  it("returns target at t=1", () => {
    expect(lerpPoint(start, target, 1)).toEqual(target);
  });

  it("returns the midpoint at t=0.5", () => {
    expect(lerpPoint(start, target, 0.5)).toEqual({ x: 100, y: 50 });
  });
});

describe("snapStepPosition", () => {
  const start = { x: 100, y: 400 };
  const target = { x: 8, y: 400 };

  it("is at the start position when no time has elapsed", () => {
    expect(snapStepPosition(start, target, 0)).toEqual(start);
  });

  it("lands exactly on target once the duration has elapsed", () => {
    expect(snapStepPosition(start, target, SNAP_DURATION_MS)).toEqual(target);
  });

  it("does not overshoot target for elapsed time beyond the duration (rAF jitter safety)", () => {
    expect(snapStepPosition(start, target, SNAP_DURATION_MS + 40)).toEqual(target);
  });

  it("is already most of the way to target at the halfway mark (ease-out shape)", () => {
    const half = snapStepPosition(start, target, SNAP_DURATION_MS / 2);
    // 起点 100 -> 目标 8,ease-out 在 50% 时间点已完成 87.5% 的位移。
    expect(half.x).toBe(Math.round(100 + (8 - 100) * 0.875));
  });

  it("honors a custom duration", () => {
    expect(snapStepPosition(start, target, 300, 600)).toEqual(
      snapStepPosition(start, target, SNAP_DURATION_MS / 2, SNAP_DURATION_MS),
    );
  });

  it("rounds every frame to whole pixels", () => {
    const p = snapStepPosition({ x: 0, y: 0 }, { x: 1, y: 1 }, 37);
    expect(Number.isInteger(p.x)).toBe(true);
    expect(Number.isInteger(p.y)).toBe(true);
  });
});
