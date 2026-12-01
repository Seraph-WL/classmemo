// ClassMemo original artwork. See assets/brand and packages/shared/src/characters.ts.
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFile(resolve(root, path), 'utf8');
const write = (path, bytes) => writeFile(resolve(root, path), bytes);
const icon = await read('assets/brand/icon.svg');
const tray = await read('assets/brand/tray.svg');
// The generator also runs on Node 22 before built-in TypeScript support was enabled by default.
const server = await createServer({ root, configFile: false, server: { middlewareMode: true, hmr: false } });
const [{ characterFigure, characterSvg, assistantSvg }, { characterPresets }] = await Promise.all([
  server.ssrLoadModule('/packages/shared/src/characters.ts'), server.ssrLoadModule('/packages/shared/src/character-catalog.ts'),
]).finally(() => server.close());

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

async function writeRoleSheet() {
  const colors = { paper: '#f8f6f0', ink: '#332e28', muted: '#6c645b', line: '#dfd9cd' };
  const figure = (id, x, y, size = 63) => placed(x, y, 1, characterSvg({ seed: id, look: { baseId: id }, pose: 'standing' }, size));
  const subjects = characterPresets.filter(p => p.kind === 'teacher' && p.gender === 'F');
  const officers = characterPresets.filter(p => p.kind === 'committee' && p.gender === 'F');
  const columns = 3, cardWidth = 318, gap = 16;
  const cells = subjects.map((p, i) => {
    const x = 32 + i % columns * (cardWidth + gap), y = 100 + Math.floor(i / columns) * 120;
    return placed(x, y, 1,
      '<rect width="318" height="108" rx="10" fill="#fffdf8" stroke="' + colors.line + '"/>' +
      text(12, 23, p.roleName.replace(/老师$/, ''), 15, colors.ink, 700) +
      text(122, 23, '教师', 11) + text(248, 23, '课代表', 11) +
      figure(p.id, 20, 30) + figure('teacher-' + p.key + '-M', 82, 30) +
      '<path d="M157 34v56" stroke="' + colors.line + '"/>' +
      figure('representative-' + p.key + '-F', 165, 30) + figure('representative-' + p.key + '-M', 227, 30));
  }).join('');
  const committee = officers.map((p, i) => {
    const x = 32 + i % 6 * 167, y = 870 + Math.floor(i / 6) * 105;
    return placed(x, y, 1, text(4, 18, p.roleName, 14, colors.ink, 600) +
      figure(p.id, 0, 22, 63) + figure('committee-' + p.key + '-M', 64, 22, 63));
  }).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1050" height="1083" viewBox="0 0 1050 1083">
    <rect width="1050" height="1083" fill="${colors.paper}"/><g font-family="PingFang SC, Hiragino Sans GB, sans-serif">
    ${text(32, 47, 'ClassMemo · 课堂角色', 28, colors.ink, 700)}
    ${text(33, 76, '18 门学科的教师与课代表，每组从左到右为女版、男版。', 14, colors.muted)}
    ${cells}${text(32, 853, '班委与小组长', 21, colors.ink, 700)}${committee}</g></svg>`;
  // Chromium uses the same system CJK font fallback as the classroom renderer.
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ channel: process.env.CLASSMEMO_CHROMIUM_CHANNEL });
  try {
    const page = await browser.newPage({ viewport: { width: 1050, height: 1083 }, deviceScaleFactor: 1.5 });
    await page.setContent('<meta charset="utf-8"><style>body{margin:0}</style>' + svg);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: resolve(root, 'docs/images/classroom-roles.png') });
  } finally { await browser.close(); }
}

if (process.argv.includes('--roles-only')) { await writeRoleSheet(); process.exit(0); }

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
// macOS sizes menu items in points. The @2x image provides the same 18pt glyph on Retina.
const trayTemplate = tray.replace(/fill="#[0-9a-f]+"/gi, 'fill="black"');
await write('apps/desktop/resources/trayTemplate.png', await png(trayTemplate, 18));
await write('apps/desktop/resources/trayTemplate@2x.png', await png(trayTemplate, 36));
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
