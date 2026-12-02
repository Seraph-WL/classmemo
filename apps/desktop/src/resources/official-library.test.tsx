import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { workstationId, WORKBENCH_NAMESPACE, type Attachment } from "@classmemo/shared";
import { ResourcesPage } from "../pages/Resources";
import { DocumentFiles } from "./Library";
import { defaultSelection, libraryCollection, type Extension, type LibraryResource } from "./model";
import { downloadPaper, downloadPaperSupplement } from "./official-download";
import { paperSources, paperSupplements } from "./paper-sources";

const api = vi.hoisted(() => ({ request: vi.fn(), download: vi.fn(), preview: vi.fn() }));
vi.mock("../api", async original => ({
  ...await original<typeof import("../api")>(), request: api.request,
  bridge: () => ({ downloadOfficialPaper: api.download, previewResourcePage: api.preview }),
}));
const app = vi.hoisted(() => ({ revision: 0, route: {}, setDirty: vi.fn(), toast: vi.fn() }));
vi.mock("../app-context", () => ({ useApp: () => app }));
afterEach(cleanup);

type Row = Extension<LibraryResource>;
const english = paperSources.find(p => p.id === "jx-2025-english")!;
const history = paperSources.find(p => p.id === "jx-2025-civics-history")!;
let row: Row | null;
let beforeWrite: (() => void) | undefined;
const files = new Map<string, Attachment>();

function attachment(source: { id: string; title: string; sha256: string; bytes: number }, id = "local-" + source.id) {
  const file: Attachment = { id, name: source.title + ".pdf", size: source.bytes, sha256: source.sha256, mimeType: "application/pdf", createdAt: "" };
  files.set(id, file);
  return file;
}

async function seed(paper = english) {
  const original = attachment(paper);
  row = {
    id: await workstationId("extension", libraryCollection, paper.id), kind: "workstation", revision: 2, updatedAt: "",
    data: { namespace: WORKBENCH_NAMESPACE, collection: libraryCollection, key: paper.id, attachmentIds: [original.id], value: {
      ...defaultSelection, type: "exam", title: "我的讲评卷", source: paper.publisher, subject: paper.subjects[0],
      attachmentIds: [original.id], answerIds: [], questionIds: ["已校对题"],
    } },
  };
  return { original, row };
}

function edit(patch: Partial<LibraryResource>) {
  const value = { ...row!.data.value, ...patch };
  row = { ...row!, revision: row!.revision + 1, data: { ...row!.data, attachmentIds: value.attachmentIds, value } };
}

beforeEach(() => {
  app.revision = 0;
  row = null;
  beforeWrite = undefined;
  files.clear();
  api.download.mockReset().mockImplementation(async (key: string) => {
    const source = [english, history, ...paperSupplements(english.id), ...paperSupplements(history.id)].find(p => p.id === key);
    if (!source) throw Error("未知原件");
    return attachment(source);
  });
  api.preview.mockReset().mockImplementation(async (id: string, page: number) => {
    if (!files.has(id)) throw Error("文件不在本机");
    return { page, total: 3, image: "data:image/png;base64," + btoa(id + "/" + page) };
  });
  api.request.mockReset().mockImplementation(async (method, params) => {
    if (method === "attachments.list") return params?.ids
      ? (params.ids as string[]).flatMap(id => files.has(id) ? [files.get(id)] : [])
      : [...files.values()];
    if (method === "entity.list") {
      const items = params?.filters?.collection === libraryCollection && row && !row.deletedAt ? [structuredClone(row)] : [];
      return { items, total: items.length };
    }
    if (method === "entity.get") return row?.id === params.id ? structuredClone(row) : null;
    if (method !== "entity.put") throw Error("Unexpected method " + method);
    const intervene = beforeWrite;
    beforeWrite = undefined;
    intervene?.();
    if (params.expectedRevision !== (row?.revision ?? 0)) throw Error("Revision conflict");
    if (row?.deletedAt) throw Error("Entity is deleted; restore it before editing");
    row = { id: params.id, kind: "workstation", revision: (row?.revision ?? 0) + 1, updatedAt: "", data: structuredClone(params.data) };
    return row;
  });
});

it.each([
  { paper: english, suffix: "transcript", answer: false },
  { paper: history, suffix: "answer-history", answer: true },
])("opens the selected $suffix on demand and reads the saved attachment offline", async ({ paper, suffix, answer }) => {
  const { original, row: initial } = await seed(paper);
  const extra = paperSupplements(paper.id).find(s => s.id.endsWith(suffix))!;
  const body = () => <DocumentFiles row={row!} onClose={vi.fn()} onExtract={vi.fn()} />;
  const view = render(body());
  await screen.findByAltText("原件第 1 页");
  expect(api.download).not.toHaveBeenCalled();
  const picker = screen.getByRole("combobox", { name: "原件" });
  const option = screen.getByRole("option", { name: extra.title + "（按需下载）" }) as HTMLOptionElement;
  fireEvent.change(picker, { target: { value: option.value } });
  const localId = "local-" + extra.id;
  await waitFor(() => expect(api.preview).toHaveBeenCalledWith(localId, 1));
  expect(api.download.mock.calls.map(([key]) => key)).toEqual([extra.id]);
  expect(row!.data.value.attachmentIds).toEqual([original.id, localId]);
  expect(row!.data.value.answerIds).toEqual(answer ? [localId] : []);
  expect(row!.revision).toBe(initial.revision + 1);
  view.unmount();
  api.download.mockRejectedValue(Error("当前离线"));
  render(body());
  await screen.findByRole("option", { name: (answer ? "答案 · " : "") + extra.title + ".pdf" });
  fireEvent.change(screen.getByRole("combobox"), { target: { value: localId } });
  await waitFor(() => expect((screen.getByAltText("原件第 1 页") as HTMLImageElement).src).toContain(btoa(localId + "/1")));
  expect(api.download).toHaveBeenCalledTimes(1);
  expect(!!screen.queryByRole("button", { name: "识别本页习题" })).toBe(!answer);
});

it("keeps a renamed paper, independent answer and question links when an optimistic supplement write collides", async () => {
  const { original } = await seed(history);
  const extra = paperSupplements(history.id).find(s => s.id.endsWith("answer-history"))!;
  beforeWrite = () => edit({ title: "历史组定稿", attachmentIds: [original.id, "自制讲义"], answerIds: ["自制讲义"], questionIds: ["新增题"] });
  const responses = await Promise.all([1, 2].map(() => downloadPaperSupplement(history.id, original.id, extra.id)));
  expect(responses[0].id).toBe(responses[1].id);
  expect(row!.data.value).toMatchObject({
    title: "历史组定稿", attachmentIds: [original.id, "自制讲义", responses[0].id],
    answerIds: ["自制讲义", responses[0].id], questionIds: ["新增题"],
  });
  expect(row!.data.attachmentIds).toEqual(row!.data.value.attachmentIds);
});

it.each(["移除", "更换", "删除"])("blocks attaching a pending download after the original is changed by %s", async change => {
  const { original } = await seed();
  const extra = paperSupplements(english.id).find(s => s.kind === "transcript")!;
  let complete!: (file: Attachment) => void;
  api.download.mockImplementationOnce(() => new Promise<Attachment>(resolve => { complete = resolve; }));
  const pending = downloadPaperSupplement(english.id, original.id, extra.id);
  await waitFor(() => expect(complete).toBeTypeOf("function"));
  if (change === "移除") row = null;
  else if (change === "更换") edit({ attachmentIds: ["另一份原卷"] });
  else row = { ...row!, deletedAt: "2026-12-02T10:00:00Z" };
  complete(attachment(extra));
  await expect(pending).rejects.toThrow(/移除|更换|删除/);
  expect(api.request.mock.calls.filter(([method]) => method === "entity.put")).toHaveLength(0);
});

it.each(["missing-metadata", "empty-links"])("recovers %s for the official paper without overwriting teacher edits", async state => {
  const { original } = await seed(history);
  files.delete(original.id);
  edit({ title: "保留我的讲评标题", attachmentIds: state === "empty-links" ? [] : [original.id] });
  api.download.mockImplementationOnce(async () => attachment(history, "repaired-original"));
  const repaired = await downloadPaper(history, { ...defaultSelection, subject: "历史" });
  expect(api.download).toHaveBeenCalledWith(history.id);
  expect(repaired.data.value.attachmentIds[0]).toBe("repaired-original");
  expect(files.has(repaired.data.value.attachmentIds[0])).toBe(true);
  expect(repaired.data.value).toMatchObject({ title: "保留我的讲评标题", questionIds: ["已校对题"] });
});

it("preserves edits made during recovery of an original file", async () => {
  await seed(history);
  edit({ attachmentIds: [] });
  let complete!: (file: Attachment) => void;
  api.download.mockImplementationOnce(() => new Promise<Attachment>(resolve => { complete = resolve; }));
  const pending = downloadPaper(history, { ...defaultSelection, subject: "历史" });
  await waitFor(() => expect(complete).toBeTypeOf("function"));
  edit({ title: "讲评定稿", questionIds: ["教师新校对的题"] });
  complete(attachment(history, "recovered-after-edit"));
  const repaired = await pending;
  expect(repaired.data.value).toMatchObject({
    title: "讲评定稿", questionIds: ["教师新校对的题"], attachmentIds: ["recovered-after-edit"],
  });
});

it("follows the replacement original in an open reader when the selected attachment disappears", async () => {
  const { original } = await seed(history);
  const renderReader = () => <DocumentFiles row={row!} onClose={vi.fn()} />;
  const view = render(renderReader());
  await screen.findByAltText("原件第 1 页");
  expect(api.preview).toHaveBeenCalledWith(original.id, 1);
  const replacement = attachment(history, "replacement-local-file");
  edit({ attachmentIds: [replacement.id] });
  view.rerender(renderReader());
  await screen.findByRole("option", { name: replacement.name });
  await waitFor(() => expect(api.preview).toHaveBeenCalledWith(replacement.id, 1));
  expect((screen.getByRole("combobox") as HTMLSelectElement).value).toBe(replacement.id);
});

it("does not reopen a removed paper after a delayed local-file check returns its original ID", async () => {
  const { original } = await seed();
  let finish!: (file: Attachment) => void;
  api.download.mockImplementationOnce(() => new Promise<Attachment>(resolve => { finish = resolve; }));
  const opening = downloadPaper(english, defaultSelection, true);
  await waitFor(() => expect(finish).toBeTypeOf("function"));
  row = { ...row!, revision: row!.revision + 1, deletedAt: "2026-12-02T10:00:00Z" };
  finish(original);
  await expect(opening).rejects.toThrow(/移除|删除/);
  expect(api.request.mock.calls.every(([method]) => method !== "entity.put" && method !== "entity.batch")).toBe(true);
});

it("repairs a saved official answer with a missing local file from the reader retry action", async () => {
  const { original } = await seed(history);
  const extra = paperSupplements(history.id).find(s => s.id.endsWith("answer-history"))!;
  const broken = attachment(extra, "previous-local-answer");
  edit({ answerIds: [broken.id], attachmentIds: [original.id, broken.id] });
  let restored = false;
  api.preview.mockImplementation(async (id: string, page: number) => {
    if (id === broken.id && !restored) throw Error("原件文件不在本机");
    return { page, total: 2, image: "data:image/png;base64," + btoa(id) };
  });
  api.download.mockImplementationOnce(async () => {
    restored = true;
    return attachment(extra, "reimported-local-answer");
  });
  const reader = () => <DocumentFiles row={row!} onClose={vi.fn()} onExtract={vi.fn()} />;
  const view = render(reader());
  await screen.findByAltText("原件第 1 页");
  fireEvent.change(screen.getByRole("combobox"), { target: { value: broken.id } });
  await screen.findByText("原件文件不在本机");
  fireEvent.click(screen.getByRole("button", { name: "重试" }));
  await waitFor(() => expect(api.download).toHaveBeenCalledWith(extra.id));
  await waitFor(() => expect(row!.revision).toBeGreaterThan(3));
  view.rerender(reader());
  await screen.findByAltText("原件第 1 页");
  const options = screen.getAllByRole("option").filter(o => o.textContent === "答案 · " + extra.title + ".pdf");
  expect(options).toHaveLength(1);
  expect(screen.queryByRole("button", { name: "识别本页习题" })).toBeNull();
});

it("returns to local resources when another device deletes the paper being read", async () => {
  await seed();
  const view = render(<ResourcesPage />);
  fireEvent.click(await screen.findByRole("tab", { name: "本地资料" }));
  const scope = screen.getByRole("checkbox", { name: "仅当前学段学科" }) as HTMLInputElement;
  if (scope.checked) fireEvent.click(scope);
  fireEvent.click(await screen.findByRole("button", { name: "阅读原件" }));
  await screen.findByAltText("原件第 1 页");
  row = { ...row!, revision: row!.revision + 1, deletedAt: "2026-12-02T10:00:00Z" };
  app.revision++;
  view.rerender(<ResourcesPage />);
  await waitFor(() => expect(screen.queryByRole("region", { name: "本机原件阅读" })).toBeNull());
  expect(screen.getByRole("tab", { name: "本地资料" }).getAttribute("aria-selected")).toBe("true");
  expect(screen.queryByRole("button", { name: "另存原件" })).toBeNull();
  expect(app.toast).toHaveBeenCalledWith(expect.stringContaining("已移除"));
});
