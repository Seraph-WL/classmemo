import { stat, mkdtemp, rm } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { tmpdir } from 'node:os';
import { Worker } from 'node:worker_threads';
import type { Attachment, QuestionData } from '@classmemo/shared';
import type { WorkerClient } from './worker-client';
import type { ParsedDocument } from './document-worker';
import { sharePending } from './resource-flight';
import { localQuestionDrafts } from './local-question-drafts';
import { isAttachmentId } from './security';

let activeParsers = 0;
function parseDocument(path: string, extension: string, temporary: string, options: { previewPage?: number; preferPageText?: boolean; reading?: boolean } = {}): Promise<ParsedDocument> {
  return new Promise((resolve, reject) => {
    const thread = new Worker(join(__dirname, 'document-worker.cjs'), { workerData: { path, extension, temporary, ...options }, resourceLimits: { maxOldGenerationSizeMb: 512 } });
    let settled = false;
    const finish = async (error?: Error, result?: ParsedDocument) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      try { await thread.terminate(); } catch (terminationError) {
        if (!error) error = terminationError instanceof Error ? terminationError : new Error('文档解析线程无法正常结束。');
      }
      if (error) reject(error); else resolve(result!);
    };
    const timer = setTimeout(() => finish(new Error('文档解析超时，请拆分后导入。原始文件已保留。')), 120_000);
    thread.once('message', (message: { error?: string; result?: ParsedDocument }) => message.error ? finish(new Error(message.error)) : message.result ? finish(undefined, message.result) : finish(new Error('文档解析响应无效。')));
    thread.once('error', error => finish(error));
    thread.once('exit', code => { if (!settled) finish(new Error(`文档解析进程意外结束（${code}）。原始文件已保留。`)); });
  });
}

type PagePreview = NonNullable<ParsedDocument['preview']>;
export async function readCornerDocument(worker: WorkerClient, id: unknown): Promise<string> {
  if (typeof id !== 'string' || !isAttachmentId(id)) throw Error('资料编号无效。');
  const [file] = await worker.request<Attachment[]>('attachments.list', { ids: [id] });
  const extension = extname(file?.name || '').toLowerCase();
  if (!file || !['.txt', '.md', '.docx'].includes(extension)) throw Error('未找到可阅读的文字原件。');
  if (file.size > (extension === '.docx' ? 60 : 8) * 1024 * 1024) throw Error('文字原件太大，可另存原件，或分篇后加入。');
  const path = await worker.request<string>('internal.attachmentPath', { id });
  if (activeParsers >= 2) throw Error('文档正在处理中，请稍后重试。');
  activeParsers++;
  try {
    const parsed = await parseDocument(path, extension, '', { reading: true });
    return parsed.text!;
  } finally { activeParsers--; }
}
const previews = new WeakMap<WorkerClient, Map<string, Promise<PagePreview>>>();
export async function previewResourcePdf(worker: WorkerClient, id: unknown, page: unknown) {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(id) || typeof page !== 'number' || !Number.isSafeInteger(page) || page < 1) throw new Error('文档页码或编号无效。');
  let pending = previews.get(worker);
  if (!pending) {
    pending = new Map();
    previews.set(worker, pending);
  }
  const key = id + '/' + page;
  return sharePending(pending, key, () => renderResourcePage(worker, id, page));
}

async function renderResourcePage(worker: WorkerClient, id: string, page: number): Promise<PagePreview> {
  const [file] = await worker.request<Attachment[]>('attachments.list', { ids: [id] });
  if (file?.mimeType !== 'application/pdf') throw new Error('本机未找到 PDF 原件。');
  const path = await worker.request<string>('internal.attachmentPath', { id });
  if (activeParsers >= 2) throw new Error('文档正在处理中，请稍后重试。');
  activeParsers++;
  try {
    const result = await parseDocument(path, '.pdf', '', { previewPage: page });
    if (!result.preview) throw new Error('此页预览失败。');
    return result.preview;
  } finally { activeParsers--; }
}

// Original names come from trusted attachment metadata; storage paths are hashes.
// PDF rasterization and DOCX decompression never run on Electron's UI/main thread.
export async function recognizeDocument(worker: WorkerClient, params: Record<string, unknown>): Promise<unknown> {
  const local = params.recognitionMode === 'local';
  if (typeof params.attachmentId !== 'string') {
    if (local) return { questions: localQuestionDrafts(typeof params.text === 'string' ? params.text : ''), warnings: [] };
    return worker.request('questions.recognize', params);
  }
  const attachments = await worker.request<Attachment[]>('attachments.list', { ids: [params.attachmentId] });
  const attachment = attachments[0];
  if (!attachment || attachment.id !== params.attachmentId) throw new Error('原始附件不存在。');
  const extension = extname(attachment.name).toLowerCase();
  const documentFormat = ['.pdf', '.docx', '.txt', '.md'].includes(extension);
  if (!documentFormat) {
    if (!local) return worker.request('questions.recognize', params);
    if (!/^image\/(png|jpeg|webp|bmp|gif)$/.test(attachment.mimeType)) throw Error('请选择 PNG、JPEG、WebP、BMP、GIF、PDF、DOCX、TXT 或 Markdown 文件。');
  }
  const path = await worker.request<string>('internal.attachmentPath', { id: params.attachmentId });
  if ((await stat(path)).size > 60 * 1024 * 1024) throw new Error('文档超过 60 MB，请拆分后导入。');
  if (activeParsers >= 2) throw new Error('已有两份文档正在处理，请稍后重试。');
  activeParsers++;
  let temporary: string | undefined;
  try {
    if (!documentFormat) {
      const { recognizePaddleImage, managePaddleOcr } = await import('./paddle-ocr');
      if (!(await managePaddleOcr('status')).installed) return { questions: [], requiresOcrPack: true };
      return { questions: localQuestionDrafts(await recognizePaddleImage(path), attachment.id), warnings: [] };
    }
    temporary = await mkdtemp(join(tmpdir(), 'classmemo-document-'));
    const document = await parseDocument(path, extension, temporary, { preferPageText: local });
    if (local) {
      const pages = document.text ? [document.text] : [];
      const needsOcr = document.pages?.some(page => 'imagePath' in page);
      const paddle = needsOcr ? await import('./paddle-ocr') : undefined;
      if (paddle && !(await paddle.managePaddleOcr('status')).installed) {
        return { questions: [], requiresOcrPack: true };
      }
      for (const page of document.pages || []) {
        if ('text' in page) { pages.push(page.text); continue; }
        try {
          const text = await paddle!.recognizePaddleImage(page.imagePath);
          if (!text.trim()) throw Error('没有读到文字。');
          pages.push(text);
        } catch (error) {
          // The inbox retries by original attachment. A partial success would mark the whole PDF complete.
          throw Error(`第 ${page.number} 页识别失败。${error instanceof Error ? error.message : '请重试。'} 原始 PDF 已保留。`);
        }
      }
      return { questions: localQuestionDrafts(pages.join('\n'), attachment.id), warnings: document.warnings };
    }
    const questions: QuestionData[] = [];
    if (document.text) {
      const result = await worker.request<{ questions: QuestionData[] }>('questions.recognize', { ...params, attachmentId: undefined, text: document.text });
      questions.push(...result.questions);
    }
    for (const page of document.pages || []) {
      try {
        if (!('imagePath' in page)) throw Error('缺少页面图像，请重新导入原件。');
        const pageAttachment = await worker.request<Attachment>('attachments.import', { path: page.imagePath });
        const result = await worker.request<{ questions: QuestionData[] }>('questions.recognize', { ...params, attachmentId: pageAttachment.id });
        questions.push(...result.questions);
      } catch (error) {
        if (!questions.length) throw error;
        document.warnings.push(`第 ${page.number} 页处理失败，已保留前面识别的 ${questions.length} 道草稿。请重新识别第 ${page.number} 页及后续页面；原始 PDF 完整保留。${error instanceof Error ? error.message : ''}`);
        break;
      }
    }
    return { questions: questions.map(question => ({ ...question, attachmentIds: [...new Set([...(question.attachmentIds || []), attachment.id])] })), warnings: document.warnings };
  } finally {
    activeParsers--;
    if (temporary) await rm(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {
      console.warn('文档临时目录清理未完成，将由系统临时文件清理处理。');
    });
  }
}
