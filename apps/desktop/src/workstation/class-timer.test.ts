import { afterEach, expect, it, vi } from 'vitest';
import { formatTimer, sanitizeClassroomSnapshot, timerSeconds } from '@classmemo/shared';
import { installLessonTimer } from './class-timer';
import { renderPresentation, tickPresentationTimer } from './presentation';
import type { Upstream } from './runtime';

afterEach(() => { vi.useRealTimers(); document.body.replaceChildren(); });

function classroom() {
  const u: Upstream = {
    cid: 'a', curCls: () => ({ id: u.cid }), drawScene: vi.fn(),
    UI: { act: {}, page: 'class', closePop: vi.fn(), toast: vi.fn() },
  };
  const present = vi.fn();
  const tools = installLessonTimer(u, vi.fn(), present);
  document.body.innerHTML = '<button id="timerBtn"><svg></svg>计时</button>' + tools.fields();
  function click(selector: string) {
    const el = document.querySelector<HTMLElement>(selector)!;
    u.UI.act[el.dataset.act!](el);
  }
  return { u, tools, click, present };
}

it('starts a public timer only on an explicit request with a valid duration', () => {
  const { tools, click, present } = classroom();
  document.querySelector<HTMLInputElement>('[type="number"]')!.value = '';
  click('[data-project]');
  expect(tools.current()).toBeUndefined();
  expect(present).not.toHaveBeenCalled();
  click('[data-m="1"]');
  expect(present).not.toHaveBeenCalled();
  click('[data-act="timer-stop"]');
  click('[data-mode="stopwatch"]');
  click('[data-project]');
  expect(tools.timer()?.mode).toBe('stopwatch');
  expect(present).toHaveBeenCalledOnce();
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

it('shares the timer anchor alone and updates screen text without rebuilding seats or putting a display on the rear wall', () => {
  vi.useFakeTimers(); vi.setSystemTime(100000);
  const timer = { mode:'stopwatch', milliseconds:0, runningSince:100000, label:'老师私记' };
  const base = { kind:'classroom', view:'student', title:'第一课', className:'二班',
    chalkboard:{open:true, left:'',right:'',screen:''}, students:[{id:'a',name:'小明',seat:'0-0'}], timer };
  const root = document.createElement('main'), safe = sanitizeClassroomSnapshot(base);
  expect(JSON.stringify(safe)).not.toContain('老师私记');
  renderPresentation(root, safe);
  const board = root.querySelector('.cm-ink-board');
  expect(board?.querySelector('[data-timer-reading]')?.textContent).toBe('00:00');
  vi.setSystemTime(102500); tickPresentationTimer(root);
  expect(board?.querySelector('[data-timer-reading]')?.textContent).toBe('00:02');
  renderPresentation(root, { ...safe, timer:{ mode:'stopwatch', milliseconds:2500, runningSince:null } });
  expect(root.querySelector('.cm-ink-board')).toBe(board);
  expect(board?.querySelector('[data-timer-caption]')?.textContent).toContain('暂停');
  renderPresentation(root, { ...safe, view:'teacher' });
  expect(root.querySelector('.cm-rear-bulletin [data-timer-reading]')).toBeNull();
  expect(root.querySelector('.projected-timer-line output')?.textContent).toBe(formatTimer(2));
  renderPresentation(root, { ...safe, kind:'blank', timer:undefined }); tickPresentationTimer(root);
  expect(root.textContent).toBe('');
});
