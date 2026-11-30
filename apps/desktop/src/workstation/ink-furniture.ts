// Classroom furniture is drawn in a 92-unit seat bay. The scene supplies the
// position of each head so that gestures, point feedback and dragging agree.
type SeatPosition = { x: number; y: number; cx: number; cy: number; t?: number };
type Layout = {
  W: number; DW: number; ROW: number; FRONT: number; lecY?: number; flip: boolean;
  pos(key: string): SeatPosition;
};
type Student = { id: string; name: string; group?: number };
type Teacher = { label?: string; gender?: string };
type SeatStatus = {
  cls?: string; color?: string; tint?: string; tag?: string;
  badge?: string; badgeTone?: string; chip?: string; chipTone?: string;
};
type RoomData = {
  seats: Record<string, Student>; views?: Record<string, SeatStatus>; teacher?: Teacher;
  emptyCls?: string; seatNos?: boolean;
};
type FigureArt = {
  studentFigure(person: Student, color: string): string;
  studentFront(person: Student, color: string): string;
  teacherFigure(person: Teacher): string;
  teacherBack(person: Teacher): string;
  groupColor?(group: number): string;
};

function xml(value: string) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');
}

const finishes = `<defs>
  <linearGradient id="ink-beech" x2=".3" y2="1" gradientUnits="objectBoundingBox">
    <stop stop-color="#ffefc9"/><stop offset=".55" stop-color="#fce4b8"/><stop offset="1" stop-color="#e9c995"/>
  </linearGradient>
  <linearGradient id="ink-plywood" x2="0" y2="1"><stop stop-color="#f2c986"/><stop offset=".45" stop-color="#eac089"/><stop offset="1" stop-color="#d6a36a"/></linearGradient>
  <linearGradient id="ink-enamel" x2="1" y2=".24"><stop stop-color="#92a7ae"/><stop offset=".22" stop-color="#b3c3c2"/><stop offset=".84" stop-color="#a7babc"/><stop offset="1" stop-color="#78929c"/></linearGradient>
  <linearGradient id="ink-lectern" x2="1" y2=".1"><stop stop-color="#ddd1c6"/><stop offset=".11" stop-color="#f1e9df"/><stop offset=".77" stop-color="#eee5db"/><stop offset="1" stop-color="#cfc4bb"/></linearGradient>
  <radialGradient id="ink-footprint"><stop stop-color="#777388" stop-opacity=".25"/><stop offset=".7" stop-color="#83808d" stop-opacity=".14"/><stop offset="1" stop-color="#9996a2" stop-opacity="0"/></radialGradient>
</defs>`;

// Bent steel tubing has a dark perimeter and a narrow lit face. Side ties
// and rear legs are drawn before the book compartment can obscure them.
function tubing(path: string, width: number) {
  return `<g fill="none" stroke-linecap="round" stroke-linejoin="round">
    <path d="${path}" stroke="#4f6473" stroke-width="${width}"/>
    <path d="${path}" stroke="#99b1ba" stroke-width="${width * .52}"/>
  </g>`;
}

const top = 'M-36 1 Q-38 1-38.7 4 L-43 23 Q-43.7 26-40 26.5 H40 Q43.7 26.5 43 23 L38.7 4 Q38 1 35.5 1 Z';
const frontFrame = tubing('M-38 25-39.2 58M38 25l1.2 33', 3.9);
const wallFrame = tubing('M-33 11-32.8 48M33 11l-.2 37M-33 41h66M-38.8 50l6-9m65.6 0 6 9', 3.1);
const feet = '<path d="M-39.2 56.7v2.8m78.4-2.8v2.8M-32.8 47v2.2M32.8 47v2.2" stroke="#4e565e" stroke-width="4" stroke-linecap="round"/>';
const tabletop = `<path d="${top}" transform="translate(0 3.8)" fill="#cfab78" stroke="#746d60" stroke-width="1.45"/>
  <path d="${top}" fill="url(#ink-beech)" stroke="#8b7c68" stroke-width="1.45"/>
  <path d="M-36 3.4h70M-39.6 23.3q10 .6 19.2.2m36.5-.1h22" fill="none" stroke="#fff2d7" stroke-width="1.1" stroke-linecap="round"/>`;
const bookBay = `<path d="M-36 25.5h72l-1.8 15q-.3 2.5-3.3 2.5h-62q-3 0-3.3-2.5Z" fill="url(#ink-enamel)" stroke="#627883" stroke-width="1.2"/>
  <path d="M-32 28h64l-1.3 10.6h-61.5Z" fill="#607984"/>
  <path d="m-30.5 35.3 19.3-.2 1.8 3.5h-21.3Z" fill="#e3cfaa"/>
  <path d="m-8 36.1 15.2-3.2 1.1 3.1-15 2.6Z" fill="#e0bc9d"/>
  <path d="M-32 40.3h63" stroke="#ccdbd7" stroke-linecap="round"/>`;
const frontPanel = `<path d="M-35.5 26h71l-1.7 14.8q-.3 3.2-3.5 3.2h-61q-2.6 0-3.2-2.4Z" fill="url(#ink-enamel)" stroke="#6d8087" stroke-width="1.2"/>
  <path d="M-30.5 39.3h61" stroke="#93a6ac" fill="none"/><g fill="#677f89"><circle cx="-30.4" cy="31.5" r="1"/><circle cx="30.4" cy="31.5" r="1"/></g>`;

const covers = ['#9ebecf', '#abb995', '#e1ac84', '#d5bf86', '#b5adbd'];
function deskBooks(slot: number) {
  const left = slot % 2 === 0 ? -32 : 15;
  const right = slot % 2 === 0 ? 18 : -29;
  const closed = `<g transform="translate(${left} 4.6) skewX(-9) rotate(${slot % 5 - 2})">
    <rect width="16" height="15.3" y="1.6" rx="1.5" fill="#fffae9" stroke="#9a8b75" stroke-width="1"/>
    <rect width="16" height="15" rx="1.4" fill="${covers[slot % covers.length]}" stroke="#8e8170" stroke-width=".9"/>
    <path d="M2.8 1.2v12.5" stroke="#fff5e1" stroke-opacity=".6"/><rect x="5.7" y="4" width="7.2" height="3.6" rx=".8" fill="#fff7e8"/>
    </g>`;
  const supplies = slot % 3 === 0
    ? `<path d="m3 2 1.6 9.3" stroke="#b78c51" stroke-width="2" stroke-linecap="round"/><path d="m4.6 11.3.3 2" stroke="#585354" stroke-width="1"/>`
    : `<path d="M-2 1q4.4-1.4 8 .4 3.4-1.5 8-.4l1.9 11.7q-4.4-.6-8.5.9-3.4-1.7-8.8-.9Z" fill="#fff9e9" stroke="#ab9b83" stroke-width=".95"/>
      <path d="m6 2 1.2 10M0 4l3 .2m6.3 0 2.8-.2m-12 2.7 3.4.1" fill="none" stroke="#cfbd9f" stroke-width=".8"/>`;
  return closed + `<g transform="translate(${right} 6)">${supplies}</g>`;
}

function satchel(slot: number) {
  return `<g transform="translate(${slot % 2 === 0 ? -36 : 36} 25)" stroke-linejoin="round">
    <path d="M-3 7q-.8-8 2.7-8 4.1 0 3.6 8" fill="none" stroke="#786e5d" stroke-width="1.6"/>
    <path d="M-5.3 10q0-5 5.7-5 4.7 0 5.8 4l1 15q.2 3.3-3.3 4-4.6 1.5-8-.7-2-1.2-1.8-4.2Z" fill="${covers[(slot + 2) % covers.length]}" stroke="#817d71" stroke-width="1.2"/>
    <path d="M-3.2 17q3.8 1.2 6.4-.5l.5 6.2q-3.6 2.2-6.8.5Z" fill="#fff6dc" fill-opacity=".42" stroke="#938877" stroke-width=".8"/>
    <path d="M-5 11q6 .7 10-1" fill="none" stroke="#f9edd6" stroke-width="1.1"/></g>`;
}

function desk(x: number, y: number, scale: number, front: boolean, occupied: boolean, slot: number, tint?: string) {
  const overlay = tint && /^#[0-9a-f]{3,8}$/i.test(tint) ? `<path class="tint" d="${top}" fill="${tint}"/>` : '';
  return `<g class="desk-g" transform="translate(${x} ${y}) scale(${scale})">
    <ellipse cx="3" cy="56" rx="46" ry="9.5" fill="url(#ink-footprint)"/>
    ${wallFrame}${frontFrame}${feet}${front ? frontPanel : bookBay}${tabletop}${overlay}
    ${occupied ? deskBooks(slot) : ''}${occupied && slot % 5 === 0 ? satchel(slot) : ''}
  </g>`;
}

const chairSeat = `<path d="M-14.2 22.8q-.4-1.5 1.9-1.7h24.9q2.3 0 2.9 1.7l3.3 9.2q.6 2.1-1.8 2.5-16.6 1.6-34.4 0-2.3-.4-1.5-2.7Z" fill="url(#ink-plywood)" stroke="#89785e" stroke-width="1.25"/>
  <path d="M-15.7 32.3q15.1 1.3 31.3-.1" fill="none" stroke="#fff0cc" stroke-width="1"/>`;
const chairBack = `<g transform="translate(0 6)"><path d="M-16.5 17.5q15.6-1.8 33 .2l-.8 8.5q-.1 1.8-2.3 2-14.6 1.1-27.1-.2-1.9-.1-2.2-1.7Z" fill="url(#ink-plywood)" stroke="#8b7458" stroke-width="1.2"/>
  <path d="M-13.8 19.5q13.6-1.4 27.5.1" fill="none" stroke="#ffe5ad"/>
  <path d="M-13.5 24.3h.3m26.8-.1h.3" stroke="#927e62" stroke-linecap="round" stroke-width="1.6"/></g>`;

const emptyChair = `<ellipse cx="1" cy="49" rx="25" ry="7" fill="url(#ink-footprint)"/>
  ${tubing('M-4 21.5-3.5 40M19.5 26l1 20M-18.3 42l15-9 23.2 5.5m-11.2 11 11.5-10.5', 2.7)}
  <path d="M-18 29.5-5.2 22q1.5-.9 3-.4l21.9 5.6q2 .7.4 2l-11 9q-.8.8-2.5.5l-25-6.2q-2.3-.7.4-3Z" fill="url(#ink-plywood)" stroke="#87745c" stroke-width="1.3"/>
  <path d="m-16.6 31.6 24.9 6.1 11.3-9" fill="none" stroke="#ffe8c0" stroke-width="1.1"/>
  ${tubing('M-19 49.8l1.7-33q.1-2.5 2.9-1.8l21.9 5.2q2.7.7 2.8 3.4l.4 31.4', 3.3)}
  <path d="m-16.9 16.2 26 6.2-.3 7.8q-.1 1.6-1.8 1.1l-23.1-5.8q-1.5-.6-1.3-2Z" fill="url(#ink-plywood)" stroke="#8b765e" stroke-width="1.1"/>
  <path d="m-15.1 18.1 21.8 5.2" stroke="#ffe6b5" stroke-width="1.1"/>`;

function chair(x: number, head: number, scale: number, front: boolean, emptyDirection: number) {
  const wrap = (drawing: string) => `<g class="ink-chair" transform="translate(${x} ${head}) scale(${scale})">${drawing}</g>`;
  if (emptyDirection) {
    const raise = front ? -16 : 0;
    return { base: wrap(`<g transform="translate(${emptyDirection * -7} ${raise}) scale(${emptyDirection} 1)">${emptyChair}</g>`), back: '' };
  }
  const braces = tubing('M-13.8 23-14.6 42M13.8 23l.8 19M-14.3 37h28.6M-17.3 42.7l3.1-5.5m28.4 0 3 5.5', 2.65);
  const uprights = tubing('M-18 49l1.3-23q.1-4 4-4h25.5q3.5 0 3.9 3.5L18 49', 3.4);
  const base = '<ellipse cx="2" cy="48.4" rx="24" ry="7.2" fill="url(#ink-footprint)"/>' + braces;
  if (front) return { base: wrap(base + `<g transform="translate(0 -20)">${uprights}${chairBack}</g>` + chairSeat), back: '' };
  return { base: wrap(base + chairSeat), back: wrap(uprights + chairBack) };
}

function marker(kind: 'badge' | 'chip', value: string, tone: string | undefined, cx: number, y: number) {
  // Full-width labels (attendance and assignments) take more space than scores.
  const width = Math.max(kind === 'chip' ? 30 : 24, 11 + Array.from(value).reduce((sum, c) => sum + (c.codePointAt(0)! > 255 ? 11 : 6.5), 0));
  return `<g class="${kind} ${xml(tone || '')}" transform="translate(${cx} ${y})">
    <rect class="${kind}-bg" x="${-width / 2}" y="-8.5" width="${width}" height="17" rx="8.5"/>
    <text class="${kind}-tx" y="3.8" text-anchor="middle">${xml(value)}</text></g>`;
}

export function inkSeat(L: Layout, key: string, data: RoomData, art: FigureArt): string {
  const { x, y, cx, cy, t } = L.pos(key);
  const student = data.seats[key];
  const status = (student && data.views?.[student.id]) || {};
  const side = /^[LR]/.test(key);
  const scale = L.DW / 92;
  const classes = ['seat', student ? 'has' : 'empty', side && 'side', status.cls, !student && data.emptyCls].filter(Boolean).join(' ');
  const topY = t ?? y;
  const deskY = y + (L.flip ? -4 : 29) * scale;
  const slot = Array.from(key).reduce((sum, letter) => sum * 13 + letter.charCodeAt(0), 0);
  const table = desk(cx, deskY, scale, L.flip, !!student, slot, status.tint);
  const emptyDirection = student ? 0 : (slot % 2 === 0 ? 1 : -1);
  const seat = chair(cx, cy, scale, L.flip, emptyDirection);
  const color = status.color || art.groupColor?.(student?.group || 0) || '#788b72';
  const person = student
    ? `<g class="stu" transform="translate(${cx} ${cy})"><g transform="scale(${scale * .81})"><g class="stu-in">${L.flip ? art.studentFront(student, color) : art.studentFigure(student, color)}</g></g></g>`
    : '';
  const pieces = L.flip ? seat.base + person + table : table + seat.base + person + seat.back;
  const tag = status.tag ? `<tspan class="dtag" dx="2">${xml(status.tag)}</tspan>` : '';
  const letters = Array.from(student?.name ?? '');
  const limit = tag ? 4 : 5;
  const displayName = letters.length > limit ? letters.slice(0, limit - 1).join('') + '…' : letters.join('');
  const name = student ? `<text class="lbl" x="${cx}" y="${L.flip ? deskY + 40 * scale : cy + 62 * scale}" text-anchor="middle">${xml(displayName)}${tag}</text>` : '';
  const add = !student ? `<g class="add" transform="translate(${cx} ${cy})"><circle r="12" fill="#fffbed" stroke="#a29a85" stroke-dasharray="2.5 2"/>
    <path d="M-4.5 0h9M0-4.5v9" stroke="#766e5f" stroke-width="1.5" stroke-linecap="round"/></g>` : '';
  const [row, col] = key.split('-').map(Number);
  const number = side ? (key[0] === 'L' ? '讲台左' : '讲台右') : `${row + 1}-${col + 1}`;
  return `<g class="${xml(classes)}" data-seat="${xml(key)}"${student ? ` data-sid="${xml(student.id)}"` : ''}>
    ${student?.name ? '<title>' + xml(student.name) + '</title>' : ''}
    <rect class="hit" fill="transparent" x="${x + 1}" y="${topY - 3}" width="${L.DW - 2}" height="${L.ROW - 2}" rx="8"/>
    ${pieces}${name}${add}
    ${data.seatNos ? `<text class="seatno" x="${x + 5}" y="${topY + 15 * scale}" style="fill:#665f55;paint-order:stroke;stroke:#f5f1eb;stroke-width:2">${number}</text>` : ''}
    ${status.badge ? marker('badge', status.badge, status.badgeTone, cx + L.DW * .27, topY + 3 * scale) : ''}
    ${status.chip ? marker('chip', status.chip, status.chipTone, cx, cy + 1) : ''}
  </g>`;
}

const cabinet = `<ellipse cx="4" cy="58" rx="90" ry="11" fill="url(#ink-footprint)"/>
  <path d="M-72 10h144v40q0 6-8 8-66 6-127-.2-7-.7-8.5-7.2Z" fill="url(#ink-lectern)" stroke="#91877c" stroke-width="1.7"/>
  <path d="M-59 19v33m119-33-.4 33" stroke="#d3c9bd" stroke-width="1.2" fill="none"/>
  <path d="M-63 55.3q63 5 126 .1" fill="none" stroke="#b9ac9c" stroke-width="2"/>
  <path d="M-66-5h132q5 .1 6.5 4.2l3.2 9.6q1.7 6.2-6.4 7.3-70.2 4.3-138.5-.2-7.1-.5-6.2-5.4L-72-1q1.6-4 6-4Z" fill="#c9a075" stroke="#8c7b67" stroke-width="1.6"/>
  <path d="M-65-8.1h130q4.5 0 6 3.7l3 8q1.5 5.1-4.8 6.1-71.5 4.5-138.1-.1-5.3-.6-4.4-4.7l3.6-9.2Q-68-8-65-8.1Z" fill="url(#ink-beech)" stroke="#aa9071" stroke-width="1.4"/>
  <g transform="translate(-56 -5) skewX(-9)"><rect width="25" height="11" y="1.5" rx="2" fill="#f6ecda" stroke="#a98c70"/><rect width="25" height="10" rx="1.5" fill="#d28e78" stroke="#aa7f69"/><path d="M4 2h11" stroke="#ffe5bd" stroke-width="1.3"/></g>
  <path d="M-7-3h39l4.5 7q.3 1.2-1.9 1.4H-10q-1.7 0-1.1-1.5Z" fill="#b8b8bb" stroke="#71757f" stroke-width="1.1"/>
  <path d="m54-4-1.7-11m5.7 11 3-12" fill="none" stroke="#6f8f9b" stroke-width="2.6" stroke-linecap="round"/>
  <path d="M58-4.2 56.8-16" stroke="#d49352" stroke-width="2.3" stroke-linecap="round"/>
  <path d="M49-7q7-2 14 .1l-1.7 10q-5.3 2.3-10.7-.4Z" fill="#f0d5a3" stroke="#a88e70" stroke-width="1.2"/>`;

const laptopLid = `<path d="M-8-16.5q0-2.2 2.4-2.2h32.7q1.8 0 2 1.5l1.2 15.9H-8Z" fill="#93949e" stroke="#676978" stroke-width="1.3"/>
  <ellipse cx="10.8" cy="-9.6" rx="2.3" ry="2" fill="#e2e0df"/>`;
const laptopScreen = `<path d="M-6-15h33l1 12.8H-6Z" fill="#43525e" stroke="#535461" stroke-width="1"/>
  <path d="M-4-13.3h28.5L3-4H-4Z" fill="#677986"/><path d="M-5 1.5h33M-6 3.1h32" stroke="#82818a" stroke-width=".7"/>`;
const cabinetShelf = `<rect x="-59" y="20" width="118" height="28" rx="2" fill="#a99e90" stroke="#988a79"/>
  <path d="M-57 22h114v3H-57Z" fill="#92877b"/>
  <g fill="#e6d7b7" stroke="#938579" stroke-width=".75"><path d="M-54 39h29v7h-29ZM-18 38H3v8h-21Z"/>
    <path d="m23 30 6-1.3 3 16.1-6.6.5Z" fill="#9eb6b6"/><path d="M34 31h5v14h-5Zm7 2h6v12h-6Z" fill="#ccab89"/></g>
  <path d="M-54 39h29m7-1H3" stroke="#91a398" stroke-width="2"/>
  <rect x="-59" y="45.5" width="118" height="3.2" rx=".8" fill="#c6b3a2"/>`;

export function inkLectern(L: Layout, data: RoomData, art: FigureArt): string {
  const teacher = data.teacher || {};
  const mid = L.W / 2;
  const floor = L.flip ? (L.lecY ?? L.FRONT) : L.FRONT + 12;
  const deskX = mid + (L.flip ? -19 : 19);
  const teacherX = mid + (L.flip ? 108 : -108);
  const headY = floor + (L.flip ? 8 : -25);
  const body = L.flip ? art.teacherBack(teacher) : art.teacherFigure(teacher);
  const teacherPart = `<g class="teacher${L.flip ? ' back' : ''}" transform="translate(${teacherX} ${headY})">
    <ellipse cx="4" cy="66" rx="29" ry="6" fill="url(#ink-footprint)"/>
    <rect x="-39" y="-40" width="84" height="109" rx="12" fill="transparent"/>
    <g class="t-in" transform="scale(.78)">${body}</g></g>`;
  const deskPart = `<g class="ink-lectern" transform="translate(${deskX} ${floor + 6})">${cabinet}${laptopLid}${L.flip ? laptopScreen + cabinetShelf : ''}
    <text class="plate" x="0" y="${L.flip ? 60 : 39}" text-anchor="middle" fill="#645d56">${xml(teacher.label || '')}</text></g>`;
  return finishes + (L.flip ? deskPart + teacherPart : teacherPart + deskPart);
}
