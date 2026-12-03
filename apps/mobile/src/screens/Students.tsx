import { useState } from "react";
import { FlatList, Pressable, Text, View } from "react-native";
import {
  BookOpen,
  Check,
  ChevronRight,
  GraduationCap,
  Pencil,
  Plus,
  Save,
  Sparkles,
  Star,
  Trash2,
  Users,
} from "lucide-react-native";
import type {
  ClassData,
  Entity,
  EventData,
  ScoreData,
  StudentData,
  TodoData,
} from "@classmemo/shared";
import {
  Badge,
  Button,
  Card,
  Empty,
  ErrorNotice,
  Header,
  IconButton,
  Info,
  Input,
  Loading,
  Pagination,
  ProviderSelect,
  SearchInput,
  Sheet,
  Tabs,
  Toggle,
} from "../components/common";
import {
  formatDate,
  useCloseGuard,
  useDebounced,
  useEntities,
  useFilteredPage,
  useMobile,
  useOperation,
  useResource,
} from "../ui/context";
import { useTheme } from "../ui/theme";
import { RecordEditor } from "./Records";

export function StudentsScreen() {
  const { colors, ui } = useTheme();
  const app = useMobile();
  const [query, setQuery] = useState("");
  const search = useDebounced(query);
  const [page, setPage] = useFilteredPage(JSON.stringify([search, app.classId]));
  const students = useEntities<StudentData>("student", {
    classId: app.classId || undefined,
    query: search || undefined,
    limit: 25,
    offset: page * 25,
  });
  return (
    <FlatList
      data={students.data?.items || []}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={[ui.content, { gap: 0 }]}
      keyExtractor={(item) => item.id}
      refreshing={students.loading && !!students.data}
      onRefresh={students.reload}
      ListHeaderComponent={
        <View style={[ui.stack, { marginBottom: 10 }]}>
          <Header title="学生名单" subtitle={students.data ? (search ? "找到 " : "") + students.data.total + " 位学生" : undefined}
            action={<IconButton icon={Plus} label="添加学生" onPress={() => app.open(<StudentEditor />)} />} />
          <SearchInput value={query} onChange={setQuery} placeholder="搜索姓名、学号或别名" />
          <View style={ui.row}>
            <Button small icon={GraduationCap} onPress={() => app.open(<ClassesSheet />)}>班级管理</Button>
          </View>
          <ErrorNotice error={students.error} retry={students.reload} />
        </View>
      }
      renderItem={({ item }) => {
        const details = [
          item.data.number ? "学号 " + item.data.number : "",
          !app.classId ? item.data.classIds.map(id => app.classes.find(cls => cls.id === id)?.data.name).filter(Boolean).join("、") : "",
        ].filter(Boolean).join(" · ");
        return <Pressable accessibilityRole="button"
          accessibilityLabel={[item.data.name, details, item.data.focused && "重点关注"].filter(Boolean).join("，")}
          onPress={() => app.open(<StudentProfile id={item.id} />)}
          style={({ pressed }) => [ui.item, { minHeight: 62, opacity: pressed ? 0.72 : 1 }]}>
          <View style={ui.avatar}><Text style={ui.avatarText}>{Array.from(item.data.name).slice(-2).join("")}</Text></View>
          <View style={ui.grow}>
            <Text style={ui.heading} numberOfLines={2}>{item.data.name}</Text>
            {!!details && <Text style={ui.small} numberOfLines={2}>{details}</Text>}
          </View>
          {item.data.focused && <Star size={16} color={colors.orange} />}
          <ChevronRight size={16} color={colors.muted} />
        </Pressable>;
      }}
      ListEmptyComponent={
        students.error ? undefined : students.loading ? (
          <Loading />
        ) : (
          <Empty
              icon={Users}
              title={query ? "没有找到这位学生" : app.classes.length ? "还没有学生" : "从你的第一个班级开始"}
              description={
                query
                  ? "试试姓名、学号或别名。"
                  : app.classes.length ? "点右上角加号添加学生。" : "先创建班级，然后添加学生。"
              }
              action={
                query ? <Button small onPress={() => setQuery("")}>显示全部学生</Button> : !app.classes.length ? (
                  <Button icon={Plus} onPress={() => app.open(<ClassEditor />)}>
                    新建班级
                  </Button>
                ) : undefined
              }
            />
        )
      }
      ListFooterComponent={
        <Pagination
          page={page}
          unit="人"
          total={students.data?.total}
          onChange={setPage}
        />
      }
    />
  );
}

export function ClassesSheet() {
  const { colors, ui } = useTheme();
  const app = useMobile();
  const [query, setQuery] = useState("");
  const search = useDebounced(query);
  const [page, setPage] = useFilteredPage(search);
  const classes = useEntities<ClassData>("class", {
    query: search || undefined,
    limit: 25,
    offset: page * 25,
  });
  return (
    <Sheet
      title="我的班级"
      onClose={app.close}
      scroll={false}
      footer={
        <Button
          tone="primary"
          icon={Plus}
          onPress={() => app.open(<ClassEditor />)}
        >
          新建班级
        </Button>
      }
    >
      <FlatList
        data={classes.data?.items || []}
        keyExtractor={(item) => item.id}
        contentContainerStyle={ui.content}
        ListHeaderComponent={
          <View style={ui.stack}>
            <SearchInput
              value={query}
              onChange={setQuery}
              placeholder="搜索班级名称"
            />
            <Button
              small
              onPress={() => {
                app.setClassId("");
                app.close();
              }}
            >
              全部班级
            </Button>
            <ErrorNotice error={classes.error} retry={classes.reload} />
          </View>
        }
        renderItem={({ item }) => (
          <View style={ui.item}>
            <Pressable accessibilityRole="button"
              style={ui.grow}
              onPress={() => {
                app.setClassId(item.id);
                app.close();
              }}
            >
              <Text style={ui.heading}>{item.data.name}</Text>
              <Text style={[ui.small, { marginTop: 4 }]}>
                {[item.data.grade, item.data.subject]
                  .filter(Boolean)
                  .join(" · ") || "班级档案"}
              </Text>
            </Pressable>
            {app.classId === item.id && <Check size={17} color={colors.blue} />}
            <IconButton
              icon={Pencil}
              label="编辑班级"
              onPress={() => app.open(<ClassEditor original={item} />)}
            />
          </View>
        )}
        ListEmptyComponent={
          classes.error ? undefined : classes.loading ? (
            <Loading />
          ) : (
            <Empty
              icon={GraduationCap}
              title={search ? "没有找到这个班级" : "还没有班级"}
              description={search ? "试试班级名称中的其他字。" : "创建班级后就可以添加学生。"}
              action={search ? <Button small onPress={() => setQuery("")}>显示全部班级</Button> : undefined}
            />
          )
        }
        ListFooterComponent={
          <Pagination
            page={page}
            unit="个班"
            total={classes.data?.total}
            onChange={setPage}
          />
        }
      />
    </Sheet>
  );
}
function ClassEditor({ original }: { original?: Entity<ClassData> }) {
  const app = useMobile();
  const [initial] = useState<ClassData>(
    original?.data || { name: "", subject: "", grade: "", note: "" },
  );
  const [data, setData] = useState(initial);
  const close = useCloseGuard(JSON.stringify(data) !== JSON.stringify(initial));
  const op = useOperation();
  const save = async () => {
    const result = await op.run(async () => {
      if (!data.name.trim()) throw new Error("请填写班级名称。");
      return app.request<Entity<ClassData>>("entity.put", {
        kind: "class",
        data,
        ...(original
          ? { id: original.id, expectedRevision: original.revision }
          : {}),
      });
    }, "班级已保存");
    if (result) {
      app.setClassId(result.id);
      app.refresh();
      app.close();
    }
  };
  return (
    <Sheet
      title={original ? "编辑班级" : "新建班级"}
      onClose={close}
      busy={op.busy}
      footer={
        <Button tone="primary" icon={Save} busy={op.busy} onPress={save}>
          保存班级
        </Button>
      }
    >
      <Input
        label="班级名称"
        value={data.name}
        onChangeText={(name) => setData({ ...data, name })}
        placeholder="例如：七年级三班"
      />
      <Input
        label="年级"
        value={data.grade || ""}
        onChangeText={(grade) => setData({ ...data, grade })}
      />
      <Input
        label="学科"
        value={data.subject || ""}
        onChangeText={(subject) => setData({ ...data, subject })}
      />
      <Input
        label="班级备注"
        multiline
        value={data.note || ""}
        onChangeText={(note) => setData({ ...data, note })}
      />
      {original && (
        <Toggle
          label="归档这个班级，保留历史资料"
          value={!!data.archived}
          onChange={(archived) => setData({ ...data, archived })}
        />
      )}
      <ErrorNotice error={op.error} />
    </Sheet>
  );
}

function StudentEditor({ original }: { original?: Entity<StudentData> }) {
  const { ui } = useTheme();
  const app = useMobile();
  const [initial] = useState<StudentData>(
    original?.data || {
      name: "",
      classIds: app.classId ? [app.classId] : app.classes.length === 1 ? [app.classes[0].id] : [],
      aliases: [],
      number: "",
      note: "",
      focused: false,
    },
  );
  const [data, setData] = useState(initial);
  const [aliases, setAliases] = useState(initial.aliases?.join("、") || "");
  const close = useCloseGuard(
    JSON.stringify(data) !== JSON.stringify(initial) ||
      aliases !== (initial.aliases?.join("、") || ""),
  );
  const op = useOperation();
  const save = async () => {
    const result = await op.run(async () => {
      if (!data.name.trim()) throw new Error("请填写学生姓名。");
      if (!data.classIds.length) throw new Error("请至少选择一个班级。");
      return app.request("entity.put", {
        kind: "student",
        data: {
          ...data,
          aliases: aliases
            .split(/[、，,]/)
            .map((t) => t.trim())
            .filter(Boolean),
        },
        ...(original
          ? { id: original.id, expectedRevision: original.revision }
          : {}),
      });
    }, "学生档案已保存");
    if (result) {
      app.refresh();
      app.close();
    }
  };
  return (
    <Sheet
      title={original ? "编辑学生档案" : "添加学生"}
      onClose={close}
      busy={op.busy}
      footer={
        <Button tone="primary" icon={Save} busy={op.busy} onPress={save}>
          保存学生
        </Button>
      }
    >
      <Input
        label="学生姓名"
        value={data.name}
        onChangeText={(name) => setData({ ...data, name })}
      />
      <Input
        label="学号"
        value={data.number || ""}
        onChangeText={(number) => setData({ ...data, number })}
      />
      <Input
        label="别名"
        value={aliases}
        onChangeText={setAliases}
        hint="多个称呼用顿号分隔，便于整理时确认。"
      />
      <View>
        <Text style={ui.label}>所属班级（可多选）</Text>
        {app.classes.map((item) => (
          <Toggle
            key={item.id}
            label={item.data.name}
            value={data.classIds.includes(item.id)}
            onChange={(checked) =>
              setData({
                ...data,
                classIds: checked
                  ? [...data.classIds, item.id]
                  : data.classIds.filter((id) => id !== item.id),
              })
            }
          />
        ))}
        {!app.classes.length && (
          <Button onPress={() => app.open(<ClassEditor />)}>先创建班级</Button>
        )}
      </View>
      <Input
        label="备注"
        multiline
        value={data.note || ""}
        onChangeText={(note) => setData({ ...data, note })}
      />
      <Toggle
        label="设为重点关注"
        value={!!data.focused}
        onChange={(focused) => setData({ ...data, focused })}
      />
      <ErrorNotice error={op.error} />
    </Sheet>
  );
}

export function StudentProfile({ id }: { id: string }) {
  const { colors, ui } = useTheme();
  const app = useMobile();
  const student = useResource<Entity<StudentData> | null>(`profile:${id}`, () =>
    app.request("entity.get", { id }),
  );
  const [tab, setTab] = useState<"event" | "todo" | "score">("event");
  const [tag, setTag] = useState("");
  const observationTag = useDebounced(tag.trim());
  const [page, setPage] = useFilteredPage(JSON.stringify([tab, observationTag]));
  const items = useEntities<Record<string, unknown>>(tab, {
    studentId: id,
    filters: tab === "event" && observationTag ? { observationTag } : undefined,
    limit: 20,
    offset: page * 20,
  });
  const op = useOperation();
  const viewSource = async (sourceId: string) => {
    const source = await op.run(() =>
      app.request<Entity>("entity.get", { id: sourceId }),
    );
    if (!source || source.deletedAt) {
      app.notify("原始材料尚未同步到本机或已删除。");
      return;
    }
    if (source.kind === "record")
      app.open(
        <RecordEditor
          original={
            source as unknown as Entity<import("@classmemo/shared").RecordData>
          }
        />,
      );
    else
      app.open(
        <Sheet title="来源材料" onClose={app.close}>
          <Card>
            <Text style={ui.text}>
              {String(
                source.data.text ||
                  source.data.summary ||
                  source.data.stem ||
                  source.data.content ||
                  "暂无可显示文字",
              )}
            </Text>
            <Text style={ui.small}>{formatDate(source.updatedAt)}</Text>
          </Card>
        </Sheet>,
      );
  };
  return (
    <Sheet
      title="学生档案"
      onClose={app.close}
      scroll={false}
    >
      <FlatList
        data={items.data?.items || []}
        keyExtractor={(item) => item.id}
        contentContainerStyle={ui.content}
        ListHeaderComponent={
          <View style={ui.stack}>
            {student.data && (
              <>
                <Card>
                  <View style={ui.row}>
                    <View style={[ui.avatar, { width: 53, height: 53 }]}>
                      <Text style={[ui.avatarText, { fontSize: 19 }]}>
                        {Array.from(student.data.data.name).slice(-2).join("")}
                      </Text>
                    </View>
                    <View style={ui.grow}>
                      <Text style={ui.heading}>{student.data.data.name}</Text>
                      {!!student.data.data.number && <Text style={ui.small}>学号 {student.data.data.number}</Text>}
                    </View>
                    <IconButton
                      icon={Pencil}
                      label="编辑学生档案"
                      onPress={() =>
                        app.open(<StudentEditor original={student.data!} />)
                      }
                    />
                  </View>
                  {student.data.data.note && (
                    <Text style={ui.text}>{student.data.data.note}</Text>
                  )}
                </Card>
                <Card>
                  <View style={[ui.row, ui.between]}>
                    <Text style={ui.heading}>阶段小结</Text>
                    <Button
                      small
                      icon={Sparkles}
                      onPress={() =>
                        app.open(<SummaryEditor student={student.data!} />)
                      }
                    >
                      生成小结
                    </Button>
                  </View>
                  <Text style={ui.text}>
                    {student.data.data.summary ||
                      "可以用已有的课堂观察生成草稿，再核对原始记录。"}
                  </Text>
                  {student.data.data.summaryAt && (
                    <Text style={ui.small}>
                      确认于 {formatDate(student.data.data.summaryAt)}
                    </Text>
                  )}
                  {student.data.data.summarySources?.map((sourceId, index) => (
                    <Button
                      small
                      key={sourceId}
                      onPress={() => viewSource(sourceId)}
                    >{`查看小结依据 ${index + 1}`}</Button>
                  ))}
                </Card>
              </>
            )}
            <Tabs
              value={tab}
              onChange={setTab}
              options={[
                { id: "event", label: "成长观察" },
                { id: "todo", label: "跟进事项" },
                { id: "score", label: "成绩与错题" },
              ]}
            />
            {tab === "event" && <Input label="观察标签" value={tag} onChangeText={setTag} placeholder="全部标签" />}
            <ErrorNotice error={op.error || items.error || student.error} retry={items.error ? items.reload : student.error ? student.reload : undefined} />
          </View>
        }
        renderItem={({ item }) =>
          tab === "event" ? (
            <View style={{ paddingTop: 14 }}>
              <Card>
                <Text style={ui.text}>{String(item.data.summary || "")}</Text>
                <Text style={ui.small}>
                  {formatDate(String(item.data.occurredAt || item.updatedAt))}
                </Text>
                {Array.isArray(item.data.tags) && <View style={[ui.row, ui.wrap]}>
                  {item.data.tags.filter((t): t is string => typeof t === "string").map(tag =>
                    <Pressable key={tag} accessibilityRole="button" accessibilityLabel={`按标签筛选：${tag}`} onPress={() => setTag(tag)}>
                      <Badge tone="green">{tag}</Badge>
                    </Pressable>)}
                </View>}
                {typeof item.data.recordId === "string" && (
                  <Button
                    small
                    onPress={() => viewSource(String(item.data.recordId))}
                  >
                    查看原始记录
                  </Button>
                )}
              </Card>
            </View>
          ) : tab === "todo" ? (
            <Pressable
                style={({ pressed }) => [ui.item, { minHeight: 48, opacity: pressed ? 0.72 : 1 }]}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: !!item.data.done }}
                accessibilityLabel={String(item.data.content)}
                disabled={op.busy}
                onPress={() =>
                  void op
                    .run(
                      () =>
                        app.request("entity.put", {
                          kind: "todo",
                          id: item.id,
                          expectedRevision: item.revision,
                          data: { ...item.data, done: !item.data.done },
                        }),
                      "跟进状态已保存",
                    )
                    .then(app.refresh)
                }
              >
                <View style={{
                  width: 24,
                  height: 24,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor: colors.line,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: item.data.done ? colors.blue : colors.card,
                }}
              >
                {!!item.data.done && <Check size={16} color={colors.onAccent} />}
              </View>
              <Text
                style={[
                  ui.text,
                  ui.grow,
                  item.data.done
                    ? {
                        textDecorationLine: "line-through",
                        color: colors.muted,
                      }
                    : {},
                ]}
              >
                {String(item.data.content)}
              </Text>
            </Pressable>
          ) : (
            <View style={{ paddingTop: 14 }}>
              <Card>
                {!!item.data.comment && <Text style={ui.text}>{String(item.data.comment)}</Text>}
                {typeof item.data.score === "number" && <Text style={ui.heading}>
                  {item.data.score} 分{typeof item.data.maxScore === "number" ? " / 满分 " + item.data.maxScore : ""}
                </Text>}
                <Text style={ui.small}>{formatDate(item.updatedAt)}</Text>
                {Array.isArray(item.data.wrongQuestionIds) &&
                  item.data.wrongQuestionIds.map((questionId, index) => (
                    <Button
                      small
                      key={String(questionId)}
                      onPress={() => viewSource(String(questionId))}
                    >{`查看错题 ${index + 1}`}</Button>
                  ))}
              </Card>
            </View>
          )
        }
        ListEmptyComponent={
          items.error ? undefined : items.loading ? (
            <Loading />
          ) : (
            <Empty
              icon={BookOpen}
              action={tab === "event" && observationTag ? <Button small onPress={() => setTag("")}>显示全部观察</Button> : undefined}
              title={tab === "event" ? (observationTag ? "没有这个标签的观察" : "还没有课堂观察") : tab === "todo" ? "没有跟进事项" : "还没有测评记录"}
              description={tab === "event" ? (observationTag ? "换个标签，或清除筛选查看全部观察。" : "在课堂记录中关联这位学生即可查看。") :
                tab === "todo" ? "与这位学生关联的待办会显示在这里。" : "可以先记录课堂表现。已有的成绩与错题同步后会出现在这里。"}
            />
          )
        }
        ListFooterComponent={
          <Pagination
            page={page}
            unit="条"
            total={items.data?.total}
            size={20}
            onChange={setPage}
          />
        }
      />
    </Sheet>
  );
}

function SummaryEditor({ student }: { student: Entity<StudentData> }) {
  const { ui } = useTheme();
  const app = useMobile();
  const [providerId, setProviderId] = useState("");
  const [draft, setDraft] = useState<{
    summary: string;
    sources: string[];
  } | null>(null);
  const close = useCloseGuard(!!draft);
  const op = useOperation();
  return (
    <Sheet
      title="阶段小结"
      subtitle="基于实际材料生成，需要教师确认。"
      onClose={close}
      busy={op.busy}
      footer={
        draft ? (
          <Button
            tone="primary"
            icon={Check}
            busy={op.busy}
            onPress={async () => {
              if (
                await op.run(
                  () =>
                    app.request("entity.put", {
                      kind: "student",
                      id: student.id,
                      expectedRevision: student.revision,
                      data: {
                        ...student.data,
                        summary: draft.summary,
                        summarySources: draft.sources,
                        summaryAt: new Date().toISOString(),
                      },
                    }),
                  "小结与来源已确认保存",
                )
              ) {
                app.refresh();
                app.close();
              }
            }}
          >
            确认保存小结
          </Button>
        ) : (
          <Button
            tone="primary"
            icon={Sparkles}
            busy={op.busy}
            onPress={async () => {
              const result = await op.run(() =>
                app.request<{ summary: string; sources: string[] }>(
                  "students.summarize",
                  {
                    studentId: student.id,
                    providerId: providerId || undefined,
                  },
                ),
              );
              if (result) setDraft(result);
            }}
          >
            生成小结草稿
          </Button>
        )
      }
    >
      <ProviderSelect
        capability="text"
        value={providerId}
        onChange={setProviderId}
      />
      {draft ? (
        <>
          <Input
            label="小结草稿"
            multiline
            style={{ minHeight: 220 }}
            value={draft.summary}
            onChangeText={(summary) => setDraft({ ...draft, summary })}
          />
          <Text style={ui.small}>
            基于 {draft.sources.length} 条原始材料，保存后保留来源入口。
          </Text>
        </>
      ) : (
        <Info>小结不会编造记录；没有足够材料时，可以先积累课堂观察。</Info>
      )}
      <ErrorNotice error={op.error} />
    </Sheet>
  );
}
