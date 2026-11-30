import { expect, it } from 'vitest';
import { characterPresets, characterSubjects, readCustomCharacters, resolveCharacterLook, sanitizeCharacterLook } from './character-catalog';

it('matches each subject from onboarding and each class office, in either gender', () => {
  expect(characterSubjects).toHaveLength(18);
  expect(characterPresets).toHaveLength(96);
  for (const preset of characterPresets) {
    const person = { subject: preset.roleName.replace(/老师$/, ''), role: preset.roleName, gender: preset.gender };
    expect(resolveCharacterLook(person, preset.kind === 'teacher' ? 'teacher' : 'student')).toEqual({ baseId: preset.id });
  }
  expect(resolveCharacterLook({ role: '体委', gender: '女' }, 'student')?.baseId).toBe('committee-athletics-F');
  expect(resolveCharacterLook({ role: '信息技术课代表', gender: '男' }, 'student')?.baseId).toBe('representative-computing-M');
});

it('falls back on deleted, malformed or wrong-type assignments and keeps unrecognized roles ordinary', () => {
  const profile = { role: '副班长', gender: 'F' };
  for (const value of ['custom-removed', 'teacher-english-M', {}, 9]) {
    expect(resolveCharacterLook({ ...profile, characterId: value as string }, 'student')?.baseId).toBe('committee-deputy-F');
  }
  expect(resolveCharacterLook({ role: '课代表' }, 'student')).toBeUndefined();
  const library = readCustomCharacters([{ id: 'custom-a', name: ' 天文社 ', baseId: 'committee-study-M', accent: '#888833', frontImage: 'file:///photo.webp' }]);
  expect(library).toHaveLength(1);
  expect(resolveCharacterLook({ ...profile, characterId: 'custom-a' }, 'student', library)).toEqual({ baseId: 'committee-study-M', accent: '#888833' });
  expect(sanitizeCharacterLook({ baseId: 'teacher-math-F', name: '私有', accent: 'url(evil)', backImage: 'https://test' })).toEqual({ baseId: 'teacher-math-F' });
});
