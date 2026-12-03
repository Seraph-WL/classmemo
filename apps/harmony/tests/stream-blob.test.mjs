import test from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { mkdtemp, open, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runInThisContext } from 'node:vm';
import ts from 'typescript';

test('attachment envelopes over 50 MiB stream in bounded chunks and compare against a peer envelope', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'cm-ark-blob-'));
  const path = join(temp, 'class.aac');
  try {
    const handles = new Map();
    const fs = {
      OpenMode: {READ_ONLY:'r'},
      async open(path, mode) { const f = await open(path, mode); handles.set(f.fd, f); return f; },
      async read(fd, buffer, {length}) { return (await handles.get(fd).read(new Uint8Array(buffer), 0, length, null)).bytesRead; },
      close: f => f.close()
    };
    const modules = {
      '@kit.CoreFileKit': {fileIo:fs},
      '@kit.ArkTS': {util: {
        TextEncoder: class {encodeInto(s){return new TextEncoder().encode(s);}}, TextDecoder: { create: () => ({decodeWithStream: bytes => new TextDecoder().decode(bytes)}) },
        Base64Helper: class {encodeToStringSync(bytes) { return Buffer.from(bytes).toString('base64'); }}
      }},
      '@kit.CryptoArchitectureKit': {cryptoFramework:{createMd() {
        const h = createHash('sha256'); return {update: ({data}) => h.update(data), digest: () => ({data: h.digest()})};
      }}}
    };
    const url = new URL('../entry/src/main/ets/data/StreamBlob.ets', import.meta.url);
    const code = ts.transpileModule(await readFile(url, 'utf8'), {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
    const api = {};
    runInThisContext('(function(exports, require){' + code + '\n})')(api, id => modules[id]);
    const size = 40 * 1024 * 1024 + 17;
    const block = randomBytes(64 * 1024), digest = createHash('sha256');
    const file = await open(path, 'wx');
    try {
      for (let i=0; i<size; i+=block.length) {
        const chunk = block.subarray(0, Math.min(size - i, block.length));
        digest.update(chunk); await file.writeFile(chunk);
      }
    } finally { await file.close(); }
    const hash = digest.digest('hex');
    const key = randomBytes(32), nonce = randomBytes(12);
    const cipher = () => {
      const engine = createCipheriv('aes-256-gcm', key, nonce);
      engine.setAAD(Buffer.from('classmemo-sync-v1:blobs/' + hash + '.bin'));
      return {update: ({data}) => ({data:engine.update(data)}), doFinal: () => ({data:Buffer.concat([engine.final(),engine.getAuthTag()])})};
    };
    const reader = new api.ReceivedBlob(size);
    let bytes = 0;
    // Peers can write the payload before all other fields. Split even the key and its delimiter.
    for (const part of ['{"pay','load"',':','"']) await reader.accept(new TextEncoder().encode(part).buffer);
    await api.encodeFile(path,size,hash,cipher(), async ascii => {
      bytes += ascii.length;
      assert.ok(ascii.length <= 256 * 1024 + 4);
      await reader.accept(new TextEncoder().encode(ascii).buffer);
    });
    await reader.accept(new TextEncoder().encode('","sha256":"' + hash + '","schemaVersion":1,"encoding":"base64","encryption":"aes-256-gcm"}').buffer);
    assert.equal(bytes, Math.ceil((size + 16)/3)*4);
    assert.equal(reader.envelope().sha256, hash);
    assert.equal(await reader.payloadHash(), await api.encodedHash(path, size, hash, cipher()));
    const short = new api.ReceivedBlob(10);
    await assert.rejects(short.accept(new Uint8Array(65536).buffer), /大小不符/);
  } finally { await rm(temp, {recursive:true,force:true}); }
});
