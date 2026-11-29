export const MAX_IMAGE_BYTES = 16 * 1024 * 1024;
const MAX_PRINT_BYTES = 16 * 1024 * 1024;

export function decodeImageDataUrl(input: unknown): { bytes: Buffer; mime: string; extension: string } {
  if (typeof input !== 'string') throw new Error('图片格式无效。');
  if (input.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 64) throw new Error('图片过大，请压缩到 16 MiB 以内。');
  const match = /^data:(image\/(?:png|jpeg|webp|bmp|gif));base64,([A-Za-z0-9+/]+={0,2})$/.exec(input);
  if (!match || match[2].length % 4 !== 0) throw new Error('仅支持 PNG、JPEG、WebP、BMP 和 GIF 的内嵌图片。');
  const bytes = Buffer.from(match[2], 'base64');
  if (bytes.length > MAX_IMAGE_BYTES) throw new Error('图片过大，请压缩到 16 MiB 以内。');
  if (bytes.toString('base64') !== match[2]) throw new Error('图片编码无效。');
  const signatures: Record<string, boolean> = {
    'image/png': bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
    'image/jpeg': bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255,
    'image/webp': bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP',
    'image/bmp': bytes.length >= 14 && bytes.toString('ascii', 0, 2) === 'BM',
    'image/gif': ['GIF87a', 'GIF89a'].includes(bytes.toString('ascii', 0, 6)),
  };
  if (!signatures[match[1]]) throw new Error('图片内容与文件类型不一致。');
  return { bytes, mime: match[1], extension: match[1] === 'image/jpeg' ? 'jpg' : match[1].slice(6) };
}

/** CSP is the enforcement boundary; imported HTML is never given a preload or Node access. */
export function guardedPrintDocument(input: unknown): { html: string; filename: string; format: 'pdf' | 'print' } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('打印参数无效。');
  const value = input as Record<string, unknown>;
  if (typeof value.html !== 'string' || !value.html.trim()) throw new Error('打印内容为空。');
  if (Buffer.byteLength(value.html, 'utf8') > MAX_PRINT_BYTES) throw new Error('打印内容过大，请分批导出。');
  if (value.format !== undefined && value.format !== 'pdf' && value.format !== 'print') throw new Error('打印格式无效。');
  if (value.title !== undefined && (typeof value.title !== 'string' || value.title.length > 300)) throw new Error('打印标题无效。');
  const title = (typeof value.title === 'string' ? value.title : '教师工作台').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim() || '教师工作台';
  const policy = "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data: classmemo:; font-src data:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
  // Put this before any supplied tags so even malformed/imported HTML cannot
  // execute an earlier script or start a remote resource request first.
  const html = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}">${value.html.replace(/^\s*<!doctype[^>]*>/i, '')}`;
  return { html, filename: `${title.replace(/\.pdf$/i, '')}.pdf`, format: value.format === 'print' ? 'print' : 'pdf' };
}
