import { chairPose, daisHeight, type InkLayout, type ProjectedPoint } from './ink-layout';

type Student = { id: string; name: string; group?: number };
type Teacher = { label?: string; gender?: string };
export type SeatGrade = { label: string; description: string; ratio?: number; passRatio?: number; trend?: string };
type SeatStatus = {
  cls?: string; color?: string; tint?: string; tag?: string;
  badge?: string; badgeTone?: string; chip?: string; chipTone?: string;
  grade?: SeatGrade;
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

type Vertex = [x: number, z: number, height: number];
type Project = (x: number, z: number, height?: number) => ProjectedPoint;
const svgNumber = (value: number) => Math.round(value * 1000) / 1000;

function coordinates(project: Project, points: Vertex[]) {
  return points.map(point => {
    const { x, y } = project(...point);
    return svgNumber(x) + ',' + svgNumber(y);
  }).join(' ');
}

function polygon(project: Project, points: Vertex[], fill: string, attrs = '') {
  return `<polygon points="${coordinates(project, points)}" fill="${fill}" ${attrs}/>`;
}

function surface(left: number, right: number, front: number, rear: number, height: number): Vertex[] {
  return [[left, front, height], [right, front, height], [right, rear, height], [left, rear, height]];
}

function panel(project: Project, x1: number, z1: number, x2: number, z2: number, high: number, low: number, fill: string, attrs = '') {
  return polygon(project, [[x1, z1, high], [x2, z2, high], [x2, z2, low], [x1, z1, low]], fill, attrs);
}

function strokePath(project: Project, ...segments: Vertex[][]) {
  return segments.map(segment => 'M' + coordinates(project, segment)).join(' ');
}

function upright(p: ProjectedPoint) {
  return `translate(${svgNumber(p.x)} ${svgNumber(p.y)}) scale(${svgNumber(p.scale)})`;
}

// Printed details sit flush on a horizontal surface. Its projected depth
// direction changes with both the camera and the object's position in the room.
function horizontalTransform(project: Project, x: number, z: number, height: number, depthScale = 1) {
  const p = project(x, z, height), right = project(x + 1, z, height), rear = project(x, z + depthScale, height);
  return `matrix(${svgNumber(right.x - p.x)} 0 ${svgNumber(rear.x - p.x)} ${svgNumber(rear.y - p.y)} ${svgNumber(p.x)} ${svgNumber(p.y)})`;
}

// Daylight from the window wall displaces raised surfaces across the same
// floor in either camera. These silhouettes share a layer below all furniture.
export function seatFloorShadow(L: InkLayout, key: string) {
  const seat = L.worldSeat(key), mid = L.DW / 2;
  const ground: Project = (x, z, h = 0) => L.project(seat.x + x + h * .49, seat.z + z + h * .34, seat.height);
  const top = surface(0, L.DW, 17, 48, 48);
  const pan = surface(mid - 17, mid + 17, chairPose.front, chairPose.rear, chairPose.pan);
  const legs = [6, L.DW - 6].flatMap(x => [21,44].map(z => [[x,z,0],[x,z,48]] as Vertex[]));
  return polygon(ground, top, 'currentColor') + polygon(ground, pan, 'currentColor') +
    '<path d="' + strokePath(ground, ...legs) + '" stroke="currentColor" stroke-width="2.6" fill="none"/>';
}

function shadow(project: Project, x: number, z: number, rx: number, ry: number) {
  return `<ellipse transform="${horizontalTransform(project, x, z, 0)}" rx="${rx}" ry="${ry}" fill="url(#ink-footprint)"/>`;
}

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
  return `<g stroke-linejoin="round">
    <path d="M-3 7q-.8-8 2.7-8 4.1 0 3.6 8" fill="none" stroke="#786e5d" stroke-width="1.6"/>
    <path d="M-5.3 10q0-5 5.7-5 4.7 0 5.8 4l1 15q.2 3.3-3.3 4-4.6 1.5-8-.7-2-1.2-1.8-4.2Z" fill="${covers[(slot + 2) % covers.length]}" stroke="#817d71" stroke-width="1.2"/>
    <path d="M-3.2 17q3.8 1.2 6.4-.5l.5 6.2q-3.6 2.2-6.8.5Z" fill="#fff6dc" fill-opacity=".42" stroke="#938877" stroke-width=".8"/>
    <path d="M-5 11q6 .7 10-1" fill="none" stroke="#f9edd6" stroke-width="1.1"/></g>`;
}

function desk(project: Project, width: number, flip: boolean, occupied: boolean, slot: number, tint?: string) {
  const front = 17, rear = 48, h = 48;
  const near = flip ? front : rear;
  const farLeg = flip ? rear - 4 : front + 4, nearLeg = flip ? front + 4 : rear - 4;
  const mid = width / 2, scale = project(mid, near).scale;
  const rails = strokePath(project,
    [[6, farLeg, 45], [6, farLeg, 1]], [[width - 6, farLeg, 45], [width - 6, farLeg, 1]],
    [[6, front + 4, 11], [width - 6, front + 4, 11]], [[6, farLeg, 11], [6, nearLeg, 11]],
    [[width - 6, farLeg, 11], [width - 6, nearLeg, 11]]);
  const legs = strokePath(project, [[6, nearLeg, 45], [6, nearLeg, 1]], [[width - 6, nearLeg, 45], [width - 6, nearLeg, 1]]);
  const feet = [6, width - 6].flatMap(x => [nearLeg, farLeg].map(z => strokePath(project, [[x, z, 2], [x, z, 0]]))).join(' ');
  const cladding = `<g transform="${upright(project(mid, near, h - 3))}"><g transform="scale(${(width - 12) / 72} 1) translate(0 -25.5)">${flip ? frontPanel : bookBay}</g></g>`;
  const slab = surface(0, width, front, rear, h);
  const grain = strokePath(project, [[3, front + 2, h], [width - 3, front + 2, h]],
    [[4, rear - 2, h], [width * .33, rear - 2, h]], [[width * .69, rear - 2, h], [width - 4, rear - 2, h]]);
  const bag = occupied && slot % 5 === 0
    ? `<g transform="${upright(project(slot % 2 === 0 ? 12 : width - 12, rear + 1, h - 3))}">${satchel(slot)}</g>` : '';
  return `<g class="desk-g" stroke-linejoin="round">
    ${shadow(project, mid, 32, mid + 3, 22)}${flip ? bag : ''}
    ${tubing(rails, 3.1 * scale)}${tubing(legs, 3.9 * scale)}
    <path d="${feet}" stroke="#4e565e" stroke-width="${4 * scale}" stroke-linecap="round"/>
    ${cladding}${flip ? '' : bag}
    ${panel(project, 0, near, width, near, h, h - 3.8, '#d6b181', `stroke="#88775f" stroke-width="${scale}"`)}
    ${polygon(project, slab, 'url(#ink-beech)', `class="ink-desk-top" stroke="#897a64" stroke-width="${1.25 * scale}"`)}
    <path d="${grain}" fill="none" stroke="#fff1d4" stroke-width="${scale}" stroke-linecap="round"/>
    ${tint && /^#[0-9a-f]{3,8}$/i.test(tint) ? polygon(project, slab, tint, 'class="tint"') : ''}
    ${occupied ? `<g transform="${horizontalTransform(project, mid, front + 1.5, h + .3, 1.32)}">${deskBooks(slot)}</g>` : ''}
  </g>`;
}

const plywoodBack = `<path d="M-16.7 1.4q16.7-2.8 33.4 0l-.6 9.5q-.2 2-2.4 2.2-13.8 1.3-27.4 0-2.1-.1-2.4-2.2Z" fill="url(#ink-plywood)" stroke="#887158" stroke-width="1.25"/>
  <path d="M-14 3q14-2.1 28 0" fill="none" stroke="#ffe5ad"/>
  <path d="M-13.6 8.2h.3m26.2 0h.3" stroke="#927e62" stroke-linecap="round" stroke-width="1.6"/>`;

// Every chair has its back at the rear of the room, including empty chairs.
// Split that part off so it can occlude a seated pupil from the rear camera.
function chair(project: Project, mid: number, flip: boolean) {
  const { front, rear, pan } = chairPose;
  const scale = project(mid, rear).scale;
  const left = mid - 17, right = mid + 17;
  const uprights = strokePath(project, [[left - 1, rear + 1, 1], [left + 2, rear, 42]], [[right + 1, rear + 1, 1], [right - 2, rear, 42]]);
  const back = tubing(uprights, 3.3 * scale) + `<g transform="${upright(project(mid, rear, 44))}">${plywoodBack}</g>`;
  const frame = strokePath(project, [[left, front, 1], [left + 2, front, 27]], [[right, front, 1], [right - 2, front, 27]],
    [[left, front, 9], [right, front, 9]], [[left, front, 9], [left, rear, 9]], [[right, front, 9], [right, rear, 9]]);
  const seatPan = polygon(project, surface(left, right, front - 1, rear, pan), 'url(#ink-plywood)', `stroke="#89785e" stroke-width="${1.3 * scale}" stroke-linejoin="round"`);
  const near = flip ? front - 1 : rear;
  const lip = panel(project, left, near, right, near, pan, pan - 2, '#c89a66', `stroke="#9a825e" stroke-width="${scale}"`);
  const wrap = (drawing: string) => `<g class="ink-chair">${drawing}</g>`;
  return {
    base: wrap(shadow(project, mid, chairPose.hip, 24, 16) + (flip ? back : '') + tubing(frame, 2.65 * scale) + lip + seatPan),
    back: flip ? '' : wrap(back),
  };
}

// The hips bear weight on the plywood. Thighs extend forward under the desk,
// with shins dropping from the knees and the soles resting on the floor.
function seatedPupil(project: Project, mid: number, flip: boolean, figure: string) {
  const { hip, head, rear, pan } = chairPose;
  const anchor = project(mid, hip, head);
  const local: Project = (x, z, h) => {
    const p = project(mid + x, z, h);
    return { x: (p.x - anchor.x) / anchor.scale, y: (p.y - anchor.y) / anchor.scale, scale: p.scale / anchor.scale };
  };
  const thigh: string[] = [], shin: string[] = [];
  const limb = (path: string, width: number, fill: string) =>
    `<path d="${path}" stroke="#3b3935" stroke-width="${width}"/><path d="${path}" stroke="${fill}" stroke-width="${width - 2}"/>`;
  for (const side of [-1, 1]) {
    const knee = 41 + side * 1.5, ankle = knee + 3;
    const x = side * 9;
    const thighPath = strokePath(local, [[x, hip, pan + 4], [x + side * 3, knee, pan + 3]]);
    const calfPath = strokePath(local, [[x + side * 3, knee, pan + 3], [x + side * 4, ankle, 5]]);
    thigh.push(limb(thighPath, 10, '#575951'));
    const heel = local(x + side * 4, ankle + 1, 3);
    const toe = local(x + side * 5, ankle - 7, 3);
    const sole = strokePath(local, [[x + side * 4, ankle + 1, 3], [x + side * 5, ankle - 7, 3]]);
    const lace = { x: (heel.x + toe.x) / 2, y: (heel.y + toe.y) / 2 };
    shin.push(limb(calfPath, 8, '#50524d') +
      `<path d="${sole}" transform="translate(0 1)" stroke="#46443e" stroke-width="9.5"/>
       <path d="${sole}" stroke="#d4c9b3" stroke-width="8"/>
       <path d="M${lace.x - 2} ${lace.y}l4 .4" stroke="#858072" stroke-width="1.35"/>`);
  }
  // From behind, the opaque near edge of the seat hides the upper shins.
  const edgeY = local(0, rear, pan - 2).y;
  const calves = flip ? shin.join('') :
    `<svg x="-40" y="${edgeY}" width="80" height="65" viewBox="-40 ${edgeY} 80 65" overflow="hidden">${shin.join('')}</svg>`;
  const hips = local(0, hip, pan + 4);
  return `<g class="stu" transform="translate(${anchor.x} ${anchor.y})"><g transform="scale(${anchor.scale})"><g class="stu-in">
    <g class="seated-legs" fill="none" stroke-linecap="round" stroke-linejoin="round">${calves}${thigh.join('')}</g>
    <ellipse cx="${hips.x}" cy="${hips.y}" rx="13.8" ry="4.5" fill="#50524b" stroke="#393934"/>
    <g transform="scale(.81)"><svg x="-55" y="-55" width="110" height="94" viewBox="-55 -55 110 94" overflow="hidden">${figure}</svg></g>
  </g></g></g>`;
}

function marker(kind: 'badge' | 'chip', value: string, tone: string | undefined, cx: number, y: number) {
  // Full-width labels (attendance and assignments) take more space than scores.
  const width = Math.max(kind === 'chip' ? 30 : 24, 11 + Array.from(value).reduce((sum, c) => sum + (c.codePointAt(0)! > 255 ? 11 : 6.5), 0));
  return `<g class="${kind} ${xml(tone || '')}" transform="translate(${cx} ${y})">
    <rect class="${kind}-bg" x="${-width / 2}" y="-8.5" width="${width}" height="17" rx="8.5"/>
    <text class="${kind}-tx" y="3.8" text-anchor="middle">${xml(value)}</text></g>`;
}

function gradePlaque(grade: SeatGrade, name: ProjectedPoint, flip: boolean) {
  // Keep the plaque on this pupil's chair or desk, clear of the next row in either view.
  const y = name.y + (flip ? -42 : 8) * name.scale;
  const barWidth = 66;
  const ratio = grade.ratio;
  const scored = ratio !== undefined && Number.isFinite(ratio);
  const pass = grade.passRatio;
  const hasPass = scored && pass !== undefined && Number.isFinite(pass) && pass >= 0 && pass <= 1;
  const passX = hasPass ? svgNumber(barWidth * (pass - .5)) : 0;
  const bar = scored
    ? `<rect class="cm-grade-track" x="-33" y="17.5" width="${barWidth}" height="4.5" rx="2"/>
       <rect class="cm-grade-fill" x="-33" y="17.5" width="${svgNumber(barWidth * Math.min(1, Math.max(0, ratio)))}" height="4.5" rx="2"/>
       ${hasPass ? `<line class="cm-grade-pass" x1="${passX}" y1="16.5" x2="${passX}" y2="23"/>` : ''}`
    : '';
  const trend = grade.trend ? `<tspan class="cm-grade-trend" dx="3">${xml(grade.trend)}</tspan>` : '';
  const estimatedWidth = (s: string, size: number) => Array.from(s).reduce((total, ch) =>
    total + size * (ch.codePointAt(0)! > 255 ? 1 : .61), 0);
  const width = estimatedWidth(grade.label, 17) + (grade.trend ? 3 + estimatedWidth(grade.trend, 14) : 0);
  const fit = width > 70 ? ' textLength="70" lengthAdjust="spacingAndGlyphs"' : '';
  return `<g class="cm-seat-grade${hasPass && ratio < pass ? ' cm-grade-below' : ''}" transform="${upright({ ...name, y })}">
    <rect class="cm-grade-plate" x="-39" y="0" width="78" height="${scored ? 25 : 22}" rx="6"/>
    <text y="${scored ? 15 : 16.5}" text-anchor="middle"${fit}><tspan class="cm-grade-value">${xml(grade.label)}</tspan>${trend}</text>${bar}</g>`;
}

export function inkSeat(L: InkLayout, key: string, data: RoomData, art: FigureArt): string {
  const origin = L.worldSeat(key);
  const project: Project = (x, z, h = 0) => L.project(origin.x + x, origin.z + z, origin.height + h);
  const width = L.DW, mid = width / 2;
  const { cx, cy } = L.pos(key);
  const scale = project(mid, chairPose.hip).scale;
  const student = data.seats[key];
  const status = (student && data.views?.[student.id]) || {};
  const side = /^[LR]/.test(key);
  const classes = ['seat', student ? 'has' : 'empty', side && 'side', status.cls, !student && data.emptyCls].filter(Boolean).join(' ');
  const slot = Array.from(key).reduce((sum, letter) => sum * 13 + letter.charCodeAt(0), 0);
  const table = desk(project, width, L.flip, !!student, slot, status.grade ? undefined : status.tint);
  const seat = chair(project, mid, L.flip);
  const color = status.color || art.groupColor?.(student?.group || 0) || '#788b72';
  const person = student
    ? seatedPupil(project, mid, L.flip, L.flip ? art.studentFront(student, color) : art.studentFigure(student, color))
    : '';
  const pieces = L.flip ? seat.base + person + table : table + seat.base + person + seat.back;
  const tag = status.tag ? `<tspan class="dtag" dx="2">${xml(status.tag)}</tspan>` : '';
  const letters = Array.from(student?.name ?? ''), limit = tag ? 4 : 5;
  const displayName = letters.length > limit ? letters.slice(0, limit - 1).join('') + '…' : letters.join('');
  const label = L.flip ? project(mid, 17, 32) : project(mid, chairPose.rear, 32);
  const name = student ? `<g transform="${upright(label)}"><text class="lbl" text-anchor="middle">${xml(displayName)}${tag}</text></g>` : '';
  const add = !student ? `<g class="add" transform="${upright(project(mid, chairPose.hip, 48))}"><circle r="12" fill="#fffbed" stroke="#a29a85" stroke-dasharray="2.5 2"/>
    <path d="M-4.5 0h9M0-4.5v9" stroke="#766e5f" stroke-width="1.5" stroke-linecap="round"/></g>` : '';
  const [row, col] = key.split('-').map(Number);
  const number = side ? (key[0] === 'L' ? '讲台左' : '讲台右') : `${row + 1}-${col + 1}`;
  const corner = project(L.flip ? width - 5 : 5, L.flip ? 47 : 18, 49);
  const hitTop = L.flip ? 90 : 10, hitBottom = L.flip ? 10 : 88, hitHeight = L.flip ? 75 : 48;
  const hit: Vertex[] = [[0, hitTop, hitHeight], [width, hitTop, hitHeight], [width, hitBottom, 0], [0, hitBottom, 0]];
  return `<g class="${xml(classes)}" data-seat="${xml(key)}"${student ? ` data-sid="${xml(student.id)}"` : ''}>
    ${student?.name ? '<title>' + xml(student.name + (status.grade ? ' · ' + status.grade.description : '')) + '</title>' : ''}
    ${polygon(project, hit, 'transparent', 'class="hit"')}
    ${pieces}${name}${add}
    ${data.seatNos ? `<g transform="${upright(corner)}"><text class="seatno" y="-2" style="fill:#665f55;paint-order:stroke;stroke:#f5f1eb;stroke-width:2">${number}</text></g>` : ''}
    ${status.grade ? gradePlaque(status.grade, label, L.flip) : status.badge ? marker('badge', status.badge, status.badgeTone, cx + width * scale * .27, cy - 18 * scale) : ''}
    ${status.chip ? marker('chip', status.chip, status.chipTone, cx, cy + 1) : ''}
  </g>`;
}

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

export function inkLectern(L: InkLayout, data: RoomData, art: FigureArt): string {
  const teacher = data.teacher || {};
  const mid = L.W / 2, center = mid + 16;
  const stage: Project = (x, z, h = 0) => L.project(x, z, daisHeight + h);
  const project: Project = (x, z, h) => stage(center + x, z+12, h);
  const teacherHead = stage(mid - 101, 65, 68);
  const body = L.flip ? art.teacherBack(teacher) : art.teacherFigure(teacher);
  const teacherPart = `<g class="teacher${L.flip ? ' back' : ''}">
    ${shadow(stage, mid-101, 65, 27, 9)}
    <g transform="${upright(teacherHead)}"><rect x="-39" y="-40" width="84" height="109" rx="12" fill="transparent"/>
    <g class="t-in" transform="scale(.78)">${body}</g></g></g>`;
  const high = 61, front = 37, rear = 71;
  const near = L.flip ? front + 3 : rear - 3, topNear = L.flip ? front : rear;
  const edge = `stroke="#968575" stroke-width="${1.4 * project(0, near).scale}" stroke-linejoin="round"`;
  const cabinetSide = (x: number) => panel(project, x, front + 3, x, rear - 3, high - 4, 2, '#cdc1b3', edge);
  const cabinetFace = panel(project, -69, near, 69, near, high - 4, 2, 'url(#ink-lectern)', edge);
  const cabinetDetail = `<g transform="${upright(project(0,near,high-4))}">
    ${L.flip ? `<g transform="translate(0 -13)">${cabinetShelf}</g>` :
      '<path d="M-57 4v42m114-42v42M-61 50h122" stroke="#c5b7a7" stroke-width="1.3" fill="none"/>'}
    <text class="plate" y="${L.flip ? 50 : 32}" text-anchor="middle" fill="#645d56">${xml(teacher.label || '')}</text></g>`;
  const desktop = polygon(project, surface(-75, 75, front, rear, high), 'url(#ink-beech)', edge);
  const lip = panel(project, -75, topNear, 75, topNear, high, high - 4, '#cca67a', edge);
  const notebook = `<g transform="${horizontalTransform(project,-58,43,high+.5)}">
    <rect width="26" height="18" x="1" y="1.5" rx="1.7" fill="#fff1d8" stroke="#a98c70"/>
    <rect width="26" height="17" rx="1.5" fill="#d28e78" stroke="#aa7f69"/>
    <path d="M3 2v13m4-10h12" stroke="#ffe5bd" stroke-width="1.3"/></g>`;
  const laptop = `<g transform="${horizontalTransform(project,0,49,high+.8)}"><rect x="-10" y="0" width="44" height="16" rx="2" fill="#b8b8bb" stroke="#71757f"/>
    <path d="M-6 4h36M-6 7h36" stroke="#8c8c94" stroke-width="1.3"/><rect x="7" y="10" width="11" height="3" rx="1" fill="#c7c8c9"/></g>
    <g transform="${upright(project(12,64,high+1))}"><g transform="translate(-11 1)">${laptopLid}${L.flip ? laptopScreen : ''}</g></g>`;
  const pencils = `<g transform="${upright(project(54,55,high+1))}">
    <path d="m-3-7-2-12m6 12 3-13" fill="none" stroke="#6f8f9b" stroke-width="2.6" stroke-linecap="round"/>
    <path d="M1-7-.6-21" stroke="#d49352" stroke-width="2.3" stroke-linecap="round"/>
    <path d="M-7-10q7-2 14 .1L5 0Q.3 2.8-5.4-.3Z" fill="#efd3a2" stroke="#a88e70" stroke-width="1.2"/></g>`;
  const deskPart = `<g class="ink-lectern">${shadow(project,0,57,83,23)}
    ${cabinetSide(-69)}${cabinetSide(69)}${cabinetFace}${cabinetDetail}${lip}${desktop}
    ${notebook}${laptop}${pencils}</g>`;
  return finishes + (L.flip ? deskPart + teacherPart : teacherPart + deskPart);
}
