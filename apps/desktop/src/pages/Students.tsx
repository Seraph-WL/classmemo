import { characterSvg, workbenchRawId, WORKBENCH_NAMESPACE, type CharacterPerson } from "@classmemo/shared";
import { CollaborationInbox, ShareObservationDialog, isShareableObservation } from "../components/TeacherCollaboration";
import { ObservationTagFilter } from "../components/ObservationTags";
import { useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronRight,
  ClipboardList,
  GraduationCap,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Star,
  Trash2,
  Upload,
  Users,
} from "lucide-react";
import type {
  ClassData,
  Entity,
  EventData,
  ScoreData,
  StudentData,
  TodoData,
} from "@classmemo/shared";
import { displayDate, lines, putEntity, request, tags } from "../api";
import { useApp } from "../app-context";
import {
  useDebounced,
  useEntities,
  useGuardedClose,
  useOperation,
  useResource,
} from "../hooks";
import {
  Badge,
  Button,
  CheckButton,
  Dialog,
  EmptyState,
  Field,
  IconButton,
  InlineError,
  Loading,
  PageHeader,
  Pagination,
  Panel,
  SearchField,
  Tabs,
  TextLink,
} from "../components/ui";
import { ProviderSelect } from "../components/controls";

function StudentAvatar({ item, size }: { item: Entity<StudentData>; size: number }) {
  const row = item as unknown as Entity;
  const id = workbenchRawId(row);
  const workstation = window as Window & {
    ART?: { avatar: (person: CharacterPerson, size: number, options: { bg: false }) => string };
    curCls?: () => { students?: CharacterPerson[] } | undefined;
    stuById?: (id: string) => CharacterPerson | undefined;
  };
  const metadata = row.data.upstream as { namespace?: string; value?: CharacterPerson } | undefined;
  const person = workstation.curCls?.()?.students?.find(student => student.id === id) ?? workstation.stuById?.(id)
    ?? (metadata?.namespace === WORKBENCH_NAMESPACE ? metadata.value : undefined) ?? { id };
  const svg = workstation.ART?.avatar(person, size, { bg: false }) ?? characterSvg({ seed: id }, size);
  return <span className={size === 30 ? "avatar small" : "avatar"} aria-hidden="true" dangerouslySetInnerHTML={{ __html: svg }} />;
}

export function StudentsPage() {
  const app = useApp();
  const [classDialog, setClassDialog] = useState<
    Entity<ClassData> | "new" | null
  >(null);
  const [studentDialog, setStudentDialog] = useState<
    Entity<StudentData> | "new" | null
  >(null);
  const [bulk, setBulk] = useState(false);
  const [profileId, setProfileId] = useState("");
  const [query, setQuery] = useState(app.route.query || "");
  const [page, setPage] = useState(0);
  const [showAll, setShowAll] = useState(false);
  const search = useDebounced(query);
  const selectedClass = app.classes.find(
    (item) => item.id === app.selectedClassId,
  );
  const students = useEntities<StudentData>("student", {
    classId: app.selectedClassId || undefined,
    query: search || undefined,
    limit: 30,
    offset: page * 30,
  });
  const op = useOperation();
  useEffect(() => {
    setPage(0);
  }, [search, app.selectedClassId]);
  useEffect(() => {
    if (!app.route.id) return;
    let active = true;
    void request<Entity<ClassData | StudentData> | null>("entity.get", {
      id: app.route.id,
    })
      .then((entity) => {
        if (!active || !entity) return;
        if (entity.kind === "class") app.setSelectedClassId(entity.id);
        else if (entity.kind === "student") setProfileId(entity.id);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [app.route.id]);
  const remove = async (item: Entity<StudentData>) => {
    if (
      !(await app.confirm({
        title: `删除学生“${item.data.name}”？`,
        message:
          "学生会移入回收站，已有记录和观察仍保留。可在「设置 → 数据与备份」恢复。",
        confirmLabel: "删除学生",
        danger: true,
      }))
    )
      return;
    const result = await op.run(
      () =>
        request("entity.delete", {
          id: item.id,
          expectedRevision: item.revision,
        }),
      "已移入回收站",
    );
    if (result) app.refresh();
  };
  return (
    <>
      <PageHeader
        title={selectedClass?.data.name || "班级与学生"}
        description={
          selectedClass
            ? `${selectedClass.data.subject || "班级档案"}${selectedClass.data.grade ? ` · ${selectedClass.data.grade}` : ""} · 记录每一个学生的成长`
            : "把班级、学生与课堂中的细小进步，有序地连接起来。"
        }
        actions={
          <>
            <Button icon={Plus} onClick={() => setClassDialog("new")}>
              新建班级
            </Button>
            {selectedClass && (
              <>
                <Button icon={Upload} onClick={() => setBulk(true)}>
                  导入名单
                </Button>
                <Button
                  tone="primary"
                  icon={Plus}
                  onClick={() => setStudentDialog("new")}
                >
                  添加学生
                </Button>
              </>
            )}
          </>
        }
      />
      <InlineError error={app.classesError} retry={app.refresh} />
      <InlineError error={op.error} />
      {!selectedClass && !showAll ? (
        <>
          <div className="toolbar">
            <span className="subtle">共 {app.classesTotal} 个班级</span>
            <Button tone="ghost" icon={Users} onClick={() => setShowAll(true)}>
              查看全部学生
            </Button>
          </div>
          {!app.classes.length ? (
            <Panel>
              <EmptyState
                icon={GraduationCap}
                title="从你的第一个班级开始"
                description="创建班级后，可以录入名单、安排座位，并将课堂记录关联到每一位学生。"
                action={
                  <Button
                    tone="primary"
                    icon={Plus}
                    onClick={() => setClassDialog("new")}
                  >
                    创建第一个班级
                  </Button>
                }
              />
            </Panel>
          ) : (
            <div className="class-grid">
              {app.classes.map((item) => (
                <button
                  key={item.id}
                  className="class-card"
                  onClick={() => app.setSelectedClassId(item.id)}
                >
                  <div className="class-symbol">
                    <GraduationCap size={22} strokeWidth={1.5} />
                  </div>
                  <ArrowUpRight className="class-arrow" />
                  <h2>{item.data.name}</h2>
                  <p className="subtle">
                    {[item.data.grade, item.data.subject]
                      .filter(Boolean)
                      .join(" · ") || "班级档案"}
                  </p>
                  <Badge tone={item.data.archived ? "" : "blue"}>
                    {item.data.archived ? "已归档" : "进入班级"}
                  </Badge>
                </button>
              ))}
            </div>
          )}

        </>
      ) : (
        <>
          <div className="toolbar">
            <div className="button-group">
              <Button
                tone="ghost"
                icon={ArrowLeft}
                onClick={() => {
                  app.setSelectedClassId("");
                  setShowAll(false);
                }}
              >
                全部班级
              </Button>
              {selectedClass && (
                <Button
                  tone="ghost"
                  icon={Pencil}
                  onClick={() => setClassDialog(selectedClass)}
                >
                  编辑班级
                </Button>
              )}
            </div>
            <SearchField
              label="搜索学生"
              placeholder="搜索姓名、学号或别名"
              value={query}
              onChange={setQuery}
            />
            {showAll && !selectedClass && (
              <Button
                tone="primary"
                icon={Plus}
                onClick={() => setStudentDialog("new")}
              >
                添加学生
              </Button>
            )}
          </div>
          <Panel>
            <div className="panel-header">
              <h2>
                学生名单{" "}
                <span className="subtle tiny">
                  · {students.data?.total || 0} 人
                </span>
              </h2>
              {selectedClass && (
                <TextLink
                  onClick={() => void app.navigate({ page: "classroom" })}
                >
                  进入教室
                </TextLink>
              )}
            </div>
            <InlineError error={students.error} retry={students.reload} />
            {students.loading && !students.data ? (
              <Loading />
            ) : !students.data?.items.length ? (
              <EmptyState
                icon={Users}
                title={query ? "没有找到这位学生" : "名单还没有录入"}
                description={
                  query
                    ? "试试其他姓名、学号或别名。"
                    : "可以逐个添加，也可以粘贴班级名单批量导入。"
                }
                action={
                  !query && (
                    <Button icon={Plus} onClick={() => setStudentDialog("new")}>
                      录入第一位学生
                    </Button>
                  )
                }
              />
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>学生</th>
                      <th>学号</th>
                      <th>别名 / 备注</th>
                      <th>关注</th>
                      <th aria-label="操作" />
                    </tr>
                  </thead>
                  <tbody>
                    {students.data.items.map((item) => (
                      <tr key={item.id}>
                        <td>
                          <div className="row">
                            <StudentAvatar item={item} size={30} />
                            <button
                              className="name"
                              onClick={() => setProfileId(item.id)}
                            >
                              {item.data.name}
                            </button>
                          </div>
                        </td>
                        <td>{item.data.number || "—"}</td>
                        <td>
                          <span className="tiny">
                            {item.data.aliases?.join("、") ||
                              item.data.note?.slice(0, 25) ||
                              "—"}
                          </span>
                        </td>
                        <td>
                          {item.data.focused ? (
                            <Badge tone="orange">重点关注</Badge>
                          ) : (
                            <span className="subtle tiny">常规</span>
                          )}
                        </td>
                        <td>
                          <div className="button-group">
                            <IconButton
                              icon={Pencil}
                              label={`编辑${item.data.name}`}
                              onClick={() => setStudentDialog(item)}
                            />
                            <IconButton
                              icon={Trash2}
                              danger
                              label={`删除${item.data.name}`}
                              onClick={() => void remove(item)}
                            />
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Pagination
              page={page}
              unit="人"
              total={students.data?.total}
              onChange={setPage}
            />
          </Panel>
        </>
      )}
      {classDialog && (
        <ClassEditor
          original={classDialog === "new" ? undefined : classDialog}
          onClose={() => setClassDialog(null)}
          onSaved={(id) => {
            setClassDialog(null);
            app.setSelectedClassId(id);
            app.refresh();
          }}
        />
      )}
      {studentDialog && (
        <StudentEditor
          original={studentDialog === "new" ? undefined : studentDialog}
          classId={app.selectedClassId}
          onClose={() => setStudentDialog(null)}
          onSaved={() => {
            setStudentDialog(null);
            app.refresh();
          }}
        />
      )}
      {bulk && selectedClass && (
        <RosterImport
          classEntity={selectedClass}
          onClose={() => setBulk(false)}
        />
      )}
      {profileId && (
        <StudentProfile id={profileId} onClose={() => setProfileId("")} />
      )}
    </>
  );
}

function ClassEditor({
  original,
  onClose,
  onSaved,
}: {
  original?: Entity<ClassData>;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const initial: ClassData = original?.data || {
    name: "",
    subject: "",
    grade: "",
    note: "",
    seatColumns: 6,
  };
  const [data, setData] = useState(initial);
  const close = useGuardedClose(
    JSON.stringify(data) !== JSON.stringify(initial),
    onClose,
  );
  const op = useOperation();
  const save = async () => {
    const result = await op.run(async () => {
      if (!data.name.trim()) throw new Error("请填写班级名称。");
      return putEntity("class", { ...data, name: data.name.trim() }, original);
    }, "班级已保存");
    if (result) onSaved(result.id);
  };
  return (
    <Dialog
      title={original ? "编辑班级" : "新建班级"}
      subtitle="一个清晰的班级档案，是课堂记录的起点。"
      onClose={() => void close()}
      busy={op.busy}
      footer={
        <>
          <Button onClick={() => void close()}>取消</Button>
          <Button tone="primary" busy={op.busy} onClick={() => void save()}>
            保存班级
          </Button>
        </>
      }
    >
      <div className="form-grid">
        <Field label="班级名称" className="full">
          <input
            aria-label="班级名称"
            value={data.name}
            onChange={(e) => setData({ ...data, name: e.target.value })}
            placeholder="例如：七年级三班"
            maxLength={80}
          />
        </Field>
        <Field label="年级">
          <input
            value={data.grade || ""}
            onChange={(e) => setData({ ...data, grade: e.target.value })}
            placeholder="七年级"
          />
        </Field>
        <Field label="学科">
          <input
            value={data.subject || ""}
            onChange={(e) => setData({ ...data, subject: e.target.value })}
            placeholder="数学"
          />
        </Field>
        <Field label="备注" className="full">
          <textarea
            value={data.note || ""}
            onChange={(e) => setData({ ...data, note: e.target.value })}
            placeholder="班级特点、教学安排等"
          />
        </Field>
        {original && (
          <label className="checkbox-label full">
            <input
              type="checkbox"
              checked={!!data.archived}
              onChange={(e) => setData({ ...data, archived: e.target.checked })}
            />
            归档此班级（保留全部历史资料）
          </label>
        )}
      </div>
      <InlineError error={op.error} />
    </Dialog>
  );
}

export function StudentEditor({
  original,
  classId = "",
  onClose,
  onSaved,
  nested = false,
}: {
  original?: Entity<StudentData>;
  classId?: string;
  onClose: () => void;
  onSaved: () => void;
  nested?: boolean;
}) {
  const app = useApp();
  const initial: StudentData = original?.data || {
    name: "",
    number: "",
    classIds: classId ? [classId] : [],
    aliases: [],
    note: "",
    focused: false,
  };
  const [data, setData] = useState(initial);
  const [aliases, setAliases] = useState(initial.aliases?.join("、") || "");
  const dirty =
    JSON.stringify(data) !== JSON.stringify(initial) ||
    aliases !== (initial.aliases?.join("、") || "");
  const close = useGuardedClose(dirty, onClose);
  const op = useOperation();
  const save = async () => {
    const result = await op.run(async () => {
      if (!data.name.trim()) throw new Error("请填写学生姓名。");
      if (!data.classIds.length) throw new Error("请至少选择一个班级。");
      return putEntity(
        "student",
        { ...data, name: data.name.trim(), aliases: tags(aliases) },
        original,
      );
    }, "学生档案已保存");
    if (result) onSaved();
  };
  return (
    <Dialog
      title={original ? "编辑学生档案" : "添加学生"}
      onClose={() => void close()}
      nested={nested}
      busy={op.busy}
      footer={
        <>
          <Button onClick={() => void close()}>取消</Button>
          <Button tone="primary" busy={op.busy} onClick={() => void save()}>
            保存学生
          </Button>
        </>
      }
    >
      <div className="form-grid">
        <Field label="学生姓名">
          <input
            aria-label="学生姓名"
            value={data.name}
            onChange={(e) => setData({ ...data, name: e.target.value })}
            placeholder="请输入姓名"
          />
        </Field>
        <Field label="学号">
          <input
            aria-label="学号"
            value={data.number || ""}
            onChange={(e) => setData({ ...data, number: e.target.value })}
            placeholder="选填"
          />
        </Field>
        <Field
          label="别名"
          className="full"
          hint="多个别名用顿号分隔，帮助整理时识别称呼。"
        >
          <input
            value={aliases}
            onChange={(e) => setAliases(e.target.value)}
            placeholder="小名、常用称呼"
          />
        </Field>
        <div className="field full">
          <span className="field-label">所属班级（可多选）</span>
          <div className="pills">
            {app.classes.map((item) => (
              <label key={item.id} className="checkbox-label pill">
                <input
                  type="checkbox"
                  checked={data.classIds.includes(item.id)}
                  onChange={(e) =>
                    setData({
                      ...data,
                      classIds: e.target.checked
                        ? [...data.classIds, item.id]
                        : data.classIds.filter((id) => id !== item.id),
                    })
                  }
                />
                {item.data.name}
              </label>
            ))}
            {!app.classes.length && (
              <p className="field-hint">请先创建班级，再录入学生。</p>
            )}
          </div>
        </div>
        <Field label="备注" className="full">
          <textarea
            value={data.note || ""}
            onChange={(e) => setData({ ...data, note: e.target.value })}
            placeholder="需要留意的学习情况或沟通备注"
          />
        </Field>
        <label className="checkbox-label full">
          <input
            type="checkbox"
            checked={!!data.focused}
            onChange={(e) => setData({ ...data, focused: e.target.checked })}
          />
          设为重点关注
        </label>
      </div>
      <InlineError error={op.error} />
    </Dialog>
  );
}

function RosterImport({
  classEntity,
  onClose,
}: {
  classEntity: Entity<ClassData>;
  onClose: () => void;
}) {
  const app = useApp();
  const [text, setText] = useState("");
  const close = useGuardedClose(!!text.trim(), onClose);
  const op = useOperation();
  const roster = lines(text).map((line) => {
    const cells = line
      .split(/[,，\t]+|\s{1,}/)
      .map((value) => value.trim())
      .filter(Boolean);
    return cells.length > 1
      ? {
          number: cells[0],
          name: cells[1],
          aliases: cells.slice(2),
          classIds: [classEntity.id],
        }
      : { name: cells[0], classIds: [classEntity.id], aliases: [] };
  });
  const save = async () => {
    const result = await op.run(async () => {
      if (!roster.length) throw new Error("请先粘贴名单。");
      if (roster.length > 200)
        throw new Error("每次最多导入 200 位学生，请分批导入。");
      return request("entity.batch", {
        operations: roster.map((data) => ({
          method: "entity.put",
          params: { kind: "student", data },
        })),
      });
    }, `已录入 ${roster.length} 位学生`);
    if (result) {
      app.refresh();
      onClose();
    }
  };
  return (
    <Dialog
      title="批量录入名单"
      subtitle={`将录入 ${classEntity.data.name} · 同名学生不会自动合并`}
      wide
      onClose={() => void close()}
      busy={op.busy}
      footer={
        <>
          <span className="footer-note">预览确认后一次保存，最多 200 位。</span>
          <Button onClick={() => void close()}>取消</Button>
          <Button tone="primary" busy={op.busy} onClick={() => void save()}>
            确认导入 {roster.length || ""} 位学生
          </Button>
        </>
      }
    >
      <Field
        label="粘贴学生名单"
        hint="一行一位：仅姓名，或“学号 姓名 别名”。支持表格复制、逗号和空格分隔。"
      >
        <textarea
          style={{ minHeight: 150 }}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={"01 林晓\n02 陈安\n03 周予"}
        />
      </Field>
      {roster.length > 0 && (
        <div className="table-wrap mt">
          <table className="data-table">
            <thead>
              <tr>
                <th>行</th>
                <th>学号</th>
                <th>姓名</th>
                <th>别名</th>
              </tr>
            </thead>
            <tbody>
              {roster.slice(0, 200).map((student, index) => (
                <tr key={index}>
                  <td>{index + 1}</td>
                  <td>{student.number || "—"}</td>
                  <td>{student.name}</td>
                  <td>{student.aliases.join("、") || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <InlineError error={op.error} />
    </Dialog>
  );
}

export function StudentProfile({
  id,
  onClose,
}: {
  id: string;
  onClose: () => void;
}) {
  const app = useApp();
  const student = useResource<Entity<StudentData> | null>(`student:${id}`, () =>
    request("entity.get", { id }),
  );
  const [tab, setTab] = useState<"events" | "todos" | "scores" | "collaboration">("events");
  const [page, setPage] = useState(0);
  const [editing, setEditing] = useState(false);
  const [providerId, setProviderId] = useState("");
  const [summaryDraft, setSummaryDraft] = useState<{
    summary: string;
    sources: string[];
  } | null>(null);
  const [shareSource, setShareSource] = useState("");
  const [source, setSource] = useState<Entity | null>(null);
  const op = useOperation();
  const [tag, setTag] = useState("");
  const observationTag = useDebounced(tag.trim());
  useEffect(() => setPage(0), [observationTag]);
  const events = useEntities<EventData>("event", {
    studentId: id,
    filters: observationTag ? { observationTag } : undefined,
    limit: 20,
    offset: tab === "events" ? page * 20 : 0,
  });
  const todos = useEntities<TodoData>("todo", {
    studentId: id,
    limit: 20,
    offset: tab === "todos" ? page * 20 : 0,
  });
  const scores = useEntities<ScoreData>("score", {
    studentId: id,
    limit: 20,
    offset: tab === "scores" ? page * 20 : 0,
  });
  const close = useGuardedClose(!!summaryDraft, onClose);
  const item = student.data;
  const summarize = async () => {
    const result = await op.run(() =>
      request<{ summary: string; sources: string[] }>("students.summarize", {
        studentId: id,
        ...(providerId ? { providerId } : {}),
      }),
    );
    if (result) setSummaryDraft(result);
  };
  const saveSummary = async () => {
    if (!item || !summaryDraft) return;
    const result = await op.run(
      () =>
        putEntity(
          "student",
          {
            ...item.data,
            summary: summaryDraft.summary,
            summaryAt: new Date().toISOString(),
            summarySources: summaryDraft.sources,
          },
          item,
        ),
      "学生小结已确认保存",
    );
    if (result) {
      setSummaryDraft(null);
      app.refresh();
    }
  };
  const viewSource = async (sourceId: string) => {
    const entity = await op.run(() =>
      request<Entity | null>("entity.get", { id: sourceId }),
    );
    if (entity) setSource(entity);
  };
  return (
    <Dialog
      title={item ? `${item.data.name} · 学生档案` : "学生档案"}
      wide
      onClose={() => void close()}
    >
      {student.loading && !item ? (
        <Loading />
      ) : !item ? (
        <InlineError error={student.error || "该学生不存在或已被删除。"} />
      ) : (
        <>
          <div className="student-header" style={{ padding: "0 0 23px" }}>
            <StudentAvatar item={item} size={62} />
            <div className="grow">
              <h2>{item.data.name}</h2>
              <div className="student-meta">
                <span>学号 {item.data.number || "未设置"}</span>
                <span>
                  {item.data.classIds
                    .map(
                      (classId) =>
                        app.classes.find((c) => c.id === classId)?.data.name ||
                        "其他班级",
                    )
                    .join("、")}
                </span>
              </div>
              {item.data.aliases?.length ? (
                <p className="field-hint">
                  别名：{item.data.aliases.join("、")}
                </p>
              ) : null}
            </div>
            <Button small icon={Pencil} onClick={() => setEditing(true)}>
              编辑档案
            </Button>
          </div>
          <div className="metadata-grid">
            <div className="metadata-item">
              <span>{observationTag ? "标签匹配观察" : "成长观察"}</span>
              <strong>{events.data?.total ?? "—"}</strong>
            </div>
            <div className="metadata-item">
              <span>跟进事项</span>
              <strong>{todos.data?.total ?? "—"}</strong>
            </div>
            <div className="metadata-item">
              <span>测评记录</span>
              <strong>{scores.data?.total ?? "—"}</strong>
            </div>
          </div>
          {item.data.note && (
            <p className="student-note mt">{item.data.note}</p>
          )}
          <div className="panel padded mt">
            <div className="row between">
              <h3>阶段小结</h3>
              <Badge tone="blue">教师确认后保存</Badge>
            </div>
            {summaryDraft ? (
              <>
                <Field label="小结草稿">
                  <textarea
                    className="mt-sm"
                    value={summaryDraft.summary}
                    onChange={(e) =>
                      setSummaryDraft({
                        ...summaryDraft,
                        summary: e.target.value,
                      })
                    }
                    style={{ minHeight: 150 }}
                  />
                </Field>
                <div className="row wrap mt-sm">
                  <span className="subtle tiny">
                    依据 {summaryDraft.sources.length} 条材料
                  </span>
                  {summaryDraft.sources.map((sourceId, index) => (
                    <Button
                      small
                      key={sourceId}
                      onClick={() => void viewSource(sourceId)}
                    >
                      来源 {index + 1}
                    </Button>
                  ))}
                </div>
                <div className="button-group mt">
                  <Button small onClick={() => setSummaryDraft(null)}>
                    放弃草稿
                  </Button>
                  <Button
                    small
                    tone="primary"
                    icon={Check}
                    busy={op.busy}
                    onClick={() => void saveSummary()}
                  >
                    确认保存小结
                  </Button>
                </div>
              </>
            ) : (
              <>
                <p className="subtle mt-sm" style={{ whiteSpace: "pre-wrap" }}>
                  {item.data.summary ||
                    "课堂观察积累后，可以生成带有材料来源的小结，再由你校对保存。"}
                </p>
                {item.data.summaryAt && (
                  <p className="field-hint">
                    确认于 {displayDate(item.data.summaryAt, true)}
                  </p>
                )}
                {item.data.summarySources?.length ? (
                  <div className="pills mt-sm">
                    {item.data.summarySources.map((sourceId, index) => (
                      <Button
                        small
                        key={sourceId}
                        onClick={() => void viewSource(sourceId)}
                      >
                        小结依据 {index + 1}
                      </Button>
                    ))}
                  </div>
                ) : null}
                <div className="split-fields mt">
                  <ProviderSelect
                    capability="text"
                    value={providerId}
                    onChange={setProviderId}
                  />
                  <Button
                    icon={Sparkles}
                    busy={op.busy}
                    onClick={() => void summarize()}
                  >
                    生成小结
                  </Button>
                </div>
              </>
            )}
          </div>
          <InlineError error={op.error} />
          <div className="mt">
            <Tabs
              options={[
                { id: "events", label: "成长观察" },
                { id: "collaboration", label: "教师协作" },
                { id: "todos", label: "跟进事项" },
                { id: "scores", label: "测评与错题" },
              ]}
              value={tab}
              onChange={(value) => {
                setTab(value);
                setPage(0);
              }}
            />
          </div>
          <div className="mt">
            {tab === "collaboration" ? <CollaborationInbox studentId={id} /> : tab === "events" ? (
              <>
                <ObservationTagFilter value={tag} onChange={setTag} />
                <InlineError error={events.error} />
                {!events.data?.items.length ? (
                  <EmptyState
                    compact
                    icon={BookOpen}
                    title={observationTag ? "没有匹配标签的观察" : "还没有已确认的观察"}
                    description={observationTag ? "清除标签可查看全部成长观察。" : "在课堂记录中整理并确认后，相关材料会出现在这里。"}
                  />
                ) : (
                  <div className="timeline">
                    {events.data.items.map((event) => (
                      <div className="timeline-item" key={event.id}>
                        <p className="timeline-content">{event.data.summary}</p>
                        <div className="timeline-meta">
                          <span>
                            {displayDate(
                              event.data.occurredAt || event.updatedAt,
                              true,
                            )}
                          </span>
                          {event.data.tags?.map((tag) => (
                            <button type="button" className="timeline-tag" key={tag} aria-label={`按标签筛选：${tag}`} onClick={() => setTag(tag)}>{tag}</button>
                          ))}
                          {isShareableObservation(event.data) && (
                            <TextLink onClick={() => setShareSource(event.id)}>分享给班主任</TextLink>
                          )}
                          {event.data.recordId && (
                            <TextLink
                              onClick={() =>
                                void viewSource(event.data.recordId!)
                              }
                            >
                              查看原始记录
                            </TextLink>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                <Pagination
                  page={page}
                  unit="条"
                  total={events.data?.total}
                  pageSize={20}
                  onChange={setPage}
                />
              </>
            ) : tab === "todos" ? (
              <>
                <InlineError error={todos.error} />
                {todos.data?.items.map((todo) => (
                  <div
                    className={`list-row ${todo.data.done ? "completed" : ""}`}
                    key={todo.id}
                  >
                    <CheckButton
                      label={todo.data.done ? "标记未完成" : "完成待办"}
                      checked={todo.data.done}
                      onClick={() => {
                        void op
                          .run(() =>
                            putEntity(
                              "todo",
                              { ...todo.data, done: !todo.data.done },
                              todo,
                            ),
                          )
                          .then(app.refresh);
                      }}
                    />
                    <span className="row-title grow">{todo.data.content}</span>
                    {todo.data.dueAt && (
                      <Badge>{displayDate(todo.data.dueAt)}</Badge>
                    )}
                  </div>
                ))}
                {!todos.data?.items.length && (
                  <EmptyState
                    compact
                    icon={ClipboardList}
                    title="暂无跟进事项"
                    description="确认观察时可一并创建待办，也可从待办页面手动添加。"
                  />
                )}
                <Pagination
                  page={page}
                  unit="条"
                  total={todos.data?.total}
                  pageSize={20}
                  onChange={setPage}
                />
              </>
            ) : (
              <>
                <InlineError error={scores.error} />
                {scores.data?.items.map((score) => (
                  <div className="list-row" key={score.id}>
                    <div className="row-main">
                      <div className="row-title">
                        {score.data.score} / {score.data.maxScore || "—"} 分
                      </div>
                      <p className="row-subtitle">
                        {score.data.comment || "暂无教师评语"} ·{" "}
                        {displayDate(score.updatedAt)}
                      </p>
                      {score.data.wrongQuestionIds?.length ? (
                        <p className="field-hint">
                          {score.data.wrongQuestionIds.length} 道错题：
                          {score.data.wrongQuestionIds.map(
                            (questionId, index) => (
                              <Button
                                small
                                tone="ghost"
                                key={questionId}
                                onClick={() => void viewSource(questionId)}
                              >
                                查看第 {index + 1} 题
                              </Button>
                            ),
                          )}
                        </p>
                      ) : null}
                    </div>
                    <Button
                      small
                      onClick={() => {
                        void app.navigate({
                          page: "assessments",
                          id: score.data.assessmentId,
                        });
                      }}
                    >
                      查看测评
                    </Button>
                  </div>
                ))}
                {!scores.data?.items.length && (
                  <EmptyState
                    compact
                    icon={GraduationCap}
                    title="暂无测评记录"
                    description="录入成绩并关联这位学生后，即可查看表现和错题。"
                  />
                )}
                <Pagination
                  page={page}
                  unit="条"
                  total={scores.data?.total}
                  pageSize={20}
                  onChange={setPage}
                />
              </>
            )}
          </div>
          {editing && (
            <StudentEditor
              original={item}
              nested
              onClose={() => setEditing(false)}
              onSaved={() => {
                setEditing(false);
                app.refresh();
              }}
            />
          )}
          {shareSource && <ShareObservationDialog sourceId={shareSource} onClose={() => setShareSource("")} nested />}
          {source && (
            <Dialog
              title="原始材料"
              nested
              onClose={() => setSource(null)}
              subtitle={`更新于 ${displayDate(source.updatedAt, true)}`}
            >
              <div className="source-detail">
                {String(
                  source.data.text ||
                    source.data.stem ||
                    source.data.summary ||
                    source.data.content ||
                    "材料没有可显示的文字。",
                )}
              </div>
              {source.kind === "record" && (
                <Button
                  className="mt"
                  onClick={() => {
                    void app.navigate({ page: "records", id: source.id });
                  }}
                >
                  进入记录详情
                </Button>
              )}
            </Dialog>
          )}
        </>
      )}
    </Dialog>
  );
}
