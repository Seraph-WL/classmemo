import { pinyin } from 'pinyin-pro';

export function searchTerm(value: string) {
  return value.normalize('NFKC').toLowerCase().normalize('NFD').replace(/u:|u\u0308/g, 'v').replace(/[\u0300-\u036f\s'’\-]/g, '');
}

const phonetics = new Map<string, { full: string; initials: string }>();
export function namePinyin(name: string) {
  let keys = phonetics.get(name);
  if (!keys) {
    const syllables = pinyin(name, { type: 'array', surname: 'head', toneType: 'none' });
    keys = { full: searchTerm(syllables.join('')), initials: searchTerm(syllables.map(s => s[0] || '').join('')) };
    if (phonetics.size >= 8192) phonetics.clear();
    phonetics.set(name, keys);
  }
  return keys;
}

/** Input has already been normalized. Lower scores rank first. */
export function studentMatch(name: string, number: string, term: string): number {
  const literal = searchTerm(name);
  const no = searchTerm(number);
  if (!term || literal === term || no === term) return 0;
  if (literal.startsWith(term) || no.startsWith(term)) return 1;
  if (literal.includes(term) || no.includes(term)) return 4;
  if (!/^[a-z]+$/.test(term)) return Infinity;
  const { full, initials } = namePinyin(name);
  if (full === term || initials === term) return 2;
  if (full.startsWith(term) || initials.startsWith(term)) return 3;
  return full.includes(term) || initials.includes(term) ? 5 : Infinity;
}
