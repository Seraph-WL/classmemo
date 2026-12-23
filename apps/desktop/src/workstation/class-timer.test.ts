import { afterEach, expect, it, vi } from 'vitest';
import { formatTimer, sanitizeClassroomSnapshot, timerSeconds } from '@classmemo/shared';
import { installLessonTimer } from './class-timer';
import { inkBoard, rearBulletin } from './ink-board';
import type { Upstream } from './runtime';

afterEach(() => { vi.useRealTimers(); document.body.replaceChildren(); });

function classroom() {
  const u: Upstream = {
    cid: 'a', curCls: () => ({ id: u.cid }), drawScene: vi.fn(),
    UI: { act: {}, page: 'class', closePop: vi.fn(), toast: vi.fn() },
  };
  const tools = installLessonTimer(u);
  document.body.innerHTML = '<button id="timerBtn"><svg></svg>计时</button>' + tools.fields();
  function click(selector: string) {
    const el = document.querySelector<HTMLElement>(selector)!;
    u.UI.act[el.dataset.act!](el);
  }
  return { u, tools, click };
}

it('rejects invalid durations and starts the selected local mode only on request', () => {
  const { u, tools, click } = classroom();
  const minutes = document.querySelector<HTMLInputElement>('[type="number"]')!;
  minutes.value = '';
  click('[data-timer-start]');
  expect(tools.current()).toBeUndefined();
  expect(document.activeElement).toBe(minutes);
  expect(u.drawScene).not.toHaveBeenCalled();
  click('[data-m="1"]');
  expect(tools.timer()).toMatchObject({ mode: 'countdown', milliseconds: 60000 });
  click('[data-act="timer-stop"]');
  click('[data-mode="stopwatch"]');
  expect(tools.current()).toBeUndefined();
  click('[data-timer-start]');
  expect(tools.timer()?.mode).toBe('stopwatch');
  expect(document.querySelector('#timerBtn')?.textContent).toBe('正计时 00:00');
});

it('keeps stopwatch fractions across pause, resume, view redraw and class switches', () => {
  vi.useFakeTimers(); vi.setSystemTime(1000);
  const { u, tools, click } = classroom();
  click('[data-mode="stopwatch"]');
  expect(document.querySelector<HTMLElement>('[data-timer-duration]')?.hidden).toBe(true);
  click('[data-timer-start]');
  expect(tools.current()?.boardOpen).toBe(true);
  vi.setSystemTime(2860); tools.tick();
  expect(document.querySelector('#timerBtn')?.textContent).toContain('正计时 00:01');
  click('[data-act="cm-timer-pause"]'); vi.setSystemTime(9999); tools.tick();
  expect(document.querySelector('[data-timer-reading]')?.textContent).toBe('00:01');
  click('[data-act="cm-timer-pause"]'); vi.setSystemTime(10201); tools.tick();
  expect(timerSeconds(tools.timer()!)).toBe(2);
  u.cid = 'b'; tools.sync();
  expect(tools.current()).toBeUndefined();
  u.cid = 'a'; tools.sync(); click('[data-act="timer-stop"]');
  expect(tools.current()).toBeUndefined();
  expect(document.querySelector('#timerBtn')?.textContent).toBe('计时');
});

it('finishes once while away from class, allows an extra minute and keeps the saved board underneath', () => {
  vi.useFakeTimers(); vi.setSystemTime(1000);
  const { u, tools, click } = classroom();
  click('[data-m="1"]');
  u.UI.page = 'home';
  vi.setSystemTime(91000); tools.tick(); tools.tick();
  expect(u.UI.toast).toHaveBeenCalledTimes(1);
  expect(timerSeconds(tools.timer()!)).toBe(0);
  click('[data-act="timer-add"]');
  expect(timerSeconds(tools.timer()!)).toBe(60);
});

it('ticks on the local chalkboard without rebuilding seats or exposing the private label', () => {
  vi.useFakeTimers(); vi.setSystemTime(100000);
  const { u, tools, click } = classroom();
  const stage = document.createElement('div');
  stage.id = 'stage';
  document.body.append(stage);
  u.drawScene = vi.fn(() => {
    const data = { timer: tools.timer() };
    stage.innerHTML = '<svg>' + inkBoard({ W:800, FRONT:225, flip:true }, data) + rearBulletin(800, data) + '</svg>';
  });
  document.querySelector<HTMLInputElement>('[data-timer-label]')!.value = '老师私记';
  click('[data-mode="stopwatch"]');
  click('[data-timer-start]');
  const safe = sanitizeClassroomSnapshot({ kind:'classroom', view:'student', title:'第一课', className:'二班',
    timer:{ ...tools.timer(), label:tools.current()!.label } });
  expect(JSON.stringify(safe)).not.toContain('老师私记');
  expect(stage.textContent).not.toContain('老师私记');
  const board = stage.querySelector('.cm-ink-board')!;
  expect(board.querySelector('[data-timer-reading]')?.textContent).toBe('00:00');
  vi.setSystemTime(102500); tools.tick();
  expect(board.querySelector('[data-timer-reading]')?.textContent).toBe(formatTimer(2));
  expect(stage.querySelector('.cm-ink-board')).toBe(board);
  expect(u.drawScene).toHaveBeenCalledTimes(1);
  click('[data-act="cm-timer-pause"]');
  expect(stage.querySelector('[data-timer-caption]')?.textContent).toContain('暂停');
  expect(stage.querySelector('.cm-rear-bulletin [data-timer-reading]')).toBeNull();
  expect(document.querySelector('.cm-timer-panel output')?.textContent).toBe(formatTimer(2));
  click('[data-act="timer-stop"]'); tools.tick();
  expect(stage.querySelector('[data-timer-reading]')).toBeNull();
});
