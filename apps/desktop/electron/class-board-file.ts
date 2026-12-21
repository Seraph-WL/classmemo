import { createHash } from 'node:crypto';
import { boardFrames, publicLabel, type PublicBoard } from '@classmemo/shared';
import wallCss from '../src/workstation/board-frames.css?raw';

// Static program. Neither student data nor any teacher text is injected into JavaScript.
const player = `
const pages = Array.from(document.querySelectorAll('main>article'));
const total = pages.length, status = document.getElementById('position');
const pause = document.getElementById('pause');
let current = 0, playing = total > 1, nextChange = 0;
function show(index) {
  current = (index + total) % total;
  pages.forEach((page,i) => {page.hidden = i !== current});
  status.textContent = (current + 1) + ' / ' + total;
  nextChange = Date.now() + 10000;
}
function tick() {
  const now = Date.now();
  if (playing && now >= nextChange) show(current + 1);
  for (const clock of document.querySelectorAll('[data-deadline]')) {
    const t = Math.ceil((Number(clock.dataset.deadline) - now)/1000);
    clock.textContent = t <= 0 ? '时间到' : [Math.floor(t/3600),Math.floor(t/60)%60,t%60].map(n=>String(n).padStart(2,'0')).join(':');
  }
}
function togglePlay() {
  if (total < 2) return;
  playing = !playing;
  pause.textContent = playing ? '暂停轮播' : '开始轮播';
  nextChange = Date.now() + 10000;
}
async function fullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {document.getElementById('full').textContent = '请按 F11 全屏'}
}
document.onfullscreenchange = () => document.getElementById('full').textContent = document.fullscreenElement ? '退出全屏' : '全屏';
document.querySelector('main').ondblclick = fullscreen;
document.getElementById('full').onclick = fullscreen;
document.getElementById('prev').onclick = () => show(current-1);
document.getElementById('next').onclick = () => show(current+1);
pause.onclick = togglePlay;
document.onkeydown = e => {
  if (e.key === 'ArrowRight') show(current+1);
  if (e.key === 'ArrowLeft') show(current-1);
  if (e.code === 'Space' && e.target.tagName !== 'BUTTON') {e.preventDefault(); togglePlay()}
};
show(0); tick(); setInterval(tick,250);
`;

export function offlineBoardHtml(input: PublicBoard) {
  const pages = boardFrames(input);
  const hash = createHash('sha256').update(player).digest('base64');
  const nav = pages.length > 1 ? '' : ' hidden';
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${hash}'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>班级大屏</title>
<style>
html,body{margin:0;height:100%;background:#111b21;color:#fbfbfa;font-family:system-ui,sans-serif}
body{display:grid;grid-template-rows:minmax(0,1fr) auto}main{min-height:0;user-select:none}article{height:100%}
nav{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:12px;padding:8px;font-size:14px}
button{border:1px solid #5a676e;border-radius:8px;padding:.48em .9em;font:inherit;color:inherit;background:transparent;cursor:pointer}
button:hover,button:focus-visible{background:#35434b}#position{font-variant-numeric:tabular-nums}
@media(max-width:700px){nav small{display:none}nav{gap:6px}button{padding:.48em .65em}}
${wallCss}
</style></head><body><main>${pages.map((p, i) => '<article' + (i ? ' hidden' : '') + '>' + p.html + '</article>').join('')}</main>
<nav><button id="prev"${nav}>上一页</button><span id="position"></span><button id="next"${nav}>下一页</button>
<button id="pause"${nav}>暂停轮播</button><button id="full">全屏</button><small>双击画面切换全屏　← → 翻页</small></nav>
<script>${player}</script></body></html>`;
}

export function publicFileName(text: string) {
  return publicLabel(text, 36).replace(/[<>:"/\\|?*]/g, '_').replace(/[. ]+$/, '') || '未命名';
}
