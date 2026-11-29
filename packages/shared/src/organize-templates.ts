import defaults from './organize-templates-default.json';
import type { Entity } from './domain';

export interface OrganizeTemplate { id: string; name: string; body: string; }
export interface OrganizeTemplates { activeId: string; templates: OrganizeTemplate[]; }
export const templateEntityId = 'records-organize-templates-v1';
export const templateCollection = '__organizeTemplates';
export const isBuiltinTemplate = (id: string) => defaults.templates.some(t => t.id === id);
export const defaultOrganizeTemplates = (): OrganizeTemplates => ({
  activeId: defaults.activeId, templates: defaults.templates.map(t => ({...t})),
});
export function validateTemplates(value: unknown): OrganizeTemplates {
  const config = value as Partial<OrganizeTemplates> | null;
  if (!config || !Array.isArray(config.templates) || !config.templates.length)
    throw Error('整理模板列表为空或格式有误。');
  const ids = new Set<string>();
  const templates = config.templates.map(t => {
    if (!t || typeof t.id !== 'string' || !t.id.trim() || ids.has(t.id) ||
      typeof t.name !== 'string' || !t.name.trim() || typeof t.body !== 'string' || !t.body.trim())
      throw Error('每个整理模板需要唯一编号、名称和正文。');
    ids.add(t.id);
    return {id:t.id, name:t.name.trim(), body:t.body.trim()};
  });
  if (!config.activeId || !ids.has(config.activeId)) throw Error('启用的整理模板不存在。');
  return {activeId:config.activeId, templates};
}
export function workspaceTemplates(row: Entity | null): OrganizeTemplates {
  if (!row || row.deletedAt) return defaultOrganizeTemplates();
  if (row.kind !== 'workstation' || row.data.collection !== templateCollection) throw Error('工作空间整理模板配置类型有误。');
  return validateTemplates(row.data.value);
}
export function importLegacyTemplates(raw: unknown, current: OrganizeTemplates): OrganizeTemplates {
  const llm = (raw as {llm?:{templates?: unknown; active_template_id?: string}} | null)?.llm;
  const incoming = validateTemplates({templates:llm?.templates, activeId:llm?.active_template_id || 'classroom'});
  const merged = current.templates.map(t => ({...t}));
  let activeId = current.activeId;
  for (const template of incoming.templates) {
    const index = merged.findIndex(t => t.id === template.id);
    const original = defaults.templates.find(t => t.id === template.id);
    let id = template.id;
    if (index < 0) merged.push(template);
    else if (original && merged[index].body === original.body && merged[index].name === original.name) merged[index] = template;
    else if (merged[index].name !== template.name || merged[index].body !== template.body) {
      let n = 1;
      id = template.id + '-legacy-' + n;
      while (merged.some(t => t.id === id && (t.name !== template.name || t.body !== template.body))) {
        id = template.id + '-legacy-' + ++n;
      }
      if (!merged.some(t => t.id === id)) merged.push({...template, id});
    }
    if (template.id === incoming.activeId) activeId = id;
  }
  return validateTemplates({templates: merged, activeId});
}
export function removeOrganizeTemplate(config: OrganizeTemplates, id: string): OrganizeTemplates {
  if (isBuiltinTemplate(id)) throw Error('内置模板需要保留。');
  const templates = config.templates.filter(t => t.id !== id);
  if (!templates.length) return defaultOrganizeTemplates();
  const fallback = templates.find(t => t.id === defaults.activeId) ?? templates.find(t => isBuiltinTemplate(t.id)) ?? templates[0];
  return validateTemplates({templates, activeId:config.activeId === id ? fallback.id : config.activeId});
}
export function templateWrite(config: OrganizeTemplates, existing: Entity | null) {
  const expectedRevision = existing?.revision || 0;
  const put = {method:'entity.put' as const, params:{
    id:templateEntityId, kind:'workstation', expectedRevision:expectedRevision + (existing?.deletedAt ? 1 : 0),
    data:{namespace:'teacher-workbench-v3',collection:templateCollection,key:'templates',value:validateTemplates(config)},
  }};
  return existing?.deletedAt ? {method:'entity.batch' as const,params:{operations:[
    {method:'entity.restore',params:{id:existing.id,expectedRevision}}, put,
  ]}} : put;
}
