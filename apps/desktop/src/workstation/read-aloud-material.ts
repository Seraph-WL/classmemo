import { errorMessage } from '../api';
import { projectSlide } from './slide-projector';

export function englishSentences(paragraphs: string[]) {
  const split = new Intl.Segmenter('en', { granularity: 'sentence' });
  return paragraphs.flatMap(paragraph => paragraph.split(/\r?\n/).flatMap(line =>
    Array.from(split.segment(line), part => part.segment.trim()).filter(Boolean)));
}

export function mountReadingLaunch(button: HTMLButtonElement, status: HTMLElement, className: string,
  material: () => { title: string; sentences: string[] }, before?: () => void) {
  button.onclick = async () => {
    button.disabled = true;
    status.textContent = '正在打开智慧屏…';
    try {
      const { title, sentences } = material();
      before?.();
      await projectSlide({ kind: 'read-aloud', view: 'student', className, title, sentences }, 'fullscreen');
      status.textContent = '已投屏，可在智慧屏上暂停或换句。';
    } catch (error) { status.textContent = errorMessage(error); }
    finally { button.disabled = false; }
  };
}
