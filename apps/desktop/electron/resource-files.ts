import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { copyFile, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { BrowserWindow, dialog, net } from "electron";
import type { Attachment } from "@classmemo/shared";
import { sharePending } from "./resource-flight";
import { isAttachmentId } from "./security";
import type { WorkerClient } from "./worker-client";
import officialPapers from "../../../packages/shared/src/official-papers.json";
import regionalPapers from "../../../packages/shared/src/regional-papers.json";

import excerpts from "../../../packages/shared/src/exam-excerpts.json";
import highMath from "../../../packages/shared/src/high-math-papers.json";
import mainlandTextbooks from "../../../packages/shared/src/mainland-textbooks.json";
import curriculumFiles from "../../../packages/shared/src/curriculum-downloads.json";

const downloadableFiles = [
  ...officialPapers,
  ...regionalPapers,
  ...regionalPapers.flatMap((p) => p.supplements),
  ...curriculumFiles,
  ...mainlandTextbooks,
  ...highMath,
  ...excerpts,
];
const pendingFiles = new WeakMap<WorkerClient, Map<string, Promise<Attachment>>>();

export async function downloadOfficialPaper(worker: WorkerClient, id: unknown, progress?: (percent: number) => void) {
  const paper = downloadableFiles.find((entry) => entry.id === id);
  if (!paper) throw new Error("此资料不在官方来源目录中。");
  let pending = pendingFiles.get(worker);
  if (!pending) {
    pending = new Map();
    pendingFiles.set(worker, pending);
  }
  return sharePending(pending, paper.sha256, () => downloadFile(worker, paper, progress));
}

async function downloadFile(worker: WorkerClient, paper: (typeof downloadableFiles)[number], progress?: (percent: number) => void) {
  const attachments = await worker.request<Attachment[]>(
    "attachments.list",
    {},
  );
  const local = attachments.find(
    (file) => file.sha256 === paper.sha256 && file.size === paper.bytes,
  );
  if (local) {
    const path = await worker
      .request<string>("internal.attachmentPath", { id: local.id })
      .catch(() => "");
    if (path && (await stat(path).catch(() => null))?.size === paper.bytes)
      return local;
  }
  const folder = await mkdtemp(join(tmpdir(), "classmemo-resource-"));
  const path = join(folder, paper.title + ".pdf");
  try {
    const urls = [paper.pdfUrl];
    const math = highMath.find(entry => entry.id === paper.id);
    if (math) {
      const pathAtCommit = new URL(math.sourceUrl).pathname.split("/blob/")[1];
      const refEnd = pathAtCommit.indexOf("/");
      const objectPath = "deekur/gaokaomath@" + pathAtCommit.slice(0, refEnd) + pathAtCommit.slice(refEnd);
      urls.push("https://gcore.jsdelivr.net/gh/" + objectPath, "https://cdn.jsdelivr.net/gh/" + objectPath,
        "https://raw.githubusercontent.com/deekur/gaokaomath/" + pathAtCommit);
    }
    const sources = [...new Set(urls)];
    for (const [index, url] of sources.entries()) {
      try {
        await fetchVerifiedPdf(url, path, paper, progress);
        break;
      } catch (error) {
        if (index === sources.length - 1) throw error;
        await rm(path, { force: true });
      }
    }
    const imported = await worker.request<Attachment>("attachments.import", { path });
    return local ?? imported;
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

async function fetchVerifiedPdf(url: string, path: string, paper: { bytes: number; sha256: string }, progress?: (percent: number) => void) {
  const timer = new AbortController();
  let idle = setTimeout(() => timer.abort(), 30_000);
  try {
    const response = await net.fetch(url, {
      redirect: "error",
      credentials: "omit",
      ...(new URL(url).hostname === "api.github.com"
        ? { headers: { Accept: "application/vnd.github.raw+json" } }
        : {}),
      signal: timer.signal,
    });
    if (!response.ok || !response.body)
      throw new Error("发布方暂时无法提供文件，可打开来源页查看。");
    let size = 0;
    let lastUpdate = 0;
    const hash = createHash("sha256");
    const check = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        clearTimeout(idle);
        idle = setTimeout(() => timer.abort(), 90_000);
        size += chunk.length;
        if (size > paper.bytes)
          return done(new Error("发布文件大小已变化，请前往来源页重新核对。"));
        if (progress && Date.now() - lastUpdate >= 250) {
          lastUpdate = Date.now();
          progress(Math.min(99, Math.floor(size / paper.bytes * 100)));
        }
        hash.update(chunk);
        done(null, chunk);
      },
    });
    await pipeline(
      Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]),
      check,
      createWriteStream(path, { mode: 0o600, flags: "wx" }),
    );
    if (size !== paper.bytes || hash.digest("hex") !== paper.sha256)
      throw new Error("发布文件校验失败，请前往来源页重新核对。");
  } catch (error) {
    if (timer.signal.aborted || (error instanceof Error && /net::ERR_|^Failed to fetch/i.test(error.message))) {
      throw Error("下载中断，文件未保存。请检查网络后重试，或打开来源页查看。");
    }
    throw error;
  } finally {
    clearTimeout(idle);
  }
}

export async function exportResourceFile(
  worker: WorkerClient,
  window: BrowserWindow,
  id: unknown,
) {
  if (typeof id !== "string" || !isAttachmentId(id))
    throw new Error("无效的资料编号。");
  const [file] = await worker.request<Attachment[]>("attachments.list", {
    ids: [id],
  });
  if (!file) throw new Error("未找到原件，请检查本机附件。");
  const source = await worker.request<string>("internal.attachmentPath", {
    id,
  });
  const target = await dialog.showSaveDialog(window, {
    title: "另存原件",
    defaultPath: basename(file.name.replaceAll("\\", "/")),
  });
  if (target.canceled || !target.filePath) return { cancelled: true };
  await copyFile(source, target.filePath);
  return { cancelled: false };
}
