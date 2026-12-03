import { expect, it } from 'vitest';
import { createWebDavHandoff, parseWebDavHandoff } from './webdav-handoff';

const marker = 'ClassMemo-WebDAV/1 ';
const endpoint = 'https://school.example/dav';

it('passes only the location between devices, including Unicode and the root directory', () => {
  const saved = { endpoint: endpoint + '/', prefix: '/教师/历史组/', username: 'teacher', password: 'example-password', passphrase: 'example-key' };
  const text = createWebDavHandoff(saved);
  const expected = { endpoint, prefix: '教师/历史组' };
  expect(text).toBe(marker + JSON.stringify(expected));
  expect(parseWebDavHandoff(text)).toEqual(expected);
  expect(parseWebDavHandoff(createWebDavHandoff({ endpoint }))).toEqual({ endpoint, prefix: '' });
  expect(parseWebDavHandoff(endpoint)).toBeNull();
});

it('rejects unusable or sensitive pasted settings without putting their contents into errors', () => {
  const entries = [
    { endpoint: 'http://school.example', prefix: '' },
    { endpoint: 'https://account:password@example.org', prefix: '' },
    { endpoint: endpoint + '?access=example-secret', prefix: '' },
    { endpoint: endpoint + '#private', prefix: '' },
    { endpoint: 'https://127.0.0.1', prefix: '' },
    { endpoint, prefix: '班级/%2e%2e/其他' },
    { endpoint, prefix: '班级//其他' },
    { endpoint, prefix: '', password: 'example-secret' },
  ];
  for (const entry of entries) {
    const parse = () => parseWebDavHandoff(marker + JSON.stringify(entry));
    expect(parse).toThrow();
    expect(parse).not.toThrow(/example-secret|account:password/);
  }
  expect(() => parseWebDavHandoff(marker + '{')).toThrow();
  expect(() => parseWebDavHandoff(createWebDavHandoff({ endpoint }) + '\n')).toThrow();
  expect(() => parseWebDavHandoff('ClassMemo-WebDAV/2 {}')).toThrow();
  expect(() => createWebDavHandoff({ endpoint, prefix: 'a'.repeat(4100) })).toThrow();
});
