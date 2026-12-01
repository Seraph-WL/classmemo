import { escapeMarkup as esc } from './classroom-model';
import { currentTeachingPeriod, nextTeachingPeriod, periodChangeLabel, teacherPeriods, type DayPeriod } from './teacher-agenda';
import type { Upstream } from './runtime';
import './class-agenda.css';

const arrow = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m6 4 4 4-4 4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function periodRow(p: DayPeriod, active: boolean) {
  const detail = [p.period, p.kind !== '正课' && p.kind !== p.title && p.kind, p.room, periodChangeLabel(p)].filter(Boolean).join(' · ');
  const body = '<time>' + esc(p.start) + '</time><span class="cm-agenda-place"><strong>' + esc(p.title) + '</strong>' +
    (detail ? '<small>' + esc(detail) + '</small>' : '') + '</span>';
  const row = p.classId && !p.cancelled
    ? '<button type="button" data-agenda-class="' + esc(p.classId) + '" title="进入' + esc(p.title) + '课堂">' + body + arrow + '</button>'
    : '<div>' + body + '</div>';
  return '<li data-agenda-period="' + esc(p.id) + '"' + (active ? ' aria-current="time"' : '') +
    (p.cancelled ? ' class="cm-agenda-cancelled"' : '') + '>' + row + '</li>';
}

function shortcut(p: DayPeriod, current: boolean) {
  const label = current ? '上课中' : '下一节';
  const detail = [p.room, periodChangeLabel(p)].filter(Boolean).join(' · ');
  return '<button type="button" data-agenda-next data-agenda-state="' + (current ? 'current' : 'next') +
    '" data-agenda-class="' + esc(p.classId!) + '" title="进入' + esc(p.title) + '课堂"><span class="cm-agenda-time">' +
    '<small>' + label + '</small><time>' + esc(p.start) + '</time></span><span class="cm-agenda-place"><strong>' +
    esc(p.title) + '</strong>' + (detail ? '<small>' + esc(detail) + '</small>' : '') + '</span>' + arrow + '</button>';
}

export function classroomAgenda(u: Upstream) {
  let expanded = false;
  let lastDay = '';
  let timer: number | undefined;
  let section: HTMLElement | undefined;
  let lastMarkup: string | undefined;
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.dataset.agendaToggle = '';
  toggle.textContent = '今日日程';
  toggle.setAttribute('aria-controls', 'cm-agenda-day');

  function enterClass(event: MouseEvent) {
    const target = (event.target as Element).closest<HTMLButtonElement>('button[data-agenda-class]');
    const cid = target?.dataset.agendaClass;
    if (!cid || !u.clsById(cid)) return;
    if (u.S.settings.cur !== cid) u.switchCls(cid);
    if (u.Cls.mode !== 'daily') {
      const mode = document.querySelector<HTMLElement>('#dock [data-mode="daily"]');
      if (mode) u.UI.act['cls-mode'](mode);
    }
    if (!event.detail) document.querySelector<HTMLElement>('.cm-class-trigger')?.focus({preventScroll: true});
  }

  function update(rail: HTMLElement) {
    window.clearTimeout(timer);
    const now = new Date();
    const day = u.todayStr(now);
    if (day !== lastDay) expanded = false;
    lastDay = day;
    const periods = teacherPeriods(u, day);
    const active = currentTeachingPeriod(periods, now);
    // When the bell rings, keep the destination available until the teacher enters it.
    const needsSwitch = !!active && active.classId !== u.S.settings.cur;
    const target = needsSwitch ? active : nextTeachingPeriod(periods, now);
    const header = rail.closest('.cm-overview')?.querySelector('header');
    if (header && toggle.parentElement !== header) header.insertBefore(toggle, header.querySelector('.cm-overview-toggle'));
    toggle.hidden = !periods.length;
    toggle.setAttribute('aria-expanded', String(expanded));

    if (!section || section.parentElement !== rail) {
      section = document.createElement('section');
      section.className = 'rail-sec cm-class-agenda';
      section.setAttribute('aria-label', '教师今日日程');
      section.addEventListener('click', enterClass);
      rail.prepend(section);
      lastMarkup = undefined;
    }
    section.hidden = !target && (!expanded || !periods.length);
    const content = (target ? shortcut(target, needsSwitch) : '') +
      '<ol data-agenda-list id="cm-agenda-day" aria-label="全天日程"' + (expanded ? '' : ' hidden') + '>' +
      (expanded ? periods.map(p => periodRow(p, p === active)).join('') : '') + '</ol>';
    if (lastMarkup !== content) {
      const focused = document.activeElement as HTMLElement | null;
      const wasInside = focused && section.contains(focused);
      const focusedId = focused?.closest<HTMLElement>('[data-agenda-period]')?.dataset.agendaPeriod;
      section.innerHTML = content;
      lastMarkup = content;
      if (wasInside) {
        const match = focusedId ? section.querySelector<HTMLElement>('[data-agenda-period="' + CSS.escape(focusedId) + '"] button') : section.querySelector<HTMLElement>('[data-agenda-next]');
        (match || toggle).focus({preventScroll: true});
      }
    }
    // A rerender of the entire rail would reset its scroll/focus and the quick-todo input.
    // Wake only at a timetable boundary, including the first day after midnight.
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    let boundary = midnight.getTime();
    for (const p of periods) {
      for (const time of [p.start, p.end]) {
        const [h, m] = time.split(':').map(Number);
        const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m).getTime();
        if (at > now.getTime() && at < boundary) boundary = at;
      }
    }
    timer = window.setTimeout(refresh, boundary - now.getTime());
  }
  function refresh() {
    const rail = document.getElementById('rail');
    if (rail && u.UI.page === 'class') update(rail);
  }
  toggle.onclick = () => {
    expanded = !expanded;
    refresh();
    if (expanded && section?.parentElement) section.parentElement.scrollTop = 0;
  };
  window.addEventListener('focus', refresh);
  document.addEventListener('visibilitychange', refresh);
  return {
    update,
    dispose() {
      window.clearTimeout(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
      toggle.remove();
      section?.remove();
    },
  };
}
