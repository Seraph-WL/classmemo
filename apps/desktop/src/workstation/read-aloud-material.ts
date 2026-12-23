import { bridge, errorMessage } from '../api';

export function englishSentences(paragraphs: string[]) {
  const split = new Intl.Segmenter('en', { granularity: 'sentence' });
  return paragraphs.flatMap(paragraph => paragraph.split(/\r?\n/).flatMap(line =>
    Array.from(split.segment(line), part => part.segment.trim()).filter(Boolean)));
}

export function mountReadingExport(button: HTMLButtonElement, status: HTMLElement,
  material: () => { title: string; sentences: string[] }, before?: () => void) {
  button.dataset.readingExport = '';
  button.title = '保存为一个 HTML 文件，带到教室用浏览器打开';
  button.onclick = async () => {
    button.disabled = true;
    status.textContent = '';
    try {
      before?.();
      const { title, sentences } = material();
      const save = bridge().exportReading;
      if (!save) throw Error('请在桌面端导出离线领读文件。');
      const result = await save(title, sentences);
      if (!result.cancelled) status.textContent = '已保存。把 HTML 文件带到教室，用浏览器打开即可领读。';
    } catch (error) { status.textContent = errorMessage(error); }
    finally { button.disabled = false; }
  };
}
