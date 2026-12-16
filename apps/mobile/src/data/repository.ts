import type { QuickNoteDraft } from "./quick-note";
import type { RecordData } from "@classmemo/shared";
import type {
  Attachment,
  Entity,
  EntityKind,
  SyncChange,
  SyncConflict,
  Task,
} from "@classmemo/shared";
import { ENTITY_KINDS as KINDS, MAX_ENTITY_BATCH_BYTES, MAX_ENTITY_BATCH_OPERATIONS } from "@classmemo/shared";
import type { SqlConnection, SqlDatabase, SqlValue } from "./contracts";
import {
  validateData,
  validateId,
  validateDate,
  object,
  text,
} from "./validation";

type Data = Record<string, any>;
type Row = {
  id: string;
  kind: EntityKind;
  data: string;
  revision: number;
  updated_at: string;
  deleted_at: string | null;
  change_id: string;
  device_id: string;
};
const columns =
  "id,kind,data,revision,updated_at,deleted_at,change_id,device_id";
const effectiveStatusSql = `CASE
  WHEN kind='record' AND json_extract(data,'$.status')='draft'
       AND json_array_length(data,'$.observationDraft.observations')>0 THEN 'pending'
  ELSE json_extract(data,'$.status') END`;
const schema = `
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS entities(id TEXT PRIMARY KEY,kind TEXT NOT NULL,data TEXT NOT NULL,revision INTEGER NOT NULL,updated_at TEXT NOT NULL,deleted_at TEXT,change_id TEXT NOT NULL,device_id TEXT NOT NULL,search_text TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS entities_kind_updated ON entities(kind,deleted_at,updated_at DESC,id);
CREATE INDEX IF NOT EXISTS entities_date ON entities(kind,json_extract(data,'$.date'),deleted_at);
CREATE TABLE IF NOT EXISTS entity_links(entity_id TEXT NOT NULL,relation TEXT NOT NULL,target_id TEXT NOT NULL,PRIMARY KEY(entity_id,relation,target_id));
CREATE INDEX IF NOT EXISTS links_target ON entity_links(relation,target_id,entity_id);
CREATE TABLE IF NOT EXISTS changes(change_id TEXT PRIMARY KEY,entity_id TEXT NOT NULL,payload TEXT NOT NULL,uploaded INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS changes_entity ON changes(entity_id);
CREATE TABLE IF NOT EXISTS conflicts(id TEXT PRIMARY KEY,entity_id TEXT NOT NULL,remote_change_id TEXT NOT NULL UNIQUE,payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS attachments(id TEXT PRIMARY KEY,payload TEXT NOT NULL,uploaded INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS providers(id TEXT PRIMARY KEY,payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY,payload TEXT NOT NULL);
PRAGMA user_version=1;`;
const fromRow = (r: Row): Entity => ({
  id: r.id,
  kind: r.kind,
  data: JSON.parse(r.data),
  revision: r.revision,
  updatedAt: r.updated_at,
  ...(r.deleted_at ? { deletedAt: r.deleted_at } : {}),
  changeId: r.change_id,
  deviceId: r.device_id,
});
const now = () => new Date().toISOString();

export class Repository {
  private constructor(
    readonly database: SqlDatabase,
    readonly uuid: () => string,
    readonly deviceId: string,
  ) {}
  static async open(
    database: SqlDatabase,
    uuid: () => string,
  ): Promise<Repository> {
    await database.exec(
      "PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;",
    );
    const version = await database.get<{ user_version: number }>(
      "PRAGMA user_version",
    );
    if (version && version.user_version > 1)
      throw new Error("此工作区由较新版本创建，请升级应用。");
    await database.exec(schema);
    let device = (
      await database.get<{ value: string }>(
        "SELECT value FROM meta WHERE key=?",
        "device_id",
      )
    )?.value;
    if (!device) {
      device = uuid();
      await database.run(
        "INSERT INTO meta(key,value) VALUES(?,?)",
        "device_id",
        device,
      );
    }
    return new Repository(database, uuid, device);
  }
  async meta(key: string): Promise<string | null> {
    return (
      (
        await this.database.get<{ value: string }>(
          "SELECT value FROM meta WHERE key=?",
          key,
        )
      )?.value ?? null
    );
  }
  async setMeta(key: string, value: string): Promise<void> {
    await this.database.run(
      "INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      key,
      value,
    );
  }
  async readQuickNote(): Promise<QuickNoteDraft | null> {
    const raw = await this.meta("ui.quick-note");
    return raw ? JSON.parse(raw) : null;
  }
  async storeQuickNote(draft: QuickNoteDraft) {
    await this.setMeta("ui.quick-note", draft.text ? JSON.stringify(draft) : "");
  }
  async commitQuickNote(draft: QuickNoteDraft): Promise<Entity<RecordData>> {
    const text = draft.text.trim();
    if (!text) throw Error("先写一句再保存。");
    return this.database.transaction(async db => {
      const classroom = draft.classId ? await this.get(draft.classId, db) : null;
      const data: RecordData = {
        title: Array.from(text.split(/\r?\n/, 1)[0]).slice(0, 32).join(""),
        text, source: "text", status: "draft",
        ...(classroom?.kind === "class" && !classroom.deletedAt ? { classId: classroom.id } : {}),
      };
      const record = await this.mutate("entity.put", { kind: "record", data }, db);
      await db.run("DELETE FROM meta WHERE key=?", "ui.quick-note");
      return record as unknown as Entity<RecordData>;
    });
  }
  async get(
    id: string,
    db: SqlConnection = this.database,
  ): Promise<Entity | null> {
    validateId(id);
    const row = await db.get<Row>(
      `SELECT ${columns} FROM entities WHERE id=?`,
      id,
    );
    return row ? fromRow(row) : null;
  }
  async list(
    p: Data,
    db: SqlConnection = this.database,
  ): Promise<{ items: Entity[]; total: number }> {
    const filters = p.filters === undefined ? {} : object(p.filters);
    const where: string[] = [];
    const params: SqlValue[] = [];
    if (filters.deleted !== undefined) {
      if (typeof filters.deleted !== "boolean")
        throw new Error("deleted筛选必须是布尔值");
      where.push(
        filters.deleted ? "deleted_at IS NOT NULL" : "deleted_at IS NULL",
      );
    } else if (!p.includeDeleted) where.push("deleted_at IS NULL");
    if (p.kind !== undefined) {
      if (!KINDS.includes(p.kind)) throw new Error("未知实体类型");
      where.push("kind=?");
      params.push(p.kind);
    }
    if (p.kinds !== undefined) {
      if (!Array.isArray(p.kinds) || !p.kinds.length || p.kinds.length > KINDS.length ||
          p.kinds.some(kind => !KINDS.includes(kind))) throw new Error("未知实体类型");
      where.push("kind IN (" + p.kinds.map(() => "?").join(",") + ")");
      params.push(...p.kinds);
    }
    for (const [key, relation] of [
      ["classId", "class"],
      ["studentId", "student"],
    ] as const) {
      if (p[key]) {
        validateId(p[key]);
        if (relation === "student") {
          where.push(
            `(id IN (SELECT entity_id FROM entity_links WHERE relation='student' AND target_id=?) OR (kind='record' AND id IN (SELECT json_extract(data,'$.recordId') FROM entities WHERE kind='event' AND deleted_at IS NULL AND json_extract(data,'$.studentId')=?)))`,
          );
          params.push(p[key], p[key]);
        } else {
          where.push(
            "id IN (SELECT entity_id FROM entity_links WHERE relation='class' AND target_id=?)",
          );
          params.push(p[key]);
        }
      }
    }
    if (p.query !== undefined) {
      if (typeof p.query !== "string" || p.query.length > 1000)
        throw new Error("搜索文本无效");
      if (p.query.trim()) {
        where.push("search_text LIKE ? ESCAPE '\\'");
        params.push(
          `%${p.query.trim().toLowerCase().replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_")}%`,
        );
      }
    }
    for (const [key, value] of Object.entries(filters)) {
      if (key === "deleted") continue;
      if (["done", "focused", "reviewed"].includes(key)) {
        if (value === null) continue;
        if (typeof value !== "boolean")
          throw new Error(`${key}筛选必须是布尔值`);
        where.push(`json_extract(data,'$.${key}')=?`);
        params.push(Number(value));
      } else if (key === "observationTag") {
        const tag = text(value, "observationTag");
        if (p.kind === "event") {
          where.push("EXISTS (SELECT 1 FROM json_each(entities.data,'$.tags') tag WHERE tag.value=?)");
          params.push(tag);
        } else if (p.kind === "record") {
          const student = p.studentId ? " AND json_extract(e.data,'$.studentId')=?" : "";
          where.push("id IN (SELECT json_extract(e.data,'$.recordId') FROM entities e, json_each(e.data,'$.tags') tag WHERE e.kind='event' AND e.deleted_at IS NULL AND tag.value=?" + student + ")");
          params.push(tag);
          if (p.studentId) params.push(p.studentId);
        } else throw new Error("只有课堂记录和观察支持主题标签筛选");
      } else if (key === "lessonPlansOnly") {
        if (typeof value !== "boolean") throw new Error("课程计划筛选必须是布尔值");
        if (value) {
          where.push("kind='lesson' AND NOT (json_extract(data,'$.upstream.namespace') IS ? AND json_extract(data,'$.upstream.collection') IS 'changes')");
          params.push("teacher-workbench-v3");
        }
      } else if (key === "homeworkId") {
        where.push("kind='workstation' AND json_extract(data,'$.collection')='__hwStatus' AND json_extract(data,'$.value.aid')=?");
        params.push(text(value, "homeworkId"));
      } else if (key === "collection") {
        where.push("kind='workstation' AND json_extract(data,'$.collection')=?");
        params.push(text(value, "collection"));
      } else if (key === "status") {
        const status = text(value, "status");
        where.push(status === "draft" || status === "pending"
          ? `${effectiveStatusSql}=?` : "json_extract(data,'$.status')=?");
        params.push(status);
      } else if (["date", "dateFrom", "dateTo"].includes(key)) {
        validateDate(value);
        where.push(
          `json_extract(data,'$.date')${key === "dateFrom" ? ">=" : key === "dateTo" ? "<=" : "="}?`,
        );
        params.push(value);
      } else if (key === "assessmentId" || key === "paperId" || key === "recordId") {
        validateId(value);
        where.push(
          `id IN (SELECT entity_id FROM entity_links WHERE relation='${key === "recordId" ? "record" : key === "paperId" ? "paper" : "assessment"}' AND target_id=?)`,
        );
        params.push(value as string);
      } else throw new Error("不支持的列表筛选字段");
    }
    const limit = p.limit ?? 100,
      offset = p.offset ?? 0;
    if (
      !Number.isSafeInteger(limit) ||
      limit < 0 ||
      !Number.isSafeInteger(offset) ||
      offset < 0
    )
      throw new Error("分页参数必须是非负整数");
    const condition = where.length ? where.join(" AND ") : "1=1";
    const total = (await db.get<{ total: number }>(
      `SELECT COUNT(*) total FROM entities WHERE ${condition}`,
      ...params,
    ))!.total;
    if (p.orderBy != null && (p.kind !== "todo" || p.orderBy !== "dueAt"))
      throw new Error("当前列表不支持此排序方式。");
    const order = p.orderBy === "dueAt"
      ? "julianday(json_extract(data,'$.dueAt')) ASC NULLS LAST,updated_at DESC,id ASC"
      : "updated_at DESC,id ASC";
    const rows = await db.all<Row>(
      `SELECT ${columns} FROM entities WHERE ${condition} ORDER BY ${order} LIMIT ? OFFSET ?`,
      ...params,
      Math.min(500, limit),
      offset,
    );
    return { items: rows.map(fromRow), total };
  }
  private expected(p: Data, e: Entity | null) {
    if (
      p.expectedRevision !== undefined &&
      (!Number.isSafeInteger(p.expectedRevision) ||
        p.expectedRevision !== (e?.revision ?? 0))
    )
      throw new Error(
        `Revision conflict: 当前版本${e?.revision ?? 0}，请重新加载后保存。`,
      );
  }
  private async references(kind: string, data: Data, db: SqlConnection, previous?: Entity | null) {
    const check = async (id: string, target: string) => {
      const entity = await this.get(id, db);
      if (!entity || entity.deletedAt || entity.kind !== target)
        throw new Error(`关联${target}不存在或已删除。`);
    };
    for (const [key, target] of Object.entries({
      classId: "class",
      studentId: "student",
      recordId: "record",
      eventId: "event",
      paperId: "paper",
      assessmentId: "assessment",
    }))
      if (data[key]) await check(data[key], target);
    const originalStudents = new Set(previous?.kind === "record" ? previous.data.studentIds as string[] : []);
    for (const [key, target] of Object.entries({
      classIds: "class",
      studentIds: "student",
    }))
      for (const id of data[key] ?? []) {
        if (key !== "studentIds" || !originalStudents.has(id)) await check(id, target);
      }
    if (kind === "paper")
      for (const item of data.items)
        if (!item.question) await check(item.questionId, "question");
    if (kind === "attendance")
      for (const id of Object.keys(data.students)) await check(id, "student");
    const wrong = new Set<string>(data.wrongQuestionIds ?? []);
    if (kind === "score") {
      const assessment = await this.get(data.assessmentId, db);
      if (data.score > (data.maxScore ?? assessment!.data.maxScore))
        throw new Error("成绩不能超过满分");
      // Preserve this pupil's historical feedback after a paper is removed.
      if (previous?.kind === "score" &&
          previous.data.assessmentId === data.assessmentId &&
          previous.data.studentId === data.studentId) {
        for (const id of (previous.data.wrongQuestionIds as string[] | undefined) ?? [])
          wrong.delete(id);
      }
      // Only an embedded snapshot on the assessment's own active paper counts.
      const paperId = assessment!.data.paperId;
      if (wrong.size && typeof paperId === "string") {
        const paper = await this.get(paperId, db);
        if (paper?.kind === "paper" && !paper.deletedAt && Array.isArray(paper.data.items)) {
          for (const item of paper.data.items)
            if (item.question && typeof item.question === "object" && !Array.isArray(item.question))
              wrong.delete(item.questionId);
        }
      }
    }
    for (const id of wrong) await check(id, "question");
  }
  private async write(entity: Entity, db: SqlConnection) {
    const data = entity.data as Data;
    const texts = (value: any): string =>
      typeof value === "string"
        ? value
        : Array.isArray(value)
          ? value.map(texts).join(" ")
          : value && typeof value === "object"
            ? Object.values(value).map(texts).join(" ")
            : "";
    await db.run(
      "INSERT INTO entities(id,kind,data,revision,updated_at,deleted_at,change_id,device_id,search_text) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET kind=excluded.kind,data=excluded.data,revision=excluded.revision,updated_at=excluded.updated_at,deleted_at=excluded.deleted_at,change_id=excluded.change_id,device_id=excluded.device_id,search_text=excluded.search_text",
      entity.id,
      entity.kind,
      JSON.stringify(data),
      entity.revision,
      entity.updatedAt,
      entity.deletedAt ?? null,
      entity.changeId!,
      entity.deviceId!,
      texts(data).toLowerCase(),
    );
    await db.run("DELETE FROM entity_links WHERE entity_id=?", entity.id);
    const link = async (relation: string, target: string) =>
      db.run(
        "INSERT OR IGNORE INTO entity_links(entity_id,relation,target_id) VALUES(?,?,?)",
        entity.id,
        relation,
        target,
      );
    for (const [key, relation] of Object.entries({
      classId: "class",
      studentId: "student",
      recordId: "record",
      eventId: "event",
      paperId: "paper",
      assessmentId: "assessment",
    }))
      if (data[key]) await link(relation, data[key]);
    for (const [key, relation] of Object.entries({
      classIds: "class",
      studentIds: "student",
    }))
      for (const id of data[key] ?? []) await link(relation, id);
    if (entity.kind === "attendance")
      for (const id of Object.keys(data.students)) await link("student", id);
  }
  private async change(
    kind: EntityKind,
    id: string,
    data: Data,
    previous: Entity | null,
    db: SqlConnection,
    deletedAt?: string,
    resolved: string[] = [],
    revision?: number,
  ): Promise<Entity> {
    const changeId = this.uuid();
    const entity: Entity = {
      id,
      kind,
      data,
      revision: revision ?? (previous?.revision ?? 0) + 1,
      updatedAt: now(),
      changeId,
      deviceId: this.deviceId,
      ...(deletedAt ? { deletedAt } : {}),
    };
    const change: SyncChange = {
      schemaVersion: 1,
      changeId,
      deviceId: this.deviceId,
      entity,
      ...(previous ? { baseChangeId: previous.changeId } : {}),
      ...(resolved.length ? { resolvedChangeIds: resolved } : {}),
    };
    await db.run(
      "INSERT INTO changes(change_id,entity_id,payload,uploaded) VALUES(?,?,?,0)",
      changeId,
      id,
      JSON.stringify(change),
    );
    await this.write(entity, db);
    const conflicts = await db.all<{ id: string; payload: string }>(
      "SELECT id,payload FROM conflicts WHERE entity_id=?",
      id,
    );
    for (const row of conflicts) {
      const conflict = JSON.parse(row.payload);
      conflict.local = entity;
      await db.run(
        "UPDATE conflicts SET payload=? WHERE id=?",
        JSON.stringify(conflict),
        row.id,
      );
    }
    return entity;
  }
  private async mutate(
    method: string,
    p: Data,
    db: SqlConnection,
  ): Promise<Entity> {
    if (method === "entity.put") {
      const kind = p.kind as EntityKind;
      const data = validateData(kind, p.data);
      const id = p.id ?? this.uuid();
      validateId(id);
      const old = await this.get(id, db);
      this.expected(p, old);
      if (old && (old.kind !== kind || old.deletedAt))
        throw new Error("不能更改实体类型；已删除实体须先恢复。");
      await this.references(kind, data, db, old);
      return this.change(kind, id, data, old, db);
    }
    const old = await this.get(text(p.id, "id"), db);
    if (!old) throw new Error("实体不存在");
    this.expected(p, old);
    const deleted = method === "entity.delete";
    if (Boolean(old.deletedAt) === deleted) return old;
    return this.change(
      old.kind,
      old.id,
      old.data,
      old,
      db,
      deleted ? now() : undefined,
    );
  }
  async request(method: string, p: Data = {}): Promise<any> {
    if (method === "entity.get") return this.get(text(p.id, "id"));
    if (method === "entity.list") return this.list(p);
    if (["entity.put", "entity.delete", "entity.restore"].includes(method))
      return this.database.transaction((db) => this.mutate(method, p, db));
    if (method === "entity.batch")
      return this.database.transaction(async (db) => {
        if (!Array.isArray(p.operations) || p.operations.length > MAX_ENTITY_BATCH_OPERATIONS)
          throw new Error("批处理最多10000项");
        if (new TextEncoder().encode(JSON.stringify(p)).length > MAX_ENTITY_BATCH_BYTES)
          throw new Error("批处理内容最多7MiB");
        if (p.preconditions !== undefined) {
          if (!Array.isArray(p.preconditions) || p.preconditions.length > MAX_ENTITY_BATCH_OPERATIONS)
            throw new Error("批处理前置条件无效");
          for (const guard of p.preconditions) {
            const row = await this.get(text(guard.id, "id"), db);
            if ((row?.changeId ?? null) !== (guard.changeId ?? null)) throw new Error("Revision conflict: 前置条件已变更");
          }
        }
        const results = [];
        for (const op of p.operations) {
          if (
            !["entity.put", "entity.delete", "entity.restore"].includes(
              op.method,
            )
          )
            throw new Error("批处理仅支持实体保存、删除和恢复");
          results.push(await this.mutate(op.method, object(op.params), db));
        }
        const result = { results };
        if (new TextEncoder().encode(JSON.stringify(result)).length > MAX_ENTITY_BATCH_BYTES)
          throw new Error("批处理结果超过7MiB，请减少操作数");
        return result;
      });
    if (method === "workspace.summary") {
      const counts: Record<string, number> = {};
      for (const kind of KINDS)
        counts[kind] = (await this.database.get<{ n: number }>(
          "SELECT COUNT(*) n FROM entities WHERE kind=? AND deleted_at IS NULL",
          kind,
        ))!.n;
      return {
        counts,
        pendingRecords: (await this.database.get<{ n: number }>(
          `SELECT COUNT(*) n FROM entities WHERE kind='record' AND deleted_at IS NULL AND ${effectiveStatusSql}='pending'`,
        ))!.n,
        openTodos: (await this.database.get<{ n: number }>(
          "SELECT COUNT(*) n FROM entities WHERE kind='todo' AND deleted_at IS NULL AND json_extract(data,'$.done')=0",
        ))!.n,
      };
    }
    if (method === "records.confirm")
      return this.database.transaction(async (db) => {
        const record = await this.get(text(p.recordId, "recordId"), db);
        if (!record || record.kind !== "record" || record.deletedAt)
          throw new Error("原始记录不存在");
        if (record.data.status === "confirmed")
          throw new Error("该记录已确认，不会重复创建事件");
        this.expected(p, record);
        if (
          !Array.isArray(p.observations) ||
          !p.observations.length ||
          p.observations.length > 500
        )
          throw new Error("请选择1至500条观察");
        const events: Entity[] = [],
          todos: Entity[] = [];
        const students = new Set<string>(
          (record.data.studentIds ?? []) as string[],
        );
        for (const raw of p.observations) {
          const obs = object(raw);
          const data: Data = {
            recordId: record.id,
            summary: text(obs.summary, "summary"),
            tags: obs.tags ?? [],
            severity: obs.severity ?? "mid",
            sentiment: obs.sentiment ?? "neutral",
            occurredAt: now(),
          };
          for (const key of ["studentId", "candidateName"])
            if (obs[key]) data[key] = obs[key];
          if (record.data.classId) data.classId = record.data.classId;
          if (obs.studentId) {
            students.add(obs.studentId);
            if (!data.classId) {
              const classes = await db.all<{ id: string }>(
                `SELECT c.id FROM entity_links l JOIN entities c ON c.id=l.target_id
                 WHERE l.entity_id=? AND l.relation='class' AND c.kind='class'
                 AND c.deleted_at IS NULL AND COALESCE(json_extract(c.data,'$.archived'),0)=0 LIMIT 2`,
                obs.studentId,
              );
              if (classes.length === 1) data.classId = classes[0].id;
            }
          }
          const event = await this.mutate(
            "entity.put",
            { kind: "event", data },
            db,
          );
          events.push(event);
          if (obs.todos !== undefined && !Array.isArray(obs.todos))
            throw new Error("跟进事项必须是数组");
          for (const content of obs.todos ?? []) {
            const todo: Data = {
              content: text(content, "todo"),
              done: false,
              eventId: event.id,
            };
            for (const key of ["studentId", "classId"])
              if (data[key]) todo[key] = data[key];
            todos.push(
              await this.mutate("entity.put", { kind: "todo", data: todo }, db),
            );
          }
        }
        const { observationDraft: _draft, ...recordData } = record.data;
        const confirmed = await this.mutate(
          "entity.put",
          {
            id: record.id,
            kind: "record",
            expectedRevision: record.revision,
            data: {
              ...recordData,
              status: "confirmed",
              studentIds: [...students],
            },
          },
          db,
        );
        return { events, todos, record: confirmed };
      });
    throw new Error(`数据方法不支持：${method}`);
  }
  async attachment(id: string): Promise<Attachment | null> {
    validateId(id);
    const row = await this.database.get<{ payload: string }>(
      "SELECT payload FROM attachments WHERE id=?",
      id,
    );
    return row ? JSON.parse(row.payload) : null;
  }
  async attachments(ids?: string[]): Promise<Attachment[]> {
    if (ids) {
      const values = await Promise.all(ids.map((id) => this.attachment(id)));
      return values.filter((v): v is Attachment => v !== null);
    }
    return (
      await this.database.all<{ payload: string }>(
        "SELECT payload FROM attachments ORDER BY rowid DESC",
      )
    ).map((r) => JSON.parse(r.payload));
  }
  async saveAttachment(a: Attachment, uploaded = false): Promise<void> {
    validateId(a.id);
    if (
      !/^[a-f0-9]{64}$/.test(a.sha256) ||
      a.size < 0 ||
      a.size > 256 * 1024 * 1024
    )
      throw new Error("附件元数据无效");
    const old = await this.attachment(a.id);
    if (old) {
      if (old.sha256 !== a.sha256 || old.size !== a.size)
        throw new Error("附件ID与内容冲突");
      return;
    }
    await this.database.run(
      "INSERT INTO attachments(id,payload,uploaded) VALUES(?,?,?)",
      a.id,
      JSON.stringify(a),
      Number(uploaded),
    );
  }
  async pendingAttachments(): Promise<Attachment[]> {
    return (
      await this.database.all<{ payload: string }>(
        "SELECT payload FROM attachments WHERE uploaded=0",
      )
    ).map((r) => JSON.parse(r.payload));
  }
  async markAttachment(id: string): Promise<void> {
    await this.database.run("UPDATE attachments SET uploaded=1 WHERE id=?", id);
  }
  async knownChanges(): Promise<Set<string>> {
    return new Set(
      (
        await this.database.all<{ change_id: string }>(
          "SELECT change_id FROM changes",
        )
      ).map((r) => r.change_id),
    );
  }
  async pendingChanges(): Promise<SyncChange[]> {
    return (
      await this.database.all<{ payload: string }>(
        "SELECT payload FROM changes WHERE uploaded=0 ORDER BY rowid",
      )
    ).map((r) => JSON.parse(r.payload));
  }
  async markChange(id: string): Promise<void> {
    await this.database.run(
      "UPDATE changes SET uploaded=1 WHERE change_id=?",
      id,
    );
  }
  async resetDelivery(): Promise<void> {
    await this.database.exec(
      "UPDATE changes SET uploaded=0; UPDATE attachments SET uploaded=0;",
    );
  }
  async pendingCount(attachments = true): Promise<number> {
    return (
      (await this.database.get<{ n: number }>(
        "SELECT COUNT(*) n FROM changes WHERE uploaded=0",
      ))!.n +
      (attachments
        ? (await this.database.get<{ n: number }>(
            "SELECT COUNT(*) n FROM attachments WHERE uploaded=0",
          ))!.n
        : 0)
    );
  }
  async conflicts(): Promise<SyncConflict[]> {
    return (
      await this.database.all<{ payload: string }>(
        "SELECT payload FROM conflicts ORDER BY rowid",
      )
    ).map((r) => JSON.parse(r.payload));
  }
  async ingest(changes: SyncChange[]): Promise<void> {
    await this.database.transaction(async (db) => {
      const ids = new Set<string>();
      for (const change of changes) {
        validateChange(change);
        const existing = await db.get<{ payload: string }>(
          "SELECT payload FROM changes WHERE change_id=?",
          change.changeId,
        );
        if (existing) {
          if (canonical(JSON.parse(existing.payload)) !== canonical(change))
            throw new Error("远端变更ID对应不同内容");
          continue;
        }
        const kind = await db.get<{ payload: string }>(
          "SELECT payload FROM changes WHERE entity_id=? LIMIT 1",
          change.entity.id,
        );
        if (kind && JSON.parse(kind.payload).entity.kind !== change.entity.kind)
          throw new Error("远端实体类型发生冲突");
        await db.run(
          "INSERT INTO changes(change_id,entity_id,payload,uploaded) VALUES(?,?,?,1)",
          change.changeId,
          change.entity.id,
          JSON.stringify(change),
        );
        ids.add(change.entity.id);
      }
      for (const change of changes) {
        for (const id of [
          change.baseChangeId,
          ...(change.resolvedChangeIds ?? []),
        ].filter((id): id is string => Boolean(id))) {
          const raw = await db.get<{ payload: string }>(
            "SELECT payload FROM changes WHERE change_id=?",
            id,
          );
          if (!raw)
            throw new Error("远端历史尚不完整，请等待其他设备上传后重试");
          const parent: SyncChange = JSON.parse(raw.payload);
          if (
            parent.entity.id !== change.entity.id ||
            parent.entity.kind !== change.entity.kind ||
            parent.entity.revision >= change.entity.revision
          )
            throw new Error("远端变更父节点无效");
        }
      }
      for (const id of ids) await this.reconcile(id, db);
    });
  }
  private async reconcile(id: string, db: SqlConnection): Promise<void> {
    const changes = new Map<string, SyncChange>(
      (
        await db.all<{ payload: string }>(
          "SELECT payload FROM changes WHERE entity_id=?",
          id,
        )
      ).map((r) => {
        const c: SyncChange = JSON.parse(r.payload);
        return [c.changeId, c];
      }),
    );
    const heads = new Set(changes.keys());
    for (const c of changes.values())
      for (const parent of [c.baseChangeId, ...(c.resolvedChangeIds ?? [])])
        if (parent) heads.delete(parent);
    const sorted = [...heads].sort();
    if (!sorted.length) throw new Error("远端历史无有效版本");
    const ancestor = (before: string, after: string) => {
      const visited = new Set<string>(),
        stack = [after];
      while (stack.length) {
        const id = stack.pop()!;
        if (id === before) return true;
        if (visited.has(id)) continue;
        visited.add(id);
        const c = changes.get(id);
        if (c)
          stack.push(
            ...[c.baseChangeId, ...(c.resolvedChangeIds ?? [])].filter(
              (p): p is string => Boolean(p),
            ),
          );
      }
      return false;
    };
    const current = await this.get(id, db);
    const selected =
      current?.changeId && heads.has(current.changeId)
        ? current.changeId
        : current?.changeId
          ? (sorted.find((h) => ancestor(current.changeId!, h)) ?? sorted[0])
          : sorted[0];
    const local = changes.get(selected)!.entity;
    await this.write(local, db);
    const old = new Map(
      (
        await db.all<{ remote_change_id: string; payload: string }>(
          "SELECT remote_change_id,payload FROM conflicts WHERE entity_id=?",
          id,
        )
      ).map((r) => [r.remote_change_id, JSON.parse(r.payload) as SyncConflict]),
    );
    await db.run("DELETE FROM conflicts WHERE entity_id=?", id);
    for (const head of sorted) {
      if (head === selected) continue;
      const previous = old.get(head);
      const conflict: SyncConflict = {
        id: previous?.id ?? this.uuid(),
        entityId: id,
        local,
        remote: changes.get(head)!.entity,
        createdAt: previous?.createdAt ?? now(),
      };
      await db.run(
        "INSERT INTO conflicts(id,entity_id,remote_change_id,payload) VALUES(?,?,?,?)",
        conflict.id,
        id,
        head,
        JSON.stringify(conflict),
      );
    }
  }
  async resolve(p: Data): Promise<Entity> {
    return this.database.transaction(async (db) => {
      const raw = await db.get<{ payload: string }>(
        "SELECT payload FROM conflicts WHERE id=?",
        text(p.id, "id"),
      );
      if (!raw) throw new Error("冲突已解决或不存在");
      const conflict: SyncConflict = JSON.parse(raw.payload);
      const local = (await this.get(conflict.entityId, db))!;
      this.expected(p, local);
      if (p.expectedChangeId !== undefined && p.expectedChangeId !== local.changeId)
        throw new Error("此内容刚在本机更新。请保留需要的文字，重新打开比较后再处理。");
      if (!["local", "remote"].includes(p.choice))
        throw new Error("请选择local或remote");
      const chosen = p.choice === "local" ? local : conflict.remote;
      const data = validateData(local.kind, p.data ?? chosen.data);
      const deletedAt = p.data ? undefined : (chosen.deletedAt ?? undefined);
      if (!deletedAt) await this.references(local.kind, data, db, chosen);
      const entity = await this.change(
        local.kind,
        local.id,
        data,
        local,
        db,
        deletedAt,
        [conflict.remote.changeId!],
        Math.max(local.revision, conflict.remote.revision) + 1,
      );
      await this.reconcile(local.id, db);
      return entity;
    });
  }
  async stored<T>(table: "providers" | "tasks", db: SqlConnection = this.database): Promise<T[]> {
    return (
      await db.all<{ payload: string }>(
        `SELECT payload FROM ${table} ORDER BY rowid DESC`,
      )
    ).map((r) => JSON.parse(r.payload));
  }
  async createRecordingWithTask(id: string, data: Data, task: Task): Promise<Entity> {
    return this.database.transaction(async db => {
      const record = await this.mutate("entity.put", { kind: "record", id, data, expectedRevision: 0 }, db);
      await this.saveStored("tasks", task, db);
      return record;
    });
  }
  async saveStored<T extends { id: string }>(
    table: "providers" | "tasks",
    value: T,
    db: SqlConnection = this.database,
  ): Promise<void> {
    validateId(value.id);
    await db.run(
      `INSERT INTO ${table}(id,payload) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload`,
      value.id,
      JSON.stringify(value),
    );
  }
  async deleteProvider(id: string): Promise<void> {
    validateId(id);
    await this.database.run("DELETE FROM providers WHERE id=?", id);
  }
  async recoverTasks(): Promise<void> {
    for (const task of await this.stored<Task>("tasks"))
      if (task.status === "queued" || task.status === "running")
        await this.saveStored("tasks", {
          ...task,
          status: "failed",
          error: "应用在任务完成前退出，原始记录和附件已保存，可重试。",
          updatedAt: now(),
        });
  }
}
export function canonical(value: any): string {
  return JSON.stringify(normalize(value));
}
function normalize(value: any): any {
  return Array.isArray(value)
    ? value.map(normalize)
    : value && typeof value === "object"
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, normalize(value[key])]),
        )
      : value;
}
export function validateChange(c: SyncChange): void {
  if (
    c.schemaVersion !== 1 ||
    c.changeId !== c.entity?.changeId ||
    c.deviceId !== c.entity?.deviceId ||
    !Number.isSafeInteger(c.entity.revision) ||
    c.entity.revision < 1
  )
    throw new Error("远端变更标识或版本无效");
  validateId(c.changeId);
  validateId(c.deviceId);
  validateId(c.entity.id);
  validateData(c.entity.kind, c.entity.data);
  if (
    !Number.isFinite(Date.parse(c.entity.updatedAt)) ||
    (c.entity.deletedAt && !Number.isFinite(Date.parse(c.entity.deletedAt)))
  )
    throw new Error("远端时间无效");
  if (!c.baseChangeId && c.entity.revision !== 1)
    throw new Error("初始变更版本必须为1");
  if ((c.resolvedChangeIds?.length ?? 0) > 512)
    throw new Error("冲突父节点过多");
  for (const id of [c.baseChangeId, ...(c.resolvedChangeIds ?? [])])
    if (id) {
      validateId(id);
      if (id === c.changeId) throw new Error("变更不能引用自身");
    }
}
