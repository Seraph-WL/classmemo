export interface CoursewareSlide {
  title: string;
  body: string;
  notes: string;
  figureIds?: string[];
}
export interface CoursewareDocument {
  title: string;
  slides: CoursewareSlide[];
}
export function validateDeck(deck: CoursewareDocument, maxSlides = 100) {
  if (
    !deck ||
    typeof deck.title !== 'string' ||
    !deck.title.trim() ||
    deck.title.length > 120 ||
    !Array.isArray(deck.slides) ||
    !deck.slides.length ||
    deck.slides.length > maxSlides
  )
    throw Error(`请填写课件标题，页数应为 1–${maxSlides} 页。`);
  for (const page of deck.slides) {
    if (
      !page ||
      typeof page.title !== 'string' ||
      page.title.length > 120 ||
      typeof page.body !== 'string' ||
      page.body.length > 12000 ||
      typeof page.notes !== 'string' ||
      page.notes.length > 12000
    )
      throw Error('幻灯片标题或正文过长。');
    if (
      page.figureIds !== undefined &&
      (!Array.isArray(page.figureIds) ||
        page.figureIds.length > 4 ||
        !page.figureIds.every((id) => typeof id === 'string' && /^[\w-]{1,100}$/.test(id)))
    )
      throw Error('题图引用无效。');
  }
}
export function splitMath(text: string) {
  const parts: { text: string; math?: boolean; display?: boolean }[] = [];
  const pattern = /\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|(?<!\\)\$[^\n$]+?\$/g;
  let cursor = 0;
  for (const match of text.matchAll(pattern)) {
    const start = match.index!,
      token = match[0];
    if (start > cursor) parts.push({ text: text.slice(cursor, start) });
    const display = token.startsWith('$$') || token.startsWith('\\[');
    const trim = token.startsWith('$') && !display ? 1 : 2;
    parts.push({ text: token.slice(trim, -trim), math: true, display });
    cursor = start + token.length;
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor) });
  return parts;
}
export interface DesktopUpdate {
  current: string;
  phase:
    | 'idle'
    | 'checking'
    | 'current'
    | 'available'
    | 'downloading'
    | 'verifying'
    | 'ready'
    | 'installing'
    | 'error'
    | 'unpublished'
    | 'unsupported';
  version?: string;
  percent?: number;
  preview?: boolean;
  lastCheckAt?: number;
  detail?: string;
}
export type UpdateAction = 'status' | 'check' | 'download' | 'install';
