import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('quickNote', {
  save: (id: string, text: string) => ipcRenderer.invoke('classmemo:save-quick-note', id, text),
  platform: process.platform,
});
