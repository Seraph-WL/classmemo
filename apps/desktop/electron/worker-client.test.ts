// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { WorkerClient } from './worker-client';

const workers: WorkerClient[] = [];
afterEach(async () => { await Promise.all(workers.splice(0).map(worker => worker.stop())); });
function fixture(extra = '') {
  const source = `const readline=require('node:readline'); readline.createInterface({input:process.stdin}).on('line',line=>{const r=JSON.parse(line);${extra}if(r.method==='echo'){const out=JSON.stringify({jsonrpc:'2.0',id:r.id,result:r.params})+'\\n';process.stdout.write(out.slice(0,7));setTimeout(()=>process.stdout.write(out.slice(7)),5);}if(r.method==='exit')process.exit(2);});`;
  const worker = new WorkerClient({ command: process.execPath, args: ['-e', source], dataDir: '/tmp/classmemo-worker-test', timeoutMs: 300 });
  workers.push(worker); return worker;
}
describe('real child-process RPC', () => {
  it('rejects an oversized UTF-8 request before queuing it and keeps the worker available', async () => {
    const worker = fixture();
    await expect(worker.request('silent', { text: '文'.repeat(3 * 1024 * 1024) })).rejects.toThrow(/内容过大/);
    expect(worker.hasPendingRequests).toBe(false);
    expect(await worker.request('echo', { alive: true })).toEqual({ alive: true });
  });
  it('stops a healthy worker without reporting an unexpected outage', async () => {
    const worker = fixture(), events: string[] = [];
    worker.onEvent(event => events.push(event.type));
    await worker.request('echo', {});
    await worker.stop();
    expect(events).toEqual(['worker.ready']);
  });
  it('reassembles fragmented lines and correlates requests', async () => {
    const worker = fixture();
    expect(await worker.request('echo', { text: '下课后跟进小明' })).toEqual({ text: '下课后跟进小明' });
    expect(await worker.request('echo', { n: 2 })).toEqual({ n: 2 });
  });
  it('rejects pending work on exit and allows a subsequent process to start', async () => {
    const worker = fixture();
    await expect(worker.request('exit', {})).rejects.toThrow();
    expect(await worker.request('echo', { recovered: true })).toEqual({ recovered: true });
  });
  it('times out a silent request without blocking later requests', async () => {
    const worker = fixture();
    await expect(worker.request('silent', {}, 40)).rejects.toThrow(/超时/);
    expect(await worker.request('echo', { alive: true })).toEqual({ alive: true });
  });
  it('treats non-protocol output as a failed process rather than hanging', async () => {
    const worker = fixture(`if(r.method==='bad'){process.stdout.write('not-json\\n');return;}`);
    await expect(worker.request('bad', {})).rejects.toThrow(/协议/);
  });
});
