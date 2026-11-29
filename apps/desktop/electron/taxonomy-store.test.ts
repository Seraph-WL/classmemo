// @vitest-environment node
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { beforeEach, afterEach, expect, it, vi } from "vitest";


const fixture = vi.hoisted(() => ({
  commit: "a".repeat(40), next: "b".repeat(40), version: "v2026.11.27", newVersion: "v2026.12.01",
  path: "", fetch: vi.fn<typeof fetch>(),
}));
vi.mock("electron", () => ({ app: { getPath: () => fixture.path }, net: { fetch: fixture.fetch } }));
const topic = { id: "t1", name: "测试知识点", grade: 14, chapter: "选择性必修", domain: "代数", description: "目标", mastery_criteria: [], standards: [] };
const question = { id: "t1_q1", topicId: "t1", prompt: "示例", difficulty: "basic", type: "choice",
  choices: [{ key: "A", text: "甲" }, { key: "B", text: "乙" }], answer: "A", explanation: "说明" };
function ref(data: string) {
  const bytes = Buffer.byteLength(data);
  return { bytes, blob: createHash("sha1").update("blob " + bytes + "\0" + data).digest("hex") };
}
const files: Record<string, string> = {
  LICENSE: "test fixture license", "data/topics.json": JSON.stringify([topic]), "data/dependencies.json": "[]",
  "data/questions/math.json": JSON.stringify([question]),
};
function manifest(payload: Record<string, string>) {
  return Object.fromEntries(Object.entries(payload).map(([k, v]) => [k, ref(v)]));
}
vi.mock("./taxonomy-release.json", () => ({
  get default() { return { version: fixture.version, commit: fixture.commit, files: manifest(files) }; },
}));
const { manageTaxonomy } = await import("./taxonomy-store");
beforeEach(async () => { fixture.path = await mkdtemp(join(tmpdir(), "cm-taxonomy-")); });
afterEach(async () => { fixture.fetch.mockReset(); await rm(fixture.path, { recursive: true, force: true }); });

function upstream(updated: Record<string, string>, corrupt = false) {
  const refs = manifest(updated);
  fixture.fetch.mockImplementation(async input => {
    const url = String(input);
    if (url.endsWith("/releases/latest")) return Response.json({ tag_name: fixture.newVersion });
    if (url.includes("/git/ref/tags/")) return Response.json({ object: { type: "commit", sha: fixture.next } });
    if (url.includes("/git/trees/")) return Response.json({ tree: Object.entries(refs).map(([path, r]) =>
      ({ path, type: "blob", sha: r.blob, size: r.bytes })) });
    const current = url.includes(fixture.next) || url.includes("/git/blobs/") ? updated : files;
    const path = Object.keys(current).find(p => url.endsWith("/" + p) || url.endsWith(ref(current[p]).blob));
    if (!path) return new Response("missing", { status: 404 });
    return new Response(corrupt && current === updated ? "corrupt" : current[path]);
  });
}

it("installs one subject and global graph files, verifies the release before switching and rolls back offline", async () => {
  const updated = { ...files, "data/questions/math.json": JSON.stringify([{ ...question, prompt: "新版示例" }]) };
  upstream(updated);
  const initial = await manageTaxonomy("math", "load");
  expect(initial.topics?.[0]).toMatchObject({ grade: "高中", stage: "高中", chapter: "选择性必修" });
  expect(fixture.fetch).toHaveBeenCalledTimes(3);
  expect((await manageTaxonomy("math", "check")).available).toBe(fixture.newVersion);
  upstream(updated, true);
  await expect(manageTaxonomy("math", "update", fixture.newVersion)).rejects.toThrow(/版本一致/);
  expect((await manageTaxonomy("math", "status")).version).toBe(fixture.version);
  upstream(updated);
  await expect(manageTaxonomy("math", "update", "v2026.11.30")).rejects.toThrow(/发布版本已变化/);
  const upgraded = await manageTaxonomy("math", "update", fixture.newVersion);
  expect(upgraded.questions?.[0].stem).toBe("新版示例");
  fixture.fetch.mockRejectedValue(Error("offline"));
  const rollback = await manageTaxonomy("math", "rollback");
  expect(rollback.questions?.[0].stem).toBe("示例");
  expect((await manageTaxonomy("math", "load")).version).toBe(fixture.version);
});

it("rejects changed licensing and unknown requests without altering the active version", async () => {
  upstream({ ...files, LICENSE: "changed" });
  await expect(manageTaxonomy("math", "update", fixture.newVersion)).rejects.toThrow(/许可或数据结构/);
  await expect(manageTaxonomy("__proto__", "load")).rejects.toThrow();
  expect((await manageTaxonomy("math", "status")).installed).toBe(false);
});
