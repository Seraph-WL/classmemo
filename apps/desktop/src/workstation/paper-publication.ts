import { blueprint, changeStamp, cleanQuestion, cleanRadicals, type QuestionData } from '@classmemo/shared';
import { copyFromClick } from '../copy';
import type { Upstream } from './runtime';
import './paper-publication.css';

export function showBlueprint(items: Parameters<typeof blueprint>[0]) {
  const {table,tsv}=blueprint(items);
  const dialog = document.createElement('dialog');
  dialog.className = 'cm-tool-dialog cm-blueprint';
  dialog.setAttribute('aria-label','双向细目表');
  dialog.innerHTML = '<h2>双向细目表</h2><p>多知识点题按知识点均分分值，合计只算一次。</p>' +
    '<div class="cm-grid-scroll"><table aria-label="知识点与难度分值分布"></table></div>' +
    '<footer><span role="status"></span><button type="button">关闭</button><button type="button" class="cm-primary">复制到 Excel</button></footer>';
  const grid=dialog.querySelector('table')!;
  const head=grid.createTHead(), body=grid.createTBody(), foot=grid.createTFoot();
  table.forEach((cells,i)=>{
    const row = (i===0 ? head : i===table.length-1 ? foot : body).insertRow();
    cells.forEach((text,j)=>{
      const cell = document.createElement(!i || !j ? 'th' : 'td');
      cell.textContent = text;
      row.append(cell);
    });
  });
  const [close,copy] = dialog.querySelectorAll('button');
  close.onclick = () => dialog.close();
  copy.onclick = async () => {
    const status=dialog.querySelector('[role=status]')!;
    try { if (!copyFromClick(tsv)) await navigator.clipboard.writeText(tsv); status.textContent='已复制，可直接粘贴到表格。'; }
    catch { status.textContent='无法访问剪贴板，请选中表格后复制。'; }
  };
  dialog.onkeydown=e=>e.stopPropagation();
  dialog.onclose=()=>dialog.remove();
  document.body.append(dialog); dialog.showModal();
}

type StoredQuestion = {
  id:string; qid?:string; stem:string; type:string; opts:string[]; score:number; ans:string; ana:string;
  img?:string; extraFigureKeys?:string[]; answerFigureKeys?:string[]; kp:string[]; diff:number; bankStamp?:string;
  reviewed?:boolean; src?:string;
};
const stamp = (q:StoredQuestion) => changeStamp([q.type,q.stem,q.opts,q.ans,q.ana,q.kp,q.diff,q.img || '',q.extraFigureKeys || [],q.answerFigureKeys || []]);

// The quick print / blank answer-sheet entry also uses an allow-list. The
// upstream formatter must never receive the source question or the answer image.
export function publicPrint(p: Upstream, images: Record<string,string>) {
  return {
    title:String(p.title),kind:String(p.kind),sub:String(p.sub || ''),note:String(p.note || ''),
    cids:(p.cids as string[]).map(String),
    items:(p.items as StoredQuestion[]).map((q,index)=>{
      if (q.reviewed===false || q.src==='photo-inbox') throw Error('第 '+(index+1)+' 题尚未校对。');
      const excluded=new Set(q.answerFigureKeys || []);
      const hidden=new Set([...excluded].map(key=>images[key]).filter(Boolean));
      const keys = [q.img,...(q.extraFigureKeys || [])].filter((key):key is string=>
        typeof key==='string' && !!key && !excluded.has(key) && !hidden.has(images[key]));
      return {type:String(q.type),stem:String(q.stem),score:Number(q.score),opts:q.opts.map(String),
        img:keys[0] || '',extraFigureKeys:keys.slice(1)};
    })
  };
}

export function installPublication(u:Upstream) {
  const normalize=u.normQ, render=u.renderQpPaper, print=u.qPrint;
  u.normQ = (raw?:Upstream) => {
    const result:StoredQuestion = cleanQuestion(normalize(raw));
    if (result.qid && !result.bankStamp) result.bankStamp=stamp(result);
    return result;
  };
  u.qPrint = (p:Upstream,mode:string) => {
    if (mode==='answer') return print(p,mode);
    try { return print(publicPrint(p,u.S.qimg || {}),mode); }
    catch(error) { u.UI.toast((error as Error).message); }
  };
  // Normalize pasted source before parsing, including the importer preview.
  const normalizeInput = (event:Event) => {
    const node=event.target;
    if (!(node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) || !node.closest('#qiBody,#qeBody,#qkBody')) return;
    const value=cleanRadicals(node.value);
    if (value===node.value) return;
    const {selectionStart:start,selectionEnd:end}=node;
    node.value=value;
    if (start!==null) node.setSelectionRange(start,end);
  };
  document.addEventListener('input',normalizeInput,true);
  u.renderQpPaper = () => {
    render();
    const p=u.curPaper(false), panel=document.querySelector('#qpPaper');
    if (!p?.items.length || !panel) return;
    const items=p.items as StoredQuestion[];
    const button = document.createElement('button');
    button.className='btn btn-xs btn-light cm-blueprint-open'; button.type='button';
    button.textContent='双向细目表';
    button.onclick=()=>showBlueprint(items.map(q=>({points:q.score,question:{
      knowledgePoints:q.kp,difficulty:(['easy','medium','hard'] as QuestionData['difficulty'][])[q.diff-1]}})));
    panel.querySelector('.qp-stat')?.append(button);
    const originals = new Map<string,StoredQuestion>(u.S.qb.map((q:StoredQuestion)=>[q.id,q]));
    for (const input of panel.querySelectorAll<HTMLElement>('[data-inp="qp-score"]')) {
      const index=Number(input.dataset.i), item=items[index];
      const source=item.qid && originals.get(item.qid);
      if (!source || (item.bankStamp || stamp(item))===stamp(source)) continue;
      const update=document.createElement('button');
      update.type='button'; update.className='btn btn-xs btn-light cm-sync-question';
      const published=u.paperStatus(p)!=='草稿';
      update.textContent=published?'原题已改 · 另存新卷':'原题已改 · 同步此题';
      update.onclick=()=>{
        const detail = '第 '+(index+1)+' 题将使用题库中的最新内容，保留本卷分值。'+
          (published?'原试卷和批改记录会保留。':'本卷里单独编辑的内容会被替换。');
        u.UI.confirm(published?'将这道题同步到新卷？':'同步题库原题？', detail, published?'另存并同步':'同步此题',()=>{
          if (u.curPaper(false)!==p || p.items[index]!==item || !item.qid || u.qById(item.qid)!==source) {
            u.UI.toast('试卷或原题有变化，请重新打开后核对。'); return;
          }
          let dest=p;
          if (published) {
            dest=structuredClone(p);
            dest.id=u.uid('pp'); dest.title=(String(p.title).slice(0,35)+'（新版）');
            dest.ct=Date.now(); dest.pub={exam:'',hw:{}};
            for (const q of dest.items) q.id=u.uid('pi');
            u.S.papers.push(dest); u.QP.pid=dest.id;
          }
          const replacement=structuredClone(source);
          Object.assign(replacement,{id:dest.items[index].id,qid:source.id,score:item.score,bankStamp:stamp(source)});
          dest.items[index]=replacement;
          u.sortItems(dest); u.qpSave(dest,published?0:2);
          if (published) u.UI.go('qpaper');
          u.UI.toast(published?'已另存新卷并同步原题。':'已同步原题，分值不变。');
        });
      };
      input.closest('.qp-item')?.querySelector('.qp-q')?.append(update);
    }
  };
  return ()=>{
    document.removeEventListener('input',normalizeInput,true);
    u.normQ=normalize; u.qPrint=print; u.renderQpPaper=render;
  };
}
