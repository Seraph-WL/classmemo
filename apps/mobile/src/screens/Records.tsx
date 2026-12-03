import { QuickNoteSheet } from "./QuickNote";
import { emptyRecordListTitle, observationTopics, recordStatusLabel, toggleObservationTag } from "@classmemo/shared";
import { useEffect, useRef, useState } from "react";
import { FlatList, Pressable, Text, View } from "react-native";
import * as DocumentPicker from "expo-document-picker";
import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync } from "expo-audio";
import { useCapturePermission } from "../ui/capture-permission";
import {
  Check,
  FileAudio,
  Image as PhotoIcon,
  FilePenLine,
  SlidersHorizontal,
  Mic,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Square,
  Trash2,
  Upload,
} from "lucide-react-native";
import type {
  Attachment,
  Entity,
  ObservationDraft,
  EventData,
  OrganizeResult,
  RecordData,
  Task,
} from "@classmemo/shared";
import {
  AttachmentBlock,
  Badge,
  Button,
  Card,
  ClassSelect,
  Empty,
  ErrorNotice,
  Header,
  IconButton,
  Info as InfoBox,
  Input,
  Loading,
  Pagination,
  ProviderSelect,
  SearchInput,
  Sheet,
  StudentSelect,
  Tabs,
} from "../components/common";
import {
  formatDate,
  useCloseGuard,
  useDebounced,
  useEntities,
  useFilteredPage,
  useMobile,
  useOperation,
} from "../ui/context";
import {
  AudioSubmissionError,
  importAudioFile,
  retryAudioAttachment,
} from "../ui/workflows";
import { useTheme } from "../ui/theme";

const recordStates = [
  { id: "all", label: "全部" },
  { id: "draft", label: "草稿" },
  { id: "pending", label: "待确认" },
  { id: "confirmed", label: "已归档" },
] as const;

function sourceName(record: RecordData) {
  if (record.attachmentKind === "photo") return "照片";
  if (record.source === "text") return "文字";
  return record.source === "recording" ? "课堂录音" : "导入录音";
}

function durationText(seconds: number) {
  const whole = Math.max(0, Math.floor(seconds));
  return String(Math.floor(whole / 60)).padStart(2, "0") + ":" + String(whole % 60).padStart(2, "0");
}

function recordDate(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return { group: "日期未知", time: "" };
  return {
    group: (date.getFullYear() === new Date().getFullYear() ? "" : date.getFullYear() + "年") + formatDate(date, { weekday: true }),
    time: String(date.getHours()).padStart(2, "0") + ":" + String(date.getMinutes()).padStart(2, "0"),
  };
}

export function RecordsScreen() {
  const { colors, ui } = useTheme();
  const app = useMobile();
  const [query, setQuery] = useState("");
  const search = useDebounced(query);
  const [tag, setTag] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const observationTag = useDebounced(tag.trim());
  const [status, setStatus] = useState<
    "all" | "draft" | "pending" | "confirmed"
  >("all");
  const [page, setPage] = useFilteredPage(JSON.stringify([search, status, app.classId, observationTag]));
  const records = useEntities<RecordData>("record", {
    classId: app.classId || undefined,
    query: search || undefined,
    filters: { ...(status !== "all" && { status }), ...(observationTag && { observationTag }) },
    limit: 25,
    offset: page * 25,
  });
  const rows = records.data?.items || [];
  const selectedFilters = [status !== "all" && recordStates.find(option => option.id === status)?.label, tag.trim()].filter(Boolean);
  const clearFilters = () => { setTag(""); setStatus("all"); };
  useEffect(() => {
    if (!app.route.id) return;
    let alive = true;
    void app
      .request<Entity<RecordData> | null>("entity.get", { id: app.route.id })
      .then((record) => {
        if (!alive) return;
        if (record?.kind === "record" && !record.deletedAt) app.open(<RecordEditor original={record} />);
        else app.notify("这条记录已删除或不存在。");
      })
      .catch((error) => app.notify(String(error)));
    return () => {
      alive = false;
    };
  }, [app.route]);
  return (
    <FlatList
      style={ui.page}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={ui.content}
      data={rows}
      keyExtractor={(item) => item.id}
      refreshing={records.loading && !!records.data}
      onRefresh={records.reload}
      ListHeaderComponent={
        <View style={[ui.stack, { marginBottom: 17 }]}>
          <Header title="课堂记录" />
          <View style={[ui.row, ui.wrap]}>
            <Button icon={Plus} tone="primary" onPress={() => app.open(<QuickNoteSheet />)}>随手记</Button>
            <Button icon={Mic} onPress={() => app.open(<RecordingSetup />)}>录音</Button>
            <Button icon={Upload} onPress={() => app.open(<AudioImportSheet />)}>导入</Button>
          </View>
          <View style={[ui.row, ui.wrap]}>
            <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 170, minWidth: 140 }}>
              <SearchInput value={query} onChange={setQuery} placeholder="搜索记录标题或内容" />
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="筛选记录" accessibilityState={{ expanded: filtersOpen }}
              accessibilityValue={selectedFilters.length ? { text: selectedFilters.join("、") } : undefined}
              onPress={() => setFiltersOpen(open => !open)}
              style={({pressed}) => [ui.row, { minHeight: 44, paddingHorizontal: 8, opacity: pressed ? 0.65 : 1 }]}>
              <SlidersHorizontal size={16} color={colors.blue} />
              <Text style={[ui.text, { color: colors.blue }]}>筛选{selectedFilters.length ? " (" + selectedFilters.length + ")" : ""}</Text>
            </Pressable>
          </View>
          {filtersOpen && <View style={[ui.stack, { padding: 12, backgroundColor: colors.card, borderRadius: 12 }]}>
            <Tabs value={status} onChange={setStatus} options={[...recordStates]} />
            <Input label="观察标签" placeholder="全部标签" value={tag} onChangeText={setTag} />
          </View>}
          {selectedFilters.length > 0 && <View style={[ui.row, ui.wrap, ui.between]}>
            <Text numberOfLines={2} style={[ui.text, ui.grow]}>{"筛选 · " + selectedFilters.join("、")}</Text>
            <Button small onPress={clearFilters}>清除筛选</Button>
          </View>}
          <ErrorNotice error={records.error} retry={records.reload} />
        </View>
      }
      renderItem={({ item, index }) => {
        const when = recordDate(item.updatedAt);
        const firstOfDay = !index || recordDate(rows[index - 1].updatedAt).group !== when.group;
        const type = sourceName(item.data);
        const Icon = item.data.attachmentKind === "photo" ? PhotoIcon : item.data.source === "text" ? FilePenLine : FileAudio;
        const seconds = item.data.duration;
        const length = item.data.source !== "text" && item.data.attachmentKind !== "photo" &&
          typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0 ? durationText(seconds) : "";
        const cls = app.classes.find(entry => entry.id === item.data.classId);
        const description = item.data.text.trim() || item.data.transcript?.trim();
        return <View>
          {firstOfDay && <View style={[ui.row, ui.wrap, ui.between, { marginTop: index ? 17 : 0, marginBottom: 5 }]}>
            <Text accessibilityRole="header" style={ui.label}>{when.group}</Text>
            {!index && !page && <Text style={ui.small}>最近更新</Text>}
          </View>}
          <Pressable accessibilityRole="button" onPress={() => app.open(<RecordEditor original={item} />)}
            style={({pressed}) => ({ minHeight: 60, paddingVertical: 13, paddingHorizontal: 8, borderBottomWidth: 1,
              borderColor: colors.line, backgroundColor: pressed ? colors.blueSoft : "transparent" })}>
            <View style={[ui.row, { alignItems: "flex-start" }]}>
              <View style={{ width: 42, paddingTop: 1, gap: 6 }}>
                {!!when.time && <Text style={[ui.small, {fontVariant:["tabular-nums"]}]}>{when.time}</Text>}
                <Icon size={16} color={colors.blue} />
              </View>
              <View style={[ui.grow, {gap: 4}]}>
                <Text numberOfLines={2} style={ui.heading}>{item.data.title || description || type + "记录"}</Text>
                {description && description !== item.data.title && item.data.title ? <Text numberOfLines={2} style={ui.text}>{description}</Text> : null}
                <Text numberOfLines={2} style={ui.small}>{[type, length, cls?.data.name, recordStatusLabel(item.data)].filter(Boolean).join(" · ")}</Text>
              </View>
            </View>
          </Pressable>
        </View>;
      }}
      ListEmptyComponent={
        records.error ? undefined : records.loading ? <Loading /> : (
          <Empty icon={FilePenLine} title={query || observationTag ? "没有找到相关记录" : emptyRecordListTitle[status]}
            description={query || observationTag ? "试试其他关键词或调整筛选条件。" : status === "all" ? "记下的文字、照片和录音会按日期出现在这里。" : "可切换到全部记录。"}
            action={query || observationTag || status !== "all" ? <Button small onPress={() => { setQuery(""); clearFilters(); }}>显示全部记录</Button> : undefined} />
        )
      }
      ListFooterComponent={
        <Pagination
          page={page}
          unit="条"
          total={records.data?.total}
          onChange={setPage}
        />
      }
    />
  );
}

export function RecordEditor({ original }: { original?: Entity<RecordData> }) {
  const { ui } = useTheme();
  const app = useMobile();
  const [entity, setEntity] = useState(original);
  const [initial] = useState<RecordData>(
    original?.data || {
      title: "",
      text: "",
      classId: app.classId || undefined,
      source: "text",
      status: "draft",
    },
  );
  const [data, setData] = useState(initial);
  const [providerId, setProviderId] = useState("");
  const observations = data.observationDraft?.observations || [];
  const setObservations = (update: (current: ObservationDraft[]) => ObservationDraft[]) => {
    setData(current => {
      const next = update(current.observationDraft?.observations || []);
      return {...current, observationDraft: next.length ? {...current.observationDraft, observations:next} : undefined};
    });
  };
  const op = useOperation();
  const transcriptionActive = app.tasks.some(
    (task) =>
      ["queued", "running"].includes(task.status) &&
      (task.result as { recordId?: string } | undefined)?.recordId ===
        entity?.id,
  );
  const dirty =
    JSON.stringify(data) !== JSON.stringify(entity?.data || initial);
  const close = useCloseGuard(dirty);
  const saveOriginal = async () => {
    if (!data.text.trim() && !data.attachmentId)
      throw new Error("请先输入记录内容。");
    const saved = await app.request<Entity<RecordData>>("entity.put", {
      kind: "record",
      data: { ...data, title: data.title?.trim() || "课堂记录" },
      ...(entity ? { id: entity.id, expectedRevision: entity.revision } : {}),
    });
    setEntity(saved);
    setData(saved.data);
    app.refresh();
    return saved;
  };
  const save = async () => {
    if (
      await op.run(
        saveOriginal,
        observations.length
          ? "原文与观察草稿已保存，可稍后继续核对"
          : "原始记录已保存在本机",
      )
    ) {
      app.close();
    }
  };
  const organize = async () => {
    if (observations.length && !(await app.confirm({
      title: "重新整理观察草稿？",
      message: "新的整理结果会替换当前草稿中的观察和跟进内容。",
      label: "重新整理",
    }))) return;
    const result = await op.run(async () => {
      const saved =
        !entity || JSON.stringify(data) !== JSON.stringify(entity.data)
          ? await saveOriginal()
          : entity;
      return app.request<OrganizeResult>("records.organize", {
        recordId: saved.id,
        providerId: providerId || undefined,
      });
    });
    if (!result) return;
    if (result.observations.length) {
      setData(current => ({...current, observationDraft: {observations: result.observations, summary: result.summary}}));
    } else {
      app.notify(observations.length ? "本次整理未发现新观察，已保留原草稿。" : "没有发现需要归档的观察，可以手动添加。");
    }
  };
  const confirm = async () => {
    const result = await op.run(async () => {
      if (
        !observations.length ||
        observations.some((item) => !item.summary.trim())
      )
        throw new Error("请填写每条观察的内容。");
      const saved =
        !entity || JSON.stringify(data) !== JSON.stringify(entity.data)
          ? await saveOriginal()
          : entity;
      return app.request<{
        record: Entity<RecordData>;
        events: Entity[];
        todos: Entity[];
      }>("records.confirm", {
        recordId: saved.id,
        expectedRevision: saved.revision,
        observations: observations.map((item) => ({
          ...item,
          studentId: item.studentId || undefined,
          todos: item.todos?.map((text) => text.trim()).filter(Boolean),
        })),
      });
    });
    if (result) {
      setEntity(result.record);
      setData(result.record.data);
      app.refresh();
      app.notify(
        `已归档 ${result.events.length} 条观察与 ${result.todos.length} 项跟进`,
      );
    }
  };
  const reload = async () => {
    if (!entity) return;
    if (
      dirty &&
      !(await app.confirm({
        title: "读取最新转写？",
        message: "当前未保存的编辑会被替换。请先保存需要保留的内容。",
        label: "读取最新内容",
        danger: true,
      }))
    )
      return;
    const result = await op.run(async () => {
      const latest = await app.request<Entity<RecordData> | null>("entity.get", { id: entity.id });
      if (!latest || latest.deletedAt) throw new Error("原始记录已移除，当前编辑仍保留在页面上。");
      return latest;
    });
    if (result) {
      setEntity(result);
      setData(result.data);
    }
  };
  const remove = async () => {
    if (
      !entity ||
      !(await app.confirm({
        title: "删除这条记录？",
        message: "原始记录会保留删除标记，可在桌面回收站恢复。",
        label: "删除记录",
        danger: true,
      }))
    )
      return;
    const result = await op.run(
      () =>
        app.request("entity.delete", {
          id: entity.id,
          expectedRevision: entity.revision,
        }),
      "记录已删除",
    );
    if (result) {
      app.refresh();
      app.close();
    }
  };
  return (
    <Sheet
      title={original ? "记录详情" : "文字记录"}
      subtitle={entity ? [sourceName(entity.data), recordDate(entity.updatedAt).group, recordDate(entity.updatedAt).time + " 更新"].join(" · ") : undefined}
      onClose={close}
      busy={op.busy}
      footer={
        <View style={ui.row}>
          <Button style={ui.grow} onPress={close}>
            关闭
          </Button>
          <Button
            style={ui.grow}
            tone="primary"
            icon={Save}
            busy={op.busy}
            onPress={save}
          >
            保存记录
          </Button>
        </View>
      }
    >
      {data.attachmentId && data.attachmentKind === "photo" && <AttachmentBlock id={data.attachmentId} />}
      <Input label="记录内容" multiline style={{ minHeight: 144 }} value={data.text}
        onChangeText={text => setData({ ...data, text })} placeholder="记下课堂观察…" />
      <Input label="记录标题" value={data.title || ""} onChangeText={title => setData({ ...data, title })} placeholder="课堂记录" />
      <ClassSelect value={data.classId || ""} onChange={classId => setData({ ...data, classId: classId || undefined })} />
      {data.attachmentId && data.attachmentKind !== "photo" && (
        <>
          <AttachmentBlock id={data.attachmentId} />
          <Button small icon={RefreshCw} busy={op.busy} onPress={reload}>
            读取最新转写
          </Button>
          {data.transcript && data.transcript !== data.text && (
            <Card>
              <Text style={ui.heading}>最新语音转写</Text>
              <Text style={ui.text} selectable>
                {data.transcript}
              </Text>
              <Text style={ui.small}>
                转写与课堂正文分别保留，人工编辑不会自动被覆盖。
              </Text>
              <Button
                small
                onPress={async () => {
                  if (
                    !data.text.trim() ||
                    (await app.confirm({
                      title: "用最新转写替换正文？",
                      message: "当前正文将替换为这份转写。确认后仍需保存记录。",
                      label: "使用这份转写",
                    }))
                  ) {
                    setData({ ...data, text: data.transcript! });
                  }
                }}
              >
                使用这份转写作为正文
              </Button>
            </Card>
          )}
          {entity && (
            <Button
              small
              busy={op.busy}
              disabled={transcriptionActive}
              onPress={async () => {
                const saved = await op.run(async () =>
                  JSON.stringify(data) !== JSON.stringify(entity.data)
                    ? saveOriginal()
                    : entity,
                );
                if (saved)
                  app.open(
                    <RetryTranscription
                      attachmentId={data.attachmentId!}
                      classId={data.classId}
                      recordId={saved.id}
                    />,
                  );
              }}
            >
              {transcriptionActive
                ? "正在转写，可稍后读取最新结果"
                : "重新转写原始录音"}
            </Button>
          )}
        </>
      )}
      <ErrorNotice error={op.error} />
      {entity && <ArchivedObservations recordId={entity.id} />}
      {data.status === "confirmed" ? (
        <InfoBox>这条记录已确认归档，相关观察保留在学生档案中。</InfoBox>
      ) : (
        <>
          <ProviderSelect
            capability="text"
            value={providerId}
            onChange={setProviderId}
          />
          <View style={ui.row}>
            <Button
              style={ui.grow}
              icon={Plus}
              onPress={() =>
                setObservations((all) => [...all, { summary: "", todos: [] }])
              }
            >
              手动观察
            </Button>
            <Button
              style={ui.grow}
              tone="soft"
              icon={Sparkles}
              busy={op.busy}
              onPress={organize}
            >
              AI 整理
            </Button>
          </View>
          {!!observations.length && (
            <>
              <InfoBox>
                请核对学生归属。没有关联学生的观察会保留候选姓名，不自动归入某位学生档案。
              </InfoBox>
              {observations.map((item, index) => (
                <ObservationEditor
                  key={`${index}:${observations.length}`}
                  item={item}
                  index={index}
                  classId={data.classId}
                  onChange={(value) =>
                    setObservations((all) =>
                      all.map((old, i) => (i === index ? value : old)),
                    )
                  }
                  onRemove={async () => {
                    const hasContent = !!(item.summary.trim() || item.studentId || item.candidateName ||
                      item.tags?.length || item.todos?.some(text => text.trim()));
                    if (hasContent && !(await app.confirm({
                      title: `移除第 ${index + 1} 条观察？`, message: "这条草稿的学生关联、标签和后续跟进也会移除。",
                      label: "移除观察", danger: true,
                    }))) return;
                    setObservations((all) => all.filter((_, i) => i !== index));
                  }}
                />
              ))}
              <Button
                tone="primary"
                icon={Check}
                busy={op.busy}
                onPress={confirm}
              >
                确认归档观察与待办
              </Button>
            </>
          )}
        </>
      )}
      {entity && (
        <Button tone="danger" small icon={Trash2} onPress={remove}>
          删除这条记录
        </Button>
      )}
    </Sheet>
  );
}

function ArchivedObservations({ recordId }: { recordId: string }) {
  const { ui } = useTheme();
  const [page, setPage] = useState(0);
  const events = useEntities<EventData>("event", { filters: { recordId }, limit: 20, offset: page * 20 });
  if (!events.error && !events.data?.total) return null;
  return (
    <Card>
      <Text style={ui.label}>已归档观察</Text>
      <ErrorNotice error={events.error} retry={events.reload} />
      {events.data?.items.map(event => (
        <View key={event.id}>
          <Text style={ui.text}>{event.data.summary}</Text>
          {!!event.data.tags?.length && <Text style={ui.small}>{event.data.tags.join(" · ")}</Text>}
        </View>
      ))}
      <Pagination page={page} onChange={setPage} size={20} unit="条" total={events.data?.total} />
    </Card>
  );
}

function ObservationEditor({
  item,
  index,
  classId,
  onChange,
  onRemove,
}: {
  item: ObservationDraft;
  index: number;
  classId?: string;
  onChange: (item: ObservationDraft) => void;
  onRemove: () => void;
}) {
  const { colors, ui } = useTheme();
  const extras = (item.tags || []).filter(tag => !observationTopics.includes(tag)).join("、");
  const [tagText, setTagText] = useState(extras);
  const lastEmitted = useRef(extras);
  useEffect(() => {
    if (lastEmitted.current !== extras) {
      lastEmitted.current = extras;
      setTagText(extras);
    }
  }, [extras]);
  return (
    <Card>
      <View style={[ui.row, ui.between]}>
        <Badge tone="blue">{`观察 ${index + 1}`}</Badge>
        <IconButton icon={Trash2} label="移除这条观察" onPress={onRemove} />
      </View>
      <StudentSelect
        label="关联学生"
        classId={classId}
        value={item.studentId || ""}
        onChange={(studentId) =>
          onChange({ ...item, studentId: studentId || undefined })
        }
      />
      <Input
        label="候选姓名"
        value={item.candidateName || ""}
        onChangeText={(candidateName) => onChange({ ...item, candidateName })}
        placeholder="姓名有歧义时保留"
      />
      <Input
        label="观察内容"
        multiline
        value={item.summary}
        onChangeText={(summary) => onChange({ ...item, summary })}
      />
      <Text style={ui.label}>观察标签</Text>
      <View style={[ui.row, ui.wrap]}>
        {observationTopics.map(tag => {
          const checked = !!item.tags?.includes(tag);
          return (
            <Pressable key={tag} accessibilityRole="checkbox" accessibilityState={{ checked }}
              onPress={() => onChange({ ...item, tags: toggleObservationTag(item.tags || [], tag) })}
              style={{ paddingHorizontal: 11, paddingVertical: 7, borderRadius: 16, borderWidth: 1, borderColor: checked ? colors.blue : colors.line, backgroundColor: checked ? colors.blue : colors.card }}>
              <Text style={{ color: checked ? colors.onAccent : colors.text }}>{tag}</Text>
            </Pressable>
          );
        })}
      </View>
      <Input
        label="补充标签"
        value={tagText}
        onChangeText={(text) => {
          setTagText(text);
          const extras = text.split(/[、，,]/).map(t => t.trim()).filter(Boolean);
          lastEmitted.current = extras.filter(tag => !observationTopics.includes(tag)).join("、");
          onChange({ ...item, tags: [...new Set([...(item.tags || []).filter(tag => observationTopics.includes(tag)), ...extras])] });
        }}
        placeholder="其他自定义标签，用顿号分隔"
      />
      <Input
        label="后续跟进"
        multiline
        value={item.todos?.join("\n") || ""}
        onChangeText={(text) => onChange({ ...item, todos: text.split("\n") })}
        hint="一行一项，确认后创建待办。"
      />
    </Card>
  );
}

export function RecordingSetup() {
  const mic = useCapturePermission("麦克风", getRecordingPermissionsAsync, requestRecordingPermissionsAsync);
  const { colors, ui } = useTheme();
  const app = useMobile();
  const [providerId, setProviderId] = useState("");
  return (
    <Sheet
      title="课堂录音"
      onClose={app.close}
      footer={
        <Button
          tone="primary"
          icon={app.hasRecording ? Square : app.pendingAudio ? RefreshCw : Mic}
          busy={app.recordingBusy}
          onPress={async () => {
            if (app.hasRecording) await app.stopRecording();
            else if (app.pendingAudio) await app.retryRecording();
            else if (mic.blocked) await mic.openSettings();
            else if (await mic.allow()) {
              await app.startRecording(providerId || undefined);
            }
          }}
        >
          {app.hasRecording
            ? "结束并保存录音"
            : app.pendingAudio
              ? "重试保存已有音频"
              : mic.blocked ? "去设置开启麦克风" : "开始录音"}
        </Button>
      }
    >
      <View style={{ backgroundColor: colors.inkPanel, borderRadius: 14, padding: 20, gap: 14 }}>
        <View style={[ui.row, {flexWrap: "wrap"}]}>
          <Mic size={20} color={colors.amber} />
          <Text style={[ui.heading, { color: colors.panelText }]}>{app.recording ? "正在录音" :
            app.hasRecording ? "录音已中断" : app.pendingAudio ? "等待保存" : "准备录音"}</Text>
        </View>
        {app.hasRecording && Number.isFinite(app.recordingDuration) && <Text style={{
          color: colors.panelText, fontSize: 42, fontWeight: "600", fontVariant: ["tabular-nums"],
        }}>{durationText(app.recordingDuration / 1000)}</Text>}
        <Text style={[ui.text, { color: colors.panelMuted }]}>{app.recording ? "可继续使用工作台，录音状态会显示在顶部。" :
          app.hasRecording ? "可结束并保存已经录到的声音。" : app.pendingAudio ? "重试即可保存这段音频。" : "点下方「开始录音」后才会收音。"}</Text>
      </View>
      {!app.hasRecording && !app.pendingAudio && <>
        <ClassSelect value={app.classId} onChange={app.setClassId} />
        <ProviderSelect capability="asr" value={providerId} onChange={setProviderId} />
      </>}
      <ErrorNotice error={mic.hint || app.recordingError} />
      {mic.denied && !mic.blocked && <Button onPress={mic.openSettings}>打开系统设置</Button>}
    </Sheet>
  );
}

export function AudioImportSheet() {
  const { colors, ui } = useTheme();
  const app = useMobile();
  const [classId, setClassId] = useState(app.classId);
  const [providerId, setProviderId] = useState("");
  const [pending, setPending] = useState<Attachment | null>(null);
  const op = useOperation();
  const importFile = async () => {
    const task = await op.run(async () => {
      if (pending)
        return retryAudioAttachment(
          app.workspace,
          pending.id,
          classId || undefined,
          providerId || undefined,
        );
      const selected = await DocumentPicker.getDocumentAsync({
        type: "audio/*",
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (selected.canceled || !selected.assets[0]) return null;
      const file = selected.assets[0];
      try {
        return (
          await importAudioFile(app.workspace, {
            uri: file.uri,
            name: file.name,
            mimeType: file.mimeType || "audio/mp4",
            classId: classId || undefined,
            providerId: providerId || undefined,
          })
        ).task;
      } catch (error) {
        if (error instanceof AudioSubmissionError) setPending(error.attachment);
        throw error;
      }
    }, "原始音频已保存，转写在后台处理");
    if (task) {
      app.refresh();
      app.close();
    }
  };
  return (
    <Sheet
      title="导入已有录音"
      onClose={app.close}
      busy={op.busy}
      footer={
        <Button
          tone="primary"
          icon={Upload}
          busy={op.busy}
          onPress={importFile}
        >
          {pending ? "重试已保存音频的转写" : "选择音频并导入"}
        </Button>
      }
    >
      <View style={[ui.row, { alignItems: "flex-start", paddingVertical: 12 }]}>
        <View style={{ backgroundColor: colors.blueSoft, borderRadius: 12, padding: 12 }}>
          <FileAudio size={25} color={colors.blue} />
        </View>
        <View style={[ui.grow, {gap: 4}]}>
          <Text style={ui.heading}>{pending ? "原音已保留" : "从文件选取录音"}</Text>
          <Text style={ui.text}>{pending ? "可直接重试提交，无需再次选文件。" : "支持从手机文件或录音笔导出文件中选取，原音会保存在本机。"}</Text>
        </View>
      </View>
      {pending && <AttachmentBlock id={pending.id} />}
      <ClassSelect value={classId} onChange={setClassId} />
      <ProviderSelect capability="asr" value={providerId} onChange={setProviderId} />
      <ErrorNotice error={op.error} />
    </Sheet>
  );
}
function RetryTranscription({
  attachmentId,
  classId,
  recordId,
}: {
  attachmentId: string;
  classId?: string;
  recordId: string;
}) {
  const app = useMobile();
  const [providerId, setProviderId] = useState("");
  const op = useOperation();
  return (
    <Sheet
      title="重新转写"
      onClose={app.close}
      busy={op.busy}
      footer={
        <Button
          tone="primary"
          busy={op.busy}
          onPress={async () => {
            if (
              await op.run(
                () =>
                  retryAudioAttachment(
                    app.workspace,
                    attachmentId,
                    classId,
                    providerId || undefined,
                    recordId,
                  ),
                "转写已提交，结果会更新原记录并保留人工正文",
              )
            ) {
              app.refresh();
              app.close();
            }
          }}
        >
          提交转写
        </Button>
      }
    >
      <ProviderSelect
        capability="asr"
        value={providerId}
        onChange={setProviderId}
      />
      <InfoBox>
        使用原始音频更新这条记录的转写，不会新增重复记录或覆盖已有人工正文。完成后可读取最新转写，再决定是否采用。
      </InfoBox>
      <ErrorNotice error={op.error} />
    </Sheet>
  );
}

export function TasksSheet() {
  const { colors, ui } = useTheme();
  const app = useMobile();
  const op = useOperation();
  return (
    <Sheet
      title="处理任务"
      subtitle="关闭页面不会中断后台处理。"
      onClose={app.close}
      scroll={false}
    >
      <FlatList
        data={app.tasks}
        keyExtractor={(item) => item.id}
        contentContainerStyle={ui.content}
        ItemSeparatorComponent={() => <View style={{ height: 12 }} />}
        ListHeaderComponent={<ErrorNotice error={op.error} />}
        renderItem={({ item }) => {
          const result = item.result as
            | { recordId?: string; attachmentId?: string }
            | undefined;
          const names: Record<string, string> = {
            asr: "语音转写",
            tts: "语音朗读",
            audio_import: "音频导入",
          };
          return (
            <Card>
              <View style={[ui.row, ui.between]}>
                <Text style={[ui.heading, { fontSize: 14 }]}>
                  {names[item.kind] || item.kind}
                </Text>
                <Badge
                  tone={
                    item.status === "failed"
                      ? "red"
                      : item.status === "completed"
                        ? "green"
                        : "blue"
                  }
                >
                  {
                    {
                      queued: "等待中",
                      running: "处理中",
                      completed: "已完成",
                      failed: "未完成",
                      cancelled: "已取消",
                    }[item.status]
                  }
                </Badge>
              </View>
              <Text style={ui.small}>
                {item.error || item.message || formatDate(item.createdAt)}
              </Text>
              {["queued", "running"].includes(item.status) && (
                <>
                  <View
                    style={{
                      height: 4,
                      backgroundColor: colors.blueSoft,
                      borderRadius: 4,
                    }}
                  >
                    <View
                      style={{
                        height: 4,
                        width: `${Math.min(100, Math.max(0, item.progress <= 1 ? item.progress * 100 : item.progress))}%`,
                        backgroundColor: colors.blue,
                        borderRadius: 4,
                      }}
                    />
                  </View>
                  <Button
                    small
                    busy={op.busy}
                    onPress={async () => {
                      await op.run(
                        () => app.request("tasks.cancel", { id: item.id }),
                        "任务已取消",
                      );
                      app.refresh();
                    }}
                  >
                    取消任务
                  </Button>
                </>
              )}
              {result?.recordId && (
                <Button
                  small
                  onPress={async () => {
                    const record = await op.run(() =>
                      app.request<Entity<RecordData> | null>("entity.get", {
                        id: result.recordId,
                      }),
                    );
                    if (record && !record.deletedAt) app.open(<RecordEditor original={record} />);
                    else if (record !== undefined) app.notify("原始记录已移除或尚未同步到本机。");
                  }}
                >
                  查看原始记录
                </Button>
              )}
              {result?.attachmentId && item.status === "completed" && (
                <AttachmentBlock id={result.attachmentId} />
              )}
            </Card>
          );
        }}
        ListEmptyComponent={
          <Empty
            title="没有后台任务"
            description="音频转写和语音生成的进度会显示在这里。"
          />
        }
      />
    </Sheet>
  );
}
