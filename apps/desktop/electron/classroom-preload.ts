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

// The presentation can change its own window mode without a teacher bridge.
// Bind the fixed control here to keep the public snapshot bridge read-only.
let full = false;
function showFullscreenControl() {
  const button = document.getElementById('projection-fullscreen');
  if (button) {
    button.hidden = false;
    button.textContent = full ? '退出全屏' : '全屏显示';
    button.title = full ? '退出全屏 (Esc)' : '全屏显示当前内容 (F11)';
  }
}
ipcRenderer.on('classmemo:classroom-fullscreen', (_event, active) => {
  full = active === true;
  showFullscreenControl();
});
window.addEventListener('DOMContentLoaded', () => {
  showFullscreenControl();
  const setFull = (enabled: boolean) => ipcRenderer.send('classmemo:classroom-fullscreen-request', enabled);
  document.getElementById('projection-fullscreen')?.addEventListener('click', () => setFull(!full));
  window.addEventListener('keydown', event => {
    if (full && event.key === 'Escape' && !event.repeat) {
      event.preventDefault();
      setFull(false);
    }
  });
}, { once: true });
