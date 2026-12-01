import { useState } from "react";
import { Upload } from "lucide-react";
import type { Entity, RecordData, RecordingImportContext, RecordingImportResult, RecordingImportRow } from "@classmemo/shared";
import { bridge, errorMessage, request } from "../api";
import { useApp } from "../app-context";
import { Button, Dialog, Field, InlineError } from "./ui";

type SavedRecording = Extract<RecordingImportRow, { state: "saved" }>;

function summary(rows: RecordingImportRow[]) {
  const counts = (state: RecordingImportRow["state"]) => rows.filter(row => row.state === state).length;
  return ([
    [counts("saved"), "段已保存"], [counts("existing"), "段已保存过"],
    [counts("trashed"), "段已在回收站"], [counts("failed"), "段未导入"],
  ] as const).filter(([count]) => count).map(([count, text]) => count + " " + text).join("，");
}

export function RecorderImport({ getContext, onOpen }: {
  getContext: () => Promise<RecordingImportContext>;
  onOpen: (record: Entity<RecordData>) => void;
}) {
  const app = useApp();
  const [batch, setBatch] = useState<RecordingImportResult>();
  const [remaining, setRemaining] = useState<SavedRecording[]>([]);
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [providerId, setProviderId] = useState("");
  const services = app.providers.filter(p => p.enabled && p.capabilities.includes("asr"));
  const activeService = services.find(p => p.id === providerId) || services.find(p => p.defaults?.includes("asr")) || services[0];
  const hasAsr = !!activeService;
  const serviceLabel = (p: typeof activeService) => p.name + (p.location === "local" ? " · 本地" : " · 云端");
  async function pick(retry = false) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const read = bridge().importRecordings;
      if (!read) throw Error("请在桌面应用中导入录音。");
      const result = await read(retry ? {} : await getContext(), retry ? batch?.retryToken : undefined);
      if (!result.rows.length) return;
      const rows = retry ? [...(batch?.rows.filter(row => row.state !== "failed") || []), ...result.rows] : result.rows;
      const saved = result.rows.filter((row): row is SavedRecording => row.state === "saved");
      setBatch({ ...result, rows });
      setRemaining(previous => retry ? [...previous, ...saved] : saved);
      setShow(!!result.retryToken);
      app.refresh();
      app.toast(summary(rows));
    } catch (e) {
      setError(errorMessage(e));
      setShow(true);
    } finally { setBusy(false); }
  }
  async function open(id: string) {
    try {
      const record = await request<Entity<RecordData> | null>("entity.get", { id });
      if (!record || record.deletedAt) throw Error("这条录音已移入回收站。");
      setShow(false);
      onOpen(record);
    } catch (e) { setError(errorMessage(e)); }
  }
  async function transcribe() {
    if (busy || !activeService) return;
    setBusy(true);
    setError("");
    let accepted = 0;
    try {
      for (const row of remaining) {
        await request("audio.import", { recordId:row.recordId, attachmentId:row.attachmentId, providerId:activeService.id });
        accepted++;
      }
      app.toast(accepted + " 段录音已开始转写");
      setShow(false);
    } catch (e) {
      setError("还有 " + (remaining.length - accepted) + " 段尚未开始转写。录音已保存。" + errorMessage(e));
    } finally {
      setRemaining(previous => previous.slice(accepted));
      setBusy(false);
      app.refresh();
    }
  }
  return <>
    <Button icon={Upload} busy={busy} onClick={() => void pick()}>导入录音</Button>
    {batch && (batch.rows.some(row => row.state !== "saved") || (hasAsr && !!remaining.length)) &&
      <Button small disabled={busy} onClick={() => setShow(true)}>{batch.rows.some(row => row.state !== "saved") ? "查看导入结果" : "转写本次录音"}</Button>}
    {show && <Dialog title="录音导入结果" busy={busy} onClose={() => setShow(false)}
      footer={<>
        <Button disabled={busy} onClick={() => setShow(false)}>完成</Button>
        {batch?.retryToken && <Button busy={busy} onClick={() => void pick(true)}>重试未导入的录音</Button>}
        {hasAsr && !!remaining.length && <Button tone="primary" busy={busy} onClick={() => void transcribe()}>转写 {remaining.length} 段录音</Button>}
      </>}>
      {batch && <p>{summary(batch.rows)}</p>}
      {batch?.rows.filter(row => row.state === "failed").map((row,i) =>
        <p key={i} className="field-hint" style={{overflowWrap:"anywhere"}}>{row.name} · {row.error}</p>)}
      {batch?.rows.filter(row => row.state === "existing" || row.state === "trashed").map((row,i) =>
        <div className="row between" key={i}><span style={{overflowWrap:"anywhere"}}>{row.name}</span>
          {row.state === "existing" ? <Button small disabled={busy} onClick={() => void open(row.recordId)}>打开已有记录</Button> : <span className="field-hint">可在设置的回收站中恢复</span>}
        </div>)}
      {batch && activeService && !!remaining.length && (services.length === 1
        ? <p className="field-hint">转写服务 · {serviceLabel(activeService)}</p>
        : <Field label="转写服务"><select value={activeService.id} onChange={e => setProviderId(e.target.value)}>
          {services.map(service => <option key={service.id} value={service.id}>{serviceLabel(service)}</option>)}
        </select></Field>)}
      <InlineError error={error}/>
    </Dialog>}
  </>;
}
