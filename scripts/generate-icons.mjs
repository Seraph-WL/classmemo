// ClassMemo original artwork. See assets/brand and packages/shared/src/characters.ts.
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFile(resolve(root, path), 'utf8');
const write = (path, bytes) => writeFile(resolve(root, path), bytes);
const icon = await read('assets/brand/icon.svg');
const tray = await read('assets/brand/tray.svg');
// The generator also runs on Node 22 before built-in TypeScript support was enabled by default.
const source = await read('packages/shared/src/characters.ts');
const module = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
const { characterFigure, characterSvg, assistantSvg } = await import('data:text/javascript;base64,' + Buffer.from(module.outputText).toString('base64'));

async function png(svg, width, height = width, background) {
  // Rasterize at the destination resolution before drawing. Scaling an SVG image
  // after loadImage would upscale its small intrinsic canvas for launcher icons.
  const sized = svg.replace(/<svg\b[^>]*>/, opening => {
    const withoutSize = opening.replace(/\s(?:width|height)="[^"]*"/g, '');
    return withoutSize.replace('<svg ', `<svg width="${width}" height="${height}" `);
  });
  const image = await loadImage(Buffer.from(sized));
  const canvas = createCanvas(width, height);
  const context = canvas.getContext('2d');
  if (background) {
    context.fillStyle = background;
    context.fillRect(0, 0, width, height);
  }
  context.drawImage(image, 0, 0, width, height);
  return canvas.toBuffer('image/png');
}

const launcher = icon.replace(/(<svg[^>]*>)/, '$1<rect width="128" height="128" rx="27" fill="#fff7eb"/>');
// ICNS stores a big-endian type and length before each PNG representation.
function iconChunk(type, payload) {
  const header = Buffer.alloc(8);
  header.write(type, 0, 4, 'ascii');
  header.writeUInt32BE(payload.length + 8, 4);
  return Buffer.concat([header, payload]);
}
const launcherSizes = new Map(await Promise.all([16, 32, 64, 128, 256, 512, 1024]
  .map(async size => [size, await png(launcher, size)])));
const macSizes = { icp4: 16, icp5: 32, ic11: 32, ic12: 64, ic07: 128, ic08: 256, ic13: 256, ic09: 512, ic14: 512, ic10: 1024 };
const macIcons = Object.entries(macSizes).map(([type, size]) => iconChunk(type, launcherSizes.get(size)));
await write('apps/desktop/resources/icon.icns', iconChunk('icns', Buffer.concat(macIcons)));
await write('apps/desktop/resources/icon.png', launcherSizes.get(1024));
await write('apps/desktop/resources/tray.png', await png(tray, 40));
await write('apps/mobile/assets/icon.png', await png(icon, 1024, 1024, '#fff7eb'));
await write('apps/mobile/assets/assistant.png', await png(assistantSvg(192), 192));
const desktopIcon = launcherSizes.get(256);
const header = Buffer.alloc(22);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(1, 4);
header.writeUInt16LE(1, 10);
header.writeUInt16LE(32, 12);
header.writeUInt32LE(desktopIcon.length, 14);
header.writeUInt32LE(22, 18);
await write('apps/desktop/resources/icon.ico', Buffer.concat([header, desktopIcon]));

function text(x, y, value, size = 14, color = '#675f53', weight = 500) {
  return `<text x="${x}" y="${y}" fill="${color}" font-size="${size}" font-weight="${weight}">${value}</text>`;
}

function placed(x, y, scale, art) {
  return `<g transform="translate(${x} ${y}) scale(${scale})">${art}</g>`;
}

// Demonstration identities are fixed so front and rear rows show the same pupils.
const students = ['Lin', 'Yun', 'Sam', 'Noor', 'Idris', 'Mika'];
const teachers = ['teacher-F', 'teacher-M'];
function roster(view, baseline) {
  const back = view === 'back';
  return teachers.map((seed, i) => placed(102 + i * 141, baseline, .94, characterFigure({
    seed, role: 'teacher', view, pose: i === 1 ? 'wave' : 'standing',
  }))).join('') + students.map((seed, i) => placed(370 + i * 111, baseline + 9, 1.52, characterFigure({
    seed, view, pose: back ? 'seated' : i === 1 ? 'wave' : 'standing',
  }))).join('');
}
function actualSize(size, x) {
  return placed(x, 571 - size / 2, 1, characterSvg({ seed: 'Yun', pose: 'wave' }, size)) +
    text(x + size / 2 - 10, 633, size + ' px', 12);
}
const sheet = `<svg xmlns="http://www.w3.org/2000/svg" width="1016" height="662" viewBox="0 0 1016 662" role="img" aria-labelledby="title desc">
<title id="title">ClassMemo · 墨团班</title><desc id="desc">两位教师与六种学生形象的正面和背面、举手姿势、助手状态及实际尺寸。</desc>
<rect width="1016" height="662" rx="16" fill="#faf8f3"/>
<g font-family="Hiragino Sans GB, Microsoft YaHei, Noto Sans CJK SC, sans-serif">
${placed(31, 18, .4, icon.replace('<svg ', '<svg width="128" height="128" '))}
${text(90, 54, 'ClassMemo · 墨团班', 29, '#302e2a', 650)}
<path d="M37 82h942M37 270h942M37 468h942" stroke="#d8d4c9"/>
${text(40, 114, '教师', 17, '#514d43', 600)}${text(313, 114, '学生', 17, '#514d43', 600)}
${roster('front', 176)}
${text(40, 306, '背面', 17, '#514d43', 600)}
${roster('back', 369)}
${text(40, 505, '教学助手', 17, '#514d43', 600)}
${['idle', 'listening', 'working', 'done'].map((state, i) => placed(44 + i * 106, 530, 1, assistantSvg(72, state)) +
  text(64 + i * 106, 633, ['待命', '聆听', '思考', '完成'][i], 13)).join('')}
${text(641, 505, '实际尺寸', 17, '#514d43', 600)}
${actualSize(24, 658)}${actualSize(32, 741)}${actualSize(64, 843)}
</g></svg>\n`;
await write('docs/images/original-characters.svg', sheet);
await write('docs/images/original-characters.png', await png(sheet, 1016, 662));
