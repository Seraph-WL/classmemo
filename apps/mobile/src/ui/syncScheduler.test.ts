import assert from "node:assert/strict";
import test from "node:test";
import { createForegroundSync, type SyncClock } from "./syncScheduler";

function clockFixture() {
  let now = 0;
  let sequence = 0;
  const jobs = new Map<number, { at: number; callback: () => void }>();
  const clock: SyncClock = {
    setTimeout(callback, delay) {
      const id = ++sequence;
      jobs.set(id, { at: now + delay, callback });
      return id;
    },
    clearTimeout(id) {
      jobs.delete(id as number);
    },
  };
  return {
    clock,
    jobs,
    async advance(milliseconds: number) {
      now += milliseconds;
      const ready = [...jobs].filter(([, job]) => job.at <= now);
      for (const [id, job] of ready) {
        jobs.delete(id);
        job.callback();
      }
      await Promise.resolve();
      await Promise.resolve();
    },
  };
}

test("foreground sync only runs when enabled and coalesces consecutive writes", async () => {
  const time = clockFixture();
  let calls = 0;
  const sync = createForegroundSync({
    clock: time.clock,
    run: async () => {
      calls++;
    },
  });
  sync.setForeground(true);
  sync.changed();
  await time.advance(60_000);
  assert.equal(calls, 0);
  sync.setEnabled(true);
  await time.advance(0);
  assert.equal(calls, 1);
  sync.changed();
  await time.advance(2000);
  sync.changed();
  sync.changed();
  await time.advance(3999);
  assert.equal(calls, 1);
  await time.advance(1);
  assert.equal(calls, 2);
  sync.dispose();
  assert.equal(time.jobs.size, 0);
});

test("backgrounding cancels scheduled work and returning to the foreground pulls immediately", async () => {
  const time = clockFixture();
  let calls = 0;
  const sync = createForegroundSync({
    clock: time.clock,
    run: async () => {
      calls++;
    },
  });
  sync.setEnabled(true);
  sync.setForeground(true);
  await time.advance(0);
  sync.changed();
  sync.setForeground(false);
  await time.advance(120_000);
  assert.equal(calls, 1);
  sync.setForeground(true);
  await time.advance(0);
  assert.equal(calls, 2);
  sync.setEnabled(false);
  await time.advance(120_000);
  assert.equal(calls, 2);
  sync.dispose();
});

test("a write during a long sync is followed up without overlapping requests", async () => {
  const time = clockFixture();
  const releases: (() => void)[] = [];
  let calls = 0;
  const sync = createForegroundSync({
    clock: time.clock,
    run: () => {
      calls++;
      return new Promise<void>((resolve) => releases.push(resolve));
    },
  });
  sync.setEnabled(true);
  sync.setForeground(true);
  await time.advance(0);
  sync.changed();
  sync.changed();
  await time.advance(120_000);
  assert.equal(calls, 1);
  releases.shift()!();
  await Promise.resolve();
  await Promise.resolve();
  await time.advance(4000);
  assert.equal(calls, 2);
  sync.dispose();
  releases.shift()!();
  await Promise.resolve();
  await time.advance(120_000);
  assert.equal(calls, 2);
  assert.equal(time.jobs.size, 0);
});
