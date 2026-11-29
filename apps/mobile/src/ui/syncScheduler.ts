export interface SyncClock {
  setTimeout(callback: () => void, delay: number): unknown;
  clearTimeout(id: unknown): void;
}

/** Schedules local writes and remote pulls only while the app is foregrounded. */
export function createForegroundSync(options: {
  run: () => Promise<void>;
  onError?: (error: unknown) => void;
  clock?: SyncClock;
}) {
  const clock: SyncClock = options.clock || {
    setTimeout: (callback, delay) => setTimeout(callback, delay),
    clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
  };
  let enabled = false;
  let foreground = false;
  let disposed = false;
  let running = false;
  let changedDuringRun = false;
  let timer: unknown;
  const cancel = () => {
    if (timer !== undefined) clock.clearTimeout(timer);
    timer = undefined;
  };
  const schedule = (delay: number) => {
    cancel();
    if (!enabled || !foreground || disposed || running) return;
    timer = clock.setTimeout(() => {
      void run();
    }, delay);
  };
  const run = async () => {
    timer = undefined;
    if (!enabled || !foreground || disposed || running) return;
    running = true;
    changedDuringRun = false;
    try {
      await options.run();
    } catch (error) {
      if (!disposed) options.onError?.(error);
    } finally {
      running = false;
      schedule(changedDuringRun ? 4000 : 60_000);
    }
  };
  return {
    setEnabled(value: boolean) {
      if (enabled === value) return;
      enabled = value;
      if (value) schedule(0);
      else cancel();
    },
    setForeground(value: boolean) {
      if (foreground === value) return;
      foreground = value;
      if (value) schedule(0);
      else cancel();
    },
    changed() {
      if (running) changedDuringRun = true;
      else schedule(4000);
    },
    dispose() {
      disposed = true;
      cancel();
    },
  };
}
