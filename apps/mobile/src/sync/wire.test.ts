import { test } from "node:test";
import assert from "node:assert/strict";
import {
  randomBytes,
  randomUUID,
  createCipheriv,
  createDecipheriv,
  pbkdf2Sync,
  createHash,
} from "node:crypto";
import { EnvelopeCodec, signS3 } from "./wire";
import type { CryptoAccess } from "../data/contracts";
const driver: CryptoAccess = {
  uuid: randomUUID,
  randomBytes: (n) => new Uint8Array(randomBytes(n)),
  encrypt: async (p, k, n, a) => {
    const c = createCipheriv("aes-256-gcm", k, n);
    c.setAAD(a);
    return new Uint8Array(
      Buffer.concat([c.update(p), c.final(), c.getAuthTag()]),
    );
  },
  decrypt: async (p, k, n, a) => {
    const c = createDecipheriv("aes-256-gcm", k, n);
    c.setAAD(a);
    c.setAuthTag(p.slice(-16));
    return new Uint8Array(
      Buffer.concat([c.update(p.slice(0, -16)), c.final()]),
    );
  },
};
test("mobile encrypted envelopes interoperate with independent standard crypto and authenticate paths", async () => {
  const codec = new EnvelopeCodec(driver, "测试 passphrase");
  const text = new TextEncoder().encode("原始课堂记录");
  const envelope = JSON.parse(
    new TextDecoder().decode(await codec.encode("changes/record.json", text)),
  );
  const key = pbkdf2Sync(
    "测试 passphrase",
    Buffer.from(envelope.salt, "base64"),
    210000,
    32,
    "sha256",
  );
  const bytes = Buffer.from(envelope.payload, "base64");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(envelope.nonce, "base64"),
  );
  decipher.setAAD(Buffer.from("classmemo-sync-v1:changes/record.json"));
  decipher.setAuthTag(bytes.subarray(-16));
  assert.equal(
    Buffer.concat([
      decipher.update(bytes.subarray(0, -16)),
      decipher.final(),
    ]).toString(),
    "原始课堂记录",
  );
  assert.equal(
    envelope.sha256,
    createHash("sha256").update(text).digest("hex"),
  );
  const encoded = new TextEncoder().encode(JSON.stringify(envelope));
  assert.deepEqual(await codec.decode("changes/record.json", encoded), text);
  await assert.rejects(codec.decode("changes/other.json", encoded));
  await assert.rejects(
    new EnvelopeCodec(driver, "wrong").decode("changes/record.json", encoded),
  );
  const second = JSON.parse(
    new TextDecoder().decode(await codec.encode("changes/other.json", text)),
  );
  assert.equal(second.salt, envelope.salt);
  assert.notEqual(second.nonce, envelope.nonce);
});
test("mobile plain envelopes reject tampering and accidental downgrade", async () => {
  const codec = new EnvelopeCodec(driver, "");
  const bytes = await codec.encode(
    "manifest.json",
    new TextEncoder().encode("manifest"),
  );
  const v = JSON.parse(new TextDecoder().decode(bytes));
  v.payload = Buffer.from("tampered").toString("base64");
  await assert.rejects(
    codec.decode("manifest.json", new TextEncoder().encode(JSON.stringify(v))),
  );
  await assert.rejects(
    new EnvelopeCodec(driver, "configured key").decode("manifest.json", bytes),
  );
});
test("mobile S3 signing matches AWS published lifecycle reference", () => {
  const headers = signS3(
    "GET",
    new URL("https://examplebucket.s3.amazonaws.com/?lifecycle"),
    new Uint8Array(),
    "20130524T000000Z",
    "AKIAIOSFODNN7EXAMPLE",
    "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    "us-east-1",
  );
  assert.match(
    headers.Authorization,
    /Signature=fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543$/,
  );
});
