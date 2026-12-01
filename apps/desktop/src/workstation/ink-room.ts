import type { ClassroomHonors } from './ink-honors';
import { inkArchitecture } from './ink-architecture';
import { inkBoard, rearBulletin, type InkBoardSceneData } from './ink-board';
import { inkCorners } from './ink-corners';
import { inkSeat, inkLectern, seatFloorShadow } from './ink-furniture';
import { inkLayout, writingWall, type InkLayout } from './ink-layout';

export { inkLayout };

type Bulletin = {
  lTitle?: string; stars?: { name: string; pts?: number }[];
  rTitle?: string; bdays?: { name: string; date?: string }[]; hideRightBoard?: boolean;
};
type Scene = Parameters<typeof inkSeat>[2] & Parameters<typeof inkCorners>[1] & InkBoardSceneData & {
  rows: number; pairs: number; per: number; extra: number; side: { l: number; r: number }; flip: boolean;
  honors?: ClassroomHonors; rowColumns?: number[]; board?: InkBoardSceneData['board'] & Bulletin;
};
type Art = Parameters<typeof inkSeat>[3] & { layout: typeof inkLayout };

function xml(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function wallClock(L: InkLayout) {
  const x = L.W / 2, y = L.FRONT - 234, r = Math.min(16, L.W * .018);
  const marks = Array.from({ length: 12 }, (_, i) =>
    `<path d="M${x} ${y-r+2.3}v2.2" transform="rotate(${i*30} ${x} ${y})"/>`).join('');
  return `<g class="clock" data-cx="${x}" data-cy="${y}" pointer-events="none" aria-hidden="true">
    <circle cx="${x}" cy="${y+1.7}" r="${r+1}" fill="#a3a6a5" opacity=".38"/><circle cx="${x}" cy="${y}" r="${r}" fill="#fffcf3" stroke="#828d88" stroke-width="1.7"/>
    <g stroke="#7e8278" stroke-width="1.1">${marks}</g>
    <g stroke="#374d48" stroke-linecap="round"><path class="clock-h" d="M${x} ${y}v-${r*.48}" stroke-width="2.1"/>
    <path class="clock-m" d="M${x} ${y}v-${r*.73}" stroke-width="1.45"/></g><circle cx="${x}" cy="${y}" r="1.8" fill="#a56b45"/></g>`;
}

function notices(L: InkLayout, data: Scene) {
  if (data.publicRoom || !data.honors) return '';
  const width = Math.min(200, L.W * .27);
  return (['week','month'] as const).map((period, index) => {
    const title = period === 'week' ? '本周之星' : '本月之星';
    const winners = data.honors![period].slice(0,3);
    const accent = index ? '#487777' : '#a15e39';
    const x = L.W/2 + (index ? 29 : -29-width);
    const y = L.FRONT - 257;
    const text = winners.map(s => s.name).join('、') || '暂无获星同学';
    const limit = Math.floor((width-38)/11);
    const label = Array.from(text).length > limit ? Array.from(text).slice(0,limit-1).join('')+'…' : text;
    return `<g class="wall-board cm-wall-fixture" role="button" tabindex="0" aria-label="${title}，查看积分" data-sact="cm-honors-${period}" transform="translate(${x} ${y})">
      <title>${xml(title+' · '+text)}</title><rect x="2" y="3" width="${width}" height="46" rx="2" fill="#938675" opacity=".22"/>
      <rect width="${width}" height="46" rx="2" fill="#e0c49b" stroke="#9d8569"/><rect x="3" y="3" width="${width-6}" height="40" fill="#fff4d9" stroke="#c9aa77"/>
      <g transform="translate(18 18)"><path d="m-7 4-3 16 7-3 4 4 4-16" fill="${accent}"/><circle r="10" fill="#ddbd78" stroke="#ac8746"/><path d="m0-6 1.7 4 4.6.3-3.5 2.9 1.1 4.4L0 3.2l-3.9 2.4 1.1-4.4-3.5-2.9 4.6-.3Z" fill="#ffefb3"/></g>
      <text x="34" y="19" font-size="14" font-weight="700" fill="${accent}">${title}</text>
      <text x="34" y="35" font-size="11" fill="#524939">${xml(label)}</text></g>`;
  }).join('');
}

function birthdaySlip(L: InkLayout, data: Scene) {
  const board = data.board;
  if (data.publicRoom || board?.hideRightBoard || !board?.bdays?.length) return '';
  const names = board.bdays.map(s => s.name).join('、');
  const title = board.rTitle || '本月寿星';
  const width = Math.min(204,(L.W-writingWall(L.W).board)/2 - 48);
  const summary = board.bdays.slice(0,2).map(s => s.name).join('、');
  const chars = Math.floor((width-18)/14);
  const preview = Array.from(summary).length > chars ? Array.from(summary).slice(0,chars-1).join('')+'…' :
    summary + (board.bdays.length>2 ? '…' : '');
  return `<g class="cm-wall-fixture" role="button" tabindex="0" data-sact="cm-wall-roster" aria-label="${xml(title)}，查看名单" transform="translate(${L.WT + 12} ${L.FRONT-252})">
    <title>${xml(title+' · '+names)}</title><rect x="1" y="2" width="${width}" height="57" rx="2" fill="#b3a6a0" opacity=".3"/>
    <rect width="${width}" height="57" rx="2" fill="#fff3e9" stroke="#c8ad99"/><circle cx="${width/2}" cy="2" r="2" fill="#a76959"/>
    <text x="9" y="24" font-weight="700" font-size="17" fill="#935c4e">${xml(title)}</text>
    <text x="9" y="46" font-size="14" fill="#625448">${xml(preview)}</text></g>`;
}

function teachingWall(L: InkLayout, data: Scene) {
  // The teaching wall is behind the camera when looking out from the lectern.
  if (L.flip) {
    const p = L.project(L.W/2,L.depth,0);
    return `<g data-room-wall="rear-fixtures" transform="translate(${p.x} ${p.y}) scale(${p.scale})">${rearBulletin(L.W,data,data.duty)}</g>`;
  }
  const origin = L.project(0, 0, L.FRONT);
  return `<g data-room-wall="teaching-fixtures" transform="translate(${origin.x} ${origin.y}) scale(${origin.scale})">` +
    wallClock(L) + notices(L, data) + birthdaySlip(L, data) + inkBoard(L, data) + '</g>';
}

export function inkScene(data: Scene, art: Art) {
  const L = art.layout(data.rows, data.pairs, data.extra, data.per, data.side, data.flip);
  const row = (keys: string[], side = false) => `<g class="row${side ? ' side-row' : ''}">${keys.map(key => inkSeat(L, key, data, art)).join('')}</g>`;
  const sideKeys = [...Array.from({ length: L.side.l }, (_, n) => 'L'+n), ...Array.from({ length: L.side.r }, (_, n) => 'R'+n)];
  const rowKeys = Array.from({ length: data.rows }, (_, i) => {
    const r = L.flip ? data.rows - i - 1 : i;
    const count = data.rowColumns?.[r] ?? data.pairs * data.per;
    return Array.from({ length: count }, (_, n) => r + '-' + (L.flip ? count-n-1 : n));
  });
  const rows = rowKeys.map(keys => row(keys)).join('');
  const shade = [...sideKeys, ...rowKeys.flat()].map(key => seatFloorShadow(L, key)).join('');
  const seatsByLectern = sideKeys.length ? row(sideKeys, true) : '';
  const podium = inkLectern(L, data, art);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" class="scene-svg ink-classroom${L.flip ? ' flip' : ''}" width="${L.W}" height="${L.H}" viewBox="0 0 ${L.W} ${L.H}">` +
    inkArchitecture(L) + '<g class="cm-floor-shadows" color="#686075" opacity=".16" pointer-events="none" aria-hidden="true">' + shade + '</g>' + teachingWall(L, data) + inkCorners(L, data) +
    (L.flip ? rows + seatsByLectern + podium : podium + seatsByLectern + rows) + '<g class="fx-layer"></g></svg>';
  return { svg, L };
}
