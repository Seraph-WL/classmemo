import { daisDepth, daisHeight, wallHeight, writingWall, type InkLayout } from './ink-layout';

type Vertex = [x: number, z: number, height: number];

const edge = '#9995a0';

const finishes = `<defs>
  <linearGradient id="room-plaster" x2=".18" y2="1"><stop stop-color="#e9e4e8"/><stop offset=".24" stop-color="#f5efee"/><stop offset=".82" stop-color="#fbf5ee"/><stop offset="1" stop-color="#f2eae4"/></linearGradient>
  <linearGradient id="room-floor" x1=".18" y1="0" x2=".7" y2="1"><stop stop-color="#dcdbe3"/><stop offset=".26" stop-color="#e8e5eb"/><stop offset=".68" stop-color="#eeebee"/><stop offset="1" stop-color="#e1dfe7"/></linearGradient>
  <linearGradient id="room-birch" x1="0" y1="0" x2="1" y2=".12"><stop stop-color="#d9b995"/><stop offset=".18" stop-color="#efd2ad"/><stop offset=".56" stop-color="#f5dcba"/><stop offset="1" stop-color="#dbbb95"/></linearGradient>
  <linearGradient id="room-sky" x2=".2" y2="1"><stop stop-color="#aac9dc"/><stop offset=".48" stop-color="#cbe3e9"/><stop offset="1" stop-color="#f8efd8"/></linearGradient>
  <pattern id="room-paper" patternUnits="userSpaceOnUse" width="79" height="63">
    <path d="m2 16 4-.3m27 31 2.4.1M59 5l3 .3m-8 29 4-.2M9 56l2-.2" fill="none" stroke="#9d949d" stroke-width=".7" opacity=".16" stroke-linecap="round"/>
    <path d="m4 21 2-.1m30 20 3-.3M61 8h2.5m4 42 3-.3M16 34h2" fill="none" stroke="white" stroke-width=".9" opacity=".42" stroke-linecap="round"/>
  </pattern>
</defs>`;

// Planes, trim and their shadows all use the same world-space endpoints.
function point(L: InkLayout, [x, z, h]: Vertex) {
  const p = L.project(x, z, h);
  return `${p.x.toFixed(2)},${p.y.toFixed(2)}`;
}
function polygon(L: InkLayout, corners: Vertex[], fill: string, stroke = 'none', width = 1) {
  return `<path d="M${corners.map(v => point(L, v)).join('L')}Z" fill="${fill}" stroke="${stroke}" stroke-width="${width}"/>`;
}
function line(L: InkLayout, a: Vertex, b: Vertex, color: string, width = 1) {
  return `<path d="M${point(L,a)}L${point(L,b)}" stroke="${color}" stroke-width="${width}" fill="none"/>`;
}
function end(L: InkLayout, z: number, x0: number, x1: number, bottom: number, top: number, fill: string, stroke?: string, width?: number) {
  return polygon(L, [[x0,z,bottom],[x1,z,bottom],[x1,z,top],[x0,z,top]], fill, stroke, width);
}
function level(L: InkLayout, height: number, x0: number, x1: number, z0: number, z1: number, fill: string, stroke?: string, width?: number) {
  return polygon(L, [[x0,z0,height],[x1,z0,height],[x1,z1,height],[x0,z1,height]], fill, stroke, width);
}

function panes(L: InkLayout) {
  const start = 138, finish = L.depth - 151;
  const span = finish - start;
  if (span < 18) return [];
  const groups = Math.max(1, Math.round(span / 235));
  const spanPerGroup = (span - 16 * (groups - 1)) / groups;
  return Array.from({length: groups}, (_, i) => {
    const z0 = start + i * (spanPerGroup + 16);
    return { z0, z1: z0 + spanPerGroup, lights: Math.max(1, Math.round(spanPerGroup / 78)) };
  });
}

function floor(L: InkLayout) {
  const { W, WT, depth } = L;
  const near = L.flip ? 0 : depth;
  let drawing = level(L, 0, WT, W-WT, 0, depth, 'url(#room-floor)') +
    level(L, 0, WT, W-WT, 0, depth, 'url(#room-paper)');
  // Fine seams in the linoleum become visible only over a long stretch of empty floor.
  let seams = '';
  for (let x=W/2 % 144; x<W-WT; x+=144) {
    if (x > WT) seams += line(L,[x,0,0],[x,depth,0],'#aaa9b5',.75);
  }
  for (let z=86; z<depth; z+=113) seams += line(L,[WT,z,0],[W-WT,z,0],'#aaa9b5',.75);
  drawing += `<g opacity=".15">${seams}</g>`;
  for (const sign of [1,-1]) {
    const x = sign === 1 ? WT : W-WT;
    const light = sign === 1 ? .51 : .28;
    for (const {z0,z1,lights} of panes(L)) {
      for (let i=0; i<lights; i++) {
        const start = z0 + i*(z1-z0)/lights + 5;
        const finish = z0 + (i+1)*(z1-z0)/lights - 5;
        // A transom and the upright sashes cast interrupted pools of light.
        for (const [inner,outer] of [[10,26],[30,84]]) {
          const ray = (distance: number, z: number): Vertex => [x+sign*distance,z+distance*.29,0];
          drawing += `<g opacity="${light}">${polygon(L,[ray(inner,start),ray(inner,finish),ray(outer,finish),ray(outer,start)],'#fff6dc')}</g>`;
        }
      }
    }
    drawing += `<g opacity=".15">${level(L,.05,x,x+sign*8,0,depth,'#9492a2')}</g>`;
  }
  return drawing + end(L,near,WT,W-WT,-7,0,'#acafbf','#838696') +
    line(L,[WT,near,-.5],[W-WT,near,-.5],'#d3d4dc',1.4);
}

// Cut the two side walls at sill height, as seen in plan. Each sash has a
// continuous wall jamb and transoms; both runs stay parallel to the seat rows.
function sideWall(L: InkLayout, sign: number) {
  const inside = sign === 1 ? L.WT : L.W-L.WT;
  const x = (inset: number) => inside - sign*inset;
  const far = L.flip ? L.depth : 0, near = L.flip ? 0 : L.depth;
  const top = L.project(x(L.WT-3),far,wallHeight);
  const bottom = L.project(inside,near,0);
  const left = Math.min(top.x,bottom.x), width = Math.abs(top.x-bottom.x);
  let draw = `<rect x="${left}" y="${top.y}" width="${width}" height="${bottom.y-top.y}" fill="#e6e2e4" stroke="${edge}" stroke-width="1.1"/>`;
  draw += level(L,0,x(2),x(L.WT-5),0,L.depth,'#ebe8e7');
  for (const {z0,z1,lights} of panes(L)) {
    draw += level(L,.3,x(2),x(L.WT-4),z0-2,z1+2,'#bbc2c4','#9ca7ac',1) +
      level(L,.5,x(4),x(L.WT-6),z0,z1,'url(#room-sky)','#98b1bc',.9);
    for (let i=0;i<=lights;i++) {
      const z = z0+i*(z1-z0)/lights;
      draw += level(L,.8,x(3),x(L.WT-5),z-1.5,z+1.5,'#dfe2df','#9aaab2',.55);
    }
    draw += line(L,[x(5),z0,1],[x(5),z1,1],'#f0f7f5',1.15);
  }
  return draw;
}

function teachingPlatform(L: InkLayout) {
  const width = writingWall(L.W).dais, left = (L.W-width)/2, right = left+width;
  const front = daisDepth, height = daisHeight;
  const faceZ = L.flip ? 0 : front;
  let deck = level(L,0,left+2,right+5,0,front+5,'#c2bcb9') +
    end(L,faceZ,left,right,0,height,'#b09478','#9c8772',1) +
    level(L,height,left,right,0,front,'#dcc8ac','#ae9984',1.1);
  for (let z=25;z<front;z+=32) deck += line(L,[left+2,z,height],[right-2,z,height],'#cfba9f',.8);
  deck += line(L,[left,front,height],[right,front,height],'#faf0d8',2.8);
  return '<g class="cm-teaching-platform">'+deck+'</g>';
}

// Draw this leaf only when the teaching wall is present in the cutaway.
function door(L: InkLayout) {
  const p = L.project(L.WT+12,0,0);
  return `<g transform="translate(${p.x} ${p.y}) scale(${p.scale})">
    <rect x="-2" y="-179" width="72" height="179" fill="#99939a" opacity=".19" rx="1"/>
    <rect x="0" y="-180" width="67" height="180" fill="#c9b8a8" stroke="#8e8990" stroke-width="1.45"/>
    <path d="M3-2v-175h61" fill="none" stroke="#f8e7cc" stroke-width="1.8"/>
    <rect x="5.8" y="-174" width="55.5" height="173" fill="url(#room-birch)" stroke="#a18d7e" stroke-width="1.3"/>
    <rect x="15" y="-151" width="22" height="60" rx="2.3" fill="#ddd2bf" stroke="#aa9784"/>
    <rect x="17.5" y="-148.4" width="17" height="55" rx="1.1" fill="url(#room-sky)" stroke="#8c9da3"/>
    <path d="m19-125 13.5-13v7.5l-13.5 13z" fill="#f1f4ee" opacity=".7"/>
    <rect x="48" y="-88" width="5.7" height="14" rx="2" fill="#b6b7ae" stroke="#868b87" stroke-width=".9"/>
    <path d="M50.7-82h-7.9" fill="none" stroke="#7e8585" stroke-width="3.5" stroke-linecap="round"/>
    <path d="M50.3-82.6h-7.4" stroke="#d2d5cd" stroke-width="1.2" stroke-linecap="round"/>
    <path d="M9-12h48v9H9z" fill="#d3b79a"/><path d="M13-79v39m17 21v-46m23 9v18" stroke="#cda982" stroke-width=".8" fill="none" opacity=".52"/>
  </g>`;
}

function rearCabinet(L: InkLayout) {
  const { W, depth } = L, midpoint = W/2;
  const w = Math.min(350,(W-2*L.WT)*.47);
  const left = midpoint-w*.44, right = midpoint+w*.44;
  const z = depth-17;
  let cabinet = `<g opacity=".19">${level(L,0,left+2,right+3,z-4,depth,'#939091')}</g>` +
    end(L,z,left+3,right-3,1,43,'url(#room-birch)','#a29280',1.1) +
    level(L,44,left,right,z-1,depth-1,'#f4ddbb','#aa9782',1) +
    end(L,z-1,left,right,41,44,'#d2b38d','#aa9782',.8) +
    end(L,z,left+4,right-4,1,5,'#bfa78d');
  for(let i=0;i<3;i++) {
    const x = left+6+i*(right-left-12)/3;
    const doorWidth = (right-left-12)/3;
    cabinet += end(L,z-.3,x+1,x+doorWidth-1,7,39,'#ead0ae','#b9a48d',.8) +
      line(L,[x+doorWidth/2-5,z-.4,34],[x+doorWidth/2+5,z-.4,34],'#a69783',2.1);
  }
  // The rear worktop stores drawing paper and a cup of pencils below the bulletin.
  const paperX = left+24;
  const paperStack = level(L,46,paperX,paperX+29,z+1,z+13,'#bbbfb4','#999c91',.75) +
    level(L,48,paperX+1,paperX+30,z+1.7,z+13.5,'#fff7df','#c7bca5',.65) +
    level(L,50,paperX+3,paperX+29,z+2.3,z+13.5,'#d4b694','#ad957d',.75);
  const cup = L.project(right-20,z+8,45);
  return cabinet+paperStack+`<g transform="translate(${cup.x} ${cup.y}) scale(${cup.scale})">
    <ellipse cx="1" cy=".8" rx="9.5" ry="2.6" fill="#b6a68f" opacity=".42"/>
    <path d="m-3-10-3.8-14" stroke="#b58b64" stroke-width="2.1"/><path d="m1-11 1.4-16" stroke="#8eaaa7" stroke-width="2.4"/><path d="m4-10 4.2-13" stroke="#c58e74" stroke-width="2.1"/>
    <path d="M-7-13q6.8-2.4 14 0L5.5-1.2Q0 1.3-5.2-1Z" fill="#a9bdb4" stroke="#87988c"/>
    <path d="M-5.6-11.7q5.8 1.4 11.2 0" stroke="#d9dfc9" fill="none"/>
    </g>`;
}

function stripLights(L: InkLayout, far: number) {
  const count = Math.max(2,Math.min(4,Math.round((L.W-2*L.WT)/285)));
  const area = (L.W-2*L.WT)*.84;
  const z = L.flip ? far-7 : far+7;
  return Array.from({length:count},(_,i) => {
    const x = L.W/2+area*((i+.5)/count-.5);
    const width = Math.min(113,area/count*.54);
    const p = L.project(x,z,wallHeight-5);
    return `<g transform="translate(${p.x} ${p.y}) scale(${p.scale})" stroke-linejoin="round">
      <path d="M${-width*.31} -3v-22m${width*.62} 0v22" fill="none" stroke="#92909a" stroke-width="1.6"/>
      <path d="M${-width*.31-2} -25h4m${width*.62-4} 0h4" stroke="#767681" stroke-width="2.2" stroke-linecap="round"/>
      <rect x="${-width/2}" y="-4" width="${width}" height="9.2" rx="3.5" fill="#dddce0" stroke="#8e8e99" stroke-width="1.3"/>
      <rect x="${-width/2+2}" y="-.6" width="${width-4}" height="4.2" rx="2" fill="#fffbed"/>
      </g>`;
  }).join('');
}

export function inkArchitecture(L: InkLayout): string {
  const {W, WT, depth, flip} = L;
  const far = flip ? depth : 0;
  const span = W-WT;
  const outside = far+(flip ? 12 : -12);
  const farWall = level(L,wallHeight,4,W-4,outside,far,'#e9e5e9',edge,1) +
    end(L,far,WT,span,0,wallHeight,'url(#room-plaster)',edge,1.4) +
    end(L,far,WT,span,0,wallHeight,'url(#room-paper)') +
    end(L,far,WT,span,0,8,'#b4b5c2','#9598a7',.75) +
    line(L,[WT,far,8],[span,far,8],'#d6d5dc',1.2) +
    end(L,far,WT,span,wallHeight-5,wallHeight,'#ded9df') +
    line(L,[WT,far,wallHeight],[span,far,wallHeight],'#aaa3ae',1.4);
  return `<g class="ink-room-architecture" pointer-events="none" aria-hidden="true" stroke-linejoin="round" stroke-linecap="round">
    ${finishes}${floor(L)}${farWall}${sideWall(L,1)}${sideWall(L,-1)}${flip ? rearCabinet(L) : door(L)}${stripLights(L,far)}${teachingPlatform(L)}</g>`;
}
