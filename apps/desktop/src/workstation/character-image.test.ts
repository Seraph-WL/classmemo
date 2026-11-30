import { describe, expect, it, vi } from 'vitest';
import { checkCharacterImageHeader, importCharacterImage } from './character-image';

function data(values: number[]) {
  return Uint8Array.from(values).buffer;
}
const png = [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 65, 0, 0, 0, 64];
const jpeg = [255, 216, 255, 224, 0, 8, 74, 70, 73, 70, 0, 0, 255, 192, 0, 10, 8, 0, 65, 0, 64, 1, 1, 16];
const webp = [82, 73, 70, 70, 18, 0, 0, 0, 87, 69, 66, 80, 86, 80, 56, 76, 5, 0, 0, 0, 47, 64, 192, 15, 0, 0];

describe('character artwork import', () => {
  it.each([[png, 'image/png'], [jpeg, 'image/jpeg'], [webp, 'image/webp']] as const)('recognizes raster dimensions before decode', (bytes, type) => {
    expect(checkCharacterImageHeader(data(bytes))).toBe(type);
  });
  it('rejects oversize dimensions, pixel counts, animated WebP and malformed inputs', () => {
    for (const bytes of [
      [...png.slice(0, 16), 0, 0, 16, 1, 0, 0, 0, 1],
      [...png.slice(0, 16), 0, 0, 16, 0, 0, 0, 16, 0],
      [...webp.slice(0, 12), 86, 80, 56, 88, 10, 0, 0, 0, 2, ...Array(9).fill(0), ...webp.slice(12)],
      [...jpeg.slice(0, 4), 255, 255, ...jpeg.slice(6)],
      [1], Array(40).fill(88),
    ]) expect(() => checkCharacterImageHeader(data(bytes))).toThrow();
  });
  it('limits the file size before reading it', async () => {
    const arrayBuffer = vi.fn();
    await expect(importCharacterImage({ size: 7 * 1024 * 1024, arrayBuffer } as unknown as File)).rejects.toThrow('6 MB');
    expect(arrayBuffer).not.toHaveBeenCalled();
  });
  it('draws only decoded pixels, fits the long side and releases the source bitmap', async () => {
    const bitmap = { width: 512, height: 128, close: vi.fn() };
    const drawImage = vi.fn();
    const encoded = 'data:image/webp;base64,' + btoa(String.fromCharCode(...webp));
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap));
    try {
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);
      const convert = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(encoded);
      const input = { size: png.length, arrayBuffer: () => Promise.resolve(data(png)) } as unknown as File;
      await expect(importCharacterImage(input)).resolves.toBe(encoded);
      expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 192, 48);
      expect(convert).toHaveBeenCalledWith('image/webp', expect.any(Number));
      expect(bitmap.close).toHaveBeenCalledOnce();
    } finally { vi.unstubAllGlobals(); }
  });
});
