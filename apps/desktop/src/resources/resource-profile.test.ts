import { beforeEach, expect, it, vi } from "vitest";
import { workstationId, type Entity } from "@classmemo/shared";
import { browseFilters, loadResourceProfile, loadResourceSelection, saveResourcePreference } from "./model";

const api = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("../api", () => api);
const rows = new Map<string, Entity>();
async function writeSetting(key: string, value: unknown) {
  const id = await workstationId("extension", "settings", key);
  rows.set(id, { id, kind: "workstation", revision: 1, updatedAt: "", data: { value } });
}
beforeEach(() => {
  rows.clear();
  api.request.mockImplementation(async (method, params) => {
    if (method === "entity.get") return rows.get(params.id) || null;
    if (method !== "entity.put") throw Error(method);
    const revision = rows.get(params.id)?.revision || 0;
    if (params.expectedRevision !== revision) throw Error("revision conflict");
    const row = { ...params, revision: revision + 1 };
    rows.set(row.id, row);
    return row;
  });
});

it("reads teacher and school settings on first use, including an upstream subject alias and grade", async () => {
  await writeSetting("teacher", { name: "丁老师", subject: "政治" });
  await writeSetting("stage", "高中");
  await writeSetting("grade", "高二");
  expect(await loadResourceSelection()).toMatchObject({ stage: "高中", subject: "思想政治", grade: "高二", volume: "必修第一册" });
  await writeSetting("stage", "初中");
  await writeSetting("grade", "初二");
  await writeSetting("teacher", { name: "丁老师", subject: "道法" });
  expect(await loadResourceSelection()).toMatchObject({ stage: "初中", subject: "道德与法治", grade: "八年级" });
});

it("remembers explicit filters for the same teacher and school across reopening, keeping the saved range intact", async () => {
  await writeSetting("teacher", { name: "孙老师", subject: "语文" });
  await writeSetting("stage", "小学");
  await writeSetting("school", "第一小学");
  const original = await loadResourceProfile();
  const mathRange = { ...original.value, subject: "数学", chapter: "长度单位", questionIds: ["saved-question"] };
  const math = await saveResourcePreference(original, { range: mathRange, browse: browseFilters(original.teacher, "小学", "数学") });
  expect((await loadResourceProfile()).value).toEqual(mathRange);
  await saveResourcePreference(math, { ...math.preference, browse: {} });
  expect(await loadResourceSelection()).toMatchObject({ subject: "语文", chapter: "", questionIds: [] });
  const other = await loadResourceProfile();
  await saveResourcePreference(other, { ...other.preference, browse: browseFilters(other.teacher, "小学", "数学") });
  expect(await loadResourceSelection()).toEqual(mathRange);
  await writeSetting("teacher", { name: "江老师", subject: "英语" });
  expect(await loadResourceSelection()).toMatchObject({ subject: "英语", questionIds: [] });
  await writeSetting("teacher", { name: "孙老师", subject: "语文" });
  await writeSetting("school", "第二小学");
  expect(await loadResourceSelection()).toMatchObject({ subject: "语文", chapter: "" });
  await writeSetting("school", "第一小学");
  expect(await loadResourceSelection()).toEqual(mathRange);
});

it("follows changes to the teacher's unpinned dimensions and starts fresh in an empty workspace", async () => {
  await writeSetting("teacher", { name: "周老师", subject: "数学" });
  await writeSetting("stage", "初中");
  const old = await loadResourceProfile();
  await saveResourcePreference(old, { browse: browseFilters(old.teacher, "初中", "地理") });
  await writeSetting("stage", "高中");
  expect(await loadResourceSelection()).toMatchObject({ stage: "高中", subject: "地理", grade: "高一" });
  const update = await loadResourceProfile();
  await saveResourcePreference(update, { browse: {} });
  await writeSetting("teacher", { name: "周老师", subject: "英语" });
  expect(await loadResourceSelection()).toMatchObject({ stage: "高中", subject: "英语" });
  rows.clear();
  expect(await loadResourceSelection()).toMatchObject({ stage: "初中", subject: "数学", questionIds: [] });
});
