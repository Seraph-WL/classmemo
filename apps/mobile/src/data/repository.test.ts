import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Repository } from "./repository.ts";
import type { SqlConnection, SqlDatabase, SqlValue } from "./contracts";

function database(path: string): SqlDatabase & { close(): void } {
  const raw = new DatabaseSync(path);
  let queue: Promise<unknown> = Promise.resolve();
  const connection: SqlConnection = {
    exec: async (sql) => {
      raw.exec(sql);
    },
    run: async (sql, ...p) => {
      raw.prepare(sql).run(...p);
    },
    get: async <T>(sql: string, ...p: SqlValue[]) =>
      (raw.prepare(sql).get(...p) as T) ?? null,
    all: async <T>(sql: string, ...p: SqlValue[]) =>
      raw.prepare(sql).all(...p) as T[],
  };
  return {
    ...connection,
    transaction<T>(work: (c: SqlConnection) => Promise<T>): Promise<T> {
      const task = queue.then(async () => {
        raw.exec("BEGIN IMMEDIATE");
        try {
          const result = await work(connection);
          raw.exec("COMMIT");
          return result;
        } catch (error) {
          raw.exec("ROLLBACK");
          throw error;
        }
      });
      queue = task.catch(() => {});
      return task;
    },
    close: () => raw.close(),
  };
}

test("mobile offline rows and revisions survive a native SQLite reopen", async () => {
  const dir = mkdtempSync(join(tmpdir(), "classmemo-mobile-"));
  const path = join(dir, "data.sqlite");
  let db = database(path);
  try {
    let repo = await Repository.open(db, randomUUID);
    assert.equal((await repo.request("entity.list")).total, 0);
    const c = await repo.request("entity.put", {
      kind: "class",
      data: { name: "一班" },
    });
    await assert.rejects(
      repo.request("entity.put", {
        kind: "class",
        id: c.id,
        expectedRevision: 0,
        data: { name: "lost" },
      }),
    );
    db.close();
    db = database(path);
    repo = await Repository.open(db, randomUUID);
    assert.equal(
      (await repo.request("entity.get", { id: c.id })).data.name,
      "一班",
    );
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test("mobile batches roll back all writes and pending changes on invalid data", async () => {
  const db = database(":memory:");
  try {
    const repo = await Repository.open(db, randomUUID);
    await assert.rejects(
      repo.request("entity.batch", {
        operations: [
          {
            method: "entity.put",
            params: { kind: "class", data: { name: "rollback" } },
          },
          {
            method: "entity.put",
            params: { kind: "student", data: { name: "", classIds: [] } },
          },
        ],
      }),
    );
    assert.equal((await repo.request("entity.list")).total, 0);
    assert.equal(
      (await db.get<{ total: number }>("SELECT COUNT(*) total FROM changes"))!
        .total,
      0,
    );
  } finally {
    db.close();
  }
});
test("mobile filters total, tombstones and restore agree with desktop behavior", async () => {
  const db = database(":memory:");
  try {
    const repo = await Repository.open(db, randomUUID);
    for (const done of [true, false])
      await repo.request("entity.put", {
        kind: "todo",
        data: { content: "跟进", done },
      });
    const items = await repo.request("entity.list", {
      kind: "todo",
      filters: { done: false },
    });
    assert.equal(items.total, 1);
    await repo.request("entity.delete", {
      id: items.items[0].id,
      expectedRevision: 1,
    });
    assert.equal(
      (await repo.request("entity.list", { filters: { deleted: true } })).total,
      1,
    );
    await repo.request("entity.restore", {
      id: items.items[0].id,
      expectedRevision: 2,
    });
    assert.equal((await repo.request("entity.list")).total, 2);
  } finally {
    db.close();
  }
});
test("mobile confirmation preserves raw text and cannot duplicate archived events", async () => {
  const db = database(":memory:");
  try {
    const repo = await Repository.open(db, randomUUID);
    const record = await repo.request("entity.put", {
      kind: "record",
      data: { text: "课堂原文", status: "pending", source: "text" },
    });
    const params = {
      recordId: record.id,
      observations: [
        { candidateName: "待确认", summary: "课堂表现", todos: ["跟进"] },
      ],
    };
    const result = await repo.request("records.confirm", params);
    assert.equal(result.record.data.text, "课堂原文");
    assert.equal(result.events.length, 1);
    await assert.rejects(repo.request("records.confirm", params));
    assert.equal(
      (await repo.request("entity.list", { kind: "todo" })).total,
      1,
    );
  } finally {
    db.close();
  }
});
test("mobile rejects impossible calendar dates before they enter desktop synchronization", async () => {
  const db = database(":memory:");
  try {
    const repo = await Repository.open(db, randomUUID);
    await assert.rejects(
      repo.request("entity.put", {
        kind: "lesson",
        data: { title: "错误日期", date: "2026-02-30", status: "planned" },
      }),
    );
    await assert.rejects(
      repo.request("entity.list", {
        kind: "lesson",
        filters: { dateFrom: "2026-02-30" },
      }),
    );
    const lesson = await repo.request("entity.put", {
      kind: "lesson",
      data: { title: "闰年日期", date: "2028-02-29", status: "planned" },
    });
    assert.equal(lesson.data.date, "2028-02-29");
  } finally {
    db.close();
  }
});
test("mobile applies the same UTF-8 byte size limit to non-ASCII entities as Rust", async () => {
  const db = database(":memory:");
  try {
    const repo = await Repository.open(db, randomUUID);
    await assert.rejects(
      repo.request("entity.put", {
        kind: "record",
        data: { text: "课".repeat(750000), source: "text", status: "pending" },
      }),
    );
    assert.equal((await repo.request("entity.list")).total, 0);
  } finally {
    db.close();
  }
});
test("reviewed question filtering is applied before pagination and preserves optional filter semantics", async () => {
  const db = database(":memory:");
  try {
    const repo = await Repository.open(db, randomUUID);
    for (const reviewed of [true, true, false, undefined])
      await repo.request("entity.put", {
        kind: "question",
        data: {
          stem: "待校对题",
          type: "short",
          answer: "",
          ...(reviewed === undefined ? {} : { reviewed }),
        },
      });
    const page = await repo.list({
      kind: "question",
      filters: { reviewed: true },
      limit: 1,
    });
    assert.equal(page.total, 2);
    assert.equal(page.items.length, 1);
    assert.equal(page.items[0].data.reviewed, true);
    assert.equal(
      (await repo.list({ kind: "question", filters: { reviewed: false } }))
        .total,
      1,
    );
    assert.equal(
      (await repo.list({ kind: "question", filters: { reviewed: null } }))
        .total,
      4,
    );
  } finally {
    db.close();
  }
});
