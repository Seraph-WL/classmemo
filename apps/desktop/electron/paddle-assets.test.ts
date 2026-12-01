import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installPaddleAssets, paddleDirectory, paddleInstalled, readPaddleAsset } from './paddle-assets';

describe('on-demand OCR assets', () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'classmemo-ocr-assets-'));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('cleans incomplete downloads after trying both pinned package sources', async () => {
    const urls: string[] = [];
    const fetchFixture: typeof fetch = async (url) => {
      urls.push(String(url));
      return new Response('partial package');
    };
    await expect(installPaddleAssets(root, fetchFixture, () => {})).rejects.toThrow('校验失败');
    expect(urls.length).toBe(2);
    expect(await paddleInstalled(root)).toBe(false);
    expect(await readdir(root)).toEqual([]);
  });

  it('switches a silent first mirror after six seconds and allows slow transfers on the final source', async () => {
    vi.useFakeTimers();
    try {
      let firstReady!: () => void;
      const first = new Promise<void>((r) => {
        firstReady = r;
      });
      let completedBytes!: () => void;
      const transferred = new Promise<void>((r) => {
        completedBytes = r;
      });
      const signals: AbortSignal[] = [];
      let fallbackStream!: ReadableStreamDefaultController<Uint8Array>;
      const fetchFixture: typeof fetch = async (_url, options) => {
        const signal = options!.signal!;
        signals.push(signal);
        return new Response(
          new ReadableStream<Uint8Array>({
            start(stream) {
              signal.addEventListener('abort', () => stream.error(signal.reason), { once: true });
              if (signals.length === 1) firstReady();
              else fallbackStream = stream;
            },
          }),
        );
      };
      const result = installPaddleAssets(root, fetchFixture, (n) => {
        if (n > 0) completedBytes();
      }).catch((error: Error) => error.message);
      await first;
      await vi.advanceTimersByTimeAsync(5999);
      expect(signals).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(signals).toHaveLength(2);
      expect(signals[0].aborted).toBe(true);
      await vi.advanceTimersByTimeAsync(40_000);
      expect(signals[1].aborted).toBe(false);
      fallbackStream.enqueue(new Uint8Array([1]));
      await transferred;
      await vi.advanceTimersByTimeAsync(44_999);
      expect(signals[1].aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await result).toContain('下载中断');
      expect(signals).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('preserves existing files when the replacement download fails', async () => {
    const directory = paddleDirectory(root);
    await mkdir(directory);
    const oldAsset = join(directory, 'worker.js');
    await writeFile(oldAsset, 'incomplete');
    await expect(
      installPaddleAssets(
        root,
        async () => new Response('', { status: 503 }),
        () => {},
      ),
    ).rejects.toThrow('HTTP 503');
    expect(await readFile(oldAsset, 'utf8')).toBe('incomplete');
    expect(await readPaddleAsset(root, '../worker.js')).toBeUndefined();
    await expect(readPaddleAsset(root, 'worker.js')).rejects.toThrow('校验失败');
  });
});
