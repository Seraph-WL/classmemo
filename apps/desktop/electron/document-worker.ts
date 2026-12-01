import { parentPort, workerData } from 'node:worker_threads';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

interface Input { path: string; extension: string; temporary: string; previewPage?: number; preferPageText?: boolean; reading?: boolean; }
type Page = { number: number; imagePath: string } | { number: number; text: string };
export interface ParsedDocument { text?: string; pages?: Page[]; warnings: string[]; preview?: { page: number; total: number; image: string }; }

async function parse({ path, extension, temporary, previewPage, preferPageText, reading }: Input): Promise<ParsedDocument> {
  if (extension !== '.pdf') {
    let text: string;
    const warnings: string[] = [];
    if (extension === '.docx') {
      const mammoth = await import('mammoth');
      const result = await mammoth.extractRawText({ path });
      text = result.value;
      warnings.push('Word 文档按文字提取；嵌入图片与复杂公式请转换为 PDF 后识别，并对照原文校对。');
    } else if (reading) {
      const bytes = await readFile(path);
      const bom = bytes.subarray(0, 2).toString('hex');
      const encoding = bom === 'fffe' ? 'utf-16le' : bom === 'feff' ? 'utf-16be' : 'utf-8';
      try { text = new TextDecoder(encoding, { fatal: true }).decode(bytes); }
      catch { text = new TextDecoder('gb18030').decode(bytes); }
    } else text = await readFile(path, 'utf8');
    if (reading) {
      if (!text.trim()) throw Error('原件没有文字可预览。可另存原件，或转换为 PDF 后加入。');
      if (text.length > 2_000_000) throw Error('原件文字过长，可另存原件，或分篇后加入。');
      return { text, warnings: [] };
    }
    if (!text.trim()) throw new Error('没有可提取的文字，请将题目转换为 PDF 或图片后识别。');
    if (text.length > 180_000) throw new Error('单次识别最多 18 万字符，请拆分文档。原始文件已保存，未截断识别。');
    return { text, warnings };
  }
  const canvas = await import('@napi-rs/canvas');
  Object.assign(globalThis, { DOMMatrix: canvas.DOMMatrix, ImageData: canvas.ImageData, Path2D: canvas.Path2D });
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(await readFile(path)), useSystemFonts: true, stopAtErrors: true }).promise;
  try {
    if (previewPage && previewPage > pdf.numPages) throw new Error('页码超出原件范围。');
    if (!previewPage && pdf.numPages > 30) throw new Error('单次识别最多 30 页，请拆分 PDF。原始文件已保存。');
    const pages: Page[] = [];
    const imageOperations = new Set<number>([pdfjs.OPS.paintImageXObject, pdfjs.OPS.paintInlineImageXObject,
      pdfjs.OPS.paintImageMaskXObject, pdfjs.OPS.paintImageXObjectRepeat, pdfjs.OPS.paintImageMaskXObjectRepeat,
      pdfjs.OPS.paintInlineImageXObjectGroup, pdfjs.OPS.paintImageMaskXObjectGroup]);
    for (let number = previewPage || 1; number <= (previewPage || pdf.numPages); number++) {
      const page = await pdf.getPage(number);
      if (preferPageText && !previewPage) {
        const words = await page.getTextContent();
        const text = words.items.flatMap(item => 'str' in item ? [item.str, item.hasEOL ? '\n' : ''] : []).join('');
        // Rasterize mixed/scanned pages so a text header can't hide an image of an exercise.
        if (text.trim() && !/[\uFFFD\uE000-\uF8FF]/u.test(text) &&
            !(await page.getOperatorList()).fnArray.some(op => imageOperations.has(op))) {
          pages.push({ number, text });
          page.cleanup();
          continue;
        }
      }
      const original = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(2, 2200 / Math.max(original.width, original.height)) });
      const surface = canvas.createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
      const context = surface.getContext('2d');
      await page.render({ canvasContext: context as unknown as CanvasRenderingContext2D, canvas: surface as unknown as HTMLCanvasElement, viewport }).promise;
      if (previewPage) {
        const image = 'data:image/jpeg;base64,' + (await surface.encode('jpeg', 85)).toString('base64');
        return { warnings: [], preview: { page: number, total: pdf.numPages, image } };
      }
      // pdf.js renders on an opaque white background. A completely blank page
      // should not force a download or turn a successful full-document import into a retry.
      if (preferPageText && context.getImageData(0, 0, surface.width, surface.height).data.every(byte => byte === 255)) {
        pages.push({ number, text: '' });
      } else {
        const imagePath = join(temporary, `page-${number}.png`);
        await writeFile(imagePath, await surface.encode('png'));
        pages.push({ imagePath, number });
      }
      page.cleanup();
      surface.width = 1; surface.height = 1;
    }
    return { pages, warnings: [] };
  } finally { await pdf.destroy(); }
}

void parse(workerData as Input).then(
  value => parentPort?.postMessage({ result: value }),
  error => parentPort?.postMessage({ error: error instanceof Error ? error.message : '无法解析文档。' }),
);
