import { createHash, randomUUID } from 'node:crypto';
import { activitySandbox, compileActivity } from '@classmemo/shared';

// Fixed program shared between a teacher proof, an isolated projection and an offline export.
// The model supplies neither code, URLs nor resource paths. Only precomputed numbers are read.
const player = `
const input=document.querySelector('input');
const min=Number(document.body.dataset.min), step=Number(document.body.dataset.step);
const fields=Array.from(document.querySelectorAll('[data-values]'),node=>({node,values:node.dataset.values.split(',').map(Number)}));
function refresh(){
  const i=Number(input.value);
  const x=Number((min+i*step).toFixed(6));
  input.setAttribute('aria-valuetext',String(x));
  for(const {node,values} of fields){
    if(node.tagName==='OUTPUT'){node.textContent=values[i];continue}
    const canvas=node.querySelector('canvas'), g=canvas.getContext('2d');
    const left=70,right=1130,bottom=320,top=54;
    const low=Math.min(0,...values),high=Math.max(0,...values),span=high-low||1;
    const px=j=>left+(right-left)*j/(values.length-1);
    const py=v=>bottom-(bottom-top)*(v-low)/span;
    g.clearRect(0,0,1200,380);
    g.lineWidth=2; g.strokeStyle='#bdd0c9';
    g.beginPath();g.moveTo(left,py(0));g.lineTo(right,py(0));
    const axis=Math.max(0,Math.min(values.length-1,-min/step));
    g.moveTo(px(axis),top);g.lineTo(px(axis),bottom);g.stroke();
    g.beginPath();g.lineWidth=6;g.lineJoin='round';g.strokeStyle='#176752';
    values.forEach((v,j)=>g.lineTo(px(j),py(v)));g.stroke();
    g.beginPath();g.lineWidth=3;g.strokeStyle='#b24d29';
    g.moveTo(px(i),py(0));g.lineTo(px(i),py(values[i]));g.stroke();
    g.beginPath();g.fillStyle='#b24d29';g.arc(px(i),py(values[i]),11,0,2*Math.PI);g.fill();
    g.font='28px system-ui';g.textAlign=px(i)>900?'right':'left';
    g.fillText('('+x+', '+values[i]+')',px(i),py(values[i])-19,380);
    canvas.setAttribute('aria-label','x = '+x+'，结果 '+values[i]);
  }
  for(const b of document.querySelectorAll('button')) {
    const delta=Number(b.dataset.step);
    b.disabled=(i===0&&delta<0)||(i===Number(input.max)&&delta>0);
  }
}
input.oninput=refresh;
for(const b of document.querySelectorAll('button')) b.onclick=()=>{input.value=Number(input.value)+Number(b.dataset.step);refresh()};
refresh();
`;
const hash = createHash('sha256').update(player).digest('base64');
export const activityScriptPolicy = "script-src 'sha256-" + hash + "'";
export const activityPolicy = "default-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'; frame-src 'none'; connect-src 'none'; style-src 'unsafe-inline'; " + activityScriptPolicy;
const css = `
*{box-sizing:border-box}body{margin:0;padding:14px;background:#f3f7f4;color:#162f27;font:clamp(15px,2.3vw,25px)/1.55 system-ui,sans-serif}
main{max-width:880px;margin:auto;text-align:center;overflow-wrap:anywhere}
h2,h3,p,figure{margin:.35em 0}h2{font-size:1.22em}output{color:#12674f;font-weight:700;font-variant-numeric:tabular-nums}
input{display:block;accent-color:#12674f;width:min(96%,660px);height:40px;margin:0 auto}
button{color:#155b44;background:white;border:1px solid #b9cdbf;padding:6px 16px;border-radius:8px;font:inherit;min-height:42px;cursor:pointer;margin:3px}
button:disabled{opacity:.5;cursor:default}canvas{display:block;width:100%;height:auto}
@media(prefers-color-scheme:dark){body{background:#23332e;color:#f6f8f3}output{color:#8feacc}canvas{background:#f3f7f4;border-radius:8px}}
`;
export function activityDocument(source:string) {
  const {html,min,step} = compileActivity(source);
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${activityPolicy}"><meta name="referrer" content="no-referrer"><style>${css}</style></head>
<body data-min="${min}" data-step="${step}">${html}<script>${player}</script></body></html>`;
}
export function offlineActivityFrame(source: string) {
  const src = activityDocument(source).replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  return `<iframe title="互动课件" referrerpolicy="no-referrer" sandbox="${activitySandbox}" srcdoc="${src}"></iframe>`;
}

const previewPages = new Map<string,string>();
export function registerPreview(source:string) {
  const url = 'classmemo://activity/' + randomUUID();
  const page = activityDocument(source);
  if (previewPages.size >= 12) previewPages.delete(previewPages.keys().next().value!);
  previewPages.set(url,page);
  return url;
}
export function releasePreview(url:string) { previewPages.delete(url); }
export function activityResponse(request: Request) {
  const html = request.method==='GET' && previewPages.get(request.url);
  if (!html) return new Response('内容已关闭', {status:404});
  return new Response(html, {headers:{
    'Content-Type':'text/html; charset=utf-8', 'Cache-Control':'no-store',
    'Content-Security-Policy':'sandbox allow-scripts; ' + activityPolicy,
    'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',
    'Permissions-Policy':'camera=(), microphone=(), geolocation=(), fullscreen=(), payment=(), usb=()',
  }});
}
