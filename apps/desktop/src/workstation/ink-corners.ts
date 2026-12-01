import './ink-corners.css';
import type { InkLayout } from './ink-layout';
import { dutyCard } from './room-corners';

type Duty = Parameters<typeof dutyCard>[3];
type Scene = { publicRoom?: boolean; duty?: Duty | null };
type Point = [x: number, z: number, height: number];
type FaceColors = [side: string, end: string, top: string];

const oak: FaceColors = ['#c59869', '#d9b486', '#f2d6ab'];
const bookColors = ['#799992', '#c68266', '#a4a3b6', '#c9a462', '#8dabb9', '#a7ab80'];
const number = (n: number) => String(+n.toFixed(2));

function coords(L: InkLayout, point: Point) {
  const { x, y } = L.project(...point);
  return `${number(x)},${number(y)}`;
}

function face(L: InkLayout, fill: string, points: Point[], stroke = '#9b836a', width = .9) {
  return `<polygon points="${points.map(p => coords(L, p)).join(' ')}" fill="${fill}" stroke="${stroke}" stroke-width="${width}" stroke-linejoin="round"/>`;
}

function line(L: InkLayout, points: Point[], color: string, width: number) {
  return `<polyline points="${points.map(p => coords(L, p)).join(' ')}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
}

function box(L: InkLayout, [x0, z0, h0]: Point, [x1, z1, h1]: Point, colors: FaceColors, stroke = '#a18667', width = .85) {
  const x = x1 < L.W / 2 ? x1 : x0;
  const z = L.flip ? z0 : z1;
  return face(L, colors[0], [[x,z0,h0],[x,z1,h0],[x,z1,h1],[x,z0,h1]], stroke, width) +
    face(L, colors[1], [[x0,z,h0],[x1,z,h0],[x1,z,h1],[x0,z,h1]], stroke, width) +
    face(L, colors[2], [[x0,z0,h1],[x1,z0,h1],[x1,z1,h1],[x0,z1,h1]], stroke, width);
}

function bookcase(L: InkLayout) {
  const x = L.WT+5, z = L.depth-60, w = 88, d = 35;
  const near = L.flip ? z : z+d;
  let shelf = box(L,[x,z,2],[x+w,z+d,8],oak) +
    box(L,[x,z,34],[x+w,z+d,38],oak) +
    box(L,[x,z,68],[x+w,z+d,73],oak);
  for (const dx of [0,w-4]) shelf += box(L,[x+dx,z,1],[x+dx+4,z+d,73],oak);
  for (const [tier,h] of [8,38].entries()) {
    let offset = 6;
    for (let i=0; i<(tier ? 5 : 10); i++) {
      const width = 5 + i%3, height = 16 + (i*7+tier*3)%10;
      const color = bookColors[(i+tier)%bookColors.length];
      const a = x+offset;
      shelf += box(L,[a,z+2+i%3,h],[a+width,z+d-2-i%3,h+height],[color,color,'#f4e6ce'],'#998b77',.6);
      const bandZ = L.flip ? z+2+i%3 : z+d-2-i%3;
      shelf += line(L,[[a+1,bandZ,h+height-4],[a+width-1,bandZ,h+height-4]],'#f3e4c8',1.2);
      offset += width+1;
    }
  }
  const cover = '<rect width="30" height="26" rx="1" fill="#dbe3ca" stroke="#98a382"/><path d="M3 22Q5 5 26 4Q25 20 3 22Z" fill="#849d77"/><path d="m3 22 20-15m-15 11 1-6m5 2 6-1" fill="none" stroke="#ced5b8" stroke-width="1"/>';
  shelf += endPrint(L,x+48,near,65,30,cover);
  return shelf + endPrint(L,x+19,near,80,50,plaque('图书角',50,'#83664f'));
}

function readingChair(L: InkLayout) {
  const x = L.WT+102, z = L.depth-91;
  const legs = [x+2,x+31].flatMap(a => [z+2,z+29].map(b =>
    line(L, [[a,b,1],[a,b,28]], '#a07f5e', 3.3))).join('');
  const cushion: FaceColors = ['#a4ae94','#a8b399','#c1caad'];
  const seat = box(L, [x,z,23], [x+33,z+31,29], cushion, '#879581');
  const back = box(L, [x,z,28], [x+33,z+4,51], cushion, '#879581');
  const page = (a: number,b: number,h: number): Point => [x+a,z+b,29+h];
  const pages = face(L, '#fcf1d9', [page(6,11,.4),page(17,10,2.5),page(17,24,2.5),page(6,25,.4)], '#a8997c', .65) +
    face(L, '#ebddbe', [page(17,10,2.5),page(27,12,.4),page(27,25,.4),page(17,24,2.5)], '#a8997c', .65) +
    [15,18,21].map(b => line(L,[page(8,b,1),page(14,b-.5,2)],'#ccbea1',.7)).join('');
  return legs + (L.flip ? seat+pages+back : back+seat+pages);
}

function hangingTools(L: InkLayout) {
  const x = L.W - L.WT - 112, z = L.depth - 56;
  let rack = box(L,[x-1,z-12,1],[x+108,z+13,5],['#a9b8b0','#98aaa3','#d5ded4']);
  for (const dx of [1,102]) rack += box(L,[x+dx,z-2,5],[x+dx+4,z+2,104],oak);
  const rail = box(L,[x,z-3,85],[x+108,z+3,93],oak);
  const tools = ['pan','broom','mop'].map((kind,i) => {
    const a = x + 15 + i*31;
    const pt = (across: number, height: number): Point => [a+across,z+6,height];
    const head = kind === 'broom' ? 30 : 24;
    let drawing = line(L, [[a,z+1,90],pt(0,86),pt(1,83)], '#747d72', 2.2) +
      line(L, [pt(1,86),pt(3,head)], kind === 'broom' ? '#ae895a' : '#839b99', 3.4) +
      line(L, [pt(1,85),pt(1.3,78)], '#648b79', 4);
    if (kind === 'pan') {
      drawing += face(L,'#8da9b3',[pt(-5,24),pt(8,24),pt(13,11),pt(-9,11)],'#698992') +
        face(L,'#becdd0',[pt(-9,11),pt(13,11),[a+14,z+14,7],[a-10,z+14,7]],'#76939b');
    } else if (kind === 'broom') {
      drawing += face(L,'#dcb471',[pt(-2,31),pt(8,31),pt(15,8),pt(-11,8)],'#a58252') +
        [-8,-4,0,4,8,12].map(t => line(L,[pt(2+t*.4,25),pt(t,9)],'#b78d53',1)).join('') +
        line(L,[pt(-4,27),pt(9,27)],'#9a7251',2.6);
    } else {
      drawing += Array.from({length:12},(_,j) => line(L,[pt(j*.65-1,23),[a+j*.8-3,z+6,15],
        [a+j*1.65-7,z+7+j%3,8+j%4]],j%2 ? '#a7b5b3' : '#859b9a',2.3)).join('') +
        line(L,[pt(-2,24),pt(8,24)],'#658578',3.5);
    }
    return drawing;
  }).join('');
  return rack + (L.flip ? tools+rail : rail+tools);
}

function bucket(L: InkLayout) {
  const cx = L.W - L.WT - 14, cz = L.depth - 27;
  const ring = (r: number, h: number): Point[] => Array.from({ length: 32 }, (_, i) => {
    const a = i * Math.PI / 16;
    return [cx + r*Math.cos(a), cz + r*Math.sin(a), h];
  });
  const rim = ring(12,24), foot = ring(9,0);
  const sides = rim.map((a, i) => {
    const j = (i+1)%rim.length;
    const normalX = (a[0]+rim[j][0])/2-cx, normalZ = (a[1]+rim[j][1])/2-cz;
    const light = Math.round(67 + normalX * .65 - normalZ * .2);
    return { z: L.project(cx,cz+normalZ).y, path: face(L, `hsl(193,24%,${light}%)`, [foot[i],foot[j],rim[j],a], `hsl(193,24%,${light}%)`, .5) };
  }).sort((a,b) => a.z-b.z).map(part => part.path).join('');
  const handle: Point[] = Array.from({ length: 17 }, (_, i) => {
    const a = Math.PI*i/16;
    return [cx+12*Math.cos(a), cz, 23+15*Math.sin(a)];
  });
  return sides + face(L, '#bad2d6', rim, '#7898a4', 1.1) + face(L, '#779ea9', ring(9.4,24), '#a8c4ca', .9) + line(L, handle, '#8199a0', 1.6);
}

// Printed covers and signs are fastened to the two outward-facing ends of
// the stand. Their baseline follows the horizontal edge at this depth.
function endPrint(L: InkLayout, x: number, z: number, height: number, width: number, ink: string) {
  const p = L.project(L.flip ? x+width : x, z, height);
  return `<g transform="translate(${number(p.x)} ${number(p.y)}) scale(${number(p.scale)})">${ink}</g>`;
}

function mat(L: InkLayout, x: number, z: number, w: number, d: number, edge: string, cloth: string) {
  const rectangle = (inset: number): Point[] => [[x+inset,z+inset,.3],[x+w-inset,z+inset,.3],
    [x+w-inset,z+d-inset,.3],[x+inset,z+d-inset,.3]];
  return face(L, edge, rectangle(0), edge) + face(L, cloth, rectangle(3), '#f6ede0', .85);
}

function plaque(text: string, width: number, color: string) {
  return `<rect width="${width}" height="16" rx="2" fill="${color}"/>
    <text x="${width/2}" y="11.8" text-anchor="middle" font-size="10" font-weight="700" fill="#fff9e9">${text}</text>`;
}

const pictureBooks = [
  ['#ddb15c','SUN','<circle cx="10" cy="11" r="4.5" fill="#fff2bc"/><path d="M2 19q6-7 12-2l5-3v6H2Z" fill="#719585"/>'],
  ['#85aaa4','SEA','<path d="m4 15 5-8v8zm6-10v10h6Z" fill="#fff1ca"/><path d="m3 16 14 0-3 3H6Z" fill="#955e4a"/>'],
  ['#bd928d','BIRD','<path d="M3 15q1-6 6-4 0-6 5-5 4 2 2 6-2 7-13 3Z" fill="#fae7b6"/><path d="m16 8 3 1-3 1" fill="#996842"/>'],
];

function englishStation(L: InkLayout) {
  const x = L.W-L.WT-109, z = 62, w = 99, d = 43;
  const near = L.flip ? z : z+d, far = L.flip ? z+d : z;
  const shelf: FaceColors = ['#8d9b82','#a2ae96','#d1d3b6'];
  let display = mat(L,x-3,z-10,w+10,d+24,'#afc0b7','#c7d2bf');
  for (const a of [x+3,x+w-9]) for (const b of [z+3,z+d-8]) {
    display += box(L,[a,b,0],[a+6,b+5,28],oak);
  }
  display += box(L,[x,z,18],[x+w,z+d,23],shelf) +
    box(L,[x+2,far-1,23],[x+w-2,far+1,46],shelf);
  // Both ends have a picture-book ledge and a shallow card pocket.
  const faceDepth = L.flip ? near+2 : near-2;
  pictureBooks.forEach(([color,title,illustration],i) => {
    const left = x+5+i*23;
    display += box(L,[left,faceDepth-2,22],[left+20,faceDepth+2,51-i%2*3],[color,color,'#f5e7c8']) +
      endPrint(L,left,near,51-i%2*3,20,`<rect width="20" height="27" rx=".7" fill="${color}"/>${illustration}
      <text x="10" y="24" text-anchor="middle" font-size="4.8" font-weight="700" fill="#413f35">${title}</text>`);
  });
  display += box(L,[x+76,z+5,22],[x+94,z+d-5,36],oak) +
    endPrint(L,x+77,near,43,17,'<rect width="16" height="14" fill="#f6dfaa" stroke="#a38767"/><path d="M3 4h10m-10 3h7" stroke="#968971"/>') +
    box(L,[x,z,51],[x+w,z+d,56],oak);
  // Desktop globe with a brass spine and base, and a pair of question cards.
  const globe = L.project(x+21,z+d/2,71);
  display += `<g transform="translate(${number(globe.x)} ${number(globe.y)}) scale(${number(globe.scale)})">
    <path d="M-5 14H6M0 13V9M-7-10C-19 2-9 16 4 10" stroke="#997c51" stroke-width="2.3" fill="none"/>
    <circle r="10" fill="#8eb5c1" stroke="#758f8e"/><path d="M-8-5q4-6 9-3l-1 3-4 1 1 3-4 2Zm10 3 6-2q4 4-1 9l-2 1-1-5Z" fill="#e1d5a1"/></g>`;
  const cards = '<rect width="34" height="19" rx="2" fill="#fff3d7" stroke="#b39b79"/><path d="M3 4h9v6H8l-3 3v-3H3Z" fill="#d7a05e"/><text x="15" y="12" font-size="7.2" fill="#4f665f" font-weight="700">Hello!</text>';
  display += endPrint(L,x+46,z+d/2,76,34,cards) +
    box(L,[x+44,z+d/2-3,56],[x+83,z+d/2+3,59],oak);
  for (const a of [x+1,x+w-5]) display += box(L,[a,z+d/2-2,56],[a+4,z+d/2+2,101],oak);
  return display + box(L,[x,z+d/2-3,86],[x+w,z+d/2+3,103],shelf) +
    endPrint(L,x+3,z+d/2+(L.flip?-3:3),102,w-6,plaque('English Corner',w-6,'#466e66'));
}

function readingNook(L: InkLayout) {
  const x = L.WT+4, z = L.depth-136;
  return mat(L,x,z+26,139,93,'#c8ab8e','#e0cbb0') +
    (L.flip ? bookcase(L)+readingChair(L) : readingChair(L)+bookcase(L));
}

function privateAction(data: Scene, action: string, label: string) {
  return data.publicRoom ? '' : ` data-sact="${action}" tabindex="0" role="button" cursor="pointer" aria-label="${label}"`;
}

export function inkCorners(L: InkLayout, data: Scene): string {
  const duty = data.duty && (!data.publicRoom || data.duty.readOnly) ? data.duty : undefined;
  const rackX = L.W-L.WT-112, rackZ = L.depth-56;
  let roster = '';
  if (duty) {
    const cardZ = rackZ+(L.flip ? -4 : 4);
    for (const dx of [5,98]) roster += box(L,[rackX+dx,rackZ-2,92],[rackX+dx+3,rackZ+2,211],oak);
    roster += endPrint(L,rackX+3,cardZ,213,102,dutyCard(0,0,102,duty,3));
  }
  const dutyAction = !duty ? '' : ' class="duty-board" tabindex="0" role="button" cursor="pointer"' +
    (duty.readOnly ? ' aria-label="卫生角，查看今日值日名单"' : ' data-sact="duty-open" aria-label="卫生角，打开本周值日表"');
  const rack = hangingTools(L) + endPrint(L,rackX+34,rackZ+(L.flip?-4:4),103,40,plaque('卫生角',40,'#587b73'));
  const tools = mat(L,rackX-3,rackZ-18,114,62,'#a8b8b2','#c4cfca') + (L.flip ? bucket(L)+rack : rack+bucket(L));
  return `<g data-room-corner="英语角"${privateAction(data, 'cm-room-english', '打开英语角，练习情景对话')}><title>英语角 · 情景对话</title>${englishStation(L)}</g>` +
    `<g data-room-corner="图书角"${privateAction(data, 'cm-room-book', '打开图书角，选择共读短文')}><title>图书角 · 选一篇读一读</title>${readingNook(L)}</g>` +
    `<g data-room-corner="卫生角"${dutyAction}><title>卫生角${duty ? (duty.readOnly ? ' · 今日值日名单' : ' · 本周值日表') : ''}</title>${roster}${tools}</g>`;
}
