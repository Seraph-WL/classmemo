import { writingWall } from './ink-layout';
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

function hint(label: string, x: number, y: number) {
  const width = Array.from(label).length * 12 + 12;
  return `<g class="cm-fixture-hint" aria-hidden="true" transform="translate(${x} ${y})">
    <rect x="${-width/2}" y="-12" width="${width}" height="18" rx="3" fill="#30463d"/>
    <text text-anchor="middle" y="1" font-family="system-ui,sans-serif" font-size="11" fill="#fffbe9">${esc(label)}</text></g>`;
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

function paperSheet(action: string, label: string, values: string[], width: number, x: number, y: number) {
  const timetable = action === 'ctt-open', ink = timetable ? '#4c7775' : '#905d46';
  const rows = values.slice(0, 2);
  return `<g class="cm-board-shortcut cm-wall-fixture" role="button" tabindex="0" data-sact="${action}" aria-label="${label}" transform="translate(${x} ${y})">
    <title>${esc([label,...values].join(' · '))}</title>
    <rect x="1.4" y="2" width="${width}" height="72" fill="#ad9c86" opacity=".32"/><rect width="${width}" height="72" fill="#fff9e9" stroke="#b5aa96"/>
    <rect x="${width/2-9}" y="-2.5" width="18" height="5" fill="#cab98f" opacity=".85"/>
    ${write(label,8,21,width-16,17,1,'font-weight="700" fill="'+ink+'"')}
    <path d="M7 27h${width-14}m0 19H7m0 19h${width-14}" stroke="#c2c3b0" fill="none"/>
    ${rows.map((row,i) => write(row,8,41+i*19,width-16,13.5,1,'fill="#514e46"')).join('')}
    ${hint('打开'+label,width/2,-8)}</g>`;
}

const finishes = `<defs>
  <linearGradient id="ink-board-slate" x2=".8" y2="1"><stop stop-color="#475e52"/><stop offset=".61" stop-color="#3e554a"/><stop offset="1" stop-color="#394e44"/></linearGradient>
  <linearGradient id="ink-board-fixed" x2=".14" y2="1"><stop stop-color="#405649"/><stop offset="1" stop-color="#354a40"/></linearGradient>
  <linearGradient id="ink-board-rim" x2="0" y2="1"><stop stop-color="#e1e2d7"/><stop offset=".25" stop-color="#8d9d97"/><stop offset=".7" stop-color="#c4cdc3"/><stop offset="1" stop-color="#8c9892"/></linearGradient>
  <linearGradient id="ink-board-glass" x2="1" y2="1"><stop stop-color="#eaf2ed"/><stop offset="1" stop-color="#cad9d4"/></linearGradient>
</defs>`;

export function inkBoard(L: Layout, data: InkBoardSceneData): string {
  // Leave real wall space for the door and timetable even in a one-desk room.
  const wallSpan = writingWall(L.W).board;
  const scale = Math.min(1.42, 1.23 + wallSpan / 3000);
  const w = wallSpan / scale, cw = w - 12, pw = cw / 4, move = pw;
  const isPublic = !!data.publicRoom, board = data.chalkboard, open = !!board?.open;
  const custom = board && (board.left || board.right || board.screen) ? board : undefined;
  const daily = isPublic ? {} : data.board ?? {};
  const topic = data.publicTitle || '';
  const title = open ? '合上黑板' : '拉开黑板';
  const left = isPublic ? '' : lessonPanel(daily.leftTitle || '今日课程', daily.leftItems ?? (daily.leftLines ?? []).map(t => ({t})), pw, daily.leftProg);
  const right = isPublic ? '' : lessonPanel(daily.rightTitle || '今日事项', (daily.rightLines ?? []).map(t => ({t})), pw);
  const toggle = isPublic ? '' : ` role="button" tabindex="0" aria-label="${title}" aria-pressed="${open}"`;
  function panel(side: 'left' | 'right') {
    const x = side === 'left' ? move : cw / 2;
    const handle = side === 'left' ? pw - 5 : 5;
    const action = isPublic ? '' : ` class="cm-write-surface" data-sact="cm-write-${side}" tabindex="0" role="button" aria-label="编辑${side === 'left' ? '左' : '右'}扇板书"`;
    return `<g class="cm-panel-${side}"><g transform="translate(${x} 0)">
      <g${action}><rect width="${pw}" height="86" fill="url(#ink-board-slate)" stroke="#a9b2a9" stroke-width="1.8"/>
      <path d="M2 2h${pw-4}M2 84h${pw-4}" stroke="#c4cec2" opacity=".55"/>
      ${chalkText(board?.[side] || '',pw)}${isPublic ? '' : hint('编辑板书',pw/2,20)}</g>
      <g class="cm-board-handle"${toggle}${isPublic ? '' : ` data-sact="${side === 'left' ? 'cm-board-toggle' : 'cm-board-toggle-right'}"`}><title>${title}</title><rect x="${handle-7}" width="14" height="86" fill="transparent"/>
      <rect x="${handle-2}" y="30" width="4" height="26" rx="2" fill="#b9c5b8" stroke="#2c4236" stroke-width="1.2"/>${isPublic ? '' : hint('拖动或轻点把手',side === 'left' ? handle-39 : handle+39,23)}</g>
      </g></g>`;
  }
  const chalk = '<g stroke-linecap="round"><path d="m13 95 10 .1m3.5-.3 5.9-.2" stroke="#fff9e1" stroke-width="2.8"/>' +
    '<path d="m37 95 7.7-.7" stroke="#e7c58c" stroke-width="2.8"/><rect x="' + (w - 44) + '" y="89.5" width="21" height="5.4" rx="1.6" fill="#9c8571" stroke="#6b635a"/>' +
    '<path d="M' + (w - 43) + ' 94h19" stroke="#59655d" stroke-width="2"/></g>';
  let controls = '', chalkAction = '';
  if (!isPublic) {
    const margin = (L.W-wallSpan)/2;
    const paperWidth = Math.min(183,margin-38), px = wallSpan + (margin-paperWidth-20)/2;
    if (daily.leftAct === 'ctt-open') controls += paperSheet('ctt-open','班级课表',
      daily.leftItems?.map(item=>item.t) ?? daily.leftLines ?? [],paperWidth,px,-11);
    if (daily.rightAct === 'duty-open') controls += paperSheet('duty-open','值日安排',
      (daily.rightLines ?? []).slice(0,1),paperWidth,px,70);
    chalkAction = `<g class="cm-wall-fixture" data-sact="cm-board-edit" tabindex="0" role="button" aria-label="编辑板书" transform="translate(7 87)">
      <title>拿起粉笔，编辑板书</title><rect x="-5" y="-3" width="47" height="18" fill="transparent"/>
      <path d="m6 7 12-.1m4 .2 7-.4" stroke="#fffbe6" stroke-width="3.8" stroke-linecap="round"/>
      <path d="m31 7 10-1" stroke="#f3c88a" stroke-width="3.8" stroke-linecap="round"/>${hint('编辑板书',23,20)}</g>`;
  }
  return finishes + '<g class="cm-board-assembly" transform="translate(' + (L.W-wallSpan)/2 + ' ' + (L.FRONT - 204) + ')">' +
    '<g transform="scale(' + scale + ')"><g class="cm-ink-board" style="--cm-board-progress:' + Number(open) + ';--cm-board-travel:' + move + 'px">' +
    (isPublic ? '' : '<title>轻点或拖动把手，展开或合上智慧屏</title>') +
    '<rect x="1.8" y="4" width="' + w + '" height="94" rx="4" fill="#6d776a" opacity=".2"/>' +
    '<rect width="' + w + '" height="95" rx="3.3" fill="url(#ink-board-rim)" stroke="#6e7d73" stroke-width="1.6"/>' +
    '<g transform="translate(6 4.5)" font-family="Kaiti SC,STKaiti,KaiTi,serif">' +
    '<rect width="' + cw + '" height="86" fill="url(#ink-board-fixed)" stroke="#53665c"/>' +
    '<path d="M11 77q20-1.5 35-.5m-26 2.6 13 .3M' + (cw-44) + ' 73q12 1.6 29 .1" fill="none" stroke="#ced1b8" opacity=".13" stroke-linecap="round"/>' +
    left + '<g transform="translate('+(cw-pw)+' 0)">'+right+'</g>' +
    '<g transform="translate(' + pw + ' 1.5)">' + screen(cw-2*pw, daily, custom, isPublic, topic) + '</g>' +
    panel('left') + panel('right') +
    (isPublic && !custom ? '<g class="cm-board-closed-topic">' + write(topic, cw/2, 47, cw*.53, 17, 2,
      'text-anchor="middle" fill="#f4f2db" font-weight="600"') + '</g>' : '') +
    '</g><path d="M2 2h' + (w-4) + 'M1 92h' + (w-2) + '" fill="none" stroke="#edf0df" stroke-width="1.2"/>' +
    '<rect x="-2" y="95" width="' + (w+4) + '" height="4" rx="1.8" fill="#a7b2a9" stroke="#76857b" stroke-width=".9"/>' + chalk +
    '</g>' + chalkAction + '</g>' + controls + '</g>';
}

// The rear wall stays upright as the teacher looks out from the lectern.
export function rearBulletin(width: number, data: InkBoardSceneData, duty: {names: string[]; readOnly?: boolean} | null | undefined) {
  const isPublic = !!data.publicRoom;
  const board = isPublic ? {} : data.board ?? {};
  const sharedDuty = duty && (!isPublic || duty.readOnly);
  const scale = 1.24;
  const w = Math.min(720,width*.62) / scale;
  const drawingWidth = Math.min(86,w*.14);
  const leftWidth = (w-drawingWidth-36)*.56, rightWidth = w-drawingWidth-36-leftWidth;
  const left = isPublic ? [{t:data.publicTitle || '我们的教室'}] :
    board.leftItems ?? (board.leftLines ?? []).map(t=>({t}));
  const right = sharedDuty ? (duty.names.length ? duty.names.map(t=>({t})) : [{t:'今日未安排'}]) :
    (board.rightLines ?? []).map(t=>({t}));
  function column(x: number, title: string, items: Lesson[], width: number, action?: string) {
    const attrs = !isPublic && action ? ` class="cm-board-shortcut cm-wall-fixture" role="button" tabindex="0" data-sact="${esc(action)}" aria-label="${esc(title)}"` : '';
    return `<g transform="translate(${x} 5)"${attrs}><rect width="${width}" height="88" fill="transparent"/>${lessonPanel(title,items,width)}</g>`;
  }
  const plant = `<g transform="translate(${w-drawingWidth/2-12} 47)" fill="none" stroke="#d2d6ac" stroke-width="1.5" stroke-linecap="round">
    <path d="M-10 33Q-4 14-2 0T8-27M-6 19Q-22 17-24 6q15-1 18 13Zm4-17Q-15-3-14-13-2-8-2 2Zm3-12Q0-24 11-30q3 12-10 20Zm-4 22Q8-4 20-1 17 10-3 12Z"/>
    <path d="M-22 35q11-4 23-2m-17 5 11-1" opacity=".7"/></g>`;
  return `<g class="cm-rear-bulletin" transform="translate(${-w*scale/2} -215) scale(${scale})" font-family="Kaiti SC,STKaiti,KaiTi,serif">
    <rect x="2" y="4" width="${w}" height="106" fill="#969088" opacity=".26" rx="2"/>
    <rect width="${w}" height="106" rx="2" fill="url(#room-birch)" stroke="#a08b72" stroke-width="1.6"/>
    <rect x="4" y="4" width="${w-8}" height="97" fill="#40564e" stroke="#897b68"/>
    ${column(9, isPublic ? '班级板报' : board.leftTitle || '班级板报',left,leftWidth,board.leftAct)}
    ${(right.length || !isPublic) ? column(15+leftWidth, sharedDuty ? '今日值日' : board.rightTitle || '今日事项',right,rightWidth,board.rightAct) : ''}
    ${plant}<path d="M2 103h${w-4}" stroke="#ecdcbb" stroke-width="2"/>
    </g>`;
}
