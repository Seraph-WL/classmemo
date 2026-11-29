import { randomUUID } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import type { AppEvent, FnHoldState } from '@classmemo/shared';

interface HoldActions {
  context(): Promise<{ classId?: string; studentIds?: string[] }>;
  start(params: Record<string, unknown>): Promise<{ recordId: string }>;
  stop(recordId: string): Promise<void>;
  notice(message: string): void;
}

// Each release belongs to precisely one press, including releases during startup.
export class HeldRecording {
  private held?: { id?: string };
  private tail = Promise.resolve();
  constructor(private actions: HoldActions) {}
  private enqueue(action: () => Promise<void>) {
    this.tail = this.tail.then(action).catch(e => this.actions.notice(e instanceof Error ? e.message : String(e)));
    return this.tail;
  }
  press() {
    if (this.held) return this.tail;
    const press: { id?: string } = {}; this.held = press;
    return this.enqueue(async () => {
      const params = await this.actions.context();
      if (this.held !== press) return;
      press.id = (await this.actions.start(params)).recordId;
    });
  }
  release() {
    const press = this.held; this.held = undefined;
    if (!press) return this.tail;
    return this.enqueue(async () => { if (press.id) await this.actions.stop(press.id); });
  }
}

interface Options {
  command: string; settingsFile: string;
  notify(event: AppEvent): void;
  micStatus(): string;
  requestMic(): Promise<boolean>;
  start: HoldActions['start'];
  stop: HoldActions['stop'];
}
export function createFnHold(opts: Options) {
  const supported = process.platform === 'darwin';
  let enabled = false;
  try { enabled = JSON.parse(readFileSync(opts.settingsFile, 'utf8')).enabled === true; } catch {}
  let state: FnHoldState = { supported, enabled, status: supported ? 'off' : 'unsupported' };
  let child: ChildProcess | undefined, generation = 0;
  const suspended = new Set<string>();
  let pending: {token:string; resolve:(context: {classId?:string;studentIds?:string[]})=>void} | undefined;
  const update = (status: FnHoldState['status'], message?: string) => {
    state = {supported, enabled, status, message}; opts.notify({type:'fn.state', state:status}); return {...state};
  };
  const hold = new HeldRecording({
    start: opts.start, stop: opts.stop, notice: message => opts.notify({type:'fn.notice',message}),
    context: () => new Promise(resolve => {
      const token = randomUUID();
      const timer = setTimeout(() => { pending = undefined; resolve({}); }, 220);
      pending = {token, resolve: data => { clearTimeout(timer); pending = undefined; resolve(data); }};
      opts.notify({type:'fn.context',token});
    }),
  });
  function detach() {
    ++generation;
    const previous = child; child = undefined;
    previous?.stdin?.end(); previous?.kill();
    void hold.release();
  }
  async function launch(interactive: boolean) {
    detach();
    const epoch = generation;
    if (!supported || !enabled || suspended.size) return update(!supported ? 'unsupported' : suspended.size && enabled ? 'suspended' : 'off');
    if (opts.micStatus() !== 'granted') {
      update('microphone');
      if (!interactive || !(await opts.requestMic())) return state;
    }
    if (epoch !== generation) return state;
    update('starting');
    const proc = spawn(opts.command, ['--watch-fn', ...(interactive ? ['--request-permission'] : [])], {stdio:['pipe','pipe','ignore']});
    child = proc;
    const lines = createInterface({ input: proc.stdout! });
    lines.on('line', line => {
      if (proc !== child) return;
      if (line === 'ready') update('ready');
      if (line === 'permission') update('input-permission');
      if (line === 'down' && state.status === 'ready') void hold.press();
      if (line === 'up') void hold.release();
    });
    const ended = () => {
      lines.close();
      if (proc !== child) return;
      child = undefined; void hold.release();
      if (state.status !== 'input-permission') update('error', 'Fn 监听已中断，请重新连接。');
    };
    proc.once('error', ended); proc.once('close', ended);
    return state;
  }
  return {
    state: () => ({...state}),
    initial: () => launch(false),
    async set(value: boolean) {
      if (!supported || typeof value !== 'boolean') throw Error('此设备不支持 Fn 按住录音。');
      writeFileSync(opts.settingsFile + '.tmp', JSON.stringify({enabled:value}), {mode:0o600});
      renameSync(opts.settingsFile + '.tmp', opts.settingsFile);
      enabled = value; return launch(value);
    },
    context(token: unknown, classId?: unknown, studentId?: unknown) {
      if (!pending || token !== pending.token) return;
      pending.resolve({
        ...(typeof classId === 'string' && classId ? {classId} : {}),
        ...(typeof studentId === 'string' && studentId ? {studentIds:[studentId]} : {}),
      });
    },
    sleep: (reason: string) => { suspended.add(reason); detach(); if (enabled && supported) update('suspended'); },
    wake: (reason: string) => { if (suspended.delete(reason) && !suspended.size) void launch(false); },
    close: detach,
  };
}
