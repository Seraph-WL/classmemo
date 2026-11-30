import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { entitiesToWorkbench, workstationId, workbenchRawId, WORKBENCH_NAMESPACE,
  type Entity, type ListParams, type ListResult, type DesktopReminderPreferences, type DesktopReminderState } from '@classmemo/shared';

export interface DesktopReminderNotification { kind:'todos'|'lessons'; title:string; body:string; id?:string }

export async function openReminderSettings(platform: NodeJS.Platform, packaged: boolean, openExternal: (url: string) => Promise<void>) {
  let url: string;
  if (platform === 'darwin') {
    const pane = 'x-apple.systempreferences:com.apple.Notifications-Settings.extension';
    url = packaged ? pane + '?id=app.classmemo.desktop' : pane;
  } else if (platform === 'win32') {
    url = 'ms-settings:notifications';
  } else {
    throw Error('请手动打开桌面环境的通知设置。');
  }
  try { await openExternal(url); }
  catch { throw Error('无法打开系统通知设置，请按上方路径手动打开。'); }
}

interface Options {
  dataDir:string; supported:boolean;
  initializeNotifications?: () => boolean;
  worker:{ request<T>(method:string, params?:Record<string,unknown>):Promise<T> };
  notify:(message:DesktopReminderNotification)=>void|Promise<void>;
  now?:()=>Date;
}
interface Store { preferences: DesktopReminderPreferences; receipts: Record<string,string> }
interface Reminder { key:string; at:number; expires:number; id?:string }
const defaults:DesktopReminderPreferences = { todos:false, lessons:false, todoTime:'08:00', leadMinutes:10 };
const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const day = (date: Date) => [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-');
function nextDay(date:Date, by=1) { const next=new Date(date); next.setDate(next.getDate()+by); return next; }
function validate(value: DesktopReminderPreferences) {
  if (!value || typeof value.todos!=='boolean' || typeof value.lessons!=='boolean' || !clock.test(value.todoTime)
    || !Number.isInteger(value.leadMinutes) || value.leadMinutes<1 || value.leadMinutes>120) throw Error('请检查提醒时间和课前分钟数（1–120）。');
  return { todos:value.todos, lessons:value.lessons, todoTime:value.todoTime, leadMinutes:value.leadMinutes };
}
const receiptKey=(...parts:string[])=>createHash('sha256').update(JSON.stringify(parts)).digest('hex');

// Date-only deadlines follow the teacher's chosen local time. Explicit offsets describe an instant.
function dueReminder(row:Entity, today:string, atTime:string):Reminder|undefined {
  const due=row.data.dueAt;
  if (row.deletedAt || row.data.done || typeof due!=='string') return;
  const parts=/^(\d{4}-\d\d-\d\d)(?:[T ]((?:[01]\d|2[0-3]):[0-5]\d)(?::([0-5]\d)(\.\d{1,9})?)?(Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)?)?$/i.exec(due);
  if (!parts) return;
  const calendar=new Date(parts[1]+'T12:00:00');
  if (!Number.isFinite(+calendar) || day(calendar)!==parts[1]) return;
  const hasTime=!!parts[2];
  const date=new Date(parts[1]+'T'+(parts[2] || atTime)+':'+(parts[3] || '00')+(parts[4] || '')+(parts[5] || ''));
  if (!Number.isFinite(+date) || day(date)!==today) return;
  const stamp=hasTime? String(+date):parts[1];
  const midnight=nextDay(date); midnight.setHours(0,0,0,0);
  return {key:receiptKey('todo',row.id,stamp), at:+date, expires:+midnight, id:row.id};
}

async function list(worker:Options['worker'], params:ListParams) {
  const rows:Entity[]=[];
  for (;;) {
    const page=await worker.request<ListResult>('entity.list',{...params,offset:rows.length,limit:250});
    rows.push(...page.items);
    if (rows.length>=page.total) break;
    if (!page.items.length) throw Error('提醒数据正在更新，请稍后重试。');
  }
  if (new Set(rows.map(row=>row.id)).size!==rows.length) throw Error('提醒数据正在更新，请稍后重试。');
  return rows.filter(row=>!row.deletedAt);
}
// The workbench repository stores only changes to the original defaults.
// Period order and start times match the three upstream PERIOD_PRESETS.
const presetStarts:Record<string,string[]> = {
  '小学':['07:50','08:20','09:10','10:20','11:10','14:10','15:00','16:00'],
  '初中':['07:20','08:00','08:55','10:05','11:00','14:00','14:55','15:55','16:50'],
  '高中':['07:00','07:50','08:45','09:55','10:50','14:00','14:55','15:55','16:50','19:00','19:55'],
};
function preset(stage:unknown) {
  const starts=typeof stage==='string' && Object.hasOwn(presetStarts,stage) ? presetStarts[stage] : presetStarts['初中'];
  return starts.map((start,index)=>({id:'p'+index,start}));
}
const timetableSettings = Promise.all([['settings','periods'],['settings','stage'],['settings','days'],['__order','changes']]
  .map(([collection,key])=>workstationId('extension',collection,key)));

async function lessonReminders(worker:Options['worker'], now:Date, lead:number) {
  const first=day(now), last=day(new Date(+now+lead*60_000));
  const [slots, exceptions, lessons, settings]=await Promise.all([
    list(worker,{kind:'workstation',filters:{collection:'tt'}}), list(worker,{kind:'workstation',filters:{collection:'changes'}}),
    list(worker,{kind:'lesson',filters:{dateFrom:first,dateTo:last}}),
    Promise.all((await timetableSettings).map(id=>worker.request<Entity|null>('entity.get',{id}))),
  ]);
  const state=entitiesToWorkbench({settings:{days:5},tt:{},changes:[]},
    [...slots,...exceptions,...lessons,...settings.filter((row):row is Entity=>!!row)]);
  const periods=Array.isArray(state.settings.periods) && state.settings.periods.length ? state.settings.periods : preset(state.settings.stage);
  const output:Reminder[]=[];
  function add(key:string, date:string, time:unknown, id?:string) {
    if (typeof time!=='string' || !clock.test(time)) return;
    const start=+new Date(date+'T'+time+':00');
    output.push({key:receiptKey('lesson',key,date,time),at:start-lead*60_000,expires:start,id});
  }
  const completed=new Set<string>();
  for(const lesson of lessons) {
    const metadata=lesson.data.upstream as {namespace?:string;collection?:string}|undefined;
    if (metadata?.namespace===WORKBENCH_NAMESPACE && metadata.collection==='changes') {
      if (lesson.data.status==='completed') completed.add(workbenchRawId(lesson));
    } else if (lesson.data.status!=='completed') add('plan:'+lesson.id,String(lesson.data.date),lesson.data.startTime,lesson.id);
  }
  for(const date of new Set([first,last])) {
    const w=new Date(date+'T12:00:00').getDay() || 7;
    const changes=new Map<string,{id?:string;act?:string}>();
    for(const item of state.changes) if (item?.date===date && typeof item.pid==='string') changes.set(item.pid,item);
    if (changes.has('*')) continue;
    for(const period of periods) {
      if (typeof period?.id!=='string') continue;
      const change=changes.get(period.id);
      const active=change ? change.act!=='cancel' && !completed.has(change.id ?? '') : w<=state.settings.days && !!state.tt[w+'|'+period.id];
      if (active) add('period:'+period.id,date,period.start);
    }
  }
  return output;
}

export class DesktopReminders {
  private data?:Store;
  private error?:string;
  private initializedOnEnable = false;
  private closed=false;
  private task:Promise<unknown>=Promise.resolve();
  private checking?:Promise<void>;
  private timer?:ReturnType<typeof setInterval>;
  private readonly file:string;
  private readonly now:()=>Date;
  constructor(private readonly options:Options) { this.file=join(options.dataDir,'desktop-reminders.json'); this.now=options.now ?? (()=>new Date()); }
  private serial<T>(operation:()=>Promise<T>):Promise<T> {
    const next=this.task.then(operation); this.task=next.catch(()=>{}); return next;
  }
  private async load():Promise<Store> {
    if (this.data) return this.data;
    try {
      const saved=JSON.parse(await readFile(this.file,'utf8'));
      if (!saved.receipts || typeof saved.receipts!=='object' || Array.isArray(saved.receipts)
        || !Object.entries(saved.receipts).every(([key,date])=>/^[a-f0-9]{64}$/.test(key) && typeof date==='string' && /^\d{4}-\d\d-\d\d$/.test(date))) throw Error('本机提醒记录无法读取。');
      this.data={preferences:validate(saved.preferences),receipts:saved.receipts};
    } catch(e) {
      if ((e as NodeJS.ErrnoException).code!=='ENOENT') throw Error('本机提醒设置或发送记录无法读取，请检查数据目录。');
      this.data={preferences:{...defaults},receipts:{}};
    }
    return this.data;
  }
  private async save(next:Store) {
    await mkdir(this.options.dataDir,{recursive:true});
    const temp=this.file+'.'+randomUUID()+'.tmp';
    try { await writeFile(temp,JSON.stringify(next),{mode:0o600,flag:'wx'}); await rename(temp,this.file); }
    finally { await rm(temp,{force:true}).catch(()=>{}); }
    this.data=next;
  }
  private state():DesktopReminderState { return {supported:this.options.supported,preferences:{...(this.data?.preferences ?? defaults)},...(this.error?{error:this.error}:{})}; }
  getState():Promise<DesktopReminderState> { return this.serial(async()=>{
    try { await this.load(); } catch(e) { this.error=(e as Error).message; }
    return this.state();
  }); }
  configure(preferences:DesktopReminderPreferences):Promise<DesktopReminderState> { return this.serial(async()=>{
    const next=validate(preferences);
    if (!this.options.supported && (next.todos || next.lessons)) throw Error('此系统不支持桌面提醒。');
    const saved=await this.load(); await this.save({...saved, preferences:next}); this.error=undefined;
    const enabling = !saved.preferences.todos && !saved.preferences.lessons && (next.todos || next.lessons);
    if (enabling && !this.initializedOnEnable && this.options.initializeNotifications) {
      this.initializedOnEnable = true;
      try {
        if (!this.options.initializeNotifications()) throw Error();
      } catch {
        this.error = '提醒设置已保存，系统通知未能启动。请打开系统通知设置后再发送测试提醒。';
      }
    }
    void this.check(); return this.state();
  }); }
  start():void {
    if (!this.options.supported || this.closed || this.timer) return;
    void this.check(); this.timer=setInterval(()=>void this.check(),30_000); this.timer.unref();
  }
  dispose():void { this.closed=true; if(this.timer) clearInterval(this.timer); this.timer=undefined; }
  check():Promise<void> {
    if (this.closed || !this.options.supported) return Promise.resolve();
    if (!this.checking) this.checking=this.serial(async()=>{
      try { await this.poll(); this.error=undefined; }
      catch(e) { this.error=e instanceof Error ? e.message : '桌面提醒暂时不可用。'; }
    }).finally(()=>{this.checking=undefined;});
    return this.checking;
  }
  private async poll() {
    const {preferences}=await this.load(), now=this.now();
    const results=await Promise.allSettled([
      preferences.todos ? list(this.options.worker,{kind:'todo',filters:{done:false}}).then(rows=>
        rows.flatMap(row=>dueReminder(row,day(now),preferences.todoTime) ?? [])) : [],
      preferences.lessons ? lessonReminders(this.options.worker,now,preferences.leadMinutes) : [],
    ]);
    let failure:unknown;
    for (const [index,result] of results.entries()) {
      if (result.status==='rejected') { failure=result.reason; continue; }
      try { await this.deliver(index===0?'todos':'lessons',result.value); }
      catch(e) { failure=e; }
    }
    if (failure) throw failure;
  }
  private async deliver(kind:DesktopReminderNotification['kind'],items:Reminder[]) {
    const saved=this.data!, now=this.now();
    const due=items.filter(item=>item.at<=+now && +now<item.expires && !saved.receipts[item.key]);
    if (!due.length || this.closed) return;
    const earliest=day(nextDay(now,-31)), receipts=Object.fromEntries(Object.entries(saved.receipts).filter(([,date])=>date>=earliest));
    for(const item of due) receipts[item.key]=day(now);
    // Reserve before handing an irreversible alert to the OS, including across process restarts.
    await this.save({...saved,receipts});
    try {
      if (this.closed) { await this.save(saved); return; }
      await this.options.notify(kind==='todos'
        ? {kind,title:'待办提醒',body:'有 '+due.length+' 项待办已到提醒时间。',...(due.length===1?{id:due[0].id}:{})}
        : {kind,title:'课前提醒',body:'有 '+due.length+' 项教学安排即将开始。',...(due.length===1 && due[0].id?{id:due[0].id}:{})});
    } catch { await this.save(saved); throw Error('系统未能显示桌面提醒。'); }
  }
}
