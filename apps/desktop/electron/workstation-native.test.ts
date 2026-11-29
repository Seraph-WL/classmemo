// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { decodeImageDataUrl, guardedPrintDocument, MAX_IMAGE_BYTES } from './workstation-native';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
describe('workstation native input boundary', () => {
  it('imports only inline raster images whose declared type matches the file signature', () => {
    const image = decodeImageDataUrl(`data:image/png;base64,${png}`);
    expect(image.mime).toBe('image/png');
    expect(image.extension).toBe('png');
    expect(image.bytes.toString('base64')).toBe(png);
    for (const url of ['file:///etc/passwd', 'https://example.com/image.png', 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=', `data:image/jpeg;base64,${png}`, 'data:image/png;base64,%%%%', 'data:image/png;base64,']) {
      expect(() => decodeImageDataUrl(url)).toThrow();
    }
  });
  it('rejects oversized payloads before decoding or writing a temporary file', () => {
    expect(() => decodeImageDataUrl(`data:image/png;base64,${'A'.repeat(Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 8)}`)).toThrow(/过大/);
  });
  it('places a restrictive policy before all supplied markup without discarding printable content', () => {
    const result = guardedPrintDocument({ html: '<!doctype html><html><head><script>fetch("https://example.com")</script></head><body><img src="https://example.com/tracker"><p>课堂成绩</p></body></html>', title: '成绩 / 七一', format: 'pdf' });
    expect(result.html.indexOf('Content-Security-Policy')).toBeLessThan(result.html.indexOf('<script>'));
    expect(result.html).toContain("script-src 'none'");
    expect(result.html).toContain("default-src 'none'");
    expect(result.html).toContain("form-action 'none'");
    expect(result.html).toContain('课堂成绩');
    expect(result.filename).toBe('成绩 _ 七一.pdf');
    expect(result.format).toBe('pdf');
    expect(() => guardedPrintDocument({ html: '<p>x</p>', format: 'shell' })).toThrow();
    expect(() => guardedPrintDocument({ html: null })).toThrow();
  });
});
