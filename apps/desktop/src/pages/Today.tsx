import { useEffect, useState } from "react";
import { BookOpen, ChevronRight, Plus } from "lucide-react";
import type { LessonData, RecordData, TodoData } from "@classmemo/shared";
import { displayDate, localDate, putEntity, request } from "../api";
import { useApp } from "../app-context";
import { CollaborationInbox } from "../components/TeacherCollaboration";
import { Badge, Button, CheckButton, InlineError, Loading, PageHeader, Panel, TextLink } from "../components/ui";
import { useEntities, useOperation } from "../hooks";
import type { DayPeriod, WorkstationRuntime } from "../workstation/runtime";

function CourseSchedule({ periods, date }: { periods: DayPeriod[]; date: Date }) {
  const app = useApp();
  const minutes = date.getHours() * 60 + date.getMinutes();
  const time = (value: string) => {
    const [hours, mins] = value.split(":").map(Number);
    return hours * 60 + mins;
  };
  const current = periods.find(p => !p.cancelled && time(p.start) <= minutes && minutes < time(p.end));
  const next = periods.find(p => !p.cancelled && minutes < time(p.start));
  return <Panel title="今日课表" action={<TextLink onClick={() => void app.navigate({ page: "lessons", action: "timetable" })}>查看课表</TextLink>}>
    {periods.length ? <ol className="today-periods">
      {periods.map(p => {
        const active = current === p;
        const upcoming = !current && next === p;
        const detail = [p.period, p.kind !== "正课" && p.kind !== p.title && p.kind, p.room].filter(Boolean).join(" · ");
        const label = p.cancelled ? "停课" : active ? "上课中" : upcoming ? "下一节" : "";
        const content = <>
          <span className="today-time"><strong>{p.start}</strong><small>{p.end}</small></span>
          <span className="today-subject"><strong>{p.title}</strong><small>{detail}</small></span>
          <span className="today-period-state">
            {p.changed && !p.cancelled && <Badge>调课</Badge>}
            {label && <Badge tone={active || upcoming ? "green" : ""}>{label}</Badge>}
          </span>
        </>;
        return <li key={p.id} data-current={active || upcoming || undefined} data-cancelled={p.cancelled || undefined}>
          {p.classId && !p.cancelled
            ? <button type="button" aria-label={p.period + "，进入" + p.title + "课堂"} onClick={() => void app.navigate({ page: "classroom", action: "teach", classId: p.classId })}>{content}<ChevronRight size={16} aria-hidden="true" /></button>
            : <div>{content}</div>}
        </li>;
      })}
    </ol> : <p className="today-empty">今天没有排课</p>}
  </Panel>;
}

function dueLabel(due: string, today: string) {
  const dayOnly = /^\d{4}-\d{2}-\d{2}$/.test(due);
  const when = new Date(dayOnly ? due + "T12:00:00" : due);
  if (Number.isNaN(when.getTime())) return due;
  const day = localDate(when);
  const time = dayOnly ? "" : " " + when.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
  if (day === today) return "今天到期" + time;
  return (day < today ? "已逾期 · " : "") + displayDate(when.toISOString()) + time;
}

export function TodayPage({ daySchedule }: { daySchedule?: WorkstationRuntime["daySchedule"] } = {}) {
  const app = useApp();
  const [date, setDate] = useState(() => new Date());
  useEffect(() => {
    // Redraw on minute boundaries and when the teacher returns after sleep.
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      clearTimeout(timer);
      const now = new Date();
      setDate(now);
      timer = setTimeout(tick, 60_000 - now.getTime() % 60_000);
    };
    tick();
    window.addEventListener("focus", tick);
    return () => { clearTimeout(timer); window.removeEventListener("focus", tick); };
  }, []);
  const today = localDate(date);
  const lessons = useEntities<LessonData>("lesson", { filters: { date: today, lessonPlansOnly: true }, limit: 6 });
  const todos = useEntities<TodoData>("todo", { filters: { done: false }, orderBy: "dueAt", limit: 6 });
  const records = useEntities<RecordData>("record", { filters: { status: "pending" }, limit: 4 });
  const op = useOperation();
  const className = (id?: string) => app.classes.find(c => c.id === id)?.data.name;
  const hasClasses = app.classesTotal > 0;
  const openPlans = () => void app.navigate({ page: "lessons", query: today, classId: "" });
  const addPlan = () => void app.navigate({ page: "lessons", action: "new", query: today, classId: app.classesTotal === 1 ? app.classes[0].id : "" });
  const demo = async () => {
    if (!await app.confirm({ title: "添加示例工作空间？", message: "会添加一组示例班级、学生、记录与习题。之后可在设置中移除。", confirmLabel: "添加示例数据" })) return;
    if (await op.run(() => request("workspace.demo"), "示例数据已准备好")) app.refresh();
  };
  return <>
    <PageHeader
      eyebrow={date.toLocaleDateString("zh-CN", { month: "long", day: "numeric", weekday: "long" })}
      title="今日工作台"
      description="全部任教班级"
      actions={hasClasses ? <Button icon={BookOpen} onClick={addPlan}>添加备课</Button> :
        app.summary && <Button tone="primary" icon={Plus} onClick={() => void app.navigate({ page: "students" })}>建立我的班级</Button>}
    />
    <InlineError error={op.error || app.classesError} retry={app.classesError ? app.refresh : undefined} />
    <div className="section-grid today-agenda">
      <div className="stack">
        {daySchedule && <CourseSchedule periods={daySchedule(today)} date={date} />}
        <Panel title="今日备课" action={<TextLink onClick={openPlans}>全部备课</TextLink>}>
          <div className="panel-body">
            <InlineError error={lessons.error} retry={lessons.reload} />
            {lessons.loading && !lessons.data ? <Loading /> : lessons.data?.items.length ? lessons.data.items.map(lesson =>
              <div className="list-row" key={lesson.id}>
                <div className="row-main">
                  <button className="record-title" onClick={() => void app.navigate({ page: "lessons", id: lesson.id, classId: lesson.data.classId || "", query: today })}>{lesson.data.title}</button>
                  <div className="row-subtitle">{[lesson.data.startTime, className(lesson.data.classId), lesson.data.subject].filter(Boolean).join(" · ")}</div>
                </div>
                {lesson.data.status === "completed" && <Badge>已完成</Badge>}
              </div>) : !lessons.error && <p className="subtle">今天还没有备课记录</p>}
          </div>
        </Panel>
        {!!records.data?.items.length && <Panel title="待确认的课堂记录" action={<TextLink onClick={() => void app.navigate({ page: "records", action: "pending", classId: "" })}>查看全部</TextLink>}>
          <div className="panel-body">{records.data.items.map(record => <div className="list-row" key={record.id}>
            <div className="row-main">
              <button className="record-title" onClick={() => void app.navigate({ page: "records", id: record.id, classId: record.data.classId || "" })}>{record.data.title || record.data.text || "课堂录音"}</button>
              <div className="row-subtitle">{[className(record.data.classId), displayDate(record.updatedAt)].filter(Boolean).join(" · ")}</div>
            </div>
          </div>)}</div>
        </Panel>}
        <InlineError error={records.error} retry={records.reload} />
        {!hasClasses && app.summary && !daySchedule && <Button onClick={() => void demo()} busy={op.busy}>体验示例工作空间</Button>}
      </div>
      <div className="stack">
        <Panel title="待跟进" action={<TextLink onClick={() => void app.navigate({ page: "todos", classId: "" })}>全部待办</TextLink>}>
          <div className="panel-body">
            <InlineError error={todos.error} retry={todos.reload} />
            {todos.loading && !todos.data ? <Loading /> : todos.data?.items.length ? todos.data.items.map(todo =>
              <div className="list-row" key={todo.id}>
                <CheckButton label={"完成：" + todo.data.content} checked={false} disabled={op.busy} onClick={async () => {
                  if (await op.run(() => putEntity("todo", { ...todo.data, done: true }, todo), "已完成跟进")) app.refresh();
                }} />
                <div className="row-main">
                  <button className="record-title" onClick={() => void app.navigate({ page: "todos", id: todo.id, classId: todo.data.classId || "" })}>{todo.data.content}</button>
                  <div className="row-subtitle">{[todo.data.dueAt && dueLabel(todo.data.dueAt, today), className(todo.data.classId)].filter(Boolean).join(" · ")}</div>
                </div>
              </div>) : !todos.error && <p className="subtle">没有待跟进的事项</p>}
            <Button small icon={Plus} onClick={() => void app.navigate({ page: "todos", action: "new", classId: "" })}>添加待办</Button>
          </div>
        </Panel>
        <CollaborationInbox allClasses />
      </div>
    </div>
  </>;
}
