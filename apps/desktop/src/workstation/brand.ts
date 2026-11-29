import { assistantSvg, characterFigure, type CharacterOptions } from '@classmemo/shared';
import icon from '../../../../assets/brand/icon.svg?raw';
import type { Upstream } from './runtime';

type Person = { id?: string; name?: string; gender?: string };
const student = (person: Person): CharacterOptions => ({ seed: String(person.id || person.name || 'student') });
// The teacher selection passes only gender in the classroom scene and the onboarding picker.
const teacher = (person: Person): CharacterOptions => ({ seed: 'teacher-' + (person.gender || 'F'), role: 'teacher' });

function portrait(options: CharacterOptions, size: number, bg?: string | false) {
  const dimension = Number.isFinite(size) && size > 0 ? size : 48;
  const color = typeof bg === 'string' && /^#(?:[a-f\d]{3}|[a-f\d]{6})$/i.test(bg) ? bg : '#f2efe9';
  const viewport = options.role === 'teacher' ? '-43 -40 86 86' : '-31 -29 62 62';
  return `<svg class="ava" width="${dimension}" height="${dimension}" viewBox="${viewport}" aria-hidden="true">${bg === false ? '' : `<rect x="-50" y="-50" width="110" height="120" fill="${color}"/>`}${characterFigure(options)}</svg>`;
}

export function installBrand(upstream: Upstream): () => void {
  const undo: (() => void)[] = [];
  const replace = (object: Upstream | undefined, key: string, replacement: (...args: any[]) => string | void) => {
    if (!object || typeof object[key] !== 'function') return;
    const original = object[key];
    object[key] = replacement;
    undo.push(() => { object[key] = original; });
  };

  replace(upstream.ART, 'studentFigure', (person: Person) => characterFigure({ ...student(person), view: 'back' }));
  replace(upstream.ART, 'studentFront', (person: Person) => characterFigure(student(person)));
  replace(upstream.ART, 'teacherBack', (person: Person) => characterFigure({ ...teacher(person), view: 'back' }));
  replace(upstream.ART, 'teacherFigure', (person: Person) => characterFigure(teacher(person)));
  replace(upstream.ART, 'avatar', (person: Person, size: number, options?: { bg?: string | false }) => portrait(student(person), size, options?.bg));
  replace(upstream.ART, 'teacherAvatar', (person: Person, size: number, bg?: string | false) => portrait(teacher(person), size, bg));
  // The room reacts to hover, teaching actions and selection. The upstream idle
  // timer otherwise invents raised hands, sleep and teacher gestures at random.
  replace(upstream, 'idleTick', () => {});
  replace(upstream, 'aiAvatar', (size: number) => assistantSvg(size));
  replace(upstream, 'brandMark', () => icon.replace('<svg ', '<svg class="brand-mark" aria-hidden="true" '));
  return () => { for (const restore of undo) restore(); };
}
