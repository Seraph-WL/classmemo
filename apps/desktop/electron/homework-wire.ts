import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export const HOMEWORK_PORT = 42937;
export const homeworkPath = '/classmemo/homework/';
export const grantId = (id: unknown): id is string => typeof id === 'string' && /^[a-f0-9]{32}$/.test(id);
export function seal(key: string, context: string, value: unknown) {
  const iv = randomBytes(12),
    cipher = createCipheriv('aes-256-gcm', Buffer.from(key, 'base64url'), iv);
  cipher.setAAD(Buffer.from(context));
  const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url');
}
export function unseal(key: string, context: string, payload: string) {
  const buf = Buffer.from(payload, 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(key, 'base64url'), buf.subarray(0, 12));
  decipher.setAuthTag(buf.subarray(12, 28));
  decipher.setAAD(Buffer.from(context));
  return JSON.parse(Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString('utf8'));
}
