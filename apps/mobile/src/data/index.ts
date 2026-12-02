import type {
  AppEvent,
  Attachment,
  RpcMethod,
  Entity,
} from "@classmemo/shared";
import type { MobileWorkspace, NativeServices } from "./contracts";
import { QuickNote } from "./quick-note";
import { Repository } from "./repository";
import { text } from "./validation";
import { SyncEngine, verifyAttachment } from "../sync/engine";
import { digest } from "../sync/wire";
import { ModelService } from "../models/service";
export type { MobileWorkspace } from "./contracts";

export async function createMobileWorkspace(
  native: NativeServices,
): Promise<MobileWorkspace> {
  const repo = await Repository.open(native.database, () =>
    native.crypto.uuid(),
  );
  const listeners = new Set<(e: AppEvent) => void>();
  const emit = (event: AppEvent) => {
    for (const listener of listeners)
      try {
        listener(event);
      } catch {
        /* A view cannot interrupt persistence or task cleanup. */
      }
  };
  const sync = new SyncEngine(repo, native, emit),
    models = new ModelService(repo, native, emit);
  await models.initialize();
  const storeBytes = async (uri: string) => {
    const bytes = await native.files.readUri(uri);
    if (bytes.length > 256 * 1024 * 1024) throw new Error("附件不能超过256MiB");
    const sha256 = digest(bytes);
    let exists = false;
    if (await native.files.hasBlob(sha256)) {
      try {
        exists = digest(await native.files.readBlob(sha256)) === sha256;
      } catch {}
    }
    if (!exists) await native.files.writeBlob(sha256, bytes);
    return {sha256, size: bytes.length};
  };
  const importAttachment = async (
    uri: string,
    name: string,
    mimeType: string,
    deliveryId?: string,
  ): Promise<Attachment> => {
    if (deliveryId && !/^[a-zA-Z0-9_-]{1,80}$/.test(deliveryId)) throw Error("无效的分享编号");
    const {sha256, size} = await (deliveryId && native.files.storeSharedOriginal
      ? native.files.storeSharedOriginal(uri) : storeBytes(uri));
    const attachment: Attachment = {
      id: deliveryId ? "shared-photo-" + deliveryId : native.crypto.uuid(),
      name: name.split(/[\\/]/).pop()?.slice(0, 1024) || "attachment",
      mimeType: /^[\w.+-]+\/[\w.+-]+$/.test(mimeType)
        ? mimeType
        : "application/octet-stream",
      size,
      sha256,
      createdAt: new Date().toISOString(),
    };
    await repo.saveAttachment(attachment);
    emit({ type: "attachment.imported", attachment });
    return attachment;
  };
  const attachmentUri = async (id: string) => {
    const attachment = await repo.attachment(id);
    if (!attachment) throw new Error("附件不存在");
    if (native.files.verifyBlob) {
      if (!await native.files.verifyBlob(attachment.sha256, attachment.size)) throw Error("附件完整性校验失败");
    } else {
      verifyAttachment(attachment, await native.files.readBlob(attachment.sha256));
    }
    return native.files.blobUri(attachment.sha256);
  };
  const request = async <T>(
    method: RpcMethod,
    params: Record<string, unknown> = {},
  ): Promise<T> => {
    if (
      method.startsWith("entity.") ||
      method === "records.confirm" ||
      method === "workspace.summary"
    ) {
      const result = await repo.request(method, params);
      if (
        [
          "entity.put",
          "entity.delete",
          "entity.restore",
          "entity.batch",
          "records.confirm",
        ].includes(method)
      )
        emit({
          type: "entity.changed",
          ...(result?.id ? { entity: result as Entity } : {}),
        });
      return result as T;
    }
    if (method === "system.info")
      return {
        version: "0.2.0",
        platform: "react-native",
        deviceId: repo.deviceId,
        databaseSchemaVersion: 1,
        syncSchemaVersion: 1,
      } as T;
    if (method === "attachments.list")
      return (await repo.attachments(params.ids as string[] | undefined)) as T;
    if (method === "attachments.import")
      return (await importAttachment(
        text(params.uri ?? params.path, "uri"),
        String(params.name ?? "attachment"),
        String(params.mimeType ?? "application/octet-stream"),
      )) as T;
    if (method === "sync.status") return (await sync.status()) as T;
    if (method === "sync.configure")
      return (await sync.configure(
        params.config as Record<string, unknown>,
      )) as T;
    if (method === "sync.run") return (await sync.run()) as T;
    if (method === "sync.conflicts") return (await repo.conflicts()) as T;
    if (method === "sync.resolve") {
      const entity = await repo.resolve(params);
      emit({ type: "entity.changed", entity });
      return entity as T;
    }
    if (
      method === "workspace.importLegacy" ||
      method === "workspace.backup" ||
      method === "workspace.demo"
    )
      throw new Error(
        "旧库导入、完整备份和演示数据管理请在桌面端操作；手机通过相同同步空间接收业务数据。",
      );
    return (await models.request(method, params)) as T;
  };
  const quickNote = new QuickNote(
    await repo.readQuickNote(),
    draft => repo.storeQuickNote(draft),
    async draft => {
      const record = await repo.commitQuickNote(draft);
      emit({ type: "entity.changed", entity: record as unknown as Entity });
      return record;
    },
  );
  return {
    quickNote,
    request,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    importAttachment,
    attachmentUri,
  };
}
let workspace: Promise<MobileWorkspace> | undefined;
export function openMobileWorkspace(): Promise<MobileWorkspace> {
  if (!workspace)
    workspace = import("../native/expo")
      .then((m) => m.openNativeServices())
      .then(createMobileWorkspace)
      .catch((error) => {
        workspace = undefined;
        throw error;
      });
  return workspace;
}
