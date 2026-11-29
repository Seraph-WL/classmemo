// 悬浮球磁吸贴边——把"贴哪条边 / 贴到哪个点 / 动画每一帧
// 该处在哪"这三件事拆成纯函数,不摸 Tauri API、不摸 DOM,方便不起窗口就单测
// 覆盖(镜像 `tail.ts` 的做法:几何/数学纯计算单独抽出,副作用留在
// `BallWindow.tsx` 里)。
//
// 背景(旧实现的问题,见 git history):原来球窗口靠 `startDragging()` 交给
// OS 原生拖拽,再监听 `win.onMoved` 配 250ms 防抖去判断"用户应该放手了",
// 体感是"漂完才吸"——事件驱动的松手时机本来就不准,防抖窗口越短越容易在
// 拖拽中途误判成"已放手"而抢跑贴边。`BallWindow.tsx` 改为自己实现拖拽
// (pointermove 累计位移 + rAF 节流调 `setPosition`),这样能拿到真实的
// `pointerup` 事件——松手瞬间就知道,不用去猜。贴边动画本身也没有 Tauri
// 原生窗口动画可用,只能自己在 rAF 里逐帧插值调 `setPosition`,这里的
// `snapStepPosition` 就是每一帧该输出的坐标。

/** 屏幕/窗口坐标,physical pixels(与 Tauri `PhysicalPosition` 同一单位)。 */
export type Point = { x: number; y: number };

/** 窗口外框尺寸,physical pixels(与 Tauri `outerSize()` 同一单位)。 */
export type Size = { width: number; height: number };

/** 一个显示器的可用范围(physical pixels),用绝对坐标表示四条边,
 * 而不是"宽高 + 相对原点"——多屏场景下 monitor.position 可能非零
 * (例如副屏在主屏右侧/上方),绝对坐标能直接和窗口坐标相减比较。 */
export type Bounds = { left: number; top: number; right: number; bottom: number };

/** 贴边后与显示器边缘保留的间距(physical pixels)。与旧实现的
 * `EDGE_MARGIN_PX` 取值一致,只是挪到这里作为默认值。 */
export const SNAP_EDGE_MARGIN_PX = 8;

/** 贴边动画时长(ms)。"~150ms ease-out"——比之前的
 * 250ms 防抖快,且是"松手立刻播"而不是"漂移稳定后才触发"。 */
export const SNAP_DURATION_MS = 150;

/** 把 `currentMonitor()` 返回的 `{ position, size }` 转成绝对边界四元组。 */
export function monitorBounds(monitorPosition: Point, monitorSize: Size): Bounds {
  return {
    left: monitorPosition.x,
    top: monitorPosition.y,
    right: monitorPosition.x + monitorSize.width,
    bottom: monitorPosition.y + monitorSize.height,
  };
}

/** 某一侧边缘"贴靠 + 留白"后的 x 坐标——`computeSnapTarget`(拖拽松手贴边)
 * 与 `computeInitialPosition`(悬浮球首次出现的默认位置)共用的
 * 同一份边缘算法,确保两处算出的"贴右边缘"永远是同一个数字。 */
function edgeX(side: "left" | "right", width: number, bounds: Bounds, marginPx: number): number {
  return side === "left" ? bounds.left + marginPx : bounds.right - width - marginPx;
}

/** 把纵坐标夹到"显示器可用高度扣掉留白"的范围内——同样是
 * `computeSnapTarget`/`computeInitialPosition` 共用的一份逻辑。
 * `Math.max(minY, maxY)` 兜底:显示器矮到装不下 margin 时(理论上不会发生在
 * 真实屏幕上,但防止 minY > maxY 时 clamp 出反向区间),退化为只用 minY。 */
function clampYToBounds(y: number, height: number, bounds: Bounds, marginPx: number): number {
  const minY = bounds.top + marginPx;
  const maxY = bounds.bottom - height - marginPx;
  return Math.min(Math.max(y, minY), Math.max(minY, maxY));
}

/**
 * 计算贴边目标点:横向贴最近的左/右边缘,纵向保持松手时的位置(只做
 * 越界夹紧,不吸顶/吸底)——微信/360 悬浮球的经典手感:横向有磁性,
 * 纵向跟手。
 *
 * 贴边方向:比较窗口左边到屏幕左边、窗口右边到屏幕右边的距离,取更近的
 * 一侧;正中央(两个距离相等)时保留旧实现的 tie-break——判给左边
 * (`distLeft <= distRight`),这是一个确定性选择而非刻意的产品语义。
 *
 * @param pos 松手瞬间窗口左上角坐标(physical)。
 * @param size 窗口外框尺寸(physical)——现固定 88×88,但这里读传
 *   入值而不是硬编码,呼应验收要求"磁吸/定位读窗口实际尺寸自动适配"。
 * @param bounds 所在显示器的绝对边界。
 * @param marginPx 贴边后与屏幕边缘的间距,默认 {@link SNAP_EDGE_MARGIN_PX}。
 */
export function computeSnapTarget(
  pos: Point,
  size: Size,
  bounds: Bounds,
  marginPx: number = SNAP_EDGE_MARGIN_PX,
): Point {
  const distLeft = Math.abs(pos.x - bounds.left);
  const distRight = Math.abs(bounds.right - (pos.x + size.width));
  const x = distLeft <= distRight
    ? edgeX("left", size.width, bounds, marginPx)
    : edgeX("right", size.width, bounds, marginPx);
  const y = clampYToBounds(pos.y, size.height, bounds, marginPx);

  return { x: Math.round(x), y: Math.round(y) };
}

/**
 * 悬浮球首次出现时的默认位置:没有任何位置持久化机制——每次
 * 应用启动都当成"第一次出现"——直接贴右边缘、纵向取显示器可用高度的
 * `heightRatio`(默认 60%)。横坐标复用 `edgeX`/纵坐标夹紧复用
 * `clampYToBounds`,与 `computeSnapTarget` 完全是同一份边缘算法,不是另外
 * 又发明一套数值——保证"刚启动贴右边缘的初始状态"和"手动拖拽后松手贴到
 * 右边缘的静止状态"落在完全相同的坐标上。
 *
 * @param size 窗口外框尺寸(physical)。
 * @param bounds 所在显示器的绝对边界。
 * @param marginPx 贴边后与屏幕边缘的间距,默认 {@link SNAP_EDGE_MARGIN_PX}。
 * @param heightRatio 纵向位置占显示器可用高度的比例,默认 0.6(60%,
 *   "初始应贴右边缘约 60% 高度")。
 */
export function computeInitialPosition(
  size: Size,
  bounds: Bounds,
  marginPx: number = SNAP_EDGE_MARGIN_PX,
  heightRatio: number = 0.6,
): Point {
  const x = edgeX("right", size.width, bounds, marginPx);
  const y = clampYToBounds(
    bounds.top + heightRatio * (bounds.bottom - bounds.top),
    size.height,
    bounds,
    marginPx,
  );
  return { x: Math.round(x), y: Math.round(y) };
}

/**
 * Ease-out cubic:`1 - (1-t)^3`。前段快、尾段柔和刹停,是"贴边一下吸过去"
 * 最常见的手感曲线("ease-out")。输入夹在 [0,1] 内,越界
 * 输入(elapsed 可能因 rAF 调度抖动略微超过 duration)钳到端点而不是外推。
 */
export function easeOutCubic(t: number): number {
  const clamped = Math.min(Math.max(t, 0), 1);
  return 1 - (1 - clamped) ** 3;
}

/** 在 `start`→`target` 之间按 `t`(通常是已经过 easing 的进度)线性插值。 */
export function lerpPoint(start: Point, target: Point, t: number): Point {
  return {
    x: start.x + (target.x - start.x) * t,
    y: start.y + (target.y - start.y) * t,
  };
}

/**
 * 贴边动画的单帧取值:给定动画开始以来经过的时间,返回这一帧该
 * `setPosition` 到哪个坐标。舍入到整数——physical 坐标本来就是整数像素,
 * 每帧都用同一个 rounding 规则也避免了动画尾声因浮点误差差 1px 对不上
 * `target` 的情况(`elapsedMs >= durationMs` 时 `easeOutCubic` 钳到 1,
 * 插值结果精确等于 `target`,再 round 仍是 `target`)。
 *
 * @param start 动画起点(松手瞬间的实际位置)。
 * @param target {@link computeSnapTarget} 算出的目标点。
 * @param elapsedMs 距动画开始经过的时间(ms)。
 * @param durationMs 动画总时长,默认 {@link SNAP_DURATION_MS}。
 */
export function snapStepPosition(
  start: Point,
  target: Point,
  elapsedMs: number,
  durationMs: number = SNAP_DURATION_MS,
): Point {
  const t = durationMs <= 0 ? 1 : elapsedMs / durationMs;
  const eased = easeOutCubic(t);
  const p = lerpPoint(start, target, eased);
  return { x: Math.round(p.x), y: Math.round(p.y) };
}
