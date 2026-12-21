// Local to the isolated student window. Scores never enter a class record or backup.
type ScoreState = { open: boolean; groups: number; points: number[] };
export function newScores(): ScoreState { return {open:false, groups:4, points:Array(6).fill(0)}; }

function button(text: string, label = text) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = text;
  b.setAttribute('aria-label', label);
  return b;
}

function scoreboard(tools: HTMLElement, state: ScoreState) {
  const toggle = button('小组计分');
  const groups = document.createElement('select');
  groups.setAttribute('aria-label','小组数量');
  for (let n = 2; n <= 6; n++) groups.add(new Option(n + ' 组', String(n)));
  groups.value = String(state.groups);
  const teams = document.createElement('div');
  teams.className = 'projection-teams';
  teams.setAttribute('role','group');
  teams.setAttribute('aria-label','小组计分板');
  const show = () => {
    toggle.setAttribute('aria-expanded', String(state.open));
    teams.hidden = groups.hidden = !state.open;
    teams.replaceChildren();
    for (let i = 0; i < state.groups; i++) {
      const name = '第 ' + (i+1) + ' 组';
      const row = document.createElement('div');
      const minus = button('−', name + ' 减一分'), plus = button('+', name + ' 加一分');
      const out = document.createElement('output');
      out.setAttribute('aria-label', name + ' 得分');
      const change = (delta: number) => {
        state.points[i] = Math.min(999,Math.max(0,state.points[i]+delta));
        out.textContent = state.points[i].toString();
        minus.disabled = state.points[i] === 0;
        plus.disabled = state.points[i] === 999;
      };
      minus.onclick = () => change(-1);
      plus.onclick = () => change(1);
      change(0);
      row.append((i+1) + '组',minus,out,plus);
      teams.append(row);
    }
  };
  groups.onchange = () => {
    const n = Number(groups.value);
    if (!Number.isInteger(n) || n < 2 || n > 6) return;
    state.groups = n;
    show();
  };
  toggle.onclick = () => { state.open = !state.open; show(); };
  show();
  tools.append(toggle, groups, teams);
}

type Point = { x:number; y:number };
type Stroke = Point[];
export function mountSlideTools(root: HTMLElement, page: HTMLElement, scores: ScoreState) {
  const ink = {strokes:[] as Stroke[],drawing:false};
  const toolbar = document.createElement('aside');
  toolbar.className = 'projection-tools';
  toolbar.setAttribute('aria-label','课堂互动工具');
  const pen = button('画笔批注'), undo = button('撤销'), clear = button('清空批注');
  const canvas = document.createElement('canvas');
  canvas.className = 'slide-ink';
  canvas.setAttribute('aria-label','本页批注');
  page.append(canvas);
  toolbar.append(pen,undo,clear);
  scoreboard(toolbar,scores);
  root.append(toolbar);
  let active: number | undefined;
  let w = 0, h = 0;
  const paint = (path: Stroke, start = 0) => {
    const ctx = canvas.getContext('2d');
    if (!ctx || !path.length) return;
    ctx.strokeStyle = '#e4522e';
    ctx.lineWidth = 3.4;
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(path[start].x*w, path[start].y*w);
    if (path.length === 1) ctx.lineTo(path[0].x*w + .01, path[0].y*w);
    for (let i = start+1; i < path.length; i++) ctx.lineTo(path[i].x*w,path[i].y*w);
    ctx.stroke();
  };
  const resize = () => {
    if (!ink.strokes.length && !ink.drawing) return;
    w = canvas.clientWidth; h = canvas.clientHeight;
    if (!w || !h) return;
    // Avoid allocating a full Retina canvas for a very long scrollable question.
    const scale = Math.min(window.devicePixelRatio || 1, 2, 8192 / Math.max(w,h), Math.sqrt(6_000_000/(w*h)));
    canvas.width = Math.round(w*scale); canvas.height = Math.round(h*scale);
    canvas.getContext('2d')?.setTransform(canvas.width/w, 0, 0, canvas.height/h, 0, 0);
    ink.strokes.forEach(s=>paint(s));
  };
  function sync() {
    canvas.classList.toggle('active',ink.drawing);
    pen.setAttribute('aria-pressed', String(ink.drawing));
    clear.hidden = undo.hidden = !ink.drawing && !ink.strokes.length;
    clear.disabled = undo.disabled = !ink.strokes.length;
  }
  function stop() {
    if (active !== undefined && canvas.hasPointerCapture(active)) canvas.releasePointerCapture(active);
    active = undefined;
  }
  pen.onclick = () => {
    stop();
    ink.drawing = !ink.drawing;
    sync();
    if (ink.drawing) resize();
  };
  undo.onclick = () => { stop(); ink.strokes.pop(); canvas.width = 0; sync(); resize(); };
  clear.onclick = () => { stop(); ink.strokes.length = 0; canvas.width = 0; sync(); resize(); };
  // The page grows vertically on reveal and shrinks when the scoreboard opens.
  // Use one scale for both axes, anchored to the top-left of the question.
  const point = (e: PointerEvent, bounds: DOMRect) => ({
    x: (e.clientX - bounds.left) / bounds.width, y: (e.clientY - bounds.top) / bounds.width,
  });
  canvas.onpointerdown = e => {
    if (!ink.drawing || active !== undefined || e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    active = e.pointerId;
    const path = [point(e, canvas.getBoundingClientRect())];
    ink.strokes.push(path);
    if (ink.strokes.length > 400) { ink.strokes.shift(); resize(); }
    paint(path); sync();
  };
  canvas.onpointermove = e => {
    if (active !== e.pointerId) return;
    const path = ink.strokes.at(-1)!;
    if (path.length >= 12000) return;
    const bounds = canvas.getBoundingClientRect();
    const events = e.getCoalescedEvents?.();
    const start = path.length-1;
    for (const sample of events?.length ? events : [e]) path.push(point(sample,bounds));
    paint(path,start);
  };
  canvas.onpointerup = canvas.onpointercancel = canvas.onlostpointercapture = e => { if (active === e.pointerId) stop(); };
  const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(resize);
  observer?.observe(canvas);
  sync();
  if (ink.strokes.length || ink.drawing) resize();
  return () => { stop(); observer?.disconnect(); canvas.width = canvas.height = 0; };
}
