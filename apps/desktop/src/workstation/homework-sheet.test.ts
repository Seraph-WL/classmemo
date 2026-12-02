import type { RosterStudent } from '@classmemo/shared';
import { expect, it } from 'vitest';
import { homeworkSheet } from './homework-sheet';

const assignment = { title: '第四单元练习', date: '2026-12-03' };

function readSheet(students: RosterStudent[], className = '七年级（1）班', title = assignment.title) {
  return new DOMParser().parseFromString(homeworkSheet(className, { ...assignment, title }, students), 'text/html');
}

it.each([48, 49, 97])('prints all %i students once in consecutive pairs by student number', count => {
  const students = Array.from({ length: count }, (_, index) => ({
    id: 'internal-' + index,
    no: String(index + 1),
    name: '同学' + (index + 1),
  }));
  const sheet = readSheet([...students].reverse());
  const heading = sheet.querySelector('thead')!;
  expect(heading.textContent).toContain(assignment.date);
  expect(heading.textContent).toContain('共 ' + count + ' 人');
  expect(heading.textContent).toContain('只勾未交');
  expect(heading.textContent).toContain('只勾已交');
  expect(heading.textContent).toContain('未核实');
  const rows = sheet.querySelectorAll('tbody tr');
  expect(rows).toHaveLength(Math.ceil(count / 2));
  const entries: { no: string | null; name: string | null }[] = [];
  rows.forEach(row => {
    for (const column of [0, 4]) {
      const [no, name, mark] = Array.from(row.children).slice(column, column + 3);
      expect(mark.textContent).toBe('');
      if (no.textContent) entries.push({ no: no.textContent, name: name.textContent });
      else expect(name.textContent).toBe('');
    }
  });
  expect(entries).toEqual(students.map(({ no, name }) => ({ no, name })));
});

it('preserves empty and long names, literal markup and leading zeroes alongside unnumbered students', () => {
  const longName = '阿依古丽·'.repeat(15) + '欧阳';
  const literal = '𠮷 <em>李</em> & "周"';
  const doc = readSheet([
    { id: 'private-c', no: '', name: literal },
    { id: 'private-b', no: '10', name: longName },
    { id: 'private-a', no: '02', name: '' },
  ], '七年级 <春>', '复习 <b>甲</b> & 乙');
  const rows = doc.querySelectorAll('tbody tr');
  const texts = (row: Element) => Array.from(row.children, cell => cell.textContent);
  expect(texts(rows[0])).toEqual(['02', '', '', '', '10', longName, '']);
  expect(texts(rows[1])).toEqual(['', literal, '', '', '', '', '']);
  expect(doc.querySelector('h1 + p')?.textContent).toBe('七年级 <春> · 复习 <b>甲</b> & 乙');
  expect(doc.querySelector('tbody em, p b b')).toBeNull();
  expect(doc.body.innerHTML).not.toContain('private-');
});

it('emits no fabricated names or pages for an empty roster', () => {
  expect(readSheet([]).body.textContent).toBe('');
});
