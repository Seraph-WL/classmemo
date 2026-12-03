const marker = 'ClassMemo-WebDAV/';
const header = marker + '1 ';
const maxLength = 4096;
const controlChars = /[\u0000-\u001f\u007f]/;
const invalidConnection = '手机连接信息格式有误，请从电脑的同步设置重新复制。';

type WebDavLocation = { endpoint: string; prefix: string };

function location(endpoint: string, prefix: string): WebDavLocation {
  const raw = endpoint.trim();
  if (!/^https:\/\/[^/]/i.test(raw) || /[?#\\]/.test(raw) || controlChars.test(endpoint)) {
    throw new Error('手机连接需要不含账号、查询参数和片段的 HTTPS 地址。');
  }
  let server: URL;
  try {
    server = new URL(raw);
  } catch {
    throw new Error('WebDAV 地址格式有误。');
  }
  if (!server.hostname || server.username || server.password || /^https:\/\/[^/]*@/i.test(raw)) {
    throw new Error('请在地址中只填写 WebDAV 服务器，账号和密码在手机上单独填写。');
  }
  if (/^(localhost\.?|127\.[\d.]+|\[::1\])$/i.test(server.hostname)) {
    throw new Error('这个地址只指向本机，请使用手机也能访问的 WebDAV 地址。');
  }
  const directory = prefix.trim().replace(/^\/+|\/+$/g, '');
  // A percent sign may be part of a teacher's folder name. Inspect encoded path
  // separators and dot segments while keeping the actual folder spelling intact.
  const decoded = directory.replace(/%([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  if (controlChars.test(prefix) || controlChars.test(decoded) || decoded.includes('\\') ||
      /(^|\/)\.{1,2}($|\/)/.test(decoded) || directory.includes('//')) {
    throw new Error('同步目录格式有误，请检查电脑上的目录设置。');
  }
  return { endpoint: server.href.replace(/\/+$/, ''), prefix: directory };
}

export function createWebDavHandoff(config: { endpoint: string; prefix?: string }): string {
  // Only these two fields ever leave the saved configuration.
  const value = location(config.endpoint, config.prefix ?? '');
  if (config.prefix !== undefined && value.prefix !== config.prefix.replace(/^\/+|\/+$/g, '')) {
    throw new Error('同步目录首尾有空格，请在电脑核对后再复制。');
  }
  const text = header + JSON.stringify(value);
  if (text.length > maxLength) throw new Error('连接信息过长，请在手机上手动填写。');
  return text;
}

export function parseWebDavHandoff(input: string): WebDavLocation | null {
  const text = input.trim();
  if (!text.startsWith(marker)) return null;
  if (!text.startsWith(header) || input.length > maxLength || controlChars.test(input)) throw new Error(invalidConnection);
  let value: unknown;
  try {
    value = JSON.parse(text.slice(header.length));
  } catch {
    throw new Error(invalidConnection);
  }
  if (typeof value !== 'object' || value === null || Object.keys(value).length !== 2 ||
      !('endpoint' in value) || typeof value.endpoint !== 'string' ||
      !('prefix' in value) || typeof value.prefix !== 'string') throw new Error(invalidConnection);
  return location(value.endpoint, value.prefix);
}
