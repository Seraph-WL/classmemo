import "./sherpa";
import {copyFile, hash as hashFile} from "@dr.pogodin/react-native-fs";
import * as SQLite from "expo-sqlite";
import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import * as Speech from "expo-speech";
import { File, Directory, Paths } from "expo-file-system";
import { createAudioPlayer, type AudioPlayer } from "expo-audio";
import { fetch as nativeFetch } from "expo/fetch";
import type {
  NativeServices,
  SqlConnection,
  SqlDatabase,
  SqlValue,
} from "../data/contracts";

function connection(db: SQLite.SQLiteDatabase): SqlConnection {
  return {
    exec: (sql) => db.execAsync(sql),
    run: async (sql, ...params) => {
      await db.runAsync(sql, ...params);
    },
    get: <T>(sql: string, ...params: SqlValue[]) =>
      db.getFirstAsync<T>(sql, ...params),
    all: <T>(sql: string, ...params: SqlValue[]) =>
      db.getAllAsync<T>(sql, ...params),
  };
}
export async function openNativeServices(): Promise<NativeServices> {
  const raw = await SQLite.openDatabaseAsync("classmemo.sqlite");
  let queue: Promise<unknown> = Promise.resolve();
  const enqueue = <T>(operation: () => Promise<T>): Promise<T> => {
    const next = queue.then(operation);
    queue = next.catch(() => {});
    return next;
  };
  const db = connection(raw);
  const database: SqlDatabase = {
    exec: (sql) => enqueue(() => db.exec(sql)),
    run: (sql, ...params) => enqueue(() => db.run(sql, ...params)),
    get: <T>(sql: string, ...params: SqlValue[]) =>
      enqueue(() => db.get<T>(sql, ...params)),
    all: <T>(sql: string, ...params: SqlValue[]) =>
      enqueue(() => db.all<T>(sql, ...params)),
    transaction: <T>(operation: (db: SqlConnection) => Promise<T>) =>
      enqueue(async () => {
        let result: T;
        await raw.withExclusiveTransactionAsync(async (tx) => {
          await tx.execAsync("PRAGMA foreign_keys=ON;");
          result = await operation(connection(tx));
        });
        return result!;
      }),
  };
  const directory = new Directory(Paths.document, "classmemo", "attachments");
  directory.create({ intermediates: true, idempotent: true });
  const blob = (hash: string) => {
    if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error("附件hash无效");
    return new File(directory, hash);
  };
  const pathOf = (uri: string) => decodeURIComponent(new URL(uri).pathname);
  const verifyBlob = async (hash: string, size: number) => {
    const file = blob(hash);
    return file.exists && file.size === size && await hashFile(pathOf(file.uri), "sha256") === hash;
  };
  const checkSize = (bytes: Uint8Array) => {
    if (bytes.length > 256 * 1024 * 1024) throw new Error("附件不能超过256MiB");
    return bytes;
  };
  const cryptoKeys = new WeakMap<
    Uint8Array,
    Promise<Crypto.AESEncryptionKey>
  >();
  const key = (bytes: Uint8Array) => {
    let value = cryptoKeys.get(bytes);
    if (!value) {
      value = Crypto.AESEncryptionKey.import(bytes);
      cryptoKeys.set(bytes, value);
    }
    return value;
  };
  let player: AudioPlayer | null = null;
  let playback: Promise<void> = Promise.resolve();
  const replacePlayback = (start?: () => void) => {
    const next = playback.catch(() => {}).then(async () => {
      await Speech.stop();
      if (player) { player.pause(); player.remove(); player = null; }
      start?.();
    });
    playback = next;
    return next;
  };
  return {
    database,
    files: {
      verifyBlob,
      // Keep camera-resolution originals off the JS heap during copy and integrity checks.
      storeSharedOriginal: async uri => {
        const temporary = new File(directory, ".share-" + Crypto.randomUUID());
        const originalUri = temporary.uri;
        try {
          await copyFile(pathOf(uri), pathOf(originalUri));
          const size = temporary.size;
          if (!size || size > 64 * 1024 * 1024) throw Error("单张分享照片须为 1 字节至 64 MiB");
          const sha256 = await hashFile(pathOf(originalUri), "sha256");
          if (!await verifyBlob(sha256, size)) await temporary.move(blob(sha256), { overwrite: true });
          return {sha256, size};
        } finally {
          const unfinished = new File(originalUri);
          if (unfinished.exists) unfinished.delete();
        }
      },
      readUri: async (uri) => {
        const file = new File(uri);
        if (file.size > 256 * 1024 * 1024)
          throw new Error("附件不能超过256MiB");
        return checkSize(await file.bytes());
      },
      readBlob: async (hash) => checkSize(await blob(hash).bytes()),
      writeBlob: async (hash, bytes) => {
        checkSize(bytes);
        const target = blob(hash);
        const temp = new File(directory, `${Crypto.randomUUID()}.part`);
        const temporaryUri = temp.uri;
        try {
          await temp.write(bytes);
          await temp.move(target, { overwrite: true });
        } finally {
          const unfinished = new File(temporaryUri);
          if (unfinished.exists) unfinished.delete();
        }
      },
      blobUri: (hash) => blob(hash).uri,
      hasBlob: async (hash) => blob(hash).exists,
    },
    secrets: {
      get: (k) => SecureStore.getItemAsync(k),
      set: (k, v) =>
        SecureStore.setItemAsync(k, v, {
          keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
        }),
      delete: (k) => SecureStore.deleteItemAsync(k),
    },
    crypto: {
      uuid: () => Crypto.randomUUID(),
      randomBytes: (n) => Crypto.getRandomBytes(n),
      encrypt: async (plain, k, nonce, aad) => {
        const encrypted = await Crypto.aesEncryptAsync(plain, await key(k), {
          nonce: { bytes: nonce },
          additionalData: aad,
          tagLength: 16,
        });
        return encrypted.ciphertext({ encoding: "bytes", includeTag: true });
      },
      decrypt: async (bytes, k, nonce, aad) =>
        Crypto.aesDecryptAsync(
          Crypto.AESSealedData.fromParts(nonce, bytes, 16),
          await key(k),
          { additionalData: aad, output: "bytes" },
        ),
    },
    audio: {
      speak: (text,voice) => replacePlayback(() => {
        Speech.speak(text, { language: "zh-CN", ...(voice ? { voice } : {}) });
      }),
      stop: () => replacePlayback(),
      play: uri => replacePlayback(() => {
        player = createAudioPlayer({uri});
        player.play();
      }),
    },
    fetch: nativeFetch as typeof globalThis.fetch,
  };
}
