import { describe, it, expect } from 'vitest';
import { namePinyin, searchTerm, studentMatch } from './student-search';

describe('student search keys', () => {
  const match = (name: string, no: string, text: string) => studentMatch(name, no, searchTerm(text));
  it('resolves a polyphonic surname, full spelling, initials and numeric IDs with leading zeros', () => {
    for (const term of ['曾雪', 'ZX', 'Zēng Xuě', 'zengx', '０１０２']) {
      expect(Number.isFinite(match('曾雪', '0102', term))).toBe(true);
    }
    expect(namePinyin('吕雪')).toEqual({ full: 'lvxue', initials: 'lx' });
    expect(match('吕雪', '', 'Lǚ Xuě')).toBe(2);
    expect(match('李雪', '0210', 'zz')).toBe(Infinity);
  });
  it('places exact transliterations ahead of longer prefix hits', () => {
    expect(match('张雪', '', 'zx')).toBeLessThan(match('张小明', '', 'zx'));
    expect(match('张雪', '', '张雪')).toBeLessThan(match('张雪强', '', '张雪'));
  });
});
