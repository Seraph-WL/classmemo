// A standalone browser entry. The exported page also contains a readable transcript.
import { readAloudPlayer } from './read-aloud-player';

const intro = document.querySelector<HTMLElement>('#reading')!;
const start = intro.querySelector<HTMLButtonElement>('button')!;
start.hidden = false;
start.onclick = () => {
  const sentences = Array.from(intro.querySelectorAll('li'), item => item.textContent || '');
  const { panel, dispose } = readAloudPlayer(document.title, sentences);
  const back = document.createElement('button');
  back.type = 'button';
  back.textContent = '返回全文';
  back.onclick = () => {
    dispose();
    panel.replaceWith(intro);
    start.focus();
  };
  panel.querySelector('.read-aloud-controls')!.append(back);
  intro.replaceWith(panel);
  panel.querySelector<HTMLElement>('[data-play]')?.focus();
};
