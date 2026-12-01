import type { Upstream } from './runtime';
import { shelves, type Shelf } from './readings/shelf';

export function readingCorner(u: Upstream) {
  const cls = u.curCls();
  if (!cls) return;
  u.UI.modal({title:'图书角',cls:'cm-modal cm-ink-dialog cm-library',wide:true,foot:false,
    body:'<div class="cm-shelves" role="group" aria-label="书架"></div><div class="cm-reading-desk"><section aria-label="篇目">'+
      '<input type="search" class="inp" placeholder="搜篇名、作者或正文" aria-label="搜索当前书架">'+
      '<div class="cm-reading-count" role="status"></div><div class="cm-reading-list"></div></section>'+
      '<article class="cm-ink-page" tabindex="0" aria-label="阅读正文"></article></div>',
    mount(host: HTMLElement) {
      const tabs = host.querySelector<HTMLElement>('.cm-shelves')!;
      const search = host.querySelector<HTMLInputElement>('input[type=search]')!;
      const count = host.querySelector<HTMLElement>('.cm-reading-count')!;
      const list = host.querySelector<HTMLElement>('.cm-reading-list')!;
      const page = host.querySelector<HTMLElement>('article')!;
      let shelf: Shelf = '古诗词';
      let previous: HTMLButtonElement | null = null;
      function text(parent: HTMLElement, tag: string, value: string, style?: string) {
        const el = document.createElement(tag);
        if (style) el.className = style;
        el.textContent = value;
        parent.append(el);
        return el;
      }
      function show(index: number, control: HTMLButtonElement) {
        const entry = shelves[shelf][index];
        previous?.setAttribute('aria-pressed','false');
        previous = control;
        control.setAttribute('aria-pressed','true');
        page.replaceChildren();
        text(page,'h3',entry.title);
        text(page,'small',[entry.author, entry.stage && shelf==='名著导读' ? entry.stage+'推荐' : ''].filter(Boolean).join(' · '));
        if (shelf==='名著导读') text(page,'h4','从这里读起');
        for (const p of entry.paragraphs) text(page,'p',p,shelf==='古诗词' ? 'cm-verse' : '');
        if (entry.question) {
          text(page,'h4','读后聊一聊');
          text(page,'p',entry.question,'cm-reading-question');
        }
        if (entry.clue) {
          const details = document.createElement('details');
          text(details,'summary','展开阅读提示');
          details.append(entry.clue);
          page.append(details);
        }
        page.scrollTop = 0;
      }
      function filter() {
        const query = search.value.trim().toLowerCase();
        const entries = shelves[shelf];
        const matches = entries.map((entry,index)=>({entry,index})).filter(({entry}) =>
          !query || [entry.title,entry.author,...entry.paragraphs].some(v=>v.toLowerCase().includes(query)));
        matches.sort((a,b)=>Number(b.entry.stage===u.S.settings.stage && !!b.entry.stage)-Number(a.entry.stage===u.S.settings.stage && !!a.entry.stage));
        const fragment = document.createDocumentFragment();
        for (const {entry,index} of matches) {
          const b = document.createElement('button');
          b.type='button'; b.dataset.index=String(index); b.setAttribute('aria-pressed','false');
          text(b,'b',entry.title);
          const line = shelf==='古诗词' ? entry.author+' · '+entry.paragraphs[0] : entry.author;
          text(b,'small',line); fragment.append(b);
        }
        list.replaceChildren(fragment); list.scrollTop=0; previous=null;
        count.textContent = matches.length+' '+(shelf==='名著导读' ? '本' : '篇');
        const first = list.querySelector('button');
        if (first) show(Number(first.dataset.index),first);
        else { page.replaceChildren(); text(page,'p','没有找到匹配的篇目，试试作者或原句。'); }
      }
      list.onclick = event => {
        const b = (event.target as Element)?.closest<HTMLButtonElement>('button');
        if (b) show(Number(b.dataset.index),b);
      };
      for (const category of Object.keys(shelves) as Shelf[]) {
        const b = document.createElement('button');
        b.type='button'; b.textContent=category; b.className='btn btn-light btn-sm';
        b.setAttribute('aria-pressed',String(category===shelf));
        b.onclick=()=>{
          if (category===shelf) return;
          shelf=category;
          tabs.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed','false');
          b.setAttribute('aria-pressed','true'); search.value=''; filter();
        };
        tabs.append(b);
      }
      search.oninput=filter; filter();
    },
  });
}
