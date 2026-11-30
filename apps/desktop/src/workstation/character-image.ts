import { maxCharacterImageBytes } from '@classmemo/shared';

// Read the declared raster dimensions before handing a user file to the native decoder.
const invalidImage = '无法读取图片，请选择 PNG、JPEG 或静态 WebP 图片。';

function checkSize(width: number, height: number) {
  if (!width || !height) throw new Error(invalidImage);
  if (width > 4096 || height > 4096 || width * height > 12_000_000) {
    throw new Error('图片过大，请缩小至 4096 像素以内，且总像素不超过 1200 万。');
  }
}

export function checkCharacterImageHeader(buffer: ArrayBuffer) {
  const bytes = new DataView(buffer);
  const end = bytes.byteLength;
  if (end < 24) throw new Error(invalidImage);
  if (bytes.getUint32(0) === 0x89504e47 && bytes.getUint32(4) === 0x0d0a1a0a && bytes.getUint32(12) === 0x49484452) {
    checkSize(bytes.getUint32(16), bytes.getUint32(20));
    return 'image/png';
  }
  if (bytes.getUint16(0) === 0xffd8) {
    for (let pos = 2; pos + 3 < end;) {
      if (bytes.getUint8(pos++) !== 0xff) break;
      while (pos < end && bytes.getUint8(pos) === 0xff) pos++;
      if (pos + 3 > end) break;
      const marker = bytes.getUint8(pos++);
      if (marker === 0xda || marker === 0xd9) break;
      const length = bytes.getUint16(pos);
      if (length < 2 || pos + length > end) break;
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker) && length >= 8) {
        checkSize(bytes.getUint16(pos + 5), bytes.getUint16(pos + 3));
        return 'image/jpeg';
      }
      pos += length;
    }
  }
  if (bytes.getUint32(0) === 0x52494646 && bytes.getUint32(8) === 0x57454250) {
    for (let pos = 12; pos + 8 <= end;) {
      const chunk = bytes.getUint32(pos);
      const size = bytes.getUint32(pos + 4, true);
      const data = pos + 8;
      if (data + size > end) break;
      if (chunk === 0x56503858 && size === 10) { // VP8X canvas
        if (bytes.getUint8(data) & 2) throw new Error('请选择静态 WebP 图片。');
        const uint24 = (at: number) => bytes.getUint16(at, true) + bytes.getUint8(at + 2) * 65536;
        checkSize(uint24(data + 4) + 1, uint24(data + 7) + 1);
      }
      if (chunk === 0x56503820 && size >= 10) { // VP8
        checkSize(bytes.getUint16(data + 6, true) & 0x3fff, bytes.getUint16(data + 8, true) & 0x3fff);
        return 'image/webp';
      }
      if (chunk === 0x5650384c && size >= 5 && bytes.getUint8(data) === 0x2f) { // VP8L
        const bits = bytes.getUint32(data + 1, true);
        checkSize((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
        return 'image/webp';
      }
      pos = data + size + (size % 2);
    }
  }
  throw new Error(invalidImage);
}

export async function importCharacterImage(file: File): Promise<string> {
  if (file.size > 6 * 1024 * 1024) throw new Error('图片超过 6 MB，请缩小后再导入。');
  const bytes = await file.arrayBuffer();
  const type = checkCharacterImageHeader(bytes);
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(new Blob([bytes], { type }));
  } catch {
    throw new Error(invalidImage);
  }
  try {
    checkSize(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('无法转换图片，请重新选择。');
    for (const longest of [192, 160, 128]) {
      const scale = Math.min(1, longest / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      context.imageSmoothingQuality = 'high';
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const webp = canvas.toDataURL('image/webp', 0.84);
      if (webp.startsWith('data:image/webp;base64,') && atob(webp.slice(23)).length <= maxCharacterImageBytes) return webp;
    }
    throw new Error('无法将图片压缩至 32 KB，请换一张图片。');
  } finally {
    bitmap.close();
  }
}
