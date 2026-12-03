import { fileIo as fs } from '@kit.CoreFileKit';
import { cryptoFramework } from '@kit.CryptoArchitectureKit';
import { util } from '@kit.ArkTS';

export class MediaProblem extends Error {}
export interface BlobEnvelope {
  schemaVersion: number; encoding: string; sha256: string; encryption: string; payload: string;
  salt?: string; nonce?: string; iterations?: number; kdf?: string;
}

const blockBytes = 192 * 1024;
const base64 = new util.Base64Helper();
const encoder = new util.TextEncoder();
function hex(bytes: Uint8Array): string { return Array.from(bytes).map((n: number) => n.toString(16).padStart(2, '0')).join(''); }

// Parse the JSON surrounding a base64 payload without retaining the payload. Each
// supported writer (Rust, Expo, ArkTS) emits ordinary RFC4648 base64 without escapes.
export class ReceivedBlob {
  private head: string = '';
  private tail: string = '';
  private inPayload: boolean = false;
  private finished: boolean = false;
  private seen: number = 0;
  private max: number;
  private hash: cryptoFramework.Md = cryptoFramework.createMd('SHA256');
  constructor(size: number) { this.max = Math.ceil((size + 16) / 3) * 4 + 8192; }

  async accept(buffer: ArrayBuffer): Promise<void> {
    this.seen += buffer.byteLength;
    if (this.seen > this.max) throw new MediaProblem('远端附件大小不符，本机原件已保留。');
    const bytes = new Uint8Array(buffer);
    for (let index = 0; index < bytes.length; index += blockBytes) {
      let part = util.TextDecoder.create('utf-8').decodeWithStream(bytes.subarray(index, index + blockBytes));
      if (!this.inPayload) {
        part = this.head + part;
        const match = /"payload"\s*:\s*"/.exec(part);
        if (!match) {
          if (part.length > 8192) throw new MediaProblem('远端附件格式无效。');
          this.head = part; continue;
        }
        const start = match.index + match[0].length;
        this.head = part.slice(0, start);
        if (this.head.length > 8192) throw new MediaProblem('远端附件格式无效。');
        part = part.slice(start); this.inPayload = true;
      }
      if (!this.finished) {
        const end = part.indexOf('"');
        const data = end < 0 ? part : part.slice(0, end);
        if (data) await this.hash.update({data: encoder.encodeInto(data)});
        if (end < 0) continue;
        this.finished = true; part = part.slice(end);
      }
      this.tail += part;
      if (this.tail.length > 8192) throw new MediaProblem('远端附件格式无效。');
    }
  }

  envelope(): BlobEnvelope {
    if (!this.finished) throw new MediaProblem('远端附件不完整。');
    return JSON.parse(this.head + this.tail) as BlobEnvelope;
  }
  async payloadHash(): Promise<string> { return hex((await this.hash.digest()).data); }
}

export async function writeAll(file: fs.File, ascii: string): Promise<void> {
  let index = 0;
  while (index < ascii.length) {
    const count = await fs.write(file.fd, ascii.slice(index));
    if (count <= 0) throw new MediaProblem('未能暂存待发送文件，请检查手机可用空间。');
    index += count;
  }
}

// Feed each byte into the cipher once. A partial base64 group is carried across
// blocks so the on-wire format remains identical to encoding the whole buffer.
export async function encodeFile(path: string, size: number, expectedHash: string, cipher: cryptoFramework.Cipher | null,
  emit: (ascii: string) => Promise<void>): Promise<void> {
  const raw = cryptoFramework.createMd('SHA256');
  let carry = new Uint8Array();
  const append = async (bytes: Uint8Array): Promise<void> => {
    const chunk = new Uint8Array(carry.length + bytes.length);
    chunk.set(carry); chunk.set(bytes, carry.length);
    const complete = chunk.length - chunk.length % 3;
    if (complete) await emit(base64.encodeToStringSync(chunk.subarray(0, complete)));
    carry = chunk.slice(complete);
  };
  const file = await fs.open(path, fs.OpenMode.READ_ONLY);
  try {
    const block = new ArrayBuffer(blockBytes);
    let total = 0;
    while (total < size) {
      const count = await fs.read(file.fd, block, {length: Math.min(size - total, blockBytes)});
      if (!count) throw new MediaProblem('附件已改变，请导出原件后重试。');
      total += count;
      const bytes = new Uint8Array(block, 0, count);
      await raw.update({data: bytes});
      await append(cipher ? (await cipher.update({data: bytes})).data : bytes);
    }
    if (hex((await raw.digest()).data) !== expectedHash) throw new MediaProblem('附件与原件不一致，请从本机重新导入。');
    if (cipher) await append((await cipher.doFinal(null)).data);
    if (carry.length) await emit(base64.encodeToStringSync(carry));
  } finally { await fs.close(file); }
}

export async function encodedHash(path: string, size: number, sha256: string, cipher: cryptoFramework.Cipher | null): Promise<string> {
  const md = cryptoFramework.createMd('SHA256');
  await encodeFile(path, size, sha256, cipher, async (ascii: string) => { await md.update({data: encoder.encodeInto(ascii)}); });
  return hex((await md.digest()).data);
}
