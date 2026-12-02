import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  randomBytes,
  randomUUID,
  createCipheriv,
  createDecipheriv,
  createHash,
} from "node:crypto";
import { homeworkOverview, markCounts, WORKBENCH_NAMESPACE, MARK_COLLECTION } from "@classmemo/shared";
import { Repository } from "../data/repository";
import { receiveSharedPhotos } from "../ui/sharedPhotos";
import { createMobileWorkspace } from "../data";
import { syncStatusLabel } from "@classmemo/shared";
import { SyncEngine } from "./engine";
import { EnvelopeCodec } from "./wire";
import type {
  SqlConnection,
  NativeServices,
  SqlValue,
} from "../data/contracts";

test("mobile SQLite and actual Rust worker exchange encrypted changes, deletion conflicts and attachments", async () => {
  const dir = await mkdtemp(join(tmpdir(), "classmemo-interop-"));
  const raw = new DatabaseSync(join(dir, "mobile.sqlite"));
  let queue: Promise<unknown> = Promise.resolve();
  const conn: SqlConnection = {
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
  const secrets = new Map<string, string>();
  const native: NativeServices = {
    database: {
      ...conn,
      transaction: <T>(work: (c: SqlConnection) => Promise<T>) => {
        const result = queue.then(async () => {
          raw.exec("BEGIN IMMEDIATE");
          try {
            const result = await work(conn);
            raw.exec("COMMIT");
            return result;
          } catch (error) {
            raw.exec("ROLLBACK");
            throw error;
          }
        });
        queue = result.catch(() => {});
        return result;
      },
    },
    secrets: {
      get: async (k) => secrets.get(k) ?? null,
      set: async (k, v) => {
        secrets.set(k, v);
      },
      delete: async (k) => {
        secrets.delete(k);
      },
    },
    files: {
      readUri: async (uri) => new Uint8Array(await readFile(uri)),
      readBlob: async (hash) => new Uint8Array(await readFile(join(dir, hash))),
      writeBlob: async (hash, bytes) => {
        await writeFile(join(dir, hash), bytes);
      },
      blobUri: (hash) => join(dir, hash),
      hasBlob: async (hash) => {
        try {
          await readFile(join(dir, hash));
          return true;
        } catch {
          return false;
        }
      },
    },
    crypto: {
      uuid: randomUUID,
      randomBytes: (n) => new Uint8Array(randomBytes(n)),
      encrypt: async (p, k, n, a) => {
        const c = createCipheriv("aes-256-gcm", k, n);
        c.setAAD(a);
        return new Uint8Array(
          Buffer.concat([c.update(p), c.final(), c.getAuthTag()]),
        );
      },
      decrypt: async (p, k, n, a) => {
        const c = createDecipheriv("aes-256-gcm", k, n);
        c.setAAD(a);
        c.setAuthTag(p.slice(-16));
        return new Uint8Array(
          Buffer.concat([c.update(p.slice(0, -16)), c.final()]),
        );
      },
    },
    audio: {
      speak: async () => {},
      stop: async () => {},
      play: async () => {},
    },
    fetch,
  };
  const objects = new Map<string, Buffer>();
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = Buffer.concat(chunks);
    const path = new URL(req.url!, "http://localhost").pathname;
    if (req.headers.authorization !== "Basic dGVhY2hlcjpwYXNz") {
      res.writeHead(401).end();
      return;
    }
    if (req.method === "MKCOL") {
      res.writeHead(201).end();
      return;
    }
    if (req.method === "PUT") {
      if (objects.has(path)) {
        res.writeHead(412).end();
        return;
      }
      objects.set(path, body);
      res.writeHead(201).end();
      return;
    }
    if (req.method === "PROPFIND") {
      const xml = `<d:multistatus xmlns:d="DAV:">${[...objects.keys()]
        .filter(
          (k) => k.startsWith(path) && !k.slice(path.length).includes("/"),
        )
        .map((k) => `<d:response><d:href>${k}</d:href></d:response>`)
        .join("")}</d:multistatus>`;
      res.writeHead(207, { "Content-Type": "application/xml" }).end(xml);
      return;
    }
    const bytes = objects.get(path);
    res.writeHead(bytes ? 200 : 404).end(bytes);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const address = server.address() as { port: number };
  const worker = spawn(
    resolve("../../target/debug/classmemo-worker"),
    ["--data-dir", join(dir, "desktop")],
    { stdio: ["pipe", "pipe", "pipe"] },
  );
  const pending = new Map<
    string,
    { resolve: (v: any) => void; reject: (e: Error) => void }
  >();
  let serial = 0;
  createInterface({ input: worker.stdout }).on("line", (line) => {
    const message = JSON.parse(line);
    const job = pending.get(message.id);
    if (job) {
      pending.delete(message.id);
      if (message.error) job.reject(new Error(message.error.message));
      else job.resolve(message.result);
    }
  });
  let stderr = "";
  worker.stderr.on("data", (s) => {
    stderr += s;
  });
  worker.on("error", (error) => {
    for (const job of pending.values()) job.reject(error);
  });
  const rpc = (method: string, params: Record<string, unknown> = {}) =>
    new Promise<any>((yes, no) => {
      const id = String(++serial);
      const timer = setTimeout(
        () => no(new Error(`Worker timeout: ${stderr}`)),
        60000,
      );
      pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          yes(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          no(error);
        },
      });
      worker.stdin.write(
        JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n",
      );
    });
  try {
    const repository = await Repository.open(native.database, randomUUID);
    const sync = new SyncEngine(repository, native, () => {});
    const config = {
      enabled: true,
      backend: "webdav",
      endpoint: `http://127.0.0.1:${address.port}/`,
      prefix: "interop",
      username: "teacher",
      password: "pass",
      passphrase: "desktop and mobile secret",
      syncAttachments: true,
    };
    // Upgrade an installed mobile workspace with the original fixed SecureStore keys.
    const {password, passphrase, ...legacySettings} = config;
    secrets.set("classmemo.sync.password", password);
    secrets.set("classmemo.sync.passphrase", passphrase);
    await repository.setMeta("sync_config", JSON.stringify(legacySettings));
    await sync.configure({enabled:true});
    await rpc("sync.configure", { config });
    // A teacher captures a roll call offline, then the two devices visit the store at different times.
    const workspace = await createMobileWorkspace(native);
    const original = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+kUyQAAAAASUVORK5CYII=", "base64");
    const photo = {id: randomUUID(), name: "模拟点名册.png", mimeType: "image/png", uri: join(dir, "roll.png")};
    await writeFile(photo.uri, original);
    const collected = await receiveSharedPhotos(workspace, {list: async () => [photo], acknowledge: async () => {}});
    const attachmentId = collected.records[0].data.attachmentId!;
    assert.equal(collected.failed, 0);
    const online = native.fetch;
    native.fetch = async () => { throw Error("校内网络暂不可达"); };
    assert.equal((await sync.run()).status, "error");
    assert.deepEqual(await readFile(await workspace.attachmentUri(attachmentId)), original);
    assert.equal(await rpc("entity.get", {id: photo.id}), null);

    native.fetch = online;
    await sync.configure({syncAttachments:false});
    assert.equal(syncStatusLabel(await sync.run()), "已同步记录，附件同步已关闭");
    assert.equal(await rpc("entity.get", {id: photo.id}), null, "a storage upload does not acknowledge the teacher's computer");
    assert.equal((await rpc("sync.run")).status, "idle");
    assert.equal((await rpc("entity.get", {id: photo.id})).data.attachmentKind, "photo");
    assert.deepEqual(await rpc("attachments.list", {ids:[attachmentId]}), []);
    await sync.configure({syncAttachments:true});
    assert.ok((await sync.status()).pending > 0);
    assert.equal(syncStatusLabel(await sync.run()), "本机已与同步空间同步");
    assert.equal((await rpc("sync.run")).status, "idle");
    const downloaded = await rpc("internal.attachmentPath", {id:attachmentId});
    assert.deepEqual(await readFile(downloaded), original);

    const first = await repository.request("entity.put", {
      kind: "class",
      data: { name: "手机创建的班级" },
    });
    const bytes = Buffer.from("mobile recording evidence");
    const hash = createHash("sha256").update(bytes).digest("hex");
    const attachment = {
      id: randomUUID(),
      name: "evidence.txt",
      mimeType: "text/plain",
      size: bytes.length,
      sha256: hash,
      createdAt: new Date().toISOString(),
    };
    await native.files.writeBlob(hash, bytes);
    await repository.saveAttachment(attachment);
    assert.equal((await sync.run()).status, "idle");
    assert.equal((await rpc("sync.run")).status, "idle");
    assert.equal(
      (await rpc("entity.get", { id: first.id })).data.name,
      "手机创建的班级",
    );
    assert.equal(
      (await rpc("attachments.list", { ids: [attachment.id] }))[0].sha256,
      hash,
    );
    await repository.request("entity.put", {
      kind: "class",
      id: first.id,
      expectedRevision: 1,
      data: { name: "手机修改" },
    });
    await rpc("entity.delete", { id: first.id, expectedRevision: 1 });
    await sync.run();
    await rpc("sync.run");
    await sync.run();
    assert.equal((await repository.conflicts()).length, 1);
    const conflict = (await repository.conflicts())[0];
    await repository.resolve({ id: conflict.id, choice: "local" });
    await sync.run();
    await rpc("sync.run");
    assert.deepEqual(
      await repository.get(first.id),
      await rpc("entity.get", { id: first.id }),
    );
    assert.equal((await rpc("sync.conflicts")).length, 0);
    // A teacher phone reads the exact legacy baseline and per-student update written by the desktop.
    await rpc("entity.batch", {operations:[
      {id:"homework-class", kind:"class", data:{name:"八年级"}},
      {id:"homework-student", kind:"student", data:{name:"林雨", classIds:["homework-class"]}},
      {id:"assignment", kind:"workstation", data:{namespace:WORKBENCH_NAMESPACE, collection:"hw", key:"id:hw:0", classId:"homework-class",
        value:{id:"hw",cid:"homework-class",title:"课堂练习",date:"2026-11-29",st:{"homework-student":"miss"}}}},
      {id:"student-mark",kind:"workstation",data:{namespace:WORKBENCH_NAMESPACE,collection:MARK_COLLECTION,key:JSON.stringify(["homework-class","hw","homework-student"]),
        classId:"homework-class",studentId:"homework-student",value:{cid:"homework-class",aid:"hw",sid:"homework-student",status:"redo"}}}
    ].map(params => ({method:"entity.put",params}))});
    await rpc("sync.run"); await sync.run();
    const cls = await repository.get("homework-class");
    assert.ok(cls);
    const [overview] = await homeworkOverview(repository.request.bind(repository), cls);
    assert.equal(overview.title,"课堂练习");
    assert.deepEqual(markCounts(overview.students),{ok:0,good:0,redo:1,miss:0,none:0});
    const secretRows = await raw.prepare("SELECT payload FROM changes").all();
    assert.ok(
      !JSON.stringify(secretRows).includes("desktop and mobile secret"),
    );
    for (const value of objects.values())
      assert.ok(!value.toString().includes("手机修改"));
    const draft = {observations:[{summary:"课上主动提问",todos:["课后跟进"]}],summary:"教师核对中"};
    const record=await repository.request("entity.put",{kind:"record",data:{text:"课堂原文",status:"pending",source:"text",observationDraft:draft}});
    await sync.run(); await rpc("sync.run");
    assert.deepEqual((await rpc("entity.get",{id:record.id})).data.observationDraft,draft);
    await rpc("records.confirm",{recordId:record.id,expectedRevision:record.revision,observations:draft.observations});
    await rpc("sync.run"); await sync.run();
    const confirmed=await repository.get(record.id);
    assert.equal(confirmed?.data.status,"confirmed");
    assert.equal(confirmed?.data.text,"课堂原文");
    assert.equal(confirmed?.data.observationDraft,undefined);
    const snapshots = () => new Map([...objects].filter(([path]) => path.startsWith("/interop/")));
    const baseline = snapshots();
    const savedConfig = await repository.meta("sync_config");
    const originalSecrets = new Map(secrets);
    assert.ok(!savedConfig!.includes(config.passphrase));
    assert.equal(await repository.pendingCount(), 0);
    for (const change of [{passphrase:"wrong"}, {clearPassphrase:true}, {passphrase:""}]) {
      await assert.rejects(sync.configure(change), /新口令无法读取/);
      assert.equal(await repository.meta("sync_config"), savedConfig);
      assert.deepEqual(secrets, originalSecrets);
      assert.deepEqual(snapshots(), baseline);
    }

    raw.exec("CREATE TEMP TRIGGER fail_save BEFORE INSERT ON meta WHEN NEW.key='sync_config' BEGIN SELECT RAISE(ABORT,'disk full'); END;");
    await assert.rejects(sync.configure({prefix:"failed-target",passphrase:"staged but not published"}), /disk full/);
    raw.exec("DROP TRIGGER fail_save");
    assert.equal(await repository.pendingCount(), 0);
    assert.deepEqual(secrets, originalSecrets);
    assert.equal(await repository.meta("sync_config"), savedConfig);

    let resume!: () => void;
    let entered!: () => void;
    const paused = new Promise<void>(resolve => { resume = resolve; });
    const atPublish = new Promise<void>(resolve => { entered = resolve; });
    const storeSecret = native.secrets.set;
    native.secrets.set = async (key,value) => {
      if (value === "new target secret") { entered(); await paused; }
      return storeSecret(key,value);
    };
    const switching = sync.configure({prefix:"second", passphrase:"new target secret"});
    await atPublish;
    await assert.rejects(sync.configure({prefix:"ignored"}), /正在进行/);
    const queuedRun = sync.run();
    assert.equal(objects.has("/second/manifest.json"), false);
    resume();
    const switched = await switching;
    native.secrets.set = storeSecret;
    assert.equal(switched.lastSyncedAt, undefined);
    assert.ok(switched.pending > 0);
    assert.equal((await queuedRun).status, "idle");
    assert.equal(await repository.pendingCount(), 0);
    const second = [...objects.keys()].filter(path => path.startsWith("/second/"));
    assert.deepEqual(second.map(path=>path.slice("/second/".length)).sort(),
      [...baseline.keys()].map(path=>path.slice("/interop/".length)).sort());
    assert.equal(second.filter(path=>path.includes("/changes/")).length, (await repository.knownChanges()).size);
    const codec = new EnvelopeCodec(native.crypto,"new target secret");
    const blobKey = `blobs/${hash}.bin`;
    assert.deepEqual(Buffer.from(await codec.decode(blobKey,objects.get(`/second/${blobKey}`)!)), bytes);
    await assert.rejects(codec.decode("manifest.json",objects.get("/interop/manifest.json")!), /无法解密/);
    assert.deepEqual(snapshots(), baseline);

    const reopened = new SyncEngine(repository, native, () => {});
    assert.ok((await reopened.configure({prefix:"interop"})).pending > 0);
    assert.equal((await reopened.run()).status, "idle");
    assert.deepEqual(snapshots(), baseline);
    const publicStatus = JSON.stringify(await reopened.status());
    assert.ok(!publicStatus.includes(config.passphrase) && !publicStatus.includes("classmemo.sync."));
    await reopened.configure({prefix:"orphan",passphrase:"orphan candidate"});
    objects.set("/orphan/changes/example.json", Buffer.from("old immutable object"));
    const orphan = await reopened.run();
    assert.equal(orphan.status, "error");
    assert.match(orphan.error!, /缺少清单/);
    assert.equal(objects.has("/orphan/manifest.json"), false);
    assert.equal(objects.get("/orphan/changes/example.json")?.toString(), "old immutable object");
    await reopened.configure({prefix:"plaintext",passphrase:""});
    assert.equal((await reopened.run()).status,"idle");
    const plainManifest = objects.get("/plaintext/manifest.json")!;
    assert.equal(JSON.parse(plainManifest.toString()).encryption,"none");
    await assert.rejects(reopened.configure({passphrase:"in-place encryption"}), /新口令无法读取/);
    assert.deepEqual(objects.get("/plaintext/manifest.json"),plainManifest);
    assert.deepEqual(snapshots(),baseline);

    await reopened.configure({prefix:"interop",enabled:false});
    const forgotten = await reopened.configure({passphrase:"",enabled:false});
    assert.equal((forgotten.config as {hasPassphrase:boolean}).hasPassphrase,false);
    await reopened.configure({enabled:true});
    assert.equal((await reopened.run()).status,"error");
    assert.deepEqual(snapshots(),baseline);
    await reopened.configure({passphrase:config.passphrase});
    assert.equal((await reopened.run()).status,"idle");
    assert.deepEqual(snapshots(),baseline);
  } finally {
    worker.kill();
    await new Promise<void>((r) => server.close(() => r()));
    raw.close();
    await rm(dir, { recursive: true, force: true });
  }
});
