// Match the workstation breakpoint where the docked overview becomes a flyout.
const sizeClass = () => window.innerWidth <= 1280 ? 'narrow' : 'wide';
const storageKey = (size: string) => 'classmemo.dailyRail.' + size;

export function classroomDailyRail(resizeRoom: () => void) {
  const expanded: Partial<Record<'narrow' | 'wide', boolean>> = {};
  for (const size of ['narrow', 'wide'] as const) {
    try {
      const saved = localStorage.getItem(storageKey(size));
      if (saved === 'open' || saved === 'closed') expanded[size] = saved === 'open';
    } catch { /* The choice still works for this window. */ }
  }
  let button: HTMLButtonElement | null = null;
  function sync() {
    const app = button?.closest('#app');
    if (!app || !button?.isConnected) return;
    const size = sizeClass();
    const open = expanded[size] ?? (size === 'wide');
    if (!open && app.querySelector('#rail')?.contains(document.activeElement)) button.focus({ preventScroll: true });
    app.classList.toggle('rail-open', open);
    const label = open ? '收起今日概况' : '展开今日概况';
    button.setAttribute('aria-expanded', String(open));
    button.title = label;
    const caption = button.querySelector('span')!;
    if (caption.textContent !== label) caption.textContent = label;
  }
  function toggle() {
    if (!button?.isConnected) return;
    const open = button.getAttribute('aria-expanded') !== 'true';
    const size = sizeClass();
    expanded[size] = open;
    try { localStorage.setItem(storageKey(size), open ? 'open' : 'closed'); } catch { /* Keep the in-memory preference. */ }
    sync();
    resizeRoom();
    if (open) document.getElementById('rail')?.focus({ preventScroll: true });
    else button.focus({ preventScroll: true });
  }
  function onKey(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.isComposing || button?.getAttribute('aria-expanded') !== 'true') return;
    if (!(event.target instanceof Node) || (event.target !== button && !document.getElementById('rail')?.contains(event.target))) return;
    if (document.querySelector('#modalHost > *, #drawerHost > *, #pop')) return;
    event.preventDefault(); event.stopPropagation(); toggle();
  }
  window.addEventListener('resize', sync);
  document.addEventListener('keydown', onKey, true);
  return {
    mount() {
      button = document.querySelector<HTMLButtonElement>('.class-page .rail-toggle');
      if (!button) return;
      const rail = document.getElementById('rail');
      if (rail) {
        rail.tabIndex = -1;
        rail.setAttribute('aria-label', '今日概况');
      }
      button.type = 'button';
      button.classList.remove('btn-icon');
      button.removeAttribute('aria-label');
      button.setAttribute('aria-controls', 'rail');
      button.querySelector('svg')?.setAttribute('aria-hidden', 'true');
      button.append(document.createElement('span'));
      // Keep the switch in view even when the teaching toolbar scrolls horizontally.
      button.closest('.class-page')!.append(button);
      sync();
    },
    toggle,
    dispose() {
      window.removeEventListener('resize', sync);
      document.removeEventListener('keydown', onKey, true);
    },
  };
}
