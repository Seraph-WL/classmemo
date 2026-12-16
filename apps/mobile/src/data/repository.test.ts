import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { QuickNote } from "./quick-note";
import { Repository } from "./repository.ts";
import type { SqlConnection, SqlDatabase, SqlValue } from "./contracts";
import type { SyncChange } from "@classmemo/shared";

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

test("score feedback accepts only bank questions or snapshots from its own paper and preserves historical selections", async () => {
  const db = database(":memory:");
  try {
    const repo = await Repository.open(db, randomUUID);
    const put = (id: string, kind: string, data: object) => repo.request("entity.put", { id, kind, data });
    const question = { stem: "题目", type: "short", answer: "答案" };
    for (const id of ["s1", "s2"]) await put(id, "student", { name: id, classIds: [] });
    await put("bank", "question", question);
    await put("reference", "question", question);
    await put("p1", "paper", { title: "答案卡", items: [
      { questionId: "item1", points: 5, question },
      { questionId: "item2", points: 5, question },
      { questionId: "reference", points: 1 },
    ] });
    await put("p2", "paper", { title: "另一份卷", items: [{ questionId: "foreign", points: 5, question }] });
    await assert.rejects(put("bad", "paper", { title: "无效快照", items: [{ questionId: "bank", points: 1, question: null }] }));
    const exam = { title: "测验", date: "2026-12-16", maxScore: 11 };
    await put("e1", "assessment", { ...exam, paperId: "p1" });
    await put("e2", "assessment", exam);
    const score = { studentId: "s1", assessmentId: "e1", score: 7, wrongQuestionIds: ["bank", "item1"] };
    await put("grade", "score", score);
    assert.equal(await repo.request("entity.get", { id: "item1" }), null);
    await assert.rejects(put("todo", "todo", { content: "跟进", done: false, assessmentId: "e1", wrongQuestionIds: ["item1"] }));
    await assert.rejects(put("other", "score", { ...score, assessmentId: "e2", paperId: "p1" }));
    await repo.request("entity.delete", { id: "reference" });
    for (const invalid of ["foreign", "unknown", "reference"])
      await assert.rejects(put("grade", "score", { ...score, paperId: "p2", wrongQuestionIds: ["item1", invalid] }));
    await repo.request("entity.delete", { id: "p1" });
    await assert.rejects(put("new", "score", score));
    await put("e1", "assessment", exam);
    const edited = await put("grade", "score", { ...score, comment: "补充评语" });
    assert.deepEqual(edited.data.wrongQuestionIds, score.wrongQuestionIds);
    for (const change of [{ studentId: "s2" }, { assessmentId: "e2" }, { wrongQuestionIds: ["item1", "item2"] }])
      await assert.rejects(put("grade", "score", { ...score, ...change }));
    await put("grade", "score", { ...score, wrongQuestionIds: ["bank"] });
    await assert.rejects(put("grade", "score", score));
  } finally { db.close(); }
});

test("resolving one of three concurrent device revisions preserves the other conflict ID and date",async()=>{
  const dbs=[database(":memory:"),database(":memory:"),database(":memory:")];
  try {
    const [a,b,c]=await Promise.all(dbs.map(db=>Repository.open(db,randomUUID)));
    const row=await a.request("entity.put",{kind:"class",data:{name:"原班名"}});
    const base=await a.pendingChanges();
    await b.ingest(base); await c.ingest(base);
    for (const [repo,name] of [[a,"设备一"],[b,"设备二"],[c,"设备三"]] as const)
      await repo.request("entity.put",{kind:"class",id:row.id,expectedRevision:1,data:{name}});
    await a.ingest([...await b.pendingChanges(),...await c.pendingChanges()]);
    const conflicts=await a.conflicts(); assert.equal(conflicts.length,2);
    const [chosen,other]=conflicts;
    await a.resolve({id:chosen.id,choice:"remote"});
    const remaining=await a.conflicts();
    assert.equal(remaining.length,1);
    assert.equal(remaining[0].id,other.id);
    assert.equal(remaining[0].createdAt,other.createdAt);
    assert.equal(remaining[0].remote.changeId,other.remote.changeId);
  } finally { dbs.forEach(db=>db.close()); }
});
test("mobile preserves workstation values through synchronization, revision conflicts and tombstones", async () => {
  const db = database(":memory:"), otherDb = database(":memory:");
  try {
    const a = await Repository.open(db, randomUUID), b = await Repository.open(otherDb, randomUUID);
    await a.request("entity.put", { id: "class-a", kind: "class", data: { name: "一班" } });
    const data = { namespace: "teacher-workbench-v3", collection: "homework", key: "hw-a", value: { title: "课后练习", key: true, unknown: [false, null, { points: 4.5 }] }, classId: "class-a", attachmentIds: ["photo-a"] };
    const original = await a.request("entity.put", { id: "work-a", kind: "workstation", data });
    await b.ingest(await a.pendingChanges());
    assert.deepEqual(await b.request("entity.get", { id: "work-a" }), original);
    assert.equal((await b.request("entity.list", { kind: "workstation", classId: "class-a" })).total, 1);
    const updated = { ...data, value: { ...data.value, title: "已核对" } };
    await b.request("entity.put", { id: "work-a", kind: "workstation", expectedRevision: 1, data: updated });
    await a.ingest(await b.pendingChanges());
    await assert.rejects(a.request("entity.put", { id: "work-a", kind: "workstation", expectedRevision: 1, data }));
    await a.request("entity.delete", { id: "work-a", expectedRevision: 2 });
    await b.ingest(await a.pendingChanges());
    const deleted = await b.request("entity.get", { id: "work-a" });
    assert.equal(deleted.revision, 3);
    assert.ok(deleted.deletedAt);
    assert.deepEqual(deleted.data, updated);
    assert.equal((await b.request("entity.list", { kind: "workstation" })).total, 0);
    const restored = await b.request("entity.restore", { id: "work-a", expectedRevision: 3 });
    assert.equal(restored.revision, 4);
    assert.deepEqual(restored.data, updated);
  } finally { db.close(); otherDb.close(); }
});

test("mobile rejects workstation credentials, paths and malformed envelopes locally and on ingest", async () => {
  const db = database(":memory:");
  try {
    const repo = await Repository.open(db, randomUUID);
    const data = { namespace: "teacher-workbench-v3", collection: "homework", key: "hw-a", value: null };
    await repo.request("entity.put", { kind: "workstation", data });
    const candidates = [
      { ...data, value: { nested: [{ "API-Key": "private" }] } },
      { ...data, value: { credentials: { value: "private" } } },
      { ...data, value: { token: "private" } },
      { ...data, value: { image: "file:///home/teacher/photo.png" } },
      { ...data, value: ["C:\\Users\\teacher\\photo.png"] },
      { ...data, value: { filePath: "../private/model.bin" } },
      { ...data, value: { image: "/home/teacher/photo.png" } },
      { ...data, value: { image: "\\\\server\\share\\photo.png" } },
      { ...data, namespace: "another-app" },
      { ...data, collection: "apiKey" },
      { ...data, key: "modelPath" },
      { ...data, key: "x".repeat(513) },
      { ...data, attachmentIds: ["../photo"] },
      { ...data, extra: true },
      { namespace: data.namespace, collection: data.collection, key: data.key },
    ];
    for (const candidate of candidates) {
      await assert.rejects(repo.request("entity.put", { kind: "workstation", data: candidate }));
      const changeId = randomUUID();
      const remote: SyncChange = { schemaVersion: 1, changeId, deviceId: "desktop", entity: { id: randomUUID(), kind: "workstation", revision: 1, updatedAt: "2026-11-29T12:00:00Z", changeId, deviceId: "desktop", data: candidate } };
      await assert.rejects(repo.ingest([remote]));
    }
    assert.equal((await repo.request("entity.list")).total, 1);
    assert.equal((await repo.pendingChanges()).length, 1);
  } finally { db.close(); }
});

test("mobile preserves workstation LaTeX and answer labels without treating them as paths", async () => {
  const db = database(":memory:");
  try {
    const repo = await Repository.open(db, randomUUID);
    const data = { namespace: "teacher-workbench-v3", collection: "chats", key: "message-1", value: { formula: "\\frac{1}{2}", answer: "A: 解析" } };
    const saved = await repo.request("entity.put", { kind: "workstation", data });
    assert.deepEqual(saved.data, data);
  } finally { db.close(); }
});

test("mobile saves 1200 entity operations atomically and rejects count or byte overflow", async () => {
  const db = database(":memory:");
  try {
    const repo = await Repository.open(db, randomUUID);
    const operations = Array.from({ length: 1200 }, (_, n) => ({ method: "entity.put", params: { id: `item-${n}`, kind: "class", data: { name: `班级${n}` } } }));
    assert.equal((await repo.request("entity.batch", { operations })).results.length, 1200);
    const changes = operations.map((op, n) => ({ method: op.method, params: { ...op.params, expectedRevision: n === 1199 ? 0 : 1, data: { name: "changed" } } }));
    await assert.rejects(repo.request("entity.batch", { operations: changes }), /Revision conflict/);
    assert.equal((await repo.request("entity.get", { id: "item-0" })).data.name, "班级0");
    await assert.rejects(repo.request("entity.batch", { operations: Array.from({ length: 10_001 }, () => ({ method: "entity.delete", params: { id: "item-0" } })) }));
    await assert.rejects(repo.request("entity.batch", { operations: Array.from({ length: 8 }, () => ({ method: "entity.put", params: { kind: "class", data: { name: "large", note: "x".repeat(950_000) } } })) }));
    assert.equal((await repo.request("entity.list")).total, 1200);
    assert.equal((await repo.pendingChanges()).length, 1200);
  } finally { db.close(); }
});

test("mobile rolls back a batch whose expanded entity response would exceed the desktop RPC limit", async () => {
  const db = database(":memory:");
  try {
    const repo = await Repository.open(db, randomUUID);
    const params = { operations: Array.from({ length: 10_000 }, (_, n) => ({ method: "entity.put", params: { id: `large-result-${n}`, kind: "class", data: { name: "x".repeat(600) } } })) };
    assert.ok(new TextEncoder().encode(JSON.stringify(params)).length < 7 * 1024 * 1024);
    await assert.rejects(repo.request("entity.batch", params));
    assert.equal((await repo.request("entity.list")).total, 0);
    assert.equal((await repo.pendingChanges()).length, 0);
  } finally { db.close(); }
});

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
test("mobile keeps existing archived participants when confirming, but rejects a new event attributed to an archived student",async()=>{
  const db=database(":memory:");
  try {
    const repo=await Repository.open(db,randomUUID);
    await repo.request("entity.put",{id:"former",kind:"student",data:{name:"已转班学生",classIds:[]}});
    const record=await repo.request("entity.put",{kind:"record",data:{text:"课堂观察",status:"pending",source:"text",studentIds:["former"]}});
    await repo.request("entity.delete",{id:"former",expectedRevision:1});
    await assert.rejects(repo.request("records.confirm",{recordId:record.id,observations:[{summary:"新关联",studentId:"former"}]}));
    const saved=await repo.request("records.confirm",{recordId:record.id,observations:[{summary:"保留原始记录"}]});
    assert.deepEqual(saved.record.data.studentIds,["former"]);
    assert.equal(saved.events.length,1);
  } finally {db.close();}
});
test("mobile confirmation preserves raw text and cannot duplicate archived events", async () => {
  const db = database(":memory:");
  try {
    const repo = await Repository.open(db, randomUUID);
    const record = await repo.request("entity.put", {
      kind: "record",
      data: { text: "课堂原文", status: "pending", source: "text", observationDraft: {observations:[{summary:"未确认"}]} },
    });
    const params = {
      recordId: record.id,
      observations: [
        { candidateName: "待确认", summary: "课堂表现", todos: ["跟进"] },
      ],
    };
    const result = await repo.request("records.confirm", params);
    assert.equal(result.record.data.text, "课堂原文");
    assert.ok(!("observationDraft" in result.record.data));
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

test("pending observations use the same status in lists and summary", async () => {
  const db = database(":memory:");
  try {
    const repo = await Repository.open(db, randomUUID);
    const preparedDraft = { observations: [{ summary: "主动回答问题" }] };
    for (const [id, status, draft] of [
      ["raw", "draft", undefined],
      ["empty", "draft", { observations: [] }],
      ["prepared", "draft", preparedDraft],
      ["pending-audio", "pending", undefined],
      ["archived", "confirmed", preparedDraft],
    ] as const) {
      await repo.request("entity.put", { kind: "record", id, data: {
        text: id, source: "text", status, ...(draft && { observationDraft: draft }),
      } });
    }
    const list = (status: string, offset = 0) =>
      repo.list({ kind: "record", filters: { status }, limit: 1, offset });
    const summary = async () => (await repo.request("workspace.summary")).pendingRecords;
    const first = await list("pending");
    const second = await list("pending", 1);
    assert.equal(first.total, 2);
    assert.equal(second.total, await summary());
    assert.deepEqual([first.items[0].id, second.items[0].id].sort(), ["pending-audio", "prepared"]);
    assert.equal((await list("draft")).total, 2);
    assert.equal((await list("confirmed")).items[0].id, "archived");
    const prepared = await repo.request("entity.get", { id: "prepared" });
    assert.equal(prepared.data.status, "draft");
    assert.equal(prepared.revision, 1);

    await repo.request("records.confirm", { recordId: "prepared", observations: preparedDraft.observations });
    assert.equal(await summary(), 1);
    await repo.request("entity.delete", { id: "pending-audio" });
    assert.equal(await summary(), 0);
    assert.equal((await list("pending")).total, 0);
  } finally { db.close(); }
});

test("observation themes match complete tags on the same student's archived evidence", async () => {
  const db = database(":memory:");
  try {
    const repo = await Repository.open(db, randomUUID);
    const put = (kind: string, data: object) => repo.request("entity.put", { kind, data });
    const a = await put("student", { name: "甲", classIds: [] });
    const b = await put("student", { name: "乙", classIds: [] });
    const r = await put("record", { source: "text", text: "原始记录", status: "draft" });
    const saved = await repo.request("records.confirm", { recordId: r.id, observations: [
      { studentId: a.id, summary: "分享答案", tags: ["课堂参与", "老标签"] },
      { studentId: b.id, summary: "提交作业", tags: ["作业"] },
      { summary: "全班交作业", tags: ["作业"] },
    ] });
    const records = (studentId: string, observationTag: string) => repo.request("entity.list", { kind: "record", studentId, filters: { observationTag } });
    assert.equal((await records(a.id, "老标签")).total, 1);
    assert.equal((await records(a.id, "标签")).total, 0);
    assert.equal((await records(a.id, "作业")).total, 0);
    const page = await repo.request("entity.list", { kind: "event", filters: { recordId: r.id, observationTag: "作业" }, offset: 1, limit: 1 });
    assert.equal(page.total, 2);
    assert.equal(page.items.length, 1);
    await repo.request("entity.delete", { id: saved.events[1].id });
    assert.equal((await records(b.id, "作业")).total, 0);
  } finally { db.close(); }
});

test("a mobile jot survives a cold reopen, stays in its starting class and commits once to the ordinary record stream", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cm-mobile-quick-note-"));
  const path = join(dir, "workspace.sqlite");
  let db = database(path);
  const composer = async (repo: Repository) => new QuickNote(
    await repo.readQuickNote(), draft => repo.storeQuickNote(draft), draft => repo.commitQuickNote(draft),
  );
  try {
    let repo = await Repository.open(db, randomUUID);
    await repo.request("entity.put", { id:"class-a", kind:"class", data:{name:"七一班"} });
    const first = await composer(repo);
    void first.edit("小林", "class-a");
    await first.edit("小林第一次主动提问。\n第二行保留。", "class-b");
    assert.equal((await repo.list({ kind:"record" })).total, 0);
    db.close();
    db = database(path);
    repo = await Repository.open(db, randomUUID);
    const reopened = await composer(repo);
    assert.equal(reopened.snapshot().draft.classId, "class-a");
    assert.match(reopened.snapshot().draft.text, /第二行/);
    await db.exec("CREATE TRIGGER stop_jot BEFORE DELETE ON meta WHEN OLD.key='ui.quick-note' BEGIN SELECT RAISE(ABORT,'磁盘写入失败'); END");
    assert.equal(await reopened.save(), undefined);
    assert.match(reopened.snapshot().error, /磁盘/);
    assert.equal((await repo.list({kind:"record"})).total, 0);
    assert.equal((await repo.readQuickNote())?.text, reopened.snapshot().draft.text);
    await db.exec("DROP TRIGGER stop_jot");
    const [saved, doubleTap] = await Promise.all([reopened.save(), reopened.save()]);
    assert.equal(doubleTap, undefined);
    assert.deepEqual(saved?.data, { text:"小林第一次主动提问。\n第二行保留。", title:"小林第一次主动提问。", classId:"class-a", status:"draft", source:"text" });
    assert.equal(await repo.readQuickNote(), null);
    assert.equal((await repo.list({kind:"record",filters:{status:"draft"}})).total, 1);
    assert.equal((await repo.pendingChanges()).filter(row => row.entity.id === saved!.id).length, 1);
    assert.equal((await repo.list({kind:"event"})).total, 0);
    await reopened.edit("跨班记录");
    await reopened.edit("跨班记录也能保存", "class-a");
    assert.equal((await reopened.save())?.data.classId, undefined);
    await reopened.edit("转班前的观察", "class-a");
    await repo.request("entity.delete", {id:"class-a",expectedRevision:1});
    const unassigned = await reopened.save();
    assert.equal(unassigned?.data.text, "转班前的观察");
    assert.equal(unassigned?.data.classId, undefined);
    assert.equal(reopened.snapshot().draft.text,"");
  } finally {
    db.close();
    rmSync(dir,{recursive:true,force:true});
  }
});

test("confirming an unassigned observation and follow-up infers only one current class", async () => {
  const db = database(":memory:");
  try {
    const repo = await Repository.open(db, randomUUID);
    const put = (kind: string, data: object) => repo.request("entity.put", {kind, data});
    const primary = await put("class", {name:"一班"});
    const secondary = await put("class", {name:"二班"});
    const archived = await put("class", {name:"旧班", archived:true});
    const deleted = await put("class", {name:"已删除班"});
    const single = await put("student", {name:"甲", classIds:[primary.id, archived.id, deleted.id]});
    const multiple = await put("student", {name:"乙", classIds:[primary.id, secondary.id]});
    await repo.request("entity.delete", {id:deleted.id});
    const confirm = async (studentId: string, classId?: string) => {
      const original = await put("record", {source:"text", text:"原文", status:"draft", classId});
      return repo.request("records.confirm", {recordId:original.id, observations:[{studentId,summary:"读书",todos:["回访"]}]});
    };
    const inferred = await confirm(single.id);
    assert.equal(inferred.events[0].data.classId,primary.id);
    assert.equal((await repo.request("entity.list",{kind:"todo",classId:primary.id})).items[0].id,inferred.todos[0].id);
    const mixed = await confirm(multiple.id);
    assert.equal(mixed.events[0].data.classId,undefined);
    assert.equal(mixed.todos[0].data.classId,undefined);
    const explicit = await confirm(multiple.id,secondary.id);
    assert.equal(explicit.events[0].data.classId,secondary.id);
    assert.equal(explicit.todos[0].data.classId,secondary.id);
  } finally { db.close(); }
});
