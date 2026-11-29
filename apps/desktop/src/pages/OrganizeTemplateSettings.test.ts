import { expect, it } from 'vitest';
import { defaultOrganizeTemplates, importLegacyTemplates, removeOrganizeTemplate, templateWrite, validateTemplates } from '@classmemo/shared';

it('keeps both versions of a conflicting legacy template and activates the imported version once',()=>{
  const current=defaultOrganizeTemplates();current.templates[0].body='已保存的新要求';
  const original={llm:{active_template_id:'classroom',templates:[{id:'classroom',name:'课堂观察',body:'历史模板正文',builtin:true}],api_key:'secret'}};
  const result=importLegacyTemplates(original,current);
  expect(result.templates.find(t=>t.id==='classroom')?.body).toBe('已保存的新要求');
  expect(result.templates.find(t=>t.id===result.activeId)?.body).toBe('历史模板正文');
  expect(importLegacyTemplates(original,result)).toEqual(result);
  expect(JSON.stringify(result)).not.toContain('secret');
  expect(removeOrganizeTemplate(result,result.activeId).activeId).toBe('classroom');
  expect(()=>removeOrganizeTemplate(result,'classroom')).toThrow('内置');
  expect(()=>validateTemplates({activeId:'missing',templates:result.templates})).toThrow('启用');
  expect(templateWrite(result,null).params).toHaveProperty('expectedRevision',0);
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
