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
