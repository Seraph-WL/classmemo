import type { Upstream } from './runtime';

export function enterWorkspace(element: HTMLElement | null) {
  if (!element?.animate) return;
  const previous = element.getAnimations().find(animation => animation.id === 'workspace-navigation');
  const style = getComputedStyle(element);
  const from = previous ? style.opacity : '.68';
  previous?.cancel();
  const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
  if (preference.matches) return;
  const animation = element.animate([{opacity: from}, {opacity: 1}], {
    id: 'workspace-navigation', duration: parseFloat(style.getPropertyValue('--motion-change')) || 155,
    easing: style.getPropertyValue('--ease-workbench').trim() || 'ease-out',
  });
  const stop = () => { if (preference.matches) animation.cancel(); };
  const cleanup = () => preference.removeEventListener('change', stop);
  preference.addEventListener('change', stop);
  void animation.finished.then(cleanup, cleanup);
}

export function installNotices(ui: Upstream) {
  const original = ui.toast;
  let active: HTMLElement | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const dismiss = () => { clearTimeout(timer); active?.remove(); active = undefined; };
  ui.toast = (message: string, duration = 2000) => {
    dismiss();
    const text = String(message);
    const notice = document.createElement('div');
    notice.className = 'toast';
    notice.setAttribute('role', 'status');
    const content = document.createElement('span');
    content.className = 'cm-toast-message'; content.textContent = text;
    if (text.length > 80) {
      const details = document.createElement('details'), summary = document.createElement('summary');
      summary.textContent = text.slice(0, 42) + '…';
      summary.title = '展开完整提示';
      const close = document.createElement('button'); close.type = 'button'; close.textContent = '关闭提示';
      close.onclick = dismiss;
      details.append(summary, content); notice.append(details, close);
    } else {
      notice.append(content);
      const schedule = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          if (active !== notice) return;
          notice.dataset.leaving = '';
          timer = setTimeout(dismiss, 100);
        }, Math.max(duration, text.length * 85));
      };
      notice.onpointerenter = () => {
        clearTimeout(timer);
        delete notice.dataset.leaving;
      };
      notice.onpointerleave = schedule;
      schedule();
    }
    active = notice;
    document.body.append(notice);
  };
  return () => { dismiss(); ui.toast = original; };
}

// An async list may initially be shorter than its saved position. Restore only until it
// fits, or until the teacher takes over scrolling, so loading a page never fights input.
export function restoreReadingPosition(view: HTMLElement, top: number) {
  view.scrollTop = top;
  if (!top || Math.abs(view.scrollTop - top) <= 1 || typeof ResizeObserver === 'undefined') return () => {};
  let observed: Element | null = null;
  const cancel = () => {
    observer.disconnect();
    children.disconnect();
    view.removeEventListener('wheel', cancel);
    view.removeEventListener('touchstart', cancel);
    view.removeEventListener('keydown', cancel);
    view.removeEventListener('pointerdown', cancel);
  };
  const restore = () => {
    view.scrollTop = top;
    if (Math.abs(view.scrollTop - top) <= 1) cancel();
  };
  const observer = new ResizeObserver(restore);
  const watchContent = () => {
    if (observed) observer.unobserve(observed);
    observed = view.lastElementChild;
    if (observed) observer.observe(observed);
    restore();
  };
  const children = new MutationObserver(watchContent);
  children.observe(view, { childList: true });
  observer.observe(view);
  for (const kind of ['wheel','touchstart','keydown','pointerdown']) view.addEventListener(kind, cancel, {passive:true});
  watchContent();
  return cancel;
}
