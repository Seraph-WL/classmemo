import type { Entity } from './domain';

export const WORKBENCH_NAMESPACE = 'teacher-workbench-v3';
export function workstationMetadata(entity: Entity): Record<string, any> | undefined {
  const metadata = entity.data.upstream as Record<string, any> | undefined;
  return metadata?.namespace === WORKBENCH_NAMESPACE ? metadata : undefined;
}
export function workbenchRawId(entity: Entity): string {
  const m = workstationMetadata(entity);
  return typeof m?.value?.id === 'string' ? m.value.id : typeof m?.key === 'string' ? m.key : entity.id;
}
