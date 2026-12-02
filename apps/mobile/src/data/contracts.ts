import type { QuickNote } from "./quick-note";
import type { AppEvent, Attachment, RpcMethod } from "@classmemo/shared";

export interface MobileWorkspace {
  quickNote: QuickNote;
  request<T = unknown>(
    method: RpcMethod,
    params?: Record<string, unknown>,
  ): Promise<T>;
  subscribe(listener: (event: AppEvent) => void): () => void;
  importAttachment(
    uri: string,
    name: string,
    mimeType: string,
    deliveryId?: string,
  ): Promise<Attachment>;
  attachmentUri(id: string): Promise<string>;
}
export type SqlValue = string | number | null;
export interface SqlConnection {
  exec(sql: string): Promise<void>;
  run(sql: string, ...params: SqlValue[]): Promise<void>;
  get<T>(sql: string, ...params: SqlValue[]): Promise<T | null>;
  all<T>(sql: string, ...params: SqlValue[]): Promise<T[]>;
}
export interface SqlDatabase extends SqlConnection {
  transaction<T>(run: (connection: SqlConnection) => Promise<T>): Promise<T>;
}
export interface FileAccess {
  storeSharedOriginal?(uri: string): Promise<{sha256: string; size: number}>;
  verifyBlob?(hash: string, size: number): Promise<boolean>;
  readUri(uri: string): Promise<Uint8Array>;
  readBlob(hash: string): Promise<Uint8Array>;
  writeBlob(hash: string, bytes: Uint8Array): Promise<void>;
  blobUri(hash: string): string;
  hasBlob(hash: string): Promise<boolean>;
}
export interface SecretAccess {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}
export interface CryptoAccess {
  uuid(): string;
  randomBytes(length: number): Uint8Array;
  encrypt(
    plain: Uint8Array,
    key: Uint8Array,
    nonce: Uint8Array,
    aad: Uint8Array,
  ): Promise<Uint8Array>;
  decrypt(
    ciphertextAndTag: Uint8Array,
    key: Uint8Array,
    nonce: Uint8Array,
    aad: Uint8Array,
  ): Promise<Uint8Array>;
}
export interface NativeAudio {
  speak(text: string, voice?: string): Promise<void>;
  stop(): Promise<void>;
  play(uri: string): Promise<void>;
}
export interface NativeServices {
  database: SqlDatabase;
  files: FileAccess;
  secrets: SecretAccess;
  crypto: CryptoAccess;
  audio: NativeAudio;
  fetch: typeof globalThis.fetch;
}
