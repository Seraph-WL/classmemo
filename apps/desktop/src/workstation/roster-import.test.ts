import { expect, it } from 'vitest';
import { planRoster, rosterBirthday } from './roster-import';

it('reads spreadsheet birthdays without rolling invalid dates to another day', () => {
  for (const value of ['2012/2/29', '2012.2.29', '2012年2月29日', '20120229', '2012-02-29 14:30:45', '40968', '40968.75']) {
    expect(rosterBirthday(value)).toBe('2012-02-29');
  }
  for (const value of ['2012-02-31', '2011-02-29', '2012年2月', '2012', '2012.06', '201212', '60', '0', '4096800', '2999-01-01']) {
    expect(rosterBirthday(value)).toBeUndefined();
  }
});

it('keeps class scope exact, reports collision rows and preserves leading zeros and homonyms', () => {
  const classes = [
    { id: 'a', name: '初二（1）班', students: [{ no: '001', name: '陈晓' }, { no: '002', name: '陈晓' }] },
    { id: 'b', name: '初二（2）班', students: [] },
  ];
  const header = ['姓名', '学号', '班级', '生日'], columns = { name: 0, no: 1, cls: 2, birthday: 3 };
  const run = (...rows: string[][]) => planRoster([header, ...rows], columns, classes, 'a', 'a');
  const bad = run(['李四', '002', '', ''], ['李四', '007', '写错的班', ''], [], ['小琴', '', '', '2012/2/31']);
  expect(bad.issues).toEqual([expect.stringMatching(/第 2 行.*002.*陈晓/), expect.stringMatching(/第 3 行.*写错的班/), expect.stringMatching(/第 5 行.*生日/)]);
  const good = run(['陈晓', '', '', ''], ['陈晓', '001', '初二(1)班', ''], ['陈晓', '001', '', ''],
    ['陈晓', '', '', ''], ['陈晓', '003', '', ''], ['陈晓', '001', '初二(2)班', '']);
  expect(good.issues).toEqual([]);
  expect(good.skipped).toBe(3);
  expect(good.entries.map(e => [e.cls.id, e.cells.no])).toEqual([['a', ''], ['a', '003'], ['b', '001']]);
  const sameSheet = run(['李四', '010', '', ''], ['王五', '010', '', '']);
  expect(sameSheet.issues.join('')).toMatch(/第 3 行.*010.*李四.*王五/);
});
