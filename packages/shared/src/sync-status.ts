import type { SyncStatus } from './domain';

// A completed run acknowledges the storage space. The peer may still be offline.
export function syncStatusLabel(status?: SyncStatus, compact = false): string {
  if (!status) return compact ? '读取中' : '正在读取同步状态';
  if (!status.enabled) return compact ? '仅存本机' : '仅在本机使用';
  if (status.status === 'syncing') return compact ? '同步中' : '正在与同步空间交换数据';
  if (status.status === 'error') return compact ? '同步待重试' : '同步未完成，本机记录已保留';
  if (status.conflicts) return compact ? `${status.conflicts} 项冲突` : `有 ${status.conflicts} 项冲突待处理`;
  if (status.pending) return `${status.pending} 项待同步`;
  if (!status.lastSyncedAt) return '等待首次同步';
  if (status.config?.syncAttachments === false) return compact ? '仅记录已同步' : '已同步记录，附件同步已关闭';
  return compact ? '已与空间同步' : '本机已与同步空间同步';
}
