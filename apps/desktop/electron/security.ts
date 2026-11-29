import { isRpcMethod } from '@classmemo/shared';

const NATIVE_ONLY = new Set(['attachments.import', 'workspace.importLegacy']);
export function assertRendererRequest(method: unknown, params: unknown): asserts method is string {
  if (!isRpcMethod(method) || NATIVE_ONLY.has(method)) throw new Error('此操作需要通过应用的原生入口执行。');
  if (params === null || typeof params !== 'object' || Array.isArray(params)) throw new Error('请求参数无效。');
  if (method === 'workspace.backup' && Object.keys(params).length > 0) throw new Error('备份位置只能通过系统目录选择器指定。');
  let serialized: string;
  try { serialized = JSON.stringify(params); } catch { throw new Error('请求参数无法序列化。'); }
  const limit = method === 'entity.batch' || method === 'ai.complete' ? 7 * 1024 * 1024 : 2_000_000;
  if (Buffer.byteLength(serialized, 'utf8') > limit) throw new Error('内容过大，请通过文件导入。');
}
export function isTrustedSender(sender: string, appUrl: string): boolean {
  try {
    const actual = new URL(sender), allowed = new URL(appUrl);
    if (actual.username || actual.password) return false;
    if (allowed.protocol === 'file:') return actual.protocol === 'file:' && actual.pathname === allowed.pathname;
    return actual.origin === allowed.origin && ['http:', 'https:'].includes(allowed.protocol);
  } catch { return false; }
}
export function assertExternalUrl(input: string): string {
  const url = new URL(input);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('只能打开有效的 HTTPS 链接。');
  return url.toString();
}
export function isAttachmentId(id: string): boolean { return /^[a-zA-Z0-9_-]{1,100}$/.test(id); }
