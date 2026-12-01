import { randomUUID } from 'node:crypto';
import { basename, extname } from 'node:path';
import type { RecordingImportContext, RecordingImportResult, RecordingImportRow } from '@classmemo/shared';
import type { WorkerClient } from './worker-client';

export const recordingExtensions = ['wav', 'mp3', 'm4a', 'aac', 'ogg', 'flac', 'webm', 'mp4', 'opus'];

function recordingError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  if (/exceeds 256 MiB/i.test(message)) return '超过单个附件的 256 MiB 上限，可分段后导入。';
  if (/cannot read|no such file|not found|os error 2\b/i.test(message)) return '无法读取文件，请检查录音笔是否仍连接。';
  if (/referenced .* unavailable|referenced .* does not exist/i.test(message)) return '原关联的班级或学生已移除，请返回课堂记录重新导入。';
  return message;
}

export function createRecorderImporter(worker: Pick<WorkerClient, 'request'>, select: () => Promise<string[]>) {
  let retry: { token: string; paths: string[]; context: RecordingImportContext } | undefined;
  let busy = false;
  return async function importRecordings(context: RecordingImportContext = {}, retryToken?: string): Promise<RecordingImportResult> {
    if (busy) throw Error('上一批录音仍在保存。');
    busy = true;
    try {
      let paths: string[];
      if (retryToken) {
        if (!retry || retry.token !== retryToken) throw Error('上次的文件选择已结束，请重新选择录音。');
        paths = retry.paths;
        context = retry.context;
      } else {
        paths = await select();
        if (!paths.length) return { rows: [] };
      }
      // The renderer only receives filenames and an opaque retry token; local paths stay here.
      const scope = { classId: context.classId, studentId: context.studentId };
      const rows: RecordingImportRow[] = [], failed: string[] = [];
      for (const path of paths) {
        try {
          if (!recordingExtensions.includes(extname(path).toLowerCase().slice(1))) throw Error('此文件的格式不支持，请选择音频文件。');
          rows.push(await worker.request<RecordingImportRow>('internal.importRecording', { path, ...scope }, 300_000));
        } catch (error) {
          rows.push({name:basename(path), state:'failed', error:recordingError(error)});
          failed.push(path);
        }
      }
      retry = failed.length ? { token: randomUUID(), paths: failed, context: scope } : undefined;
      return { rows, retryToken: retry?.token };
    } finally {
      busy = false;
    }
  };
}
