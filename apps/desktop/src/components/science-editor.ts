import { renderScienceFigures, type DesktopBridge } from '@classmemo/shared';
import { copyFromClick } from '../copy';
import { errorMessage } from '../api';
import { scienceTemplates } from './science-templates';
import './science-editor.css';

type Draft = ReturnType<typeof renderScienceFigures>;
type Role = 'student' | 'solution';
const url = (svg: string) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);

// Preserve vector output for downloads. Use a lossless 3x print copy for the existing
// attachment store, which intentionally does not accept arbitrary active SVG documents.
async function toPng(svg: string) {
  const image = new Image();
  image.src = url(svg);
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw Error('暂时无法绘制图片。');
  ctx.drawImage(image,0,0);
  const result = canvas.toDataURL('image/png');
  canvas.width = canvas.height = 0;
  return result;
}

export function openScienceEditor(bridge: DesktopBridge, apply: (studentId: string, solutionId?: string) => void) {
  const dialog = document.createElement('dialog');
  dialog.className = 'cm-tool-dialog cm-science';
  dialog.setAttribute('aria-label','数理化作图');
  dialog.innerHTML = '<h2>数理化作图</h2><div class="science-options">' +
    '<select aria-label="作图模板" class="inp"></select>' +
    '<label hidden>y = <input class="inp" aria-label="函数表达式" maxlength="200"></label>' +
    '<select aria-label="预览图层" class="inp"><option value="student">题图 · 学生可见</option><option value="solution">解析图 · 仅教师</option></select></div>' +
    '<div class="science-workspace"><div><div class="science-preview"><img alt="题图预览"></div>' +
    '<p data-caption></p></div><details><summary>编辑绘图数据</summary>' +
    '<p>横轴 −6 到 6，纵轴 −4 到 4。objects 绘制题图，solution 只加在解析图上。</p>' +
    '<textarea class="ta" spellcheck="false" aria-label="绘图 JSON" maxlength="32000"></textarea>' +
    '<button type="button" data-copy>复制绘图数据</button></details></div>' +
    '<p role="status"></p><footer><button type="button" data-svg>导出题图 SVG</button>' +
    '<button type="button" data-cancel>取消</button><button type="button" class="cm-primary" data-apply>插入题图和解析图</button></footer>';
  const field = dialog.querySelector('textarea')!;
  const input = dialog.querySelector('input')!;
  const [select,role] = dialog.querySelectorAll('select');
  const image = dialog.querySelector('img')!;
  const caption = dialog.querySelector<HTMLElement>('[data-caption]')!;
  const status = dialog.querySelector<HTMLElement>('[role=status]')!;
  const insert = dialog.querySelector<HTMLButtonElement>('[data-apply]')!;
  const download = dialog.querySelector<HTMLButtonElement>('[data-svg]')!;
  const cancel = dialog.querySelector<HTMLButtonElement>('[data-cancel]')!;
  for (const name of Object.keys(scienceTemplates)) select.add(new Option(name,name));
  const drafts = new Map<string,string>();
  let result: Draft | undefined;
  let busy = false;
  function render() {
    status.textContent = '';
    try {
      result = renderScienceFigures(field.value);
      role.options[1].disabled = !result.solution;
      if (!result.solution) role.value = 'student';
      const teacher = role.value === 'solution';
      image.alt = teacher ? '解析图预览' : '题图预览';
      image.src = url(teacher ? result.solution! : result.student);
      image.hidden = false;
      caption.textContent = teacher ? '虚线为辅助内容，仅写入教师解析图。' : '学生卷和课堂课件只使用题图。';
      insert.textContent = result.solution ? '插入题图和解析图' : '插入题图';
      download.textContent = teacher ? '导出解析图 SVG' : '导出题图 SVG';
    } catch (err) {
      result = undefined;
      status.textContent = errorMessage(err);
      image.hidden = true;
      image.removeAttribute('src');
      caption.textContent = '';
    }
    download.disabled = !result || !bridge.exportScienceFigure;
    insert.disabled = !result;
    drafts.set(select.value,field.value);
  }
  function load() {
    const template = scienceTemplates[select.value as keyof typeof scienceTemplates];
    field.value = drafts.get(select.value) || JSON.stringify(template,null,2);
    role.value = 'student';
    render();
    updateFormula();
  }
  function updateFormula() {
    let fn;
    try { fn = JSON.parse(field.value).objects?.find((o: {kind:string}) => o.kind === 'function'); }
    catch { fn = undefined; }
    input.parentElement!.hidden = !fn;
    input.value = fn?.expr || '';
  }
  input.oninput = () => {
    const spec = JSON.parse(field.value);
    spec.objects.find((o: {kind:string}) => o.kind === 'function').expr = input.value;
    field.value = JSON.stringify(spec,null,2);
    render();
  };
  field.oninput = () => { render(); updateFormula(); };
  select.onchange = load;
  role.onchange = render;
  cancel.onclick = () => dialog.close();
  dialog.querySelector<HTMLButtonElement>('[data-copy]')!.onclick = () => {
    status.textContent = copyFromClick(field.value) ? '已复制绘图数据' : '可选中绘图数据后手动复制。';
  };
  const run = async (task: () => Promise<void>) => {
    if (busy) return;
    busy = true;
    const fields = [...dialog.querySelectorAll<HTMLButtonElement>('button:enabled,input:enabled,select:enabled,textarea:enabled')];
    fields.forEach(el => {el.disabled=true;});
    try { await task(); } catch (err) { status.textContent = errorMessage(err); }
    finally { busy = false; fields.forEach(el => {el.disabled=false;}); }
  };
  download.onclick = () => void run(async () => {
    const saved = await bridge.exportScienceFigure!(field.value, role.value as Role);
    if (!saved.cancelled) status.textContent = '已导出 SVG 矢量图';
  });
  insert.onclick = () => void run(async () => {
    if (!result) return;
    const student = await bridge.importImage(await toPng(result.student), '题图');
    const teacher = result.solution ? await bridge.importImage(await toPng(result.solution),'解析图-仅教师') : undefined;
    if (teacher && teacher.id === student.id) throw Error('两张图完全相同，请检查辅助图层。');
    if (dialog.isConnected) { apply(student.id,teacher?.id); dialog.close(); }
  });
  dialog.onkeydown = event => event.stopPropagation();
  dialog.oncancel = event => { if (busy) event.preventDefault(); };
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  load();
  dialog.showModal();
}
