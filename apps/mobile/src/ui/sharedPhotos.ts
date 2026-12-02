import type { Entity, RecordData } from "@classmemo/shared";
import type { MobileWorkspace } from "../data/contracts";

export interface SharedPhotoQueue {
  list(): Promise<{id: string; uri: string; name: string; mimeType: string}[]>;
  acknowledge(id: string): Promise<void>;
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
        const file = await workspace.importAttachment(photo.uri, photo.name, photo.mimeType, photo.id);
        const saved = await workspace.request<Entity<RecordData>>("entity.put", {
          id: photo.id, expectedRevision: 0, kind: "record",
          data: {title: photo.name, text: "", source: "import", status: "draft",
            attachmentKind: "photo", attachmentId: file.id},
        });
        records.push(saved);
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
