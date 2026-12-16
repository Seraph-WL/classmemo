import type { Upstream } from './runtime';
import './classroom-guide.css';

const tools = [
  { key:'book-corner', action:'cm-room-book', label:'图书角' },
  { key:'english-corner', action:'cm-room-english', label:'英语角' },
  { key:'duty-roster', action:'duty-open', label:'值日表' },
];
const pinIcon = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="m8 4 2-2 12 12-2 2-3-1-5 5-1-4-3-3-4-1 5-5z"/><path d="m9 15-7 7"/></svg>';

export function classroomGuide(u: Upstream) {
  let step = 0;
  let replayMode: string | undefined;
  let previousDemo: boolean | undefined;
  const pins = (): string[] => {
    const value = u.S.settings.classroomPins;
    return Array.isArray(value) ? tools.filter(t => value.includes(t.key)).map(t => t.key) : [];
  };
  function syncDock() {
    const dock = document.getElementById('dock');
    const cls = u.curCls?.();
    if (!dock || !cls) return;
    dock.querySelector('.cm-room-guide')?.remove();
    dock.querySelector('.cm-room-pins')?.remove();
    if (u.Cls.mode === 'daily') {
      const pinned = pins();
      const shortcuts = document.createElement('span');
      shortcuts.className = 'cm-room-pins';
      shortcuts.setAttribute('role','group');
      shortcuts.setAttribute('aria-label','常用角落');
      for (const tool of tools) {
        if (!pinned.includes(tool.key) || tool.action === 'duty-open' && !u.isHr(cls.id)) continue;
        const button = document.createElement('button');
        button.type = 'button'; button.textContent = tool.label;
        button.dataset.act = tool.action;
        shortcuts.append(button);
      }
      if (shortcuts.childElementCount) dock.querySelector(':scope > .seg')?.append(shortcuts);
    }
    const demo = !!u.S.demo;
    if (demo !== previousDemo || replayMode && replayMode !== u.Cls.mode) {
      previousDemo = demo;
      replayMode = undefined;
      step = 0;
    }
    const key = demo ? 'demo' : 'workspace';
    if (!replayMode && (u.Cls.mode !== 'daily' || u.S.settings.classroomGuideSeen?.[key])) return;
    // Part of the measured dock: no backdrop, focus trap, seat obstruction or
    // changes to the classroom SVG copied into the student window.
    const guide = document.createElement('aside');
    guide.className = 'cm-room-guide';
    guide.setAttribute('aria-label','课堂提示');
    guide.innerHTML = '<span role="status"></span><button type="button" data-guide-next></button>' +
      '<button type="button" data-guide-skip>跳过</button>';
    const tips = [
      cls.students?.length ? '点学生查看档案，悬停可记录表现。' : '点空座位添加学生，也可以批量导入名单。',
      '悬停图书角、英语角查看用途，点一下就能打开。',
      '在「课堂工具」固定常用角落，也可以重看提示。',
    ];
    const next = guide.querySelector<HTMLButtonElement>('[data-guide-next]')!;
    const skip = guide.querySelector<HTMLButtonElement>('[data-guide-skip]')!;
    function update() {
      guide.querySelector('span')!.textContent = (step + 1) + ' / ' + tips.length + '　' + tips[step];
      next.textContent = step === tips.length - 1 ? '知道了' : '下一步';
      skip.hidden = step === tips.length - 1;
      guide.dataset.step = String(step + 1);
    }
    function finish() {
      step = 0; replayMode = undefined;
      const settings = u.S.settings;
      if (!settings.classroomGuideSeen?.[key]) {
        settings.classroomGuideSeen = { ...settings.classroomGuideSeen, [key]:true };
        u.save();
      }
      const focused = guide.contains(document.activeElement);
      guide.remove();
      if (focused) dock?.querySelector<HTMLButtonElement>('[data-mode].on')?.focus({preventScroll:true});
      if (u.Cls.view?.fit) u.fitView();
    }
    next.onclick = () => {
      if (step === tips.length - 1) { finish(); return; }
      step++; update();
      if (u.Cls.view?.fit) u.fitView();
    };
    skip.onclick = finish;
    update();
    dock.prepend(guide);
  }
  function bindControls(host: HTMLElement) {
    for (const tool of tools) {
      const opener = host.querySelector<HTMLButtonElement>('[data-cm="' + tool.key + '"]');
      if (!opener) continue;
      const pair = document.createElement('span');
      pair.className = 'cm-pin-pair';
      opener.replaceWith(pair);
      const toggle = document.createElement('button');
      toggle.type = 'button'; toggle.className = 'btn btn-sm btn-light';
      toggle.innerHTML = pinIcon;
      function sync() {
        const active = pins().includes(tool.key);
        toggle.setAttribute('aria-pressed', String(active));
        toggle.title = active ? '取消固定' + tool.label : '固定' + tool.label + '到「上课」底栏';
        toggle.setAttribute('aria-label', toggle.title);
      }
      toggle.onclick = () => {
        const current = pins();
        u.S.settings.classroomPins = current.includes(tool.key) ? current.filter(key => key !== tool.key) : [...current, tool.key];
        u.save();
        sync();
        syncDock();
        if (u.Cls.view?.fit) u.fitView();
      };
      sync();
      pair.append(opener,toggle);
    }
    const replayButton = host.querySelector<HTMLButtonElement>('[data-replay-guide]');
    if (replayButton) replayButton.onclick = () => {
      u.UI.closeModal();
      step = 0;
      replayMode = u.Cls.mode;
      syncDock();
      if (u.Cls.view?.fit) u.fitView();
      document.querySelector<HTMLButtonElement>('[data-guide-next]')?.focus({preventScroll:true});
    };
  }

  const events = new AbortController();
  const tooltip = document.createElement('div');
  tooltip.className = 'cm-fixture-label';
  tooltip.setAttribute('role','tooltip');
  let active: SVGElement | undefined;
  function hide() {
    active?.removeAttribute('data-cm-hint');
    active = undefined;
    tooltip.remove();
  }
  function show(event: Event) {
    if (!(event.target instanceof Element) || u.UI.page !== 'class' || u.Cls?.down || u.Cls?.picking) return;
    const item = event.target.closest<SVGElement>('#app #stage [data-sact][aria-label]');
    if (!item || item === active) return;
    const stage = item.closest<HTMLElement>('#stage')!;
    hide();
    active = item;
    item.setAttribute('data-cm-hint','');
    const label = item.getAttribute('aria-label')!;
    tooltip.textContent = item.classList.contains('cm-board-handle') ? label + ' · 轻点或拖动' : label;
    stage.append(tooltip);
    const box = item.getBoundingClientRect(), bounds = stage.getBoundingClientRect();
    const left = box.left - bounds.left + (box.width - tooltip.offsetWidth) / 2;
    const top = box.top - bounds.top - tooltip.offsetHeight - 8;
    tooltip.style.left = Math.max(4, Math.min(left,bounds.width - tooltip.offsetWidth - 4)) + 'px';
    tooltip.style.top = Math.max(4, Math.min(top >= 4 ? top : box.bottom - bounds.top + 8, bounds.height - tooltip.offsetHeight - 4)) + 'px';
  }
  const options = {signal:events.signal};
  document.addEventListener('pointerover', show, options);
  document.addEventListener('focusin', show, options);
  document.addEventListener('pointerout', e => {
    if (active && (!(e.relatedTarget instanceof Node) || !active.contains(e.relatedTarget))) hide();
  }, options);
  document.addEventListener('focusout', hide, options);
  document.addEventListener('pointerdown', hide, { ...options, capture:true });
  document.addEventListener('wheel', hide, { ...options, passive:true });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') hide(); }, options);
  window.addEventListener('blur',hide,options);
  window.addEventListener('resize',hide,options);
  return { syncDock, bindControls, hide, dispose() { events.abort(); hide(); } };
}
