// Run with Node 22.13+ from the workspace. Device tests exercise the actual ArkData,
// Asset Store, and encrypted transport. Here the lost acknowledgement is deterministic.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runInThisContext } from 'node:vm';
import ts from 'typescript';

function arkDatabase(sqlite) {
  const run = (sql, args = []) => sqlite.prepare(sql).run(...args);
  return {
    version: 1, executeSql: run, executeSync: run,
    beginTransaction() { sqlite.exec('BEGIN'); }, commit() { sqlite.exec('COMMIT'); }, rollBack() { sqlite.exec('ROLLBACK'); },
    querySqlSync(sql, args) {
      const stmt = sqlite.prepare(sql);
      const rows = stmt.all(...args).map(row => Object.values(row));
      let i = -1;
      return {
        goToFirstRow() { i = 0; return !!rows[i]; }, goToNextRow() { return !!rows[++i]; },
        getString(col) { return String(rows[i][col]); }, getLong(col) { return rows[i][col]; }, close() {}
      };
    }
  };
}

async function compile(name) {
  const url = new URL('../entry/src/main/ets/data/' + name + '.ets', import.meta.url);
  const source = ts.transpileModule(await readFile(url, 'utf8'), {
    compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS}
  }).outputText;
  return runInThisContext('(function(exports, require){' + source + '\n})');
}

test('shares, draft recovery, all revisions, lost acknowledgements and namespace changes', async () => {
  const sqlite = new DatabaseSync(':memory:');
  try {
    const store = arkDatabase(sqlite);
    const objects = new Map();
    let failAfterPut = true;
    class SyncSpace {
      static async clearInterruptedUploads() {}
      constructor(config) { this.prefix = config.prefix; }
      async verify() {}
      async put(path, bytes) {
        const key = this.prefix + '/' + path;
        const body = new TextDecoder().decode(bytes);
        if (objects.has(key)) assert.equal(objects.get(key), body);
        objects.set(key, body);
        if (failAfterPut && path.startsWith('changes/')) {
          failAfterPut = false;
          throw Error('lost acknowledgement');
        }
      }
      close() {}
    }
    class MediaProblem extends Error {}
    const nativeText = {
      // Observed on the HarmonyOS simulator. The production utf8 wrapper must
      // supply a zero-length typed array for attachment-only records.
      TextEncoder: class {encodeInto(text) { return text ? new TextEncoder().encode(text) : undefined; }},
      Base64Helper: class {}
    };
    const wire = {};
    (await compile('SyncSpace'))(wire, id => id === '@kit.ArkTS' ? {util: nativeText} : {});
    assert.deepEqual(wire.utf8(''), new Uint8Array());
    let brokenMedia = false;
    const modules = {
      '@kit.ArkData': {relationalStore: {getRdbStore: async () => store, SecurityLevel: {S3: 3}}},
      '@kit.ArkTS': {util: {generateRandomUUID: randomUUID}},
      '@kit.AssetStoreKit': {asset: {}},
      './SyncSpace': {SyncSpace, normalize: config => config, utf8: wire.utf8},
      './StreamBlob': {MediaProblem},
      './MediaTransfer': {uploadMedia: async (media, space) => {
        if (brokenMedia) throw new MediaProblem('local file unavailable');
        await space.put('attachments/' + media.id + '.json', new TextEncoder().encode(media.name));
      }}
    };
    const notebook = await compile('Notebook');
    const open = () => {
      const target = {};
      notebook(target, id => {
        assert.ok(Object.hasOwn(modules, id), 'unmapped module ' + id);
        return modules[id];
      });
      return target.Notebook.open({filesDir:'private'});
    };
    let book = await open();
    await book.setDraft('未写完的观察');
    const media = {id: 'photo-1', path: 'private/photo.png', name: '照片', mime: 'image/png', sha256: '0'.repeat(64), size: 70, createdAt: new Date().toISOString()};
    const photo = await book.receive(media, 'share-1');
    assert.equal((await book.receive(media, 'share-1')).id, photo.id);
    book = await open();
    assert.equal(await book.draft(), '未写完的观察');
    const note = await book.save('会主动举手');
    assert.equal(await book.draft(), '');
    await book.setDraft('下一条');
    await book.save('会主动举手并讲解', note.id);
    assert.equal(await book.draft(), '下一条');
    sqlite.exec("CREATE TRIGGER forced_failure BEFORE INSERT ON notes BEGIN SELECT RAISE(ABORT,'disk full'); END");
    await assert.rejects(book.save('下一条'));
    assert.equal(await book.draft(), '下一条');
    assert.equal(sqlite.prepare('SELECT count(*) n FROM changes').get().n, 3);
    sqlite.exec('DROP TRIGGER forced_failure');
    const config = {endpoint: 'https://school.example', prefix:'classmemo', username:'teacher', password:'', passphrase:''};
    await book.configure(config);
    await assert.rejects(book.send(), /lost acknowledgement/);
    assert.equal((await book.list()).filter(n => n.pending).length, 2);
    book = await open();
    assert.equal(await book.send(), 2);
    assert.equal(await book.send(), 0);
    const changes = Array.from(objects.entries()).filter(([key]) => key.includes('/changes/')).map(([,body]) => JSON.parse(body));
    assert.equal(changes.length, 3);
    assert.equal(changes[2].baseChangeId, changes[1].changeId);
    assert.equal(changes[0].entity.data.attachmentKind, 'photo');
    assert.equal((await book.list()).some(n => n.pending), false);
    await book.configure({...config, prefix:'other-space'});
    assert.equal((await book.list()).filter(n => n.pending).length, 2);
    brokenMedia = true;
    await book.save('补一条照片说明', photo.id);
    await assert.rejects(book.send(), /已发送 1 条。另有 1 条附件/);
    assert.deepEqual((await book.list()).filter(n => n.pending).map(n => n.id), [photo.id]);
    assert.ok(!Array.from(objects.entries()).some(([key,payload]) => key.startsWith('other-space/changes') && JSON.parse(payload).entity.id === photo.id));
    brokenMedia = false;
    assert.equal(await book.send(), 1);
    await book.configure(config);
    // The original workspace already received the attachment; a metadata-only
    // edit can still be delivered even when the original is now unavailable.
    brokenMedia = true;
    assert.equal(await book.send(), 1);
    assert.equal(await book.send(), 0);
    brokenMedia = false;
    const audio = {...media, id:'audio-1', name:'课堂录音.m4a', mime:'audio/mp4'};
    const recording = await book.save('', undefined, audio);
    assert.equal((await (await open()).list()).find(row => row.id === recording.id).media.id, audio.id);
    assert.equal(await book.send(), 1);
    const rich = Array.from(objects.entries()).filter(([key]) => key.startsWith('classmemo/changes')).map(([,v]) => JSON.parse(v).entity.data);
    assert.deepEqual(rich.find(r => r.attachmentId === audio.id), {text:'', title:audio.name, source:'recording', status:'draft', attachmentId:audio.id});
    assert.ok(rich.some(r => r.attachmentId === media.id && r.attachmentKind === 'photo' && r.text === ''));

    // Use the actual journal on disk. Simulate an insertion failure followed by
    // process loss, then an interrupted cleanup after SQLite has already committed.
    const dir = fs.mkdtempSync(join(tmpdir(),'cm-harmony-capture-'));
    try {
      let failUnlink = false;
      const io = {
        OpenMode: {CREATE: fs.constants.O_CREAT, WRITE_ONLY: fs.constants.O_WRONLY, TRUNC: fs.constants.O_TRUNC},
        accessSync: fs.existsSync, mkdirSync: (dir, recursive) => fs.mkdirSync(dir,{recursive}),
        openSync: (path, flags) => ({fd: fs.openSync(path, flags)}),
        writeSync: (fd, bytes) => fs.writeSync(fd, Buffer.from(bytes)), fsyncSync: fs.fsyncSync,
        closeSync: file => fs.closeSync(file.fd), renameSync: fs.renameSync,
        readTextSync: path => fs.readFileSync(path,'utf8'), listFileSync: fs.readdirSync,
        unlinkSync(path) { if (failUnlink) throw Error('lost local receipt'); fs.unlinkSync(path); }
      };
      const journalModule = await compile('../capture/PendingCapture');
      const restart = () => {
        const api = {};
        journalModule(api, name => name === '@kit.ArkTS' ? {util: nativeText} : {fileIo: io});
        return api;
      };
      let journal = restart();
      const capture = {...audio, id: randomUUID(), path:join(dir, 'original.m4a')};
      fs.writeFileSync(capture.path, 'source audio bytes');
      const draft = journal.stageCapture(dir, capture, '这次回答很完整');
      await book.setDraft(draft.text);
      sqlite.exec("CREATE TRIGGER fail_capture BEFORE INSERT ON notes BEGIN SELECT RAISE(ABORT,'disk full'); END");
      await assert.rejects(journal.commitCapture(dir,book,draft));
      assert.equal((await book.list()).filter(row => row.media?.id === capture.id).length,0);
      sqlite.exec('DROP TRIGGER fail_capture');
      book = await open(); journal = restart();
      const waiting = journal.pendingCaptures(dir);
      assert.equal(waiting.length,1);
      assert.equal(waiting[0].text,draft.text);
      assert.equal(fs.readFileSync(waiting[0].media.path,'utf8'),'source audio bytes');
      await book.setDraft('另一个同学的观察');
      failUnlink = true;
      await assert.rejects(journal.commitCapture(dir,book,waiting[0]), /lost local receipt/);
      failUnlink = false; book = await open(); journal = restart();
      await journal.commitCapture(dir,book,journal.pendingCaptures(dir)[0]);
      assert.equal(journal.pendingCaptures(dir).length,0);
      const recovered = (await book.list()).filter(row => row.media?.id === capture.id);
      assert.equal(recovered.length,1);
      assert.equal(recovered[0].text,draft.text);
      assert.equal(await book.draft(),'另一个同学的观察');
    } finally { fs.rmSync(dir,{recursive:true,force:true}); }
  } finally { sqlite.close(); }
});
