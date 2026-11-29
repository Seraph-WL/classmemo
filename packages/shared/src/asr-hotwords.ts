import defaults from './asr-hotwords-defaults.json';
import type { Entity } from './domain';

export interface HotwordGroup { id: string; name: string; enabled: boolean; words: string[]; }
export const hotwordEntityId = 'asr-hotword-groups-v1';
export const hotwordCollection = '__asrHotwords';
export const splitHotwords = (input: string) => [...new Set(input.split(/[\s,，、;；/]+/).filter(Boolean))];

export function readHotwordGroups(value: unknown): HotwordGroup[] {
  if (!Array.isArray(value)) throw Error('热词配置缺少词组列表。');
  const ids = new Set<string>();
  return value.map(group => {
    if (!group || typeof group.id !== 'string' || !group.id.trim() || ids.has(group.id) ||
      typeof group.name !== 'string' || !group.name.trim() || typeof group.enabled !== 'boolean' ||
      !Array.isArray(group.words) || !group.words.every((w: unknown) => typeof w === 'string'))
      throw Error('热词组格式无效，或包含重复的词组编号。');
    ids.add(group.id);
    return { id: group.id, name: group.name.trim(), enabled: group.enabled, words: [...new Set<string>(group.words.map((w: string) => w.trim()).filter(Boolean))] };
  });
}

export function workspaceHotwords(row: Entity | null): HotwordGroup[] {
  if (!row || row.deletedAt) return readHotwordGroups(defaults);
  if (row.kind !== 'workstation' || row.data.collection !== hotwordCollection)
    throw Error('工作空间热词配置类型有误。');
  return readHotwordGroups(row.data.value);
}

export function activeHotwords(groups: HotwordGroup[], names: string[]): string[] {
  return [...new Set([...names, ...groups.filter(g => g.enabled).flatMap(g => g.words)].map(w => w.trim()).filter(Boolean))];
}
