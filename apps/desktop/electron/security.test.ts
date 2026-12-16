// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { assertRendererRequest, assertExternalUrl, isTrustedSender } from './security';

describe('renderer boundary', () => {
  it('allows domain commands but keeps path-bearing and internal methods behind native dialogs', () => {
    expect(() => assertRendererRequest('entity.put', { kind: 'class', data: { name: '七年级一班' } })).not.toThrow();
    for (const method of ['internal.attachmentPath', 'internal.stageRestore', 'workspace.restore', 'attachments.import', 'workspace.importLegacy', 'workspace.backup', 'shell.exec']) {
      expect(() => assertRendererRequest(method, { path: '/private/file' })).toThrow();
    }
  });
  it('rejects malformed and oversized requests before reaching the worker', () => {
    expect(() => assertRendererRequest('entity.list', [])).toThrow();
    expect(() => assertRendererRequest('entity.put', { text: 'x'.repeat(2_000_001) })).toThrow();
    const cyclic: Record<string, unknown> = {}; cyclic.self = cyclic;
    expect(() => assertRendererRequest('entity.put', cyclic)).toThrow();
  });
  it('allows the native backup chooser without accepting a renderer supplied destination', () => {
    expect(() => assertRendererRequest('workspace.backup', {})).not.toThrow();
    expect(() => assertRendererRequest('workspace.backup', { destination: '/private/overwrite' })).toThrow();
  });
  it('does not trust a similar host, a different local file, or URL credentials', () => {
    expect(isTrustedSender('http://localhost:5173/', 'http://localhost:5173/')).toBe(true);
    expect(isTrustedSender('http://localhost:51730/', 'http://localhost:5173/')).toBe(false);
    expect(isTrustedSender('file:///app/other.html', 'file:///app/index.html')).toBe(false);
    expect(() => assertExternalUrl('javascript:alert(1)')).toThrow();
    expect(() => assertExternalUrl('https://name:secret@example.com')).toThrow();
    expect(assertExternalUrl('https://github.com/Seraph-WL/classmemo')).toBe('https://github.com/Seraph-WL/classmemo');
  });
});
