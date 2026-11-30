import { describe, expect, it } from 'vitest';
import { characterPresets } from './character-catalog';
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

  it('gives every role its own illustrated prop and both genders a distinct silhouette', () => {
    const props = new Map<string, string>();
    const silhouettes = new Map<string, string>();
    for (const preset of characterPresets) {
      const options = { seed: 'same', look: { baseId: preset.id, accent: '#123456' } };
      const front = parsed(characterSvg(options));
      const prop = front.querySelector('.cm-prop')!.innerHTML;
      expect(prop).toContain('<path');
      const previous = props.get(preset.key);
      if (previous) expect(prop).toBe(previous);
      props.set(preset.key, prop);

      const sameRole = preset.kind + '-' + preset.key;
      const outline = silhouette(options);
      expect(outline).not.toBe(silhouettes.get(sameRole));
      silhouettes.set(sameRole, outline);
      const rearSvg = characterSvg({ ...options, view: 'back', pose: 'wave' });
      expect(rearSvg).toContain('#123456');
      const rear = parsed(rearSvg);
      expect(rear.querySelector('.cm-prop')!.innerHTML).toBe(prop);
      expect(rear.querySelector('.face')?.getAttribute('opacity')).toBe('0');
      expect(rear.querySelector(preset.kind === 'teacher' ? '.t-arm' : '.arm')?.getAttribute('opacity')).toBe('1');
      expect(rear.querySelector('.body')!.innerHTML).not.toBe(front.querySelector('.body')!.innerHTML);
    }
    expect(new Set(props.values()).size).toBe(props.size);
    expect(props.size).toBe(30);
  });

  it('uses the matching custom image and draws the chosen rear costume when only a front image exists', () => {
    const frontImage = 'data:image/webp;base64,UklGRiYAAABXRUJQVlA4IBoAAAAwAQCdASoCAAIAAIAOJaQAA3AA/v74CgAAAA==';
    const backImage = 'data:image/webp;base64,UklGRiYAAABXRUJQVlA4IBoAAAAwAQCdASoCAAIAAIAOJaQAA3AA/v7sIAAAAA==';
    const look = { baseId: 'committee-monitor-F', frontImage };
    expect(parsed(characterSvg({ seed: 'A', look })).querySelector('image')?.getAttribute('href')).toBe(frontImage);
    const back = parsed(characterSvg({ seed: 'A', view: 'back', look: { ...look, backImage } }));
    expect(back.querySelector('image')?.getAttribute('href')).toBe(backImage);
    const fallback = characterSvg({ seed: 'A', view: 'back', look });
    expect(fallback).toBe(characterSvg({ seed: 'A', view: 'back', look: { baseId: look.baseId } }));
    expect(parsed(fallback).querySelector('.cm-prop')).not.toBeNull();
    const unsafe = characterSvg({ seed: 'A', look: { ...look, frontImage: 'data:image/svg+xml,<svg onload="evil()"/>', accent: 'url(https://evil.invalid)' } });
    expect(unsafe).not.toMatch(/evil|<image/);
  });

  it('keeps roster text and untrusted accent values out of inline artwork', () => {
    const svg = characterSvg({ seed: '<b>roster</b>', accent: 'url(https://example.com/external.svg)' });
    expect(svg).not.toMatch(/roster|example\.com/);
    expect(characterSvg({ seed: 'Mika', accent: '#145678' })).toContain('#145678');
    expect(new Set((['idle', 'listening', 'working', 'done'] as const)
      .map(state => parsed(assistantSvg(24, state)).documentElement.innerHTML)).size).toBe(4);
  });
});
