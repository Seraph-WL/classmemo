import type { Entity, LessonData } from '@classmemo/shared';
import type { ToolRequest, Upstream, WorkstationRuntime } from './runtime';
import type { WorkstationRepository } from './repository';
import { teacherPeriods, type DayPeriod } from './teacher-agenda';

type Topic = { id: string; name: string };
export function planContext() {
  const u = window as unknown as Upstream;
  const runtime = u.classmemoWorkbench as WorkstationRuntime | undefined;
  return {
    periods: (day: string) => runtime?.daySchedule(day).filter((p) => p.classId && !p.cancelled) ?? [],
    topics: (u.S?.units || []) as Topic[],
    topic: (classId: string) => runtime?.currentTopic(classId),
    subject: u.S?.settings?.teacher?.subject || '',
  };
}
export function matchesPeriod(
  lesson: Pick<LessonData, 'classId' | 'periodId'>,
  period: { id: string; classId?: string },
) {
  return lesson.classId === period.classId && lesson.periodId === period.id;
}

export function lessonAgenda(plans: Entity<LessonData>[], periods: DayPeriod[]) {
  const available = periods.filter(
    (p) => p.classId && !p.cancelled && !plans.some((l) => matchesPeriod(l.data, p)),
  );
  return [
    ...plans.map((lesson) => ({ start: lesson.data.startTime || '24:00', lesson })),
    ...available.map((period) => ({ start: period.start, period })),
  ].sort((a, b) => a.start.localeCompare(b.start));
}

// Complete only plans actually linked to the topic. Manually completed plans
// remain completed when a teacher undoes the class progress check.
export function markLinkedPlans(plans: Upstream[], cid: string, unitId: string, date?: string) {
  for (const row of plans) {
    if (row.cid !== cid || row.unitId !== unitId) continue;
    if (date && row.date <= date && row.status !== 'completed') {
      row.status = 'completed';
      row.progressCompletion = true;
    } else if (row.progressCompletion && (!date || row.date > date)) {
      row.status = 'planned';
      delete row.progressCompletion;
    }
  }
}
function showPreparation(u: Upstream, main: HTMLElement, repository: WorkstationRepository) {
  const byDay = new Map<string, DayPeriod[]>();
  for (const cell of main.querySelectorAll<HTMLElement>('[data-act="tt-cell"], [data-act="ctt-cell"]')) {
    const { date, pid } = cell.dataset;
    const slot = cell.querySelector('.slot:not(.cancel)');
    if (!date || !pid || !slot || (cell.dataset.act === 'ctt-cell' && !slot.classList.contains('mine'))) continue;
    if (!byDay.has(date)) byDay.set(date, teacherPeriods(u, date));
    const period = byDay.get(date)!.find(p => p.id === pid && !p.cancelled && p.classId);
    if (!period) continue;
    const plans = (u.S.lessons || []).filter((l: Upstream) => l.date === date &&
      matchesPeriod({classId:l.cid,periodId:l.periodId},period));
    if (!plans.length) continue;
    const slides = plans.some((plan: Upstream) => repository.lessonHasSlides(plan.id));
    const label = slides ? '已备课，已挂课件' : '已备课';
    const marker = document.createElement('span');
    marker.className = 'cm-prepared';
    marker.setAttribute('role','img');
    marker.setAttribute('aria-label',label);
    marker.innerHTML = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      (slides ? '<rect x="1.5" y="2" width="13" height="9" rx="2"/><path d="m5 6 2 2 4-4M8 11v3m-3 0h6"/>' :
      '<circle cx="8" cy="8" r="6.25"/><path d="m5 8 2 2 4-4"/>') + '</svg>';
    slot.append(marker);
    cell.title = label + ' · ' + plans.map((p: Upstream) => p.title).join('、');
  }
}

export function installLessonLinks(
  u: Upstream,
  repository: WorkstationRepository,
  open: (req: ToolRequest) => void,
) {
  const actions = u.UI.act;
  const original = actions['tt-cell'];
  if (!original) return () => {};
  const undo: Array<() => void> = [];
  const timetable = u.UI.pages?.timetable;
  if (timetable?.render) {
    const render = timetable.render;
    timetable.render = (main: HTMLElement, ...args: unknown[]) => {
      render.call(timetable, main, ...args);
      showPreparation(u, main, repository);
    };
    undo.push(() => { timetable.render = render; });
  }
  actions['tt-cell'] = (el: HTMLElement) => {
    original(el);
    const cell = u.TT.cell,
      body = document.querySelector('#modalHost .modal-body');
    if (!cell || !body) return;
    const period = teacherPeriods(u, cell.ds).find((p) => p.id === cell.pid && !p.cancelled && p.classId);
    if (!period?.classId) return;
    const classId = repository.entityId('class', period.classId);
    if (!classId) return;
    const topic = u.progOf(period.classId)?.cur;
    const plans = (u.S.lessons || []).filter(
      (l: Upstream) =>
        l.date === cell.ds &&
        matchesPeriod({ classId: l.cid, periodId: l.periodId }, period),
    );
    const panel = document.createElement('section');
    panel.className = 'cm-slot-plans';
    for (const plan of plans.length ? plans : [null]) {
      const id = plan && repository.entityId('lesson', plan.id);
      const entry = document.createElement('div');
      const title = document.createElement('strong');
      title.textContent = plan?.title || topic?.name || period.title + ' · ' + period.period;
      entry.append(title);
      if (plan?.content) {
        const note = document.createElement('p');
        note.textContent = plan.content;
        entry.append(note);
      }
      const launch = (label: string, deck = false) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn btn-sm btn-light';
        b.textContent = label;
        b.onclick = () => {
          u.UI.closeModal();
          if (deck && id) open({ page: 'courseware', classId, id });
          else
            open({
              page: 'lessons',
              classId,
              query: cell.ds,
              id: id || undefined,
              action: id ? undefined : 'new',
              lessonSlot: {
                periodId: period.id,
                startTime: period.start,
                endTime: period.end,
                unitId: topic?.id,
                title: topic?.name || '',
                subject: u.S.settings.teacher.subject,
              },
            });
        };
        entry.append(b);
      };
      launch(id ? '查看备课' : '备这节课');
      if (id) launch('打开课件', true);
      panel.append(entry);
    }
    body.prepend(panel);
    // Never discard unsaved timetable changes to follow a link.
    const hide = () => panel.remove();
    body.addEventListener('input', hide, { once: true });
    body.addEventListener('click', (ev) => {
      if ((ev.target as Element).closest('[data-act^="tt-"]')) hide();
    });
  };
  for (const key of ['pg-cell', 'pg-done-cur', 'pg-undo', 'pg-date-ok']) {
    const fn = actions[key];
    if (!fn) continue;
    actions[key] = (el: HTMLElement) => {
      const cid = key === 'pg-done-cur' ? u.curCls()?.id : el.dataset.c;
      const uid = key === 'pg-done-cur' && cid ? u.progOf(cid).cur?.id : el.dataset.u;
      const before = u.S.prog?.[cid]?.[uid];
      const result = fn(el);
      const after = u.S.prog?.[cid]?.[uid];
      if (cid && uid && before !== after) {
        markLinkedPlans(u.S.lessons || [], cid, uid, after);
        u.save();
      }
      return result;
    };
    undo.push(() => {
      actions[key] = fn;
    });
  }
  return () => {
    actions['tt-cell'] = original;
    undo.forEach((f) => f());
  };
}
