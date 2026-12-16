import { formatTimer, timerCaption, timerMillis, timerSeconds, type LessonTimer } from '@classmemo/shared';
import type { Upstream } from './runtime';

export function installLessonTimer(u: Upstream, changed: () => void, present: () => void) {
  type Session = { clock: LessonTimer; label: string; boardOpen: boolean; classId: string };
  const sessions = new Map<string, Session>();
  const classId = (): string => u.curCls?.()?.id ?? '';
  const current = () => sessions.get(classId());
  const timer = () => current()?.clock;
  const readout = () => formatTimer(timerSeconds(timer()!));
  function fields(active = !!timer()) {
    return '<div class="cm-timer-panel" data-active="' + active + '">' + (active
      ? '<div class="cm-time-line"><b data-timer-caption></b><output role="timer" data-timer-reading></output></div>' +
        '<div class="cm-buttons"><button class="btn btn-sm btn-dark" data-act="cm-timer-pause"></button>' +
        (timer()?.mode === 'countdown' ? '<button class="btn btn-sm btn-light" data-act="timer-add">+1 分钟</button>' : '') +
        '<button class="btn btn-sm btn-light" data-act="timer-stop">结束</button></div>' +
        '<button class="btn btn-sm btn-light" data-act="cm-timer-present">单独投屏计时</button>'
      : '<div class="cm-timer-modes" role="group" aria-label="计时方式"><button data-act="cm-timer-mode" data-mode="countdown" aria-pressed="true">倒计时</button><button data-act="cm-timer-mode" data-mode="stopwatch" aria-pressed="false">正计时</button></div>' +
        '<div data-timer-duration><div class="chips">' + [1,3,5,10,15].map(m => '<button data-act="timer-go" data-m="' + m + '">' + m + ' 分钟</button>').join('') + '</div>' +
        '<label class="cm-timer-minutes">自定义时长<input class="inp" type="number" inputmode="decimal" min="0.1" max="120" step="0.1" value="3" aria-label="倒计时分钟数">分钟</label></div>' +
        '<input class="inp" data-timer-label maxlength="100" aria-label="计时用途" placeholder="用途（可选）">' +
        '<div class="cm-buttons"><button class="btn btn-dark" data-act="timer-go" data-timer-start>开始倒计时</button>' +
        '<button class="btn btn-light" data-act="timer-go" data-project>开始并投到学生屏</button></div>') + '</div>';
  }
  function sync() {
    const clock = timer();
    const trigger = document.querySelector<HTMLButtonElement>('#timerBtn');
    if (trigger) {
      const label = clock ? timerCaption(clock) + ' ' + readout() : '计时';
      trigger.classList.toggle('timer-on', !!clock);
      let text = trigger.querySelector('span.cm-timer-trigger');
      if (!text) {
        for (const child of [...trigger.childNodes]) if (child.nodeType === Node.TEXT_NODE) child.remove();
        text = document.createElement('span'); text.className = 'cm-timer-trigger'; trigger.append(text);
      }
      if (text.textContent !== label) text.textContent = label;
    }
    for (let panel of document.querySelectorAll<HTMLElement>('.cm-timer-panel')) {
      if (panel.dataset.active !== String(!!clock)) {
        const holder = document.createElement('template'); holder.innerHTML = fields();
        const next = holder.content.firstElementChild as HTMLElement; panel.replaceWith(next); panel = next;
      }
      if (!clock) continue;
      const pause = panel.querySelector<HTMLButtonElement>('[data-act="cm-timer-pause"]')!;
      pause.disabled = clock.mode === 'countdown' && timerMillis(clock) === 0;
      const pauseLabel = clock.runningSince === null ? '继续' : '暂停';
      if (pause.textContent !== pauseLabel) pause.textContent = pauseLabel;
      const caption = timerCaption(clock) + (current()?.label ? ' · ' + current()!.label : '');
      const title = panel.querySelector('[data-timer-caption]')!;
      if (title.textContent !== caption) title.textContent = caption;
    }
    if (clock) {
      const time = readout();
      for (const out of document.querySelectorAll('#stage [data-timer-reading], .cm-timer-panel [data-timer-reading]')) {
        if (out.textContent !== time) out.textContent = time;
      }
    }
  }
  function refresh(close = false) {
    if (close) u.UI.closePop();
    if (u.UI.page === 'class') u.drawScene();
    sync(); changed();
  }
  const actions: Record<string, (el: HTMLElement) => void> = {
    timer(el) {
      if (document.querySelector('#pop .cm-timer-panel')) { u.UI.closePop(); return; }
      const rect = el.getBoundingClientRect();
      u.UI.pop('<div class="pop-title">课堂计时</div>' + fields(), rect.left + rect.width / 2, rect.bottom - 6);
      sync();
    },
    'cm-timer-mode'(el) {
      const panel = el.closest<HTMLElement>('.cm-timer-panel');
      if (!panel) return;
      for (const mode of panel.querySelectorAll('[data-mode]')) mode.setAttribute('aria-pressed', String(mode === el));
      const countdown = el.dataset.mode === 'countdown';
      panel.querySelector<HTMLElement>('[data-timer-duration]')!.hidden = !countdown;
      panel.querySelector('[data-timer-start]')!.textContent = countdown ? '开始倒计时' : '开始正计时';
    },
    'timer-go'(el) {
      const panel = el.closest('.cm-timer-panel');
      if (!panel || timer()) return;
      const countUp = panel.querySelector('[data-mode="stopwatch"]')?.getAttribute('aria-pressed') === 'true';
      const input = panel.querySelector<HTMLInputElement>('[type=number]')!;
      const minutes = Number(el.dataset.m ?? input.value);
      if (!countUp && (!Number.isFinite(minutes) || minutes < 0.1 || minutes > 120)) {
        u.UI.toast('请输入 0.1 到 120 分钟'); input.focus(); return;
      }
      const label = panel.querySelector<HTMLInputElement>('[data-timer-label]')!.value.trim();
      const revealBoard = document.querySelector<SVGElement>('#stage .cm-ink-board')?.style.getPropertyValue('--cm-board-progress').trim() === '0';
      sessions.set(classId(), { label, boardOpen: true, classId: classId(),
        clock: { mode: countUp ? 'stopwatch' : 'countdown', milliseconds: countUp ? 0 : Math.round(minutes * 60000), runningSince: Date.now() } });
      refresh(true);
      if (el.hasAttribute('data-project')) present();
      const board = revealBoard && document.querySelector<SVGElement>('#stage .cm-ink-board');
      if (board && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
        // Begin at the visible position before the redraw, then use the same transition as a manual slide.
        board.style.setProperty('--cm-board-progress', '0');
        board.querySelector('.cm-panel-left')?.getBoundingClientRect();
        board.style.setProperty('--cm-board-progress', '1');
      }
    },
    'cm-timer-pause'() {
      const clock = timer();
      if (!clock || (clock.mode === 'countdown' && timerMillis(clock) === 0)) return;
      const now = Date.now();
      clock.milliseconds = timerMillis(clock, now); clock.runningSince = clock.runningSince === null ? now : null;
      refresh();
    },
    'timer-add'() {
      const clock = timer(); if (clock?.mode !== 'countdown') return;
      const now = Date.now(), left = timerMillis(clock, now);
      clock.milliseconds = left + 60000;
      if (clock.runningSince !== null || left === 0) clock.runningSince = now;
      refresh();
    },
    'timer-stop'() { sessions.delete(classId()); refresh(true); },
    'cm-timer-present'() { if (timer()) present(); },
  };
  const previous = Object.fromEntries(Object.keys(actions).map(key => [key, u.UI.act[key]]));
  Object.assign(u.UI.act, actions);
  return {
    current, timer, fields, sync,
    has: (session: Session) => sessions.get(session.classId) === session,
    tick() {
      let completed = false;
      for (const session of sessions.values()) {
        const clock = session.clock;
        if (clock.mode === 'countdown' && clock.runningSince !== null && timerMillis(clock) === 0) {
          clock.milliseconds = 0; clock.runningSince = null; completed = true;
          u.UI.toast([u.clsById?.(session.classId)?.name, session.label || '倒计时', '时间到'].filter(Boolean).join(' · '));
        }
      }
      if (completed) refresh();
      else if (timer()) sync();
    },
    dispose() {
      for (const [key, value] of Object.entries(previous)) {
        if (value) u.UI.act[key] = value; else delete u.UI.act[key];
      }
    },
  };
}
