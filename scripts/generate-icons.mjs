// Icon artwork: Copyright (c) 2026 赛博老爸, workstation-teacher noncommercial license.
// See third_party/workstation-teacher/LICENSE and MODIFICATIONS.md.
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const directory = resolve(root, 'apps/desktop/resources');
await mkdir(directory, { recursive: true });
const source = await readFile(resolve(root, 'third_party/workstation-teacher/index.html'), 'utf8');
const match = source.match(/<link rel="icon" href="data:image\/svg\+xml,([^"]+)"/);
if (!match) throw new Error('Original workstation icon is missing.');
const original = await loadImage(Buffer.from(decodeURIComponent(match[1])));
const traySvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-24 -24 48 48"><defs><mask id="eyes"><rect x="-24" y="-24" width="48" height="48" fill="white"/><ellipse cx="-4" cy="-2" rx="2.6" ry="3.1" fill="black"/><ellipse cx="4" cy="-2" rx="2.6" ry="3.1" fill="black"/></mask></defs><circle cx="0" cy="-2" r="11" fill="#171717" mask="url(#eyes)"/><path d="M-10 9 Q0 14 10 9 L11 14 Q0 19 -11 14 Z" fill="#171717"/></svg>`;
const tray = await loadImage(Buffer.from(traySvg));
function draw(size, image) {
  const canvas = createCanvas(size, size), context = canvas.getContext('2d');
  context.drawImage(image, 0, 0, size, size);
  return canvas.toBuffer('image/png');
}
await writeFile(resolve(directory, 'icon.png'), draw(1024, original));
await writeFile(resolve(directory, 'tray.png'), draw(40, tray));
const png = draw(256, original), header = Buffer.alloc(22);
header.writeUInt16LE(1, 2); header.writeUInt16LE(1, 4); header.writeUInt16LE(1, 10); header.writeUInt16LE(32, 12); header.writeUInt32LE(png.length, 14); header.writeUInt32LE(22, 18);
await writeFile(resolve(directory, 'icon.ico'), Buffer.concat([header, png]));
