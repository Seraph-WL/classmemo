// Run after building the release worker. Optional arguments: worker path, comparison Git revision.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve, relative } from 'node:path';
import { performance } from 'node:perf_hooks';
import { build } from 'esbuild';

const root = resolve(import.meta.dirname, '..');
const command = resolve(process.argv[2] || join(root, 'apps/desktop/resources/bin/classmemo-worker'));
const revision = process.argv[3];
const temp = await mkdtemp(join(tmpdir(), 'cm-observation-measure-'));
const require = createRequire(import.meta.url);
async function load(variant, ref) {
  const outfile = join(temp, variant + '.cjs');
  await build({
    platform:'node', format:'cjs', bundle:true, outfile,
    stdin:{ contents:"export * from './apps/desktop/src/workstation/repository'; export * from './apps/desktop/electron/worker-client';", resolveDir:root },
    plugins: ref ? [{name:'reference-src',setup(builder) {
      builder.onLoad({filter:/workstation[\\/]repository\.ts$|shared[\\/]src[\\/]workstation\.ts$/}, args => ({
        contents: execFileSync('git',['show',ref+':'+relative(root,args.path)],{cwd:root,encoding:'utf8'}),
        loader:'ts', resolveDir:resolve(args.path,'..'),
      }));
    }}] : [],
  });
  return require(outfile);
}

try {
  const current = await load('current');
  const full = revision ? await load('baseline',revision) : current;
  for (const count of [240,1200,5000]) {
    const worker = new current.WorkerClient({ command, dataDir:join(temp,'data-'+count), timeoutMs:60_000 });
    const request = (method, params) => worker.request(method, params);
    try {
      const put = (id,kind,data) => ({method:'entity.put',params:{id,kind,data,expectedRevision:0}});
      const seed = [put('c1','class',{name:'一班'})];
      for (let i=0;i<45;i++) seed.push(put('s'+i,'student',{name:'同学'+i,classIds:['c1']}));
      for (let i=0;i<count;i++) {
        const value = {id:'r'+i,sid:'s'+(i%45),cid:'c1',text:'课堂发言 '+i,type:'观察',date:'2026-12-03'};
        seed.push(put(value.id,'event',{studentId:value.sid,classId:'c1',summary:value.text,occurredAt:value.date,tags:['观察'],
          upstream:{namespace:'teacher-workbench-v3',collection:'records',key:value.id,index:i,value}}));
      }
      for (let i=0;i<seed.length;i+=100) await request('entity.batch',{operations:seed.slice(i,i+100)});
      const results = {};
      const finalData = [];
      for (const variant of ['full','single']) {
        const lib = variant==='full'?full:current;
        const repo = new lib.WorkstationRepository({request});
        const state = await repo.load({settings:{},classes:[],records:[]});
        const index = state.records.findIndex(row => row.id==='r'+(count-1));
        const times = [];
        for(let i=-1;i<15;i++){
          const before = state.records[index], after = {...before,text:'补记 '+i};
          const start = performance.now();
          if(variant==='full') {
            state.records[index] = after;
            await repo.save(state);
          } else {
            const save = repo.observationTextUpdate(index,before,after);
            assert.ok(save); state.records[index] = after; await save();
          }
          if(i>=0) times.push(+(performance.now()-start).toFixed(3));
        }
        const sorted = [...times].sort((a,b)=>a-b);
        results[variant] = {median:sorted[7],p95:sorted[14],ms:times};
        finalData.push((await request('entity.get',{id:state.records[index].id})).data);
      }
      assert.deepEqual(...finalData);
      console.log(JSON.stringify({students:45,observations:count,baseline:revision||'working tree',...results}));
    } finally {await worker.stop();}
  }
} finally {await rm(temp,{recursive:true,force:true});}
