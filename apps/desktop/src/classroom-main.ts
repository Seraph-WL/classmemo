import type { ClassroomPresentationBridge } from '@classmemo/shared';
import { renderPresentation, tickPresentationTimer } from './workstation/presentation';
import { updateRoomClock } from './workstation/public-room';
import 'katex/dist/katex.min.css';
import './workstation/presentation.css';

declare global {
  interface Window { classmemoPresentation?: ClassroomPresentationBridge }
}

const root = document.getElementById('presentation')!;
const unsubscribe = window.classmemoPresentation?.subscribe(snapshot => renderPresentation(root, snapshot));
const clock = window.setInterval(() => updateRoomClock(root), 30_000);
const timer = window.setInterval(() => tickPresentationTimer(root), 250);
window.addEventListener('pagehide', () => { unsubscribe?.(); window.clearInterval(clock); window.clearInterval(timer); }, { once: true });
