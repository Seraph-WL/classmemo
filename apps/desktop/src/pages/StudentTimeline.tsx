import { useRef, useState } from "react";
import { BookOpen } from "lucide-react";
import { workbenchRawId, type EventData, type Entity } from "@classmemo/shared";
import { displayDate, request } from "../api";
import { useApp } from "../app-context";
import { useDebounced, useOperation, useResource } from "../hooks";
import { AttachmentView } from "../components/controls";
import { ObservationTagFilter } from "../components/ObservationTags";
import { InboxDetail, incomingStatus, isShareableObservation, deliveryLabel, ShareObservationDialog } from "../components/TeacherCollaboration";
import { useTeacherCollaboration } from "../components/teacher-collaboration-state";
import { Badge, Button, CheckButton, EmptyState, FilteredEmpty, InlineError, Pagination, ResourceBody, TextLink } from "../components/ui";
import { TodoEditor } from "./Todos";
import type { Upstream } from "../workstation/runtime";
import {
  attendanceEntries, collaborationEntries, feedPage, feedWindow, occurrenceOf, pageSize,
  type FeedFilter, type GrowthEntry,
} from "./student-feed";

const filters: Record<FeedFilter, string> = {
  all:"全部", observations:"观察", cooperation:"协作", follow:"跟进", attendance:"考勤",
};
const empty: Record<FeedFilter, string> = {
  all:"还没有成长记录", observations:"还没有课堂观察", cooperation:"还没有收到或发出的协作记录",
  follow:"还没有跟进事项", attendance:"还没有考勤登记",
};

function Attachment({ id, photo }: {id:string; photo:boolean}) {
  const [open, setOpen] = useState(false);
  return <details className="mt-sm" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{photo ? "查看原始照片" : "查看录音或附件"}</summary>
    {open && <AttachmentView id={id}/>}
  </details>;
}

export function StudentTimeline({ studentId, sid, viewSource }: {
  studentId: string; sid?: string; viewSource: (id:string) => void;
}) {
  const app = useApp();
  const op = useOperation();
  const [follow, setFollow] = useState<Entity<EventData>>();
  const workbench = window as unknown as Upstream;
  const [filter, setFilter] = useState<FeedFilter>("all");
  const [page, setPage] = useState(0);
  const [tag, setTag] = useState("");
  const tagInput = useRef<HTMLInputElement>(null);
  const observedTag = useDebounced(tag.trim());
  const observationTag = filter === "observations" && tag ? observedTag : "";
  const [source, setSource] = useState("");
  const [selected, setSelected] = useState("");
  const model = useTeacherCollaboration();
  const detail = model.state?.items.find(i => i.studentId === studentId && i.id === selected);
  const showCollaboration = filter === "all" || filter === "cooperation";
  const extras = showCollaboration ? collaborationEntries(model.state, studentId) : [];
  if (sid && workbench.S && (filter === "all" || filter === "attendance")) {
    extras.push(...attendanceEntries(workbench.S, sid));
  }
  const {start, end} = feedWindow(page, extras.length);
  const rows = useResource(JSON.stringify(["studentTimeline", studentId, filter, observationTag, start, end]), async () => {
    const items: GrowthEntry[] = [];
    if (filter === "attendance" || filter === "cooperation") return {items, start, total:0};
    const query = filter === "observations" ? {kind:"event", ...(observationTag && {filters:{observationTag}})}
      : filter === "follow" ? {kind:"todo"} : {kinds:["record", "event", "todo"]};
    let total = 0;
    do {
      const offset = start + items.length;
      const result = await request<{items:GrowthEntry[]; total:number}>("entity.list", {
        ...query, studentId, limit: Math.min(500, end - offset), offset, orderBy:"studentTimeline",
      });
      total = result.total;
      if (!result.items.length) break;
      items.push(...result.items);
    } while (start + items.length < Math.min(end, total));
    return {items, total, start};
  });
  const data = rows.data && feedPage(page, rows.data, extras);
  const cooperationPending = filter === "cooperation" && !model.state && !model.error;
  function choose(next: FeedFilter, nextTag = "") {
    setTag(nextTag);
    setPage(0);
    setFilter(next);
  }
  return <section className="panel student-feed" aria-label="成长时间线">
    <div className="student-feed-filters">
      <div role="group" aria-label="筛选成长记录">
        {(Object.keys(filters) as FeedFilter[]).map(key =>
          <button type="button" key={key} aria-pressed={filter === key} onClick={() => choose(key)}>{filters[key]}</button>)}
      </div>
      {filter === "cooperation" && <Button small tone="ghost" busy={model.busy}
        onClick={() => void model.run({op:"sync"})}>刷新协作</Button>}
      {filter === "observations" && <ObservationTagFilter inputRef={tagInput} value={tag} onChange={value => choose("observations", value)} />}
    </div>
    {showCollaboration && <InlineError error={model.error} retry={() => void model.run({op:"state"})} />}
    {observationTag && <p className="subtle">标签匹配观察 · {data?.total ?? "—"} 条</p>}
    <ResourceBody resource={{...rows, data, loading:rows.loading || cooperationPending}}>{({items}) =>
      !items.length && observationTag ? (
        <FilteredEmpty focusTarget={tagInput} title="没有匹配标签的观察" resetLabel="清除标签" onReset={() => choose("observations")} />
      ) : !items.length ? (
        <EmptyState compact icon={BookOpen} title={empty[filter]}
          description={filter === "all" ? "和这位学生有关的课堂记录、观察、协作、跟进与考勤都会出现在这里。" : undefined} />
      ) : <div className="timeline">
      {items.map(entry => {
        const occurrence = occurrenceOf(entry);
        const date = displayDate(occurrence, !/^\d{4}-\d{2}-\d{2}$/.test(occurrence));
        if (entry.kind === "attendance") return <div className="timeline-item" key={entry.id}>
          <div className="timeline-meta wrap">
            <Badge>考勤</Badge><strong>{entry.status}</strong><span>{entry.className}</span><span>{date}</span>
          </div>
        </div>;
        if (entry.kind === "incoming" || entry.kind === "outgoing") {
          const received = entry.kind === "incoming";
          const withdrawn = ["withdrawn", "withdrawing", "cancelled"].includes(entry.data.status);
          const status = received ? incomingStatus(entry.data) : deliveryLabel(entry.data);
          return <div className="timeline-item" key={entry.id}>
            <p className="timeline-content">{withdrawn ? "这条协作观察" + status : entry.data.text}</p>
            <div className="timeline-meta wrap">
              <Badge>协作 · {status}</Badge>
              <span>{received ? "来自 " + entry.data.teacherName + " · " + entry.data.subject : "发给 " + entry.recipient}</span>
              <span>{date}</span>
              <TextLink onClick={() => received ? setSelected(entry.data.id) : setSource(entry.data.eventId)}>
                {received && entry.data.status === "delivered" ? "查看并回复" : "查看协作"}
              </TextLink>
            </div>
          </div>;
        }
        if (entry.kind === "todo") return <div className="timeline-item" key={entry.id}>
          <div className="row">
            <CheckButton label={entry.data.done ? "标记未完成" : "完成待办"} checked={entry.data.done} disabled={op.busy}
              onClick={() => void op.run(() => app.toggleTodo(entry))}/>
            <span className="timeline-content" style={{textDecoration:entry.data.done ? "line-through" : undefined}}>{entry.data.content}</span>
          </div>
          <div className="timeline-meta wrap">
            <Badge>{entry.data.done ? "已完成" : "待跟进"}</Badge><span>{date}</span>
            {entry.data.dueAt && <span>截止 {displayDate(entry.data.dueAt)}</span>}
            {entry.data.eventId && <TextLink onClick={() => viewSource(entry.data.eventId!)}>查看关联观察</TextLink>}
          </div>
        </div>;
        if (entry.kind === "record") {
          const photo = entry.data.attachmentKind === "photo";
          return <div className="timeline-item" key={entry.id}>
            <p className="timeline-content">{entry.data.text || entry.data.transcript || entry.data.title || "原始记录"}</p>
            <div className="timeline-meta wrap">
              <Badge>{photo ? "照片" : entry.data.source === "recording" ? "录音" : "课堂记录"}</Badge>
              <span>{date}</span>
              <TextLink onClick={() => viewSource(entry.id)}>查看记录详情</TextLink>
            </div>
            {entry.data.attachmentId && <Attachment id={entry.data.attachmentId} photo={photo}/>}
          </div>;
        }
        const raw = workbenchRawId(entry as unknown as Entity);
        const editable = sid && workbench.S?.records?.some((r: Upstream) => r.id === raw && r.sid === sid);
        const praise = isShareableObservation(entry.data);
        return <div className="timeline-item tl-item" key={entry.id}>
          <p className="timeline-content tl-txt">{entry.data.summary}</p>
          <div className="timeline-meta wrap">
            <Badge>观察</Badge><span>{date}</span>
            {entry.data.tags?.map(tag => <button type="button" className="timeline-tag" key={tag}
              aria-label={`按标签筛选：${tag}`} onClick={() => choose("observations", tag)}>{tag}</button>)}
            {entry.data.recordId && <TextLink onClick={() => viewSource(entry.data.recordId!)}>查看原始记录</TextLink>}
          </div>
          <div className="button-group mt-sm">
            <Button small onClick={() => setFollow(entry)}>添加跟进</Button>
            {praise && <TextLink onClick={() => setSource(entry.id)}>分享给班主任</TextLink>}
            {editable && <>
              <Button small tone="ghost" data-act="cm-edit-observation" data-id={raw} data-sid={sid}
                onClick={event => workbench.UI.act["cm-edit-observation"](event.currentTarget)}>
                {praise ? "编辑补充观察" : "编辑观察"}
              </Button>
              <Button small tone="ghost" data-act="rec-del" data-id={raw} data-sid={sid}
                onClick={event => workbench.UI.act["rec-del"](event.currentTarget)}>删除</Button>
            </>}
          </div>
        </div>;
      })}
    </div>}</ResourceBody>
    {(page > 0 || (data?.total ?? 0) > pageSize) && <Pagination page={page} unit="条" total={data?.total} pageSize={pageSize} onChange={setPage} />}
    {detail && <InboxDetail key={detail.id} item={detail} className={app.classes.find(c => c.id === detail.classId)?.data.name}
      model={model} onClose={() => setSelected("")} />}
    {source && <ShareObservationDialog sourceId={source} nested onClose={() => {
      setSource(""); void model.run({op:"state"}, true);
    }}/>}
    <InlineError error={op.error} />
    {follow && <TodoEditor initialClassId={follow.data.classId || ""} linkedObservation={follow} onClose={() => setFollow(undefined)}/>}
  </section>;
}
