export type CharacterKind = 'teacher' | 'representative' | 'committee';
export type CharacterGender = 'F' | 'M';
export interface CharacterPreset {
  id: string;
  kind: CharacterKind;
  gender: CharacterGender;
  key: string;
  roleName: string;
  label: string;
  color: string;
}
export interface CharacterLook {
  baseId: string;
  accent?: string;
  frontImage?: string;
  backImage?: string;
}
export interface CustomCharacter extends CharacterLook {
  id: string;
  name: string;
  accent: string;
}
export interface CharacterPerson {
  id?: string;
  name?: string;
  subject?: string;
  role?: string;
  gender?: string;
  characterId?: string;
}

type Design = [key: string, name: string, color: string, ...aliases: string[]];
const subjects: Design[] = [
  ['chinese', '语文', '#9c4a3f', '国语'], ['math', '数学', '#407c86'],
  ['english', '英语', '#ae6541', '英文'], ['physics', '物理', '#486f90'],
  ['chemistry', '化学', '#89709b'], ['biology', '生物', '#5c8059', '生物学'],
  ['history', '历史', '#9c7047'], ['geography', '地理', '#55857a'],
  ['civics', '道德与法治', '#995c60', '道法', '道德法治', '思品'],
  ['politics', '思想政治', '#965642', '政治', '思政'],
  ['science', '科学', '#508380'], ['sport', '体育与健康', '#827e45', '体育'],
  ['music', '音乐', '#8c6988'], ['art', '美术', '#ac6554'],
  ['computing', '信息科技', '#537faa', '信息技术', '信息', '计算机'],
  ['labor', '劳动', '#9b784b', '劳动教育'], ['technology', '通用技术', '#717c82'],
  ['practice', '综合实践活动', '#678864', '综合实践'],
];
const officers: Design[] = [
  ['monitor', '班长', '#8a5550'], ['deputy', '副班长', '#8e774a'],
  ['study', '学习委员', '#4c7987', '学习委'], ['discipline', '纪律委员', '#506d86', '纪律委'],
  ['athletics', '体育委员', '#758345', '体委'], ['culture', '文艺委员', '#966f8f', '文娱委员', '文艺委'],
  ['service', '劳动委员', '#9a7049', '卫生委员', '劳动委'], ['publicity', '宣传委员', '#b26c4a', '宣传委'],
  ['wellbeing', '心理委员', '#5a887c', '心理健康委员'], ['group', '小组长', '#8e8154', '组长'],
  ['life', '生活委员', '#9c7259', '生活委'], ['league', '团支书', '#984b47', '团支部书记', '团支部委员'],
];

export const characterSubjects = subjects.map(([, name]) => name);
export const characterDuties = [...officers.map(([, name]) => name), ...characterSubjects.map(name => name + '课代表')];
export const characterPresets: readonly CharacterPreset[] = (['teacher', 'representative', 'committee'] as const).flatMap(kind =>
  (kind === 'committee' ? officers : subjects).flatMap(([key, name, color]) => {
    const roleName = kind === 'teacher' ? name + '老师' : kind === 'representative' ? name + '课代表' : name;
    return (['F', 'M'] as const).map(gender => ({
      kind, key, gender, color, roleName, id: [kind, key, gender].join('-'),
      label: roleName + ' · ' + (gender === 'F' ? '女' : '男'),
    }));
  }),
);
const byId = new Map(characterPresets.map(preset => [preset.id, preset]));
export const characterPreset = (id: unknown) => typeof id === 'string' ? byId.get(id) : undefined;
const normalized = (text?: string) => typeof text === 'string' ? text.normalize('NFKC').replace(/\s/g, '') : '';
function nameIndex(designs: Design[]) {
  return new Map(designs.flatMap(([key, name, , ...aliases]) => [name, ...aliases].map(label => [label, key] as const)));
}
const subjectKeys = nameIndex(subjects);
const officerKeys = nameIndex(officers);
export const maxCharacterImageBytes = 32768;
export const maxCustomCharacters = 160;
export const maxCharacterNameLength = 40;
const webpPrefix = 'data:image/webp;base64,';
const isColor = (value: unknown): value is string => typeof value === 'string' && /^#[\da-f]{6}$/i.test(value);

// Input art is flattened into a bounded still bitmap by the desktop importer.
// Validate again at the SVG and public-window boundaries, including restored JSON.
export function safeCharacterImage(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.startsWith(webpPrefix) ||
      value.length > webpPrefix.length + 4 * Math.ceil(maxCharacterImageBytes / 3)) return;
  const encoded = value.slice(webpPrefix.length);
  if (encoded.length < 40 || encoded.length % 4 !== 0 || !/^[a-zA-Z0-9+/]+={0,2}$/.test(encoded)) return;
  const bytes = encoded.length / 4 * 3 - (encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0);
  const head = atob(encoded.slice(0, 44));
  const little = (offset: number, length: number) => {
    let result = 0;
    for (let i = 0; i < length; i++) result += head.charCodeAt(offset + i) * 256 ** i;
    return result;
  };
  if (head.slice(0, 4) !== 'RIFF' || little(4, 4) + 8 !== bytes ||
      bytes > maxCharacterImageBytes || head.slice(8, 12) !== 'WEBP') return;
  let width: number, height: number;
  switch (head.slice(12, 16)) {
    case 'VP8 ':
      if (head.slice(23, 26) !== '\x9d\x01\x2a') return;
      width = little(26, 2) & 0x3fff; height = little(28, 2) & 0x3fff;
      break;
    case 'VP8L':
      if (head.charCodeAt(20) !== 0x2f) return;
      width = 1 + (little(21, 2) & 0x3fff); height = 1 + ((little(22, 3) >>> 6) & 0x3fff);
      break;
    case 'VP8X':
      if (head.charCodeAt(20) & 2) return;
      width = 1 + little(24, 3); height = 1 + little(27, 3);
      break;
    default: return;
  }
  if (width >= 1 && height >= 1 && width <= 192 && height <= 192) return value;
}

export function sanitizeCharacterLook(value: unknown): CharacterLook | undefined {
  if (!value || typeof value !== 'object') return;
  const raw = value as Partial<CharacterLook>;
  const preset = characterPreset(raw.baseId);
  if (!preset) return;
  const frontImage = safeCharacterImage(raw.frontImage), backImage = safeCharacterImage(raw.backImage);
  return { baseId: preset.id, ...(isColor(raw.accent) && { accent: raw.accent }), ...(frontImage && { frontImage }), ...(backImage && { backImage }) };
}

export function readCustomCharacters(value: unknown): CustomCharacter[] {
  if (!Array.isArray(value)) return [];
  const characters: CustomCharacter[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    if (!raw || typeof raw.id !== 'string' || !/^custom-[\w-]{1,80}$/.test(raw.id) || seen.has(raw.id) || typeof raw.name !== 'string') continue;
    const name = raw.name.trim().slice(0, maxCharacterNameLength);
    const look = sanitizeCharacterLook(raw);
    if (!name || !look) continue;
    characters.push({ ...look, id: raw.id, name, accent: look.accent ?? characterPreset(look.baseId)!.color });
    seen.add(raw.id);
    if (characters.length >= maxCustomCharacters) break;
  }
  return characters;
}

function autoPreset(person: CharacterPerson, kind: 'teacher' | 'student') {
  // Records without gender still get a stable visual variant; the roster stays as entered.
  const gender = normalized(person.gender);
  const seed = String(person.id || person.name || '');
  const variant = gender === 'F' || gender === '女' ? 'F' : gender === 'M' || gender === '男' ? 'M'
    : (seed.codePointAt(seed.length - 1) ?? 0) % 2 ? 'M' : 'F';
  if (kind === 'teacher') {
    return characterPreset('teacher-' + subjectKeys.get(normalized(person.subject).replace(/(?:老师|教师)$/, '')) + '-' + variant);
  }
  for (const title of normalized(person.role).split(/[,，、;；/兼+]+/)) {
    const office = officerKeys.get(title);
    if (office) return characterPreset('committee-' + office + '-' + variant);
    const subject = /^(.*?)科?课?代表$/.exec(title);
    if (subject) {
      const key = subjectKeys.get(subject[1]);
      if (key) return characterPreset('representative-' + key + '-' + variant);
    }
  }
}

export function resolveCharacterLook(person: CharacterPerson, kind: 'teacher' | 'student', library: readonly CustomCharacter[] = []): CharacterLook | undefined {
  const custom = typeof person.characterId === 'string' && person.characterId.startsWith('custom-') ? library.find(row => row.id === person.characterId) : undefined;
  const manual = characterPreset(custom?.baseId ?? person.characterId);
  if (manual && (manual.kind === 'teacher') === (kind === 'teacher')) {
    if (custom) {
      const { baseId, accent, frontImage, backImage } = custom;
      return { baseId, accent, ...(frontImage && { frontImage }), ...(backImage && { backImage }) };
    }
    return { baseId: manual.id };
  }
  const automatic = autoPreset(person, kind);
  if (automatic) return { baseId: automatic.id };
}
