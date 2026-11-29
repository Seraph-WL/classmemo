import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Attachment, Entity, QuestionData } from "@classmemo/shared";
import { Repository } from "../data/repository";
import type {
  MobileWorkspace,
  SqlConnection,
  SqlDatabase,
  SqlValue,
} from "../data/contracts";
import { savePhotoInbox, completePhotoInbox, isPhotoInbox } from "./photoInbox";

function database(path: string): SqlDatabase & { close(): void } {
  const raw = new DatabaseSync(path);
  const connection: SqlConnection = {
    exec: async (sql) => {
      raw.exec(sql);
    },
    run: async (sql, ...params) => {
      raw.prepare(sql).run(...params);
    },
    get: async <T>(sql: string, ...params: SqlValue[]) =>
      (raw.prepare(sql).get(...params) as T) ?? null,
    all: async <T>(sql: string, ...params: SqlValue[]) =>
      raw.prepare(sql).all(...params) as T[],
  };
  return {
    ...connection,
    async transaction(work) {
      raw.exec("BEGIN IMMEDIATE");
      try {
        const result = await work(connection);
        raw.exec("COMMIT");
        return result;
      } catch (error) {
        raw.exec("ROLLBACK");
        throw error;
      }
    },
    close() {
      raw.close();
    },
  };
}
function workspace(repo: Repository) {
  return {
    request: async (method: string, params: Record<string, unknown> = {}) => {
      if (method === "questions.recognize") throw new Error("尚未配置视觉模型");
      return repo.request(method as any, params);
    },
  } as unknown as MobileWorkspace;
}
const photo: Attachment = {
  id: "original-photo",
  name: "随手拍题.jpg",
  mimeType: "image/jpeg",
  size: 100,
  sha256: "a".repeat(64),
  createdAt: new Date().toISOString(),
};

test("a captured photo remains discoverable as an unreviewed inbox item after a failed model call and SQLite reopen", async () => {
  const directory = mkdtempSync(join(tmpdir(), "classmemo-photo-inbox-"));
  const path = join(directory, "workspace.sqlite");
  let db = database(path);
  try {
    let repo = await Repository.open(db, randomUUID);
    await repo.saveAttachment(photo);
    const captured = await savePhotoInbox(workspace(repo), photo, {
      text: "图中第二小题，需要核对条件",
    });
    assert.equal(captured.data.reviewed, false);
    await assert.rejects(
      workspace(repo).request("questions.recognize", {
        attachmentId: photo.id,
      }),
    );
    db.close();
    db = database(path);
    repo = await Repository.open(db, randomUUID);
    const reopened = await repo.request("entity.list", {
      kind: "question",
      limit: 20,
    });
    assert.equal(reopened.total, 1);
    assert.ok(isPhotoInbox(reopened.items[0].data));
    assert.deepEqual(reopened.items[0].data.attachmentIds, [photo.id]);
    assert.equal(reopened.items[0].data.stem, "图中第二小题，需要核对条件");
    assert.equal((await repo.attachment(photo.id))?.name, photo.name);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("confirming recognized questions atomically replaces the inbox item and preserves its original photo without making it a print figure", async () => {
  const db = database(":memory:");
  try {
    const repo = await Repository.open(db, randomUUID);
    const app = workspace(repo);
    const inbox = await savePhotoInbox(app, photo);
    const draft: QuestionData = {
      stem: "1 + 1 = ?",
      type: "short",
      answer: "2",
      reviewed: false,
    };
    const newer = (await repo.request("entity.put", {
      kind: "question",
      id: inbox.id,
      expectedRevision: inbox.revision,
      data: { ...inbox.data, title: "另一台设备更新了照片说明" },
    })) as Entity<QuestionData>;
    await assert.rejects(completePhotoInbox(app, [draft], inbox));
    assert.equal(
      (await repo.request("entity.list", { kind: "question" })).total,
      1,
      "stale confirmation rolls back new questions",
    );
    await completePhotoInbox(app, [draft], newer);
    const saved = await repo.request("entity.list", { kind: "question" });
    assert.equal(saved.total, 1);
    assert.equal(saved.items[0].data.reviewed, true);
    assert.ok(!isPhotoInbox(saved.items[0].data));
    assert.deepEqual(saved.items[0].data.attachmentIds, [photo.id]);
    assert.equal(saved.items[0].data.figureAttachmentIds, undefined);
    assert.ok((await repo.get(inbox.id))?.deletedAt);
  } finally {
    db.close();
  }
});
