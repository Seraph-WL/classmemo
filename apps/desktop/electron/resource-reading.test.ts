// @vitest-environment node
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readExamDataset } from "./resource-reading";
import { downloadOfficialPaper } from "./resource-files";
import type { WorkerClient } from "./worker-client";

const { fetchFile, profile } = vi.hoisted(() => ({
  fetchFile: vi.fn<typeof fetch>(),
  profile: { folder: "" },
}));
vi.mock("electron", () => ({
  app: { getPath: () => profile.folder },
  net: { fetch: fetchFile },
}));
vi.mock("../../../packages/shared/src/exam-datasets.json", () => ({
  default: [{
    id: "dataset-fixture", bytes: 29,
    sha256: "fc62496f6fdbfe6b2fd0fc255d5e4b818fcaeb2ed166a7a4fb17cc18b6f86f66",
    repo: "fixture", ref: "commit", path: "file.json", blob: "blob",
  }],
}));
vi.mock("../../../packages/shared/src/official-papers.json", () => ({
  default: [{ id: "paper-fixture", title: "源文件", bytes: 29,
    sha256: "fc62496f6fdbfe6b2fd0fc255d5e4b818fcaeb2ed166a7a4fb17cc18b6f86f66",
    pdfUrl: "https://publisher.example/file.pdf",
  }],
}));

vi.mock("../../../packages/shared/src/high-math-papers.json", () => ({
  default: [{ id: "math-fixture", title: "数学卷", bytes: 29,
    sha256: "fc62496f6fdbfe6b2fd0fc255d5e4b818fcaeb2ed166a7a4fb17cc18b6f86f66",
    pdfUrl: "https://api.github.com/repos/deekur/gaokaomath/git/blobs/fixture",
    sourceUrl: "https://github.com/deekur/gaokaomath/blob/commit/paper.pdf",
  }],
}));

const content = '[{"stem":"甲","answer":"A"}]';
const digest = createHash("sha256").update(content).digest("hex");
const dataset = () => readExamDataset("dataset-fixture");
const cacheFolder = () => join(profile.folder, "exam-datasets");
const cached = () => join(cacheFolder(), digest + ".json");
beforeEach(async () => {
  profile.folder = await mkdtemp(join(tmpdir(), "cm-resource-cache-"));
  fetchFile.mockReset().mockImplementation(async () => new Response(content));
});
afterEach(async () => { await rm(profile.folder, { recursive: true, force: true }); });

it("shares a concurrent download, then loads its verified disk cache without network", async () => {
  expect(await Promise.all([dataset(), dataset(), dataset()])).toEqual([content, content, content]);
  expect(fetchFile).toHaveBeenCalledTimes(1);
  expect(await readFile(cached(), "utf8")).toBe(content);
  fetchFile.mockRejectedValue(new Error("offline"));
  expect(await dataset()).toBe(content);
  expect(fetchFile).toHaveBeenCalledTimes(1);
});

it("returns validated material when the cache cannot be created or renamed", async () => {
  await writeFile(cacheFolder(), "occupied");
  expect(await dataset()).toBe(content);
  fetchFile.mockRejectedValue(new Error("offline"));
  await rm(cacheFolder());
  await mkdir(cached(), { recursive: true });
  expect(await dataset()).toBe(content);
  expect(await readdir(cacheFolder())).toEqual([digest + ".json"]);
  await rm(cached(), { recursive: true });
  expect(await dataset()).toBe(content);
  expect(await readFile(cached(), "utf8")).toBe(content);
  expect(fetchFile).toHaveBeenCalledTimes(1);
});

it("rejects invalid network bytes and retries after failure, repairing a damaged cache", async () => {
  await mkdir(cacheFolder());
  await writeFile(cached(), "corrupt");
  fetchFile.mockImplementation(async () => new Response(content.replace("甲", "乙")));
  await expect(dataset()).rejects.toThrow(/已校验/);
  fetchFile.mockImplementation(async () => new Response(content));
  expect(await dataset()).toBe(content);
  expect(await readFile(cached(), "utf8")).toBe(content);
});

it("downloads and imports a selected original only once across concurrent readers", async () => {
  const saved = { id: "source-attachment" };
  const request = vi.fn(async (method: string, params: { path?: string }) => {
    if (method === "attachments.list") return [];
    if (method === "attachments.import" && params.path) {
      expect(await readFile(params.path, "utf8")).toBe(content);
      return saved;
    }
    throw Error(method);
  });
  const worker = { request } as unknown as WorkerClient;
  expect(await Promise.all([
    downloadOfficialPaper(worker, "paper-fixture"),
    downloadOfficialPaper(worker, "paper-fixture"),
  ])).toEqual([saved, saved]);
  expect(fetchFile).toHaveBeenCalledTimes(1);
  expect(request.mock.calls.filter(([method]) => method === "attachments.import")).toHaveLength(1);
});


it("explains a network interruption and never imports an incomplete paper", async () => {
  const request = vi.fn(async () => []);
  fetchFile.mockRejectedValueOnce(Error("net::ERR_CONTENT_LENGTH_MISMATCH"));
  await expect(downloadOfficialPaper({ request } as unknown as WorkerClient, "paper-fixture"))
    .rejects.toThrow("下载中断，文件未保存");
  expect(request).toHaveBeenCalledTimes(1);
});

it("uses the verified math mirror after an incomplete response created a partial file", async () => {
  fetchFile.mockResolvedValueOnce(new Response("partial"));
  const request = vi.fn(async (method: string, params: { path?: string }) => {
    if (method === "attachments.list") return [];
    expect(method).toBe("attachments.import");
    expect(await readFile(params.path!, "utf8")).toBe(content);
    return { id: "verified-mirror" };
  });
  await expect(downloadOfficialPaper({ request } as unknown as WorkerClient, "math-fixture"))
    .resolves.toEqual({ id: "verified-mirror" });
  expect(fetchFile).toHaveBeenCalledTimes(2);
});
