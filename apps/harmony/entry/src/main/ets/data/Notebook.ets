import { common } from '@kit.AbilityKit';
import { relationalStore } from '@kit.ArkData';
import { util } from '@kit.ArkTS';
import { asset } from '@kit.AssetStoreKit';
import { SyncSpace, DavSettings, normalize, utf8, asText } from './SyncSpace';
import { uploadMedia } from './MediaTransfer';
import { MediaProblem } from './StreamBlob';
export { DavSettings } from './SyncSpace';

export interface NoteMedia {
  id: string;
  path: string;
  name: string;
  mime: string;
  sha256: string;
  size: number;
  createdAt: string;
}
export interface Note {
  id: string;
  text: string;
  updatedAt: string;
  pending: boolean;
  media?: NoteMedia;
}

interface RecordData {
  title: string;
  text: string;
  source: string;
  status: string;
  attachmentId?: string;
  attachmentKind?: string;
}
interface Entity {
  id: string;
  kind: string;
  data: RecordData;
  revision: number;
  updatedAt: string;
  changeId: string;
  deviceId: string;
}
interface Change {
  schemaVersion: number;
  changeId: string;
  deviceId: string;
  entity: Entity;
  baseChangeId?: string;
}
interface StoredConfig { endpoint: string; prefix: string; username: string; secret: string; }
interface Secret { password: string; passphrase: string; }
interface Pending { change: Change; media?: NoteMedia; }
type Args = Array<relationalStore.ValueType>;

function blankConfig(): DavSettings { return {endpoint: '', prefix: 'classmemo', username: '', password: '', passphrase: ''}; }
function namespace(config: DavSettings): string { return JSON.stringify([config.endpoint, config.prefix, config.username]); }

function querySecret(alias: string): asset.AssetMap {
  const query: asset.AssetMap = new Map();
  query.set(asset.Tag.ALIAS, utf8('classmemo.' + alias));
  return query;
}

export class Notebook {
  private static instances: Map<string, Promise<Notebook>> = new Map();
  private db: relationalStore.RdbStore;
  private device: string = '';
  private cacheDir: string;
  private activeSend?: Promise<number>;
  private changing?: Promise<void>;

  private constructor(db: relationalStore.RdbStore, cacheDir: string) { this.db = db; this.cacheDir = cacheDir; }

  static open(context: common.UIAbilityContext): Promise<Notebook> {
    const existing = Notebook.instances.get(context.filesDir);
    if (existing) return existing;
    const opened = Notebook.initialize(context).catch((error: Error) => {
      Notebook.instances.delete(context.filesDir);
      throw error;
    });
    Notebook.instances.set(context.filesDir, opened);
    return opened;
  }

  private static async initialize(context: common.UIAbilityContext): Promise<Notebook> {
    const db = await relationalStore.getRdbStore(context, {name: 'teacher-notebook.db', securityLevel: relationalStore.SecurityLevel.S3});
    if (db.version > 1) throw new Error('此工作区需要较新版本的 ClassMemo。');
    const notebook = new Notebook(db, context.cacheDir);
    await SyncSpace.clearInterruptedUploads(context.cacheDir);
    await db.executeSql('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    await db.executeSql('CREATE TABLE IF NOT EXISTS notes (id TEXT PRIMARY KEY, text TEXT NOT NULL, at TEXT NOT NULL, rev INTEGER NOT NULL, change_id TEXT NOT NULL, media TEXT NOT NULL)');
    await db.executeSql('CREATE TABLE IF NOT EXISTS changes (id TEXT PRIMARY KEY, note_id TEXT NOT NULL, payload TEXT NOT NULL, media TEXT NOT NULL)');
    await db.executeSql('CREATE TABLE IF NOT EXISTS delivered (space TEXT NOT NULL, change_id TEXT NOT NULL, PRIMARY KEY(space,change_id))');
    await db.executeSql('CREATE TABLE IF NOT EXISTS delivered_media (space TEXT NOT NULL, media_id TEXT NOT NULL, PRIMARY KEY(space,media_id))');
    await db.executeSql('CREATE TABLE IF NOT EXISTS incoming (delivery_id TEXT PRIMARY KEY, note_id TEXT NOT NULL)');
    db.version = 1;
    db.executeSync("INSERT OR IGNORE INTO meta(key,value) VALUES ('device',?)", [util.generateRandomUUID()]);
    notebook.device = notebook.meta('device');
    return notebook;
  }

  private scalar(sql: string, args: Args = []): string {
    const rows = this.db.querySqlSync(sql, args);
    try { return rows.goToFirstRow() ? rows.getString(0) : ''; } finally { rows.close(); }
  }
  private meta(key: string): string { return this.scalar('SELECT value FROM meta WHERE key=?', [key]); }
  private setMeta(key: string, value: string): void {
    this.db.executeSync('INSERT OR REPLACE INTO meta(key,value) VALUES (?,?)', [key, value]);
  }

  async draft(): Promise<string> { return this.meta('draft'); }
  async setDraft(text: string): Promise<void> { this.setMeta('draft', text); }

  private notes(id?: string): Note[] {
    const args: Args = [this.meta('space')];
    const where = id ? ' WHERE n.id=?' : '';
    if (id) args.push(id);
    const rows = this.db.querySqlSync('SELECT n.id,n.text,n.at,n.media,NOT EXISTS (SELECT 1 FROM delivered WHERE space=? AND change_id=n.change_id) FROM notes n' + where + ' ORDER BY n.at DESC,n.rowid DESC', args);
    const result: Note[] = [];
    try {
      while (rows.goToNextRow()) {
        const row: Note = {id: rows.getString(0), text: rows.getString(1), updatedAt: rows.getString(2), pending: rows.getLong(4) !== 0};
        const media = rows.getString(3);
        if (media) row.media = JSON.parse(media) as NoteMedia;
        result.push(row);
      }
      return result;
    } finally { rows.close(); }
  }
  async list(): Promise<Note[]> { return this.notes(); }

  async save(text: string, id?: string, media?: NoteMedia): Promise<Note> {
    return this.write(text, id, media);
  }
  async receive(media: NoteMedia, deliveryId: string): Promise<Note> {
    if (!deliveryId) throw new Error('此分享缺少接收编号，请重新分享。');
    return this.write('', undefined, media, deliveryId);
  }

  async acceptCapture(media: NoteMedia, draft: string): Promise<Note> {
    return this.write(draft, undefined, media, 'capture-' + media.id, draft);
  }

  private write(text: string, id?: string, media?: NoteMedia, delivery?: string, capturedDraft?: string): Note {
    this.db.beginTransaction();
    try {
      if (delivery) {
        const known = this.scalar('SELECT note_id FROM incoming WHERE delivery_id=?', [delivery]);
        if (known) {
          const note = this.notes(known)[0];
          this.db.commit(); return note;
        }
      }
      const noteId = id || util.generateRandomUUID();
      const old = id ? this.notes(id)[0] : undefined;
      if (id && !old) throw new Error('记录已改变，请重新打开。');
      const noteMedia = media || old?.media;
      const clean = text.trim();
      if (!clean && !noteMedia) throw new Error('先写一句观察再保存。');
      if (utf8(clean).length > 1000000) throw new Error('这条记录太长，请分成几条保存。');
      const now = new Date().toISOString();
      const data: RecordData = {
        text: clean, title: clean ? Array.from(clean.split('\n')[0]).slice(0, 32).join('') : (noteMedia?.name || '课堂记录'),
        source: 'text', status: 'draft'
      };
      if (noteMedia) {
        data.attachmentId = noteMedia.id;
        if (noteMedia.mime.startsWith('image/')) { data.source = 'import'; data.attachmentKind = 'photo'; }
        else data.source = 'recording';
      }
      const changeId = util.generateRandomUUID();
      const revision = old ? Number(this.scalar('SELECT rev FROM notes WHERE id=?', [noteId])) + 1 : 1;
      const entity: Entity = {id: noteId, kind: 'record', data: data, revision: revision, updatedAt: now, changeId: changeId, deviceId: this.device};
      const change: Change = {schemaVersion: 1, changeId: changeId, deviceId: this.device, entity: entity};
      if (old) change.baseChangeId = this.scalar('SELECT change_id FROM notes WHERE id=?', [noteId]);
      const meta = noteMedia ? JSON.stringify(noteMedia) : '';
      this.db.executeSync('INSERT INTO changes(id,note_id,payload,media) VALUES(?,?,?,?)', [changeId, noteId, JSON.stringify(change), meta]);
      this.db.executeSync('INSERT OR REPLACE INTO notes(id,text,at,rev,change_id,media) VALUES(?,?,?,?,?,?)', [noteId, clean, now, revision, changeId, meta]);
      if (delivery) this.db.executeSync('INSERT INTO incoming(delivery_id,note_id) VALUES(?,?)', [delivery, noteId]);
      if ((!delivery && !id) || (capturedDraft !== undefined && this.meta('draft') === capturedDraft)) this.setMeta('draft', '');
      this.db.commit();
      const saved: Note = {id: noteId, text: clean, updatedAt: now, pending: true, media: noteMedia};
      return saved;
    } catch (error) {
      this.db.rollBack(); throw error as Error;
    }
  }

  async settings(): Promise<DavSettings> {
    const stored = this.meta('dav');
    if (!stored) return blankConfig();
    const config = JSON.parse(stored) as StoredConfig;
    let secrets: Secret = {password: '', passphrase: ''};
    if (config.secret) {
      const query = querySecret(config.secret);
      query.set(asset.Tag.RETURN_TYPE, asset.ReturnType.ALL);
      try {
        const result = await asset.query(query);
        const raw = result[0]?.get(asset.Tag.SECRET) as Uint8Array;
        secrets = JSON.parse(asText(raw)) as Secret;
      } catch (_) { throw new Error('同步凭据暂不可读，请解锁手机再试。'); }
    }
    return {endpoint: config.endpoint, prefix: config.prefix, username: config.username, password: secrets.password, passphrase: secrets.passphrase};
  }

  async configure(config: DavSettings): Promise<void> {
    if (this.activeSend || this.changing) throw new Error('正在发送或保存设置，请稍后重试。');
    const operation = this.storeConfig(normalize(config));
    this.changing = operation;
    try { await operation; } finally { this.changing = undefined; }
  }

  private async storeConfig(config: DavSettings): Promise<void> {
    const old = this.meta('dav');
    const previous = old ? (JSON.parse(old) as StoredConfig).secret : '';
    const secrets: Secret = {password: config.password, passphrase: config.passphrase};
    const id = secrets.password || secrets.passphrase ? util.generateRandomUUID() : '';
    if (id) {
      const attr = querySecret(id);
      attr.set(asset.Tag.SECRET, utf8(JSON.stringify(secrets)));
      attr.set(asset.Tag.ACCESSIBILITY, asset.Accessibility.DEVICE_UNLOCKED);
      try { await asset.add(attr); } catch (_) { throw new Error('无法安全保存凭据，请解锁手机并重试。'); }
    }
    const stored: StoredConfig = {endpoint: config.endpoint, prefix: config.prefix, username: config.username, secret: id};
    this.db.beginTransaction();
    try {
      this.setMeta('dav', JSON.stringify(stored)); this.setMeta('space', namespace(config));
      this.db.commit();
    } catch (error) {
      this.db.rollBack();
      if (id) await asset.remove(querySecret(id)).catch(() => {});
      throw error as Error;
    }
    if (previous) await asset.remove(querySecret(previous)).catch(() => {});
  }

  private pending(space: string): Pending[] {
    const rows = this.db.querySqlSync('SELECT payload,media FROM changes c WHERE NOT EXISTS (SELECT 1 FROM delivered WHERE space=? AND change_id=c.id) ORDER BY c.rowid', [space]);
    const items: Pending[] = [];
    try {
      while (rows.goToNextRow()) {
        const entry: Pending = {change: JSON.parse(rows.getString(0)) as Change};
        const media = rows.getString(1);
        if (media) entry.media = JSON.parse(media) as NoteMedia;
        items.push(entry);
      }
    } finally { rows.close(); }
    return items;
  }

  async send(): Promise<number> {
    if (this.changing) await this.changing;
    if (this.activeSend) return this.activeSend;
    const operation = this.publish();
    this.activeSend = operation;
    try { return await operation; } finally { this.activeSend = undefined; }
  }

  private async publish(): Promise<number> {
    const config = await this.settings();
    const space = new SyncSpace(config);
    try {
      await space.verify();
      const target = namespace(config);
      const sent = new Set<string>();
      const skipped = new Set<string>();
      for (const item of this.pending(target)) {
        if (skipped.has(item.change.entity.id)) continue;
        const media = item.media;
        if (media && !this.scalar('SELECT media_id FROM delivered_media WHERE space=? AND media_id=?', [target, media.id])) {
          try { await uploadMedia(media, space, this.cacheDir); }
          catch (error) {
            // A local file failure is scoped to its note and descendants. A
            // network failure stops the run immediately and keeps all receipts.
            if (!(error instanceof MediaProblem)) throw error as Error;
            skipped.add(item.change.entity.id); continue;
          }
          this.db.executeSync('INSERT OR IGNORE INTO delivered_media(space,media_id) VALUES(?,?)', [target, media.id]);
        }
        await space.put('changes/' + item.change.changeId + '.json', utf8(JSON.stringify(item.change)));
        this.db.executeSync('INSERT OR IGNORE INTO delivered(space,change_id) VALUES(?,?)', [target, item.change.changeId]);
        sent.add(item.change.entity.id);
      }
      if (skipped.size) throw new Error('已发送 ' + sent.size + ' 条。另有 ' + skipped.size + ' 条附件未能发送，请检查原件或在详情中导出。');
      return sent.size;
    } finally { space.close(); }
  }
}
