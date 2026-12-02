import { useRef, useState } from 'react';
import { defaultOrganizeTemplates, importLegacyTemplates, isBuiltinTemplate, removeOrganizeTemplate, templateEntityId, templateWrite, workspaceTemplates, type Entity, type OrganizeTemplate, type OrganizeTemplates } from '@classmemo/shared';
import { errorMessage, request } from '../api';
import { useApp } from '../app-context';
import { useConfirmDiscard, useResource } from '../hooks';
import { Button, Field, InlineError } from '../components/ui';

export function OrganizeTemplateSettings() {
  const app = useApp();
  const data = useResource('record-organize-templates', async () => {
    const row = await request<Entity | null>('entity.get',{id:templateEntityId});
    return {row, config:workspaceTemplates(row)};
  });
  const [draft, setDraft] = useState<{template:OrganizeTemplate; original?:OrganizeTemplate; row:Entity|null; config:OrganizeTemplates}>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const pending = useRef(false);
  const upload = useRef<HTMLInputElement>(null);
  const config = data.data?.config;
  const edit = (original?: OrganizeTemplate) => {
    if (!data.data) return;
    setError(''); setDraft({...data.data, original, template: original || {id:crypto.randomUUID(),name:'',body:''}});
  };
  const mayDiscard = useConfirmDiscard(!!draft && (draft.template.name !== (draft.original?.name || '') || draft.template.body !== (draft.original?.body || '')));
  const save = async (next:OrganizeTemplates, row:Entity|null, message:string) => {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError('');
    try {
      const write = templateWrite(next,row);
      await request(write.method,write.params);
      setDraft(undefined); data.reload(); app.refresh(); app.toast(message);
    } catch(e) {
      setError(/revision conflict/i.test(String(e)) ? '模板已在另一处修改。请核对最新版本后再保存。' : errorMessage(e));
      data.reload();
    } finally { pending.current = false; setBusy(false); }
  };
  const importFile = async (file?: File) => {
    const source = data.data;
    if (!file || !source) return;
    try { await save(importLegacyTemplates(JSON.parse(await file.text()), source.config), source.row, '旧版整理模板已合并，已采用旧配置的启用项'); }
    catch(e) {setError(errorMessage(e));}
  };
  return <details className="panel padded mt">
    <summary><strong>AI 整理模板</strong>{config && <span className="subtle"> · {config.templates.find(t => t.id === config.activeId)?.name}</span>}</summary>
    <p className="field-hint mt-sm">启用的模板用于下一次课堂记录整理。模板可调整观察重点和表述风格，整理出的观察仍需教师确认。</p>
    <InlineError error={data.error} retry={data.reload}/><InlineError error={error}/>
    {config && data.data && <>
      {config.templates.map(t => <div className="record-card" key={t.id}>
        <div className="grow"><strong>{t.name}</strong><p className="row-subtitle" style={{overflowWrap:'anywhere'}}>{t.body}</p></div>
        <Button small disabled={!!draft || busy || config.activeId === t.id} onClick={() => void save({...config,activeId:t.id}, data.data!.row, '已切换整理模板')}>{config.activeId === t.id ? '已启用' : '启用'}</Button>
        <Button small disabled={!!draft || busy} onClick={() => edit(t)}>编辑</Button>
      </div>)}
      {!draft ? <div className="button-group mt-sm">
        <Button small disabled={busy} onClick={() => edit()}>新建模板</Button>
        <Button small disabled={busy} onClick={() => upload.current?.click()}>导入旧版整理模板</Button>
        <input hidden type="file" accept=".json,application/json" ref={upload} onChange={e=>{void importFile(e.target.files?.[0]);e.target.value='';}}/>
      </div> : <fieldset className="form-grid mt" disabled={busy} style={{border:0,padding:0}}>
        <Field label="模板名称" className="full"><input value={draft.template.name} onChange={e=>setDraft({...draft,template:{...draft.template,name:e.target.value}})}/></Field>
        <Field label="整理要求" className="full"><textarea rows={5} value={draft.template.body} onChange={e=>setDraft({...draft,template:{...draft.template,body:e.target.value}})}/></Field>
        <div className="button-group full">
          <Button small tone="primary" onClick={() => void save({...draft.config, templates: draft.original ? draft.config.templates.map(t=>t.id === draft.template.id ? draft.template : t) : [...draft.config.templates,draft.template]}, draft.row,'整理模板已保存')}>保存模板</Button>
          <Button small onClick={async () => {if (await mayDiscard()) {setDraft(undefined);setError('');}}}>取消</Button>
          {isBuiltinTemplate(draft.template.id) ? <Button small onClick={()=>setDraft({...draft,template:{...defaultOrganizeTemplates().templates.find(t=>t.id===draft.template.id)!}})}>恢复默认内容</Button> : draft.original && <Button small tone="danger" onClick={async () => {
            const next = removeOrganizeTemplate(draft.config, draft.template.id);
            const activeName = next.templates.find(t => t.id === next.activeId)!.name;
            if (await app.confirm({title:'删除整理模板？',message:`删除后将使用「${activeName}」。`,confirmLabel:'删除模板',danger:true}))
              await save(next, draft.row, '整理模板已删除');
          }}>删除模板</Button>}
          {error && (draft.row?.revision || 0) !== (data.data.row?.revision || 0) && <Button small onClick={async () => {if (await mayDiscard()) edit(config.templates.find(t=>t.id===draft.template.id));}}>重新载入编辑</Button>}
        </div>
      </fieldset>}
    </>}
  </details>;
}
