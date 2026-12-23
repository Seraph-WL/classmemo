// Use a wall-clock anchor so the local timer stays accurate after a suspended class.
export interface LessonTimer {
  mode: 'countdown' | 'stopwatch';
  milliseconds: number;
  runningSince: number | null;
}

export function timerMillis(timer: LessonTimer, now = Date.now()) {
  const elapsed = timer.runningSince === null ? 0 : Math.max(0, now - timer.runningSince);
  return timer.mode === 'stopwatch' ? timer.milliseconds + elapsed : Math.max(0, timer.milliseconds - elapsed);
}

export function timerSeconds(timer: LessonTimer, now = Date.now()) {
  const seconds = timerMillis(timer, now) / 1000;
  return timer.mode === 'stopwatch' ? Math.floor(seconds) : Math.ceil(seconds);
}

export function timerCaption(timer: LessonTimer) {
  if (timer.mode === 'countdown' && timerMillis(timer) === 0) return '时间到';
  return (timer.mode === 'stopwatch' ? '正计时' : '倒计时') + (timer.runningSince === null ? ' · 已暂停' : '');
}

export function formatTimer(seconds: number) {
  const hours = Math.floor(seconds / 3600), minutes = Math.floor(seconds / 60) % 60;
  return (hours ? hours + ':' : '') + String(minutes).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
}
