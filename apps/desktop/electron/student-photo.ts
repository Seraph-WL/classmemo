import { crc32 } from 'node:zlib';
import { decodeImageDataUrl } from './workstation-native';

const exifPrefix = Buffer.from('Exif\0\0');

// EXIF orientation affects how the pixels appear. Retain just that numeric tag,
// never the original TIFF directories (which can include GPS and thumbnails).
function displayExif(payload: Buffer): Buffer | undefined {
  const tiff = payload.subarray(payload.subarray(0, 6).equals(exifPrefix) ? 6 : 0);
  if (tiff.length < 8) return;
  const order = tiff.toString('ascii', 0, 2);
  if (order !== 'II' && order !== 'MM') return;
  const u16 = (at: number) => order === 'II' ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at);
  const u32 = (at: number) => order === 'II' ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at);
  const dir = u32(4);
  if (u16(2) !== 42 || dir < 8 || dir > tiff.length - 2) return;
  const count = u16(dir);
  for (let i = 0; i < count; i++) {
    const at = dir + 2 + 12 * i;
    if (at > tiff.length - 12) return;
    if (u16(at) !== 0x112 || u16(at + 2) !== 3 || u32(at + 4) !== 1) continue;
    const orientation = u16(at + 8);
    if (orientation < 2 || orientation > 8) return;
    const clean = Buffer.from('49492a0008000000010012010300010000000000000000000000', 'hex');
    clean.writeUInt16LE(orientation, 18);
    return clean;
  }
}

const malformed = () => Error('课件图片内容不完整，请重新选择图片。');

function jpeg(bytes: Buffer) {
  const pieces: Buffer[] = [];
  let start = 0, pos = 2;
  while ((pos = bytes.indexOf(0xff, pos)) !== -1) {
    const marker = pos++;
    while (bytes[pos] === 0xff) pos++;
    const code = bytes[pos++];
    if (code === 0xd9) return Buffer.concat([...pieces, bytes.subarray(start, pos)]);
    // Escaped bytes and restart markers can appear in compressed image data.
    if (!code || code === 1 || (code >= 0xd0 && code <= 0xd7)) continue;
    if (pos + 2 > bytes.length) break;
    const end = pos + bytes.readUInt16BE(pos);
    if (end < pos + 2 || end > bytes.length) break;
    if (code === 0xe1 || code === 0xed || code === 0xfe) {
      pieces.push(bytes.subarray(start, marker));
      const data = bytes.subarray(pos + 2, end);
      const orientation = code === 0xe1 && data.subarray(0, 6).equals(exifPrefix) && displayExif(data);
      if (orientation) {
        const head = Buffer.from([0xff, 0xe1, 0, 2 + exifPrefix.length + orientation.length]);
        pieces.push(head, exifPrefix, orientation);
      }
      start = end;
    }
    pos = end;
  }
  throw malformed();
}

function png(bytes: Buffer) {
  const pieces = [bytes.subarray(0, 8)];
  for (let pos = 8; pos + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(pos);
    const type = bytes.toString('ascii', pos + 4, pos + 8);
    const end = pos + 12 + length;
    if (end > bytes.length) break;
    if (type === 'eXIf') {
      const orientation = displayExif(bytes.subarray(pos + 8, end - 4));
      if (orientation) {
        const chunk = Buffer.alloc(12 + orientation.length);
        chunk.writeUInt32BE(orientation.length); chunk.write('eXIf', 4); orientation.copy(chunk, 8);
        chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
        pieces.push(chunk);
      }
    } else if (!['tEXt', 'zTXt', 'iTXt', 'tIME'].includes(type)) {
      pieces.push(bytes.subarray(pos, end));
    }
    if (type === 'IEND') return Buffer.concat(pieces);
    pos = end;
  }
  throw malformed();
}

function webp(bytes: Buffer) {
  const limit = bytes.readUInt32LE(4) + 8;
  if (limit > bytes.length) throw malformed();
  const header = Buffer.from(bytes.subarray(0, 12));
  const pieces = [header];
  let flags: Buffer | undefined;
  let usedExif = false;
  for (let pos = 12; pos < limit;) {
    if (pos + 8 > limit) throw malformed();
    const length = bytes.readUInt32LE(pos + 4);
    const end = pos + 8 + length + (length % 2);
    if (end > limit) throw malformed();
    const type = bytes.toString('ascii', pos, pos + 4);
    if (type === 'EXIF') {
      const orientation = displayExif(bytes.subarray(pos + 8, pos + 8 + length));
      if (orientation) {
        const chunk = Buffer.alloc(8 + orientation.length);
        chunk.write('EXIF'); chunk.writeUInt32LE(orientation.length, 4); orientation.copy(chunk, 8);
        pieces.push(chunk); usedExif = true;
      }
    } else if (type !== 'XMP ') {
      const chunk = bytes.subarray(pos, end);
      if (type === 'VP8X' && length >= 1) {
        flags = Buffer.from(chunk);
        pieces.push(flags);
      } else {
        pieces.push(chunk);
      }
    }
    pos = end;
  }
  if (flags) flags[8] = (flags[8] & ~0x0c) | (usedExif ? 0x08 : 0);
  const result = Buffer.concat(pieces);
  result.writeUInt32LE(result.length - 8, 4);
  return result;
}

export function studentFigureDataUrl(input: string) {
  const { bytes, mime } = decodeImageDataUrl(input);
  const clean = mime === 'image/jpeg' ? jpeg(bytes) : mime === 'image/png' ? png(bytes) : mime === 'image/webp' ? webp(bytes) : undefined;
  return clean ? 'data:' + mime + ';base64,' + clean.toString('base64') : input;
}
