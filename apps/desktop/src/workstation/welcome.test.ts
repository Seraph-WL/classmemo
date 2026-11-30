import { describe, expect, it } from 'vitest';
import { classGrade, classNames, classListError } from './welcome';

describe('first-run class entry', () => {
  it.each([
    ['高新区小学六年级（1）班', '小学', '六年级'],
    ['十二年级 B 班', '高中', '高三'],
    ['10年级科学', '高中', '高一'],
    ['五（2）班', '小学', '五年级'],
    ['八年三班', '初中', '八年级'],
    ['七年级（1）班', '初中', '七年级'],
    ['初二（1）班', '初中', '八年级'],
    ['高二 A 班', '高中', '高二'],
    ['高３班', '高中', '高三'],
    ['小学合唱团', '小学', undefined],
  ])('recognises %s', (name, stage, grade) => {
    expect(classGrade(name!)).toMatchObject(grade ? { stage, grade } : { stage });
  });
  it('leaves unnamed cohorts and graduation years unclassified', () => {
    for (const name of ['篮球队', '2026届实验班', '高2026届']) expect(classGrade(name)).toEqual({});
  });
  it('rejects truncation and duplicate class names before creating a workspace', () => {
    const list = classNames(' A 班，B 班\n C 班 、 ');
    expect(list).toEqual(['A 班', 'B 班', 'C 班']);
    expect(classListError(list)).toBe('');
    expect(classListError([])).toMatch(/填写/);
    expect(classListError(['1班', '1班'])).toMatch(/相同/);
    expect(classListError(['班'.repeat(21)])).toMatch(/字符/);
    expect(classListError(Array.from({ length: 21 }, (_, i) => String(i)))).toMatch(/20 个班/);
  });
});
