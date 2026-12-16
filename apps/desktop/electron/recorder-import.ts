import { randomUUID } from 'node:crypto';
import { basename, extname } from 'node:path';
import type { RecordingImportContext, RecordingImportResult, RecordingImportRow } from '@classmemo/shared';
import type { WorkerClient } from './worker-client';

export const recordingExtensions = ['wav', 'mp3', 'm4a', 'aac', 'ogg', 'flac', 'webm', 'mp4', 'opus'];

export const photoExtensions = ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif'];

function importError(error: unknown, photo: boolean) {
  const message = error instanceof Error ? error.message : String(error);
  if (/exceeds 256 MiB/i.test(message)) return photo ? '照片超过 256 MiB，请缩小后再导入。' : '超过单个附件的 256 MiB 上限，可分段后导入。';
  if (/cannot read|no such file|not found|os error 2\b/i.test(message)) return photo ? '无法读取文件，请确认原图已完整复制到电脑。' : '无法读取文件，请检查录音笔是否仍连接。';
  if (/referenced .* unavailable|referenced .* does not exist/i.test(message)) return '原关联的班级或学生已移除，请返回课堂记录重新导入。';
  return message;
}

export function createRecordFileImporter(worker: Pick<WorkerClient, 'request'>, select: () => Promise<string[]>, kind: 'photo' | 'audio') {
  const photo = kind === 'photo';
  const label = photo ? '照片' : '录音';
  const extensions = photo ? photoExtensions : recordingExtensions;
  let retry: { token: string; paths: string[]; context: RecordingImportContext } | undefined;
  let busy = false;
  return async function importFiles(context: RecordingImportContext = {}, retryToken?: string, sourceWindow?: number): Promise<RecordingImportResult> {
    if (busy) throw Error('上一批' + label + '仍在保存。');
    busy = true;
    try {
      let paths: string[];
      if (retryToken) {
        if (!retry || retry.token !== retryToken) throw Error('上次的文件选择已结束，请重新选择' + label + '。');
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
          if (!extensions.includes(extname(path).toLowerCase().slice(1))) throw Error(photo ? '请将照片导出为 JPG 或 PNG 后再导入。' : '此文件的格式不支持，请选择音频文件。');
          rows.push(await worker.request<RecordingImportRow>(photo ? 'internal.importPhoto' : 'internal.importRecording', { path, ...scope }, 300_000, sourceWindow));
        } catch (error) {
          rows.push({name:basename(path), state:'failed', error:importError(error, photo)});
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
