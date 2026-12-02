import { useState } from "react";
import { ImagePlus, Upload } from "lucide-react";
import type { Entity, RecordData, RecordingImportContext, RecordingImportResult, RecordingImportRow } from "@classmemo/shared";
import { bridge, errorMessage, request } from "../api";
import { useApp } from "../app-context";
import { Button, Dialog, Field, InlineError } from "./ui";

type SavedRecording = Extract<RecordingImportRow, { state: "saved" }>;

function summary(rows: RecordingImportRow[], unit: string) {
  const counts = (state: RecordingImportRow["state"]) => rows.filter(row => row.state === state).length;
  return ([
    [counts("saved"), unit + "已保存"], [counts("existing"), unit + "已保存过"],
    [counts("trashed"), unit + "已在回收站"], [counts("failed"), unit + "未导入"],
  ] as const).filter(([count]) => count).map(([count, text]) => count + " " + text).join("，");
}

export function RecordFileImport({ kind, getContext, onOpen }: {
  kind: "photo" | "audio";
  getContext: () => Promise<RecordingImportContext>;
  onOpen: (record: Entity<RecordData>) => void;
}) {
  const app = useApp();
  const photo = kind === "photo";
  const label = photo ? "照片" : "录音";
  const unit = photo ? "张" : "段";
  const [batch, setBatch] = useState<RecordingImportResult>();
  const [remaining, setRemaining] = useState<SavedRecording[]>([]);
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [providerId, setProviderId] = useState("");
  const services = app.providers.filter(p => p.enabled && p.capabilities.includes("asr"));
  const activeService = services.find(p => p.id === providerId) || services.find(p => p.defaults?.includes("asr")) || services[0];
  const hasAsr = !photo && !!activeService;
  const serviceLabel = (p: typeof activeService) => p.name + (p.location === "local" ? " · 本地" : " · 云端");
  async function pick(retry = false) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const read = photo ? bridge().importPhotos : bridge().importRecordings;
      if (!read) throw Error("请在桌面应用中导入" + label + "。");
      const result = await read(retry ? {} : await getContext(), retry ? batch?.retryToken : undefined);
      if (!result.rows.length) return;
      const rows = retry ? [...(batch?.rows.filter(row => row.state !== "failed") || []), ...result.rows] : result.rows;
      const saved = result.rows.filter((row): row is SavedRecording => row.state === "saved");
      setBatch({ ...result, rows });
      if (!photo) setRemaining(previous => retry ? [...previous, ...saved] : saved);
      setShow(!!result.retryToken);
      app.refresh();
      app.toast(summary(rows, unit));
    } catch (e) {
      setError(errorMessage(e));
      setShow(true);
    } finally { setBusy(false); }
  }
  async function open(id: string) {
    try {
      const record = await request<Entity<RecordData> | null>("entity.get", { id });
      if (!record || record.deletedAt) throw Error("这条记录已移入回收站。");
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
    <Button icon={photo ? ImagePlus : Upload} busy={busy} onClick={() => void pick()}
      title={photo ? "可多选已复制到电脑的照片。iPhone 的 HEIC 可在「预览」中导出为 JPEG。" : undefined}>导入{label}</Button>
    {batch && (batch.rows.some(row => row.state !== "saved") || (hasAsr && !!remaining.length)) &&
      <Button small disabled={busy} onClick={() => setShow(true)}>{batch.rows.some(row => row.state !== "saved") ? ("查看" + label + "导入结果") : "转写本次录音"}</Button>}
    {show && <Dialog title={label + "导入结果"} busy={busy} onClose={() => setShow(false)}
      footer={<>
        <Button disabled={busy} onClick={() => setShow(false)}>完成</Button>
        {batch?.retryToken && <Button busy={busy} onClick={() => void pick(true)}>重试未导入的{label}</Button>}
        {hasAsr && !!remaining.length && <Button tone="primary" busy={busy} onClick={() => void transcribe()}>转写 {remaining.length} 段录音</Button>}
      </>}>
      {batch && <p>{summary(batch.rows, unit)}</p>}
      {batch?.rows.filter(row => row.state === "failed").map((row,i) =>
        <p key={i} className="field-hint" style={{overflowWrap:"anywhere"}}>{row.name} · {row.error}</p>)}
      {batch?.rows.filter(row => row.state === "existing" || row.state === "trashed").map((row,i) =>
        <div className="row between" key={i}><span style={{overflowWrap:"anywhere"}}>{row.name}</span>
          {row.state === "existing" ? <Button small disabled={busy} onClick={() => void open(row.recordId)}>打开已有记录</Button> : <span className="field-hint">可在设置的回收站中恢复</span>}
        </div>)}
      {hasAsr && batch && activeService && !!remaining.length && (services.length === 1
        ? <p className="field-hint">转写服务 · {serviceLabel(activeService)}</p>
        : <Field label="转写服务"><select value={activeService.id} onChange={e => setProviderId(e.target.value)}>
          {services.map(service => <option key={service.id} value={service.id}>{serviceLabel(service)}</option>)}
        </select></Field>)}
      <InlineError error={error}/>
    </Dialog>}
  </>;
}
