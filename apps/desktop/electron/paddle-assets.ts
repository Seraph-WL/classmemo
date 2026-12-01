import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gunzip } from 'node:zlib';
import { promisify } from 'node:util';

const bos = 'https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0/';
const ort = 'onnxruntime-web@1.24.3/dist/';
const distFiles = (file: string) => [
  'https://registry.npmmirror.com/onnxruntime-web/1.24.3/files/dist/' + file,
  'https://unpkg.com/' + ort + file,
];
const moduleFile = 'ort-wasm-simd-threaded.jsep.mjs';
const wasmFile = 'ort-wasm-simd-threaded.jsep.wasm';
const sdkPackage = '@paddleocr/paddleocr-js/-/paddleocr-js-0.4.2.tgz';
type Asset = {
  file: string;
  bytes: number;
  sha: string;
  urls: string[];
  downloadBytes?: number;
  downloadSha?: string;
};
const assets: Asset[] = [
  {
    file: 'worker.js',
    bytes: 11341486,
    sha: '477db3f009c118823a5f9ebe15f1e96c1c464165715ba28a9884290f61addf52',
    downloadBytes: 7346941,
    downloadSha: '3b9ae2ce7214b17cb5a4c5dfd3b6c168a51c0ed442642126e71016ea9be9d114',
    urls: ['https://registry.npmmirror.com/' + sdkPackage, 'https://registry.npmjs.org/' + sdkPackage],
  },
  {
    file: moduleFile,
    bytes: 46595,
    sha: '9a99acd12acc495184c9ea4d458ac9424f8180aacfbc7b8371ed64f9351e4a81',
    urls: distFiles(moduleFile),
  },
  {
    file: wasmFile,
    bytes: 25014754,
    sha: '2e0a3d0e3f6b7c13ecfaba38c13691fd19c9ed470e72f9d7d8416ca59ab6dbcd',
    urls: distFiles(wasmFile),
  },
  {
    file: 'det.tar',
    bytes: 4843520,
    sha: '781056046c9ed77a15c94681605db6a0f62317c2e9cce6931c71da2478d4bc30',
    urls: [bos + 'PP-OCRv5_mobile_det_onnx_infer.tar'],
  },
  {
    file: 'rec.tar',
    bytes: 16701440,
    sha: 'f7e792bc836f36e7ef895ad47c426d75b0b75b1650caa6d63fe9418441ffba8c',
    urls: [bos + 'PP-OCRv5_mobile_rec_onnx_infer.tar'],
  },
];
export const paddleSize = assets.reduce((n, a) => n + (a.downloadBytes ?? a.bytes), 0);
const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex');
export const paddleDirectory = (root: string) => join(root, 'paddleocr-js-0.4.2-ppocrv5-1');

export async function paddleInstalled(root: string) {
  const sizes = await Promise.all(
    assets.map(
      async (asset) =>
        (await stat(join(paddleDirectory(root), asset.file)).catch(() => null))?.size === asset.bytes,
    ),
  );
  return sizes.every(Boolean);
}

export async function readPaddleAsset(root: string, file: string) {
  const asset = assets.find((a) => a.file === file);
  if (!asset) return undefined;
  const bytes = await readFile(join(paddleDirectory(root), file));
  if (bytes.length !== asset.bytes || sha256(bytes) !== asset.sha)
    throw Error('本机识别包校验失败，请移除后重新下载。');
  return bytes;
}

async function fetchAsset(asset: Asset, fetcher: typeof fetch, progress: (bytes: number) => void) {
  const expected = asset.downloadBytes ?? asset.bytes;
  let failure: unknown;
  for (const [index, url] of asset.urls.entries()) {
    const controller = new AbortController();
    let count = 0;
    const abort = () => controller.abort(Error(count ? '下载中断，长时间未收到数据' : '下载源连接超时'));
    // Try the next mirror promptly when no bytes arrive. Once data flows, allow slower connections.
    let timeout = setTimeout(abort, index < asset.urls.length - 1 ? 6_000 : 45_000);
    try {
      const response = await fetcher(url, {
        signal: controller.signal,
        credentials: 'omit',
        cache: 'no-store',
      });
      if (!response.ok || !response.body) throw Error('HTTP ' + response.status);
      const data = Buffer.alloc(expected);
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        if (!chunk.byteLength) continue;
        if (count + chunk.byteLength > expected) throw Error('文件长度不符');
        data.set(chunk, count);
        count += chunk.byteLength;
        clearTimeout(timeout);
        timeout = setTimeout(abort, 45_000);
        progress(count);
      }
      if (count !== expected || sha256(data) !== (asset.downloadSha ?? asset.sha))
        throw Error('文件完整性校验失败');
      if (!asset.downloadSha) return data;
      // The pinned npm tarball starts with this worker. Never unpack archive paths to disk.
      const tar = await promisify(gunzip)(data, { maxOutputLength: 32 * 1024 * 1024 });
      const name = tar.toString('ascii', 0, 100).split('\0')[0];
      const worker = tar.subarray(512, 512 + asset.bytes);
      if (name !== 'package/dist/assets/worker-entry-C9UNuyOJ.js' || sha256(worker) !== asset.sha)
        throw Error('SDK 工作线程校验失败');
      return worker;
    } catch (error) {
      failure = controller.signal.aborted ? controller.signal.reason : error;
      progress(0);
    } finally {
      clearTimeout(timeout);
      controller.abort();
    }
  }
  throw Error(
    '本地识别包下载失败（' +
      asset.file +
      '）：' +
      (failure instanceof Error ? failure.message : '网络暂时不可用') +
      '。请稍后重试。',
  );
}

export async function installPaddleAssets(
  root: string,
  fetcher: typeof fetch,
  progress: (bytes: number) => void,
) {
  if (await paddleInstalled(root)) return;
  await mkdir(root, { recursive: true });
  const staging = await mkdtemp(join(root, 'paddle-staging-'));
  let saved = 0;
  try {
    for (const asset of assets) {
      const bytes = await fetchAsset(asset, fetcher, (n) => progress(saved + n));
      await writeFile(join(staging, asset.file), bytes, { flag: 'wx' });
      saved += asset.downloadBytes ?? asset.bytes;
    }
    // A partial/corrupt directory can be replaced after the entire new pack is verified.
    await rm(paddleDirectory(root), { recursive: true, force: true });
    await rename(staging, paddleDirectory(root));
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
