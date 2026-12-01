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

function pennant(L: InkLayout) {
  const margin = (L.W-writingWall(L.W).board)/2;
  const x = L.W-margin/2-10, y = L.FRONT-258;
  return `<g class="cm-class-pennant" transform="translate(${x} ${y}) scale(.76)" pointer-events="none">
    <title>班级锦旗 · 争创流动红旗</title>
    <path d="M-50 4 0-11 50 4" fill="none" stroke="#977044" stroke-width="1.6"/>
    <path d="M-48 6H48V54L0 71-48 54Z" fill="#a89585" opacity=".28" transform="translate(2 2)"/>
    <path d="M-48 5H48V54L0 71-48 54Z" fill="#a93834" stroke="#8f3630"/>
    <path d="M-44 7H44V51L0 66-44 51Z" stroke="#e2bd71" fill="none"/>
    <path d="M-48 54 0 71 48 54" fill="none" stroke="#d5a951" stroke-width="4"/>
    <path d="M-53 4H53" stroke="#9b7447" stroke-width="5" stroke-linecap="round"/>
    <g fill="#fff0bd" text-anchor="middle" font-family="STKaiti,KaiTi,serif" font-weight="700">
      <text y="22" font-size="12">争 创</text><text y="46" font-size="20">流动红旗</text></g>
    <path d="m-48 54-2 9m50 7v9m48-25 2 9" stroke="#d3a74d" stroke-width="3" stroke-linecap="round"/></g>`;
}

function notices(L: InkLayout, data: Scene) {
  if (data.publicRoom || !data.honors) return '';
  const width = Math.min(200, L.W * .27);
  return (['week','month'] as const).map((period, index) => {
    const title = period === 'week' ? '本周之星' : '本月之星';
    const winners = data.honors![period].slice(0,3);
    const accent = index ? '#805145' : '#88492f';
    const x = L.W/2 + (index ? 29 : -29-width);
    const y = L.FRONT - 257;
    const text = winners.map(s => s.name).join('、') || '暂无获星同学';
    const limit = Math.floor((width-38)/11);
    const label = Array.from(text).length > limit ? Array.from(text).slice(0,limit-1).join('')+'…' : text;
    return `<g class="wall-board cm-wall-fixture" role="button" tabindex="0" aria-label="${title}，查看积分" data-sact="cm-honors-${period}" transform="translate(${x} ${y})">
      <title>${xml(title+' · '+text)}</title><rect x="2" y="3" width="${width}" height="46" rx="2" fill="#938675" opacity=".22"/>
      <rect width="${width}" height="46" rx="2" fill="#ad6948" stroke="#955c3d"/><rect x="3" y="3" width="${width-6}" height="40" fill="#fff1cf" stroke="#e1bc76"/>
      <path d="M7 12V7H22m${width-44} 0h15v5M7 34v5h15m${width-44} 0h15v-5" stroke="#c49a55" fill="none"/>
      <text x="${width-9}" y="25" text-anchor="end" font-size="13" font-family="STKaiti,KaiTi,serif" font-weight="700" fill="#ac5044">奖状</text>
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
  const birthday = title === '本月寿星';
  const chars = Math.max(2, Math.floor((width-24)/14));
  const letters = Array.from(names);
  const preview = letters.length > chars ? letters.slice(0,chars-1).join('')+'…' : names;
  const spine = birthday ? '#a36554' : '#537267';
  const mark = birthday ? (new Date().getMonth()+1)+'月' : '★';
  return `<g class="cm-wall-fixture" role="button" tabindex="0" data-sact="cm-wall-roster" aria-label="${xml(title)}，查看名单" transform="translate(${L.WT + 12} ${L.FRONT-249})">
    <title>${xml(title+' · '+names)}</title>
    <rect x="2" y="3" width="${width}" height="58" rx="3" fill="#8a7564" opacity=".28"/>
    <rect width="${width}" height="58" rx="3" fill="#fff6df" stroke="#b29e80"/>
    <path d="M1 3Q1 1 4 1H${width-3}V23H1Z" fill="${spine}"/>
    <g fill="none" stroke="#735f4f" stroke-width="2.5" stroke-linecap="round"><path d="M12 5v-7q0-4 4-4m${width-32} 11v-7q0-4 4-4"/></g>
    <text x="9" y="17" font-size="13" fill="#fff4d9" font-weight="700">${mark}</text>
    <text x="${width-9}" y="17" text-anchor="end" font-size="15" font-weight="650" fill="#fff4d9">${xml(title)}</text>
    <text x="10" y="45" font-size="15" fill="#51483e">${xml(preview)}</text><path d="M3 55h${width-6}" stroke="#e1ceb0"/></g>`;
}

function teachingWall(L: InkLayout, data: Scene) {
  // The teaching wall is behind the camera when looking out from the lectern.
  if (L.flip) {
    const p = L.project(L.W/2,L.depth,0);
    return `<g data-room-wall="rear-fixtures" transform="translate(${p.x} ${p.y}) scale(${p.scale})">${rearBulletin(L.W,data,data.duty)}</g>`;
  }
  const origin = L.project(0, 0, L.FRONT);
  return `<g data-room-wall="teaching-fixtures" transform="translate(${origin.x} ${origin.y}) scale(${origin.scale})">` +
    wallClock(L) + notices(L, data) + birthdaySlip(L, data) + pennant(L) + inkBoard(L, data) + '</g>';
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
