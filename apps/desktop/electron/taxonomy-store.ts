import { app, net } from "electron";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { taxonomySubjects, type TaxonomyAction, type TaxonomyResult, type TaxonomySubject } from "@classmemo/shared";
import pinned from "./taxonomy-release.json";
import { adaptTaxonomy } from "./taxonomy-adapter";
import { sharePending } from "./resource-flight";

const repository = "xiaoyang111222/cn-math-taxonomy";
const api = "https://api.github.com/repos/" + repository;
type FileRef = { bytes: number; blob: string };
type Release = { version: string; commit: string; files: Record<string, FileRef> };
type State = { active: Release; previous?: Release; installed?: boolean };
const baseline: Release = pinned;
const paths = Object.keys(baseline.files);
const hash = /^[a-f0-9]{40}$/;
const datedVersion = /^v\d{4}\.\d{2}\.\d{2}$/;
const pendingFiles = new Map<string, Promise<Buffer>>();
const operations = new Map<TaxonomySubject, Promise<unknown>>();

function validRelease(release: Release | undefined): release is Release {
  return !!release && datedVersion.test(release.version) && hash.test(release.commit) &&
    paths.every(path => {
      const file = release.files?.[path];
      return file && hash.test(file.blob) && Number.isSafeInteger(file.bytes) && file.bytes > 0 && file.bytes <= 16000000;
    }) && release.files.LICENSE.blob === baseline.files.LICENSE.blob;
}

async function bytesAt(url: string, limit: number, accept = "application/vnd.github+json") {
  const response = await net.fetch(url, {
    headers: { Accept: accept }, credentials: "omit", redirect: "error", signal: AbortSignal.timeout(30000),
  });
  if (!response.ok || !response.body) throw Error("数据源暂时不可用。");
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const next = await reader.read();
    if (next.done) break;
    size += next.value.length;
    if (size > limit) {
      await reader.cancel();
      throw Error("数据超过版本目录的大小。");
    }
    chunks.push(next.value);
  }
  return Buffer.concat(chunks);
}
async function metadata(path: string) {
  return JSON.parse((await bytesAt(api + path, 3000000)).toString("utf8"));
}
async function latestVersion(): Promise<string> {
  const release = await metadata("/releases/latest");
  if (release.prerelease || release.draft || !datedVersion.test(release.tag_name)) throw Error("上游没有可识别的正式数据版本。");
  return release.tag_name;
}
async function releaseFor(version: string): Promise<Release> {
  if (version === baseline.version) return baseline;
  const { object } = await metadata("/git/ref/tags/" + version);
  let target = object;
  if (target?.type === "tag" && hash.test(target.sha)) {
    target = (await metadata("/git/tags/" + target.sha)).object;
  }
  if (target?.type !== "commit" || !hash.test(target.sha)) throw Error("无法核实发布标签对应的提交。");
  const tree = await metadata("/git/trees/" + target.sha + "?recursive=1");
  if (tree.truncated || !Array.isArray(tree.tree)) throw Error("上游版本目录不完整。");
  const files: Record<string, FileRef> = {};
  for (const row of tree.tree) {
    if (row.type === "blob" && paths.includes(row.path)) files[row.path] = { blob: row.sha, bytes: row.size };
  }
  const release = { version, commit: target.sha, files };
  if (!validRelease(release)) throw Error("新版许可或数据结构有变化，请继续使用当前版本并查看上游发布说明。");
  return release;
}
async function writeAtomic(file: string, data: Buffer | string) {
  const temp = file + "." + randomUUID();
  try {
    await writeFile(temp, data, { flag: "wx", mode: 0o600 });
    await rename(temp, file);
  } finally { await rm(temp, { force: true }).catch(() => {}); }
}
function validBlob(data: Buffer, ref: FileRef) {
  return data.length === ref.bytes &&
    createHash("sha1").update("blob " + data.length + "\0").update(data).digest("hex") === ref.blob;
}
function cachedJson(folder: string, release: Release, path: string) {
  const ref = release.files[path], file = join(folder, ref.blob + ".json");
  return sharePending(pendingFiles, file, async () => {
    const disk = await readFile(file).catch(() => undefined);
    if (disk && validBlob(disk, ref)) return disk;
    const urls = [
      "https://cdn.jsdelivr.net/gh/" + repository + "@" + release.commit + "/" + path,
      "https://raw.githubusercontent.com/" + repository + "/" + release.commit + "/" + path,
      api + "/git/blobs/" + ref.blob,
    ];
    for (const url of urls) {
      const data = await bytesAt(url, ref.bytes, "application/vnd.github.raw+json").catch(() => undefined);
      if (!data || !validBlob(data, ref)) continue;
      await writeAtomic(file, data);
      return data;
    }
    throw Error("无法取得与发布版本一致的数据，请检查网络后重试。");
  }).then(data => JSON.parse(data.toString("utf8")));
}
async function getState(file: string): Promise<State> {
  let content;
  try { content = await readFile(file, "utf8"); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { active: baseline };
    throw error;
  }
  const state = JSON.parse(content) as State;
  if (!validRelease(state.active) || (state.previous && !validRelease(state.previous))) throw Error("本机题集版本记录无效。");
  return state;
}
async function manage(subject: TaxonomySubject, action: TaxonomyAction, expected?: unknown): Promise<TaxonomyResult> {
  const folder = join(app.getPath("userData"), "taxonomy");
  const file = join(folder, subject + ".json"), state = await getState(file);
  const status = { version: state.active.version, commit: state.active.commit, previous: state.previous?.version, installed: !!state.installed };
  if (action === "status") return status;
  if (action === "check") {
    const latest = await latestVersion();
    return { ...status, available: latest > state.active.version ? latest : undefined };
  }
  let release = state.active;
  if (action === "update") {
    const latest = await latestVersion();
    if (latest !== expected) throw Error("上游发布版本已变化，请重新检查更新。");
    if (latest > release.version) release = await releaseFor(latest);
  }
  if (action === "rollback") {
    if (!state.previous) throw Error("本学科没有可回退的数据版本。");
    release = state.previous;
  }
  await mkdir(folder, { recursive: true });
  const [topics, edges, questions] = await Promise.all(
    ["data/topics.json", "data/dependencies.json", "data/questions/" + subject + ".json"].map(path => cachedJson(folder, release, path)),
  );
  const content = adaptTaxonomy(subject, topics, edges, questions);
  const changed = release.commit !== state.active.commit;
  const previous = changed ? state.active : state.previous;
  if (changed || !state.installed) await writeAtomic(file, JSON.stringify({ active: release, previous, installed: true }));
  return { ...content, version: release.version, commit: release.commit, previous: previous?.version, installed: true };
}

export function manageTaxonomy(key: unknown, act: unknown, expected?: unknown): Promise<TaxonomyResult> {
  if (typeof key !== "string" || !Object.hasOwn(taxonomySubjects, key) ||
      typeof act !== "string" || !["status", "load", "check", "update", "rollback"].includes(act)) {
    return Promise.reject(Error("无效的知识图谱操作。"));
  }
  const subject = key as TaxonomySubject;
  const request = (operations.get(subject) ?? Promise.resolve()).catch(() => {}).then(() => manage(subject, act as TaxonomyAction, expected));
  operations.set(subject, request);
  const clear = () => { if (operations.get(subject) === request) operations.delete(subject); };
  void request.then(clear, clear);
  return request;
}
