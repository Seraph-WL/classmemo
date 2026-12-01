import { assistantSvg, characterFigure, readCustomCharacters, resolveCharacterLook, type CharacterPerson, type CharacterOptions } from '@classmemo/shared';
import icon from '../../../../assets/brand/icon.svg?raw';
import type { Upstream } from './runtime';

function portrait(options: CharacterOptions, size: number, bg?: string | false) {
  const dimension = Number.isFinite(size) && size > 0 ? size : 48;
  const color = typeof bg === 'string' && /^#(?:[a-f\d]{3}|[a-f\d]{6})$/i.test(bg) ? bg : '#f2efe9';
  let viewport = options.look ? (options.role === 'teacher' ? '-61 -51 122 140' : '-37 -31 74 79') : options.role === 'teacher' ? '-43 -40 86 86' : '-31 -29 62 62';
  // A compact profile shows the face and shoulders. Preserve the teacher's
  // chosen framing for uploaded artwork, whose subject can be anywhere.
  if (options.role === 'teacher' && dimension <= 32 && !options.look?.frontImage) viewport = '-46 -50 92 92';
  return `<svg class="ava" width="${dimension}" height="${dimension}" viewBox="${viewport}" aria-hidden="true">${bg === false ? '' : `<rect x="-90" y="-90" width="180" height="210" fill="${color}"/>`}${characterFigure(options)}</svg>`;
}

export function installBrand(upstream: Upstream): () => void {
  const undo: (() => void)[] = [];
  const replace = (object: Upstream | undefined, key: string, replacement: (...args: any[]) => string | void) => {
    if (!object || (object !== upstream.ART && typeof object[key] !== 'function')) return;
    const original = object[key];
    object[key] = replacement;
    undo.push(() => { if (original === undefined) delete object[key]; else object[key] = original; });
  };

  let rawLibrary: unknown;
  let library = readCustomCharacters(undefined);
  function currentLibrary() {
    const raw = upstream.S?.settings?.characterLibrary;
    if (raw !== rawLibrary) { rawLibrary = raw; library = readCustomCharacters(raw); }
    return library;
  }
  const student = (person: CharacterPerson): CharacterOptions => ({
    seed: String(person.id || person.name || 'student'), look: resolveCharacterLook(person, 'student', currentLibrary()),
  });
  const teacher = (person: CharacterPerson): CharacterOptions => {
    const profile = upstream.S?.settings?.teacher;
    const merged: CharacterPerson = { ...profile, ...person };
    // Explicit gender samples in the onboarding/profile controls preview automatic matching.
    if (!person.characterId && !person.subject && !('label' in person) && person !== profile) delete merged.characterId;
    return { seed: 'teacher-' + (merged.gender || 'F'), role: 'teacher', look: resolveCharacterLook(merged, 'teacher', currentLibrary()) };
  };
  replace(upstream.ART, 'studentFigure', (person: CharacterPerson) => characterFigure({ ...student(person), pose: 'seated', view: 'back' }));
  replace(upstream.ART, 'studentFront', (person: CharacterPerson) => characterFigure({ ...student(person), pose: 'seated' }));
  replace(upstream.ART, 'teacherBack', (person: CharacterPerson) => characterFigure({ ...teacher(person), view: 'back' }));
  replace(upstream.ART, 'teacherFigure', (person: CharacterPerson) => characterFigure(teacher(person)));
  replace(upstream.ART, 'avatar', (person: CharacterPerson, size: number, options?: { bg?: string | false }) => portrait(student(person), size, options?.bg));
  replace(upstream.ART, 'teacherAvatar', (person: CharacterPerson, size: number, bg?: string | false) => portrait(teacher(person), size, bg));
  // The room reacts to hover, teaching actions and selection. The upstream idle
  // timer otherwise invents raised hands, sleep and teacher gestures at random.
  replace(upstream, 'idleTick', () => {});
  replace(upstream, 'aiAvatar', (size: number) => assistantSvg(size));
  replace(upstream, 'brandMark', () => icon.replace('<svg ', '<svg class="brand-mark" aria-hidden="true" '));
  return () => { for (const restore of undo) restore(); };
}
