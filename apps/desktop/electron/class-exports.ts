import { dialog, nativeImage, type BrowserWindow } from 'electron';
import { mkdir, rmdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { GreetingPng, PublicBoard } from '@classmemo/shared';
import { decodeImageDataUrl } from './workstation-native';
import { offlineBoardHtml, publicFileName } from './class-board-file';

export async function exportBoard(owner: BrowserWindow, board: PublicBoard) {
  const html = offlineBoardHtml(board);
  const choice = await dialog.showSaveDialog(owner, {
    title: '保存离线班级大屏', defaultPath: publicFileName(board.className) + '-班级大屏.html',
    filters: [{name:'离线网页', extensions:['html']}],
  });
  if (choice.canceled || !choice.filePath) return { cancelled: true };
  await writeFile(choice.filePath, html, {mode:0o600});
  return { cancelled: false };
}

function pngBytes(card: GreetingPng) {
  const { mime, bytes } = decodeImageDataUrl(card.png);
  if (mime !== 'image/png' || bytes.length < 33 || bytes.readUInt32BE(16) !== 1200 || bytes.readUInt32BE(20) > 12000) throw Error('寄语卡图片尺寸无效。');
  const image = nativeImage.createFromBuffer(bytes);
  if (image.isEmpty()) throw Error('寄语卡图片无效。');
  // Drop all text, metadata and trailing chunks. Only the final pixels leave the app.
  return image.toPNG();
}

async function newDirectory(parent: string, label: string) {
  for (let i = 0; i < 1000; i++) {
    const path = join(parent, label + (i ? ' (' + (i + 1) + ')' : ''));
    try { await mkdir(path, { mode: 0o700 }); return path; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  }
  throw Error('同名文件夹过多，请换一个保存位置。');
}

export async function exportGreetings(owner: BrowserWindow, className: string, cards: GreetingPng[], batch: boolean) {
  if (!Array.isArray(cards) || !cards.length || cards.length > 500 || typeof batch !== 'boolean' || (!batch && cards.length !== 1)
    || cards.some(c => typeof c?.name !== 'string' || typeof c.png !== 'string') || cards.reduce((n,c) => n + c.png.length, 0) > 128 * 1024 * 1024)
    throw Error('请检查寄语卡数量和图片大小。');
  if (!batch) {
    const bytes = pngBytes(cards[0]);
    const target = await dialog.showSaveDialog(owner, {
      title: '导出个人寄语卡', defaultPath: publicFileName(cards[0].name) + '-寄语卡.png',
      filters: [{name:'PNG 图片', extensions:['png']}],
    });
    if (target.canceled || !target.filePath) return { cancelled: true };
    await writeFile(target.filePath, bytes, {mode:0o600});
  } else {
    const target = await dialog.showOpenDialog(owner, {
      title: '选择保存位置，将新建文件夹存放全班寄语卡', properties: ['openDirectory', 'createDirectory'],
    });
    if (target.canceled || !target.filePaths[0]) return { cancelled: true };
    const folder = await newDirectory(target.filePaths[0], publicFileName(className) + '-全班寄语卡');
    const created: string[] = [];
    try {
      for (const [i, card] of cards.entries()) {
        const file = join(folder, String(i + 1).padStart(3, '0') + '-' + publicFileName(card.name) + '-寄语卡.png');
        const bytes = pngBytes(card);
        await writeFile(file, bytes, { flag: 'wx', mode: 0o600 });
        created.push(file);
      }
    } catch (error) {
      await Promise.allSettled(created.map(file => unlink(file)));
      await rmdir(folder).catch(() => {});
      throw error;
    }
  }
  return { cancelled: false };
}
