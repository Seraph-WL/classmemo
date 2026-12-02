import { workstationId, type Attachment } from "@classmemo/shared";
import { bridge, request } from "../api";
import { extensionWrite, libraryCollection, storeResource, teachingRange, type Extension, type LibraryResource, type TeachingRange } from "./model";
import { paperSupplements, type PaperSource } from "./paper-sources";

type Row = Extension<LibraryResource>;

async function localPaper(key: string) {
  const id = await workstationId("extension", libraryCollection, key);
  return request<Row | null>("entity.get", { id });
}

async function fetchFile(key: string) {
  const download = bridge().downloadOfficialPaper;
  if (!download) throw Error("当前工作台未连接原件下载服务。");
  return download(key);
}

export async function downloadPaper(paper: PaperSource, selection: TeachingRange, existingOnly = false) {
  const prior = await localPaper(paper.id);
  if (existingOnly && (!prior || prior.deletedAt)) throw Error("这份试卷已从资料库移除。");
  const file = await fetchFile(paper.id);
  for (let attempt = 0; attempt < 3; attempt++) {
    const row = await localPaper(paper.id);
    if ((prior && !row) || (row?.deletedAt && (prior?.revision !== row.revision || !prior?.deletedAt)))
      throw Error("这份试卷已从资料库移除。");
    const original = row?.data.value.attachmentIds[0];
    if (original && original !== file.id && original !== prior?.data.value.attachmentIds[0])
      throw Error("试卷正文已更换，请重新打开。");
    const saved = row?.data.value;
    if (row && !row.deletedAt && saved?.attachmentIds[0] === file.id) return row;
    let ids = saved?.attachmentIds.filter(id => id !== file.id) ?? [];
    // An import may assign a new ID to a file whose local metadata was lost.
    // Keep the teacher's other files and any existing references to them.
    if (saved?.attachmentIds[0] && saved.attachmentIds[0] !== file.id) {
      const old = saved.attachmentIds[0];
      const [attachment] = await request<Attachment[]>("attachments.list", { ids: [old] });
      if (!attachment || attachment.sha256 === file.sha256) ids = ids.filter(id => id !== old);
    }
    const value: LibraryResource = saved
      ? { ...saved, attachmentIds: [file.id, ...ids] }
      : {
        ...teachingRange(selection), stage: paper.stage, grade: paper.grade, edition: paper.edition,
        volume: paper.volume, chapter: "", knowledgePoints: [], syllabus: paper.subjects.join("、"),
        title: paper.title, type: paper.format === "官方解析节选" ? "reference" : "exam",
        source: paper.publisher, sourceUrl: paper.sourceUrl, year: paper.year, region: paper.region,
        attachmentIds: [file.id], answerIds: [], questionIds: [],
      };
    try {
      if (row?.deletedAt) {
        const put = await extensionWrite(libraryCollection, paper.id, value, row.revision + 1, value.attachmentIds);
        const result = await request<{results: Row[]}>("entity.batch", { operations: [
          { method: "entity.restore", params: { id: row.id, expectedRevision: row.revision } }, put,
        ] });
        return result.results[1];
      }
      return await storeResource(value, paper.id, row?.revision ?? 0);
    } catch (error) {
      if (!/revision conflict/i.test(String(error))) throw error;
    }
  }
  throw Error("本卷资料仍在更改，请稍后重试。");
}

export async function downloadPaperSupplement(paperKey: string, originalId: string, supplementKey: string) {
  const supplement = paperSupplements(paperKey).find(s => s.id === supplementKey);
  if (!supplement) throw Error("本卷没有这份附册。");
  const file = await fetchFile(supplementKey);
  // A teacher may edit the title or add another answer while the file is downloading.
  for (let attempt = 0; attempt < 3; attempt++) {
    const row = await localPaper(paperKey);
    if (!row || row.deletedAt || !row.data.value.attachmentIds.includes(originalId))
      throw Error("这份试卷已移除或更换，请返回本地资料。");
    const value = row.data.value;
    const others = value.attachmentIds.filter(id => id !== originalId && id !== file.id);
    const metadata = others.length ? await request<Attachment[]>("attachments.list", { ids: others }) : [];
    const duplicates = new Set(metadata.filter(f => f.sha256 === supplement.sha256).map(f => f.id));
    if (!duplicates.size && value.attachmentIds.includes(file.id)) return file;
    const attachments = value.attachmentIds.filter(id => !duplicates.has(id) && id !== file.id);
    const answers = value.answerIds.filter(id => !duplicates.has(id) && id !== file.id);
    try {
      await storeResource({
        ...value, attachmentIds: [...attachments, file.id],
        answerIds: supplement.kind === "answer" ? [...answers, file.id] : answers,
      }, paperKey, row.revision);
      return file;
    } catch (error) {
      if (!/revision conflict/i.test(String(error))) throw error;
    }
  }
  throw Error("本卷资料仍在更改，请稍后重试。");
}
