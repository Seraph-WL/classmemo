import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { sanitizeClassroomSnapshot, splitMath } from '@classmemo/shared';
import { createCourseware } from './courseware';
import { exercisePage } from '../src/resources/courseware';

describe('courseware', () => {
  it('exports a real editable PowerPoint equation and keeps the answer in presenter notes', async () => {
    const page = exercisePage(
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
