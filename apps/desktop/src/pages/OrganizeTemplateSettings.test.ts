import { expect, it } from 'vitest';
import { defaultOrganizeTemplates, removeOrganizeTemplate, templateWrite, validateTemplates, workspaceTemplates } from '@classmemo/shared';

it('saves the selected template, validates its ID and preserves the built-in fallback', () => {
  const config = defaultOrganizeTemplates();
  const custom = {id:'process', name:'过程观察', body:'重点提取说明理由时引用的证据。'};
  const next = {activeId:custom.id, templates:[...config.templates, custom]};
  const write = templateWrite(next, null);
  expect(write.method).toBe('entity.put');
  if (write.method !== 'entity.put') throw Error('Expected a new template row');
  expect(write.params.expectedRevision).toBe(0);
  const row = {id:write.params.id, kind:'workstation' as const, revision:1, updatedAt:'', data:write.params.data};
  expect(workspaceTemplates(row)).toEqual(next);
  expect(templateWrite(next, row).params).toHaveProperty('expectedRevision', 1);
  expect(removeOrganizeTemplate(next, custom.id)).toEqual(config);
  expect(() => removeOrganizeTemplate(config, config.activeId)).toThrow('内置');
  expect(() => validateTemplates({...next, activeId:'missing'})).toThrow('启用');
  expect(() => validateTemplates({...next, templates:[custom, custom]})).toThrow('唯一编号');
});

it('deletes from existing custom-only workspaces and restores shipped templates only when the last one is removed',()=>{
  const custom = {id:'a',name:'观察 A',body:'记录课堂动作。'};
  const second = {...custom, id:'b',name:'观察 B'};
  const defaults = defaultOrganizeTemplates();
  const alt = defaults.templates.find(t=>t.id!==defaults.activeId)!;
  expect(removeOrganizeTemplate({activeId:'a',templates:[custom,second]},'a')).toEqual({activeId:'b',templates:[second]});
  expect(removeOrganizeTemplate({activeId:'a',templates:[custom,second,alt]},'a').activeId).toBe(alt.id);
  expect(removeOrganizeTemplate({activeId:'b',templates:[custom,second,alt]},'a').activeId).toBe('b');
  expect(removeOrganizeTemplate({activeId:'a',templates:[custom]},'a')).toEqual(defaults);
});
