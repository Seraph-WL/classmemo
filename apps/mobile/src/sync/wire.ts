import type { CryptoAccess } from "../data/contracts";
import { sha256 } from "@noble/hashes/sha2.js";
import { hmac } from "@noble/hashes/hmac.js";
import { pbkdf2Async } from "@noble/hashes/pbkdf2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { base64 } from "@scure/base";
export const utf8 = utf8ToBytes;
export const decodeText = (bytes: Uint8Array) =>
  new TextDecoder().decode(bytes);
export const digest = (bytes: Uint8Array) => bytesToHex(sha256(bytes));
export const toBase64 = (bytes: Uint8Array) => base64.encode(bytes);
export const fromBase64 = (value: string) => base64.decode(value);
export class EnvelopeCodec {
  private readonly salt: Uint8Array;
  private readonly keys = new Map<string, Promise<Uint8Array>>();
  constructor(
    private readonly crypto: CryptoAccess,
    private readonly passphrase: string,
  ) {
    this.salt = crypto.randomBytes(16);
  }
  private derived(salt: Uint8Array): Promise<Uint8Array> {
    const id = toBase64(salt);
    let key = this.keys.get(id);
    if (!key) {
      if (this.keys.size >= 256)
        this.keys.delete(this.keys.keys().next().value!);
      key = pbkdf2Async(sha256, utf8(this.passphrase), salt, {
        c: 210000,
        dkLen: 32,
        asyncTick: 10,
      });
      this.keys.set(id, key);
    }
    return key;
  }
  async encode(key: string, plain: Uint8Array): Promise<Uint8Array> {
    const envelope: Record<string, unknown> = {
      schemaVersion: 1,
      encoding: "base64",
      sha256: digest(plain),
    };
    if (!this.passphrase) {
      envelope.encryption = "none";
      envelope.payload = toBase64(plain);
    } else {
      const nonce = this.crypto.randomBytes(12);
      const ciphertext = await this.crypto.encrypt(
        plain,
        await this.derived(this.salt),
        nonce,
        utf8(`classmemo-sync-v1:${key}`),
      );
      Object.assign(envelope, {
        encryption: "aes-256-gcm",
        kdf: "pbkdf2-sha256",
        iterations: 210000,
        salt: toBase64(this.salt),
        nonce: toBase64(nonce),
        payload: toBase64(ciphertext),
      });
    }
    return utf8(JSON.stringify(envelope));
  }
  async decode(key: string, bytes: Uint8Array): Promise<Uint8Array> {
    let e: any;
    try {
      e = JSON.parse(decodeText(bytes));
    } catch {
      throw new Error("远端对象不是ClassMemo同步数据");
    }
    if (
      e.schemaVersion !== 1 ||
      e.encoding !== "base64" ||
      typeof e.payload !== "string"
    )
      throw new Error("不支持的同步格式版本");
    let plain: Uint8Array;
    if (e.encryption === "none") {
      if (this.passphrase)
        throw new Error("此远端工作区未加密，请使用新的空前缀启用加密");
      plain = fromBase64(e.payload);
    } else if (e.encryption === "aes-256-gcm") {
      if (!this.passphrase) throw new Error("请输入此工作区的加密口令");
      if (e.kdf !== "pbkdf2-sha256" || e.iterations !== 210000)
        throw new Error("不支持的加密派生参数");
      const salt = fromBase64(e.salt),
        nonce = fromBase64(e.nonce);
      if (salt.length !== 16 || nonce.length !== 12)
        throw new Error("加密对象参数无效");
      try {
        plain = await this.crypto.decrypt(
          fromBase64(e.payload),
          await this.derived(salt),
          nonce,
          utf8(`classmemo-sync-v1:${key}`),
        );
      } catch {
        throw new Error("无法解密远端数据：口令错误或数据损坏");
      }
    } else throw new Error("不支持的加密模式");
    if (digest(plain) !== e.sha256) throw new Error("远端对象完整性校验失败");
    return plain;
  }
}
export const encodeUri = (s: string) =>
  encodeURIComponent(s).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
export function signS3(
  method: string,
  url: URL,
  body: Uint8Array,
  date: string,
  access: string,
  secret: string,
  region: string,
): Record<string, string> {
  const hash = digest(body);
  const query = [...url.searchParams]
    .map(([k, v]) => [encodeUri(k), encodeUri(v)])
    .sort(([ak, av], [bk, bv]) =>
      ak < bk ? -1 : ak > bk ? 1 : av < bv ? -1 : av > bv ? 1 : 0,
    )
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
  const headers = `host:${url.host}\nx-amz-content-sha256:${hash}\nx-amz-date:${date}\n`;
  const canonical = `${method}\n${url.pathname}\n${query}\n${headers}\nhost;x-amz-content-sha256;x-amz-date\n${hash}`;
  const day = date.slice(0, 8);
  const scope = `${day}/${region}/s3/aws4_request`;
  const mac = (k: Uint8Array, t: string) => hmac(sha256, k, utf8(t));
  const signing = mac(
    mac(mac(mac(utf8(`AWS4${secret}`), day), region), "s3"),
    "aws4_request",
  );
  const signature = bytesToHex(
    mac(
      signing,
      `AWS4-HMAC-SHA256\n${date}\n${scope}\n${digest(utf8(canonical))}`,
    ),
  );
  return {
    "x-amz-date": date,
    "x-amz-content-sha256": hash,
    Authorization: `AWS4-HMAC-SHA256 Credential=${access}/${scope},SignedHeaders=host;x-amz-content-sha256;x-amz-date,Signature=${signature}`,
  };
}
