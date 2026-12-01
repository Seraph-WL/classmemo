// @vitest-environment node
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { recognizeDocument } from './documents';
import type { ParsedDocument } from './document-worker';
import type { WorkerClient } from './worker-client';

const mocks = vi.hoisted(() => ({
  document: { result: {} as ParsedDocument },
  recognize: vi.fn<(path: string) => Promise<string>>(),
  manage: vi.fn<() => Promise<{ installed: boolean }>>(),
}));
vi.mock('./paddle-ocr', () => ({ recognizePaddleImage: mocks.recognize, managePaddleOcr: mocks.manage }));
vi.mock('node:worker_threads', () => ({
  Worker: class extends EventEmitter {
    constructor() { super(); queueMicrotask(() => this.emit('message', { result: mocks.document.result })); }
    terminate() { return Promise.resolve(0); }
  },
}));

const path = fileURLToPath(import.meta.url);
function localFile(name: string, mimeType: string) {
  const request = vi.fn(async (method: string) => {
    if (method === 'attachments.list') return [{ id: 'original', name, mimeType }];
    if (method === 'internal.attachmentPath') return path;
    throw Error('Unexpected RPC: ' + method);
  });
  return recognizeDocument({ request } as unknown as WorkerClient, { recognitionMode: 'local', attachmentId: 'original' });
}

describe('local question recognition', () => {
  beforeEach(() => {
    mocks.recognize.mockReset();
    mocks.manage.mockReset().mockResolvedValue({ installed: true });
    mocks.document.result = { warnings: [] };
  });

  it('keeps instructions, options, decimals, subparts and unnumbered text without contacting a provider', async () => {
    const worker = { request: vi.fn() };
    const text = '说明：请作答。\r\n１．请选择\r\nA. Yes\r\n（1）理由\r\n第2题：求值\r\n3.14 × 2';
    const result = await recognizeDocument(worker as unknown as WorkerClient, { recognitionMode: 'local', text });
    expect(result).toMatchObject({ questions: [
      { stem: '说明：请作答。\n１．请选择\nA. Yes\n（1）理由', answer: '', reviewed: false },
      { stem: '第2题：求值\n3.14 × 2', answer: '', reviewed: false },
    ] });
    expect(worker.request).not.toHaveBeenCalled();
    expect(mocks.manage).not.toHaveBeenCalled();
  });

  it('requires the pack only for images and scanned PDFs', async () => {
    mocks.manage.mockResolvedValue({ installed: false });
    mocks.document.result = { pages: [{ number: 1, text: '未编号题目' }], warnings: [] };
    await expect(localFile('试卷.pdf', 'application/pdf')).resolves.toMatchObject({
      questions: [{ stem: '未编号题目', attachmentIds: ['original'] }],
    });
    expect(mocks.manage).not.toHaveBeenCalled();
    mocks.document.result.pages!.push({ imagePath: 'page2', number: 2 });
    await expect(localFile('试卷.pdf', 'application/pdf')).resolves.toEqual({ questions: [], requiresOcrPack: true });
    await expect(localFile('试题照片.png', 'image/png')).resolves.toEqual({ questions: [], requiresOcrPack: true });
    expect(mocks.recognize).not.toHaveBeenCalled();
  });

  it('keeps mixed PDF pages in order, including questions continuing across pages', async () => {
    mocks.document.result = { pages: [
      { number: 1, text: '1. 第一题' }, { number: 2, imagePath: 'page2' }, { number: 3, text: '2. 第二题' },
    ], warnings: [] };
    mocks.recognize.mockResolvedValue('续页内容');
    await expect(localFile('试卷.pdf', 'application/pdf')).resolves.toMatchObject({ questions: [
      { stem: '1. 第一题\n续页内容', attachmentIds: ['original'] }, { stem: '2. 第二题', attachmentIds: ['original'] },
    ] });
    expect(mocks.recognize).toHaveBeenCalledExactlyOnceWith('page2');
    mocks.recognize.mockRejectedValueOnce(new Error('读取失败'));
    await expect(localFile('试卷.pdf', 'application/pdf')).rejects.toThrow('第 2 页识别失败');
    mocks.recognize.mockResolvedValueOnce('');
    await expect(localFile('试卷.pdf', 'application/pdf')).rejects.toThrow('第 2 页识别失败');
  });

  it('reads from the native attachment path and preserves the original photo on its draft', async () => {
    mocks.recognize.mockResolvedValue('请朗读这句话。');
    await expect(localFile('练习照片.jpg', 'image/jpeg')).resolves.toMatchObject({ questions: [
      { stem: '请朗读这句话。', answer: '', attachmentIds: ['original'] },
    ] });
    expect(mocks.recognize).toHaveBeenCalledExactlyOnceWith(path);
    await expect(localFile('文稿.zip', 'application/zip')).rejects.toThrow('请选择');
  });
});
