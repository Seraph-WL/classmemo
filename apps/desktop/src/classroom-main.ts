import type { ClassroomPresentationBridge } from '@classmemo/shared';
import { renderPresentation } from './workstation/presentation';
import 'katex/dist/katex.min.css';
import './workstation/presentation.css';

declare global {
  interface Window { classmemoPresentation?: ClassroomPresentationBridge }
}

const root = document.getElementById('presentation')!;
const unsubscribe = window.classmemoPresentation?.subscribe(snapshot => renderPresentation(root, snapshot));
if (unsubscribe) window.addEventListener('pagehide', unsubscribe, { once: true });
