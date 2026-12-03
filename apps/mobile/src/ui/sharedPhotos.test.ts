import assert from "node:assert/strict";
import test from "node:test";
import {writeFile, readFile} from "node:fs/promises";
import {join} from "node:path";
import type {Entity, RecordData} from "@classmemo/shared";
import {setup} from "../../tests/workspace-fixture";
import {receiveSharedPhotos} from "./sharedPhotos";

test("receives originals offline, retries individual failures and survives a repeated delivery", async () => {
  const env = await setup();
  try {
    const photo = {id: "share-one", name: "点名册.png", mimeType: "image/png", uri: join(env.dir, "one.png")};
    const note = {...photo, id: "share-two", name: "便签.png", uri: join(env.dir, "two.png")};
    const original = Buffer.from([137,80,78,71,13,10,26,10,0,1]);
    await writeFile(photo.uri, original);
    let staged = [photo, note], failAck = true;
    const queue = {list: async () => staged, acknowledge: async (id: string) => {
      if (failAck) { failAck = false; throw Error("interrupted after commit"); }
      staged = staged.filter(p => p.id !== id);
    }};
    const first = await receiveSharedPhotos(env.workspace, queue);
    assert.equal(first.records.length, 1);
    assert.equal(first.failed, 1);
    assert.equal(staged.length, 2);
    await writeFile(note.uri, Buffer.from([0,2,3]));
    assert.equal((await receiveSharedPhotos(env.workspace, queue)).failed, 0);
    assert.equal(staged.length, 0);
    const {items} = await env.workspace.request<{items: Entity<RecordData>[]}>("entity.list", {kind:"record"});
    assert.equal(items.length, 2);
    const record = items.find(r => r.data.title === photo.name)!;
    assert.deepEqual(record.data, {title:photo.name, text:"", source:"import", status:"draft", attachmentKind:"photo", attachmentId:"shared-photo-share-one"});
    assert.deepEqual(await readFile(await env.workspace.attachmentUri(record.data.attachmentId!)), original);
    assert.deepEqual(await env.workspace.request("tasks.list"), []);
  } finally { await env.close(); }
});

test("restores a committed photo after a lost result without importing the file a second time", async () => {
  const env = await setup();
  try {
    const {saveRecordPhoto} = await import("./sharedPhotos");
    const photo = {id: "camera-one", name: "1.png", mimeType: "image/png", uri: join(env.dir, "paper.png")};
    await writeFile(photo.uri, "synthetic photo");
    const first = await saveRecordPhoto(env.workspace, photo, "removed-class");
    assert.equal(first.data.classId, undefined);
    const replay = await saveRecordPhoto(env.workspace, {...photo, uri: join(env.dir, "expired-picker-uri")});
    assert.equal(replay.revision, first.revision);
    assert.equal(replay.id, first.id);
    await env.workspace.request("entity.delete", {id: first.id, expectedRevision: first.revision});
    await assert.rejects(saveRecordPhoto(env.workspace, photo), /已删除/);
    assert.equal((await env.workspace.request<{total:number}>("entity.list", {kind:"record"})).total, 0);
  } finally { await env.close(); }
});
