// DatePicker 的纯字符串/日期逻辑,从 DatePicker.tsx 抽出便于单测——
// 全部不依赖 React,只做 `YYYY-MM-DD[ HH:MM]` 的解析/组装/展示,时区一律走本地
// getter、不经 UTC 往返(见各函数注释)。

/** 日期 + 可选的 ` HH:MM` 后缀(向后兼容旧的仅日期值)。 */
export const DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}))?$/;

/** 把用户键入的一段字符串钳制成合法的两位时/分:剔除非数字、只取前两位、
 * 数值封顶到 `max`(时 23 / 分 59)、补零成两位。整段删空时原样返回 `""`
 * ——代表"没设这一位"(时为空即回退成仅日期,见 `composeValue`)。纯字符
 * 串运算,不经 `Date`/时区,与 `parseValue` 的两位数字约定一致。 */
export function clampTimePart(raw: string, max: number): string {
  const digits = raw.replace(/\D/g, "").slice(0, 2);
  if (digits === "") return "";
  return String(Math.min(Number(digits), max)).padStart(2, "0");
}

/** `YYYY-MM-DD[ HH:MM]` → 日期(本地时区,不经 UTC 往返)+ 时/分(未带时间则
 * 均为 `""`)。格式不匹配时整体判"未选"。 */
export function parseValue(value: string | null): { date: Date | undefined; hour: string; minute: string } {
  if (!value) return { date: undefined, hour: "", minute: "" };
  const m = DATETIME_RE.exec(value);
  if (!m) return { date: undefined, hour: "", minute: "" };
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  return { date: new Date(y, mo - 1, d), hour: m[4] ?? "", minute: m[5] ?? "" };
}

/** 本地时区 `Date` → `YYYY-MM-DD`(只用本地 getter)。 */
export function formatLocalDate(date: Date): string {
  const y = date.getFullYear();
  const mo = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${mo}-${d}`;
}

/** 日期 + 时/分 → 落库字符串。`hour` 为空("未选")时不带时间,只输出
 * `YYYY-MM-DD`(向后兼容);`hour` 非空、`minute` 为空时补 `00`。 */
export function composeValue(date: Date | undefined, hour: string, minute: string): string | null {
  if (!date) return null;
  const dateStr = formatLocalDate(date);
  if (!hour) return dateStr;
  return `${dateStr} ${hour}:${minute || "00"}`;
}

/** 触发按钮上的展示文案:带时间的值省去年份、只显示 `MM-DD HH:MM`(紧凑场景
 * ——待办行放不下完整 `YYYY-MM-DD HH:MM`);仅日期的值原样显示,不受影响。 */
export function formatDisplayValue(value: string): string {
  const m = DATETIME_RE.exec(value);
  if (m && m[4]) {
    return `${m[2]}-${m[3]} ${m[4]}:${m[5]}`;
  }
  return value;
}
