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

await write('apps/desktop/resources/icon.png', await png(icon, 1024));
await write('apps/desktop/resources/tray.png', await png(tray, 40));
await write('apps/mobile/assets/icon.png', await png(icon, 1024, 1024, '#292925'));
await write('apps/mobile/assets/assistant.png', await png(assistantSvg(192), 192));
const desktopIcon = await png(icon, 256);
const header = Buffer.alloc(22);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(1, 4);
header.writeUInt16LE(1, 10);
header.writeUInt16LE(32, 12);
header.writeUInt32LE(desktopIcon.length, 14);
header.writeUInt32LE(22, 18);
await write('apps/desktop/resources/icon.ico', Buffer.concat([header, desktopIcon]));

function label(x, y, value, size = 14, extra = '') {
  return `<text x="${x}" y="${y}" font-size="${size}" ${extra}>${value}</text>`;
}
function row(y, name, sprites) {
  return `<path d="M36 ${y}H724" stroke="#d8d7cf"/>` + label(36, y + 28, name, 17, 'font-weight="600"') +
    sprites.map(([caption, art], i) => {
      const x = 214 + 143 * i;
      return `<g transform="translate(${x} ${y + 54})">${art}</g>` + label(x, y + 154, caption, 13, 'text-anchor="middle" fill="#64645d"');
    }).join('');
}
function figure(options, scale, baseline = 0) {
  return `<g transform="translate(0 ${baseline}) scale(${scale})">${characterFigure(options)}</g>`;
}
const student = { seed: 'Mika' };
const teacher = { seed: 'teacher-F', role: 'teacher' };
// Fixed sample IDs demonstrate variation independently of a live roster or its data.
const roster = ['Yuki', 'Mika', 'Ari', 'Yun', 'Noor', 'Lin', 'Idris', 'Anya', 'Uma', 'Michi', 'Lian', 'Theo'].map((seed, i) =>
  `<g transform="translate(${59 + i * 58} 708) scale(.91)">${characterFigure({ seed })}</g>`);
function legibility(size, x) {
  const sprites = [characterSvg(student, size), characterSvg(teacher, size), assistantSvg(size)];
  return sprites.map((svg, i) => `<g transform="translate(${x + (size + 3) * i} ${849 - size})">${svg}</g>`).join('') +
    label(x + size * 1.5 + 3, 875, size + ' px', 13, 'text-anchor="middle" fill="#64645d"');
}
const sheet = `<svg xmlns="http://www.w3.org/2000/svg" width="760" height="902" viewBox="0 0 760 902" role="img" aria-labelledby="title desc">
<title id="title">ClassMemo classroom characters</title><desc id="desc">Student and teacher drawings from both classroom views, raised hands, and four assistant expressions.</desc>
<rect width="760" height="902" rx="18" fill="#faf8f3"/>
<g fill="#292925" font-family="system-ui, sans-serif">
${label(36, 55, 'ClassMemo', 29, 'font-weight="700"')}
${label(36, 82, 'Classroom characters', 17, 'fill="#64645d"')}
${row(108, 'Students', [
  ['Seated', figure(student, 1.6)], ['Rear view', figure({ ...student, view: 'back' }, 1.6)],
  ['Hand raised', figure({ seed: 'An', pose: 'wave' }, 1.6)], ['Standing', figure({ seed: 'Idris', pose: 'standing' }, 1.45)],
])}
${row(292, 'Teachers', [
  ['Standing', figure(teacher, 0.91, -4)], ['Rear view', figure({ ...teacher, view: 'back' }, 0.91, -4)],
  ['Hand raised', figure({ seed: 'teacher-M', role: 'teacher', pose: 'wave' }, 0.91, -4)],
  ['Rear gesture', figure({ seed: 'teacher-M', role: 'teacher', view: 'back', pose: 'wave' }, 0.91, -4)],
])}
${row(476, 'Assistant', ['idle', 'listening', 'working', 'done'].map(state => [state.charAt(0).toUpperCase() + state.slice(1),
  `<g transform="translate(-50 -23)">${assistantSvg(100, state)}</g>`]))}
<path d="M36 651H724" stroke="#d8d7cf"/>
${label(36, 676, 'Student identities', 17, 'font-weight="600"')}
${roster.join('')}
<path d="M36 760H724" stroke="#d8d7cf"/>
${label(36, 788, 'Actual size', 17, 'font-weight="600"')}
${legibility(24, 174)}${legibility(32, 346)}${legibility(64, 524)}
</g></svg>\n`.replace(/^[ \t]+$/gm, '');
await write('docs/images/original-characters.svg', sheet);
await write('docs/images/original-characters.png', await png(sheet, 760, 902));
