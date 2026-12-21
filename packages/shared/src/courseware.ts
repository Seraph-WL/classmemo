import { compileActivity } from './activity';
import type { CoursewareFormat } from './protocol';

export interface CoursewareSlide {
  id?: string;
  title: string;
  body: string;
  notes: string;
  /** Independent, opt-in public answer. Teacher notes are never a fallback. */
  revealText?: string;
  interactiveHtml?: string;
  figureIds?: string[];
  /** Local controller only. Never send these identifiers to a student window or export. */
  teacherFigureIds?: string[];
}
export interface CoursewareDocument {
  title: string;
  slides: CoursewareSlide[];
}
export function studentFigureIds(page: CoursewareSlide) {
  const privateIds = new Set(page.teacherFigureIds);
  return (page.figureIds || []).filter(id => !privateIds.has(id));
}

/** Project before IPC. Only the explicitly selected teacher edition receives
 * notes. Printable formats receive worked values instead of an empty iframe. */
export function coursewareEdition(page: CoursewareSlide, format: CoursewareFormat): CoursewareSlide {
  const figures = studentFigureIds(page);
  const live = format === 'html';
  const teacher = format === 'pptx';
  const handout = !live && page.interactiveHtml ? compileActivity(page.interactiveHtml).handout() : '';
  return {
    title: page.title, body: [page.body, handout].filter(Boolean).join('\n\n'),
    notes: teacher ? page.notes : '',
    ...(teacher && page.revealText ? { revealText: page.revealText } : {}),
    ...(live && page.interactiveHtml ? { interactiveHtml: page.interactiveHtml } : {}),
    ...(figures.length ? {figureIds:figures} : {}),
  };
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
      page.notes.length > 12000 ||
      (page.revealText !== undefined && (typeof page.revealText !== 'string' || page.revealText.length > 12000))
    )
      throw Error('幻灯片标题或正文过长。');
    if (page.interactiveHtml !== undefined) compileActivity(page.interactiveHtml);
    if (
      page.figureIds !== undefined &&
      (!Array.isArray(page.figureIds) ||
        page.figureIds.length > 4 ||
        !page.figureIds.every((id) => typeof id === 'string' && /^[\w-]{1,100}$/.test(id)))
    )
      throw Error('题图引用无效。');
    if (page.teacherFigureIds !== undefined && (
      !Array.isArray(page.teacherFigureIds) || page.teacherFigureIds.length > 64 ||
      !page.teacherFigureIds.every(id => typeof id === 'string' && /^[\w-]{1,100}$/.test(id) && !page.figureIds?.includes(id))
    )) throw Error('解析图无效，或与学生题图重复。');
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
