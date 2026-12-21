// Deliberately small notation. Neither the plot nor the labels are JavaScript, CSS or raw SVG.
type Term = (x: number) => number;
const functions = new Map<string, Term>([
  ['sin', Math.sin], ['cos', Math.cos], ['tan', Math.tan], ['sqrt', Math.sqrt],
  ['abs', Math.abs], ['log', Math.log], ['exp', Math.exp],
]);

export function plotExpression(expression: string): Term {
  const bad = (): never => { throw Error('非法表达式。可用 x、数字、四则运算、^、括号和常见数学函数。'); };
  if (typeof expression !== 'string' || !expression.trim() || expression.length > 200) return bad();
  const tokens = expression.match(/(?:\d+\.?\d*|\.\d+)|[A-Za-z]+|[^\s]/g) || [];
  if (tokens.length > 96) return bad();
  let index = 0;
  function primary(): Term {
    const key = tokens[index++];
    if (key === 'x') return x => x;
    if (key === 'pi') return () => Math.PI;
    if (key === 'e') return () => Math.E;
    if (key && /^\d|^\./.test(key)) {
      const n = Number(key);
      if (!Number.isFinite(n) || n > 1e6) return bad();
      return () => n;
    }
    const fn = functions.get(key);
    if (key !== '(' && (!fn || tokens[index++] !== '(')) return bad();
    const inner = sum();
    if (tokens[index++] !== ')') return bad();
    return fn ? x => fn(inner(x)) : inner;
  }
  function signedPower(): Term {
    const token = tokens[index];
    if (token === '+' || token === '-') {
      index++;
      const term = signedPower();
      return token === '-' ? x => -term(x) : term;
    }
    const base = primary();
    if (tokens[index] !== '^') return base;
    index++;
    const exponent = signedPower();
    return x => base(x) ** exponent(x);
  }
  function product(): Term {
    let value = signedPower();
    while (tokens[index] === '*' || tokens[index] === '/') {
      const op = tokens[index++], a = value, b = signedPower();
      value = op === '*' ? x => a(x) * b(x) : x => a(x) / b(x);
    }
    return value;
  }
  function sum(): Term {
    let value = product();
    while (tokens[index] === '+' || tokens[index] === '-') {
      const op = tokens[index++], a = value, b = product();
      value = op === '+' ? x => a(x) + b(x) : x => a(x) - b(x);
    }
    return value;
  }
  const fn = sum();
  if (index !== tokens.length) return bad();
  return fn;
}

type Coord = [number,number];
type Json = Record<string,unknown>;
function object(data: unknown): Json {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error('请提供对象格式的绘图数据。');
  return data as Json;
}
function keys(row: Json, allowed: string[]) {
  for (const k of Object.keys(row)) if (!allowed.includes(k)) throw Error('越权属性 · ' + k.slice(0,48));
}
function coord(value: unknown): Coord {
  if (!Array.isArray(value) || value.length !== 2 || !value.every(Number.isFinite) || Math.abs(value[0]) > 6 || Math.abs(value[1]) > 4)
    throw Error('坐标 [x, y] 超出范围。横轴 −6 到 6，纵轴 −4 到 4。');
  return [value[0],value[1]];
}
const decimal = (x: number) => Number(x.toFixed(3));
const plot = ([x,y]:Coord):Coord => [decimal(360 + x*54),decimal(240 - y*54)];
const position = (p:Coord) => p.join(' ');
function label(text: unknown, [x,y]: Coord, centered = false) {
  if (text === undefined || text === '') return '';
  if (typeof text !== 'string' || !/^[\p{L}\p{N}\p{M} °+−=,\-().′′'α-ω]{1,16}$/u.test(text)) throw Error('标注限 16 个文字、字母、数字或常用符号。');
  const anchor = centered ? 'middle' : x > 500 ? 'end' : 'start';
  return `<text x="${centered ? x : x+(x>500 ? -9 : 9)}" y="${centered ? y+6 : y+(y<30 ? 26 : -9)}" text-anchor="${anchor}" fill="currentColor" stroke="none" font-size="18">${text}</text>`;
}

function curve(expr: unknown) {
  if (typeof expr !== 'string') throw Error('请填写函数表达式。');
  const fn = plotExpression(expr);
  let d = '', last: number | undefined;
  for (let i = -360; i <= 360; i++) {
    const x = i/60, y = fn(x);
    if (!Number.isFinite(y) || Math.abs(y) > 4.08) { last = undefined; continue; }
    d += (last === undefined || Math.abs(last-y)>1.5 ? 'M' : 'L') + position(plot([x,y]));
    last = y;
  }
  if (!d.includes('L')) throw Error('当前坐标范围内没有可绘制的函数曲线。');
  return '<path d="' + d + '"/>';
}

function shape(raw: unknown): string {
  const row = object(raw);
  const props = (...extra: string[]) => keys(row, ['kind','label',...extra]);
  if (row.kind === 'function') {
    keys(row,['kind','expr']);
    return curve(row.expr);
  }
  if (row.kind === 'point' || row.kind === 'atom') {
    props('at');
    const p = plot(coord(row.at));
    if (row.kind === 'atom') {
      if (typeof row.label !== 'string' || !/^[A-Z][a-z]?$/.test(row.label)) throw Error('原子标记应为元素符号。');
      return `<circle cx="${p[0]}" cy="${p[1]}" r="20" fill="white"/>` + label(row.label,p,true);
    }
    return `<circle cx="${p[0]}" cy="${p[1]}" r="4" fill="currentColor"/>` + label(row.label,p);
  }
  if (row.kind === 'circle') {
    props('center','radius');
    const [cx,cy] = coord(row.center), r = row.radius;
    if (typeof r !== 'number' || !Number.isFinite(r) || r <= 0 || Math.abs(cx)+r > 6 || Math.abs(cy)+r > 4)
      throw Error('半径须为正数，圆不能超出坐标范围。');
    const p = plot([cx,cy]);
    return `<circle cx="${p[0]}" cy="${p[1]}" r="${decimal(r*54)}"/>` + label(row.label,p);
  }
  if (row.kind !== 'line' && row.kind !== 'force' && row.kind !== 'circuit') throw Error('暂不支持这种图元。');
  props('from','to',...(row.kind === 'circuit' ? ['component'] : []));
  const a = plot(coord(row.from)), b = plot(coord(row.to));
  const dx = b[0]-a[0], dy = b[1]-a[1], length = decimal(Math.hypot(dx,dy));
  if (length < 1) throw Error('线段起点与终点不能相同。');
  const mid: Coord = [decimal((a[0]+b[0])/2), decimal((a[1]+b[1])/2)];
  if (row.kind === 'line') return `<path d="M${position(a)}L${position(b)}"/>` + label(row.label,mid);
  const transform = `translate(${position(a)}) rotate(${decimal(Math.atan2(dy,dx)*180/Math.PI)})`;
  if (row.kind === 'force') {
    if (length < 16) throw Error('受力箭头过短。');
    return `<g transform="${transform}"><path d="M0 0H${length}M${length-13} -6L${length} 0L${length-13} 6"/></g>` + label(row.label,b);
  }
  const parts = new Map([
    ['wire','<path d="M-24 0H24"/>'],
    ['resistor','<rect x="-24" y="-10" width="48" height="20"/>'],
    ['lamp','<path d="M-24 0H-17M17 0H24M-12 -12L12 12M-12 12L12 -12"/><circle r="17"/>'],
    ['cell','<path d="M-24 0H-5M5 0H24M-5 -21V21M5 -10V10"/>'],
    ['switch','<path d="M-24 0H-16L15 -16M16 0H24"/><circle cx="-16" r="2"/><circle cx="16" r="2"/>'],
  ]);
  const component = typeof row.component === 'string' && parts.get(row.component);
  if (!component || length < 50) throw Error('电路元件无效或长度不足 1 个单位。');
  return `<g transform="${transform}"><path d="M0 0H${length/2-24}M${length/2+24} 0H${length}"/><g transform="translate(${length/2} 0)">${component}</g></g>` +
    label(row.label,[mid[0],mid[1]-19]);
}

function axes() {
  let lines = '<path d="M22 240H698L687 234M698 240L687 246M360 466V14L354 25M360 14L366 25"/>';
  for (let i=-6; i<=6; i++) {
    if (i) lines += `<path d="M${360+i*54} 240v-5"/>` + label(String(i),[360+i*54,257],true);
    if (i && Math.abs(i)<=4) lines += `<path d="M360 ${240-i*54}h5"/>` + label(String(i),[341,240-i*54],true);
  }
  return '<g color="#67727e" stroke-width="1.2">' + lines + label('x',[690,247]) + label('y',[362,10]) + label('O',[330,268]) + '</g>';
}

export function renderScienceFigures(json: string): { student: string; solution?: string } {
  if (typeof json !== 'string' || json.length > 32000) throw Error('绘图数据不能超过 32,000 字符。');
  let raw: unknown;
  try { raw = JSON.parse(json); } catch { throw Error('绘图 JSON 格式有误，请检查引号和括号。'); }
  const spec = object(raw);
  keys(spec,['axes','objects','solution']);
  if (spec.axes !== undefined && typeof spec.axes !== 'boolean') throw Error('axes 应为 true 或 false。');
  function draw(items: unknown) {
    if (!Array.isArray(items) || !items.length || items.length>80 || items.filter(s=>s?.kind==='function').length>4)
      throw Error('每层支持 1 至 80 个图元，其中最多 4 条函数曲线。');
    return items.map(shape).join('');
  }
  const base = draw(spec.objects);
  const extra = spec.solution === undefined || (Array.isArray(spec.solution) && !spec.solution.length) ? '' : draw(spec.solution);
  const svg = (solution: boolean) => '<svg xmlns="http://www.w3.org/2000/svg" width="2160" height="1440" viewBox="0 0 720 480">' +
    '<rect width="720" height="480" fill="white"/><g color="#182e42" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="2.4" fill="none" font-family="sans-serif">' +
    (spec.axes ? axes() : '') + base +
    (solution ? '<g color="#b23919" stroke="currentColor" stroke-dasharray="7 5">' + extra + '</g>' : '') +
    '</g></svg>';
  return {student:svg(false),...(extra ? {solution:svg(true)} : {})};
}
