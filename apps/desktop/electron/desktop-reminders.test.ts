// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { workbenchToEntities, type Entity, type ListParams } from '@classmemo/shared';
import { DesktopReminders, openReminderSettings, type DesktopReminderNotification } from './desktop-reminders';
import { WorkerClient } from './worker-client';

const prefs={todos:true,lessons:false,todoTime:'08:00',leadMinutes:10};
const lessonPrefs={...prefs,todos:false,lessons:true};
const monday='2026-11-30', tuesday='2026-12-01', saturday='2026-12-05';
const command=resolve('target/debug/classmemo-worker'+(process.platform==='win32'?'.exe':''));
let folder:string, now:Date, sent:DesktopReminderNotification[];
const instances:DesktopReminders[]=[];
beforeEach(async()=>{ folder=await mkdtemp(join(tmpdir(),'cm-reminders-')); now=new Date(monday+'T08:00'); sent=[]; });
afterEach(async()=>{ for(const item of instances.splice(0)) item.dispose(); await rm(folder,{recursive:true,force:true}); });
function make(worker:ConstructorParameters<typeof DesktopReminders>[0]['worker'], notify=(message:DesktopReminderNotification)=>{sent.push(message);}) {
  const app=new DesktopReminders({dataDir:folder,supported:true,worker,notify,now:()=>new Date(now)}); instances.push(app); return app;
}
function row(id:string,kind:Entity['kind'],data:Entity['data']):Entity { return {id,kind,data,updatedAt:monday,revision:1}; }
function memory(rows:Entity[]) {
  const calls=vi.fn();
  return {calls,async request<T>(method:string,p:Record<string,unknown>={}):Promise<T>{
    calls(method,p);
    if(method==='entity.get') return (rows.find(r=>r.id===p.id) || null) as T;
    expect(method).toBe('entity.list'); const params=p as ListParams, f=params.filters;
    const matching=rows.filter(r=>r.kind===params.kind && !r.deletedAt && (!f?.collection || f.collection===r.data.collection)
      && (f?.done===undefined || f.done===r.data.done) && (!f?.dateFrom || String(r.data.date)>=f.dateFrom) && (!f?.dateTo || String(r.data.date)<=f.dateTo));
    return {total:matching.length,items:matching.slice(params.offset,(params.offset ?? 0)+(params.limit ?? 100))} as T;
  }};
}
async function scheduleRows() {
  const state={settings:{days:5,periods:[{id:'p1',start:'08:10'},{id:'p2',start:'09:10'},{id:'p3',start:'10:10'},{id:'p4',start:'11:10'},{id:'midnight',start:'00:05'}]},
    tt:{'1|p1':{cid:'a',kind:'正课'},'1|p2':{cid:'a'},'2|p1':{cid:'a'},'6|p2':{cid:'a'}},
    changes:[{id:'source',date:monday,pid:'p1',act:'cancel'}, {id:'destination',date:monday,pid:'p3',act:'set',cid:'a',kind:'正课',note:'私密班级'},
      {id:'noclass',date:tuesday,pid:'*',act:'cancel'}, {id:'even-when-off',date:tuesday,pid:'p3',act:'set'}, {id:'saturday-extra',date:saturday,pid:'midnight',act:'set'}],
    classes:[{id:'a',name:'私密班级',students:[]}],lessons:[{id:'untimed',title:'不提醒',date:monday},{id:'planned',title:'私密课程',date:monday,start:'11:10'},
      {id:'finished',title:'私密已完成',date:monday,start:'11:10',status:'completed'}]};
  const projected=await workbenchToEntities(state,{},[]);
  return [...projected.values()].map(x=>row(x.id,x.kind,x.data));
}
async function tick(app:DesktopReminders,stamp:string) { now=new Date(stamp); await app.check(); expect((await app.getState()).error).toBeUndefined(); }

describe('native notification settings', () => {
  it.each(['todos', 'lessons'] as const)('initializes on the first saved %s opt-in without posting a test notification', async kind => {
    const off = { ...prefs, todos: false, lessons: false };
    const enabled = { ...off, [kind]: true };
    const initialize = vi.fn(() => {
      const saved = JSON.parse(readFileSync(join(folder, 'desktop-reminders.json'), 'utf8'));
      expect(saved.preferences).toEqual(enabled);
      return true;
    });
    const notify = vi.fn();
    const app = new DesktopReminders({ dataDir: folder, worker: memory([]), supported: true, initializeNotifications: initialize, notify });
    instances.push(app);
    app.start();
    await app.getState();
    await app.configure(off);
    await expect(app.configure({ ...enabled, todoTime: '25:00' })).rejects.toThrow();
    expect(initialize).not.toHaveBeenCalled();
    expect((await app.configure(enabled)).error).toBeUndefined();
    await app.configure({ ...enabled, todos: true, lessons: true, leadMinutes: 15 });
    await app.configure(off);
    await app.configure(enabled);
    await app.check();
    expect(initialize).toHaveBeenCalledTimes(1);
    expect(notify).not.toHaveBeenCalled();
  });
  it('keeps a saved opt-in with a recovery action when notification initialization fails', async () => {
    const app = new DesktopReminders({ dataDir: folder, worker: memory([]), supported: true,
      initializeNotifications: () => false, notify: vi.fn() });
    instances.push(app);
    const state = await app.configure(prefs);
    expect(state.error).toContain('请打开系统通知设置');
    expect(state.preferences.todos).toBe(true);
  });
  it('selects only the system notification pane and the packaged Mac app identifier', async () => {
    const launch = vi.fn(async (_url: string) => {});
    await openReminderSettings('darwin', true, launch);
    await openReminderSettings('darwin', false, launch);
    await openReminderSettings('win32', true, launch);
    await expect(openReminderSettings('linux', true, launch)).rejects.toThrow('手动打开');
    expect(launch.mock.calls.flat()).toEqual([
      'x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=app.classmemo.desktop',
      'x-apple.systempreferences:com.apple.Notifications-Settings.extension',
      'ms-settings:notifications',
    ]);
  });
  it('gives a manual fallback when the system settings app cannot launch', async () => {
    await expect(openReminderSettings('win32', true, async () => { throw Error('launch failed'); }))
      .rejects.toThrow('请按上方路径手动打开');
  });
});

describe('desktop reminder scheduler',()=>{
  it('starts disabled, accepts wake checks without a window, validates persisted settings',async()=>{
    const worker=memory([]),app=make(worker); app.start(); await app.check();
    expect(worker.calls).not.toHaveBeenCalled(); expect((await app.getState()).preferences).toEqual({...prefs,todos:false});
    await expect(app.configure({...prefs, todoTime:'25:00'})).rejects.toThrow();
    await app.configure({...prefs, todoTime:'10:15'}); await app.check(); app.dispose();
    expect((await make(worker).getState()).preferences.todoTime).toBe('10:15');
  });
  it('runs in the background on its timer and stops scheduling after disposal',async()=>{
    vi.useFakeTimers({toFake:['setInterval','clearInterval']});
    const app=make(memory([row('later','todo',{done:false,dueAt:monday+'T09:05'})]));
    try {
      now=new Date(monday+'T09:04:58'); await app.configure(prefs); app.start(); await app.check(); expect(sent).toHaveLength(0);
      now=new Date(monday+'T09:05:28'); await vi.advanceTimersByTimeAsync(30_000); await app.getState(); expect(sent.at(-1)?.id).toBe('later');
      app.dispose(); await vi.advanceTimersByTimeAsync(60_000); expect(sent).toHaveLength(1);
    } finally { app.dispose(); vi.useRealTimers(); }
  });
  it('only sends unfinished, current-local-day deadlines once per item/instant; merges, catches up, and preserves privacy',async()=>{
    const todo=(id:string,dueAt?:string,done=false)=>row(id,'todo',{content:'私密学生姓名',done,dueAt});
    const sameInstant=new Date(monday+'T10:45:00').toISOString();
    const rows=[todo('old','2026-11-29'),todo('future',tuesday),todo('undated'),todo('done',monday,true),todo('deleted',monday),
      todo('date',monday),todo('new-date',monday),todo('timed',monday+' 10:45'),todo('zoned',sameInstant)]; rows[4].deletedAt=monday;
    // Ensure the worker's second page is also considered.
    rows.unshift(...Array.from({length:250},(_,i)=>todo('future-'+i,tuesday)));
    const worker=memory(rows); let app=make(worker); now=new Date(monday+'T07:40'); await app.configure(prefs); await app.check(); expect(sent).toEqual([]);
    await tick(app,monday+'T09:03'); expect(sent.map(x=>x.body)).toEqual(['有 2 项待办已到提醒时间。']);
    await Promise.all([app.check(),app.check()]); app.dispose(); app=make(worker); await app.check(); expect(sent).toHaveLength(1);
    await tick(app,monday+'T10:45'); expect(sent).toHaveLength(2); expect(sent[1].body).toContain('2 项');
    const timed=rows.find(r=>r.id==='timed')!; timed.data.dueAt=sameInstant; await app.check(); expect(sent).toHaveLength(2);
    timed.data.dueAt=monday+'T11:05'; rows.push(todo('late-add',monday)); await tick(app,monday+'T10:58'); expect(sent.at(-1)?.id).toBe('late-add');
    await tick(app,monday+'T11:07'); expect(sent.at(-1)?.id).toBe('timed'); expect(sent).toHaveLength(4);
    expect(JSON.stringify(sent)).not.toContain('私密'); expect(await readFile(join(folder,'desktop-reminders.json'),'utf8')).not.toContain('late-add');
  });
  it('retries failed OS delivery, respects disabling, and never notifies after dispose',async()=>{
    const worker=memory([row('one','todo',{done:false,dueAt:monday})]); let fail=true;
    const app=make(worker,msg=>{ if(fail) throw Error('unavailable'); sent.push(msg); });
    await app.configure(prefs); await app.check(); expect((await app.getState()).error).toContain('系统');
    fail=false; await app.check(); await app.check(); expect(sent).toHaveLength(1);
    await app.configure({...prefs,todos:false}); await app.check(); app.dispose(); await app.check(); expect(sent).toHaveLength(1);
  });
  it('uses the local calendar day when a deadline contains a different UTC offset',async()=>{
    const local=new Date(monday+'T00:05');
    const encoded=[-12,14].map(hours=>new Date(+local+hours*3600_000).toISOString().replace('Z',hours<0?'-12:00':'+14:00')).find(stamp=>!stamp.startsWith(monday))!;
    expect(encoded).toBeTruthy();
    const app=make(memory([row('offset','todo',{done:false,dueAt:encoded})]));
    now=new Date(monday+'T00:01'); await app.configure(prefs); await app.check(); expect(sent).toHaveLength(0);
    await tick(app,monday+'T00:08'); expect(sent.at(-1)?.id).toBe('offset');
  });
  it('resolves weekdays and unchanged default periods even when SQLite only contains the assigned slot',async()=>{
    const state={settings:{},tt:{'1|p1':{cid:'a'}}};
    const projection=await workbenchToEntities(state,{},[]);
    const slots=[...projection.values()].filter(r=>r.data.collection==='tt').map(r=>row(r.id,r.kind,r.data));
    const app=make(memory(slots)); now=new Date(monday+'T07:49'); await app.configure(lessonPrefs); await app.check(); expect(sent).toHaveLength(0);
    await tick(app,monday+'T07:50'); expect(sent.map(s=>s.kind)).toEqual(['lessons']);
    await tick(app,monday+'T08:00'); expect(sent).toHaveLength(1);
  });
  it('matches the pinned timetable for the elementary, middle and high school period presets',async()=>{
    const source=await readFile(resolve('third_party/workstation-teacher/index.html'),'utf8');
    const presets=runInNewContext(source.slice(source.indexOf('var PERIOD_PRESETS ='),source.indexOf('function defaultFull('))+'; PERIOD_PRESETS') as Record<string,string[][]>;
    const original=runInNewContext('('+source.slice(source.indexOf('function lessonsOn('),source.indexOf('function activeOn(')).trim()+')',{
      parseDate:(value:string)=>new Date(value+'T12:00'), dow7:(value:Date)=>value.getDay() || 7,
    }) as (date:string,state:object)=>{p:{start:string};slot?:object}[];
    let week=0;
    for(const [stage,times] of Object.entries(presets)) {
      const date=['2026-11-30','2026-12-07','2026-12-14'][week++];
      const periods=times.map((time,i)=>({id:'p'+i,start:time[1]}));
      const tt=Object.fromEntries(periods.map(p=>['1|'+p.id,{kind:'正课'}]));
      const changes=[{id:'cancel-default-'+week,date,pid:'p1',act:'cancel'}];
      const expected=original(date,{settings:{periods,days:5},tt,changes}).filter(e=>e.slot).map(e=>e.p.start);
      const settings=stage==='初中' ? {stage,periods:[]} : {stage};
      const projection=await workbenchToEntities({settings,tt,changes},{},[]);
      const app=make(memory([...projection.values()].map(r=>row(r.id,r.kind,r.data))));
      now=new Date(date+'T00:01'); await app.configure(lessonPrefs); await app.check();
      for(const p of periods) {
        const count=sent.length; now=new Date(+new Date(date+'T'+p.start)-60_000); await app.check();
        expect(sent.length-count,stage+' '+p.id).toBe(Number(expected.includes(p.start)));
      }
      app.dispose();
    }
  });
  it('uses the effective teacher timetable, individual and full-day cancellation, moved/weekend slots, and timed standalone lessons',async()=>{
    const rows=await scheduleRows(), app=make(memory(rows)); await app.configure(lessonPrefs); await app.check(); expect(sent).toHaveLength(0);
    await tick(app,monday+'T08:59:59'); expect(sent).toHaveLength(0);
    await tick(app,monday+'T09:00:00'); await tick(app,monday+'T09:09:58'); expect(sent).toHaveLength(1);
    await tick(app,monday+'T10:08:00'); expect(sent).toHaveLength(2); expect(sent.at(-1)?.body).toContain('1 项');
    await tick(app,monday+'T11:00:00'); expect(sent).toHaveLength(3); expect(sent.at(-1)?.id).toBe('planned');
    await tick(app,tuesday+'T08:01'); await tick(app,tuesday+'T10:01'); expect(sent).toHaveLength(3);
    await tick(app,'2026-12-04T23:57'); await tick(app,saturday+'T00:02'); expect(sent).toHaveLength(4);
    await tick(app,saturday+'T09:04'); expect(sent).toHaveLength(4);
    expect(JSON.stringify(sent)).not.toContain('私密');
  });
  it('does not announce a lesson after its start or an explicitly completed timetable exception',async()=>{
    const rows=await scheduleRows(); rows.find(r=>r.id==='destination')!.data.status='completed';
    const app=make(memory(rows)); now=new Date(monday+'T09:10'); await app.configure(lessonPrefs); await app.check();
    await tick(app,monday+'T10:02'); await tick(app,monday+'T11:11'); expect(sent).toEqual([]);
  });
  it.skipIf(!existsSync(command))('reads the actual Rust worker SQLite rows produced by a workbench save',async()=>{
    const worker=new WorkerClient({command,dataDir:folder});
    try {
      const rows=await scheduleRows();
      for(const r of rows.sort((a,b)=>Number(b.kind==='class')-Number(a.kind==='class'))) {
        await worker.request('entity.put',{id:r.id,kind:r.kind,data:r.data});
      }
      await worker.request('entity.put',{id:'local-todo',kind:'todo',data:{done:false,content:'私密待办',dueAt:monday}});
      now=new Date(monday+'T10:04'); const app=make(worker); await app.configure({...prefs,lessons:true}); await app.check();
      expect((await app.getState()).error).toBeUndefined(); expect(sent.map(s=>s.kind)).toEqual(['todos','lessons']);
      await app.check(); expect(sent).toHaveLength(2);
    } finally { await worker.stop(); }
  });
});
