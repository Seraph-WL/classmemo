import { useRef, useState } from "react";
import { hotwordCollection, hotwordEntityId, readHotwordGroups, splitHotwords, workspaceHotwords, type Entity, type HotwordGroup } from "@classmemo/shared";
import { request, errorMessage } from "../api";
import { useApp } from "../app-context";
import { Button, Field, InlineError } from "../components/ui";
import { useConfirmDiscard, useResource } from "../hooks";

const load = () => request<Entity | null>("entity.get", { id: hotwordEntityId });
type Draft = { original?: HotwordGroup; id: string; name: string; text: string; enabled: boolean };
const draftFor = (g?: HotwordGroup): Draft => ({
  original: g, id: g?.id || crypto.randomUUID(), name: g?.name || "",
  text: g?.words.join("、") || "", enabled: g?.enabled ?? true,
});

export function applyHotwordEdit(groups: HotwordGroup[], id: string, original?: HotwordGroup, next?: HotwordGroup) {
  const current = groups.find(g => g.id === id);
  if (JSON.stringify(current) !== JSON.stringify(original))
    throw Error("这组热词已在另一处修改。请重新载入这一组后再编辑。");
  if (!next) return groups.filter(g => g.id !== id);
  return current ? groups.map(g => g.id === id ? next : g) : [...groups, next];
}

async function storeGroups(change: (groups: HotwordGroup[], stored: boolean) => HotwordGroup[]) {
  // Compare the edited group with its original value on each optimistic retry.
  // Changes to other groups can merge independently.
  for (let attempt = 0; ; attempt++) {
    const row = await load();
    const current = workspaceHotwords(row);
    const value = change(current, !!row && !row.deletedAt);
    if (JSON.stringify(current) === JSON.stringify(value)) return;
    const put = { method: "entity.put" as const, params: {
      id: hotwordEntityId, kind: "workstation", expectedRevision: (row?.revision || 0) + (row?.deletedAt ? 1 : 0),
      data: { namespace: "teacher-workbench-v3", collection: hotwordCollection, key: "groups", value },
    } };
    try {
      if (row?.deletedAt) await request("entity.batch", { operations: [
        { method: "entity.restore", params: { id: row.id, expectedRevision: row.revision } }, put,
      ] });
      else await request(put.method, put.params);
      return;
    } catch (e) {
      if (attempt >= 2 || !/Revision conflict/i.test(String(e))) throw e;
    }
  }
}

export function HotwordSettings() {
  const app = useApp();
  const data = useResource("asr-hotword-groups", async () => workspaceHotwords(await load()));
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [pendingToggle, setPendingToggle] = useState<{group: HotwordGroup; enabled: boolean} | null>(null);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const importFile = useRef<HTMLInputElement>(null);
  const groups = data.data || [];
  const dirty = !!draft && (draft.name !== (draft.original?.name || "") || draft.text !== (draft.original?.words.join("、") || "") || draft.enabled !== (draft.original?.enabled ?? true));
  const mayDiscard = useConfirmDiscard(dirty);
  const run = async (change: (groups: HotwordGroup[], stored: boolean) => HotwordGroup[], done: string) => {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError("");
    try {
      await storeGroups(change);
      setDraft(null); data.reload(); app.refresh(); app.toast(done);
    } catch (e) { setPendingToggle(null); setError(errorMessage(e)); data.reload(); }
    finally { pending.current = false; setBusy(false); }
  };
  const save = () => {
    if (!draft) return;
    const words = splitHotwords(draft.text);
    if (!draft.name.trim() || !words.length) { setError("请填写词组名称和至少一个热词。"); return; }
    const next = { id: draft.id, name: draft.name.trim(), enabled: draft.enabled, words };
    void run(current => applyHotwordEdit(current, next.id, draft.original, next), "热词组已保存");
  };
  const importOld = async (file?: File) => {
    if (!file) return;
    try {
      const imported = readHotwordGroups(JSON.parse(await file.text()).hotword_groups);
      await run((current, stored) => stored
        ? [...current, ...imported.filter(g => !current.some(existing => existing.id === g.id))]
        : imported, "已合并旧版热词组");
    } catch (e) { setError(errorMessage(e)); }
  };
  return (
    <details className="panel padded mt">
      <summary><strong>语音热词</strong>{data.data && <span className="subtle"> · 已启用 {groups.filter(g => g.enabled).length} 组</span>}</summary>
      <p className="field-hint mt-sm">转写时会合并已启用词组和所选班级的学生姓名。豆包、支持提示词的兼容接口，以及本机 FunASR Nano、Zipformer 支持热词。SenseVoice 使用原模型识别。</p>
      <InlineError error={data.error} retry={data.reload} />
      <InlineError error={error} />
      {data.data && <>
        {groups.map(group => (
          <div className="record-card" key={group.id}>
            <div className="grow">
              <label><input type="checkbox" aria-label={`启用${group.name}`} checked={pendingToggle?.group === group ? pendingToggle.enabled : group.enabled} disabled={busy || !!draft}
                onChange={() => {
                  setPendingToggle({group, enabled: !group.enabled});
                  void run(current => applyHotwordEdit(current, group.id, group, {...group, enabled: !group.enabled}), "热词组设置已保存");
                }} /> {group.name}</label>
              <p className="row-subtitle" style={{ overflowWrap: "anywhere" }}>{group.words.join("、")}</p>
            </div>
            <Button small disabled={busy || !!draft} onClick={() => { setError(""); setDraft(draftFor(group)); }}>编辑</Button>
          </div>
        ))}
        {!draft ? <div className="button-group mt-sm">
          <Button small onClick={() => { setError(""); setDraft(draftFor()); }} disabled={busy}>添加词组</Button>
          <Button small onClick={() => importFile.current?.click()} disabled={busy}>导入旧版热词</Button>
          <input hidden type="file" accept=".json,application/json" ref={importFile} onChange={e => { void importOld(e.target.files?.[0]); e.target.value = ""; }} />
        </div> : <fieldset disabled={busy} className="form-grid mt" style={{padding:0,border:0}}>
          <Field label="词组名称"><input value={draft.name} onChange={e => setDraft({...draft, name: e.target.value})} /></Field>
          <label><input type="checkbox" checked={draft.enabled} onChange={e => setDraft({...draft, enabled: e.target.checked})} /> 启用此词组</label>
          <Field label="词语" className="full" hint="可粘贴多个词语，用空格、逗号、顿号或换行分隔。">
            <textarea rows={3} value={draft.text} onChange={e => setDraft({...draft, text: e.target.value})} />
          </Field>
          <div className="button-group full">
            <Button small tone="primary" busy={busy} onClick={save}>保存词组</Button>
            <Button small disabled={busy} onClick={async () => { if (await mayDiscard()) { setDraft(null); setError(""); } }}>取消</Button>
            {draft.original && <Button small tone="danger" disabled={busy} onClick={async () => {
              if (await app.confirm({title:"删除热词组？", message:`「${draft.original!.name}」及其中的词语将从热词库移除。`, confirmLabel:"删除词组", danger:true}))
                await run(current => applyHotwordEdit(current, draft.id, draft.original), "热词组已删除");
            }}>删除词组</Button>}
            {error && draft.original && <Button small onClick={async () => {
              if (!await mayDiscard()) return;
              const latest = groups.find(g => g.id === draft.id);
              setDraft(latest ? draftFor(latest) : null); setError("");
            }}>重新载入此组</Button>}
          </div>
        </fieldset>}
      </>}
    </details>
  );
}
