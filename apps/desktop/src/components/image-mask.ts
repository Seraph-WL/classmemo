import type { Attachment, DesktopBridge } from '@classmemo/shared';

type Point = { x: number; y: number };
type Stroke = { points: Point[]; width: number };
export function maskPoint(x: number, y: number, rect: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>, width: number, height: number): Point {
  const pixel = (value: number, max: number) => Math.max(0, Math.min(max - 1, Math.floor(value * max)));
  return { x: pixel((x - rect.left) / rect.width, width), y: pixel((y - rect.top) / rect.height, height) };
}
function paint(ctx: CanvasRenderingContext2D, a: Point, b: Point, width: number) {
  ctx.strokeStyle = ctx.fillStyle = '#000';
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(a.x,a.y); ctx.lineTo(b.x,b.y); ctx.stroke();
  ctx.beginPath(); ctx.arc(b.x,b.y,width / 2,0,Math.PI * 2); ctx.fill();
}

// A newly encoded flattened raster, with no EXIF, embedded thumbnail or original layer.
export function flattenMask(canvas: HTMLCanvasElement) {
  for (const [type, quality] of [['image/png', 1], ['image/jpeg', .94], ['image/jpeg', .83]] as const) {
    const result = canvas.toDataURL(type, quality);
    if (result.startsWith('data:' + type + ';base64,') && result.length < 4 * 1024 * 1024 * 4/3) return result;
  }
  throw Error('图片过大，请先裁剪或缩小再遮挡。');
}

/** The caller only replaces its staged input on explicit confirmation. */
export async function maskImages(images: string[], start = 0): Promise<Map<number, string> | undefined> {
  if (!images.length || images.some(v => !/^data:image\/(?:png|jpeg|jpg|webp|gif|bmp);base64,/i.test(v))) {
    throw Error('请先选择本机图片。');
  }
  const dialog = document.createElement('dialog');
  dialog.className = 'cm-tool-dialog cm-mask';
  dialog.setAttribute('aria-label', '涂抹遮挡');
  dialog.innerHTML = '<header><strong>涂抹遮挡</strong><span>在姓名、学号等位置涂黑。原文件留在本机。</span></header>' +
    '<div class="cm-mask-stage"><canvas aria-label="遮挡画布"></canvas></div>' +
    '<footer><button type="button">上一张</button><span aria-live="polite"></span><button type="button">下一张</button>' +
    '<label>笔宽 <input type="range" min="8" max="90" value="28"></label>' +
    '<button type="button">撤销</button><button type="button">清空本张</button>' +
    '<button type="button" class="cm-mask-cancel">取消</button><button type="button" class="cm-primary">应用遮挡</button></footer>' +
    '<div role="alert"></div>';
  const canvas = dialog.querySelector('canvas')!;
  const ctx = canvas.getContext('2d')!;
  const [previous,next,undo,clear,cancel,save] = dialog.querySelectorAll('button');
  const brush = dialog.querySelector('input')!;
  const label = dialog.querySelector('footer span')!;
  const alert = dialog.querySelector('[role="alert"]')!;
  const output = new Map<number,string>();
  let index = start, source: HTMLImageElement, strokes: Stroke[] = [], ready = false;
  let current: Stroke | undefined, pointer: number | undefined;
  const controls = () => {
    label.textContent = (index + 1) + ' / ' + images.length;
    previous.hidden = next.hidden = (label as HTMLElement).hidden = images.length === 1;
    previous.disabled = !ready || !index; next.disabled = !ready || index === images.length-1;
    undo.disabled = clear.disabled = !ready || !strokes.length;
    save.disabled = !ready || (!strokes.length && !output.size);
  };
  const draw = () => {
    ctx.clearRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(source,0,0,canvas.width,canvas.height);
    for (const { points, width } of strokes) points.forEach((p,i) => paint(ctx,points[i-1] || p,p,width));
    controls();
  };
  const store = () => {
    if (!strokes.length) return true;
    try { output.set(index,flattenMask(canvas)); return true; }
    catch (error) { alert.textContent = (error as Error).message; return false; }
  };
  // Hold only one decoded image. Return visits still support undo and clearing.
  const history = new Map<number,Stroke[]>();
  const load = async (page: number) => {
    if (ready && !store()) return;
    history.set(index,strokes);
    index = page; strokes = history.get(page) || []; ready = false; current = undefined;
    alert.textContent = ''; controls(); canvas.hidden = true;
    source = new Image(); source.src = images[index];
    try {
      await source.decode();
      if (!dialog.open) return;
      const scale = Math.min(1, 4096 / Math.max(source.naturalWidth,source.naturalHeight));
      canvas.width = Math.max(1,Math.round(source.naturalWidth*scale)); canvas.height = Math.max(1,Math.round(source.naturalHeight*scale));
      canvas.hidden = false; ready = true; draw();
    } catch { alert.textContent = '图片打不开，请取消并重新选择。'; }
  };
  const point = (event: PointerEvent) => maskPoint(event.clientX,event.clientY,canvas.getBoundingClientRect(),canvas.width,canvas.height);
  canvas.onpointerdown = (event) => {
    if (!ready || event.button !== 0 || current) return;
    canvas.setPointerCapture(event.pointerId); pointer = event.pointerId;
    const p = point(event);
    current = { points:[p], width:Math.max(3,Number(brush.value) * canvas.width / canvas.getBoundingClientRect().width) };
    strokes.push(current); paint(ctx,p,p,current.width); controls();
  };
  canvas.onpointermove = (event) => {
    if (!current || event.pointerId !== pointer) return;
    const p = point(event);
    paint(ctx,current.points.at(-1)!,p,current.width); current.points.push(p);
  };
  canvas.onlostpointercapture = () => { current = undefined; };
  previous.onclick = () => void load(index-1); next.onclick = () => void load(index+1);
  undo.onclick = () => { strokes.pop(); output.delete(index); draw(); };
  clear.onclick = () => { strokes.length=0; output.delete(index); draw(); };
  cancel.onclick = () => dialog.close();
  save.onclick = () => { if (store() && output.size) dialog.close('apply'); };
  dialog.onkeydown = (event) => event.stopPropagation();
  document.body.append(dialog); dialog.showModal(); void load(start);
  return new Promise(resolve => {
    dialog.onclose = () => { dialog.remove(); resolve(dialog.returnValue === 'apply' ? output : undefined); };
  });
}

export async function maskedCopy(bridge: DesktopBridge, file: Pick<Attachment,'id'>): Promise<Attachment | undefined> {
  const masked = (await maskImages([await bridge.readAttachmentDataUrl(file.id)]))?.get(0);
  if (masked) return bridge.importImage(masked, '已遮挡.' + (masked.startsWith('data:image/png') ? 'png' : 'jpg'));
}
