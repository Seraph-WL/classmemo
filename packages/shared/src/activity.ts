import { plotExpression } from './science-figure';

export const activitySandbox = 'allow-scripts';
export const activityExample = `<main>
<h2>改变边长，面积如何变化？</h2>
<p>边长 x = <output data-expr="x"></output> 厘米</p>
<input type="range" min="0" max="10" step="0.5" value="3" aria-label="调整边长">
<button data-step="-1">缩小</button><button data-step="1">放大</button>
<p>面积为 <output data-expr="x^2"></output> 平方厘米</p>
<figure data-plot="x^2"></figure>
</main>`;

export function activityPrompt(title: string, body: string, previous: string, instruction: string) {
  return [
    '请制作一张可直接给学生操作的互动课件。只输出单页 HTML，从 <main> 到 </main>，不输出 Markdown、样式、脚本、答案或教师笔记。',
    '只用 h2、h3、p、strong、span、small、br，以及下列控件。仅一个 input type="range"，数字属性 min、max、step、value 和 aria-label 必填，最多 200 步。所有属性用双引号。',
    'output data-expr 计算 x 的值，figure data-plot 绘出曲线与当前点，均须写闭合标签，内部留空。button data-step 为前进或后退的整数步数。禁止其他标签、属性、链接、外部资源和个人信息。',
    '表达式可用 x、pi、e、+ - * / ^、括号、sin cos tan abs sqrt log exp。各步均应有定义。脚本由本机提供。参考格式：', activityExample,
    '本次课题与公开内容：', title, body, ...(previous ? ['请根据以下已确认的版本修改：',previous] : []),
    '教师要求：', instruction || '让学生改变一个量，发现规律。',
  ].join('\n');
}

export function unwrapActivityResponse(raw: string) {
  return raw.trim().replace(/^\x60{3}(?:html)?\s*([\s\S]*?)\s*\x60{3}$/i,'$1').trim();
}

const textTags = new Set(['main','h2','h3','p','strong','span','small','br']);
const tags = new Map<string, string[]>([
  ['input',['type','min','max','step','value','aria-label']], ['button',['data-step']],
  ['output',['data-expr']], ['figure',['data-plot']],
]);
type Element = {tag:string; attrs:Record<string,string>; close:boolean};
const esc = (text: string) => text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
function readTag(token: string): Element {
  const start = /^<(\/?)([a-z][a-z0-9]*)([\s\S]*?)>$/.exec(token);
  if (!start) throw Error('互动页标签无效。');
  const [,end,tag,raw] = start;
  const allowed = tags.get(tag);
  if (!allowed && !textTags.has(tag)) throw Error('不允许使用标签 · ' + tag);
  let tail = raw.trim();
  const close = !!end;
  if (close && tail) throw Error('结束标签不能带属性。');
  if (tag==='input' || tag==='br') tail = tail.replace(/\/$/, '').trim();
  const attrs:Record<string,string> = {};
  while (tail) {
    const part = /^([a-z-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')(?=\s|$)/.exec(tail);
    if (!part || !allowed?.includes(part[1]) || Object.hasOwn(attrs,part[1])) throw Error('互动页含越权属性 · ' + (part?.[1] || '未知属性'));
    attrs[part[1]] = part[2] ?? part[3];
    tail = tail.slice(part[0].length).trim();
  }
  if (!close && allowed?.some(key=>!attrs[key]?.trim())) throw Error(tag + ' 控件缺少属性，请对照示例补齐。');
  return {tag,attrs,close};
}
function number(raw:string) {
  const n = Number(raw);
  if (!/^-?\d+(?:\.\d+)?$/.test(raw) || !Number.isFinite(n) || Math.abs(n)>10000) throw Error('滑杆和步数只接受范围内的数字。');
  return n;
}

// Parse a closed vocabulary, then emit new elements. No browser ever parses the
// model output as markup. The only executable content is our fixed, hashed player.
export function compileActivity(source:string) {
  if (typeof source !== 'string' || !source.trim() || source.length > 20000) throw Error('互动页应为 1 至 20,000 字符的 HTML。');
  if (/\/\/|(?:api[_-]?key|sk[-_]|bearer\s|access_token|https?:|javascript:|classmemo:|data:|file:)/i.test(source))
    throw Error('互动页不能包含外链、服务配置或本机资源。');
  const pieces: (string|Element)[] = [];
  const parents:string[] = [];
  let range:Record<string,string>|undefined, dynamic=0, plots=0;
  const raw = source.trim();
  const tokens = raw.match(/<[^<>]*>|[^<>]+/g);
  if (!tokens || tokens.join('')!==raw || tokens.length>280) throw Error('互动页过长或包含不完整的标签。');
  for (const token of tokens) {
    if (!token.startsWith('<')) {
      if (['output','figure'].includes(parents.at(-1) || '') && token.trim()) throw Error('输出和图形元素内部请留空。');
      if (token.trim() && !parents.length) throw Error('请将内容放进 main 标签。');
      pieces.push(token); continue;
    }
    const element = readTag(token);
    const {tag,close,attrs} = element;
    if (close) {
      if (parents.pop() !== tag) throw Error('请检查互动页的标签是否成对。');
    } else {
      if (!parents.length && (tag !== 'main' || pieces.length) || (parents.length && tag === 'main')) throw Error('互动页需要一个 main 外层。');
      if (parents.length>8 || ['output','figure','button'].includes(parents.at(-1)||'')) throw Error('互动页控件嵌套无效。');
      if (tag==='input') {
        if (range || attrs.type !== 'range' || attrs['aria-label'].length>60) throw Error('只能使用一个带名称的 range 滑杆。');
        range=attrs;
      } else if (tag!=='br') parents.push(tag);
      if (tag==='button' && (!Number.isInteger(number(attrs['data-step'])) || Math.abs(number(attrs['data-step']))>200))
        throw Error('调整步数应为整数，最多 200 步。');
      if (tag==='output' || tag==='figure') dynamic++;
      if (tag==='figure') plots++;
    }
    pieces.push(element);
  }
  if (parents.length || !range || !dynamic || dynamic>10 || plots>1) throw Error('需要一个滑杆、1–10 个输出，最多一幅曲线图。请检查闭合标签。');
  const min=number(range.min), max=number(range.max), step=number(range.step), value=number(range.value);
  const steps=Math.round((max-min)/step), initial=Math.round((value-min)/step);
  if (step<0.0001 || steps<1 || steps>200 || value<min || value>max || Math.abs(min+steps*step-max)>1e-7 ||
      Math.abs(min+initial*step-value)>1e-7) throw Error('请检查滑杆的初始值和步长，区间需要等分成 1–200 步。');
  // The same validated values also populate a printable handout. No DOM,
  // script execution or model response is required to create the static edition.
  const results = new Map<Element,number[]>();
  const html = pieces.map(e => {
    if (typeof e==='string') return esc(e);
    const {tag,close,attrs}=e;
    if (close) return '</'+tag+'>';
    if (tag==='input') return `<input type="range" aria-label="${esc(attrs['aria-label'])}" min="0" max="${steps}" value="${initial}">`;
    if (tag==='button') return `<button type="button" data-step="${number(attrs['data-step'])}">`;
    if (tag==='output' || tag==='figure') {
      const fn = plotExpression(attrs['data-expr'] ?? attrs['data-plot']);
      const values = Array.from({length:steps+1},(_,i)=>{
        const v=fn(Number((min+i*step).toFixed(8)));
        if (!Number.isFinite(v) || Math.abs(v)>1e12) throw Error('部分取值没有有效结果，请调整表达式或滑杆范围。');
        return Number(v.toFixed(6));
      });
      results.set(e,values);
      const points = ' data-values="' + values.join(',') + '"';
      return tag==='output' ? '<output'+points+'>'+values[initial] : '<figure'+points+'><canvas width="1200" height="380" aria-label="函数变化曲线"></canvas>';
    }
    return '<'+tag+'>';
  }).join('');
  const handout = () => {
    let controls = false, text = '';
    const samples = [...new Set([0,initial,steps])].sort((a,b)=>a-b);
    const curves: number[][] = [];
    for (const piece of pieces) {
      if (typeof piece === 'string') {
        if (!controls) text += piece.replace(/\s+/g,' ');
        continue;
      }
      if (piece.tag === 'button') controls = !piece.close;
      if (!piece.close && piece.tag === 'output') text += String(results.get(piece)![initial]);
      if (!piece.close && piece.tag === 'figure') curves.push(results.get(piece)!);
      if (piece.tag==='br' || piece.close && /^(?:h2|h3|p)$/.test(piece.tag)) text += '\n';
    }
    const lines = text.split('\n').map(s=>s.trim()).filter(Boolean);
    // With no graph, compare the numeric outputs. Avoid repeating the x input
    // when it is also displayed beside another result.
    const sets = curves.length ? curves : [...results.values()];
    const comparison = sets.filter(a=>!a.every((v,i)=>v===Number((min+i*step).toFixed(6))));
    const series = comparison.length ? comparison : sets;
    const table = samples.map(i=>'x = '+Number((min+i*step).toFixed(6))+'　→　'+series.map(a=>a[i]).join('，'));
    return [...lines,'','取值对照',...table].join('\n');
  };
  return {html,min,step,handout};
}
