import type { Entity, RecordData } from "@classmemo/shared";
import type { MobileWorkspace } from "../data/contracts";

export interface SharedPhotoQueue {
  list(): Promise<RecordPhoto[]>;
  acknowledge(id: string): Promise<void>;
}

export interface RecordPhoto {
  id: string; uri: string; name: string; mimeType: string;
}

export async function saveRecordPhoto(workspace: MobileWorkspace, photo: RecordPhoto, classId?: string) {
  async function existingRecord() {
    const record = await workspace.request<Entity<RecordData> | null>("entity.get", {id: photo.id});
    if (!record) return;
    if (record.deletedAt) throw new Error("这条照片记录已删除，可重新选择原图创建记录。");
    if (record.kind !== "record" || record.data.attachmentId !== "shared-photo-" + photo.id)
      throw new Error("无法使用这个照片编号，请重新选择原图。");
    return record;
  }
  const saved = await existingRecord();
  if (saved) return saved;
  const file = await workspace.importAttachment(photo.uri, photo.name, photo.mimeType, photo.id);
  const title = /^\d+(?:\.\w+)?$/.test(photo.name) ? "课堂照片" : photo.name;
  const group = classId ? await workspace.request<Entity | null>("entity.get", {id: classId}) : null;
  try {
    return await workspace.request<Entity<RecordData>>("entity.put", {
      id: photo.id, expectedRevision: 0, kind: "record",
      data: {title, text: "", source: "import", status: "draft", attachmentKind: "photo", attachmentId: file.id,
        ...(group?.kind === "class" && !group.deletedAt && {classId: group.id})},
    });
  } catch (error) {
    const committed = await existingRecord();
    if (committed) return committed;
    throw error;
  }
}

// Native staging holds the original until its durable record exists. A stable delivery
// ID makes a crash between SQLite commit and acknowledgment safe to replay.
export async function receiveSharedPhotos(workspace: MobileWorkspace, queue: SharedPhotoQueue) {
  const records: Entity<RecordData>[] = [];
  let failed = 0;
  for (const photo of await queue.list()) {
    try {
      const prior = await workspace.request<Entity<RecordData> | null>("entity.get", {id: photo.id});
      if (!prior) {
        records.push(await saveRecordPhoto(workspace, photo));
      }
    } catch {
      failed++;
      continue;
    }
    // The record already exists. A cleanup failure is safe to retry on the
    // next activation and does not require the teacher to share it again.
    try { await queue.acknowledge(photo.id); } catch {}
  }
  return {records, failed};
}
