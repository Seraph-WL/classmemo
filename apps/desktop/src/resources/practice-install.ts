import { workstationId, type Entity, type QuestionData } from "@classmemo/shared";
import { request } from "../api";
import { extensionWrite, libraryCollection, type Extension, type LibraryResource } from "./model";
import type { PracticePack } from "./practice";
import { practiceRows } from "./shelf";

export function installedPracticeVersion(existing?: Extension<LibraryResource> | null) {
  return existing && !existing.deletedAt ? existing.data.value.packVersion ?? 1 : 0;
}

async function writePractice(pack: PracticePack) {
  const id = await workstationId("extension", libraryCollection, pack.id);
  const previous = await request<Extension<LibraryResource> | null>("entity.get", { id });
  if (installedPracticeVersion(previous) >= pack.version) return true;

  const catalogRows = await Promise.all(practiceRows(pack).map(async item => {
    const key = await item.id();
    const existing = await request<Entity<QuestionData> | null>("entity.get", { id: key });
    return { key, data: item.data, existing };
  }));
  const saved = previous?.data.value;
  const removed = new Set(catalogRows.filter(row => row.existing?.deletedAt).map(row => row.key));
  const questionIds = new Set((saved?.questionIds || []).filter(key => !removed.has(key)));
  for (const row of catalogRows) if (!row.existing?.deletedAt) questionIds.add(row.key);

  const value: LibraryResource = {
    ...pack.range,
    type: "practice",
    title: pack.title,
    source: "ClassMemo 原创练习 · " + pack.title,
    attachmentIds: [], answerIds: [],
    ...saved,
    packId: pack.id, packVersion: pack.version, questionIds: [...questionIds],
  };
  const entry = await extensionWrite(libraryCollection, pack.id, value, previous?.revision || 0, value.attachmentIds);
  await request("entity.batch", {
    operations: [
      ...catalogRows.filter(row => !row.existing).map(row => ({
        method: "entity.put", params: { kind: "question", id: row.key, expectedRevision: 0, data: row.data },
      })),
      entry,
    ],
  });
  return true;
}

export async function installPractice(pack: PracticePack) {
  try {
    return await writePractice(pack);
  } catch (error) {
    // Two windows may select a question or install the pack before the batch commits.
    if (!/revision conflict/i.test(String(error))) throw error;
    return writePractice(pack);
  }
}
