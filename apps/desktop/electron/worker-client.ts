import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';
import type { AppEvent } from '@classmemo/shared';

const MAX_FRAME_BYTES = 8 * 1024 * 1024;

interface Options { command: string; args?: string[]; dataDir: string; env?: NodeJS.ProcessEnv; timeoutMs?: number; }
interface Pending { resolve(value: unknown): void; reject(reason: Error): void; timer: ReturnType<typeof setTimeout>; }

export class WorkerClient {
  private child?: ChildProcessWithoutNullStreams;
  private starting?: Promise<void>;
  private pending = new Map<string, Pending>();
  private listeners = new Set<(event: AppEvent) => void>();
  private stopped = false;
  restoreLocked = false;
  constructor(private readonly options: Options) {}

  get hasPendingRequests() { return this.pending.size > 0; }

  onEvent(listener: (event: AppEvent) => void): () => void {
    this.listeners.add(listener); return () => { this.listeners.delete(listener); };
  }
  private emit(event: AppEvent) { for (const listener of this.listeners) { try { listener(event); } catch { /* a consumer cannot break RPC delivery */ } } }
  private fail(error: Error, child: ChildProcessWithoutNullStreams) {
    if (this.child !== child) return;
    this.child = undefined;
    for (const item of this.pending.values()) { clearTimeout(item.timer); item.reject(error); }
    this.pending.clear();
    if (!this.stopped) this.emit({ type: 'worker.unavailable', message: error.message });
  }
  async start(): Promise<void> {
    if (this.stopped) throw new Error('应用服务已经关闭。');
    if (this.starting) return this.starting;
    if (this.child) return;
    const child = spawn(this.options.command, this.options.args ?? [], {
      env: { ...process.env, ...this.options.env, CLASSMEMO_DATA_DIR: this.options.dataDir },
      stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
    });
    this.child = child;
    const decoder = new StringDecoder('utf8');
    let buffer = '';
    let bufferedBytes = 0;
    child.stdout.on('data', (chunk: Buffer) => {
      const parts = decoder.write(chunk).split('\n');
      for (const [index, part] of parts.entries()) {
        bufferedBytes += Buffer.byteLength(part);
        if (bufferedBytes > MAX_FRAME_BYTES) { this.fail(new Error('原生服务协议响应过大。'), child); child.kill(); return; }
        buffer += part;
        if (index === parts.length - 1) break;
        const line = buffer.trim();
        buffer = '';
        bufferedBytes = 0;
        if (!line) continue;
        try {
          const message = JSON.parse(line);
          if (!message || message.jsonrpc !== '2.0') throw new Error('invalid envelope');
          if (message.method === 'event' && message.params && typeof message.params.type === 'string') {
            this.emit(message.params as AppEvent); continue;
          }
          if (typeof message.id !== 'string' || (!('result' in message) && !message.error)) throw new Error('invalid response');
          const item = this.pending.get(message.id);
          if (!item) continue; // response for a timed-out request
          this.pending.delete(message.id); clearTimeout(item.timer);
          if (message.error) {
            const error = new Error(typeof message.error.message === 'string' ? message.error.message : '原生服务操作失败。');
            Object.assign(error, { code: message.error.code, data: message.error.data }); item.reject(error);
          } else item.resolve(message.result);
        } catch {
          this.fail(new Error('原生服务协议异常，请重试。'), child); child.kill(); return;
        }
      }
    });
    // Drain diagnostics to avoid pipe backpressure; credentials or raw model output never enter renderer logs.
    child.stderr.on('data', () => {});
    const onReadError = () => {
      this.fail(new Error('无法读取原生服务的响应，请重试。'), child);
      child.kill();
    };
    child.stdout.on('error', onReadError);
    child.stderr.on('error', onReadError);
    child.stdin.on('error', () => this.fail(new Error('无法写入原生服务。'), child));
    child.on('exit', () => this.fail(new Error('原生服务已退出，已保存的数据不受影响，请重试。'), child));
    this.starting = new Promise<void>((resolve, reject) => {
      child.once('spawn', () => { this.emit({ type: 'worker.ready' }); resolve(); });
      child.once('error', () => { const error = new Error('原生服务启动失败，请检查应用安装。'); this.fail(error, child); reject(error); });
    });
    try { await this.starting; } finally { this.starting = undefined; }
  }
  async request<T = unknown>(method: string, params: Record<string, unknown> = {}, timeoutMs = this.options.timeoutMs ?? 180_000, sourceWindow?: number): Promise<T> {
    await this.start();
    // Also pause background writers (homework and teacher collaboration) while
    // the final rollback snapshot is being captured.
    if (this.restoreLocked && !['workspace.backup', 'audio.stop', 'audio.status', 'tasks.list', 'sync.status'].includes(method)) {
      throw Error('正在恢复完整备份，请稍后再试。');
    }
    const child = this.child;
    if (!child) throw new Error('原生服务尚未就绪。');
    if (this.pending.size >= 128) throw new Error('正在处理的任务较多，请稍后重试。');
    const id = randomUUID();
    const frame = JSON.stringify({ jsonrpc: '2.0', id, method, params, sourceWindow });
    if (Buffer.byteLength(frame) > MAX_FRAME_BYTES) throw new Error('请求内容过大，请拆分操作或通过附件导入。');
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('操作超时。原始数据已保留，可稍后查看任务状态。')); }, timeoutMs);
      this.pending.set(id, { resolve: value => resolve(value as T), reject, timer });
      child.stdin.write(frame + '\n', error => { if (error) { clearTimeout(timer); this.pending.delete(id); reject(new Error('无法连接原生服务。')); } });
    });
  }
  async stop(): Promise<void> {
    this.stopped = true;
    const child = this.child;
    if (!child) return;
    await new Promise<void>(resolve => {
      const timer = setTimeout(() => { child.kill(); resolve(); }, 1_500);
      child.once('exit', () => { clearTimeout(timer); resolve(); });
      child.stdin.end();
    });
    this.fail(new Error('应用服务已关闭。'), child);
    this.listeners.clear();
  }
}
