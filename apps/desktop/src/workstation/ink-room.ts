import shellUrl from './art/ink-room-shell.webp?url';
import { inkBoard, type InkBoardSceneData } from './ink-board';
import { inkCorners } from './ink-corners';
import { inkSeat, inkLectern } from './ink-furniture';
import { inkLayout, type InkLayout } from './ink-layout';

export { inkLayout };

type Bulletin = {
  lTitle?: string; stars?: { name: string; pts?: number }[];
  rTitle?: string; bdays?: { name: string; date?: string }[]; hideRightBoard?: boolean;
};
type Scene = Parameters<typeof inkSeat>[2] & Parameters<typeof inkCorners>[1] & InkBoardSceneData & {
  rows: number; pairs: number; per: number; extra: number; side: { l: number; r: number }; flip: boolean;
  rowColumns?: number[]; board?: InkBoardSceneData['board'] & Bulletin;
};
type Art = Parameters<typeof inkSeat>[3] & { layout: typeof inkLayout };

function xml(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function shell(L: InkLayout) {
  // Keep the illustrated wall at teaching height as extra seating rows extend the floor.
  const band = (sourceY: number, sourceHeight: number, y: number, height: number) =>
    `<svg x="0" y="${y}" width="${L.W}" height="${height}" viewBox="0 ${sourceY} 1536 ${sourceHeight}" preserveAspectRatio="none" overflow="hidden"><use href="#ink-shell"/></svg>`;
  return `<g class="ink-room-architecture" pointer-events="none" aria-hidden="true"><defs><image id="ink-shell" href="${shellUrl}" width="1536" height="1024"/></defs>` +
    band(0, 317, 0, L.FRONT) + band(317, 594, L.FRONT, L.H - L.FRONT - 14) + band(911, 17, L.H - 14, 14) + '</g>';
}

function wallClock(L: InkLayout) {
  const x = L.W * (L.flip ? .815 : .218), y = L.FRONT * .47, r = Math.min(16, L.W * .018);
  const marks = Array.from({ length: 12 }, (_, i) =>
    `<path d="M${x} ${y-r+2.3}v2.2" transform="rotate(${i*30} ${x} ${y})"/>`).join('');
  return `<g class="clock" data-cx="${x}" data-cy="${y}" pointer-events="none" aria-hidden="true">
    <circle cx="${x}" cy="${y+1.7}" r="${r+1}" fill="#a3a6a5" opacity=".38"/><circle cx="${x}" cy="${y}" r="${r}" fill="#fffcf3" stroke="#828d88" stroke-width="1.7"/>
    <g stroke="#7e8278" stroke-width="1.1">${marks}</g>
    <g stroke="#374d48" stroke-linecap="round"><path class="clock-h" d="M${x} ${y}v-${r*.48}" stroke-width="2.1"/>
    <path class="clock-m" d="M${x} ${y}v-${r*.73}" stroke-width="1.45"/></g><circle cx="${x}" cy="${y}" r="1.8" fill="#a56b45"/></g>`;
}

function door(L: InkLayout) {
  const w = Math.min(60, L.W * .04);
  return `<g transform="translate(${L.W * (L.flip ? .85 : .144)} ${L.FRONT-99})" aria-hidden="true">
    <rect x="-3" y="-3" width="${w+6}" height="101" rx="2" fill="#b6ada8" stroke="#8d8887"/>
    <rect width="${w}" height="97" rx="1.5" fill="#ddc9aa" stroke="#a19582"/>
    <rect x="${w*.23}" y="11" width="${w*.51}" height="36" rx="2" fill="#b4cbd1" stroke="#859a9c"/>
    <path d="M${w*.26} 38l${w*.41} -21" stroke="#dfecee" stroke-width="2.5"/>
    <path d="M${w*.77} 57h${w*.12}" stroke="#717a73" stroke-width="2.5" stroke-linecap="round"/></g>`;
}

// The teacher's class honours and birthdays remain on the teacher side of the room.
function notices(L: InkLayout, data: Scene) {
  if (data.publicRoom || !data.board || L.W < 1000) return '';
  const notes = data.board;
  const notices: { title: string; names: string[]; action?: string }[] = [];
  if (notes.stars?.length) notices.push({ title: notes.lTitle || '本周之星', names: notes.stars.map(s => s.name), action: 'pt-board' });
  if (!notes.hideRightBoard && notes.bdays?.length) notices.push({ title: notes.rTitle || '本月寿星', names: notes.bdays.map(s => s.name) });
  const width = Math.min(93, L.W * .061), x = L.W * (L.flip ? .815 : .218);
  return notices.map((note, index) => {
    const names = note.names.join('、');
    const cut = Array.from(names);
    const n = Math.floor((width - 10) / 10);
    return `<g class="wall-board" transform="translate(${x-width/2} ${134+index*36})" ${note.action ? 'data-sact="pt-board"' : ''}>
      <title>${xml(note.title+' · '+names)}</title><rect width="${width}" height="33" rx="2" fill="#fffaf0" stroke="#cabba6"/>
      <path d="M4 3h14" stroke="#af7957" stroke-width="2"/><text x="5" y="15" font-size="10" fill="#55493c" font-weight="650">${xml(note.title)}</text>
      <text x="5" y="27" font-size="9" fill="#544f48">${xml(cut.length>n ? cut.slice(0,n-1).join('')+'…' : names)}</text></g>`;
  }).join('');
}

export function inkScene(data: Scene, art: Art) {
  const L = art.layout(data.rows, data.pairs, data.extra, data.per, data.side, data.flip);
  const row = (keys: string[], side = false) => `<g class="row${side ? ' side-row' : ''}">${keys.map(key => inkSeat(L, key, data, art)).join('')}</g>`;
  const sideKeys = [...Array.from({ length: L.side.l }, (_, n) => 'L'+n), ...Array.from({ length: L.side.r }, (_, n) => 'R'+n)];
  const rows = Array.from({ length: data.rows }, (_, i) => {
    const r = L.flip ? data.rows - i - 1 : i;
    const count = data.rowColumns?.[r] ?? data.pairs * data.per;
    return row(Array.from({ length: count }, (_, n) => r + '-' + (L.flip ? count-n-1 : n)));
  }).join('');
  const seatsByLectern = sideKeys.length ? row(sideKeys, true) : '';
  const podium = inkLectern(L, data, art);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" class="scene-svg ink-classroom${L.flip ? ' flip' : ''}" width="${L.W}" height="${L.H}" viewBox="0 0 ${L.W} ${L.H}">` +
    shell(L) + door(L) + wallClock(L) + notices(L, data) + inkBoard(L, data) + inkCorners(L, data) +
    (L.flip ? rows + seatsByLectern + podium : podium + seatsByLectern + rows) + '<g class="fx-layer"></g></svg>';
  return { svg, L };
}
