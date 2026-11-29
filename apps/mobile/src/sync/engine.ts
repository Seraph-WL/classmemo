import type { Repository } from "../data/repository";
import { canonical, validateChange } from "../data/repository";
import type { NativeServices } from "../data/contracts";
import type {
  AppEvent,
  Attachment,
  SyncChange,
  SyncConfig,
  SyncStatus,
} from "@classmemo/shared";
import { object, validateId } from "../data/validation";
import { EnvelopeCodec, digest, utf8, decodeText } from "./wire";
import { RemoteStorage } from "./transport";
const secretFields = [
  "password",
  "accessKeyId",
  "secretAccessKey",
  "passphrase",
] as const;
const defaults: SyncConfig = {
  enabled: false,
  backend: "webdav",
  endpoint: "",
  prefix: "classmemo",
  syncAttachments: true,
};
function validate(config: SyncConfig): void {
  if (
    typeof config.enabled !== "boolean" ||
    !["webdav", "s3"].includes(config.backend)
  )
    throw new Error("同步配置无效");
  if (config.endpoint) {
    let url: URL;
    try {
      url = new URL(config.endpoint);
    } catch {
      throw new Error("同步地址必须是HTTP(S)网址");
    }
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw new Error("同步地址不能包含凭据或查询参数");
    if (
      url.protocol === "http:" &&
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    )
      throw new Error("远端同步要求HTTPS，HTTP仅支持本机测试");
  } else if (config.enabled) throw new Error("启用同步前请输入存储地址");
  if (
    (config.prefix ?? "")
      .split("/")
      .some(
        (p) =>
          p === "." ||
          p === ".." ||
          p.includes("\\") ||
          /[\u0000-\u001f]/.test(p),
      )
  )
    throw new Error("同步前缀无效");
  if (
    config.enabled &&
    config.backend === "s3" &&
    (!config.bucket ||
      !/^[-a-zA-Z0-9_.]+$/.test(config.bucket) ||
      !config.accessKeyId ||
      !config.secretAccessKey)
  )
    throw new Error("S3需要bucket、access key和secret key");
}
export class SyncEngine {
  private state: "idle" | "syncing" | "error" = "idle";
  private error?: string;
  private active?: Promise<SyncStatus>;
  constructor(
    private readonly repository: Repository,
    private readonly native: NativeServices,
    private readonly emit: (event: AppEvent) => void,
  ) {}
  private async config(): Promise<SyncConfig> {
    const raw = await this.repository.meta("sync_config");
    const config: SyncConfig = raw ? JSON.parse(raw) : { ...defaults };
    for (const field of secretFields) {
      const secret = await this.native.secrets.get(`classmemo.sync.${field}`);
      if (secret) config[field] = secret;
    }
    return config;
  }
  async configure(incoming: Record<string, unknown>): Promise<SyncStatus> {
    if (this.active) throw new Error("同步正在进行，请完成后再修改配置");
    object(incoming);
    const current = await this.config();
    const config: SyncConfig = { ...current };
    for (const key of [
      "enabled",
      "backend",
      "endpoint",
      "username",
      "password",
      "bucket",
      "region",
      "accessKeyId",
      "secretAccessKey",
      "prefix",
      "passphrase",
      "syncAttachments",
    ] as const)
      if (incoming[key] !== undefined && incoming[key] !== null)
        (config as any)[key] = incoming[key];
    if (incoming.clearCredentials)
      for (const field of [
        "password",
        "accessKeyId",
        "secretAccessKey",
      ] as const)
        delete config[field];
    if (incoming.clearPassphrase) delete config.passphrase;
    validate(config);
    for (const field of secretFields) {
      if (config[field])
        await this.native.secrets.set(
          `classmemo.sync.${field}`,
          config[field]!,
        );
      else await this.native.secrets.delete(`classmemo.sync.${field}`);
      delete config[field];
    }
    await this.repository.setMeta("sync_config", JSON.stringify(config));
    this.state = "idle";
    this.error = undefined;
    return this.status();
  }
  async status(): Promise<SyncStatus> {
    const config = await this.config();
    const publicConfig: any = {
      ...config,
      hasCredential: Boolean(config.password || config.secretAccessKey),
      hasPassphrase: Boolean(config.passphrase),
    };
    for (const field of secretFields) delete publicConfig[field];
    const last = await this.repository.meta("last_synced_at");
    return {
      enabled: config.enabled,
      status: this.state,
      deviceId: this.repository.deviceId,
      pending: await this.repository.pendingCount(
        config.syncAttachments !== false,
      ),
      conflicts: (await this.repository.conflicts()).length,
      ...(last ? { lastSyncedAt: last } : {}),
      ...(this.error ? { error: this.error } : {}),
      config: publicConfig,
    };
  }
  run(): Promise<SyncStatus> {
    if (this.active) return this.active;
    const run = this.once().finally(() => {
      this.active = undefined;
    });
    this.active = run;
    return run;
  }
  private async once(): Promise<SyncStatus> {
    const config = await this.config();
    if (!config.enabled) return this.status();
    this.state = "syncing";
    this.error = undefined;
    this.emit({ type: "sync.updated", status: await this.status() });
    try {
      validate(config);
      const namespace = canonical([
        config.backend,
        config.endpoint,
        config.bucket ?? "",
        config.prefix ?? "",
      ]);
      if (
        (await this.repository.meta("sync_delivery_namespace")) !== namespace
      ) {
        await this.repository.resetDelivery();
        await this.repository.setMeta("sync_delivery_namespace", namespace);
      }
      const remote = new RemoteStorage(config, this.native.fetch),
        codec = new EnvelopeCodec(this.native.crypto, config.passphrase ?? "");
      await remote.ensure();
      const put = async (key: string, plain: Uint8Array, isJson: boolean) => {
        const compare = async (encoded: Uint8Array) => {
          const existing = await codec.decode(key, encoded);
          if (
            isJson
              ? canonical(JSON.parse(decodeText(existing))) !==
                canonical(JSON.parse(decodeText(plain)))
              : digest(existing) !== digest(plain)
          )
            throw new Error("远端不可变对象内容冲突");
        };
        const existing = await remote.get(
          key,
          isJson ? 8 * 1024 * 1024 : 360 * 1024 * 1024,
        );
        if (existing) {
          await compare(existing);
          return;
        }
        if (!(await remote.put(key, await codec.encode(key, plain)))) {
          const current = await remote.get(
            key,
            isJson ? 8 * 1024 * 1024 : 360 * 1024 * 1024,
          );
          if (!current) throw new Error("远端对象写入中断，请重试");
          await compare(current);
        }
      };
      await put(
        "manifest.json",
        utf8(
          JSON.stringify({
            protocol: "classmemo-sync",
            schemaVersion: 1,
            format: "immutable-changes",
          }),
        ),
        true,
      );
      const known = await this.repository.knownChanges(),
        incoming: SyncChange[] = [];
      for (const key of await remote.list("changes/")) {
        const id = idFromKey(key, "changes/", ".json");
        if (known.has(id)) continue;
        const encoded = await remote.get(key);
        if (!encoded) throw new Error("远端变更暂不可用，请重试");
        const change: SyncChange = JSON.parse(
          decodeText(await codec.decode(key, encoded)),
        );
        validateChange(change);
        if (change.changeId !== id) throw new Error("变更文件名与内容不一致");
        incoming.push(change);
      }
      if (incoming.length) {
        await this.repository.ingest(incoming);
        this.emit({ type: "entity.changed" });
      }
      for (const change of await this.repository.pendingChanges()) {
        await put(
          `changes/${change.changeId}.json`,
          utf8(JSON.stringify(change)),
          true,
        );
        await this.repository.markChange(change.changeId);
      }
      if (config.syncAttachments !== false) {
        for (const attachment of await this.repository.pendingAttachments()) {
          const bytes = await this.native.files.readBlob(attachment.sha256);
          verifyAttachment(attachment, bytes);
          await put(`blobs/${attachment.sha256}.bin`, bytes, false);
          await put(
            `attachments/${attachment.id}.json`,
            utf8(JSON.stringify(attachment)),
            true,
          );
          await this.repository.markAttachment(attachment.id);
        }
        for (const key of await remote.list("attachments/")) {
          const id = idFromKey(key, "attachments/", ".json");
          const existing = await this.repository.attachment(id);
          if (existing && (await this.native.files.hasBlob(existing.sha256))) {
            try {
              verifyAttachment(
                existing,
                await this.native.files.readBlob(existing.sha256),
              );
              continue;
            } catch {
              /* Download the verified remote copy to repair local damage. */
            }
          }
          const encoded = await remote.get(key, 1024 * 1024);
          if (!encoded) throw new Error("远端附件元数据暂不可用");
          const attachment: Attachment = JSON.parse(
            decodeText(await codec.decode(key, encoded)),
          );
          validateId(attachment.id);
          if (
            attachment.id !== id ||
            !/^[a-f0-9]{64}$/.test(attachment.sha256) ||
            !Number.isSafeInteger(attachment.size) ||
            attachment.size < 0 ||
            attachment.size > 256 * 1024 * 1024
          )
            throw new Error("附件元数据无效");
          if (
            existing &&
            (existing.sha256 !== attachment.sha256 ||
              existing.size !== attachment.size)
          )
            throw new Error("远端附件ID被重复使用");
          const blob = `blobs/${attachment.sha256}.bin`,
            download = await remote.get(blob, 360 * 1024 * 1024);
          if (!download) throw new Error("远端附件尚未上传完成");
          const bytes = await codec.decode(blob, download);
          verifyAttachment(attachment, bytes);
          await this.native.files.writeBlob(attachment.sha256, bytes);
          await this.repository.saveAttachment(attachment, true);
        }
      }
      await this.repository.setMeta("last_synced_at", new Date().toISOString());
      this.state = "idle";
    } catch (error) {
      this.state = "error";
      this.error =
        error instanceof Error ? error.message : "同步失败，离线数据已保留";
    }
    const status = await this.status();
    this.emit({ type: "sync.updated", status });
    return status;
  }
}
function idFromKey(key: string, prefix: string, suffix: string): string {
  if (!key.startsWith(prefix) || !key.endsWith(suffix))
    throw new Error("远端同步命名空间中存在未知对象");
  const id = key.slice(prefix.length, -suffix.length);
  validateId(id);
  return id;
}
export function verifyAttachment(
  attachment: Attachment,
  bytes: Uint8Array,
): void {
  if (bytes.length !== attachment.size || digest(bytes) !== attachment.sha256)
    throw new Error("附件完整性校验失败");
}
