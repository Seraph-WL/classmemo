/** Hermes builds can fall back to the device language even when zh-CN is requested. */
export function formatDate(value?: string | Date, { weekday = false } = {}) {
  if (!value) return "未设置";
  const date = value instanceof Date ? value
    : new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? value + "T12:00:00" : value);
  if (!Number.isFinite(date.getTime())) return "未设置";
  const monthDay = `${date.getMonth() + 1}月${date.getDate()}日`;
  return weekday ? `${monthDay} 星期${"日一二三四五六"[date.getDay()]}` : monthDay;
}
