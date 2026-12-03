import './sidebar.css';

const iconsWidth = 64;
const minWidth = 184;
const maxWidth = 352;
const collapseThreshold = 132;
const storageKey = 'classmemo.sidebar.v1';

type SizePreference = { width?: number; compact?: boolean };
type Preference = { narrow: SizePreference; wide: SizePreference };

function readPreference(): Preference {
  try {
    const data = JSON.parse(localStorage.getItem(storageKey) || '{}');
    const read = (item?: SizePreference) => ({
      width: typeof item?.width === 'number' && Number.isFinite(item.width) ? Math.max(minWidth, Math.min(maxWidth, item.width)) : undefined,
      compact: typeof item?.compact === 'boolean' ? item.compact : undefined,
    });
    return { narrow:read(data.narrow), wide:read(data.wide) };
  } catch { return { narrow:{}, wide:{} }; }
}

export function workstationSidebar(onLayoutChanged: (dragging: boolean) => void) {
  const preference = readPreference();
  const sizeClass = () => window.innerWidth <= 1080 ? 'narrow' : 'wide';
  const strip = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--cm-overview-strip')) || 0;
  const classroomColumns = '.with-rail:not([data-workspace-page])';
  let hasOverview = false;
  const limit = () => {
    const available = window.innerWidth - 480 - (hasOverview ? strip : 0);
    return available < minWidth ? iconsWidth : Math.min(maxWidth, available);
  };
  const expandedWidth = () => Math.min(limit(), preference[sizeClass()].width ?? preference.wide.width ?? (window.innerWidth > 1440 ? 216 : 200));
  const savedWidth = () => {
    const compact = preference[sizeClass()].compact ?? (sizeClass() === 'narrow');
    return compact || limit() < minWidth ? iconsWidth : expandedWidth();
  };
  const rootStyle = document.documentElement.style;
  const original = rootStyle.getPropertyValue('--side-w');
  let side: HTMLElement | null = null;
  let toggle: HTMLButtonElement | null = null;
  let handle: HTMLElement | null = null;
  let activeWidth = 0, layoutFrame = 0;
  let drag: { id: number; startX: number; startWidth: number } | null = null;
  function queueLayout() {
    if (!layoutFrame) layoutFrame = requestAnimationFrame(() => { layoutFrame = 0; onLayoutChanged(!!drag); });
  }
  function display(width: number) {
    if (!side || !handle || !toggle) return;
    const compact = width === iconsWidth;
    rootStyle.setProperty('--side-w', width + 'px');
    side.dataset.compact = String(compact);
    const action = compact ? '展开导航栏' : '收起导航栏';
    toggle.title = action;
    toggle.setAttribute('aria-label', action);
    toggle.setAttribute('aria-expanded', String(!compact));
    toggle.hidden = limit() === iconsWidth;
    handle.setAttribute('aria-valuemax', String(limit()));
    handle.setAttribute('aria-valuenow', String(width));
    handle.setAttribute('aria-valuetext', compact ? '图标栏' : width + ' 像素');
    if (width !== activeWidth) queueLayout();
    activeWidth = width;
  }
  function commit(width: number) {
    const current = preference[sizeClass()];
    current.compact = width === iconsWidth;
    if (width > iconsWidth) current.width = width;
    try { localStorage.setItem(storageKey, JSON.stringify(preference)); } catch { /* The current window still retains its choice. */ }
    display(width);
  }
  function stopDrag(accept: boolean) {
    if (!drag) return;
    const { id, startWidth } = drag;
    drag = null;
    if (handle?.hasPointerCapture(id)) handle.releasePointerCapture(id);
    document.documentElement.removeAttribute('data-cm-resizing-sidebar');
    if (accept && activeWidth !== startWidth) commit(activeWidth);
    else display(savedWidth());
    queueLayout();
  }
  const toggleWidth = () => commit(activeWidth === iconsWidth ? expandedWidth() : iconsWidth);
  const onResize = () => { stopDrag(false); display(savedWidth()); };
  const onBlur = () => stopDrag(false);
  const onEscape = (event: KeyboardEvent) => {
    if (drag && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); stopDrag(false); }
  };
  window.addEventListener('resize', onResize);
  window.addEventListener('blur', onBlur);
  window.addEventListener('keydown', onEscape, true);
  const observeColumns = new MutationObserver(() => {
    const visible = !!side?.parentElement?.matches(classroomColumns);
    if (visible === hasOverview) return;
    hasOverview = visible;
    onResize();
  });
  function mount() {
    stopDrag(false);
    observeColumns.disconnect();
    side = document.querySelector<HTMLElement>('#app > .side');
    if (!side || !side.querySelector('.brand')) return;
    const app = side.parentElement!;
    hasOverview = app.matches(classroomColumns);
    observeColumns.observe(app, { attributes:true, attributeFilter:['class', 'data-workspace-page'] });
    const brand = side.querySelector<HTMLElement>('.brand')!;
    side.id = 'cm-workstation-sidebar';
    side.setAttribute('aria-label', '工作台导航');
    toggle = document.createElement('button');
    toggle.type = 'button'; toggle.className = 'cm-sidebar-toggle';
    toggle.setAttribute('aria-controls', side.id);
    toggle.innerHTML = '<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="2.5" y="3.5" width="15" height="13" rx="2.5"/><path d="M7 4v12"/><path class="cm-sidebar-chevron" d="m13.4 7.5-2.5 2.5 2.5 2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    toggle.onclick = toggleWidth;
    brand.append(toggle);
    handle = document.createElement('div');
    handle.className = 'cm-sidebar-divider'; handle.tabIndex = 0;
    handle.setAttribute('role','separator'); handle.setAttribute('aria-label','调整导航栏宽度');
    handle.setAttribute('aria-orientation','vertical'); handle.setAttribute('aria-controls', side.id);
    handle.setAttribute('aria-valuemin',String(iconsWidth));
    handle.title = '拖动调整宽度，向左拖可收起。聚焦后可用左右方向键调整，回车收起或展开。';
    side.append(handle);
    handle.onpointerdown = event => {
      if (drag || event.button !== 0 || !event.isPrimary) return;
      event.preventDefault();
      drag = { id:event.pointerId, startX:event.clientX, startWidth:activeWidth };
      handle!.setPointerCapture(event.pointerId);
      document.documentElement.dataset.cmResizingSidebar = '';
    };
    const trackPointer = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.id) return;
      const target = Math.round(drag.startWidth + event.clientX - drag.startX);
      display(target < collapseThreshold ? iconsWidth : Math.min(limit(), Math.max(minWidth, target)));
    };
    handle.onpointermove = trackPointer;
    handle.onpointerup = event => {
      if (!drag || event.pointerId !== drag.id) return;
      trackPointer(event);
      stopDrag(true);
    };
    handle.onpointercancel = handle.onlostpointercapture = event => {
      if (event.pointerId === drag?.id) stopDrag(false);
    };
    handle.onkeydown = event => {
      const step = event.shiftKey ? 48 : 16;
      switch (event.key) {
        case 'ArrowLeft': commit(activeWidth <= minWidth ? iconsWidth : Math.max(minWidth,activeWidth-step)); break;
        case 'ArrowRight': commit(Math.min(limit(), activeWidth === iconsWidth ? minWidth : activeWidth+step)); break;
        case 'Home': commit(iconsWidth); break;
        case 'End': commit(limit()); break;
        case 'Enter': case ' ': toggleWidth(); break;
        default: return;
      }
      event.preventDefault();
    };
    display(savedWidth());
  }
  function rememberReadingState() {
    const top = side?.querySelector('.cm-side-scroll')?.scrollTop;
    const focused = document.activeElement;
    let selector = '';
    if (focused instanceof HTMLElement && side?.contains(focused)) {
      if (focused === handle) selector = '.cm-sidebar-divider';
      else if (focused === toggle) selector = '.cm-sidebar-toggle';
      else selector = ['data-act','data-page','data-id'].filter(attr => focused.hasAttribute(attr))
        .map(attr => `[${attr}="${CSS.escape(focused.getAttribute(attr)!)}"]`).join('');
    }
    return () => {
      const scroll = side?.querySelector('.cm-side-scroll');
      if (scroll && top !== undefined) scroll.scrollTop = top;
      if (!side || !selector || focused?.isConnected || document.activeElement !== document.body) return;
      const control = Array.from(side.querySelectorAll<HTMLElement>(selector)).find(el => el.getClientRects().length > 0);
      control?.focus({preventScroll:true});
    };
  }
  return { mount, rememberReadingState, dispose() {
    observeColumns.disconnect();
    stopDrag(false);
    window.removeEventListener('resize', onResize); window.removeEventListener('blur', onBlur);
    window.removeEventListener('keydown', onEscape, true);
    if (layoutFrame) cancelAnimationFrame(layoutFrame);
    toggle?.remove(); handle?.remove(); side?.removeAttribute('data-compact');
    if (original) rootStyle.setProperty('--side-w',original); else rootStyle.removeProperty('--side-w');
  } };
}
