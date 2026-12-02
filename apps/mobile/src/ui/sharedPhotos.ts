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
  const file = await workspace.importAttachment(photo.uri, photo.name, photo.mimeType, photo.id);
  const title = /^\d+(?:\.\w+)?$/.test(photo.name) ? "课堂照片" : photo.name;
  return workspace.request<Entity<RecordData>>("entity.put", {
    id: photo.id, expectedRevision: 0, kind: "record",
    data: {title, text: "", source: "import", status: "draft",
      attachmentKind: "photo", attachmentId: file.id, ...(classId && {classId})},
  });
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
