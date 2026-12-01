import { expect, it, vi } from 'vitest';
import type { Entity, QuestionData, ZhitiPaper } from '@classmemo/shared';
import { saveZhitiDrafts, type ZhitiDraft } from './zhiti-import';
import { defaultSelection } from './model';

const { call } = vi.hoisted(() => ({call:vi.fn()}));
vi.mock('../api', () => ({request: call}));
const p: ZhitiPaper = {key:'paper-1',title:'语文阅读',subject:'语文',grade:'高一',questions:[{key:'a',number:20},{key:'b',number:10}]};
const draft = (key: string): ZhitiDraft => ({zhitiKey:key,stem:key,answer:'答',type:'short',subject:'语文',grade:'高一'});
it('links batches in their original order, retains teacher edits and writes one library resource', async () => {
  const db = new Map<string, {revision:number;data:QuestionData;deletedAt?:string}>();
  call.mockImplementation(async (method,params) => {
    if (method === 'entity.get') return db.get(params.id) || null;
    for (const {params: item} of params.operations) {
      expect(item.expectedRevision).toBe(db.get(item.id)?.revision || 0);
      db.set(item.id,{revision:item.expectedRevision+1,data:item.data});
    }
    return true;
  });
  await saveZhitiDrafts(p, defaultSelection, [draft('b')]);
  db.get('b')!.data.stem = '老师已修改';
  await saveZhitiDrafts(p, defaultSelection, [draft('a'),draft('b')]);
  await saveZhitiDrafts(p, defaultSelection, [draft('a')]);
  expect(db.size).toBe(3);
  expect(db.get('b')!.data.stem).toBe('老师已修改');
  expect(db.get('a')!.data).not.toHaveProperty('zhitiKey');
  expect([...db.values()].find(e => 'namespace' in e.data)?.data).toMatchObject({value:{title:'语文阅读',grade:'高一',stage:'高中',subject:'语文',questionIds:['a','b']}});
  expect(call.mock.calls.filter(([method]) => method === 'entity.batch')).toHaveLength(2);
});

it('respects a deletion made between review and save', async () => {
  call.mockImplementation(async (method,params) => method === 'entity.get' && params.id === 'a' ? ({deletedAt:'deleted'} as Entity) : null);
  await expect(saveZhitiDrafts(p,defaultSelection,[draft('a')])).rejects.toThrow('另一处删除');
  expect(call.mock.calls.filter(([method]) => method === 'entity.batch')).toHaveLength(0);
});
