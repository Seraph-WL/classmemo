import { url } from '@kit.ArkTS';

export interface WebDavLocation { endpoint: string; prefix: string; }

const marker = 'ClassMemo-WebDAV/';
const header = marker + '1 ';
const controls = /[\u0000-\u001f\u007f]/;
const invalid = '手机连接信息格式有误，请从电脑的同步设置重新复制。';

// Keep the import contract in sync with packages/shared/src/webdav-handoff.ts.
// Manual configuration has separate rules, including emulator-local addresses.
export function parseWebDavHandoff(input: string): WebDavLocation | null {
  const text = input.trim();
  if (!text.startsWith(marker)) return null;
  if (!text.startsWith(header) || input.length > 4096 || controls.test(input)) throw new Error(invalid);
  let value: WebDavLocation;
  try { value = JSON.parse(text.slice(header.length)) as WebDavLocation; }
  catch (_) { throw new Error(invalid); }
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 2 ||
    typeof value.endpoint !== 'string' || typeof value.prefix !== 'string') throw new Error(invalid);

  const raw = value.endpoint.trim();
  if (!/^https:\/\/[^/]/i.test(raw) || /[?#\\]/.test(raw) || controls.test(value.endpoint) || /^https:\/\/[^/]*@/i.test(raw)) {
    throw new Error('手机连接需要不含账号、查询参数和片段的 HTTPS 地址。');
  }
  let server: url.URL;
  try { server = new url.URL(raw); }
  catch (_) { throw new Error('WebDAV 地址格式有误。'); }
  if (!server.hostname || server.username || server.password) throw new Error('WebDAV 地址格式有误。');
  if (/^(localhost\.?|127\.[\d.]+|\[::1\])$/i.test(server.hostname)) {
    throw new Error('这个地址只指向本机，请使用手机也能访问的 WebDAV 地址。');
  }
  const prefix = value.prefix.trim().replace(/^\/+|\/+$/g, '');
  const decoded = prefix.replace(/%([0-9a-f]{2})/gi, (match: string, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  if (controls.test(value.prefix) || controls.test(decoded) || decoded.includes('\\') ||
    /(^|\/)\.{1,2}($|\/)/.test(decoded) || prefix.includes('//')) {
    throw new Error('同步目录格式有误，请检查电脑上的目录设置。');
  }
  return { endpoint: server.toString().replace(/\/+$/, ''), prefix: prefix };
}
