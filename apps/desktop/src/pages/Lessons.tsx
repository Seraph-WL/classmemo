import { LessonSegments } from './LessonSegments';
import { lessonPlan } from './lesson-segments';
import { lessonAgenda, planContext } from "../workstation/lesson-links";
import { RangeSummary } from "../resources/RangeSummary";
import { flushSync } from "react-dom";
import { useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CalendarDays,
  Check,
  List,
  Plus,
  Save,
  Trash2,
} from "lucide-react";
import type { Entity, LessonData } from "@classmemo/shared";
import { localDate, putEntity, request, weekDates } from "../api";
import { useApp } from "../app-context";
import { useEntities, useLinkedEntity, useGuardedClose, useOperation } from "../hooks";
import { ClassSelect } from "../components/controls";
import {
  Badge,
  Button,
  Dialog,
  EmptyState,
  Field,
  IconButton,
  InlineError,
  ResourceBody,
  PageHeader,
  Pagination,
  Panel,
  Tabs,
} from "../components/ui";

export function LessonsPage() {
  const app = useApp();
  const [anchor, setAnchor] = useState(
    app.route.query ? new Date(`${app.route.query}T12:00:00`) : new Date(),
  );
  const [view, setView] = useState<"week" | "list">("week");
  const [page, setPage] = useState(0);
  const [editor, setEditor] = useState<Entity<LessonData> | "new" | null>(
    app.route.action === "new" ? "new" : null,
  );
  const [slot,setSlot] = useState(app.route.lessonSlot);
  const schedule=planContext();
  const [newDate, setNewDate] = useState(localDate(anchor));
  const op = useOperation();
  const days = weekDates(anchor);
  const dateFrom = localDate(days[0]);
  const dateTo = localDate(days[6]);
  const lessons = useEntities<LessonData>("lesson", {
    classId: app.selectedClassId || undefined,
    filters: { lessonPlansOnly: true, ...(view === "week" ? { dateFrom, dateTo } : {}) },
    limit: view === "week" ? 500 : 30,
    offset: view === "week" ? 0 : page * 30,
  });
  const week = days.map(day => {
    const date = localDate(day);
    const planned = lessons.data?.items.filter(row => row.data.date === date) || [];
    const periods = schedule.periods(date).filter(p => !app.selectedClassId || p.classId === app.selectedClassId);
    return { day, date, agenda: lessonAgenda(planned, periods) };
  });
  const remaining = week.flatMap(d => d.agenda).filter(item => 'period' in item).length;
  useEffect(() => {
    setPage(0);
  }, [view, app.selectedClassId]);
  useLinkedEntity<LessonData>(app.route.id, item => setEditor(current => current ?? item), ["lesson"]);
  const shift = (direction: number) => {
    const next = new Date(anchor);
    next.setDate(next.getDate() + direction * 7);
    setAnchor(next);
  };
  const add = (date = localDate(), preset?:Partial<LessonData>) => {
    setSlot(preset);
    setNewDate(date);
    setEditor("new");
  };
  const done = async (lesson: Entity<LessonData>) => {
    if (
      await op.run(
        () =>
          putEntity(
            "lesson",
            {
              ...lesson.data,
              progressCompletion:undefined,
              status:
                lesson.data.status === "completed" ? "planned" : "completed",
            },
            lesson,
          ),
        lesson.data.status === "completed"
          ? "已恢复为计划课程"
          : "已记录教学进度",
      )
    )
      app.refresh();
  };
  return (
    <>
      <PageHeader
        title="按日备课"
        description="从课表选一节课，补充教学目标、课堂内容和课件。"
        actions={
          <Button tone="primary" icon={Plus} onClick={() => add()}>
            安排课程
          </Button>
        }
      />
      <div className="toolbar">
        {view === "week" ? (
          <div className="button-group">
            <IconButton
              icon={ArrowLeft}
              label="上一周"
              onClick={() => shift(-1)}
            />
            <span className="subtle">
              {days[0].toLocaleDateString("zh-CN", {
                month: "long",
                day: "numeric",
              })}{" "}
              —{" "}
              {days[6].toLocaleDateString("zh-CN", {
                month: "long",
                day: "numeric",
              })}
            </span>
            <IconButton
              icon={ArrowRight}
              label="下一周"
              onClick={() => shift(1)}
            />
            <Button small onClick={() => setAnchor(new Date())}>
              本周
            </Button>
          </div>
        ) : (
          <span className="subtle">全部日期</span>
        )}
        <Tabs
          options={[
            { id: "week", label: "本周计划" },
            { id: "list", label: "课程列表" },
          ]}
          value={view}
          onChange={setView}
        />
      </div>
      <InlineError error={op.error} />
      <Panel>
        <ResourceBody resource={lessons}>
          {(result) =>
            view === "week" ? (
              <>
                <div className="panel-header">
                  <h2>
                    {app.classes.find((item) => item.id === app.selectedClassId)
                      ?.data.name || "全部班级"}{" "}
                    · 周计划
                  </h2>
                  <span className="subtle tiny">
                    {remaining > 0 ? `课表中还有 ${remaining} 节可备课` : null}
                    {remaining > 0 && result.total > 0 && " · "}
                    {result.total > 0 &&
                      `已完成 ${result.items.filter((item) => item.data.status === "completed").length} / ${result.total} 节`}
                    {!remaining && !result.total && "本周暂无课程"}
                  </span>
                </div>
                <div className="schedule-days">
                  {week.map(({ day, date: dayString, agenda }) => {
                    return (
                      <div className="schedule-column" key={dayString}>
                        <div
                          className={`schedule-day-head ${dayString === localDate() ? "today" : ""}`}
                        >
                          {
                            [
                              "周日",
                              "周一",
                              "周二",
                              "周三",
                              "周四",
                              "周五",
                              "周六",
                            ][day.getDay()]
                          }
                          <strong>{day.getDate()}</strong>
                        </div>
                        {agenda.map((item) => {
                          if ("period" in item) {
                            const p = item.period;
                            const topic = schedule.topic(p.classId!);
                            return (
                              <button
                                type="button"
                                className="lesson-card cm-plan-slot"
                                key={p.id}
                                onClick={() =>
                                  add(dayString, {
                                    periodId: p.id,
                                    classId: p.classId,
                                    startTime: p.start,
                                    endTime: p.end,
                                    subject: schedule.subject,
                                    unitId: topic?.id,
                                    title: topic?.name || "",
                                  })
                                }
                              >
                                <span className="lesson-time">
                                  {p.start}–{p.end}
                                </span>
                                <h3>{p.title}</h3>
                                <p>＋ 备这节课</p>
                              </button>
                            );
                          }
                          const { lesson } = item;
                          return (
                            <button
                              className={`lesson-card ${lesson.data.status === "completed" ? "completed" : ""}`}
                              key={lesson.id}
                              onClick={() => setEditor(lesson)}
                            >
                              <span className="lesson-time">
                                {lesson.data.startTime || "时间待定"}
                                {lesson.data.endTime
                                  ? `–${lesson.data.endTime}`
                                  : ""}
                              </span>
                              <h3>{lesson.data.title}</h3>
                              <p>
                                {app.classes.find(
                                  (item) => item.id === lesson.data.classId,
                                )?.data.name ||
                                  lesson.data.subject ||
                                  "教学计划"}
                              </p>
                              {lesson.data.status === "completed" && (
                                <Badge tone="green">已完成</Badge>
                              )}
                            </button>
                          );
                        })}
                        <button
                          className="schedule-add"
                          aria-label={`在 ${dayString} 安排课程`}
                          onClick={() => add(dayString)}
                        >
                          ＋ 添加课程
                        </button>
                      </div>
                    );
                  })}
                </div>
                {result.total > 500 && (
                  <p className="field-hint" style={{ padding: 20 }}>
                    本周课程超过 500 节，切换课程列表可分页查看全部安排。
                  </p>
                )}
              </>
            ) : (
              <>
                {result.items.length ? (
                  result.items.map((lesson) => (
                    <div className="record-card" key={lesson.id}>
                      <div className="list-icon">
                        <BookOpen />
                      </div>
                      <div className="grow">
                        <div className="row between">
                          <button
                            className="record-title"
                            onClick={() => setEditor(lesson)}
                          >
                            {lesson.data.title}
                          </button>
                          <Badge
                            tone={
                              lesson.data.status === "completed"
                                ? "green"
                                : "blue"
                            }
                          >
                            {lesson.data.status === "completed"
                              ? "已完成"
                              : "计划中"}
                          </Badge>
                        </div>
                        <p className="row-subtitle">
                          {lesson.data.date} ·{" "}
                          {lesson.data.startTime || "时间待定"} ·{" "}
                          {app.classes.find(
                            (item) => item.id === lesson.data.classId,
                          )?.data.name || "未关联班级"}
                        </p>
                        {lesson.data.objectives && (
                          <p className="record-preview">
                            {lesson.data.objectives}
                          </p>
                        )}
                        <div className="button-group mt-sm">
                          <Button
                            small
                            onClick={() =>
                              void app.navigate({
                                page: "courseware",
                                id: lesson.id,
                              })
                            }
                          >
                            {lesson.data.slides?.length
                              ? "打开课件"
                              : "制作课件"}
                          </Button>
                          <Button small onClick={() => setEditor(lesson)}>
                            查看备课
                          </Button>
                          <Button
                            small
                            icon={Check}
                            busy={op.busy}
                            onClick={() => void done(lesson)}
                          >
                            {lesson.data.status === "completed"
                              ? "恢复为计划"
                              : "完成本节课程"}
                          </Button>
                        </div>
                      </div>
                    </div>
                  ))
                ) : (
                  <EmptyState
                    icon={CalendarDays}
                    title="给下一堂课留一个计划"
                    description="填写时间、教学目标和课堂内容，课后更新完成状态。"
                    action={
                      <Button icon={Plus} onClick={() => add()}>
                        安排第一节课
                      </Button>
                    }
                  />
                )}
                <Pagination
                  page={page}
                  unit="节"
                  total={result.total}
                  onChange={setPage}
                />
              </>
            )
          }
        </ResourceBody>
      </Panel>
      {editor && (
        <LessonEditor
          key={editor === "new" ? "new" : editor.id}
          original={editor === "new" ? undefined : editor}
          date={newDate}
          slot={slot}
          onClose={() => setEditor(null)}
        />
      )}
    </>
  );
}

function LessonEditor({
  slot,
  original,
  date,
  onClose,
}: {
  original?: Entity<LessonData>;
  slot?: Partial<LessonData>;
  date: string;
  onClose: () => void;
}) {
  const app = useApp();
  const [initial] = useState<LessonData>(
    original?.data || {
      title: "",
      classId: app.selectedClassId || undefined,
      date,
      status: "planned",
      startTime: "",
      endTime: "",
      objectives: "",
      content: "",
      ...slot,
    },
  );
  const [data, setData] = useState(initial);
  const close = useGuardedClose(
    JSON.stringify(data) !== JSON.stringify(initial),
    onClose,
  );
  const op = useOperation();
  const save = async (courseware: boolean | 'timed' = false) => {
    const result = await op.run(async () => {
      if (!data.title.trim() || !data.date)
        throw new Error("请填写课程标题和日期。");
      if (data.startTime && data.endTime && data.endTime <= data.startTime)
        throw new Error("结束时间应晚于开始时间。");
      const segments = data.segments ?? (courseware === 'timed' ? lessonPlan(data, planContext().subject) : undefined);
      if (segments?.some(r => !r.name.trim() || !Number.isInteger(r.minutes) || r.minutes < 1 || r.minutes > 1440))
        throw Error("请填写各环节名称，时长用整分钟表示，至少 1 分钟。");
      const moved = data.date !== initial.date || data.classId !== initial.classId
        || data.startTime !== initial.startTime || data.endTime !== initial.endTime;
      return putEntity("lesson", {...data,segments,periodId:moved?undefined:data.periodId,
        progressCompletion: !moved && data.status===initial.status && data.unitId===initial.unitId ? data.progressCompletion : undefined}, original);
    }, "课程计划已保存");
    if (result) {
      app.refresh();
      flushSync(onClose);
      if (courseware) void app.navigate({page:"courseware",id:result.id,action:courseware==='timed'?'timed':undefined});
    }
  };
  const remove = async () => {
    if (
      !original ||
      !(await app.confirm({
        title: "删除这节课程？",
        message: "课程将移入回收站，可在「设置 → 数据与关于 → 数据与备份」恢复。",
        confirmLabel: "删除课程",
        danger: true,
      }))
    )
      return;
    if (
      await op.run(
        () =>
          request("entity.delete", {
            id: original.id,
            expectedRevision: original.revision,
          }),
        "课程已移入回收站",
      )
    ) {
      app.refresh();
      onClose();
    }
  };
  return (
    <Dialog
      title={original ? "课程与备课" : "安排课程"}
      wide
      busy={op.busy}
      onClose={() => void close()}
      footer={
        <>
          {original && (
            <Button tone="danger" icon={Trash2} onClick={() => void remove()}>
              删除课程
            </Button>
          )}
          <span className="grow" />
          <Button onClick={() => void close()}>取消</Button>
          <Button busy={op.busy} onClick={() => void save(true)}>保存并制作课件</Button>
          <Button
            tone="primary"
            icon={Save}
            busy={op.busy}
            onClick={() => void save()}
          >
            保存课程
          </Button>
        </>
      }
    >
      <div className="form-grid">
        {data.teachingRange && <div className="full"><RangeSummary ranges={[data.teachingRange]}/></div>}
        <LessonSegments data={data} defaultSubject={planContext().subject} change={setData} busy={op.busy} start={()=>void save("timed")} />
        <Field label="课程标题" className="full">
          <input
            value={data.title}
            onChange={(e) => setData({ ...data, title: e.target.value })}
            placeholder="例如：整式的加减 · 第一课时"
          />
        </Field>
        <ClassSelect
          value={data.classId || ""}
          onChange={(classId) =>
            setData({ ...data, classId: classId || undefined })
          }
        />
        <Field label="日期">
          <input
            type="date"
            required
            value={data.date}
            onChange={(e) => setData({ ...data, date: e.target.value })}
          />
        </Field>
        <Field label="开始时间">
          <input
            type="time"
            value={data.startTime || ""}
            onChange={(e) => setData({ ...data, startTime: e.target.value })}
          />
        </Field>
        <Field label="结束时间">
          <input
            type="time"
            value={data.endTime || ""}
            onChange={(e) => setData({ ...data, endTime: e.target.value })}
          />
        </Field>
        <Field label="学科">
          <input
            value={data.subject || ""}
            onChange={(e) => setData({ ...data, subject: e.target.value })}
            placeholder="选填"
          />
        </Field>
        {!!planContext().topics.length && <Field label="关联课题" hint={data.unitId ? "课题讲完时，同班已上过的关联课程会一起标为完成。" : undefined}>
          <select value={data.unitId||""} onChange={e=>setData({...data,unitId:e.target.value||undefined,
            title:data.title.trim()?data.title:e.target.selectedOptions[0].value?e.target.selectedOptions[0].text:""})}>
            <option value="">不关联课题</option>
            {planContext().topics.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </Field>}
        <Field label="教学进度">
          <select
            value={data.status}
            onChange={(e) =>
              setData({
                ...data,
                status: e.target.value as LessonData["status"],
              })
            }
          >
            <option value="planned">计划中</option>
            <option value="completed">已完成</option>
          </select>
        </Field>
        <Field label="教学目标" className="full">
          <textarea
            value={data.objectives || ""}
            onChange={(e) => setData({ ...data, objectives: e.target.value })}
            placeholder="这节课，希望学生获得什么？"
          />
        </Field>
        <Field label="备课与课堂内容" className="full">
          <textarea
            style={{ minHeight: 180 }}
            value={data.content || ""}
            onChange={(e) => setData({ ...data, content: e.target.value })}
            placeholder="教学步骤、重点难点、课堂活动，以及课后的反思。"
          />
        </Field>
        <details className="full lesson-supplement">
          <summary>教学要点、讲义与课后反思{[data.keyPoints,data.handout,data.reflection].some(Boolean) ? ' · 已记录' : ''}</summary>
          {([["keyPoints","教学要点"],["handout","课堂讲义"],["reflection","课后反思"]] as const).map(([key,label]) =>
            <Field label={label} key={key}>
              <textarea value={data[key] || ""} onChange={e=>setData({...data,[key]:e.target.value})} />
            </Field>
          )}
        </details>
      </div>
      <InlineError error={op.error} />
    </Dialog>
  );
}
