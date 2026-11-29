import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { BrowserWindow, dialog, net } from "electron";
import type { Attachment } from "@classmemo/shared";
import { isAttachmentId } from "./security";
import type { WorkerClient } from "./worker-client";
import officialPapers from "../../../packages/shared/src/official-papers.json";

import curriculumFiles from "../../../packages/shared/src/curriculum-downloads.json";

export async function downloadOfficialPaper(worker: WorkerClient, id: unknown) {
  const paper = [...officialPapers, ...curriculumFiles].find(
    (entry) => entry.id === id,
  );
  if (!paper) throw new Error("此资料不在官方来源目录中。");
  const folder = await mkdtemp(join(tmpdir(), "classmemo-resource-"));
  try {
    const response = await net.fetch(paper.pdfUrl, {
      redirect: "error",
      credentials: "omit",
      signal: AbortSignal.timeout(240_000),
    });
    if (!response.ok || !response.body)
      throw new Error("发布方暂时无法提供文件，可打开来源页查看。");
    const path = join(folder, paper.title + ".pdf");
    let size = 0;
    const hash = createHash("sha256");
    const check = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        size += chunk.length;
        if (size > paper.bytes)
          return done(new Error("发布文件大小已变化，请前往来源页重新核对。"));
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
    return await worker.request<Attachment>("attachments.import", { path });
  } finally {
    await rm(folder, { recursive: true, force: true });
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
