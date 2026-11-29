/** 学生即时筛选:姓名 / 拼音 / 别名 任一包含关键字(大小写不敏感)。空词返回全部。 */
export type FilterableStudent = { name: string; pinyin: string; aliases: string[] };

export function filterStudents<T extends FilterableStudent>(list: T[], keyword: string): T[] {
  const k = keyword.trim().toLowerCase();
  if (!k) return list;
  return list.filter(
    (s) =>
      s.name.toLowerCase().includes(k) ||
      s.pinyin.toLowerCase().includes(k) ||
      s.aliases.some((a) => a.toLowerCase().includes(k)),
  );
}
