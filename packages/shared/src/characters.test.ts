import { describe, expect, it } from 'vitest';
import { assistantSvg, characterSvg, type CharacterOptions } from './characters';

function parsed(svg: string) {
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  expect(doc.querySelector('parsererror')).toBeNull();
  return doc;
}

// Compare the head artwork without the rear-view reflection or face visibility.
function silhouette(options: CharacterOptions) {
  const group = parsed(characterSvg(options)).querySelector('.head > g, .t-head > g')!;
  group.querySelector('.face, .face-f')!.remove();
  return group.innerHTML;
}

describe('ink-drop classroom artwork', () => {
  it('preserves each pupil silhouette when turning around or raising a hand', () => {
    const seeds = ['Lin', 'Yun', 'Sam', 'Noor', 'Idris', 'Mika'];
    const silhouettes = seeds.map(seed => silhouette({ seed }));
    expect(new Set(silhouettes).size).toBe(6);
    for (const [i, seed] of seeds.entries()) {
      expect(silhouette({ seed, view: 'back', pose: 'wave' })).toBe(silhouettes[i]);
    }
  });

  it('draws both teacher picker identities and keeps their classroom gesture targets', () => {
    expect(silhouette({ seed: 'teacher-F', role: 'teacher' }))
      .not.toBe(silhouette({ seed: 'teacher-M', role: 'teacher' }));
    for (const seed of ['teacher-F', 'teacher-M']) {
      const front = parsed(characterSvg({ seed, role: 'teacher', pose: 'wave' }));
      const back = parsed(characterSvg({ seed, role: 'teacher', view: 'back' }));
      expect(front.querySelector('.t-arm')?.getAttribute('opacity')).toBe('1');
      expect(front.querySelector('.t-pupil')).not.toBeNull();
      expect(front.querySelector('.cm-rest-arm')).toBeNull();
      expect(back.querySelector('.face')?.getAttribute('opacity')).toBe('0');
      expect(back.querySelector('.t-arm')?.getAttribute('opacity')).toBe('0');
    }
  });

  it('keeps roster text and untrusted accent values out of inline artwork', () => {
    const svg = characterSvg({ seed: '<b>roster</b>', accent: 'url(https://example.com/external.svg)' });
    expect(svg).not.toMatch(/roster|example\.com/);
    expect(characterSvg({ seed: 'Mika', accent: '#145678' })).toContain('#145678');
    expect(new Set((['idle', 'listening', 'working', 'done'] as const)
      .map(state => parsed(assistantSvg(24, state)).documentElement.innerHTML)).size).toBe(4);
  });
});
