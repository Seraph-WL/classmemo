import { dialog, type BrowserWindow } from 'electron';
import { lstat, readFile, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { parseTeacherPackage, type ConfirmImport } from './teacher-package';
import { maxPacket } from './teacher-room-wire';

const filters = [{ name: 'ClassMemo 加密协作包', extensions: ['cmteacher'] }];
export function teacherFileDialogs(owner: BrowserWindow) {
  const confirm: ConfirmImport = async (message, scope) => {
    const answer = await dialog.showMessageBox(owner, {
      type: 'question', message,
      detail: `${scope.className} · ${scope.subject} · ${scope.term}\n班主任 ${scope.homeroomName} · 任课老师 ${scope.teacherName}\n授权至 ${scope.expiresAt}`,
      buttons: ['取消', '确认导入'], defaultId: 0, cancelId: 0, noLink: true,
    });
    return answer.response === 1;
  };
  return {
    confirm,
    async pick() {
      const target = await dialog.showOpenDialog(owner, { title: '导入协作包', filters, properties: ['openFile'] });
      const path = target.filePaths[0];
      if (target.canceled || !path) return;
      const info = await lstat(path);
      if (!info.isFile() || !/\.cmteacher$/i.test(path) || info.size > maxPacket) throw Error('请选择有效的 .cmteacher 协作包。');
      return parseTeacherPackage(await readFile(path, 'utf8'));
    },
    async save(label: string, generate: () => Promise<string>) {
      const target = await dialog.showSaveDialog(owner, {
        title: '保存加密' + label, filters, defaultPath: `ClassMemo-${label}-${randomUUID().slice(0,8)}.cmteacher`,
      });
      if (target.canceled || !target.filePath) return false;
      if (!/\.cmteacher$/i.test(target.filePath)) throw Error('协作包文件名应以 .cmteacher 结尾。');
      const packet = await generate();
      try { await writeFile(target.filePath, packet, { mode: 0o600, flag: 'wx', flush: true }); }
      catch { throw Error('协作包写入失败，请换一个新的文件名或保存位置。'); }
      return true;
    },
  };
}
