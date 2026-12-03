import { cryptoFramework } from '@kit.CryptoArchitectureKit';
import { util, url } from '@kit.ArkTS';
import { rcp } from '@kit.RemoteCommunicationKit';
import { fileIo as fs } from '@kit.CoreFileKit';
import { BlobEnvelope, encodeFile, encodedHash, MediaProblem, ReceivedBlob, writeAll } from './StreamBlob';

export interface DavSettings {
  endpoint: string;
  prefix: string;
  username: string;
  password: string;
  passphrase: string;
}

export function utf8(text: string): Uint8Array { return text.length ? new util.TextEncoder().encodeInto(text) : new Uint8Array(0); }
export function asText(bytes: Uint8Array): string { return util.TextDecoder.create('utf-8').decodeWithStream(bytes); }
const b64 = new util.Base64Helper();

export function normalize(config: DavSettings): DavSettings {
  const endpoint = config.endpoint.trim().replace(/\/+$/, '');
  const prefix = config.prefix.trim().replace(/^\/+|\/+$/g, '');
  if (!endpoint || !/^https?:\/\//i.test(endpoint)) throw new Error('请输入电脑使用的 WebDAV 地址。');
  let location: url.URL;
  try { location = new url.URL(endpoint); } catch (_) { throw new Error('WebDAV 地址格式不正确。'); }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  if ((location.protocol !== 'https:' && !(local && location.protocol === 'http:')) ||
    location.username || location.password || location.search || location.hash) {
    throw new Error('请输入 HTTPS 地址，账号和密码请填在各自的输入框。');
  }
  for (const part of prefix.split('/')) {
    if (part === '.' || part === '..' || /[\\\u0000-\u001f]/.test(part)) throw new Error('同步目录名称无效。');
  }
  return {endpoint: location.toString().replace(/\/+$/, ''), prefix: prefix, username: config.username, password: config.password, passphrase: config.passphrase};
}

async function digest(bytes: Uint8Array): Promise<string> {
  const md = cryptoFramework.createMd('SHA256');
  await md.update({data: bytes});
  const hash = await md.digest();
  return Array.from(hash.data).map((n: number) => n.toString(16).padStart(2, '0')).join('');
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const result = new Uint8Array(a.length + b.length);
  result.set(a); result.set(b, a.length); return result;
}

// Matches the desktop's classmemo-sync v1 envelope, including the object's path as GCM AAD.
class Codec {
  private salt: Uint8Array = cryptoFramework.createRandom().generateRandomSync(16).data;
  private keys: Map<string, cryptoFramework.SymKey> = new Map();
  private password: string;
  constructor(password: string) { this.password = password; }

  private async key(salt: Uint8Array): Promise<cryptoFramework.SymKey> {
    const id = b64.encodeToStringSync(salt);
    const known = this.keys.get(id);
    if (known) return known;
    const params: cryptoFramework.PBKDF2Spec = {
      algName: 'PBKDF2', password: utf8(this.password), salt: salt, iterations: 210000, keySize: 32
    };
    const raw = await cryptoFramework.createKdf('PBKDF2|SHA256').generateSecret(params);
    try {
      const key = await cryptoFramework.createSymKeyGenerator('AES256').convertKey(raw);
      this.keys.set(id, key);
      return key;
    } finally { raw.data.fill(0); }
  }

  dispose(): void { this.keys.forEach((key: cryptoFramework.SymKey) => key.clearMem()); this.keys.clear(); }

  newBlob(sha256: string): BlobEnvelope {
    const env: BlobEnvelope = {schemaVersion: 1, encoding: 'base64', sha256: sha256, encryption: 'none', payload: ''};
    if (this.password) {
      env.encryption = 'aes-256-gcm'; env.kdf = 'pbkdf2-sha256'; env.iterations = 210000;
      env.salt = b64.encodeToStringSync(this.salt);
      env.nonce = b64.encodeToStringSync(cryptoFramework.createRandom().generateRandomSync(12).data);
    }
    return env;
  }

  async blobCipher(path: string, env: BlobEnvelope, expectedHash: string): Promise<cryptoFramework.Cipher | null> {
    if (env.schemaVersion !== 1 || env.encoding !== 'base64' || env.sha256 !== expectedHash) throw new MediaProblem('远端附件信息与本机不符。');
    if (env.encryption === 'none' && !this.password) return null;
    if (!this.password || env.encryption !== 'aes-256-gcm' || env.kdf !== 'pbkdf2-sha256' || env.iterations !== 210000 || !env.salt || !env.nonce)
      throw new MediaProblem('远端附件的加密格式不符。');
    const salt = b64.decodeSync(env.salt), nonce = b64.decodeSync(env.nonce);
    if (salt.length !== 16 || nonce.length !== 12) throw new MediaProblem('远端附件缺少有效的加密参数。');
    const cipher = cryptoFramework.createCipher('AES256|GCM|NoPadding');
    const params: cryptoFramework.GcmParamsSpec = {
      algName: 'GcmParamsSpec', iv: {data: nonce}, aad: {data: utf8('classmemo-sync-v1:' + path)}, authTag: {data: new Uint8Array(16)}
    };
    await cipher.init(cryptoFramework.CryptoMode.ENCRYPT_MODE, await this.key(salt), params);
    return cipher;
  }

  private async crypt(path: string, body: Uint8Array, salt: Uint8Array, nonce: Uint8Array, encrypt: boolean): Promise<Uint8Array> {
    if (salt.length !== 16 || nonce.length !== 12 || (!encrypt && body.length < 16)) throw new Error('加密对象不完整。');
    const cipher = cryptoFramework.createCipher('AES256|GCM|NoPadding');
    const tag = encrypt ? new Uint8Array(16) : body.slice(-16);
    const params: cryptoFramework.GcmParamsSpec = {
      algName: 'GcmParamsSpec', iv: { data: nonce }, aad: { data: utf8('classmemo-sync-v1:' + path) }, authTag: { data: tag }
    };
    await cipher.init(encrypt ? cryptoFramework.CryptoMode.ENCRYPT_MODE : cryptoFramework.CryptoMode.DECRYPT_MODE, await this.key(salt), params);
    const input = encrypt ? body : body.subarray(0, body.length - 16);
    const output = input.length ? (await cipher.update({data: input})).data : new Uint8Array();
    const final = await cipher.doFinal(null);
    return concat(output, final ? final.data : new Uint8Array());
  }

  async encode(path: string, body: Uint8Array): Promise<string> {
    const env: BlobEnvelope = {schemaVersion: 1, encoding: 'base64', sha256: await digest(body), encryption: 'none', payload: ''};
    let bytes = body;
    if (this.password) {
      const nonce = cryptoFramework.createRandom().generateRandomSync(12).data;
      bytes = await this.crypt(path, body, this.salt, nonce, true);
      env.encryption = 'aes-256-gcm'; env.kdf = 'pbkdf2-sha256'; env.iterations = 210000;
      env.salt = b64.encodeToStringSync(this.salt); env.nonce = b64.encodeToStringSync(nonce);
    }
    env.payload = b64.encodeToStringSync(bytes);
    return JSON.stringify(env);
  }

  async decode(path: string, bytes: Uint8Array): Promise<Uint8Array> {
    let env: BlobEnvelope;
    try { env = JSON.parse(asText(bytes)) as BlobEnvelope; } catch (_) { throw new Error('远端文件不是 ClassMemo 同步数据。'); }
    if (!env || env.schemaVersion !== 1 || env.encoding !== 'base64' || typeof env.payload !== 'string') throw new Error('远端同步格式不受支持。');
    let body = b64.decodeSync(env.payload);
    if (env.encryption === 'aes-256-gcm') {
      if (!this.password) throw new Error('请输入电脑上此同步空间的加密口令。');
      if (env.kdf !== 'pbkdf2-sha256' || env.iterations !== 210000 || !env.salt || !env.nonce) throw new Error('加密配置格式无效。');
      try { body = await this.crypt(path, body, b64.decodeSync(env.salt), b64.decodeSync(env.nonce), false); }
      catch (_) { throw new Error('无法解密，请检查同步口令。'); }
    } else if (env.encryption !== 'none' || this.password) { throw new Error('请使用与电脑相同的加密设置。'); }
    if (await digest(body) !== env.sha256) throw new Error('同步文件校验失败，请检查远端文件。');
    return body;
  }
}

interface Manifest { protocol: string; schemaVersion: number; format: string; }
// Rust and ArkTS can serialize the same JSON object with different member order.
// Every member still participates in an immutable-object comparison.
function canonical(value: Object | null): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + (value as Object[]).map((item: Object) => canonical(item)).join(',') + ']';
  const record = value as Record<string, Object>;
  return '{' + Object.keys(record).sort().map((key: string) => JSON.stringify(key) + ':' + canonical(record[key])).join(',') + '}';
}
export class SyncSpace {
  private session: rcp.Session;
  private codec: Codec;
  private base: string;
  private auth: string;

  static async clearInterruptedUploads(cacheDir: string): Promise<void> {
    try {
      const files = await fs.listFile(cacheDir);
      for (const file of files) {
        if (/^classmemo-dav-upload-[a-f0-9-]{36}\.tmp$/.test(file)) await fs.unlink(cacheDir + '/' + file);
      }
    } catch (_) { /* Cache cleanup must not prevent offline capture. */ }
  }

  constructor(config: DavSettings) {
    const checked = normalize(config);
    const folder = checked.prefix.split('/').filter((part: string) => !!part).map((part: string) => encodeURIComponent(part)).join('/');
    this.base = checked.endpoint + (folder ? '/' + folder : '');
    this.auth = checked.username || checked.password ? 'Basic ' + b64.encodeToStringSync(utf8(checked.username + ':' + checked.password)) : '';
    this.codec = new Codec(checked.passphrase);
    this.session = rcp.createSession({requestConfiguration: {transfer: {autoRedirect: false, timeout: {connectMs: 12000, transferMs: 90000}}}});
  }

  private async request(path: string, method: rcp.HttpMethod, payload?: rcp.RequestContent, receiver?: rcp.IncomingDataCallback): Promise<rcp.Response> {
    const headers: rcp.RequestHeaders = {};
    if (this.auth) headers['Authorization'] = this.auth;
    if (method === 'PUT') {
      headers['If-None-Match'] = '*'; headers['Content-Type'] = 'application/json';
    }
    let result: rcp.Response;
    const request = new rcp.Request(this.base + '/' + path, method, headers, payload);
    if (receiver) request.destination = receiver;
    try { result = await this.session.fetch(request); }
    catch (_) { throw new Error('无法连接同步空间，请检查网络和地址后重试。'); }
    if ([401, 403].includes(result.statusCode)) throw new Error('同步空间拒绝访问，请检查账号、密码和写入权限。');
    return result;
  }

  private async get(path: string): Promise<Uint8Array | null> {
    const response = await this.request(path, 'GET');
    if (response.statusCode === 404) return null;
    if (response.statusCode !== 200 || !response.body) throw new Error('读取同步空间失败（HTTP ' + response.statusCode + '）。');
    return this.codec.decode(path, new Uint8Array(response.body));
  }

  async verify(): Promise<void> {
    const data = await this.get('manifest.json');
    if (!data) throw new Error('找不到同步空间。请先在电脑完成一次同步，再核对地址和目录。');
    const m = JSON.parse(asText(data)) as Manifest;
    if (m.protocol !== 'classmemo-sync' || m.schemaVersion !== 1 || m.format !== 'immutable-changes') throw new Error('请选择与电脑相同的 ClassMemo 工作区。');
  }

  async putFile(key: string, path: string, size: number, sha256: string, cacheDir: string): Promise<void> {
    const verifyExisting = async (): Promise<boolean> => {
      const reader = new ReceivedBlob(size);
      let parseError = '';
      const response = await this.request(key, 'GET', undefined, async (bytes: ArrayBuffer): Promise<void> => {
        if (!parseError) {
          try { await reader.accept(bytes); }
          catch (error) { parseError = (error as Error).message || '附件数据格式无效。'; }
        }
      });
      if (response.statusCode === 404) return false;
      if (response.statusCode !== 200) throw new Error('无法读取远端附件（HTTP ' + response.statusCode + '）。');
      if (parseError) throw new MediaProblem(parseError);
      try {
        const cipher = await this.codec.blobCipher(key, reader.envelope(), sha256);
        if (await encodedHash(path, size, sha256, cipher) !== await reader.payloadHash()) throw new Error('附件校验失败。');
      } catch (_) { throw new MediaProblem('远端附件与本机不符，请在详情中导出原件。'); }
      return true;
    };
    if (await verifyExisting()) return;
    const env = this.codec.newBlob(sha256);
    const cipher = await this.codec.blobCipher(key, env, sha256);
    const stagingPath = cacheDir + '/classmemo-dav-upload-' + util.generateRandomUUID() + '.tmp';
    try {
      try {
        const file = await fs.open(stagingPath, fs.OpenMode.CREATE | fs.OpenMode.TRUNC | fs.OpenMode.WRITE_ONLY);
        try {
          // payload is placed last to allow streaming without a second copy.
          const header = JSON.stringify(env).replace(/,"payload":""/, '');
          await writeAll(file, header.slice(0, -1) + ',"payload":"');
          await encodeFile(path, size, sha256, cipher, (ascii: string) => writeAll(file, ascii));
          await writeAll(file, '"}');
        } finally { await fs.close(file); }
      } catch (_) { throw new MediaProblem('无法准备附件，请检查原件和手机空间，也可在详情中导出原件。'); }
      const response = await this.request(key, 'PUT', new rcp.UploadFromFile(stagingPath));
      if (response.statusCode >= 200 && response.statusCode < 300) return;
      if ((response.statusCode === 409 || response.statusCode === 412) && await verifyExisting()) return;
      if (response.statusCode === 413) throw new MediaProblem('同步空间限制附件大小，请在详情中导出原件。');
      throw new Error('同步空间未能保存附件（HTTP ' + response.statusCode + '）。');
    } finally { await fs.unlink(stagingPath).catch(() => {}); }
  }

  async put(path: string, bytes: Uint8Array): Promise<void> {
    const existing = await this.get(path);
    if (existing) { await this.compare(path, existing, bytes); return; }
    const result = await this.request(path, 'PUT', await this.codec.encode(path, bytes));
    if (result.statusCode >= 200 && result.statusCode < 300) return;
    if (result.statusCode === 409 || result.statusCode === 412) {
      const prior = await this.get(path);
      if (prior) { await this.compare(path, prior, bytes); return; }
      throw new Error('远端写入未完成，请重试。');
    }
    throw new Error('同步空间未能保存记录（HTTP ' + result.statusCode + '）。');
  }

  private async compare(path: string, existing: Uint8Array, bytes: Uint8Array): Promise<void> {
    const equal = path.endsWith('.json') ?
      canonical(JSON.parse(asText(existing))) === canonical(JSON.parse(asText(bytes))) :
      await digest(existing) === await digest(bytes);
    if (!equal) throw new Error('远端已有不同内容，已保留本机记录。');
  }

  close(): void { this.session.close(); this.codec.dispose(); }
}
