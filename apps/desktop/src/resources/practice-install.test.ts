import { beforeEach, expect, it, vi } from "vitest";
import { workstationId } from "@classmemo/shared";
import { extensionWrite, grades, libraryCollection, subjects } from "./model";
import { practicePacks, practiceSheet } from "./practice";
import { installPractice } from "./practice-install";
import { practiceRows, putPicks } from "./shelf";

const api = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("../api", async (original) => ({
  ...await original<typeof import("../api")>(), request: api.request,
}));

type Write = { id: string; kind: string; expectedRevision: number; data: Record<string, any> };
type Stored = Omit<Write, "expectedRevision"> & { revision: number; deletedAt?: string };
const rows = new Map<string, Stored>();
let race: (() => void) | undefined;
let batches = 0;
const rainfall = practicePacks.find(pack => pack.id === "primary-water")!;
const music = practicePacks.find(pack => pack.id === "primary-beat-messages")!;
beforeEach(() => {
  rows.clear();
  batches = 0;
  race = undefined;
  api.request.mockReset();
  api.request.mockImplementation(async (method, params) => {
    if (method === "entity.get") return rows.get(params.id) || null;
    if (method !== "entity.batch") throw new Error("Unexpected method " + method);
    batches++;
    race?.();
    const pending = new Map(rows);
    for (const op of params.operations as {params: Write}[]) {
      const {id, kind, expectedRevision, data} = op.params;
      const revision = pending.get(id)?.revision || 0;
      if (revision !== expectedRevision) throw new Error("Revision conflict");
      pending.set(id, {id, kind, data, revision: revision + 1});
    }
    for (const [id, row] of pending) rows.set(id, row);
  });
});

it("publishes grade-appropriate keyed exercises with individual grading data, choices, and answer pages", () => {
  const items = practicePacks.flatMap(pack => pack.questions);
  expect(new Set(items.map(q => q.stem)).size).toBe(items.length);
  const additions = items.filter(q => q.practiceKey);
  expect(additions.length).toBeGreaterThanOrEqual(74);
  for (const pack of practicePacks) {
    expect(grades[pack.range.stage]).toContain(pack.range.grade);
    expect(subjects[pack.range.stage]).toContain(pack.range.subject);
    const extra = pack.questions.filter(q => q.practiceKey);
    expect(new Set(extra.map(q => q.practiceKey)).size).toBe(extra.length);
    for (const q of extra) {
      expect(q.knowledgePoints?.[0]).toBeTruthy();
      expect(["easy", "medium", "hard"]).toContain(q.difficulty);
      expect(q.explanation?.trim().length).toBeGreaterThan(7);
      expect(q.answer.trim()).not.toBe("");
      expect(q.source).toContain("ClassMemo 原创练习");
      if (q.type === "single") {
        expect(q.answer).toMatch(/^[A-D]$/);
        expect(q.options?.[q.answer.charCodeAt(0) - 65]).toBeTruthy();
        expect(new Set(q.options).size).toBe(q.options!.length);
      }
    }
  }
  const [pupil, teacher] = practiceSheet(music).split('<div class="answers">');
  expect(pupil).toContain("C. 第 3 拍");
  expect(pupil).not.toContain(music.questions[0].explanation);
  expect(teacher).toContain(music.questions[0].explanation);
  expect(teacher).toContain("基础 · 休止与拍点");
});

it("uses the published IDs for unkeyed material and stable explicit IDs across a pack reorder", async () => {
  const rain = practiceRows(rainfall);
  expect(await rain[0].id()).toBe(await workstationId("practice-question", "primary-water", "0"));
  const reordered = practiceRows({...music, questions: [...music.questions].reverse()});
  for (const item of practiceRows(music)) {
    const alternate = reordered.find(q => q.data.stem === item.data.stem)!;
    expect(await item.id()).toBe(await alternate.id());
    expect(item.data).not.toHaveProperty("practiceKey");
  }
});

it("upgrades by appending missing entries while retaining teachers' order, edits, removals and paper snapshots", async () => {
  const candidates = practiceRows(rainfall);
  const old = candidates.slice(0, 3);
  const ids = await putPicks(old, "原卷");
  const [paper] = [...rows.values()].filter(r => r.kind === "paper");
  const snapshot = structuredClone(paper.data);
  const teacherCopy = {...rows.get(ids[0])!, revision: 2, data: {...old[0].data, stem: "本班改写"}};
  rows.set(ids[0], teacherCopy);
  rows.set(ids[1], {...rows.get(ids[1])!, deletedAt: "2026-10-01"});
  const legacy = (await extensionWrite(libraryCollection, rainfall.id, {
    ...rainfall.range, type: "practice", title: "本班资料", packId: rainfall.id,
    questionIds: [ids[2], ids[1], "teacher-question", ids[0]], attachmentIds: ["teacher-file"], answerIds: [],
  }, 0, ["teacher-file"])).params;
  rows.set(legacy.id, {...legacy, revision: 1});
  await installPractice(rainfall);
  const book = rows.get(legacy.id)!;
  expect(book.data.value).toMatchObject({packVersion: 2, title: "本班资料", attachmentIds:["teacher-file"],
    questionIds: [ids[2], "teacher-question", ids[0], await candidates[3].id(), await candidates[4].id()]});
  expect(book.data.attachmentIds).toEqual(["teacher-file"]);
  expect(rows.get(ids[1])?.deletedAt).toBeTruthy();
  expect(rows.get(ids[0])).toEqual(teacherCopy);
  expect(rows.get(paper.id)?.data).toEqual(snapshot);
  const writes = batches;
  await installPractice(rainfall);
  expect(batches).toBe(writes);
  expect(rows.get(legacy.id)).toEqual(book);
});

it("reuses a question selected in another window during an installation", async () => {
  const [first] = practiceRows(music);
  const id = await first.id();
  race = () => {
    race = undefined;
    rows.set(id, {kind: "question", id, revision: 1, data: {...first.data, stem: "其他窗口已校订"}});
  };
  await installPractice(music);
  expect(batches).toBe(2);
  expect([...rows.values()].filter(r => r.kind === "question")).toHaveLength(music.questions.length);
  await putPicks([first], "校订版");
  const paper = [...rows.values()].find(r => r.kind === "paper")!;
  expect(paper.data.items[0]).toMatchObject({questionId: id, question: {stem: "其他窗口已校订", type: "single", answer: "C"}});
});
