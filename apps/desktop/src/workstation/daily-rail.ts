import type { Upstream } from './runtime';

const sizeClass = () => window.innerWidth <= 1280 ? 'narrow' : 'wide';
const storageKey = (size: string) => 'classmemo.dailyRail.' + size;

// Refresh counters for the same class without discarding an unfinished quick todo.
export function refreshClassroomRail(u: Upstream) {
  const draft = document.querySelector<HTMLInputElement>('#rail #todoNew');
  const focused = !!draft && document.activeElement === draft;
  u.Cls.renderRail();
  if (draft && (draft.value || focused)) {
    document.querySelector('#rail #todoNew')?.replaceWith(draft);
    if (focused) draft.focus({ preventScroll: true });
  }
}

export function classroomDailyRail(u: Upstream, resizeRoom: () => void) {
  const expanded: Partial<Record<'narrow' | 'wide', boolean>> = {};
  for (const size of ['narrow', 'wide'] as const) {
    try {
      const saved = localStorage.getItem(storageKey(size));
      if (saved === 'open' || saved === 'closed') expanded[size] = saved === 'open';
    } catch { /* Keep the preference in this window. */ }
  }
  let pane: HTMLElement | undefined;
  let button: HTMLButtonElement, rail: HTMLElement;
  const pageObserver = new MutationObserver(() => {
    const wasHidden = pane?.hidden;
    sync();
    if (wasHidden && !pane?.hidden) resizeRoom();
  });
  function sync() {
    if (!pane?.isConnected) return;
    const app = pane.parentElement!;
    const classroom = u.UI.page === 'class' && !app.hasAttribute('data-workspace-page');
    const size = sizeClass();
    const open = classroom && (expanded[size] ?? (size === 'wide'));
    const label = open ? '收起课堂概况' : '展开课堂概况';
    if (classroom && !open && rail.contains(document.activeElement)) button.focus({preventScroll:true});
    pane.hidden = !classroom;
    app.classList.toggle('rail-open', open);
    pane.dataset.open = String(open);
    rail.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    button.setAttribute('aria-label', label);
    button.title = label;
  }
  function toggle() {
    if (!pane?.isConnected || pane.hidden) return;
    const open = button.getAttribute('aria-expanded') !== 'true', size = sizeClass();
    expanded[size] = open;
    try { localStorage.setItem(storageKey(size), open ? 'open' : 'closed'); } catch { /* In-memory choice still works. */ }
    sync();
    resizeRoom();
    (open ? rail : button).focus({ preventScroll:true });
  }
  function onKey(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.isComposing || !pane?.isConnected || pane.dataset.open !== 'true') return;
    if (!(event.target instanceof Node) || !pane.contains(event.target) || document.querySelector('#modalHost > *, #drawerHost > *, #pop')) return;
    event.preventDefault(); event.stopPropagation(); toggle();
  }
  window.addEventListener('resize', sync);
  document.addEventListener('keydown', onKey, true);
  return {
    mount() {
      const app = document.getElementById('app'), content = document.getElementById('rail');
      if (!app || !content) return;
      app.querySelector('.class-page .rail-toggle')?.remove();
      if (!pane?.isConnected) {
        pane = document.createElement('aside');
        pane.className = 'cm-overview';
        pane.setAttribute('aria-label', '课堂概况');
        pane.innerHTML = '<header><strong>课堂概况</strong><button type="button" class="cm-overview-toggle"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M15 4v16"/><path class="cm-overview-chevron" d="m8.5 9 3 3-3 3"/></svg></button></header>';
        content.before(pane);
        rail = content;
        rail.tabIndex = -1;
        rail.setAttribute('aria-label', '课堂侧栏');
        pane.append(rail);
        button = pane.querySelector('button')!;
        button.addEventListener('click', toggle);
        button.setAttribute('aria-controls', rail.id);
        pageObserver.disconnect();
        pageObserver.observe(app, {attributes:true, attributeFilter:['data-workspace-page']});
      }
      sync();
    },
    sync, toggle,
    dispose() {
      window.removeEventListener('resize', sync);
      document.removeEventListener('keydown', onKey, true);
      pageObserver.disconnect();
      if (pane?.isConnected) {
        pane.parentElement?.classList.remove('rail-open');
        pane.before(rail); rail.hidden = false; pane.remove();
      }
    },
  };
}
