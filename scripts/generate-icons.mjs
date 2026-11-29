import { createCanvas } from '@napi-rs/canvas';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const directory = resolve(dirname(fileURLToPath(import.meta.url)), '../apps/desktop/resources');
await mkdir(directory, { recursive: true });
function draw(size, tray = false) {
  const canvas = createCanvas(size, size), c = canvas.getContext('2d');
  c.scale(size / 100, size / 100);
  if (!tray) { c.fillStyle = '#537fa5'; c.beginPath(); c.roundRect(0, 0, 100, 100, 23); c.fill(); }
  c.strokeStyle = tray ? '#2f4254' : '#ffffff'; c.lineWidth = 4.5; c.lineCap = 'round'; c.lineJoin = 'round';
  c.beginPath(); c.roundRect(27, 21, 46, 60, 5); c.stroke();
  c.beginPath(); c.moveTo(39, 23); c.lineTo(39, 48); c.lineTo(49, 42); c.lineTo(59, 48); c.lineTo(59, 23); c.stroke();
  c.beginPath(); c.moveTo(28, 69); c.lineTo(72, 69); c.stroke();
  return canvas.toBuffer('image/png');
}
await writeFile(resolve(directory, 'icon.png'), draw(1024));
await writeFile(resolve(directory, 'tray.png'), draw(40, true));
const png = draw(256), header = Buffer.alloc(22);
header.writeUInt16LE(1, 2); header.writeUInt16LE(1, 4); header.writeUInt16LE(1, 10); header.writeUInt16LE(32, 12); header.writeUInt32LE(png.length, 14); header.writeUInt32LE(22, 18);
await writeFile(resolve(directory, 'icon.ico'), Buffer.concat([header, png]));
