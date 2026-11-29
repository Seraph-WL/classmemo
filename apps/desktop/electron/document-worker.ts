import { parentPort, workerData } from 'node:worker_threads';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

interface Input { path: string; extension: string; temporary: string; }
interface Page { imagePath: string; number: number; }
export interface ParsedDocument { text?: string; pages?: Page[]; warnings: string[]; }

async function parse({ path, extension, temporary }: Input): Promise<ParsedDocument> {
  if (extension !== '.pdf') {
    let text: string;
    const warnings: string[] = [];
    if (extension === '.docx') {
      const mammoth = await import('mammoth');
      const result = await mammoth.extractRawText({ path });
      text = result.value;
      warnings.push('Word 文档按文字提取；嵌入图片与复杂公式请转换为 PDF 后识别，并对照原文校对。');
    } else text = await readFile(path, 'utf8');
    if (!text.trim()) throw new Error('没有可提取的文字，请将题目转换为 PDF 或图片后识别。');
    if (text.length > 180_000) throw new Error('单次识别最多 18 万字符，请拆分文档。原始文件已保存，未截断识别。');
    return { text, warnings };
  }
  const canvas = await import('@napi-rs/canvas');
  Object.assign(globalThis, { DOMMatrix: canvas.DOMMatrix, ImageData: canvas.ImageData, Path2D: canvas.Path2D });
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(await readFile(path)), useSystemFonts: true, stopAtErrors: true }).promise;
  try {
    if (pdf.numPages > 30) throw new Error('单次识别最多 30 页，请拆分 PDF。原始文件已保存。');
    const pages: Page[] = [];
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number);
      const original = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(2, 2200 / Math.max(original.width, original.height)) });
      const surface = canvas.createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
      await page.render({ canvasContext: surface.getContext('2d') as unknown as CanvasRenderingContext2D, canvas: surface as unknown as HTMLCanvasElement, viewport }).promise;
      const imagePath = join(temporary, `page-${number}.png`);
      await writeFile(imagePath, await surface.encode('png'));
      pages.push({ imagePath, number });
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
