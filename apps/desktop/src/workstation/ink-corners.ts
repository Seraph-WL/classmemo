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

// The spines face the aisle. Exposed page blocks, the cloth beside them and
// their spine bands are on different faces of each individual volume.
function bookRow(L: InkLayout, x: number, z: number, h: number, count: number, offset: number) {
  const volumes: string[] = [];
  for (let i = 0; i < count; i++) {
    const index = i + offset;
    const w = 4 + index % 4;
    const top = h + 17 + (index * 3 % 10);
    const spine = x - index % 3;
    const color = bookColors[index % bookColors.length];
    const back = spine - 15 - index % 5;
    volumes.push(box(L, [back,z,h], [spine,z+w,top], [color, color, '#eee2c9'], '#9c8b77', .55) +
      line(L, [[back,z,top],[spine,z,top],[spine,z+w,top],[back,z+w,top]], color, 1.1) +
      line(L, [[spine,z+.6,top-4],[spine,z+w-.6,top-4]], '#ecdfc6', 1.3) +
      line(L, [[spine,z+.6,h+3],[spine,z+w-.6,h+3]], '#e2d4b8', .9));
    z += w + 1;
  }
  return (L.flip ? volumes.reverse() : volumes).join('');
}

function bookcase(L: InkLayout) {
  const wall = L.WT, start = L.depth - 145, end = L.depth - 15;
  const x0 = wall + 2, x1 = wall + 44;
  const far = L.flip ? end - 3 : start, near = L.flip ? start : end - 3;
  const cheek = (z: number) => {
    const profile = (at: number): Point[] => [[x0,at,2],[x1,at,2],[x1,at,19],[x1-10,at,22],
      [x1-13,at,51],[x0+4,at,68],[x0,at,68]];
    const front = profile(L.flip ? z : z+3), rear = profile(L.flip ? z+3 : z);
    return face(L, '#d9b486', front) + [2,3,4,5].map(i =>
      face(L, oak[2], [front[i],rear[i],rear[i+1],front[i+1]], '#aa8c6b', .65)).join('') +
      line(L, [[x0+5,front[0][1],10],[x1-5,front[0][1],10]], '#bf986f', .7);
  };
  const base = box(L, [x0+2,start+2,0], [x1-3,end-2,6], ['#ae8863','#c5a17b','#d2af86']);
  const back = box(L, [x0,start,6], [x0+3,end,71], ['#d8b994','#cda780','#efcfa7']);
  // The rear tier is recessed, leaving the books on each tier open above.
  const lower = box(L, [x0,start,5], [x1,end,9], oak) + bookRow(L, x1-1, start+6, 9, 18, 0);
  const upper = box(L, [x0,start,37], [x1-13,end,41], oak) + bookRow(L, x1-15, start+6, 41, 13, 2);
  const stacks = [0, 1, 2].map(i => box(L, [x0+5+i%2,start+96+i,41+i*5], [x1-16,start+124-i,46+i*5],
    [bookColors[i+1], '#f1e5cc', bookColors[i+1]], '#968571', .65)).join('');
  return base + back + cheek(far) + upper + stacks + lower + cheek(near);
}

function readingChair(L: InkLayout) {
  const x = L.WT+54, z = L.depth-89;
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
  const wall = L.W - L.WT, start = L.depth - 144;
  const rail = box(L, [wall-5,start,84], [wall-1,start+128,91], oak);
  const tray = box(L, [wall-23,start,0], [wall-1,start+128,3], ['#a6b6b3','#97a9a9','#d4dcd7'], '#8c9e9e');
  const inside = face(L, '#bdcbc7', [[wall-21,start+4,3],[wall-4,start+4,3],[wall-4,start+124,3],[wall-21,start+124,3]], '#a3b2af', .7);
  const tools = ['pan', 'broom', 'mop'].map((kind, i) => {
    const z = start + 17 + i * 43, x = wall - 8;
    const tool = (along: number, height: number): Point => [x, z+along, height];
    const head = kind === 'broom' ? 25 : 19;
    const handle = line(L, [[wall-4,z,88],[x,z,85],[x,z,82]], '#778c88', 2.8) +
      line(L, [tool(0,86),tool(2,head)], kind === 'broom' ? '#a78c68' : '#879d9e', 3.5) +
      line(L, [tool(0,85),tool(.2,78)], '#6d9383', 4.5);
    if (kind === 'pan') return handle + face(L, '#94adb7', [tool(-3,21),tool(6,21),tool(12,10),tool(-10,10)], '#728e99') +
      box(L, [x-7,z-10,8], [x,z+12,10], ['#819fa9','#8ca6ad','#c0d0cf'], '#83999b', .7);
    if (kind === 'broom') return handle + face(L, '#d8ae6e', [tool(-3,25),tool(6,25),tool(14,8),tool(-12,8)], '#aa885c') +
      [-7,-3,1,5,9].map(t => line(L, [tool(2+t*.47,19),tool(t,9)], '#bc955f', .9)).join('') +
      line(L, [tool(-4,22),tool(7,22)], '#b18c5b', 2.4);
    const yarn = Array.from({ length: 8 }, (_, j) => line(L, [tool(j-2,18),[x-1,z+j-3,12],[x-2-j%3,z+j*2-6,7+j%2]], j%2 ? '#b2bbba' : '#929fa0', 2.1)).join('');
    return handle + yarn + line(L, [tool(-3,18),tool(7,18)], '#829e90', 3.6);
  });
  return tray + inside + rail + (L.flip ? tools.reverse() : tools).join('');
}

function bucket(L: InkLayout) {
  const cx = L.W - L.WT - 34, cz = L.depth - 46;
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

// Map the whole printed surface to its wall, including the change in scale
// across the sheet. Local u runs from the blackboard toward the rear wall;
// on the right-hand wall this is the reader's right from either camera.
function rightWallPrint(L: InkLayout, z0: number, z1: number, top: number, w: number, content: string) {
  const x = L.W - L.WT - 1;
  const a = L.project(x,z0,top), b = L.project(x,z1,top);
  const ratio = a.scale / b.scale;
  const printScale = (z1-z0)/w;
  const m = [(b.x*ratio-a.x)/w,(b.y*ratio-a.y)/w,0,(ratio-1)/w, 0,a.scale*printScale,0,0, 0,0,1,0, a.x,a.y,0,1];
  return `<g style="transform-origin:0 0;transform:matrix3d(${m.join(',')})">${content}</g>`;
}

const english = `<rect width="104" height="76" rx="2.8" fill="#d7b48c" stroke="#967e67" stroke-width="1.4"/>
  <rect x="3" y="3" width="98" height="70" rx="1.5" fill="#83a8ae" stroke="#b39779"/>
  <text x="52" y="19" text-anchor="middle" fill="#fffae9" font-size="11.5" font-weight="700" font-family="sans-serif">ENGLISH CORNER</text>
  <g transform="rotate(-3 28 45)"><rect x="9" y="25" width="38" height="40" rx="1.5" fill="#f8ecd5"/>
    <path d="M28 36q-2-4 2-5" stroke="#827b58" fill="none"/><path d="M28 37q-9-5-11 3-1 6 5 11 4 3 6 1 4 2 9-5 4-13-9-10Z" fill="#cc8268"/>
    <text x="28" y="61" text-anchor="middle" fill="#645c52" font-size="8">apple</text></g>
  <g transform="rotate(3 76 45)"><rect x="56" y="25" width="38" height="40" rx="1.5" fill="#e6eeea"/>
    <path d="M62 44q0-5 6-5 2-8 8-7 6 0 7 7 7-1 7 5 0 5-7 5H68q-6 0-6-5Z" fill="#fffaf0" stroke="#a4c1c5"/>
    <text x="75" y="61" text-anchor="middle" fill="#596a6d" font-size="8">cloud</text></g>`;

function privateAction(data: Scene, action: string, label: string) {
  return data.publicRoom ? '' : ` data-sact="${action}" tabindex="0" role="button" cursor="pointer" aria-label="${label}"`;
}

export function inkCorners(L: InkLayout, data: Scene): string {
  const duty = data.duty && (!data.publicRoom || data.duty.readOnly) ? data.duty : undefined;
  const plaque = rightWallPrint(L, 18, 122, 173, 104, english);
  const roster = duty ? rightWallPrint(L, L.depth-144, L.depth-16, 216, 160, dutyCard(0,0,160,duty,5)) : '';
  return `<g data-room-corner="英语角"${privateAction(data, 'cm-room-english', '打开英语角')}><title>英语角</title>${plaque}</g>` +
    `<g data-room-corner="图书角"${privateAction(data, 'cm-room-book', '打开图书角')}><title>图书角</title>${bookcase(L)}${readingChair(L)}</g>` +
    `<g data-room-corner="卫生角"><title>卫生角</title>${roster}${hangingTools(L)}${bucket(L)}</g>`;
}
