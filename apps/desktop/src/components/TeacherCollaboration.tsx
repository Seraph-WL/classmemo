import { useState } from "react";
import { WORKBENCH_NAMESPACE, type Entity, type TeacherInboxItem, type TeacherOutgoing, type TeacherPreview } from "@classmemo/shared";
import { request } from "../api";
import { useApp } from "../app-context";
import { useResource } from "../hooks";
import { Badge, Button, Dialog, Field, InlineError, Loading, Pagination, Panel, Tabs, TextLink } from "./ui";
import { TeacherConnections } from "./TeacherConnections";
import { clampPage } from "./Pagination";
import { teacherRequest, useTeacherCollaboration, type TeacherCollaborationModel } from "./teacher-collaboration-state";

export function isShareableObservation(data: object) {
  const metadata = (data as { upstream?: { namespace?: string; collection?: string; value?: { source?: string } } }).upstream;
  return metadata?.namespace === WORKBENCH_NAMESPACE && metadata.collection === "records" && metadata.value?.source === "classmemo-praise";
}

export function incomingStatus(item: TeacherInboxItem) {
  if (item.status === "withdrawn") return "已作废";
  if (item.status === "replied") return "已反馈";
  if (item.status === "followup") return "已建待办";
  return item.followUp ? "待跟进" : "仅供了解";
}

export function InboxDetail({ item, className, model, onClose }: {
  item: TeacherInboxItem; className?: string; model: TeacherCollaborationModel; onClose: () => void;
}) {
  const app = useApp();
  const [date, setDate] = useState("");
  const [reply, setReply] = useState("");
  const receipt = <Button small disabled={model.busy} onClick={() => void model.run({ op: "exportPackage", kind: "receipt", id: item.id })}>导出回执</Button>;
  if (item.status === "withdrawn") return <Dialog title="已作废的课堂观察" nested onClose={onClose}>
    <p>{item.teacherName}已将这条{item.subject}观察标记作废。</p>
    <InlineError error={model.error} />{receipt}
    <p className="field-hint">{[className, item.studentName, item.date].filter(Boolean).join(" · ")}</p>
  </Dialog>;
  const replyDone = item.status === "replied";
  return <Dialog title={item.studentName + "的课堂观察"} subtitle={[className, "学号 " + item.studentNo, item.subject, item.date].filter(Boolean).join(" · ")} nested onClose={onClose} busy={model.busy}>
    <div className="form-stack">
      <div className="collab-summary"><strong>来自 {item.teacherName}</strong><Badge>{incomingStatus(item)}</Badge></div>
      <p className="collab-quote">{item.text}</p>
      {item.followUp && <div><h3 className="collab-label">请帮忙跟进</h3><p className="collab-text">{item.note || "请观察这位学生的后续表现。"}</p></div>}
      <InlineError error={model.error} />
      {item.status === "delivered" && item.followUp && <div className="collab-actions">
        <Field label="待办提醒日期（选填）"><input type="date" value={date} onChange={e => setDate(e.target.value)} /></Field>
        <Button onClick={async () => {
          if (await model.run({ op: "todo", classId: item.classId, itemId: item.id, ...(date && { dueDate: date }) })) app.refresh();
        }}>转为待办</Button>
      </div>}
      {item.status === "followup" && <p className="field-hint">已加入「待办与跟进」{item.dueDate ? " · 提醒日期 " + item.dueDate : ""}。提交反馈后将完成关联待办。</p>}
      {replyDone ? <div><h3 className="collab-label">班主任反馈</h3><p className="collab-text">{item.reply}</p></div> : <>
        <Field label="回复任课老师"><textarea rows={3} maxLength={2000} value={reply} onChange={e => setReply(e.target.value)} placeholder="写下后续观察或处理情况" /></Field>
        <div className="collab-actions"><Button tone="primary" disabled={!reply.trim()} onClick={async () => {
          if (await model.run({ op: "reply", classId: item.classId, itemId: item.id, text: reply.trim() })) { setReply(""); app.refresh(); }
        }}>提交反馈</Button></div>
      </>}
      <div className="collab-actions">
        {receipt}
        <span className="field-hint">不在同一网络时，请把最新回执交给任课老师导入。回执包含处理状态和已提交的反馈。</span>
      </div>
    </div>
  </Dialog>;
}

type InboxTab = "open" | "information" | "completed" | "sent";
const emptyLabels: Record<InboxTab, string> = { open: "目前没有待跟进的协作观察。", information: "还没有仅供了解的观察。", completed: "还没有已处理的观察。", sent: "还没有从此设备分享的观察。" };
export const outgoingStatus: Record<TeacherOutgoing["status"], string> = {
  queued: "待发送", cancelling: "待确认撤回", delivered: "已送达", followup: "已建待办", replied: "已反馈", cancelled: "已撤回", paused: "待确认", withdrawing: "待确认作废", withdrawn: "已作废",
};

export function deliveryLabel(row: TeacherOutgoing) {
  return row.status === "queued" && row.packageSaved ? "已导出，待回执" : outgoingStatus[row.status];
}

const needsPackage = (row: TeacherOutgoing) => row.status === "queued" && !row.packageSaved;
function FileSteps({ state, showSent }: { state: NonNullable<TeacherCollaborationModel["state"]>; showSent: () => void }) {
  const pending = state.outbox.filter(needsPackage).length;
  const waiting = state.outbox.filter(item => item.status === "queued" && item.packageSaved).length;
  const joining = state.memberships.some(item => item.status === "joining");
  const invited = state.members.some(item => item.state === "invited");
  const connected = state.memberships.some(item => item.status === "active") || state.members.some(item => item.state === "active");
  const step = pending || waiting ? 3 : joining || invited ? 2 : connected ? 3 : 1;
  const hint = step === 1 ? "在「管理连接」里发起或使用邀请。只用文件传递时，勾选「仅通过文件协作」。"
    : step === 2 ? joining ? "在「我的连接」中导出绑定申请，交给班主任导入，再导入对方返回的回执。"
      : "请任课老师使用邀请码。收到绑定申请后导入文件，再把回执私下交给对方。"
    : "私下传递 .cmteacher 文件。收到观察后请导入，并将回执交给发送方。";
  return <section className="collab-guide" aria-label="离线协作包">
    <div className="collab-summary">
      <strong>离线协作包</strong>
      {pending || waiting ? <TextLink onClick={showSent}>{[pending && pending + " 条观察待打包",waiting && waiting + " 条待回执"].filter(Boolean).join(" · ")}</TextLink> : null}
    </div>
    <ol>{["发起邀请","交换确认文件","收发协作包"].map((label,i) =>
      <li key={label} aria-current={step === i + 1 ? "step" : undefined}><span>{i + 1}</span>{label}</li>
    )}</ol>
    <p className="field-hint">{hint}</p>
  </section>;
}

export function CollaborationInbox({ studentId, allClasses = false, collapsible = false }: {
  studentId?: string; allClasses?: boolean; collapsible?: boolean;
}) {
  const [expanded, setExpanded] = useState(!collapsible);
  const model = useTeacherCollaboration();
  const app = useApp();
  const [tab, setTab] = useState<InboxTab>("open");
  const [page, setPage] = useState(0);
  const [connections, setConnections] = useState(false);
  const [selected, setSelected] = useState("");
  const [source, setSource] = useState("");
  const classId = allClasses || studentId ? "" : app.selectedClassId;
  const items = model.state?.items.filter(i => (!studentId || i.studentId === studentId) && (!classId || i.classId === classId)) || [];
  const membership = (id: string) => model.state?.memberships.find(m => m.id === id);
  const classLabel = (id?: string) => {
    const name = app.classes.find(c => c.id === id)?.data.name;
    return name ? name + " · " : "";
  };
  const sent = model.state?.outbox.filter(i => (!studentId || i.studentId === studentId) && (!classId || membership(i.membershipId)?.localClassId === classId)) || [];
  sent.sort((a,b) => Number(needsPackage(b)) - Number(needsPackage(a)) ||
    Number(b.status === "queued") - Number(a.status === "queued"));
  const active = items.filter(i => i.status !== "replied" && i.status !== "withdrawn");
  const open = active.filter(i => i.followUp);
  const information = active.filter(i => !i.followUp);
  const display = tab === "open" ? open : tab === "completed" ? items.filter(i => i.status === "replied" || i.status === "withdrawn") : information;
  const item = items.find(i => i.id === selected);
  const count = tab === "sent" ? sent.length : display.length;
  const start = clampPage(page, count, 6) * 6;
  return <Panel title={studentId ? "教师协作记录" : "教师协作收件箱"} action={!studentId && <TextLink onClick={() => setConnections(true)}>管理连接</TextLink>}>
    <div className="panel-body collab-inbox">
      <div className="collab-summary">
        {collapsible && model.state && <FileSteps state={model.state} showSent={() => {
          setExpanded(true); setTab("sent"); setPage(0);
        }}/>}
        {expanded && <Tabs label="协作观察分类" value={tab} options={[{ id: "open", label: "待跟进", count: open.length }, { id: "information", label: "仅供了解", count: information.length || undefined }, { id: "completed", label: "已处理" }, { id: "sent", label: "已发送" }]} onChange={v => { setTab(v); setPage(0); }} />}
        <div className="collab-actions">
          {collapsible && <Button small aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? "收起收件箱" : "查看收件箱"}
          </Button>}
          {!studentId && <Button small disabled={model.busy} onClick={() => void model.run({ op: "importPackage" })}>导入协作包</Button>}
          {expanded && <Button small tone="ghost" busy={model.busy} onClick={() => void model.run({ op: "sync" })}>刷新</Button>}
        </div>
      </div>
      <InlineError error={model.error} />
      {!expanded ? null : !model.state ? !model.error && <Loading /> : !count ? <p className="subtle">{emptyLabels[tab]}</p> :
        tab === "sent" ? sent.slice(start, start + 6).map(i => <button key={i.id} className="collab-message" onClick={() => setSource(i.eventId)}>
          <span><strong>{[i.studentName, membership(i.membershipId)?.subject || "课堂观察"].filter(Boolean).join(" · ")}</strong><small>{allClasses && classLabel(membership(i.membershipId)?.localClassId)}发给 {membership(i.membershipId)?.homeroomName || "原班主任"} · {i.date}</small></span><Badge>{deliveryLabel(i)}</Badge>
        </button>) : display.slice(start, start + 6).map(i => <button key={i.id} className="collab-message" onClick={() => setSelected(i.id)}>
          <span><strong>{i.studentName} · {i.status === "withdrawn" ? "已作废的课堂观察" : i.text}</strong><small>{allClasses && classLabel(i.classId)}{i.teacherName} · {i.subject} · {i.date}</small></span><Badge>{incomingStatus(i)}</Badge>
        </button>)}
      {expanded && (count > 6 || page > 0) && <Pagination page={page} unit="条" total={count} pageSize={6} onChange={setPage} />}
    </div>
    {connections && <TeacherConnections model={model} onClose={() => setConnections(false)} />}
    {item && <InboxDetail key={item.id} item={item} className={app.classes.find(c => c.id === item.classId)?.data.name} model={model} onClose={() => setSelected("")} />}
    {source && <ShareObservationDialog sourceId={source} onClose={() => { setSource(""); void model.run({ op: "state" }, true); }} nested />}
  </Panel>;
}

function ObservationComposer({ sourceId, membershipId, model }: {
  sourceId: string; membershipId: string; model: TeacherCollaborationModel;
}) {
  const [followUp, setFollowUp] = useState(false);
  const [note, setNote] = useState("");
  const result = useResource<TeacherPreview>("teacher-preview:" + membershipId + ":" + sourceId, async () => {
    const { preview } = await teacherRequest({ op: "preview", eventId: sourceId, membershipId });
    if (!preview || preview.eventId !== sourceId || preview.membershipId !== membershipId) throw Error("无法核对分享内容，请重试。");
    return preview;
  }, { refreshOnWorkspaceChange: false });
  const preview = result.data;
  if (result.loading) return <Loading label="正在读取将要分享的观察…" />;
  if (result.error || !preview) return <InlineError error={result.error || "无法载入预览。"} retry={result.reload} />;
  return <>
    <div className="collab-receipt">
      <h3 className="collab-label">收件人将看到</h3>
      <strong>{preview.studentName} · 学号 {preview.studentNo}</strong>
      <p className="field-hint">{preview.className} · {preview.subject} · {preview.date} · 任课老师 {preview.teacherName}</p>
      <p className="collab-quote">{preview.text}</p>
      <p className="field-hint">分享所示学生姓名、学号、课堂日期和具体表现。选择跟进后，班主任还会收到你填写的跟进说明。</p>
    </div>
    <Field label="分享目的"><select value={followUp ? "follow" : "info"} onChange={e => setFollowUp(e.target.value === "follow")}>
      <option value="info">仅供了解</option><option value="follow">请帮忙跟进</option>
    </select></Field>
    {followUp && <Field label="希望班主任跟进什么（选填）"><textarea rows={2} maxLength={2000} value={note} onChange={e => setNote(e.target.value)} /></Field>}
    {model.state?.memberships.find(m => m.id === membershipId)?.offline &&
      <p className="field-hint">文件协作需要手动传递。确认后请导出观察包，交给班主任导入。</p>}
    <div className="collab-actions"><Button tone="primary" onClick={async () => {
      if (!await model.run({ op: "send", token: preview.token, followUp, note: followUp ? note.trim() : "" })) result.reload();
    }}>确认发送给 {preview.homeroomName}</Button></div>
  </>;
}

export function ShareObservationDialog({ sourceId, onClose, nested }: { sourceId: string; onClose: () => void; nested?: boolean }) {
  const model = useTeacherCollaboration();
  const app = useApp();
  const source = useResource<Entity | null>("share-observation:" + sourceId, () => request("entity.get", { id: sourceId }));
  const classId = typeof source.data?.data.classId === "string" ? source.data.data.classId : undefined;
  const [recipient, setRecipient] = useState("");
  const [connections, setConnections] = useState(false);
  const sent = model.state?.outbox.filter(i => i.eventId === sourceId) || [];
  const members = model.state?.memberships.filter(m => m.localClassId === classId && m.status === "active") || [];
  const selected = recipient || (members.length === 1 ? members[0].id : "");
  const chosen = members.some(m => m.id === selected);
  const alreadyShared = sent.some(i => i.membershipId === selected && i.status !== "cancelled" && i.status !== "paused");
  return <Dialog title="分享给班主任" onClose={onClose} nested={nested} busy={model.busy}>
    <div className="form-stack">
      <InlineError error={source.error || model.error} />
      {sent.map(row => <div key={row.id} className="collab-receipt">
        <div className="collab-summary"><strong>发给 {model.state?.memberships.find(m => m.id === row.membershipId)?.homeroomName || "原班主任"}</strong><Badge>{deliveryLabel(row)}</Badge></div>
        {row.status !== "withdrawn" && row.status !== "withdrawing" && <>
        {row.studentName && <p className="field-hint">{row.studentName} · {row.date} · {row.followUp ? "请帮忙跟进" : "仅供了解"}</p>}
        {row.text && <p className="collab-quote">{row.text}</p>}
        {row.note && <p className="collab-text">跟进请求：{row.note}</p>}
        {row.reply && <div><h3 className="collab-label">班主任反馈</h3><p className="collab-text">{row.reply}</p></div>}
        </>}
        {row.reason && <p className="field-hint">{row.reason}</p>}
        {["queued", "cancelling", "withdrawing"].includes(row.status) && <div className="collab-actions">
          <Button small disabled={model.busy} onClick={() => void model.run({ op: "exportPackage", kind: "action", id: row.id })}>
            {row.status === "queued" ? "导出观察包" : row.status === "cancelling" ? "导出撤销包" : "导出作废包"}
          </Button>
          <p className="field-hint">请把文件私下交给班主任导入，再导入对方返回的回执。仅保存文件不会更新送达状态。</p>
        </div>}
        {(row.status === "queued" || row.status === "paused") && <Button small onClick={() => void model.run({ op: "cancel", id: row.id })}>撤销待发送</Button>}
        {["delivered", "followup", "replied"].includes(row.status) && <Button small onClick={async () => {
          if (await app.confirm({ title: "将已送达的观察标记作废？", message: "班主任可能已阅读或导出这条观察。标记作废后，接收端将隐藏正文并停止跟进，你的原课堂表现记录仍会保留。", confirmLabel: "标记作废", danger: true }))
            await model.run({ op: "withdraw", id: row.id });
        }}>标记作废</Button>}
      </div>)}
      {!source.data && source.loading || !model.state && !model.error ? <Loading /> :
        !source.data || !isShareableObservation(source.data.data) ? <p className="subtle">原课堂表现记录已不可用。</p> :
        !members.length ? <div><p className="subtle">这个教学班还没有可用的班主任连接。</p><Button onClick={() => setConnections(true)}>使用班主任邀请</Button></div> : <>
          <Field label="接收这条观察的班主任">
            <select value={selected} onChange={e => setRecipient(e.target.value)}>
              <option value="">选择收件人</option>
              {members.map(m => <option key={m.id} value={m.id}>{m.homeroomName} · {m.className} · {m.subject} · {m.term}</option>)}
            </select>
          </Field>
          {chosen && !alreadyShared && <ObservationComposer key={selected} sourceId={sourceId} membershipId={selected} model={model} />}
        </>}
      {!!sent.length && <div className="collab-actions">
        <Button small onClick={() => void model.run({ op: "sync" })}>刷新送达与反馈</Button>
        <Button small disabled={model.busy} onClick={() => void model.run({ op: "importPackage" })}>导入协作包</Button>
      </div>}
    </div>
    {connections && <TeacherConnections model={model} preferredClassId={classId} onClose={() => setConnections(false)} />}
  </Dialog>;
}
