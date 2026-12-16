// @vitest-environment node
import { expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MARK_COLLECTION, type DesktopBridge, type Entity, type ListResult, type WorkbenchState } from '@classmemo/shared';
import { WorkerClient } from '../../electron/worker-client';
import { WorkstationRepository } from './repository';
import { archivedContent, prepareTerm, promote, termHistory, validateNextTerm } from './term-model';

const defaults = {settings:{}, classes:[], records:[], attendance:{}, hw:[], exams:[], changes:[], points:[], units:[], papers:[]};
const next = {term:'2027 秋',termStart:'2027-09-01',termEnd:'2028-01-19',grade:'初二',names:['初二（1）班','初二（2）班']};
function seed(): WorkbenchState {
  const student = {id:'p', name:'周同学', no:'005', note:'观察备注', tags:['组长'], comments:[]};
  return {
    settings: {term:'2027 春',termStart:'2027-02-15',termEnd:'2027-07-01',hr:'c',grade:'初一',cur:'c',
      periods:[{id:'p1',name:'第一节',start:'08:00',end:'08:40'}],hrNote:'图书交回',countdown:{label:'期末',date:'2027-06-28'}},
    classes:[{id:'c',name:'初一（1）班', grade:'初一',students:[student],seats:{p:'0-1'},cmChalkboard:{left:'复习'}},
      {id:'b',name:'初一（2）班',students:[{ ...student }]}],
    tt:{'2|p1':{cid:'c',kind:'正课'}}, ctt:{c:{'3|p1':'英语'}}, duty:{c:{1:['p']}},
    changes:[{id:'adj',date:'2027-05-07',pid:'p1',act:'set',cid:'c',kind:'补课'}, {id:'off',date:'2027-05-01',pid:'*',act:'cancel'}],
    units:[{id:'unit',name:'实数',hours:2}],prog:{c:{unit:'2027-03-13'}},
    records:[{id:'ev',sid:'p',cid:'c',date:'2027-04-17',text:'能主动交流'}],points:[{id:'pt',cid:'c',sid:'p',d:1,r:'互助',t:1800000000000}],
    exams:[{id:'exam',name:'月考',date:'2027-05-01',cids:['c'],parts:[{name:'填空',full:100}],scores:{p:{填空:0}},ss:{p:{英语:90}}}],
    attendance:{'2027-03-17':{}},attendanceByClass:{'2027-03-17':{c:{p:'late'},b:{p:'present'}}},
    hw:[{id:'h',cid:'c',date:'2027-04-08',title:'课后练习',st:{p:'good'}}],
    papers:[{id:'paper',title:'练习',cids:['c'],items:[],pub:{exam:'exam',hw:{c:'h'}}}],
    todos:[{id:'todo',text:'跟进本次观察',done:false}], lessons:[{id:'lesson',title:'备课',content:'复习',date:'2027-05-02',cid:'c'}],
  };
}

it('archives an independent snapshot without changing the live term or copying prior snapshots', () => {
  const original = seed();
  const archiveOnly = prepareTerm(original);
  expect(archiveOnly.state.settings).toEqual(original.settings);
  original.hw[0].st.p = 'miss';
  const {state,archive} = prepareTerm(archiveOnly.state,next);
  expect(archivedContent(state,archiveOnly.archive.id).hw[0].st.p).toBe('good');
  expect(archivedContent(state,archive.id).hw[0].st.p).toBe('miss');
  state.classes[0].students[0].name = '后来的姓名';
  expect(archive.classes[0].students[0].name).toBe('周同学');
  expect(state.papers[0].pub).toEqual({exam:'exam',hw:{}});
  expect(state.classes[0].cmChalkboard).toBeUndefined();
  expect(state.settings.countdown.date).toBe('');
  const subsequent = prepareTerm(state);
  expect(subsequent.archive.examIds).toEqual([]);
  expect(subsequent.state.exams[0].scores.p).toEqual({填空:0});
  expect(termHistory(subsequent.state)).toHaveLength(3);
});

it('requires valid dates and unique class names, and never guesses a graduating class', () => {
  expect(promote('初一（2）班','初中')).toBe('初二（2）班');
  expect(promote('七年级1班','初中')).toBe('八年级1班');
  expect(promote('六年级3班','小学')).toBe('六年级3班');
  expect(promote('高三（1）班','高中')).toBe('高三（1）班');
  expect(promote('美术组','高中')).toBe('美术组');
  for (const delta of [{term:''},{termStart:'2027-06-10'},{termStart:'2027-09-31'},{termEnd:'2027-09-01'},{names:['重复','重复 ']}])
    expect(()=>validateNextTerm(seed(),{...next,...delta})).toThrow();
});

it('keeps a prepared future exam open for the term that will actually receive its scores', () => {
  const original = seed();
  original.exams.push({id:'upcoming', name:'开学测验', date:next.termStart, cids:['c'], scores:{}});
  const first = prepareTerm(original, next);
  expect(first.archive.examIds).toEqual(['exam']);
  expect(first.futureExams).toBe(1);
  expect(first.state.exams).toHaveLength(2);
  first.state.exams[1].scores.p = {数学: 86};
  const second = prepareTerm(first.state, {...next, term:'2028 春', termStart:'2028-02-14', termEnd:'2028-06-30'});
  expect(second.archive.examIds).toEqual(['upcoming']);
  expect(archivedContent(second.state, second.archive.id).exams[0].scores.p).toEqual({数学:86});
});

it.skipIf(!process.env.CLASSMEMO_TEST_WORKER)('commits the whole transition in a single native batch and detects concurrent mark edits', async () => {
  const dataDir = await mkdtemp(join(tmpdir(),'cm-terms-'));
  let worker = new WorkerClient({ command: process.env.CLASSMEMO_TEST_WORKER!, dataDir });
  let batches = 0;
  const bridge = {
    request:async (method: string, params: any) => {
      if (method === 'entity.batch') batches++;
      return worker.request(method, params);
    },
  } as DesktopBridge;
  const repo = new WorkstationRepository(bridge);
  try {
    await repo.load(defaults);
    await repo.save(seed());
    const state = await repo.load(defaults);
    state.hw[0].st.p = 'redo';
    await repo.save(state);
    const draft = prepareTerm(state,next);
    const marks = await worker.request<ListResult>('entity.list',{kind:'workstation', filters:{collection:MARK_COLLECTION}});
    const mark = marks.items[0];
    await worker.request('entity.put',{id:mark.id,kind:mark.kind,expectedRevision:mark.revision,
      data:{...mark.data,value:{...(mark.data.value as object),status:'ok'}}});
    await expect(repo.save(draft.state, draft.archive.id)).rejects.toThrow(/conflict/i);
    const current = await repo.load(defaults);
    expect(current.termArchives).toBeUndefined();
    expect(current.hw[0].st.p).toBe('ok');
    const prepared = prepareTerm(current,next);
    const before = batches;
    await repo.save(prepared.state,prepared.archive.id);
    expect(batches).toBe(before + 1);
    await worker.stop();
    worker = new WorkerClient({ command: process.env.CLASSMEMO_TEST_WORKER!, dataDir });
    const loaded = await new WorkstationRepository(bridge).load(defaults);
    expect(loaded.settings).toMatchObject({term:next.term,grade:next.grade,hr:'c'});
    expect(loaded.classes[0]).toMatchObject({id:'c',grade:'初二',name:next.names[0],seats:{p:'0-1'}});
    expect(loaded.classes[1].students[0]).toMatchObject({id:'p',note:'观察备注',tags:['组长']});
    expect(loaded.records[0].text).toBe('能主动交流');
    expect(loaded.exams[0].scores.p).toEqual({填空:0});
    expect(loaded.exams[0].ss.p).toEqual({英语:90});
    expect(loaded.lessons.map((l: any) => l.id)).toEqual(['lesson']);
    expect(loaded.todos[0].id).toBe('todo');
    expect(loaded).toMatchObject({hw:[],changes:[],points:[],units:[],prog:{},tt:{},duty:{},ctt:{},attendance:{}});
    expect(loaded.attendanceByClass || {}).toEqual({});
    const archive = termHistory(loaded)[0];
    const content = archivedContent(loaded, archive.id);
    expect(archive.classes[0].name).toBe('初一（1）班');
    expect(content.attendanceByClass).toEqual(seed().attendanceByClass);
    expect(content.hw[0].st.p).toBe('ok');
    expect(content.prog.c.unit).toBe('2027-03-13');
    expect(content.exams[0].ss.p.英语).toBe(90);
    expect(content.changes).toHaveLength(2);
    expect((await worker.request<Entity>('entity.get',{id:'adj'})).deletedAt).toBeFalsy();
    expect((await worker.request<ListResult>('entity.list',{kind:'attendance'})).items).toHaveLength(2);
    expect((await worker.request<ListResult>('entity.list',{kind:'score'})).items[0].data.score).toBe(0);
    expect((await worker.request<ListResult>('entity.list',{kind:'workstation',filters:{collection:'hw'}})).items).toHaveLength(0);
  } finally {
    await worker.stop();
    await rm(dataDir,{recursive:true,force:true});
  }
});
