import type { InkLayout } from './ink-layout';

type Vertex = [x: number, z: number, height: number];

const wallHeight = 246;
const edge = '#9995a0';

const finishes = `<defs>
  <linearGradient id="room-plaster" x2=".18" y2="1"><stop stop-color="#e9e4e8"/><stop offset=".24" stop-color="#f5efee"/><stop offset=".82" stop-color="#fbf5ee"/><stop offset="1" stop-color="#f2eae4"/></linearGradient>
  <linearGradient id="room-left-wall" x2="1" y2=".1"><stop stop-color="#f4efed"/><stop offset=".55" stop-color="#eae5e8"/><stop offset="1" stop-color="#dfdbe2"/></linearGradient>
  <linearGradient id="room-right-wall" x2="1" y2=".3"><stop stop-color="#e8e3e7"/><stop offset=".7" stop-color="#f6efec"/><stop offset="1" stop-color="#ebe6e8"/></linearGradient>
  <linearGradient id="room-floor" x1=".18" y1="0" x2=".7" y2="1"><stop stop-color="#dcdbe3"/><stop offset=".26" stop-color="#e8e5eb"/><stop offset=".68" stop-color="#eeebee"/><stop offset="1" stop-color="#e1dfe7"/></linearGradient>
  <linearGradient id="room-birch" x1="0" y1="0" x2="1" y2=".12"><stop stop-color="#d9b995"/><stop offset=".18" stop-color="#efd2ad"/><stop offset=".56" stop-color="#f5dcba"/><stop offset="1" stop-color="#dbbb95"/></linearGradient>
  <linearGradient id="room-felt" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#a5b0a7"/><stop offset=".55" stop-color="#bdc5b6"/><stop offset="1" stop-color="#aebaa9"/></linearGradient>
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
function side(L: InkLayout, x: number, z0: number, z1: number, bottom: number, top: number, fill: string, stroke?: string, width?: number) {
  return polygon(L, [[x,z0,bottom],[x,z1,bottom],[x,z1,top],[x,z0,top]], fill, stroke, width);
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

function landscape(L: InkLayout, x: number, z0: number, z1: number, seed: number) {
  const width = z1-z0;
  const p = (z: number, h: number) => point(L,[x,z0+z*width,h]);
  // Two distant tree lines and irregular clumps of sunlit leaves behind the glass.
  let drawing = `<path d="M${p(0,86)} Q${p(.19,124)} ${p(.36,115)} T${p(.65,118)} Q${p(.8,130)} ${p(1,114)} L${p(1,58)} L${p(0,58)}Z" fill="#b8c9bd"/>`;
  const clumps = Math.max(3, Math.round(width / 21));
  const height = (n: number) => 92 + 10*Math.sin(1.5*n+seed) + 5*Math.cos(.73*n);
  let canopy = `M${p(0,height(0))}`;
  for (let i=0; i<clumps; i++) {
    const h = height(i);
    canopy += `Q${p((i+.07)/clumps,h+12)} ${p((i+.39)/clumps,h+11)} Q${p((i+.62)/clumps,h+26)} ${p((i+1)/clumps,height(i+1))}`;
  }
  drawing += `<path d="${canopy}L${p(1,58)} L${p(0,58)}Z" fill="#a7bd9e"/>`;
  for (let i=0; i<clumps; i++) {
    const h = height(i)-4;
    drawing += `<path d="M${p((i+.07)/clumps,h)} Q${p((i+.12)/clumps,h+12)} ${p((i+.4)/clumps,h+11)} Q${p((i+.49)/clumps,h+21)} ${p((i+.69)/clumps,h+15)} Q${p((i+.46)/clumps,h+5)} ${p((i+.36)/clumps,h+5)}Z" fill="#d1d8a5" opacity=".88"/>`;
  }
  drawing += `<path d="M${p(.12,171)} Q${p(.14,180)} ${p(.22,178)} Q${p(.24,189)} ${p(.34,184)} Q${p(.4,188)} ${p(.44,179)} Q${p(.51,180)} ${p(.54,173)}Z" fill="#f8f6ec" opacity=".74"/>`;
  return drawing;
}

function windowBay(L: InkLayout, x: number, sign: number, z0: number, z1: number, lights: number, seed: number) {
  const inset = x+sign*1.2;
  const spread = (z1-z0)/lights;
  let drawing = side(L,x,z0-3,z1+3,53,211,'#d1cbd0','#aaa3aa',.8) +
    side(L,x,z0,z1,57,207,'url(#room-sky)','#778493',1.4) +
    landscape(L,x,z0,z1,seed);
  const jamb = '#7f8c99', lit = '#dce0df';
  for (let i=0; i<=lights; i++) {
    const z = z0+i*spread;
    const a = Math.max(z0,z-1.7), b = Math.min(z1,z+1.7);
    drawing += side(L,inset,a,b,58,206,'#aab3bc',jamb,.75) +
      line(L,[inset,b,60],[inset,b,204],lit,.8);
    if (i>0 && i<lights) {
      drawing += line(L,[inset,z,117],[inset+sign*1.6,z,117],'#78868b',1.8) +
        line(L,[inset+sign*1.6,z,117],[inset+sign*1.6,z,125],'#73838a',1.8);
    }
  }
  for (const [bottom,top] of [[57,62],[159,164],[202,207]]) {
    drawing += side(L,inset,z0,z1,bottom,top,'#a8b2bc',jamb,.95) +
      line(L,[inset,z0,top-.5],[inset,z1,top-.5],lit,1);
  }
  // The sill has a horizontal top and a vertical apron facing the room.
  const nose = x+sign*6;
  return drawing + level(L,57,x,nose,z0-2,z1+2,'#ebe9e7',edge,.8) +
    side(L,nose,z0-2,z1+2,53.5,57,'#cdcbd1',edge,.75);
}

function sideWall(L: InkLayout, sign: number) {
  const {W, WT, depth, flip} = L;
  const x = sign === 1 ? WT : W-WT;
  const outside = x-sign*(WT-4);
  const near = flip ? 0 : depth;
  const screenLeft = (sign === 1) !== flip;
  let drawing = side(L,x,0,depth,0,wallHeight,screenLeft ? 'url(#room-left-wall)' : 'url(#room-right-wall)',edge,1.35) +
    side(L,x,0,depth,0,wallHeight,'url(#room-paper)') +
    side(L,x,0,depth,0,8,'#b7b8c3','#9598a7',.75) +
    line(L,[x,0,8.4],[x,depth,8.4],'#dbd9de',1.2) +
    side(L,x,0,depth,wallHeight-5,wallHeight,'#ded9df');
  for (const [i,bay] of panes(L).entries()) drawing += windowBay(L,x,sign,bay.z0,bay.z1,bay.lights,sign+i*2);
  return drawing + level(L,wallHeight,x,outside,0,depth,'#ede9ec',edge,1.05) +
    line(L,[outside,0,wallHeight],[outside,depth,wallHeight],'#aaa4ae',1) +
    end(L,near,x,outside,-7,wallHeight,'#e4e0e5',edge,1.05) +
    end(L,near,x,outside,-7,0,'#adb0be','#9395a3',.85);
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

const studentPrints = [
  `<rect x="-16" y="-20" width="32" height="35" fill="#e0e9e1"/><circle cx="6" cy="-11" r="5" fill="#ecc08c"/><path d="m-16 6 11-14 10 13 5-6 6 9v7h-32z" fill="#92afad"/><path d="M-16 10q13-12 32-3v8h-32Z" fill="#94a87f"/>`,
  `<path d="M0 16Q0-7 8-17m-6 20L-9-9" fill="none" stroke="#809276" stroke-width="1.8"/><path d="M1 7Q-13 8-14-5 0-3 1 7Zm2-10Q-8-5-7-15 3-12 3-3Zm1 1Q6-14 16-13 15-3 4-2Zm-3 14Q6 2 14 5 11 13 1 12Z" fill="#a1b78b"/><path d="M6-12q-2-8 4-10 5 5-4 10Z" fill="#cbac76"/>`,
  `<path d="M-1-2q-8-16-15-12-4 12 12 17-9 .5-7 9Q-2 15 0 3q4 12 12 9 2-9-8-10 17-3 13-16Q8-17 1-2Z" fill="#d5a57f" stroke="#af8f79"/><path d="M-.5 7 0-3m0 1-3-6m3 6 3-7" fill="none" stroke="#756f66" stroke-width="1.2"/><g fill="#f4dcaa"><circle cx="-10" cy="-7" r="2.6"/><circle cx="10" cy="-7" r="2.6"/></g>`,
  `<rect x="-16" y="-19" width="32" height="33" fill="#c4dbe1"/><circle cx="8" cy="-11" r="4" fill="#f7dfac"/><path d="M-16 6q8-5 16-1t16-1v11h-32z" fill="#8fb3bc"/><path d="M-9 2H9L6 8H-5z" fill="#b38b76"/><path d="M0-14V1H-8zM2-10l7 11H2z" fill="#fbefda"/>`,
];

function rearDisplay(L: InkLayout) {
  const {W, depth} = L;
  const midpoint = W/2;
  const w = Math.min(350,(W-2*L.WT)*.47);
  const p = L.project(midpoint,depth,0);
  const n = w>=245 ? 4 : 3;
  const paperScale = Math.min(1,(w-35)/(n*50));
  const papers = Array.from({length:n},(_,i) => {
    const cx = (i-(n-1)/2)*(w-30)/n;
    const tilt = [-5,3,-2,5][i];
    return `<g transform="translate(${cx} ${-140+(i%2)*5}) rotate(${tilt}) scale(${paperScale})">
      <rect x="-19" y="-23.5" width="41" height="53" rx=".8" fill="#657568" opacity=".25"/>
      <rect x="-20" y="-25" width="41" height="53" rx=".8" fill="#fffae9" stroke="#a49e89" stroke-width=".8"/>
      ${studentPrints[i]}<path d="M-9 21H7" stroke="#cabda4" stroke-width="1.3"/><circle cy="-21.5" r="2.4" fill="${['#b67e6c','#8b9faa','#b59868','#879d88'][i]}"/>
    </g>`;
  }).join('');
  const wall = `<g transform="translate(${p.x} ${p.y}) scale(${p.scale})">
    <rect x="${-w/2+2}" y="-186" width="${w}" height="99" rx="3" fill="#a5a09c" opacity=".26"/>
    <rect x="${-w/2}" y="-189" width="${w}" height="99" rx="3" fill="url(#room-birch)" stroke="#a38e79" stroke-width="1.4"/>
    <rect x="${-w/2+5}" y="-184" width="${w-10}" height="88.5" rx="1" fill="url(#room-felt)" stroke="#9c9d8b"/>
    <rect x="${-w/2+5}" y="-184" width="${w-10}" height="88.5" fill="url(#room-paper)"/>${papers}
    </g>`;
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
  // The rear worktop stores drawing paper and a cup of pencils below the prints.
  const paperX = left+24;
  const paperStack = level(L,46,paperX,paperX+29,z+1,z+13,'#bbbfb4','#999c91',.75) +
    level(L,48,paperX+1,paperX+30,z+1.7,z+13.5,'#fff7df','#c7bca5',.65) +
    level(L,50,paperX+3,paperX+29,z+2.3,z+13.5,'#d4b694','#ad957d',.75);
  const cup = L.project(right-20,z+8,45);
  return wall+cabinet+paperStack+`<g transform="translate(${cup.x} ${cup.y}) scale(${cup.scale})">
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
    const p = L.project(x,z,241);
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
    ${finishes}${floor(L)}${farWall}${sideWall(L,1)}${sideWall(L,-1)}${flip ? rearDisplay(L) : door(L)}${stripLights(L,far)}</g>`;
}
