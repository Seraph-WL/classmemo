// This page lives only in the isolated OCR session. The pinned SDK worker accepts
// the same init/predict messages used by PaddleOCR.js's browser client.
const worker = new Worker('/worker.js', { type: 'module' });
let active;
let nextId = 0;
worker.onmessage = ({ data }) => {
  if (!active || data.kind !== 'worker-transport-response' || data.requestId !== active.id) return;
  if (data.status === 'success') active.resolve(data.payload);
  else active.reject(new Error(data.error?.message || '识别没有完成'));
  active = undefined;
};
worker.onerror = (event) => {
  active?.reject(new Error(event.message));
  active = undefined;
};
function request(type, payload, transfer = []) {
  return new Promise((resolve, reject) => {
    active = { id: ++nextId, resolve, reject };
    worker.postMessage({ kind: 'worker-transport-request', requestId: nextId, type, payload }, transfer);
  });
}

let initialized = false;
window.readPage = async () => {
  if (!initialized) {
    await request('init', {
      options: {
        pipelineConfig: {
          modelSelection: {
            textDetectionModelName: 'PP-OCRv5_mobile_det',
            textRecognitionModelName: 'PP-OCRv5_mobile_rec',
          },
          assets: { det: { url: location.origin + '/det.tar' }, rec: { url: location.origin + '/rec.tar' } },
          textDetectionBatchSize: 1,
          textRecognitionBatchSize: 2,
          pipelineBatchSize: 1,
          runtimeDefaults: {},
          warnings: [],
        },
        ortOptions: { backend: 'wasm', numThreads: 1, proxy: false, wasmPaths: location.origin + '/' },
      },
    });
    initialized = true;
  }
  const response = await fetch('/input', { cache: 'no-store' });
  if (!response.ok) throw Error('图片读取失败');
  const bitmap = await createImageBitmap(await response.blob());
  if (bitmap.width * bitmap.height > 48_000_000) {
    bitmap.close();
    throw Error('图片尺寸过大，请裁切后重试。');
  }
  // Bound the RGBA and WASM working sets for high-resolution camera images.
  let image = bitmap;
  const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
  if (scale < 1) {
    image = await createImageBitmap(bitmap, {
      resizeWidth: Math.max(1, Math.round(bitmap.width * scale)),
      resizeHeight: Math.max(1, Math.round(bitmap.height * scale)),
      resizeQuality: 'high',
    });
    bitmap.close();
  }
  const [result] = await request(
    'predict',
    { sources: [{ kind: 'imageBitmap', imageBitmap: image }], params: {} },
    [image],
  );
  return result.items.map((item) => item.text).join('\n');
};
