import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { expect, it } from 'vitest';
import { writeStudentCourseware } from './courseware-html';
import { studentFigureDataUrl } from './student-photo';

const url = (type: string, bytes: Buffer) => 'data:image/' + type + ';base64,' + bytes.toString('base64');
const decoded = (source: string) => Buffer.from(source.slice(source.indexOf(',') + 1), 'base64');

async function pixels(bytes: Buffer) {
  const image = await loadImage(bytes);
  const context = createCanvas(image.width, image.height).getContext('2d');
  context.drawImage(image, 0, 0);
  return { width: image.width, height: image.height, rgba: context.getImageData(0, 0, image.width, image.height).data };
}

it('exports a student JPEG with the original orientation and pixels, excluding its private EXIF description', async () => {
  const canvas = createCanvas(17, 10);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'red';
  ctx.fillRect(0, 0, 8, 10);
  const jpeg = canvas.toBuffer('image/jpeg');
  // Little-endian TIFF containing orientation 6 and an identifying image description.
  const tiff = Buffer.from('49492a000800000002001201030001000000060000000e0102000c0000002600000000000000', 'hex');
  const exif = Buffer.concat([Buffer.from('Exif\0\0'), tiff, Buffer.from('PRIVATE-TAG\0')]);
  const app1 = Buffer.from([0xff, 0xe1, 0, exif.length + 2]);
  const original = Buffer.concat([jpeg.subarray(0, 2), app1, exif, jpeg.subarray(2)]);
  const dir = await mkdtemp(join(tmpdir(), 'classmemo-public-photo-'));
  try {
    const path = join(dir, 'slides.html');
    await writeStudentCourseware(path, { title: '课堂', slides: [{ title: '题图', body: '', notes: '', figureIds: ['photo'] }] }, async () => url('jpeg', original));
    const html = await readFile(path, 'utf8');
    const output = decoded(html.match(/<img src="([^"]+)"/)![1]);
    expect(output.includes(Buffer.from('PRIVATE-TAG'))).toBe(false);
    const before = await pixels(original);
    expect([before.width, before.height]).toEqual([10, 17]);
    expect(await pixels(output)).toEqual(before);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

// Two 2 × 2 frames (red, blue), encoded as APNG and animated WebP.
const animationPng = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAACXBIWXMAAAAAAAAAAQCEeRdzAAAAAXNSR0IB2cksfwAAACBjSFJNAAB6JgAAgIQAAPoAAACA6AAAdTAAAOpgAAA6mAAAF3CculE8AAAABGdBTUEAALGPC/xhBQAAAAhhY1RMAAAAAgAAAADzjZNwAAAAGmZjVEwAAAAAAAAAAgAAAAIAAAAAAAAAAAABAAIAAOZHjbgAAAARSURBVHicY/jPwPAfhBlgDABHygf5Z1lutwAAABpmY1RMAAAAAQAAAAIAAAACAAAAAAAAAAAAAQACAAB9NGdsAAAAFGZkQVQAAAACeJxjYGD4/x+CoQwAP9IH+dYAwU0AAAAASUVORK5CYII=';
const animationWebp = 'UklGRsAAAABXRUJQVlA4WAoAAAACAAAAAQAAAQAAQU5JTQYAAAD/////AABBTk1GSAAAAAAAAAAAAAEAAAEAAPQBAAJWUDggMAAAANABAJ0BKgIAAgACADQloAJ0ugH4AAOwAP7wxAv/ILlhdcjX/yA/5Af8gP/48gAAAEFOTUZEAAAAAAAAAAAAAQAAAQAA9AEAAFZQOCAsAAAAlAEAnQEqAgACAAAANCWgAnS6AAOYAP75k2//kB//kB//kB//ID/iF3sgMAA=';

it('removes PNG text while preserving every APNG frame, its timing, and its color profile', () => {
  const image = Buffer.from(animationPng, 'base64');
  const text = Buffer.from('Author\0teacher-private');
  const chunk = Buffer.alloc(12 + text.length);
  chunk.writeUInt32BE(text.length);
  chunk.write('tEXt', 4);
  text.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
  const input = Buffer.concat([image.subarray(0, 33), chunk, image.subarray(33)]);
  expect(decoded(studentFigureDataUrl(url('png', input)))).toEqual(image);
});

it('removes WebP XMP and its feature flag without changing either animated frame', () => {
  const image = Buffer.from(animationWebp, 'base64');
  const text = Buffer.from('<xmp>private location</xmp>');
  const chunk = Buffer.alloc(8 + text.length + text.length % 2);
  chunk.write('XMP ');
  chunk.writeUInt32LE(text.length, 4);
  text.copy(chunk, 8);
  const input = Buffer.concat([image, chunk]);
  input[20] |= 0x04;
  input.writeUInt32LE(input.length - 8, 4);
  expect(decoded(studentFigureDataUrl(url('webp', input)))).toEqual(image);
});
