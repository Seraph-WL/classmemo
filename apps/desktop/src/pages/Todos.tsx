import { useEffect, useRef, useState } from "react";
import {
  Check,
  ClipboardCheck,
  Pencil,
  Plus,
  Save,
  Trash2,
} from "lucide-react";
import type { Entity, TodoData, EventData } from "@classmemo/shared";
import { displayDate, todoDeadline, localDate, putEntity, request } from "../api";
import { useApp } from "../app-context";
import {
  useDebounced,
  useEntities,
  useGuardedClose,
  useLinkedEntity,
  useMinuteClock,
  useOperation,
} from "../hooks";
import { ClassSelect, StudentSelect } from "../components/controls";
import {
  Badge,
  Button,
  CheckButton,
  Dialog,
  EmptyState,
  FilteredEmpty,
  ResourceBody,
  Field,
  IconButton,
  InlineError,
  PageHeader,
  Pagination,
  Panel,
  SearchField,
  Tabs,
} from "../components/ui";

function dueFields(value?: string) {
  if (!value) return { date: '', time: '' };
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return { date: value, time: '' };
  const when = new Date(value);
  if (Number.isNaN(when.getTime())) return { date: '', time: '' };
  return { date: localDate(when), time: String(when.getHours()).padStart(2, '0') + ':' + String(when.getMinutes()).padStart(2, '0') };
}

export function TodosPage() {
  const app = useApp();
  const now = useMinuteClock();
  const [tab, setTab] = useState<"open" | "done" | "all">("open");
  const [classFilter, setClassFilter] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const search = useDebounced(query);
  const [page, setPage] = useState(0);
  const [editor, setEditor] = useState<Entity<TodoData> | "new" | null>(
    app.route.action === "new" ? "new" : null,
  );
  const op = useOperation();
  const todos = useEntities<TodoData>("todo", {
    classId: classFilter || undefined,
    query: search || undefined,
    orderBy: tab === "open" ? "dueAt" : undefined,
    filters: tab === "all" ? undefined : { done: tab === "done" },
    limit: 30,
    offset: page * 30,
  });
  useEffect(() => {
    setPage(0);
  }, [tab, search, classFilter]);
  useEffect(() => { if (app.route.action === "new") setEditor("new"); }, [app.route]);
  useLinkedEntity<TodoData>(app.route.id, item => setEditor(current => current ?? item), ["todo"]);
  const remove = async (todo: Entity<TodoData>) => {
    if (
      !(await app.confirm({
        title: "删除这项待办？",
        message: "待办将移入回收站，可在「设置 → 数据与关于 → 数据与备份」恢复。",
        confirmLabel: "删除待办",
        danger: true,
      }))
    )
      return;
    if (
      await op.run(
        () =>
          request("entity.delete", {
            id: todo.id,
            expectedRevision: todo.revision,
          }),
        "待办已移入回收站",
      )
    )
      app.refresh();
  };
  return (
    <>
      <PageHeader
        title="待办与跟进"
        description="查看个人待办和课堂观察生成的跟进事项。"
        actions={
          <Button tone="primary" icon={Plus} onClick={() => setEditor("new")}>
            添加待办
          </Button>
        }
      />
      <div className="toolbar">
        <Tabs
          options={[
            { id: "open", label: "待跟进" },
            { id: "done", label: "已完成" },
            { id: "all", label: "全部" },
          ]}
          value={tab}
          onChange={setTab}
        />
        <select
          className="todo-class-filter"
          aria-label="按班级筛选待办"
          value={classFilter}
          onChange={(event) => setClassFilter(event.target.value)}
        >
          <option value="">所有待办（含个人）</option>
          {app.classes.map((item) => <option value={item.id} key={item.id}>{item.data.name}</option>)}
        </select>
        <SearchField inputRef={searchInput}
          label="搜索待办"
          value={query}
          onChange={setQuery}
          placeholder="搜索跟进事项"
        />
      </div>
      <InlineError error={op.error} />
      <Panel>
        <ResourceBody resource={todos}>{({ items }) => items.length ? (
          <div className="panel-body" style={{ paddingTop: 8 }}>
            {items.map((todo) => {
              const deadline = todo.data.dueAt && todoDeadline(todo.data.dueAt, now);
              return (
                <div
                  className={`list-row ${todo.data.done ? "completed" : ""}`}
                  key={todo.id}
                >
                  <CheckButton
                    label={
                      todo.data.done
                        ? `重新打开：${todo.data.content}`
                        : `完成：${todo.data.content}`
                    }
                    checked={todo.data.done}
                    disabled={op.busy}
                    onClick={() => void op.run(() => app.toggleTodo(todo))}
                  />
                  <div className="row-main">
                    <button
                      type="button"
                      className="record-title"
                      onClick={() => setEditor(todo)}
                    >
                      {todo.data.content}
                    </button>
                    <p className="row-subtitle">
                      {todo.data.classId
                        ? app.classes.find(
                            (item) => item.id === todo.data.classId,
                          )?.data.name || "关联班级"
                        : "个人待办"}
                      {todo.data.eventId ? " · 来自课堂观察" : " · 手动添加"}
                      {todo.data.studentId && (
                        <button
                          className="text-button tiny"
                          style={{ marginLeft: 9 }}
                          onClick={() =>
                            void app.navigate({
                              page: "students",
                              id: todo.data.studentId,
                            })
                          }
                        >
                          查看学生
                        </button>
                      )}
                    </p>
                  </div>
                  {deadline && (
                    <Badge tone={deadline.overdue && !todo.data.done ? "orange" : ""}>
                      {todo.data.done ? displayDate(todo.data.dueAt, !!dueFields(todo.data.dueAt).time) : deadline.label}
                    </Badge>
                  )}
                  <IconButton
                    icon={Pencil}
                    label="编辑待办"
                    onClick={() => setEditor(todo)}
                  />
                  <IconButton
                    icon={Trash2}
                    danger
                    label="删除待办"
                    onClick={() => void remove(todo)}
                  />
                </div>
              );
            })}
          </div>
        ) : search.trim() ? (
          <FilteredEmpty focusTarget={searchInput} title="没有找到相关待办" onReset={() => setQuery("")} />
        ) : (
          <EmptyState compact icon={ClipboardCheck}
            title={tab === "done" ? "还没有已完成的待办" : tab === "open" ? "当前没有待跟进的事项" : "还没有待办"}
            description={tab === "done" ? "勾选完成的待办会出现在这里。" : undefined}
            action={tab === "done"
              ? <Button small onClick={() => setTab("open")}>查看待跟进</Button>
              : <Button small icon={Plus} onClick={() => setEditor("new")}>添加一项跟进</Button>}
          />
        )}</ResourceBody>
        <Pagination
          page={page}
          unit="条"
          total={todos.data?.total}
          onChange={setPage}
        />
      </Panel>
      {editor && (
        <TodoEditor
          key={editor === "new" ? "new" : editor.id}
          initialClassId={classFilter || app.selectedClassId}
          original={editor === "new" ? undefined : editor}
          onClose={() => setEditor(null)}
        />
      )}
    </>
  );
}

export function TodoEditor({
  linkedObservation,
  initialClassId,
  initialDueAt,
  original,
  onClose,
}: {
  initialClassId: string;
  initialDueAt?: string;
  linkedObservation?: Entity<EventData>;
  original?: Entity<TodoData>;
  onClose: () => void;
}) {
  const app = useApp();
  const [initial] = useState<TodoData>(
    original?.data || {
      content: "",
      done: false,
      classId: initialClassId || undefined,
      dueAt: initialDueAt,
      ...(linkedObservation ? {studentId:linkedObservation.data.studentId, eventId:linkedObservation.id} : {}),
    },
  );
  const [data, setData] = useState(initial);
  const due = dueFields(data.dueAt);
  const op = useOperation();
  const close = useGuardedClose(
    JSON.stringify(data) !== JSON.stringify(initial),
    onClose,
  );
  const save = async () => {
    const result = await op.run(async () => {
      if (!data.content.trim()) throw new Error("请填写需要跟进的事项。");
      return putEntity(
        "todo",
        { ...data, content: data.content.trim() },
        original,
      );
    }, "跟进事项已保存");
    if (result) {
      app.refresh();
      onClose();
    }
  };
  return (
    <Dialog
      title={original ? "编辑跟进事项" : "添加待办"}
      onClose={() => void close()}
      busy={op.busy}
      footer={
        <>
          <Button onClick={() => void close()}>取消</Button>
          <Button
            tone="primary"
            icon={Save}
            busy={op.busy}
            onClick={() => void save()}
          >
            保存待办
          </Button>
        </>
      }
    >
      <div className="form-stack">
        <Field label="跟进内容">
          <textarea
            aria-label="跟进内容"
            value={data.content}
            onChange={(e) => setData({ ...data, content: e.target.value })}
            placeholder="希望进一步了解什么？准备做哪件小事？"
          />
        </Field>
        {linkedObservation ? <p className="subtle">关联观察 · {linkedObservation.data.summary}</p> : <>
        <ClassSelect
          value={data.classId || ""}
          onChange={(classId) =>
            setData({
              ...data,
              classId: classId || undefined,
              studentId: undefined,
            })
          }
        />
        <StudentSelect
          value={data.studentId || ""}
          classId={data.classId}
          onChange={(studentId) =>
            setData({ ...data, studentId: studentId || undefined })
          }
        />
        </>}
        <Field label="计划跟进日期">
          <input
            type="date"
            value={due.date}
            onChange={(e) =>
              setData({ ...data, dueAt: e.target.value ? e.target.value + (due.time ? "T" + due.time : "") : undefined })
            }
          />
        </Field>
        {due.date && <Field label="截止时间（选填）">
          <input type="time" value={due.time} onChange={e => setData({ ...data,
            dueAt: due.date + (e.target.value ? 'T' + e.target.value : ''),
          })}/>
        </Field>}
      </div>
      <InlineError error={op.error} />
    </Dialog>
  );
}
