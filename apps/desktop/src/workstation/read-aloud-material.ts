import { bridge, errorMessage } from '../api';
import { projectSlide } from './slide-projector';

export function englishSentences(paragraphs: string[]) {
  const split = new Intl.Segmenter('en', { granularity: 'sentence' });
  return paragraphs.flatMap(paragraph => paragraph.split(/\r?\n/).flatMap(line =>
    Array.from(split.segment(line), part => part.segment.trim()).filter(Boolean)));
}

export function mountReadingLaunch(button: HTMLButtonElement, status: HTMLElement, className: string,
  material: () => { title: string; sentences: string[] }, before?: () => void) {
  const save = document.createElement('button');
  save.type = 'button'; save.dataset.readingExport = ''; save.disabled = button.disabled; save.className = 'btn btn-light btn-sm';
  save.textContent = '导出离线领读';
  save.title = '在教室电脑的浏览器中离线打开';
  button.after(save);
  save.onclick = async () => {
    save.disabled = true;
    try {
      const { title, sentences } = material();
      const result = await bridge().exportReading!(title, sentences);
      if (!result.cancelled) status.textContent = '已保存。把 HTML 文件带到教室，用浏览器打开即可领读。';
    } catch (error) { status.textContent = errorMessage(error); }
    finally { save.disabled = button.disabled; }
  };
  button.onclick = async () => {
    button.disabled = true;
    status.textContent = '正在打开学生窗口…';
    try {
      const { title, sentences } = material();
      before?.();
      await projectSlide({ kind: 'read-aloud', view: 'student', className, title, sentences });
      const display = await bridge().classroomDisplays?.().catch(() => undefined);
      status.textContent = display?.viewer === 'closed' ? '学生窗口已关闭。'
        : display?.viewer === 'local' ? '学生窗口已在本机打开。使用投屏软件时，请只共享学生窗口。'
        : '学生窗口已打开，请查看教室屏幕。';
    } catch (error) { status.textContent = errorMessage(error); }
    finally { button.disabled = false; }
  };
}
