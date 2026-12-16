// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DesktopBridge, Entity, WorkbenchState } from '@classmemo/shared';
import { WorkerClient } from '../../electron/worker-client';
import { WorkstationRepository } from './repository';

describe.skipIf(!process.env.CLASSMEMO_TEST_WORKER)('saving an existing growth observation', () => {
  it('keeps metadata, handles an ambiguous commit, and rejects concurrent changes without overwriting them', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'cm-observation-'));
    const worker = new WorkerClient({ command: process.env.CLASSMEMO_TEST_WORKER!, dataDir });
    let loseReply = false;
    const batches: { params: { id: string } }[][] = [];
    const request: DesktopBridge['request'] = async (method, params) => {
      const result = await worker.request<any>(method, params);
      if (method === 'entity.batch') {
        batches.push((params as {operations: { params: {id: string} }[]}).operations);
        if (loseReply) { loseReply = false; throw Error('Reply lost after commit'); }
      }
      return result;
    };
    const repo = new WorkstationRepository({request} as DesktopBridge);
    try {
      const defaults: WorkbenchState = {settings:{},classes:[],records:[],todos:[]};
      await repo.load(defaults);
      const seed = { ...defaults, classes: [{id:'c1',name:'一班',students:[{id:'s1',name:'小林'}]}],
        records: [{id:'r1',sid:'s1',cid:'c1',date:'2026-12-03',type:'表扬',text:'认真倾听',reason:'认真倾听',source:'classmemo-praise',pointId:'p1'}] };
      await repo.save(seed);
      const state = await repo.load(defaults);
      const before = state.records[0];
      const read = () => worker.request<Entity>('entity.get', {id:'r1'});
      const first = await read();
      const after = {...before,text:'认真倾听：会复述同伴的想法',detail:'会复述同伴的想法'};
      expect(repo.observationTextUpdate(0,before,{...after,date:'2026-12-04'})).toBeUndefined();
      const write = repo.observationTextUpdate(0,before,after)!;
      loseReply = true;
      await write();
      expect(batches.at(-1)?.map(op=>op.params.id)).toEqual(['r1']);
      state.records[0] = after;
      const saved = await read();
      expect(saved.revision).toBe(first.revision + 1);
      expect(saved.data).toMatchObject({studentId:'s1',classId:'c1',summary:after.text,occurredAt:first.data.occurredAt,
        upstream:{value:{...before,...after}}});
      const count = batches.length;
      await repo.save(state);
      expect(batches.length).toBe(count);
      state.todos.push({id:'t1',text:'发测验',done:false});
      await repo.save(state);
      expect(batches.at(-1)?.some(op=>op.params.id==='r1')).toBe(false);
      const next = repo.observationTextUpdate(0,after,{...after,text:'认真倾听：本机修改',detail:'本机修改'})!;
      await worker.request('entity.put',{id:'r1',kind:'event',expectedRevision:saved.revision,data:{...saved.data,summary:'另一台设备的观察'}});
      await expect(next()).rejects.toThrow();
      expect((await read()).data.summary).toBe('另一台设备的观察');
      // A different classroom entry must still save after a remote edit.
      state.records.unshift({id:'r2',sid:'s1',cid:'c1',date:'2026-12-04',type:'提醒',text:'复习'});
      await repo.save(state);
      expect(batches.at(-1)?.some(op=>op.params.id==='r1')).toBe(false);
      expect((await read()).data.summary).toBe('另一台设备的观察');
      const reloaded = await repo.load(defaults);
      expect(reloaded.records.map((r:WorkbenchState) => r.text)).toEqual(['复习','另一台设备的观察']);
      const head = reloaded.records[0], edited = {...head, text:'复习第一章'};
      await repo.observationTextUpdate(0,head,edited)!();
      expect(batches.at(-1)?.map(op=>op.params.id)).toEqual(['r2']);
      reloaded.records.shift();
      await repo.save(reloaded);
      expect(batches.at(-1)?.some(op=>op.params.id==='r1')).toBe(false);
      expect((await repo.load(defaults)).records.map((r:WorkbenchState) => r.id)).toEqual(['r1']);
    } finally {
      await worker.stop();
      await rm(dataDir, {recursive:true,force:true});
    }
  });
});
