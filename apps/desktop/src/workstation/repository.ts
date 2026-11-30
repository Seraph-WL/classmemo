import {
  MARK_COLLECTION, homeworkEntityId, attachmentIdFromUrl, safeCharacterImage, entitiesToWorkbench, sanitizeWorkbenchState, stableJson, workbenchToEntities, workbenchRawId,
  type DesktopBridge, type Entity, type EntityKind, type PaperData, type ListResult, type WorkbenchEntity, type WorkbenchState,
} from '@classmemo/shared';

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
type Operation = { method: 'entity.put' | 'entity.delete' | 'entity.restore'; params: Record<string, unknown> };
// References must exist before their dependants are validated inside the transaction.
const saveOrder: Record<string, number> = { class: 0, student: 1, question: 2, paper: 3, event: 4, lesson: 5, assessment: 6, score: 7, attendance: 8, todo: 9, workstation: 10 };

/** One repository owns one accepted UI snapshot and never silently rebases local edits. */
export class WorkstationRepository {
  private queue: Promise<unknown> = Promise.resolve();
  private entities = new Map<string, Entity>();
  private projection = new Map<string, WorkbenchEntity>();
  private snapshot?: WorkbenchState;
  private importedImages = new Map<string, Promise<string>>();

  constructor(private readonly bridge: DesktopBridge) {}

  entityId(kind: EntityKind, rawId?: string): string | undefined {
    if (!rawId) return undefined;
    const direct = this.entities.get(rawId);
    if (direct?.kind === kind && !direct.deletedAt && workbenchRawId(direct) === rawId) return rawId;
    for (const row of this.entities.values()) {
      if (!row.deletedAt && row.kind === kind && workbenchRawId(row) === rawId) return row.id;
    }
    return rawId;
  }

  rawKey(kind: EntityKind, id: string) {
    const row = this.entities.get(id);
    return row?.kind === kind ? workbenchRawId(row) : undefined;
  }

  confirmedWrongQuestions() {
    const rows = [];
    for (const score of this.entities.values()) {
      if (score.kind !== 'score' || score.deletedAt || score.data.reviewed === false || !Array.isArray(score.data.wrongQuestionIds) || !score.data.wrongQuestionIds.length) continue;
      const exam = this.entities.get(String(score.data.assessmentId));
      const student = this.entities.get(String(score.data.studentId));
      const paper = this.entities.get(String(exam?.data.paperId));
      if (!exam || exam.deletedAt || !student || student.deletedAt || !paper || paper.deletedAt) continue;
      const cid = String(score.data.classId || exam.data.classId || '');
      const items = (paper.data as unknown as PaperData).items;
      for (const [index, item] of items.entries()) {
        if (!score.data.wrongQuestionIds.includes(item.questionId)) continue;
        rows.push({ examId: exam.id, studentId: student.id, classId: cid, sid: workbenchRawId(student),
          pid: workbenchRawId(paper), cid: this.rawKey('class', cid), index, date: String(exam.data.date || ''),
          student: String(student.data.name), title: String(paper.data.title), stem: item.question?.stem || '' });
      }
    }
    return rows.sort((a, b) => b.date.localeCompare(a.date));
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(work);
    // A failure remains visible to the caller but does not poison the retry queue.
    this.queue = result.catch(() => undefined);
    return result;
  }

  load(defaultState: WorkbenchState, shouldApply?: () => boolean): Promise<WorkbenchState> {
    const defaults = clone(defaultState);
    return this.serial(async () => {
      const rows: Entity[] = [];
      let offset = 0;
      while (true) {
        const page = await this.bridge.request<ListResult>('entity.list', { limit: 500, offset, includeDeleted: true });
        rows.push(...page.items);
        offset += page.items.length;
        if (offset >= page.total) break;
        if (!page.items.length) throw new Error('载入工作台分页数据失败，请重试。');
      }
      if (new Set(rows.map(e => e.id)).size !== rows.length) throw new Error('载入期间数据发生变化，请重新载入。');
      const state = entitiesToWorkbench(defaults, rows);
      const projection = await workbenchToEntities(state, state, rows);
      const display = clone(state);
      for (const [key, value] of Object.entries(display.qimg || {})) {
        const id = attachmentIdFromUrl(value);
        if (id) display.qimg[key] = this.bridge.attachmentUrl(id);
      }
      await this.readCharacterImages(display, true);
      // The caller may have started typing while the refresh was in flight.
      if (!shouldApply || shouldApply()) {
        this.entities = new Map(rows.map(row => [row.id, row]));
        this.projection = projection;
        this.snapshot = state;
      }
      return display;
    });
  }

  save(state: WorkbenchState): Promise<void> {
    // Capture before scheduling or importing: upstream mutates S synchronously.
    const captured = sanitizeWorkbenchState(clone(state));
    return this.serial(async () => {
      if (!this.snapshot) throw new Error('请先载入工作台，再保存更改。');
      const prepared = await this.prepareImages(captured);
      const desired = await workbenchToEntities(prepared, this.snapshot, [...this.entities.values()]);
      const writes: Operation[] = [];
      const deletions: Operation[] = [];
      const sorted = [...desired.values()].sort((a, b) => (saveOrder[a.kind] ?? 20) - (saveOrder[b.kind] ?? 20));
      for (const draft of sorted) {
        const previous = this.projection.get(draft.id);
        if (previous && stableJson(previous.data) === stableJson(draft.data) && previous.kind === draft.kind) continue;
        const original = this.entities.get(draft.id);
        let expectedRevision = original?.revision || 0;
        if (original?.deletedAt) {
          writes.push({ method: 'entity.restore', params: { id: draft.id, expectedRevision } });
          expectedRevision++;
        }
        writes.push({ method: 'entity.put', params: { ...draft, expectedRevision } });
      }
      for (const [id] of this.projection) {
        const original = this.entities.get(id);
        if (!desired.has(id) && original && !original.deletedAt) deletions.push({ method: 'entity.delete', params: { id, expectedRevision: original.revision } });
      }
      const operations = [...writes, ...deletions];
      if (operations.length) {
        const dependencies = new Set<string>();
        for (const op of writes) {
          const data = op.params.data as Record<string, any> | undefined;
          if (data?.collection !== MARK_COLLECTION) continue;
          const { aid } = data.value;
          dependencies.add(await homeworkEntityId(aid));
          if (data.classId) dependencies.add(data.classId);
          if (data.studentId) dependencies.add(data.studentId);
          dependencies.add(String(op.params.id));
        }
        // Validate the roster and assignment in the same transaction as the edits.
        const preconditions = Array.from(dependencies, id => ({id, changeId: this.entities.get(id)?.changeId}));
        const { results } = await this.bridge.request<{ results: Entity[] }>('entity.batch', { operations, ...(preconditions.length ? {preconditions} : {}) });
        // No snapshot, revision, or deletion bookkeeping changes before atomic success.
        for (const entity of results) this.entities.set(entity.id, clone(entity));
      }
      this.projection = desired;
      this.snapshot = prepared;
    });
  }

  private async prepareImages(state: WorkbenchState): Promise<WorkbenchState> {
    for (const [key, value] of Object.entries(state.qimg || {})) {
      if (typeof value !== 'string') throw new Error('图片数据格式不正确。');
      if (attachmentIdFromUrl(value)) continue;
      if (!/^data:image\//i.test(value)) throw new Error('工作台图片必须是受管理附件或图片数据。');
      state.qimg[key] = await this.storeImage(value, `workbench-${key}`);
    }
    for (const character of characterRows(state)) {
      for (const side of characterImageFields) {
        const value = character[side];
        if (!value || attachmentIdFromUrl(value)) continue;
        if (!safeCharacterImage(value)) throw Error('角色图片无效，请在角色库中重新导入。');
        character[side] = await this.storeImage(value, 'classmemo-character-' + side);
      }
    }
    return state;
  }

  private storeImage(value: string, label: string) {
    let pending = this.importedImages.get(value);
    if (!pending) {
      pending = this.bridge.importImage(value, label).then(attachment => {
        if (!/^[A-Za-z0-9_-]{1,128}$/.test(attachment.id)) throw new Error('导入的图片标识无效。');
        return `classmemo://attachment/${attachment.id}`;
      });
      this.importedImages.set(value, pending);
      pending.catch(() => { if (this.importedImages.get(value) === pending) this.importedImages.delete(value); });
    }
    return pending;
  }

  private async readCharacterImages(state: WorkbenchState, allowMissing: boolean) {
    const pictures = new Map<string, Promise<string>>();
    for (const character of characterRows(state)) {
      for (const side of characterImageFields) {
        const id = attachmentIdFromUrl(character[side]);
        if (!id) continue;
        let read = pictures.get(id);
        if (!read) {
          read = this.bridge.readAttachmentDataUrl(id).then(url => {
            if (!safeCharacterImage(url)) throw Error('角色图片无效，请重新导入。');
            this.importedImages.set(url, Promise.resolve(`classmemo://attachment/${id}`));
            return url;
          });
          pictures.set(id, read);
        }
        // A second device can receive a role before its bitmap. Keep the reference
        // intact until the attachment arrives; its vector prototype is usable now.
        try { character[side] = await read; }
        catch (error) { if (!allowMissing) throw error; }
      }
    }
  }

  async exportState(state: WorkbenchState): Promise<WorkbenchState> {
    const portable = sanitizeWorkbenchState(clone(state));
    const images = new Map<string, Promise<string>>();
    for (const [key, value] of Object.entries(portable.qimg || {})) {
      const id = attachmentIdFromUrl(value);
      if (id) {
        let pending = images.get(id);
        if (!pending) { pending = this.bridge.readAttachmentDataUrl(id); images.set(id, pending); }
        portable.qimg[key] = await pending;
      } else if (typeof value !== 'string' || !/^data:image\//i.test(value)) throw new Error('无法导出非受管理图片。');
    }
    await this.readCharacterImages(portable, false);
    return portable;
  }
}

const characterImageFields = ['frontImage', 'backImage'] as const;
function characterRows(state: WorkbenchState): Record<string, string>[] {
  const library = state.settings?.characterLibrary;
  return Array.isArray(library) ? library.filter(row => row && typeof row === 'object') : [];
}
