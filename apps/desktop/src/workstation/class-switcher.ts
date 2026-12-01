import { escapeMarkup as esc } from './classroom-model';
import { initials } from './homework-roster';
import type { Upstream } from './runtime';
import './class-switcher.css';

type ClassEntry = { id: string; name: string; students: unknown[] };
const normalize = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[\s()（）]/g, '');
const arrow = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m4 6 4 4 4-4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

export function installClassSwitcher(u: Upstream) {
  const oldRender = u.renderClsBar, oldFit = u.fitClsBar;
  let bar: HTMLElement | null = null;
  let signature = '';

  function render() {
    const host = document.getElementById('clsBar');
    if (!host) return;
    const classes: ClassEntry[] = u.S.classes;
    const current: ClassEntry | undefined = u.curCls();
    if (!current || !classes.length) {
      host.innerHTML = '<button class="btn btn-dark btn-sm" data-act="cls-new">新建班级</button>';
      bar = null;
      return;
    }
    const key = JSON.stringify(classes.map(c => [c.id,c.name,c.students.length,u.isHr(c.id),u.clsColor(c),!!u.currentLesson(c.id)])) + current.id;
    if (bar !== host || key !== signature) {
      const oldPanel = host.querySelector<HTMLElement>('[popover]');
      const wasOpen = oldPanel?.matches(':popover-open');
      const query = oldPanel?.querySelector('input')?.value || '';
      const focused = (document.activeElement as HTMLElement)?.closest<HTMLElement>('[data-cid]')?.dataset.cid;
      bar = host;
      signature = key;
      const shortcuts = classes.length <= 3 ? classes.filter(c => c.id !== current.id) : [];
      host.innerHTML = '<button type="button" class="cm-class-trigger" popovertarget="cm-class-picker" aria-haspopup="dialog" title="'+esc(current.name)+' · 切换班级" aria-label="切换班级，当前'+esc(current.name)+'">'+
        '<i class="cdot"></i><b>'+esc(current.name)+'</b>'+(u.isHr(current.id) ? '<small>班主任</small>' : '')+arrow+'</button>'+
        (shortcuts.length ? '<div class="cm-class-shortcuts">'+shortcuts.map(c =>
          '<button type="button" data-act="cls-switch" data-cid="'+esc(c.id)+'" title="'+esc(c.name)+'">'+esc(c.name)+'</button>').join('')+'</div>' : '')+
        '<span class="cm-class-live"></span><div id="cm-class-picker" popover="auto" role="dialog" aria-label="切换班级">'+
        (classes.length >= 6 ? '<input type="search" class="inp" aria-label="搜索班级" placeholder="班名、班号或拼音首字母">' : '')+
        '<div class="cm-class-options"></div><footer><button type="button" data-act="cls-new">＋ 新建班级</button>'+
        '<button type="button" data-act="hr-toggle" data-cid="'+esc(current.id)+'">'+(u.isHr(current.id) ? '取消班主任身份' : '设为班主任班')+'</button></footer></div>';
      const trigger = host.querySelector<HTMLButtonElement>('.cm-class-trigger')!;
      trigger.querySelector<HTMLElement>('.cdot')!.style.backgroundColor = u.clsColor(current);
      const panel = host.querySelector<HTMLElement>('[popover]')!;
      const options = panel.querySelector<HTMLElement>('.cm-class-options')!;
      const search = panel.querySelector<HTMLInputElement>('input');
      function filter() {
        const term = normalize(search?.value ?? '');
        const matches = classes.filter(c => !term || normalize(c.name).includes(term) || normalize(initials(c.name)).includes(term));
        options.innerHTML = matches.map(c => {
          const selected = c.id === current!.id;
          const details = [u.isHr(c.id) ? '班主任班' : '', u.currentLesson(c.id) ? '上课中' : '', c.students.length+' 人'].filter(Boolean).join(' · ');
          return '<button type="button" data-act="cls-switch" data-cid="'+esc(c.id)+'" title="'+esc(c.name)+'"'+(selected ? ' aria-current="true"' : '')+'>'+
            '<span><strong>'+esc(c.name)+'</strong><small>'+details+'</small></span>'+(selected ? '<b aria-hidden="true">✓</b>' : '')+'</button>';
        }).join('') || '<p role="status">没有找到匹配的班级</p>';
        options.scrollTop = 0;
      }
      if (search) search.oninput = filter;
      panel.addEventListener('beforetoggle', e => {
        const opening = (e as ToggleEvent).newState === 'open';
        panel.toggleAttribute('data-class-picker-open', opening);
        if (opening) {
          if (search) search.value = '';
          filter();
        }
      });
      panel.addEventListener('toggle', () => {
        if (!panel.matches(':popover-open')) return;
        if (panel.contains(document.activeElement)) return;
        const selected = options.querySelector<HTMLButtonElement>('button[aria-current]');
        (search ?? selected ?? options.querySelector('button'))?.focus();
      });
      panel.onclick = e => {
        const b = (e.target as Element).closest<HTMLButtonElement>('button[data-act]');
        if (!b) return;
        panel.hidePopover();
        if (b.dataset.act === 'cls-switch') {
          e.stopPropagation();
          if (b.dataset.cid !== current!.id) u.switchCls(b.dataset.cid);
          host.querySelector<HTMLElement>('.cm-class-trigger')?.focus({preventScroll:true});
        }
      };
      panel.onkeydown = e => {
        if (e.isComposing) return;
        const choices = Array.from(options.querySelectorAll('button'));
        const i = choices.indexOf(document.activeElement as HTMLButtonElement);
        if (e.target === search && e.key === 'Enter') {
          e.preventDefault(); choices[0]?.click();
        } else if ((i >= 0 || e.target === search) && ['ArrowDown','ArrowUp'].includes(e.key) && choices.length) {
          e.preventDefault();
          const next = e.key === 'ArrowDown' ? (i+1)%choices.length : i <= 0 ? choices.length-1 : i-1;
          choices[next].focus();
        }
      };
      if (wasOpen) {
        panel.showPopover();
        if (search) search.value = query;
        filter();
        const restore = Array.from(panel.querySelectorAll<HTMLButtonElement>('[data-cid]')).find(b => b.dataset.cid === focused);
        (restore ?? search)?.focus({preventScroll:true});
      }
    }
    const live = host.querySelector<HTMLElement>('.cm-class-live')!;
    const status = u.currentLesson(current.id) ? u.clsStatusText(current) : '';
    if (live.innerHTML !== status) live.innerHTML = status;
    host.toggleAttribute('data-live-lesson', !!status);
  }
  u.renderClsBar = render;
  // The classroom grid and the bar's own container query own its width.
  u.fitClsBar = () => {};
  return () => { u.renderClsBar = oldRender; u.fitClsBar = oldFit; };
}
