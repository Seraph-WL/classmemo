import { contextBridge, ipcRenderer } from 'electron';
contextBridge.exposeInMainWorld('homework', {
  initial: () => ipcRenderer.invoke('homework:initial'),
  exchange: (edits: unknown) => ipcRenderer.invoke('homework:exchange', edits),
});
