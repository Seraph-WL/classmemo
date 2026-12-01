import type { Entity, RecordData } from "@classmemo/shared";

export interface QuickNoteDraft { text: string; classId?: string; }
const empty: QuickNoteDraft = { text: "" };

interface Snapshot {
  draft: QuickNoteDraft;
  saving: boolean;
  error: string;
}

/** One on-device composer, shared between the home screen and the record list. */
export class QuickNote {
  private state: Snapshot;
  private listeners = new Set<() => void>();
  private writes: Promise<void> = Promise.resolve();

  constructor(
    initial: QuickNoteDraft | null,
    private readonly persist: (draft: QuickNoteDraft) => Promise<void>,
    private readonly commit: (draft: QuickNoteDraft) => Promise<Entity<RecordData>>,
  ) {
    this.state = { draft: initial ?? empty, saving: false, error: "" };
  }
  snapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  private update(patch: Partial<Snapshot>) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
  edit(text: string, currentClass?: string) {
    const { draft: previous, saving } = this.state;
    if (saving || text === previous.text) return;
    const draft = { text, classId: text ? (previous.text ? previous.classId : currentClass) : undefined };
    this.update({ draft, error: "" });
    this.writes = this.writes.then(async () => {
      // Faster typing can supersede a queued write before it starts.
      if (this.state.draft !== draft) return;
      try {
        await this.persist(draft);
      } catch {
        if (this.state.draft === draft) this.update({ error: "这段文字尚未保存到本机，请点「记下」重试。" });
      }
    });
    return this.writes;
  }
  async save() {
    const { draft, saving } = this.state;
    if (saving || !draft.text.trim()) return;
    this.update({ saving: true, error: "" });
    try {
      await this.writes;
      const saved = await this.commit(draft);
      this.update({ draft: empty, saving: false });
      return saved;
    } catch (error) {
      this.update({ saving: false, error: error instanceof Error ? error.message : String(error) });
    }
  }
}
