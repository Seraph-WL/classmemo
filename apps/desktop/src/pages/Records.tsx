import { observationPrompt } from "../model-prompts";
import { PromptActions } from "../components/PromptActions";
import { assistantSvg, emptyRecordListTitle, recordStatusLabel } from "@classmemo/shared";
import { useEffect, useRef, useState } from "react";
import {
  Check,
  FileAudio,
  FileImage,
  FilePenLine,
  FileText,
  Info,
  Mic,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Square,
  Trash2,
} from "lucide-react";
import type {
  Entity,
  ListResult,
  MicrophoneAccess,
  StudentData,
  ObservationDraft,
  EventData,
  OrganizeResult,
  RecordData,
  Task,
} from "@classmemo/shared";
import {
  bridge,
  displayDate,
  lines,
  putEntity,
  request,
  shortText,
  tags,
} from "../api";
import { useApp } from "../app-context";
import {
  useDebounced,
  useEntities,
  useGuardedClose,
  useLinkedEntity,
  useOperation,
} from "../hooks";
import {
  AttachmentView,
  ClassSelect,
  ProviderSelect,
  SpeakButton,
  StudentSelect,
  TaskCard,
} from "../components/controls";
import {
  Badge,
  Button,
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

import { RecordFileImport } from "../components/RecorderImport";
import { ObservationTagFilter, ObservationTagPicker } from "../components/ObservationTags";

export function RecordsPage() {
  const app = useApp();
  const searchInput = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(app.route.query || "");
  const search = useDebounced(query);
  const tagInput = useRef<HTMLInputElement>(null);
  const [tag, setTag] = useState("");
  const observationTag = useDebounced(tag.trim());
  const [page, setPage] = useState(0);
  const [filter, setFilter] = useState<
    "all" | "draft" | "pending" | "confirmed"
  >(app.route.action === "pending" ? "pending" : app.route.action === "draft" ? "draft" : "all");
  const [editor, setEditor] = useState<Entity<RecordData> | "new" | null>(
    app.route.action === "new" ? "new" : null,
  );
  const [recordingSetup, setRecordingSetup] = useState(false);
  const op = useOperation();
  const records = useEntities<RecordData>("record", {
    classId: app.selectedClassId || undefined,
    studentId: app.route.studentId || undefined,
    query: search || undefined,
    filters: { ...(filter !== "all" && { status: filter }), ...(observationTag && { observationTag }) },
    limit: 30,
    offset: page * 30,
  });
  useEffect(() => {
    setPage(0);
  }, [search, app.selectedClassId, app.route.studentId, filter, observationTag]);
  useEffect(() => {
    if (app.route.action === "new") setEditor("new");
    if (app.route.action === "record") setRecordingSetup(true);
  }, [app.route]);
  useLinkedEntity<RecordData>(app.route.id, item => setEditor(current => current ?? item), ["record"]);
  const remove = async (item: Entity<RecordData>) => {
    if (
      !(await app.confirm({
        title: "删除这条记录？",
        message:
          "记录将移入回收站。已归档的观察会保留来源关联，恢复后可继续查看。",
        confirmLabel: "删除记录",
        danger: true,
      }))
    )
      return;
    if (
      await op.run(
        () =>
          request("entity.delete", {
            id: item.id,
            expectedRevision: item.revision,
          }),
        "记录已移入回收站",
      )
    )
      app.refresh();
  };
  const getImportContext = async () => {
    const classId = app.selectedClassId || undefined;
    const [studentId] = app.route.studentId ? await studentsInClass([app.route.studentId], classId) : [];
    return { classId, studentId };
  };
  const activeTasks = app.tasks
    .filter(
      (task) =>
        /audio|transcri|asr/i.test(task.kind) &&
        ["queued", "running", "failed"].includes(task.status),
    )
    .slice(0, 3);
  return (
    <>
      <PageHeader
        title="课堂记录"
        description={app.classes.find(item => item.id === app.selectedClassId)?.data.name || "全部班级"}
        actions={
          <>
            <RecordFileImport kind="photo" onOpen={setEditor} getContext={getImportContext} />
            <RecordFileImport kind="audio" onOpen={setEditor} getContext={getImportContext} />
            <Button icon={Mic} onClick={() => setRecordingSetup(true)}>
              开始录音
            </Button>
            <Button tone="primary" icon={Plus} onClick={() => setEditor("new")}>
              新建文字记录
            </Button>
          </>
        }
      />
      <div className="toolbar">
        <Tabs
          options={[
            { id: "all", label: "全部记录" },
            { id: "draft", label: "草稿" },
            { id: "pending", label: "待确认" },
            { id: "confirmed", label: "已归档" },
          ]}
          value={filter}
          onChange={setFilter}
        />
        {!app.route.studentId && app.classes.length > 0 && (
          <select
            className="todo-class-filter"
            aria-label="筛选班级"
            value={app.selectedClassId}
            onChange={(event) => app.setSelectedClassId(event.target.value)}
          >
            <option value="">全部班级</option>
            {app.classes.map((item) => (
              <option key={item.id} value={item.id}>
                {item.data.name}
              </option>
            ))}
          </select>
        )}
        <ObservationTagFilter inputRef={tagInput} value={tag} onChange={setTag} />
        <SearchField inputRef={searchInput}
          label="搜索记录"
          placeholder="搜索标题或记录内容"
          value={query}
          onChange={setQuery}
        />
      </div>
      <InlineError error={op.error} />
      {activeTasks.length > 0 && (
        <div className="mb">
          {activeTasks.map((task) => (
            <TaskCard key={task.id} task={task} />
          ))}
        </div>
      )}
      <Panel>
        <ResourceBody resource={records}>{({ items }) => items.length ? (
          items.map((item) => (
            <div className="record-card" key={item.id}>
              <div className="list-icon">
                {item.data.attachmentKind === "photo" ? <FileImage /> : item.data.source === "text" ? <FileText /> : <FileAudio />}
              </div>
              <div className="grow">
                <div className="row between">
                  <button
                    className="record-title"
                    aria-label={`打开记录：${item.data.title || "课堂记录"}`}
                    onClick={() => setEditor(item)}
                  >
                    {item.data.title || "课堂记录"}
                  </button>
                  <Badge
                    tone={item.data.status === "confirmed" ? "green" : "orange"}
                  >
                    {recordStatusLabel(item.data)}
                  </Badge>
                </div>
                <p className="record-preview">
                  {item.data.text ||
                    item.data.transcript ||
                    (item.data.attachmentKind === "photo" ? "打开记录查看原图或补充说明。" : "打开记录查看音频与转写。")}
                </p>
                <div className="row between mt-sm">
                  <div className="row-subtitle">
                    {displayDate(item.updatedAt, true)}
                    <span>
                      {" "}
                      ·{" "}
                      {item.data.attachmentKind === "photo" ? "照片记录" : item.data.source === "text"
                        ? "文字记录"
                        : item.data.source === "recording"
                          ? "课堂录音"
                          : "导入音频"}
                    </span>
                    {item.data.classId && (
                      <span>
                        {" "}
                        ·{" "}
                        {app.classes.find((c) => c.id === item.data.classId)
                          ?.data.name || "关联班级"}
                      </span>
                    )}
                  </div>
                  <IconButton
                    icon={Trash2}
                    danger
                    label={`删除记录：${item.data.title || "课堂记录"}`}
                    onClick={() => void remove(item)}
                  />
                </div>
              </div>
            </div>
          ))
        ) : search.trim() || observationTag ? (
          <FilteredEmpty focusTarget={search.trim() ? searchInput : tagInput} title="没有找到相关记录" resetLabel={observationTag ? (search.trim() ? "清除搜索和标签" : "清除标签") : "清除搜索"}
            onReset={() => { setQuery(""); setTag(""); }} />
        ) : (
          <EmptyState
            icon={FilePenLine}
            title={emptyRecordListTitle[filter]}
            description={
              filter === "pending" ? "保存了观察草稿的记录会出现在这里。" : "文字、录音和照片都可以先存到本机，课后再整理。"
            }
            action={
              filter === "all" && <Button
                tone="primary"
                icon={Plus}
                onClick={() => setEditor("new")}
              >
                写下第一条记录
              </Button>
            }
          />
        )}</ResourceBody>
        <Pagination
          page={page}
          unit="条"
          total={records.data?.total}
          onChange={setPage}
        />
      </Panel>
      {editor && (
        <RecordEditor
          key={editor === "new" ? "new" : editor.id}
          original={editor === "new" ? undefined : editor}
          onClose={() => setEditor(null)}
        />
      )}
      {recordingSetup && (
        <RecordingDialog onClose={() => setRecordingSetup(false)} />
      )}
    </>
  );
}

async function studentsInClass(ids: string[], classId?: string) {
  if (!classId || !ids.length) return ids;
  const wanted = new Set(ids), members = new Set<string>();
  for (let offset = 0; ;) {
    const page = await request<ListResult<StudentData>>("entity.list", { kind: "student", classId, limit: 500, offset });
    for (const student of page.items) if (wanted.has(student.id)) members.add(student.id);
    offset += page.items.length;
    if (members.size === wanted.size || offset >= page.total) break;
    if (!page.items.length) throw Error("班级名单已变化，请重新选择班级。");
  }
  return ids.filter(id => members.has(id));
}

export function mergeRecordEdit(base: RecordData, edit: RecordData, latest: RecordData): RecordData | undefined {
  const merged = { ...latest };
  const local = Object.keys({ ...base, ...edit }) as (keyof RecordData)[];
  for (const field of local) {
    const before = JSON.stringify(base[field]), value = JSON.stringify(edit[field]), remote = JSON.stringify(latest[field]);
    if (value === before || value === remote) continue;
    // The completed transcript remains available separately even when a teacher has corrected the body.
    const transcribed = field === "text" && !!latest.attachmentId && latest.transcript === latest.text;
    if ((before !== remote && !transcribed) || (field === "observationDraft" && latest.status === "confirmed")) return;
    Object.assign(merged, { [field]: edit[field] });
  }
  return merged;
}

export function RecordEditor({
  onArchived,
  original,
  onClose,
}: {
  original?: Entity<RecordData>;
  onArchived?: () => void;
  onClose: () => void;
}) {
  const app = useApp();
  const [entity, setEntity] = useState(original);
  const blank: RecordData = {
    title: "",
    text: "",
    source: "text",
    status: "draft",
    classId: app.selectedClassId || undefined,
    studentIds: app.route.studentId ? [app.route.studentId] : undefined,
  };
  const [initial] = useState(original?.data || blank);
  const [data, setData] = useState<RecordData>(initial);
  const [providerId, setProviderId] = useState("");
  const canOrganize = app.providers.some(p => p.enabled && p.capabilities.includes("text"));
  const [asrProviderId, setAsrProviderId] = useState("");
  const observations = data.observationDraft?.observations || [];
  const organizeSummary = data.observationDraft?.summary;
  const setObservations = (update: (items: ObservationDraft[]) => ObservationDraft[]) => {
    setData(current => {
      const next = update(current.observationDraft?.observations || []);
      return { ...current, observationDraft: next.length ? { ...current.observationDraft, observations: next } : undefined };
    });
  };
  const [externalChange, setExternalChange] = useState(false);
  const op = useOperation();
  const dirty = JSON.stringify(data) !== JSON.stringify(entity?.data || initial);
  const close = useGuardedClose(dirty, onClose);
  useEffect(
    () =>
      app.subscribeEvent((event) => {
        const taskRecord =
          typeof event.task?.result === "object" &&
          event.task.result &&
          "recordId" in event.task.result
            ? String(event.task.result.recordId)
            : "";
        if (
          entity &&
          (event.recordId === entity.id || taskRecord === entity.id) &&
          ["audio.transcript", "task.updated"].includes(event.type)
        )
          setExternalChange(true);
      }),
    [app.subscribeEvent, entity?.id],
  );
  const persist = async () => {
    if (!data.text.trim() && !data.attachmentId)
      throw new Error("请先输入记录内容。");
    const saved = await putEntity(
      "record",
      { ...data, title: data.title?.trim() || "课堂记录" },
      entity,
    ).catch(error => {
      if (/revision conflict/i.test(String(error))) setExternalChange(true);
      throw error;
    });
    setEntity(saved);
    setData(saved.data);
    app.refresh();
    return saved;
  };
  const changeClass = (classId: string) => op.run(async () => {
    const linked = [...new Set([...(data.studentIds || []), ...observations.flatMap(o => o.studentId ? [o.studentId] : [])])];
    const kept = new Set(await studentsInClass(linked, classId));
    setData(current => ({ ...current, classId: classId || undefined,
      studentIds: current.studentIds?.filter(id => kept.has(id)),
      observationDraft: current.observationDraft && { ...current.observationDraft,
        observations: current.observationDraft.observations.map(o => o.studentId && !kept.has(o.studentId) ? { ...o, studentId: undefined } : o) },
    }));
    if (kept.size < linked.length) app.toast("已移除其他班级的学生关联，观察内容和跟进事项已保留。");
  });
  const save = async () => {
    if (await op.run(persist, observations.length ? "记录与待核对的观察草稿已保存" : "原始记录已保存到本地")) onClose();
  };
  const organize = async () => {
    if (observations.length && !(await app.confirm({
      title: "重新整理观察草稿？",
      message: "新的整理结果会替换当前草稿中的观察和跟进内容。",
      cancelLabel: "继续编辑",
      confirmLabel: "重新整理",
    }))) return;
    const result = await op.run(async () => {
      const saved =
        !entity || JSON.stringify(data) !== JSON.stringify(entity.data)
          ? await persist()
          : entity;
      return request<OrganizeResult>("records.organize", {
        recordId: saved.id,
        ...(providerId ? { providerId } : {}),
      });
    });
    if (result) {
      if (result.observations?.length) {
        setData(current => ({ ...current, observationDraft: { observations: result.observations, summary: result.summary } }));
      } else {
        app.toast(observations.length ? "本次整理未发现新观察，已保留原草稿。" : "整理完成，未发现可归档的观察。你可以手动添加。");
      }
    }
  };
  const confirm = async () => {
    const result = await op.run(async () => {
      if (
        !observations.length ||
        observations.some((item) => !item.summary.trim())
      )
        throw new Error("请为每条观察填写内容。");
      const saved =
        !entity || JSON.stringify(data) !== JSON.stringify(entity.data)
          ? await persist()
          : entity;
      return request<{
        record: Entity<RecordData>;
        events: Entity[];
        todos: Entity[];
      }>("records.confirm", {
        recordId: saved.id,
        expectedRevision: saved.revision,
        observations: observations.map((item) => ({
          ...item,
          summary: item.summary.trim(),
          studentId: item.studentId || undefined,
          todos: item.todos?.map(content => content.trim()).filter(Boolean),
        })),
      });
    });
    if (result) {
      setEntity(result.record);
      setData(result.record.data);
      app.refresh();
      app.toast(
        `已归档 ${result.events.length} 条观察、${result.todos.length} 项跟进`,
      );
      onArchived?.();
    }
  };
  const reloadRecord = async () => {
    if (!entity) return;
    await op.run(async () => {
      const fresh = await request<Entity<RecordData> | null>("entity.get", { id: entity.id });
      if (!fresh || fresh.deletedAt) throw Error("这条记录已被删除。当前草稿仍在编辑框中。");
      const merged = mergeRecordEdit(entity.data, data, fresh.data);
      if (!merged && !(await app.confirm({
        title: "同一处内容已在两端修改",
        message: "读取最新版本会替换本机未保存的内容。可先取消并复制需要保留的文字。",
        cancelLabel: "继续编辑",
        confirmLabel: "放弃本机修改并读取",
        danger: true,
      }))) return;
      setEntity(fresh);
      setData(merged || fresh.data);
      setExternalChange(false);
      if (merged && dirty) app.toast("已读取更新并保留本机修改。");
    });
  };
  const updateObservation = (
    index: number,
    update: Partial<ObservationDraft>,
  ) =>
    setObservations((all) =>
      all.map((item, i) => (i === index ? { ...item, ...update } : item)),
    );
  const retryTranscribe = async () => {
    if (!data.attachmentId) return;
    const result = await op.run(
      async () => {
        const saved = !entity || JSON.stringify(data) !== JSON.stringify(entity.data) ? await persist() : entity;
        return request<Task>("audio.import", {
          recordId: saved.id,
          attachmentId: saved.data.attachmentId,
          ...(asrProviderId ? { providerId: asrProviderId } : {}),
        });
      },
      "原始录音已加入转写任务",
    );
    if (result) app.refresh();
  };
  return (
    <Dialog
      title={original ? "记录详情" : "新建文字记录"}
      subtitle={
        entity
          ? `本地保存 · ${displayDate(entity.updatedAt, true)}`
          : "保存后可以继续补充观察。"
      }
      wide
      onClose={() => void close()}
      busy={op.busy}
      footer={
        <>
          <span className="footer-note">
            {data.status === "confirmed"
              ? "已归档"
              : canOrganize ? "AI 整理结果需要教师确认" : "记录保存在本机"}
          </span>
          <Button onClick={() => void close()}>关闭</Button>
          <Button
            tone="primary"
            icon={Save}
            busy={op.busy}
            disabled={!!original && !dirty}
            onClick={() => void save()}
          >
            保存记录
          </Button>
        </>
      }
    >
      {externalChange && (
        <div className="info-box mb">
          <Info />
          <span className="grow">这条记录有更新。读取后可继续核对本机修改。</span>
          <Button small icon={RefreshCw} onClick={() => void reloadRecord()}>
            读取更新
          </Button>
        </div>
      )}
      <div className="form-grid">
        <Field label="记录标题">
          <input
            value={data.title || ""}
            onChange={(e) => setData({ ...data, title: e.target.value })}
            placeholder="课堂记录"
          />
        </Field>
        <ClassSelect
          value={data.classId || ""}
          onChange={classId => void changeClass(classId)}
        />
        {(data.studentIds?.length || 0) > 1 ? (
          <div className="field"><span className="field-label">关联学生</span><span className="subtle">已关联 {data.studentIds!.length} 名学生</span></div>
        ) : (
          <StudentSelect
            classId={data.classId}
            value={data.studentIds?.[0] || ""}
            onChange={(studentId) => setData({ ...data, studentIds: studentId ? [studentId] : undefined })}
          />
        )}
        <Field label="记录内容" className="full">
          <textarea
            className="record-editor"
            aria-label="记录内容"
            value={data.text}
            onChange={(e) => setData({ ...data, text: e.target.value })}
            placeholder="今天课堂上发生了什么？学生的提问、互动、一个值得留意的进步…"
          />
        </Field>
      </div>
      {data.attachmentId && data.attachmentKind === "photo" && <AttachmentView id={data.attachmentId} />}
      {data.attachmentId && data.attachmentKind !== "photo" && (
        <>
          <AttachmentView id={data.attachmentId} />
          {data.fileModifiedAt && <p className="field-hint">原文件修改时间 · {displayDate(data.fileModifiedAt, true)}</p>}
            <div className="split-fields mt">
              <ProviderSelect
                capability="asr"
                value={asrProviderId}
                onChange={setAsrProviderId}
              />
              <Button
                icon={RefreshCw}
                busy={op.busy}
                disabled={app.tasks.some(task => ["running", "queued"].includes(task.status) && task.kind === "audio.transcribe" && task.result && typeof task.result === "object" && "recordId" in task.result && task.result.recordId === entity?.id)}
                onClick={() => void retryTranscribe()}
              >
                {data.transcript ? "重新转写原始音频" : "转写原始录音"}
              </Button>
            </div>
          {data.transcript && data.transcript !== data.text && <Panel padded className="mt"><h3>最新转写</h3><p className="subtle mt" style={{ whiteSpace: "pre-wrap" }}>{data.transcript}</p><Button small className="mt" onClick={async () => { if (await app.confirm({ title: "采用最新转写？", message: "这会替换当前编辑框中的正文。原始音频和已归档观察仍保留。", confirmLabel: "采用转写" })) setData({ ...data, text: data.transcript || "" }); }}>采用最新转写为正文</Button></Panel>}
        </>
      )}
      <InlineError error={op.error} />
      {entity && <ArchivedObservations recordId={entity.id} />}
      {data.status === "confirmed" ? (
        <>
          <div className="info-box mt">
            <Check />这条记录已经确认归档。修改原文后，已归档的观察仍保留确认时的内容。
          </div>
        </>
      ) : (
        <>
          <div className={canOrganize ? "split-fields mt" : "record-actions mt"}>
            {canOrganize && (
              <ProviderSelect
                capability="text"
                value={providerId}
                onChange={setProviderId}
              />
            )}
            <Button
              icon={Plus}
              onClick={() =>
                setObservations((all) => [...all, { summary: "", todos: [] }])
              }
            >
              手动添加观察
            </Button>
            {canOrganize && <Button
              tone="soft"
              icon={Sparkles}
              busy={op.busy}
              onClick={() => void organize()}
            >
              AI 整理
            </Button>}
            <div className={canOrganize ? "button-group full" : "button-group record-ai-options"}>
              {!canOrganize && <span>未配置文本模型</span>}
              <PromptActions configureLabel={canOrganize ? undefined : "去配置"} disabled={op.busy} failed={!!op.error} prompt={() => observationPrompt(data.text || data.transcript || "")}/>
            </div>
          </div>
          {observations.length > 0 && (
            <section className="mt">
              <div className="row between">
                <h3>
                  整理草稿{" "}
                  <span className="subtle tiny">
                    · {observations.length} 条观察
                  </span>
                </h3>
                <Badge tone="orange">待教师确认</Badge>
              </div>
              {organizeSummary && (
                <p className="subtle mt-sm">{organizeSummary}</p>
              )}
              <p className="field-hint">
                请核对学生归属。未明确关联的观察保留候选姓名，不自动写入某位学生的档案。
              </p>
              {observations.map((observation, index) => (
                <div className="observation" key={index}>
                  <div className="observation-header">
                    <span className="observation-number">
                      观察 {String(index + 1).padStart(2, "0")}
                    </span>
                    <IconButton
                      icon={Trash2}
                      label={`移除观察 ${index + 1}`}
                      danger
                      onClick={() =>
                        setObservations((all) =>
                          all.filter((_, i) => i !== index),
                        )
                      }
                    />
                  </div>
                  <div className="form-grid">
                    <div className="full">
                      <StudentSelect
                        label={`关联学生 ${index + 1}`}
                        classId={data.classId}
                        value={observation.studentId || ""}
                        onChange={(studentId) =>
                          updateObservation(index, {
                            studentId: studentId || undefined,
                          })
                        }
                      />
                    </div>
                    <Field label={`候选姓名 ${index + 1}`}>
                      <input
                        value={observation.candidateName || ""}
                        onChange={(e) =>
                          updateObservation(index, {
                            candidateName: e.target.value,
                          })
                        }
                        placeholder="姓名有歧义时保留"
                      />
                    </Field>
                    <Field label={`观察倾向 ${index + 1}`}>
                      <select
                        value={observation.sentiment || "neutral"}
                        onChange={(e) =>
                          updateObservation(index, {
                            sentiment: e.target
                              .value as ObservationDraft["sentiment"],
                          })
                        }
                      >
                        <option value="neutral">中性观察</option>
                        <option value="positive">积极表现</option>
                        <option value="negative">需要关注</option>
                      </select>
                    </Field>
                    <Field label={`观察内容 ${index + 1}`} className="full">
                      <textarea
                        aria-label={`观察内容 ${index + 1}`}
                        value={observation.summary}
                        onChange={(e) =>
                          updateObservation(index, { summary: e.target.value })
                        }
                      />
                    </Field>
                    <ObservationTagPicker number={index + 1} value={observation.tags}
                      onChange={value => updateObservation(index, { tags: value })} />
                    <Field label={`关注程度 ${index + 1}`}>
                      <select
                        value={observation.severity || "low"}
                        onChange={(e) =>
                          updateObservation(index, {
                            severity: e.target
                              .value as ObservationDraft["severity"],
                          })
                        }
                      >
                        <option value="low">日常观察</option>
                        <option value="mid">需要跟进</option>
                        <option value="high">优先跟进</option>
                      </select>
                    </Field>
                    <Field
                      label={`后续跟进 ${index + 1}`}
                      className="full"
                      hint="一行一项，确认后进入待办。"
                    >
                      <textarea
                        value={observation.todos?.join("\n") || ""}
                        onChange={(e) =>
                          updateObservation(index, {
                            todos: e.target.value.split("\n"),
                          })
                        }
                        placeholder="例如：下周了解学习方法的使用情况"
                      />
                    </Field>
                  </div>
                </div>
              ))}
              <div className="row between mt">
                <span className="subtle tiny">
                  原始记录、观察和待办会保持关联。
                </span>
                <Button
                  tone="primary"
                  icon={Check}
                  busy={op.busy}
                  onClick={() => void confirm()}
                >
                  确认归档
                </Button>
              </div>
            </section>
          )}
        </>
      )}
    </Dialog>
  );
}

function ArchivedObservations({ recordId }: { recordId: string }) {
  const [page, setPage] = useState(0);
  const events = useEntities<EventData>("event", { filters: { recordId }, limit: 20, offset: page * 20 });
  if (!events.error && !events.data?.total) return null;
  return (
    <section className="mt" aria-label="已归档观察">
      <h3>已归档观察</h3>
      <InlineError error={events.error} retry={events.reload} />
      {events.data?.items.map(event => (
        <article className="timeline-item mt-sm" key={event.id}>
          <p className="timeline-content">{event.data.summary}</p>
          <div className="timeline-meta">
            {event.data.candidateName && <span>{event.data.candidateName}</span>}
            {event.data.tags?.map(tag => <Badge key={tag}>{tag}</Badge>)}
          </div>
        </article>
      ))}
      <Pagination page={page} onChange={setPage} unit="条" total={events.data?.total} pageSize={20} />
    </section>
  );
}

function RecordingDialog({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const api = bridge();
  const [classId, setClassId] = useState(app.selectedClassId);
  const [providerId, setProviderId] = useState("");
  const [access, setAccess] = useState<MicrophoneAccess>('unknown');
  const op = useOperation();
  useEffect(() => {
    if (!api.microphoneAccess) return;
    let version = 0;
    const read = () => {
      const current = ++version;
      void api.microphoneAccess!().then(value => { if (current === version) setAccess(value); }).catch(() => {});
    };
    read();
    window.addEventListener('focus', read);
    return () => { version++; window.removeEventListener('focus', read); };
  }, [api, op.error]);
  const recording = ["recording", "interrupted"].includes(app.audio.state);
  const denied = access === 'denied';
  const restricted = access === 'restricted';
  const canOpenSettings = !!api.openPermissionSettings && ['darwin', 'win32'].includes(api.platform);
  const permissionFailure = op.error === '麦克风权限已关闭。' || op.error === '设备策略限制了麦克风，请联系设备管理员。';
  const help = api.platform === 'win32' ? '在系统设置中允许桌面应用访问麦克风，再回来点「开始录音」。'
    : '在「隐私与安全性 → 麦克风」允许 ClassMemo 使用麦克风。如果系统提示重新打开应用，请先保存手头的工作。';
  const start = async () => {
    const result = await op.run(
      async () =>
        request("audio.start", {
          classId: classId || undefined,
          studentIds: app.route.studentId ? await studentsInClass([app.route.studentId], classId) : undefined,
          providerId: providerId || undefined,
        }),
      "开始录音，原始音频保存在本地",
    );
    if (result) {
      app.refresh();
      onClose();
    }
  };
  return (
    <Dialog
      title="开始课堂录音"
      subtitle="结束后保存原始音频，并使用所选服务进行转写。"
      onClose={onClose}
      busy={op.busy}
      footer={
        <>
          <Button onClick={onClose}>取消</Button>
          {denied && canOpenSettings ? <Button tone="primary" busy={op.busy} onClick={() => void op.run(() => api.openPermissionSettings!('microphone'))}>打开麦克风设置</Button> : <Button
            icon={Mic}
            tone="primary"
            busy={op.busy}
            disabled={recording || restricted}
            onClick={() => void start()}
          >
            {recording ? "正在录音" : "开始录音"}
          </Button>}
        </>
      }
    >
      <div className="form-stack">
        <ClassSelect value={classId} onChange={setClassId} />
        <ProviderSelect
          capability="asr"
          value={providerId}
          onChange={setProviderId}
        />
        <div className="info-box" role="status">
          <Info />
          {restricted ? '设备策略限制了麦克风，请联系设备管理员。你仍可导入已有录音。'
            : denied ? help : '原始音频保存在本机，之后也可以转写。'}
        </div>
      </div>
      <InlineError error={permissionFailure && (denied || restricted || access === 'granted') ? '' : op.error} />
    </Dialog>
  );
}

export function RecordingBar() {
  const app = useApp();
  const op = useOperation();
  if (!["recording", "interrupted"].includes(app.audio.state)) return null;
  const stop = async () => {
    const result = await op.run(
      () => request<{ recordId: string; attachmentId?: string; warning?: string }>("audio.stop"),
    );
    if (result) {
      if (result.warning) app.toast(result.warning, "error");
      else app.toast("录音已结束，原始音频已保存");
      app.refresh();
      if (result.warning && !result.attachmentId) return;
      if (app.route.page !== "records" || app.route.id !== result.recordId)
        void app.navigate({ page: "records", id: result.recordId });
    }
  };
  return (
    <div className="recording-banner" role="status">
      <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: assistantSvg(34, op.busy ? "working" : app.audio.state === "recording" ? "listening" : "idle") }} />
      <span className="grow">
        {app.audio.state === "interrupted"
          ? app.audio.error || "录音已中断，请保存已采集的音频。"
          : "正在记录课堂声音 · 原始音频保存在本地"}
      </span>
      <Button small icon={Square} busy={op.busy} onClick={() => void stop()}>
        {app.audio.state === "interrupted" ? "保存已录音频" : "结束并保存"}
      </Button>
      {op.error && <span className="text-error">{op.error}</span>}
    </div>
  );
}
