import type { RecordData } from './domain';

export const emptyRecordListTitle = {
  all: '还没有课堂记录', draft: '还没有草稿', pending: '目前没有待确认的记录', confirmed: '还没有已归档记录',
};

export function recordStatusLabel(record: RecordData) {
  if (record.status === 'confirmed') return '已归档';
  const observations = record.observationDraft?.observations;
  if (record.status === 'pending' || (Array.isArray(observations) && observations.length > 0)) return '待确认';
  return '草稿';
}
