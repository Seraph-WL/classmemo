import { DOMParser } from '@xmldom/xmldom';
import PptxGenJS from 'pptxgenjs';
import { loadImage, createCanvas } from '@napi-rs/canvas';
import JSZip from 'jszip';
import katex from 'katex';
import { mml2omml } from 'mathml2omml';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { writeStudentCourseware } from './courseware-html';
import { coursewareEdition, splitMath, validateDeck, type CoursewareFormat, type CoursewareDocument } from '@classmemo/shared';

// Older viewers can show linear notation in the same editable text run.
function linearMath(mathml: string, tex: string) {
  function read(node: Element): string | undefined {
    if (['mi', 'mn', 'mo', 'mtext'].includes(node.localName)) return node.textContent || '';
    const parts = Array.from(node.childNodes)
      .filter((n): n is Element => n.nodeType === 1)
      .map(read);
    if (parts.some((p) => p === undefined)) return;
    const [base, index, exponent] = parts;
    switch (node.localName) {
      case 'math':
      case 'semantics':
      case 'mrow':
      case 'mstyle':
        return parts.join('');
      case 'mspace':
        return ' ';
      case 'mfrac':
        return '(' + base + ')/(' + index + ')';
      case 'msqrt':
        return '√(' + parts.join('') + ')';
      case 'msup':
        return '(' + base + ')^(' + index + ')';
      case 'msub':
        return '(' + base + ')_(' + index + ')';
      case 'msubsup':
        return '(' + base + ')_(' + index + ')^(' + exponent + ')';
      default:
        return undefined;
    }
  }
  return read(new DOMParser().parseFromString(mathml, 'application/xml').documentElement) || tex;
}
const escapeXmlText = (value: string) =>
  value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export async function createCourseware(
  deck: CoursewareDocument,
  readFigure: (id: string) => Promise<string>,
  maxSlides = 100,
  includeTeacherNotes = true,
) {
  validateDeck(deck, maxSlides);
  const presentation = new PptxGenJS();
  presentation.layout = 'LAYOUT_WIDE';
  presentation.title = deck.title;
  presentation.author = 'ClassMemo';
  presentation.theme = { headFontFace: 'Microsoft YaHei', bodyFontFace: 'Microsoft YaHei' };
  const formulas = new Map<string, { office: string; fallback: string }>();
  // A fresh token maps each PowerPoint text run to its editable Office equation.
  const rich = (source: string) =>
    splitMath(source).map((part) => {
      if (!part.math) return { text: part.text };
      const token = randomUUID();
      const html = katex.renderToString(part.text, {
        output: 'mathml',
        throwOnError: true,
        trust: false,
        strict: 'ignore',
        maxExpand: 1000,
      });
      const math = html.match(/<math\b[\s\S]+<\/math>/)?.[0];
      if (!math) throw Error('公式无法导出，请检查 ' + part.text);
      const expression = math.replace(/<annotation\b[^>]*>[\s\S]*?<\/annotation>/g, '');
      formulas.set(token, { office: mml2omml(expression), fallback: linearMath(expression, part.text) });
      return { text: token };
    });
  for (const [index, page] of deck.slides.entries()) {
    const slide = presentation.addSlide();
    slide.background = { color: 'FAFAF8' };
    slide.addText(rich(page.title), {
      x: 0.7,
      y: 0.5,
      w: 12,
      h: 0.85,
      fontSize: 32,
      bold: true,
      color: '242722',
      fit: 'shrink',
    });
    slide.addShape(presentation.ShapeType.line, {
      x: 0.75,
      y: 1.55,
      w: 11.85,
      h: 0,
      line: { color: 'C3D1CC', width: 1.2 },
    });
    const figures = page.figureIds || [];
    const shortCaption = figures.length > 0 && Array.from(page.body).length <= 30 && !page.body.includes('\n');
    const figureTop = shortCaption && page.body ? 2.55 : 1.85;
    const figureLeft = shortCaption ? 0.75 : 8;
    const figureWidth = shortCaption ? 11.8 : 4.4;
    if (page.body) slide.addText(rich(page.body), {
      x: 0.75,
      y: 1.85,
      w: figures.length && !shortCaption ? 7 : 11.8,
      h: shortCaption ? 0.7 : 4.8,
      fontSize: 25,
      color: '303530',
      valign: 'top',
      fit: 'shrink',
      breakLine: false,
    });
    for (const [i, id] of figures.entries()) {
      const data = await readFigure(id);
      const cols = figures.length > (shortCaption ? 1 : 2) ? 2 : 1,
        rows = Math.ceil(figures.length / cols);
      const image = await loadImage(data);
      const canvas = createCanvas(image.width, image.height);
      canvas.getContext('2d').drawImage(image, 0, 0);
      const cellWidth = figureWidth / cols,
        cellHeight = (6.65 - figureTop) / rows;
      const scale = Math.min(cellWidth / image.width, cellHeight / image.height);
      const w = image.width * scale,
        h = image.height * scale;
      slide.addImage({
        // Keep photos compressed while stripping camera metadata from shared slides.
        data: /^data:image\/jpeg;/i.test(data) ? canvas.toDataURL('image/jpeg', 0.92) : canvas.toDataURL('image/png'),
        w,
        h,
        x: figureLeft + (i % cols) * cellWidth + (cellWidth - w) / 2,
        y: figureTop + Math.floor(i / cols) * cellHeight + (cellHeight - h) / 2,
      });
    }
    slide.addText(String(index + 1) + ' / ' + deck.slides.length, {
      x: 11.5,
      y: 6.95,
      w: 1.1,
      h: 0.28,
      align: 'right',
      fontSize: 11,
      color: '617068',
    });
    if (includeTeacherNotes) {
      const answer = page.revealText?.trim();
      const notes = [page.notes, answer && !page.notes.includes(answer) ? '参考答案　' + answer : ''].filter(Boolean).join('\n');
      if (notes) slide.addNotes(notes);
    }
  }
  const content = (await presentation.write({ outputType: 'nodebuffer', compression: true })) as Buffer;
  if (!formulas.size) return content;
  const zip = await JSZip.loadAsync(content);
  for (let i = 1; i <= deck.slides.length; i++) {
    const name = 'ppt/slides/slide' + i + '.xml';
    const source = await zip.file(name)!.async('string');
    // A DrawingML paragraph has just one paragraph properties element, before all runs.
    const xml = source.replace(/<a:p>[\s\S]*?<\/a:p>/g, paragraph => {
      let seen = false;
      return paragraph.replace(/<a:pPr\b[^>]*>[\s\S]*?<\/a:pPr>/g, properties => {
        if (seen) return '';
        seen = true;
        return properties;
      });
    });
    zip.file(
      name,
      xml.replace(/<a:r>(?:(?!<\/a:r>)[\s\S])*?<a:t>([\da-f-]{36})<\/a:t><\/a:r>/g, (run, token: string) => {
        const math = formulas.get(token);
        if (!math) return run;
        const fallback = run.replace(token, () => escapeXmlText(math.fallback));
        return (
          '<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main">' +
          '<mc:Choice Requires="a14"><a14:m>' +
          math.office +
          '</a14:m></mc:Choice>' +
          '<mc:Fallback>' +
          fallback +
          '</mc:Fallback></mc:AlternateContent>'
        );
      }),
    );
  }
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

export async function saveCourseware(
  path: string,
  deck: CoursewareDocument,
  readFigure: (id: string) => Promise<string>,
  format: CoursewareFormat = 'pptx',
  maxSlides = 100,
) {
  // Other native callers can bypass the editor. Reproject at the file boundary.
  validateDeck(deck, maxSlides);
  deck = { title: deck.title, slides: deck.slides.map(page=>coursewareEdition(page,format)) };
  const temporary = path + '.' + randomUUID() + '.tmp';
  try {
    if (format === 'html') {
      await writeStudentCourseware(temporary, deck, readFigure);
    } else if (format === 'pdf') {
      const dir = await mkdtemp(join(tmpdir(), 'classmemo-courseware-'));
      try {
        const html = join(dir, 'slides.html');
        await writeStudentCourseware(html, deck, readFigure);
        const { renderCoursewarePdf } = await import('./courseware-pdf');
        await writeFile(temporary, await renderCoursewarePdf(html), { flag: 'wx', mode: 0o600 });
      } finally { await rm(dir, { recursive: true, force: true }); }
    } else {
      await writeFile(temporary, await createCourseware(deck, readFigure, maxSlides, format === 'pptx'), { flag: 'wx', mode: 0o600 });
    }
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}
