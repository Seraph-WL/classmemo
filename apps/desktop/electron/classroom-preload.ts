import { contextBridge, ipcRenderer } from 'electron';
import type { ClassroomPresentationBridge, ClassroomSnapshot } from '@classmemo/shared';

const presentation: ClassroomPresentationBridge = {
  subscribe(listener) {
    const callback = (_event: Electron.IpcRendererEvent, snapshot: ClassroomSnapshot) => listener(snapshot);
    ipcRenderer.on('classmemo:classroom-snapshot', callback);
    ipcRenderer.send('classmemo:classroom-initial');
    return () => { ipcRenderer.removeListener('classmemo:classroom-snapshot', callback); };
  },
};
contextBridge.exposeInMainWorld('classmemoPresentation', presentation);

// This document can only return its own native window to windowed mode.
// Bind the fixed control here to keep the public snapshot bridge read-only.
let full = false;
function showFullscreenControl() {
  const button = document.getElementById('exit-projection-fullscreen');
  if (button) button.hidden = !full;
}
ipcRenderer.on('classmemo:classroom-fullscreen', (_event, active) => {
  full = active === true;
  showFullscreenControl();
});
window.addEventListener('DOMContentLoaded', () => {
  showFullscreenControl();
  const leave = () => ipcRenderer.send('classmemo:classroom-leave-fullscreen');
  document.getElementById('exit-projection-fullscreen')?.addEventListener('click', leave);
  window.addEventListener('keydown', event => {
    if (full && event.key === 'Escape' && !event.repeat) {
      event.preventDefault();
      leave();
    }
  });
}, { once: true });
