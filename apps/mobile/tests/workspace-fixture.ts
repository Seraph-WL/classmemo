/// <reference types="node" />
import { DatabaseSync } from "node:sqlite";
import { randomUUID, randomBytes } from "node:crypto";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMobileWorkspace } from "../src/data/index";
import type {
  NativeServices,
  SqlConnection,
  SqlValue,
} from "../src/data/contracts";
export async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "classmemo-models-"));
  const raw = new DatabaseSync(join(dir, "db.sqlite"));
  let queue: Promise<unknown> = Promise.resolve();
  const c: SqlConnection = {
    exec: async (sql) => {
      raw.exec(sql);
    },
    run: async (sql, ...p) => {
      raw.prepare(sql).run(...p);
    },
    get: async <T>(sql: string, ...p: SqlValue[]) =>
      (raw.prepare(sql).get(...p) as T) ?? null,
    all: async <T>(sql: string, ...p: SqlValue[]) =>
      raw.prepare(sql).all(...p) as T[],
  };
  const secrets = new Map<string, string>();
  const native: NativeServices = {
    database: {
      ...c,
      transaction: <T>(fn: (c: SqlConnection) => Promise<T>) => {
        const next = queue.then(async () => {
          raw.exec("BEGIN IMMEDIATE");
          try {
            const result = await fn(c);
            raw.exec("COMMIT");
            return result;
          } catch (error) {
            raw.exec("ROLLBACK");
            throw error;
          }
        });
        queue = next.catch(() => {});
        return next;
      },
    },
    secrets: {
      get: async (k) => secrets.get(k) ?? null,
      set: async (k, v) => {
        secrets.set(k, v);
      },
      delete: async (k) => {
        secrets.delete(k);
      },
    },
    files: {
      readUri: async (uri) => new Uint8Array(await readFile(uri)),
      readBlob: async (hash) => new Uint8Array(await readFile(join(dir, hash))),
      writeBlob: async (hash, bytes) => {
        await writeFile(join(dir, hash), bytes);
      },
      blobUri: (hash) => join(dir, hash),
      hasBlob: async (hash) => {
        try {
          await readFile(join(dir, hash));
          return true;
        } catch {
          return false;
        }
      },
    },
    crypto: {
      uuid: randomUUID,
      randomBytes: (n) => new Uint8Array(randomBytes(n)),
      encrypt: async () => {
        throw new Error("Encryption is not part of this model test");
      },
      decrypt: async () => {
        throw new Error("Encryption is not part of this model test");
      },
    },
    audio: {
      speak: async () => {},
      stop: async () => {},
      play: async () => {},
    },
    fetch,
  };
  const workspace = await createMobileWorkspace(native);
  return {
    dir,
    raw,
    workspace,
    native,
    close: async () => {
      raw.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}
