import { dutyCard } from './room-corners';

type Duty = Parameters<typeof dutyCard>[3];
type Layout = {
  W: number; H: number; WT: number; gx0: number; gx1: number; FRONT: number; flip: boolean;
  DW?: number; ROW?: number; side?: { l: number; r: number };
  pos?(key: string): { x: number; y: number; cy: number; t?: number };
};
type Scene = { publicRoom?: boolean; duty?: Duty | null };

const wood = '#e2bf94';
const woodEdge = '#9b8064';
const bookColors = ['#a6b6ad', '#b6b3c5', '#cf9b83', '#e7ca91', '#89a5af', '#b7bb8b', '#d3af9a'];
const shelves = `<defs>
  <linearGradient id="ink-shelf-board" x2=".3" y2="1">
    <stop stop-color="#f5ddba"/><stop offset=".55" stop-color="#e7c59c"/><stop offset="1" stop-color="#d1a979"/>
  </linearGradient>
  <linearGradient id="ink-bucket-glaze" x2="1" y2=".1">
    <stop stop-color="#759bab"/><stop offset=".24" stop-color="#bbd4d8"/><stop offset=".72" stop-color="#91b6c3"/><stop offset="1" stop-color="#678da0"/>
  </linearGradient>
</defs>`;

function bookRow(y: number, volumes: number[], offset: number) {
  let x = 4;
  return volumes.map((height, i) => {
    const width = 4.5 + (i + offset) % 4;
    const left = x;
    x += width + 1;
    return `<g transform="translate(${left} ${y - height})">
      <rect width="${width}" height="${height}" rx=".9" fill="${bookColors[(i + offset) % bookColors.length]}" stroke="#927f6e" stroke-width=".7"/>
      <path d="M1.1 2h${width - 2.2}m0 ${height - 5.5}H1.1" stroke="#f1e7cf" stroke-width=".9" fill="none"/>
    </g>`;
  }).join('');
}

const foliage = `<g stroke-linecap="round">
  <path d="M0 1q1-14-9-19m10 17q3-18 11-24M.2-1q-.8-20 3.5-29" stroke="#7c8565" stroke-width="1.2" fill="none"/>
  <g fill="#98ac76" stroke="#7b8e62" stroke-width=".8">
    <path d="M-1-4q-9 2-13-7 8-2 13 7ZM-4-12q-9-1-10-8 8-.2 10 8ZM0-11q-7-6-5-13 6 3 5 13Z"/>
    <path d="M3-16q-1-9 5-14 4 7-5 14ZM8-17q4-9 12-8-2 8-12 8ZM4-9q6-8 13-5-4 6-13 5Z"/>
  </g><path d="M-7 0q6-2 14 0L5 11q-5 2-10-.4Z" fill="#dfbea1" stroke="#9d8d75"/>
  <path d="M-6.4 2q6.5 1.2 12.8 0" fill="none" stroke="#f5d8b4"/>
</g>`;

const shelf = `<path d="M-68-69-55-63v65l-13-8Z" fill="#d6b086" stroke="${woodEdge}" stroke-width="1.3"/>
  <path d="M-68-69-.7-106.4 13-99.5-55-62.3Z" fill="#f6dfbe" stroke="${woodEdge}" stroke-width="1.3"/>
  <g transform="matrix(.86 -.47 0 1 -55 -63)">
    <rect width="79" height="66" fill="url(#ink-shelf-board)" stroke="${woodEdge}" stroke-width="1.5"/>
    <rect x="3" y="4" width="73" height="26" rx="1" fill="#b29677"/>
    <rect x="3" y="34" width="73" height="27" rx="1" fill="#b99c7c"/>
    ${bookRow(29, [20, 22, 16, 21, 18, 20], 1)}
    <path d="m50 28-4-18 5-1 5.2 18Z" fill="#d1b08a" stroke="#95856d"/>
    <rect x="58" y="15" width="15" height="14" rx="1.7" fill="#a3b3aa" stroke="#7a8b81"/><rect x="62" y="18.5" width="6" height="2.7" rx=".8" fill="#eee7d6"/>
    ${bookRow(60, [21, 19, 23, 18, 20, 21, 16, 22, 17, 18], 3)}
    <path d="M2 30.5h75v3H2Zm0 30h75v3H2Z" fill="${wood}" stroke="${woodEdge}" stroke-width=".8"/>
  </g>
  <g transform="translate(-6 -103) scale(.72)">${foliage}</g>
  <g transform="translate(-46 -77) rotate(-26)">
    <rect width="24" height="7" rx="1" fill="#abc1c0" stroke="#929b91"/>
    <rect x="2" y="-2.8" width="21" height="4" rx=".8" fill="#e5d2ad" stroke="#aba18e"/>
  </g>`;

const readingChair = `<path d="M-24-20 33-44q3-1.2 6 .5L63-28q2 1.5-.3 3L5-1.3q-2 1-4.6-.5L-24-17q-2-1.4 0-3Z" fill="#eee0ca" stroke="#d9cbb8"/>
  <path d="M-16-18 4-7l49-19" stroke="#f8ebd6" fill="none" stroke-width="1.6"/>
  <path d="M0-39-2-17m37-31 1 20M9-30l-1 20m35-32 1 19" fill="none" stroke="#9d8060" stroke-width="3.5" stroke-linecap="round"/>
  <path d="M3-42-1-59q-.9-5 3.7-7l22.8-8q4.5-1.5 6.2 3L37-54Z" fill="#b2bd9d" stroke="#86917e" stroke-width="1.2"/>
  <path d="m3-63 20.4-7.5q4.2-1.5 5.3 1.6l3.2 11q-16 4-27 9Z" fill="#c4cbaa"/>
  <path d="M.5-41 30-53l13 8.4q2.1 1.8-.2 3.7L11.5-27q-2 1-4.2-.4L-.3-36q-2.4-3 .8-5Z" fill="#a6b298" stroke="#87927d"/>
  <path d="M3-41q8-2.6 23-9l11.8 6.9-29.2 12.8Z" fill="#c2c8ab"/>
  <path d="M-4-42q-.8-2.6 1.7-3.9L1-47l11 7.2q2.5 1.6.1 3.3l-4.6 2.1Zm32-13.2 3.8-1.6 12.2 7.3q2.1 1.4-.3 2.8l-3.4 1.6Z" fill="#e2be93" stroke="#a28b70"/>
  <g transform="translate(21 -43) rotate(-18)"><path d="M-8-.6q4-2 8-.1 3.8-1.5 8-.1l1.2 6.5q-5-1.2-8.4.3-4-1.4-8-.2Z" fill="#fff5de" stroke="#ad9d81" stroke-width=".9"/><path d="m0 .1.8 5.4" fill="none" stroke="#c8b79d"/></g>`;

// Rear right wall: x advances toward the camera as the long drip tray runs
// down the wall. Each handle's bottom meets the same projected floor plane.
const cleaners = `<g stroke-linejoin="round">
  <path d="m-10-81 17-11 37 77-16 13Z" fill="#aaa9aa" opacity=".35" transform="translate(2 5)"/>
  <path d="m-10-82 17-11 37 78v5l-15 10-39-77Z" fill="#b3bfc2" stroke="#848f96" stroke-width="1.3"/>
  <path d="m-10-82 17-11 37 78-15 10Z" fill="#d6dbd9" stroke="#929ba0"/>
  <path d="m-5.5-81 11-7.5L38-15.6l-7.8 5.2Z" fill="#c4cfd1" stroke="#afbabe" stroke-width=".8"/>
  <path d="m5.1-169.2 32.3 66.7q1.4 2.2.7 5.2l-2.5 2.1-32.8-66.5Z" fill="#c4a17b" stroke="#95806e" stroke-width="1.3"/>
  <path d="m5.1-169.2 2.7-1.3 32.4 66.8-2.8 1.2Z" fill="#f4d9b5" stroke="#b49b80" stroke-width=".8"/>
  <g fill="#798891" stroke="#657783" stroke-width=".8">
    <ellipse cx="7" cy="-161" rx="1.2" ry="1.8"/><ellipse cx="34" cy="-105.5" rx="1.2" ry="2"/>
  </g>
  <path d="M11-153v4q-2 2-3-.3m12 11.2v4q-2 2-3-.4m8.8 7.6v9q-2 2-3-.2" fill="none" stroke="#71868b" stroke-width="2" stroke-linecap="round"/>
  <g transform="translate(41 -27)">
  <path d="m-30-124-3 64" stroke="#738b91" stroke-width="3.6" stroke-linecap="round"/>
  <path d="m-31.2-121.5-3 57" stroke="#b9c5c1" stroke-width="1" stroke-linecap="round"/>
  <path d="m-39-64 9 3.4 3.2 10-18-7Z" fill="#afbcc1" stroke="#839097"/>
  <path d="m-43-59 13 5.3-1.1 3.8-14-5.7Z" fill="#969c9c"/>
  </g><g transform="translate(28 -17)">
  <path d="m-9-112-6 66" stroke="#ac9376" stroke-width="3.8" stroke-linecap="round"/>
  <path d="m-8.7-111.4.6-7.3" stroke="#769783" stroke-width="4" stroke-linecap="round"/>
  <path d="m-17-51 5.5 2.2 1.4 7.3-10.8-4.2Z" fill="#a78659" stroke="#84715c"/>
  <path d="m-20-46 10.2 4.1 5.9 12.4q-11.4-1.3-23-10.3Z" fill="#e4bd81" stroke="#ad9167"/>
  <path d="m-17.6-43-4.5 7m7-5.5-2 8.3m5-7.5.8 8.6m2.3-6.5 2.7 7.8" fill="none" stroke="#c29d6c"/>
  </g><g transform="translate(13 -10)">
  <path d="m12-98-2.3 66" stroke="#9ba8a5" stroke-width="3.6" stroke-linecap="round"/>
  <path d="m12-99 .3-7.5" stroke="#6b9581" stroke-width="4.2" stroke-linecap="round"/>
  <path d="m6-38 8 4.6v6.3l-10.5-5.5Z" fill="#829d92" stroke="#768d83"/>
  <g stroke="#a3aaac" fill="none" stroke-width="2" stroke-linecap="round">
    <path d="M5-32q-2 8-9 9m11-8q.3 10-6 10m8-9q1 7-2 12m4-11q3 9 0 12m2-10q3 9 2 12"/>
  </g>
  </g>
  <path d="M17-32q7-7 22 .6l-2.2 18.5q-10 6.4-17.8-2.5Z" fill="url(#ink-bucket-glaze)" stroke="#708d9d" stroke-width="1.3"/>
  <ellipse cx="27.8" cy="-32" rx="11.4" ry="4.5" fill="#9abec9" stroke="#6c899a"/>
  <ellipse cx="27.8" cy="-31.8" rx="8.4" ry="2.5" fill="#779fae"/>
  <path d="M17.1-31q-.8-14.5 9.8-14.2 8.6.2 11.6 13.4" stroke="#849aa1" fill="none" stroke-width="1.6"/>
  <path d="M20.2-27.3 22-17q1 2 3.4 2.4" stroke="#c4d8da" fill="none" stroke-width="1.2" stroke-linecap="round"/>
</g>`;

const english = `<rect x="2" y="3" width="87" height="77" rx="3.5" fill="#a29b98" opacity=".20"/>
  <rect width="87" height="77" rx="3.5" fill="#d9b68a" stroke="#978574" stroke-width="1.4"/>
  <rect x="3.4" y="3.4" width="80.2" height="70.2" rx="2.4" fill="#87a8b5" stroke="#b59878"/>
  <path d="M6 7h75v2H6Z" fill="#abc3c9" opacity=".65"/>
  <text x="43.5" y="21" text-anchor="middle" fill="#fff8e9" font-size="13.5" font-weight="650" font-family="sans-serif">English</text>
  <text x="43.5" y="36" text-anchor="middle" fill="#fff8e9" font-size="13.5" font-weight="650" font-family="sans-serif">Corner</text>
  <g transform="translate(10 41) rotate(-4 14 12)"><rect width="28" height="26" rx="2" fill="#f6ebd7" stroke="#a3a499"/>
    <path d="M14 5q-1-2.7 1-4" stroke="#8f8268" fill="none"/><path d="M14 6q-5-3-7 1-2 4 2 8 3 2 5 .2 3.4 1.7 6-4 2.8-7-6-5.2Z" fill="#d58e78"/>
    <text x="14" y="23" text-anchor="middle" fill="#676765" font-size="6.8">apple</text></g>
  <g transform="translate(47 40.5) rotate(3 14 12)"><rect width="28" height="26" rx="2" fill="#e7ede9" stroke="#9ba7a7"/>
    <path d="M5 10q0-3.6 4.4-3.1Q10 2 14 2.8q4.5.6 4.3 4 4.1-.4 4.1 3.8 0 2.5-3.4 2.9H8.4Q5.3 13.5 5 10Z" fill="#fffaf0" stroke="#acc4c9"/>
    <text x="14" y="23" text-anchor="middle" fill="#626c73" font-size="6.8">cloud</text></g>
  <g fill="#b4aa9b"><circle cx="4" cy="4" r="1"/><circle cx="83" cy="4" r="1"/></g>`;

function privateAction(data: Scene, action: string, label: string) {
  return data.publicRoom ? '' : ` data-sact="${action}" tabindex="0" role="button" cursor="pointer" aria-label="${label}"`;
}

// A short, single-desk layout can put the outer lectern seat in a side
// aisle. Use that seat's actual projected band when hanging nearby artwork.
function wingInAisle(L: Layout, screenRight: boolean, aisle: number) {
  const right = screenRight !== L.flip;
  const count = right ? L.side?.r : L.side?.l;
  if (!count || !L.pos) return;
  const p = L.pos((right ? 'R' : 'L') + (count - 1));
  if (screenRight ? p.x + (L.DW ?? 92) < L.W - aisle : p.x > aisle) return;
  const y = p.t ?? p.y;
  return { top: y - 5, bottom: Math.max(y + (L.ROW ?? 112) + 4, p.cy + 69) };
}

export function inkCorners(L: Layout, data: Scene): string {
  const flipped = L.flip;
  const leftWidth = flipped ? L.W - L.gx1 : L.gx0;
  const rightWidth = flipped ? L.gx0 : L.W - L.gx1;
  const bookWidth = flipped ? rightWidth : leftWidth;
  const cleanWidth = flipped ? leftWidth : rightWidth;
  const angle = flipped ? -1 : 1;
  const sharedDuty = data.duty && (!data.publicRoom || data.duty.readOnly) ? data.duty : undefined;
  const signWidth = cleanWidth >= 230 ? 150 : 136;
  const signRows = 5;
  const signHeight = sharedDuty ? 44 + 21 * Math.max(1, Math.min(signRows, Math.ceil(sharedDuty.names.length / 2))) : 0;
  const floorY = flipped ? L.FRONT + 127 : L.H - L.WT - 19;
  const cleanWing = wingInAisle(L, !flipped, cleanWidth);
  const bookWing = wingInAisle(L, flipped, bookWidth);
  const bookY = flipped && bookWing ? Math.min(floorY, bookWing.top - 9) : floorY;
  const cleanY = (flipped && cleanWing ? Math.min(floorY, cleanWing.top - 9) : floorY) - 2;
  const bookScale = Math.min(1.14, (bookWidth - L.WT - 15) / 138,
    !flipped && bookWing ? (bookY - bookWing.bottom - 8) / 132 : Infinity) * (flipped ? .86 : 1);
  const cleanScale = Math.min(1.07, (cleanWidth - L.WT - 18) / 137,
    !flipped && cleanWing ? (cleanY - cleanWing.bottom - 8) / (177 + signHeight) : Infinity) * (flipped ? .89 : 1);
  const bookEdge = L.WT + 6 + 68 * bookScale;
  const cleanEdge = L.WT + 8 + 48 * cleanScale;
  const bookX = flipped ? L.W - bookEdge : bookEdge;
  const cleanX = flipped ? cleanEdge : L.W - cleanEdge;
  const book = `<g data-room-corner="图书角"${privateAction(data, 'cm-room-book', '打开图书角')} transform="translate(${bookX} ${bookY}) scale(${bookScale})">
    <title>图书角</title><g transform="scale(${angle} 1)">${shelf}${readingChair}</g></g>`;

  let sign = '';
  if (sharedDuty) {
    // Mount the board just above the far hook, with its face turned into
    // the aisle. The lettering remains upright in both camera directions.
    const faceScale = Math.min(.94, (cleanWidth - L.WT - 17) / (signWidth * cleanScale));
    const x = flipped ? -42 : 42 - signWidth * faceScale;
    const tilt = angle * 7;
    sign = `<g transform="translate(${x} ${-170 - signHeight * faceScale}) skewY(${tilt}) scale(${faceScale})">
      <path d="M12 2v-5m${signWidth - 24} 5v-5" fill="none" stroke="#9a8a75" stroke-width="2.5" stroke-linecap="round"/>
      ${dutyCard(0, 0, signWidth, sharedDuty, signRows)}</g>`;
  }
  // The roster and the tool hooks share the same rack. The posts visibly
  // connect the board to the near and far corners of the drip tray.
  const uprights = sharedDuty ? `<g fill="none" stroke-linecap="round">
    <path d="M6 -181V-81M35 -166V-14" stroke="#8d9996" stroke-width="4"/>
    <path d="M5.4 -180V-82M34.4 -165V-15" stroke="#d2d8cf" stroke-width="1.5"/>
    <path d="M4 -81l5 2m23 65 6 2" stroke="#899591" stroke-width="2.5"/></g>` : '';
  const clean = `<g data-room-corner="卫生角" transform="translate(${cleanX} ${cleanY}) scale(${cleanScale})">
    <title>卫生角</title><g transform="scale(${angle} 1)">${uprights}${cleaners}</g>${sign}</g>`;

  const englishSpace = flipped ? leftWidth : rightWidth;
  const plaqueScale = Math.min(1.08, (englishSpace - L.WT - 30) / 95, flipped ? 1.08 : L.W * .108 / 87);
  const englishX = flipped ? L.WT + 9 : L.W * .79 - 43.5 * plaqueScale;
  const englishY = flipped
    ? Math.min(L.H - L.WT - 80 * plaqueScale - 3, Math.max(L.H - L.WT - 161, (cleanWing?.bottom ?? 0) + 8 + 32 * plaqueScale))
    : L.FRONT - 35 - 77 * plaqueScale;
  const plaque = `<g data-room-corner="英语角"${privateAction(data, 'cm-room-english', '打开英语角')} transform="translate(${englishX} ${englishY}) skewY(${flipped ? -19 : 0}) scale(${plaqueScale})"><title>英语角</title>${english}</g>`;
  return shelves + plaque + book + clean;
}
