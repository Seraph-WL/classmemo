import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { createCanvas } from '@napi-rs/canvas';
import { sanitizeClassroomSnapshot, splitMath } from '@classmemo/shared';
import { createCourseware } from './courseware';
import { exercisePages } from '../src/resources/courseware';

describe('courseware', () => {
  it('embeds a classroom photo as JPEG in the PowerPoint archive', async () => {
    const photo = createCanvas(48, 32).toDataURL('image/jpeg');
    const zip = await JSZip.loadAsync(await createCourseware({
      title: '观察', slides: [{ title: '教室', body: '观察照片。', notes: '', figureIds: ['photo'] }],
    }, async () => photo));
    const media = Object.values(zip.files).find(entry => !entry.dir && entry.name.startsWith('ppt/media/'));
    expect(Array.from((await media!.async('uint8array')).slice(0, 3))).toEqual([255, 216, 255]);
  });
  it('exports a real editable PowerPoint equation and keeps the answer in presenter notes', async () => {
    const [page] = exercisePages(
      {
        type: 'short',
        stem: '化简 $\\frac{x}{2}$。\n并说明理由。',
        answer: '仅教师看',
        explanation: '讲解草稿',
        figureAttachmentIds: [],
      },
      1,
    );
    const zip = await JSZip.loadAsync(
      await createCourseware({ title: '代数课', slides: [page] }, async () => {
        throw Error('unexpected attachment');
      }),
    );
    const slide = await zip.file('ppt/slides/slide1.xml')!.async('string');
    const notes = await zip.file('ppt/notesSlides/notesSlide1.xml')!.async('string');
    expect(slide).toContain('<a:t>化简 ');
    expect(slide).toContain('<a14:m');
    expect(slide).toContain('<m:f>');
    expect(slide).toContain('<mc:Fallback>');
    expect(slide).toContain('<a:t>(x)/(2)</a:t>');
    expect(slide).toContain('并说明理由');
    expect(slide).not.toContain('仅教师看');
    expect(notes).toContain('仅教师看');
    expect(notes).toContain('讲解草稿');
    expect(
      sanitizeClassroomSnapshot({
        kind: 'slide',
        view: 'student',
        className: '代数',
        title: page.title,
        message: page.body,
        notes: page.notes,
      }),
    ).not.toHaveProperty('notes');
  });
  it('keeps all student figures across classroom exercise pages and excludes solution images', () => {
    const pages = exercisePages({
      type: 'essay', stem: '看图说明', answer: '', figureAttachmentIds: ['a', 'b', 'c', 'd', 'e', 'private'],
      answerFigureAttachmentIds: ['private'],
    }, 2);
    expect(pages).toHaveLength(2);
    expect(pages.flatMap(p => p.figureIds)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });
  it('recognizes the same inline and display delimiters on the projection and in the file', () => {
    expect(
      splitMath('甲 \\(x\\) $$y$$ \\[z\\] $w$')
        .filter((x) => x.math)
        .map((x) => [x.text, x.display]),
    ).toEqual([
      ['x', false],
      ['y', true],
      ['z', true],
      ['w', false],
    ]);
  });
  it('rejects external and SVG sources for public slide images', () => {
    for (const img of ['https://example.org/a.png', 'data:image/svg+xml;base64,AA']) {
      expect(() =>
        sanitizeClassroomSnapshot({
          kind: 'slide',
          view: 'student',
          className: '',
          title: '',
          figures: [img],
        }),
      ).toThrow();
    }
  });
});

describe('student handouts', () => {
  it('embeds math fonts and figures offline, escapes slide text and omits teacher-only fields', async () => {
    const { mkdtemp, readFile, rm } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { saveCourseware } = await import('./courseware');
    const dir = await mkdtemp(join(tmpdir(), 'cm-offline-slides-'));
    const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
    const slide = { title: '比较 $a$ 与 $b$', body: '化简 $$\\frac{x}{2}$$\n<script>evil()</script>', figureIds: ['figure-1'], notes: 'private answer 123' };
    const deck = { title: '代数课', slides: [slide, { ...slide, figureIds: [] }] };
    try {
      const path = join(dir, 'handout.html');
      await saveCourseware(path, deck, async () => image, 'html');
      const contents = await readFile(path, 'utf8');
      const document = new DOMParser().parseFromString(contents, 'text/html');
      expect(document.querySelectorAll('article')).toHaveLength(2);
      expect(document.querySelector('.katex-display math mfrac')).not.toBeNull();
      expect(document.querySelector('a')?.getAttribute('href')).toBe('#slide-2');
      expect(document.querySelector('img')?.getAttribute('src')).toBe(image);
      expect(document.querySelector('script')).toBeNull();
      expect(document.querySelector('.copy')?.textContent).toContain('<script>evil()</script>');
      expect(contents).not.toContain('private answer');
      expect(contents).toContain('data:font/woff2;base64,');
      expect(contents).not.toMatch(/url\((?!data:)/);
      await expect(saveCourseware(path, deck, async () => 'https://example.com/image.svg', 'html')).rejects.toThrow();
      expect(await readFile(path, 'utf8')).toBe(contents);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});
