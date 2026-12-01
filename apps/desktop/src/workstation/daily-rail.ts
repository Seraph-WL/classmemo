import { escapeMarkup as esc } from './classroom-model';
import type { Upstream } from './runtime';

const sizeClass = () => window.innerWidth <= 1280 ? 'narrow' : 'wide';
const storageKey = (size: string) => 'classmemo.dailyRail.' + size;

function agenda(u: Upstream) {
  const today = u.todayStr(), cls = u.curCls();
  const lessons = u.lessonsOn(today) as Upstream[];
  const names = cls && u.isHr(cls.id) ? u.dutyOn(cls.id, today).map((s: Upstream) => esc(s.name)) : [];
  return '<div class="rail-date">' + esc(new Date().toLocaleDateString('zh-CN', { month:'long', day:'numeric', weekday:'long' })) + '</div>' +
    '<section class="rail-sec"><h3>今日课程</h3>' + (lessons.map(({p, slot, base, cancelled}) =>
      '<div class="cm-agenda-lesson"><time>' + esc(p.start) + '</time><span>' + esc(p.name) + ' · ' +
        esc(u.slotTitle(slot || base)) + (cancelled ? '（停课）' : '') + '</span></div>').join('') || '<p>今天没有排课</p>') + '</section>' +
    (names.length ? '<section class="rail-sec"><h3>' + esc(cls.name) + ' · 今日值日</h3><p>' + names.join('、') + '</p></section>' : '');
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
  let button: HTMLButtonElement, summary: HTMLElement, rail: HTMLElement;
  const pageObserver = new MutationObserver(sync);
  function sync() {
    if (!pane?.isConnected) return;
    const app = pane.parentElement!;
    const size = sizeClass(), open = expanded[size] ?? (size === 'wide');
    const classroom = u.UI.page === 'class' && !app.hasAttribute('data-workspace-page');
    const label = open ? '收起今日概况' : '展开今日概况';
    if (!open && pane.contains(document.activeElement)) button.focus({preventScroll:true});
    app.classList.toggle('rail-open', open);
    pane.dataset.open = String(open);
    rail.hidden = !open || !classroom;
    summary.hidden = !open || classroom;
    if (!summary.hidden) {
      const html = agenda(u);
      if (summary.innerHTML !== html) summary.innerHTML = html;
    }
    button.setAttribute('aria-controls', classroom ? rail.id : summary.id);
    button.setAttribute('aria-expanded', String(open));
    button.setAttribute('aria-label', label);
    button.title = label;
  }
  function toggle() {
    if (!pane?.isConnected) return;
    const open = button.getAttribute('aria-expanded') !== 'true', size = sizeClass();
    expanded[size] = open;
    try { localStorage.setItem(storageKey(size), open ? 'open' : 'closed'); } catch { /* In-memory choice still works. */ }
    sync();
    resizeRoom();
    (open ? rail.hidden ? summary : rail : button).focus({ preventScroll:true });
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
        pane.setAttribute('aria-label', '今日概况');
        pane.innerHTML = '<header><strong>今日概况</strong><button type="button" class="cm-overview-toggle"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M15 4v16"/><path class="cm-overview-chevron" d="m8.5 9 3 3-3 3"/></svg></button></header>';
        content.before(pane);
        rail = content;
        rail.tabIndex = -1;
        rail.setAttribute('aria-label', '课堂侧栏');
        summary = document.createElement('section');
        summary.id = 'cm-daily-agenda'; summary.tabIndex = -1;
        summary.setAttribute('aria-label', '今日概况');
        pane.append(rail, summary);
        button = pane.querySelector('button')!;
        button.addEventListener('click', toggle);
        app.classList.add('cm-three-columns');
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
        pane.parentElement?.classList.remove('cm-three-columns');
        pane.before(rail); rail.hidden = false; pane.remove();
      }
    },
  };
}
