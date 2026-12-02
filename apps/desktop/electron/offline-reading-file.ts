import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { dialog, type BrowserWindow } from 'electron';
import { sanitizeClassroomSnapshot } from '@classmemo/shared';
import playerStyle from '../src/workstation/read-aloud.css?raw';

const escapeText = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export async function exportReading(owner: BrowserWindow, title: unknown, sentences: unknown, playerPath: string) {
  const material = sanitizeClassroomSnapshot({kind:'read-aloud', view:'student', className:'', title, sentences});
  const name = material.title.trim() || '英语领读';
  const safeName = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
  const choice = await dialog.showSaveDialog(owner, {title:'保存离线领读文件', defaultPath:'领读-' + Array.from(safeName).slice(0, 48).join('') + '.html',
    filters:[{name:'浏览器领读文件', extensions:['html']}]});
  if (choice.canceled || !choice.filePath) return { cancelled: true };
  const script = (await readFile(playerPath, 'utf8')).replace(/\r\n/g, '\n');
  const hash = createHash('sha256').update(script).digest('base64');
  const lines = material.sentences!.map(sentence => '<li>' + escapeText(sentence) + '</li>').join('\n');
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'">
<title>${escapeText(name)}</title><style>
:root{color-scheme:light dark;--ink:CanvasText;--bg:Canvas;--line:GrayText;font:18px/1.55 system-ui,sans-serif}*{box-sizing:border-box}
body{margin:0;padding:clamp(12px,3vw,40px);display:flex;min-height:100vh}#reading{width:min(100%,55rem);margin:auto}
#reading li{overflow-wrap:anywhere;margin-block:.5em}#reading button{font:inherit;padding:.5em 1em}h1,p{margin:0}
${playerStyle}</style></head><body><main id="reading"><h1>${escapeText(name)}</h1><p>可在教室浏览器离线打开。示范发音使用这台设备的英语语音。</p><button hidden>开始领读</button><ol lang="en">${lines}</ol></main>
<script>${script}</script></body></html>`;
  await writeFile(choice.filePath, html, 'utf8');
  return { cancelled: false };
}
