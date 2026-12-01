import { BrowserWindow, screen } from 'electron';
import { join } from 'node:path';
import type { Entity, RecordData } from '@classmemo/shared';
import type { WorkerClient } from './worker-client';

export function createQuickNote(worker: Pick<WorkerClient, 'request'>, pageUrl: string, canSave: () => boolean, canShow: (teacher:BrowserWindow) => void) {
  let panel: BrowserWindow | undefined;
  return async (teacher: BrowserWindow) => {
    canShow(teacher);
    const display = screen.getDisplayMatching(teacher.getBounds());
    if (panel && !panel.isDestroyed()) {
      if (screen.getDisplayMatching(panel.getBounds()).id !== display.id) {
        panel.setPosition(display.workArea.x + Math.round((display.workArea.width - panel.getBounds().width) / 2), display.workArea.y + 40);
      }
      if (panel.isMinimized()) panel.restore();
      panel.show();
      panel.focus();
      return;
    }
    const area = display.workArea;
    const width = Math.min(area.width, 462), height = Math.min(area.height, 270);
    const note = new BrowserWindow({
      title: '随手记', width, height, minWidth: 300, minHeight: 200, show:false, autoHideMenuBar:true,
      x: area.x + Math.round((area.width - width) / 2), y: area.y + Math.round((area.height - height) / 3),
      fullscreenable: false, maximizable:false,
      webPreferences: { preload:join(__dirname, '../preload/quick-note.cjs'), sandbox:true, nodeIntegration:false, contextIsolation:true, spellcheck:false },
    });
    panel = note;
    note.setMenuBarVisibility(false);
    note.webContents.setWindowOpenHandler(() => ({action:'deny'}));
    note.webContents.on('will-navigate', event => event.preventDefault());
    note.webContents.ipc.handle('classmemo:save-quick-note', async (event, id: unknown, content: unknown) => {
      if (event.senderFrame !== note.webContents.mainFrame || event.senderFrame.url !== pageUrl || !canSave()) throw Error('暂时无法保存，请稍后再试。');
      if (typeof id !== 'string' || !/^jot_[a-f0-9-]{36}$/.test(id) || typeof content !== 'string' || !content.trim() || content.length > 20000) throw Error('请填写 1 至 20000 字的记录。');
      const text = content.trim();
      const chars = Array.from(text.split(/\r?\n/, 1)[0]);
      const title = chars.slice(0,32).join('') + (chars.length > 32 ? '…' : '');
      try {
        await worker.request('entity.put', { kind:'record', id, expectedRevision:0, data:{ source:'text', status:'draft', title, text } });
      } catch (error) {
        // The previous save may already have committed when the window or IPC connection closed.
        const saved = await worker.request<Entity<RecordData> | null>('entity.get', {id});
        if (saved?.kind !== 'record' || saved.deletedAt || saved.data.text !== text) throw error;
      }
    });
    note.on('closed', () => { if (panel === note) panel = undefined; });
    try {
      await note.loadURL(pageUrl);
      if (!note.isDestroyed()) { canShow(note); note.show(); note.focus(); }
    } catch (error) {
      if (!note.isDestroyed()) note.destroy();
      throw error;
    }
  };
}
