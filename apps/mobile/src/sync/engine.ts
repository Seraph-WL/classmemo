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
type SecretField = (typeof secretFields)[number];
type SecretRefs = Partial<Record<SecretField, string>>;
type SavedConfig = SyncConfig & {
  secretRefs: SecretRefs;
  targetSecrets?: Record<string, SecretRefs>;
};
const manifestData = {
  protocol: "classmemo-sync",
  schemaVersion: 1,
  format: "immutable-changes",
};
function supplied(incoming: Record<string, unknown>, field: SecretField) {
  return (
    incoming[field] != null ||
    (field === "passphrase"
      ? incoming.clearPassphrase === true
      : incoming.clearCredentials === true)
  );
}
function endpointAddress(config: SyncConfig) {
  return new URL(config.endpoint).toString().replace(/\/+$/, "");
}
function destination(config: SyncConfig) {
  return canonical([
    config.backend,
    endpointAddress(config),
    config.backend === "s3" ? config.bucket || "" : config.username || "",
    (config.prefix || "").replace(/^\/+|\/+$/g, ""),
  ]);
}
function validate(config: SyncConfig, requireCredentials = true): void {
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
    requireCredentials &&
    config.enabled &&
    config.backend === "s3" &&
    (!config.bucket ||
      !/^[-a-zA-Z0-9_.]+$/.test(config.bucket) ||
      !config.accessKeyId ||
      !config.secretAccessKey)
  )
    throw new Error("S3需要bucket、access key和secret key");
}
async function requireEmptyNamespace(remote: RemoteStorage) {
  for (const folder of ["changes/", "attachments/", "blobs/"]) {
    if ((await remote.list(folder)).length)
      throw Error(
        "此同步位置已有数据但缺少清单。请恢复原清单，或使用新的空前缀。",
      );
  }
}
export class SyncEngine {
  private state: "idle" | "syncing" | "error" = "idle";
  private error?: string;
  private active?: Promise<SyncStatus>;
  private configuring?: Promise<void>;
  constructor(
    private readonly repository: Repository,
    private readonly native: NativeServices,
    private readonly emit: (event: AppEvent) => void,
  ) {}
  private async snapshot(): Promise<{
    config: SyncConfig;
    refs: SecretRefs;
    history: Record<string, SecretRefs>;
  }> {
    const raw = await this.repository.meta("sync_config");
    const saved: SavedConfig | null = raw ? JSON.parse(raw) : null;
    // A valid anonymous destination explicitly stores an empty reference map.
    // Never start an unencrypted sync from an incomplete configuration.
    if (
      !saved?.secretRefs ||
      typeof saved.secretRefs !== "object" ||
      Array.isArray(saved.secretRefs)
    )
      return { config: { ...defaults }, refs: {}, history: {} };
    const { secretRefs: refs, targetSecrets = {}, ...settings } = saved;
    const config: SyncConfig = { ...settings };
    for (const field of secretFields) {
      delete config[field];
      const ref = refs[field];
      if (!ref) continue;
      const value = await this.native.secrets.get(ref);
      if (value) config[field] = value;
    }
    return { config, refs, history: targetSecrets };
  }
  async configure(incoming: Record<string, unknown>): Promise<SyncStatus> {
    if (this.active || this.configuring)
      throw new Error("同步或设置保存正在进行，请稍后再修改配置");
    const saving = this.saveConfig(incoming);
    this.configuring = saving;
    try {
      await saving;
    } finally {
      this.configuring = undefined;
    }
    return this.status();
  }
  private async saveConfig(incoming: Record<string, unknown>) {
    object(incoming);
    const { config: current, refs, history } = await this.snapshot();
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
    validate(config, false);
    const oldTarget = current.endpoint ? destination(current) : "";
    const target = config.endpoint ? destination(config) : "";
    const targetChanged = oldTarget !== target;
    const key = digest(utf8(target));
    if (oldTarget) history[digest(utf8(oldTarget))] = refs;
    const remembered = history[key];
    const oldHandles = new Set(
      Object.values(history).flatMap(Object.values).concat(Object.values(refs)),
    );
    const sameAccount =
      current.endpoint &&
      config.endpoint &&
      current.backend === config.backend &&
      endpointAddress(current) === endpointAddress(config) &&
      (config.backend === "s3" || current.username === config.username);
    const baseRefs: SecretRefs = {};
    for (const field of secretFields) {
      const explicit = supplied(incoming, field);
      const inherited =
        !targetChanged || sameAccount || field === "passphrase"
          ? refs[field]
          : undefined;
      const ref = remembered ? remembered[field] : inherited;
      if (ref) baseRefs[field] = ref;
      if (!explicit && targetChanged) {
        const previous = ref ? await this.native.secrets.get(ref) : null;
        if (previous) config[field] = previous;
        else delete config[field];
      }
    }
    validate(config);
    const previousPass = remembered?.passphrase
      ? await this.native.secrets.get(remembered.passphrase)
      : null;
    const forgetWhileDisabled =
      !config.enabled &&
      (incoming.clearPassphrase === true || incoming.passphrase === "");
    if (
      remembered &&
      (incoming.passphrase != null || incoming.clearPassphrase) &&
      !forgetWhileDisabled &&
      ((previousPass || "") !== (config.passphrase || "") ||
        (!!remembered.passphrase && !previousPass))
    ) {
      const remote = new RemoteStorage(config, this.native.fetch);
      const stored = await remote.get("manifest.json");
      if (stored) {
        try {
          const plain = await new EnvelopeCodec(
            this.native.crypto,
            config.passphrase || "",
          ).decode("manifest.json", stored);
          if (
            canonical(JSON.parse(decodeText(plain))) !== canonical(manifestData)
          )
            throw Error();
        } catch {
          throw Error(
            "新口令无法读取此同步位置的现有数据。原设置已保留。更换加密口令请使用新的空前缀。",
          );
        }
      } else if (
        target === oldTarget &&
        (await this.repository.meta("last_synced_at"))
      ) {
        throw Error(
          "此位置的已同步清单缺失。请检查同步地址，或选择新前缀。原口令已保留。",
        );
      } else await requireEmptyNamespace(remote);
    }

    // Publish the new handles in one SQLite write after staging their values.
    // A failed save cannot destroy the last working credentials.
    const nextRefs: SecretRefs = {};
    const staged: string[] = [];
    const secretFree = { ...config };
    try {
      for (const field of secretFields) {
        const value = config[field];
        const ref = baseRefs[field];
        const explicit = supplied(incoming, field);
        if (
          value &&
          (!ref || (explicit && (await this.native.secrets.get(ref)) !== value))
        ) {
          const handle = `classmemo.sync.${field}.${this.native.crypto.uuid()}`;
          staged.push(handle);
          await this.native.secrets.set(handle, value);
          nextRefs[field] = handle;
        } else if (ref && (value || !explicit)) {
          nextRefs[field] = ref;
        }
        delete secretFree[field];
      }
      if (target) history[key] = nextRefs;
      const serialized = JSON.stringify({
        ...secretFree,
        secretRefs: nextRefs,
        targetSecrets: history,
      });
      if (targetChanged) {
        // Publishing a destination and marking its full history pending are one operation.
        await this.repository.database.transaction(async (db) => {
          await db.exec(
            "UPDATE changes SET uploaded=0; UPDATE attachments SET uploaded=0;",
          );
          await db.run(
            "INSERT INTO meta(key,value) VALUES ('sync_config',?), ('last_synced_at',''), ('sync_delivery_namespace',?) " +
              "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            serialized,
            target,
          );
        });
      } else await this.repository.setMeta("sync_config", serialized);
    } catch (e) {
      await Promise.all(
        staged.map((ref) => this.native.secrets.delete(ref).catch(() => {})),
      );
      throw e;
    }
    const used = new Set(
      Object.values(history)
        .flatMap(Object.values)
        .concat(Object.values(nextRefs)),
    );
    await Promise.all(
      [...oldHandles]
        .filter((ref) => !used.has(ref))
        .map((ref) => this.native.secrets.delete(ref).catch(() => {})),
    );
    this.state = "idle";
    this.error = undefined;
  }
  async status(): Promise<SyncStatus> {
    if (this.configuring) await this.configuring.catch(() => {});
    const { config } = await this.snapshot();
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
    if (this.configuring) return this.configuring.then(() => this.run());
    if (this.active) return this.active;
    const run = this.once().finally(() => {
      this.active = undefined;
    });
    this.active = run;
    return run;
  }
  private async once(): Promise<SyncStatus> {
    const { config, refs } = await this.snapshot();
    if (!config.enabled) return this.status();
    this.state = "syncing";
    this.error = undefined;
    this.emit({ type: "sync.updated", status: await this.status() });
    try {
      validate(config);
      if (secretFields.some((field) => refs[field] && !config[field]))
        throw Error("安全存储中的同步凭据暂不可读，请解锁设备或重新填写。");
      const namespace = destination(config);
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
        if (key === "manifest.json") await requireEmptyNamespace(remote);
        if (!(await remote.put(key, await codec.encode(key, plain)))) {
          const current = await remote.get(
            key,
            isJson ? 8 * 1024 * 1024 : 360 * 1024 * 1024,
          );
          if (!current) throw new Error("远端对象写入中断，请重试");
          await compare(current);
        }
      };
      await put("manifest.json", utf8(JSON.stringify(manifestData)), true);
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
