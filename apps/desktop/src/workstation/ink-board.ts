import type { InkBoard } from './ink-class-actions';
import './ink-board.css';

interface Lesson { t: string; st?: string; mine?: boolean }
interface DailyBoard {
  leftTitle?: string; leftLines?: string[]; leftItems?: Lesson[]; leftProg?: string; leftAct?: string;
  rightTitle?: string; rightLines?: string[]; rightAct?: string;
  screenTop?: string; screenBottom?: string; countText?: string; countLabel?: string; days?: number | string | null; unit?: string;
}
export interface InkBoardSceneData {
  board?: DailyBoard;
  publicRoom?: boolean;
  publicTitle?: string;
  chalkboard?: InkBoard;
}
type Layout = { W: number; FRONT: number; flip: boolean };
const esc = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const advances = (c: string) => /^[\x20-\x7E]$/.test(c) ? .58 : 1;

function lines(text: string, columns: number, count: number): string[] {
  const rows: string[] = [];
  let line = '', used = 0;
  for (const c of text) {
    if (c === '\n' || (used + advances(c) > columns && line.length)) {
      rows.push(line);
      if (rows.length === count) {
        const last = Array.from(line);
        last.pop();
        rows[count - 1] = last.join('') + '…';
        return rows;
      }
      line = ''; used = 0;
      if (c === '\n') continue;
    }
    line += c; used += advances(c);
  }
  if (line || !rows.length) rows.push(line);
  return rows;
}

function write(text: string, x: number, y: number, width: number, size: number, count: number, attrs = '') {
  const rows = lines(text, Math.max(2, width / size), count);
  return '<text x="' + x + '" y="' + y + '" font-size="' + size + '" ' + attrs + '>' +
    rows.map((row, i) => '<tspan x="' + x + '" dy="' + (i ? size * 1.27 : 0) + '">' + esc(row) + '</tspan>').join('') + '</text>';
}

function lessonPanel(heading: string, items: Lesson[], width: number, progress = '') {
  const size = Math.min(14, width / 8), textSize = Math.min(12.8, width / 7.4);
  let markup = '<title>' + esc([heading, ...items.map(item => item.t), progress].filter(Boolean).join('\n')) + '</title>';
  markup += write(heading, 9, 21, width - 17, size, 1, 'font-weight="700" fill="#fff2cb"');
  markup += '<path d="M9 27q' + (width / 5) + ' .8 ' + (width / 2.1) + ' -.7" fill="none" stroke="#b7c5a6" stroke-width="1.15"/>';
  const columns = width >= 118 && items.length > 4 ? 2 : 1;
  const cellWidth = (width - 17) / columns;
  for (const [i, item] of items.slice(0, columns * 4).entries()) {
    const x = 9 + Math.floor(i / 4) * cellWidth;
    const color = item.st === 'now' ? '#ffe0a0' : item.st === 'past' ? '#bfcdc1' : item.mine ? '#d6e7e4' : '#f2f2dd';
    const suffix = i === columns * 4 - 1 && items.length > columns * 4 ? '…' : '';
    markup += write(item.t + suffix, x, 41 + (i % 4) * 12.5, cellWidth - 2, Math.min(textSize, columns === 2 ? 11.7 : 12.8), 1, 'fill="' + color + '"');
  }
  return markup;
}

function chalkText(text: string, width: number) {
  if (!text) return '';
  const size = Math.min(17, width / 6.2), rows = lines(text, (width - 20) / size, 3);
  return '<title>' + esc(text) + '</title>' + write(text, width / 2, 48 - (rows.length - 1) * size * .57,
    width - 20, size, 3, 'text-anchor="middle" fill="#f5f2dc" font-weight="600"');
}

function screen(width: number, daily: DailyBoard, custom: InkBoard | undefined, isPublic: boolean, topic: string) {
  const cx = width / 2;
  let content: string;
  if (custom || isPublic) {
    const phrase = custom ? (isPublic && !custom.open ? '' : custom.screen) : topic;
    const size = Math.min(17, width / 8);
    const rows = lines(phrase, (width - 18) / size, 3);
    content = '<title>' + esc(phrase) + '</title>' +
      write(phrase, cx, 51 - (rows.length - 1) * size * .54, width - 18, size, 3, 'class="scr-top" text-anchor="middle" font-weight="600"');
  } else {
    const top = daily.screenTop || '', bottom = daily.screenBottom || '';
    const label = daily.countText ?? (daily.countLabel ? '距' + daily.countLabel : '');
    const fs = Math.min(12.5, width / 10);
    content = '<title>' + esc([top, label, daily.days, daily.unit, bottom].filter(v => v != null).join(' ')) + '</title>' +
      write(top, cx, 18, width - 13, fs, 1, 'class="scr-top" text-anchor="middle" font-weight="600"') +
      write(bottom, cx, 77, width - 13, Math.min(11.1, fs), 1, 'text-anchor="middle"');
    if (daily.days != null) {
      content += write(label, cx, 35, width - 14, 10.2, 1, 'text-anchor="middle"') +
        '<text class="scr-num" x="' + cx + '" y="60" text-anchor="middle" font-size="25" font-weight="670">' + esc(String(daily.days)) + '</text>';
      if (daily.unit?.trim()) content += write(daily.unit, cx + Math.min(width * .26, String(daily.days).length * 7.5 + 4), 59, width * .22, 10.5, 1);
    }
  }
  return '<g fill="#244440" font-family="system-ui,sans-serif">' +
    '<rect width="' + width + '" height="83" rx="3" fill="#1c282a" stroke="#87908a"/>' +
    '<rect x="4" y="4" width="' + (width - 8) + '" height="75" rx="2" fill="url(#ink-board-glass)"/>' + content + '</g>';
}

function tag(key: string, label: string, x: number, glyph: string) {
  const width = glyph ? 71 : 52;
  return '<g class="cm-board-shortcut" transform="translate(' + x + ' 103)" role="button" tabindex="0" data-sact="' + key + '" aria-label="' + label + '">' +
    '<title>' + label + '</title><rect x="-1" y="-2" width="' + (width + 2) + '" height="21" rx="4" fill="transparent"/>' +
    '<rect width="' + width + '" height="16" rx="4" fill="#f7f3e8" stroke="#939b8e" stroke-width=".9"/>' + glyph +
    '<text x="' + (glyph ? 43 : width / 2) + '" y="11.6" text-anchor="middle" font-size="10.4" font-weight="600" fill="#47564c">' + label + '</text></g>';
}

const finishes = `<defs>
  <linearGradient id="ink-board-slate" x2=".8" y2="1"><stop stop-color="#475e52"/><stop offset=".61" stop-color="#3e554a"/><stop offset="1" stop-color="#394e44"/></linearGradient>
  <linearGradient id="ink-board-fixed" x2=".14" y2="1"><stop stop-color="#405649"/><stop offset="1" stop-color="#354a40"/></linearGradient>
  <linearGradient id="ink-board-rim" x2="0" y2="1"><stop stop-color="#e1e2d7"/><stop offset=".25" stop-color="#8d9d97"/><stop offset=".7" stop-color="#c4cdc3"/><stop offset="1" stop-color="#8c9892"/></linearGradient>
  <linearGradient id="ink-board-glass" x2="1" y2="1"><stop stop-color="#eaf2ed"/><stop offset="1" stop-color="#cad9d4"/></linearGradient>
</defs>`;

export function inkBoard(L: Layout, data: InkBoardSceneData): string {
  const w = Math.round(Math.min(900, L.W * .62)), cw = w - 12, pw = Math.round(cw * .275), move = cw / 2 - pw;
  const isPublic = !!data.publicRoom, board = data.chalkboard, open = !!board?.open;
  const custom = board && (board.left || board.right || board.screen) ? board : undefined;
  const daily = isPublic ? {} : data.board ?? {};
  const topic = data.publicTitle || '';
  const title = open ? '合上黑板' : '拉开黑板';
  const left = custom ? chalkText(custom.left, pw) : isPublic ? '' :
    lessonPanel(daily.leftTitle || '今日课程', daily.leftItems ?? (daily.leftLines ?? []).map(t => ({t})), pw, daily.leftProg);
  const right = custom ? chalkText(custom.right, pw) : isPublic ? '' :
    lessonPanel(daily.rightTitle || '今日事项', (daily.rightLines ?? []).map(t => ({t})), pw);
  function panel(side: 'left' | 'right', text: string) {
    const x = side === 'left' ? move : cw / 2;
    const handle = side === 'left' ? pw - 4.5 : 4.5;
    return '<g class="cm-panel-' + side + '"><g transform="translate(' + x + ' 0)">' +
      '<rect width="' + pw + '" height="86" fill="url(#ink-board-slate)" stroke="#a9b2a9" stroke-width="1.8"/>' +
      '<path d="M1.5 1.6h' + (pw - 3) + 'M1.5 84.5h' + (pw - 3) + '" fill="none" stroke="#d0d5c8" stroke-opacity=".5" stroke-width=".8"/>' +
      '<rect x="' + (handle - 1.5) + '" y="35" width="3" height="17" rx="1.5" fill="#aeb8ac" stroke="#273e35" stroke-width=".7"/>' +
      text + '</g></g>';
  }
  const toggle = isPublic ? '' : ' role="button" tabindex="0" data-sact="cm-board-toggle" aria-label="' + title + '" aria-pressed="' + open + '"';
  const chalk = '<g stroke-linecap="round"><path d="m13 95 10 .1m3.5-.3 5.9-.2" stroke="#fff9e1" stroke-width="2.8"/>' +
    '<path d="m37 95 7.7-.7" stroke="#e7c58c" stroke-width="2.8"/><rect x="' + (w - 44) + '" y="89.5" width="21" height="5.4" rx="1.6" fill="#9c8571" stroke="#6b635a"/>' +
    '<path d="M' + (w - 43) + ' 94h19" stroke="#59655d" stroke-width="2"/></g>';
  const editPen = '<path d="m8.4 11.8.8-3.2 5.3-5.3 2.3 2.3-5.3 5.3Zm.8-3.2 2.3 2.3" fill="none" stroke="#55665a" stroke-width="1.1"/>';
  let controls = '';
  if (!isPublic) {
    if (daily.leftAct === 'ctt-open') controls += tag('ctt-open', '班级课表', 3, '');
    if (daily.rightAct === 'duty-open') controls += tag('duty-open', '值日安排', 60, '');
    controls += tag('cm-board-edit', '编辑板书', w - 71, editPen);
  }
  return finishes + '<g class="cm-board-assembly" transform="translate(' + (L.W-w)/2 + ' ' + (L.FRONT - 173) + ')">' +
    '<g class="cm-ink-board"' + toggle + ' style="--cm-board-progress:' + Number(open) + ';--cm-board-travel:' + move + 'px">' +
    (isPublic ? '' : '<title>轻点黑板或拖动中缝，展开或合上智慧屏</title>') +
    '<rect x="1.8" y="4" width="' + w + '" height="94" rx="4" fill="#6d776a" opacity=".2"/>' +
    '<rect width="' + w + '" height="95" rx="3.3" fill="url(#ink-board-rim)" stroke="#6e7d73" stroke-width="1.6"/>' +
    '<g transform="translate(6 4.5)" font-family="Kaiti SC,STKaiti,KaiTi,serif">' +
    '<rect width="' + cw + '" height="86" fill="url(#ink-board-fixed)" stroke="#53665c"/>' +
    '<path d="M11 77q20-1.5 35-.5m-26 2.6 13 .3M' + (cw-44) + ' 73q12 1.6 29 .1" fill="none" stroke="#ced1b8" opacity=".13" stroke-linecap="round"/>' +
    '<g transform="translate(' + pw + ' 1.5)">' + screen(cw-2*pw, daily, custom, isPublic, topic) + '</g>' +
    panel('left', left) + panel('right', right) +
    (isPublic && !custom ? '<g class="cm-board-closed-topic">' + write(topic, cw/2, 47, cw*.53, 17, 2,
      'text-anchor="middle" fill="#f4f2db" font-weight="600"') + '</g>' : '') +
    '</g><path d="M2 2h' + (w-4) + 'M1 92h' + (w-2) + '" fill="none" stroke="#edf0df" stroke-width="1.2"/>' +
    '<rect x="-2" y="95" width="' + (w+4) + '" height="4" rx="1.8" fill="#a7b2a9" stroke="#76857b" stroke-width=".9"/>' + chalk +
    (!isPublic ? '<g class="cm-board-toggle-sign" transform="translate(' + w/2 + ' 107)"><rect x="-35" y="-5" width="70" height="16" rx="4" fill="#e6eade" stroke="#9da995" stroke-width=".9"/>' +
      '<text class="cm-when-closed" y="6.4" text-anchor="middle" font-size="10.4" fill="#46584c">‹ 拉开黑板 ›</text>' +
      '<text class="cm-when-open" y="6.4" text-anchor="middle" font-size="10.4" fill="#46584c">› 合上黑板 ‹</text></g>' : '') +
    '</g>' + controls + '</g>';
}
