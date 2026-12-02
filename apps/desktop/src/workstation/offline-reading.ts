// A standalone browser entry. The exported page also contains a readable transcript.
import { readAloudPlayer } from './read-aloud-player';

const intro = document.querySelector<HTMLElement>('#reading')!;
const start = intro.querySelector<HTMLButtonElement>('button')!;
start.hidden = false;
start.onclick = () => {
  const sentences = Array.from(intro.querySelectorAll('li'), item => item.textContent || '');
  const { panel } = readAloudPlayer(document.title, sentences);
  intro.replaceWith(panel);
  panel.querySelector<HTMLElement>('[data-play]')?.focus();
};
