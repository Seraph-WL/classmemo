import { type ComponentRef, useCallback, useEffect, useRef, useState } from "react";
import { FlatList, Keyboard, Platform, Pressable, ScrollView, Text, View, type KeyboardEvent } from "react-native";
import {
  CalendarDays,
  Check,
  ClipboardCheck,
  FilePenLine,
  ChevronRight,
  ListTodo,
  Mic,
  Image as PhotoIcon,
  type LucideIcon,
  GraduationCap,
  Plus,
  Save,
} from "lucide-react-native";
import type {
  Entity,
  LessonData,
  RecordData,
  TodoData,
} from "@classmemo/shared";
import {
  Badge,
  Button,
  Card,
  ClassSelect,
  Empty,
  ErrorNotice,
  SearchInput,
  Input,
  Loading,
  Pagination,
  Sheet,
  StudentSelect,
  Tabs,
  Toggle,
} from "../components/common";
import {
  dateString,
  formatDate,
  useCloseGuard,
  useEntities,
  useDebounced,
  useMobile,
  useOperation,
} from "../ui/context";
import { useTheme } from "../ui/theme";
import { RecordEditor, RecordingSetup } from "./Records";
import { RecordPhotoSheet } from "./RecordPhoto";
import { QuickNoteComposer } from "./QuickNote";
import { HomeworkSheet } from './Homework';
import { ClassesSheet } from "./Students";

export function HomeScreen() {
  const [photoOpen, setPhotoOpen] = useState(false);
  const { colors, ui } = useTheme();
  const app = useMobile();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const composer = useRef<ComponentRef<typeof View>>(null);
  const composerBottom = useRef(0);
  const keyboardTop = useRef<number | undefined>(undefined);
  const revealComposer = useCallback(() => {
    const top = keyboardTop.current;
    if (top === undefined || !composer.current || !scroll.current) return;
    const viewport = scroll.current;
    // Leave room for the iOS input assistant or Chinese candidate bar.
    const margin = 48;
    composer.current.measureInWindow((_x, y, _w, height) => {
      if (!height || y + height + margin <= top || top !== keyboardTop.current) return;
      viewport.measureInWindow((_left, viewportTop) => {
        if (scroll.current === viewport && keyboardTop.current === top)
          viewport.scrollTo({y: Math.max(0, composerBottom.current + viewportTop + margin - top), animated: false});
      });
    });
  }, []);
  useEffect(() => {
    if (Platform.OS !== "ios" || app.sheets.length) return;
    const update = (event: KeyboardEvent) => {
      keyboardTop.current = event.endCoordinates.screenY;
      revealComposer();
    };
    const shown = Keyboard.addListener("keyboardDidShow", update);
    const changed = Keyboard.addListener("keyboardDidChangeFrame", update);
    const hidden = Keyboard.addListener("keyboardDidHide", () => { keyboardTop.current = undefined; });
    return () => { shown.remove(); changed.remove(); hidden.remove(); keyboardTop.current = undefined; };
  }, [app.sheets.length, revealComposer]);
  const today = dateString();
  const lessons = useEntities<LessonData>("lesson", {
    classId: app.classId || undefined,
    filters: { date: today, lessonPlansOnly: true },
    limit: 5,
  });
  const todos = useEntities<TodoData>("todo", {
    classId: app.classId || undefined,
    filters: { done: false },
    orderBy: "dueAt",
    limit: 2,
  });
  const records = useEntities<RecordData>("record", {
    classId: app.classId || undefined,
    limit: 3,
  });
  const changes = useTodoChange();
  const due = (todos.data?.items || []).filter(todo => {
    const value = todo.data.dueAt;
    if (!value) return false;
    const localDay = /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : dateString(new Date(value));
    return localDay <= today;
  });
  const agenda = !!(lessons.data?.items.length || due.length);
  return (
    <>
    <ScrollView ref={scroll} automaticallyAdjustKeyboardInsets contentContainerStyle={ui.content} keyboardShouldPersistTaps="handled">
      <View style={[ui.row, ui.between, ui.wrap, {paddingVertical: 5}]}>
        <Text accessibilityRole="header" style={ui.title}>今日工作台</Text>
        <Text style={ui.small}>{formatDate(new Date(), {weekday: true})}</Text>
      </View>
      <View ref={composer} collapsable={false} onLayout={event => {
        const {y, height} = event.nativeEvent.layout;
        composerBottom.current = y + height;
        revealComposer();
      }}>
        <QuickNoteComposer onRecordAudio={() => app.open(<RecordingSetup />)}
          onPhoto={() => { Keyboard.dismiss(); setPhotoOpen(true); }} />
      </View>
      <View style={[ui.card, {flexDirection: "row", padding: 6, gap: 1}]}>
        <HomeShortcut icon={ClipboardCheck} label="查看作业登记" title="查作业" onPress={() => app.open(<HomeworkSheet />)} />
        <HomeShortcut icon={CalendarDays} label="全部课程" title="课程安排" onPress={() => app.open(<LessonsSheet />)} />
        <HomeShortcut icon={ListTodo} label="全部待办" title="待办跟进" onPress={() => app.open(<TodosSheet />)} />
      </View>
      <View style={{gap: 2}}>
        <View style={[ui.row, ui.between]}>
          <Text accessibilityRole="header" style={ui.heading}>最近记录</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="全部记录" onPress={() => app.navigate({tab: "records"})}
            style={({pressed}) => [ui.row, {minHeight: 44, gap: 2, opacity: pressed ? .55 : 1}]}>
            <Text style={ui.small}>全部记录</Text><ChevronRight size={15} color={colors.muted}/>
          </Pressable>
        </View>
        <ErrorNotice error={records.error} retry={records.reload} />
        {records.data?.items.length ? <Card style={{gap: 0, paddingVertical: 0}}>
          {records.data.items.slice(0, 2).map((record, i) => {
            const Icon = record.data.attachmentKind === "photo" ? PhotoIcon : record.data.source === "recording" ? Mic : FilePenLine;
            const name = app.classes.find(group => group.id === record.data.classId)?.data.name;
            return <Pressable key={record.id} accessibilityRole="button"
              onPress={() => app.open(<RecordEditor original={record} />)}
              style={({pressed}) => [ui.item, {borderBottomWidth: 0, borderTopWidth: i ? 1 : 0,
                borderColor: colors.line, opacity: pressed ? .65 : 1}]}>
              <View style={[ui.avatar, {width: 36, height: 36, borderRadius: 10}]}><Icon size={17} color={colors.blue}/></View>
              <View style={ui.grow}>
                <Text style={[ui.text, {fontWeight: "600"}]} numberOfLines={2}>{record.data.title || record.data.text || "课堂记录"}</Text>
                <Text style={ui.small} numberOfLines={1}>{[formatDate(record.updatedAt), name].filter(Boolean).join(" · ")}</Text>
              </View>
              <ChevronRight size={15} color={colors.muted}/>
            </Pressable>;
          })}
        </Card> : records.loading ? <Loading/> : !records.error &&
          <Text style={[ui.small, {paddingBottom: 8}]}>记下的文字、录音和照片会出现在这里。</Text>}
      </View>
      <View style={{gap: 5}}>
        <Text accessibilityRole="header" style={ui.heading}>今日安排</Text>
        <ErrorNotice error={lessons.error} retry={lessons.reload}/>
        <ErrorNotice error={todos.error || changes.error} retry={todos.error ? todos.reload : undefined}/>
        {lessons.loading || todos.loading ? <Loading/> : null}
        {agenda && <Card style={{gap: 0, paddingVertical: 0}}>
          {lessons.data?.items.slice(0, 2).map(lesson => <LessonRow key={lesson.id} lesson={lesson}/>)}
          {due.map(todo => <View key={todo.id} style={ui.item}>
            <Pressable accessibilityRole="checkbox" accessibilityState={{checked: todo.data.done, disabled: changes.busy}}
              accessibilityLabel={`完成 ${todo.data.content}`} disabled={changes.busy}
              style={{minHeight: 44, width: 44, justifyContent: "center", alignItems: "center"}}
              onPress={() => void changes.toggle(todo)}>
              <View style={{width: 20, height: 20, borderRadius: 6, borderWidth: 1.5, borderColor: colors.muted}}/>
            </Pressable>
            <Pressable accessibilityRole="button" style={ui.grow} onPress={() => app.open(<TodoEditor original={todo}/>)}>
              <Text style={ui.text} numberOfLines={2}>{todo.data.content}</Text>
              {todo.data.dueAt && <Text style={ui.small}>{formatDate(todo.data.dueAt)}跟进</Text>}
            </Pressable>
          </View>)}
        </Card>}
        {changes.notice}
        {!agenda && !changes.notice && !lessons.loading && !todos.loading && !lessons.error && !todos.error &&
          <Text style={ui.small}>今天没有排课，也没有到期的待办。</Text>}
        <View style={[ui.row, ui.wrap]}>
          <Button small icon={Plus} onPress={() => app.open(<TodoEditor />)}>添加待办</Button>
          <Button small icon={CalendarDays} onPress={() => app.open(<LessonEditor />)}>安排课程</Button>
        </View>
      </View>
      {app.summary?.counts.class === 0 && <Button small icon={GraduationCap} onPress={() => app.open(<ClassesSheet />)}>管理班级</Button>}
    </ScrollView>
    {photoOpen && <RecordPhotoSheet onClose={() => setPhotoOpen(false)} />}
    </>
  );
}

function HomeShortcut({icon: Icon, label, title, onPress}: {icon: LucideIcon; label: string; title: string; onPress: () => void}) {
  const {ui, colors} = useTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
    style={({pressed}) => ({flex: 1, alignItems: "center", justifyContent: "center", minHeight: 61, paddingVertical: 7,
      gap: 4, backgroundColor: pressed ? colors.blueSoft : "transparent", borderRadius: 10})}>
    <Icon size={21} strokeWidth={1.65} color={colors.blue}/>
    <Text style={[ui.small, {color: colors.text, textAlign: "center"}]}>{title}</Text>
  </Pressable>;
}

function LessonRow({ lesson, showDate = false }: { lesson: Entity<LessonData>; showDate?: boolean }) {
  const { colors, ui } = useTheme();
  const app = useMobile();
  return (
    <Pressable
      accessibilityRole="button"
      style={ui.item}
      onPress={() => app.open(<LessonEditor original={lesson} />)}
    >
      <CalendarDays size={19} color={colors.blue} />
      <View style={ui.grow}>
        <Text style={[ui.text, { fontWeight: "500" }]}>
          {lesson.data.title}
        </Text>
        <Text style={ui.small}>
          {showDate && `${lesson.data.date} · `}{lesson.data.startTime || "时间待定"}
          {lesson.data.endTime ? `–${lesson.data.endTime}` : ""}
        </Text>
      </View>
      <Badge
        tone={lesson.data.status === "completed" ? "green" : "blue"}
      >
        {lesson.data.status === "completed" ? "已完成" : "计划中"}
      </Badge>
    </Pressable>
  );
}

function LessonsSheet() {
  const { ui } = useTheme();
  const app = useMobile();
  const [page, setPage] = useState(0);
  const [query, setQuery] = useState("");
  const search = useDebounced(query.trim());
  const lessons = useEntities<LessonData>("lesson", {
    classId: app.classId || undefined, filters: { lessonPlansOnly: true }, query: search,
    limit: 25, offset: page * 25,
  });
  useEffect(() => setPage(0), [search, app.classId]);
  return (
    <Sheet title="全部课程" onClose={app.close} scroll={false} footer={<Button icon={Plus} tone="primary" onPress={() => app.open(<LessonEditor/>)}>安排课程</Button>}>
      <FlatList data={lessons.data?.items || []} keyExtractor={item => item.id}
        contentContainerStyle={ui.content}
        ListHeaderComponent={<View style={ui.stack}>
          <SearchInput value={query} onChange={setQuery} placeholder="搜索课程"/>
          <ErrorNotice error={lessons.error} retry={lessons.reload}/>
        </View>}
        renderItem={({ item }) => <LessonRow lesson={item} showDate/>}
        ListEmptyComponent={lessons.loading ? <Loading/> : !lessons.error ?
          <Empty icon={CalendarDays} title={search ? "没有找到课程" : "还没有课程安排"}
            description={search ? "试试其他课程名称或关键词。" : "安排后可在工作台查看当天的课程。"}
            action={search ? <Button small onPress={() => setQuery("")}>显示全部课程</Button> : undefined}/> : undefined}
        ListFooterComponent={<Pagination page={page} total={lessons.data?.total} unit="节" onChange={setPage}/>}
      />
    </Sheet>
  );
}

function useTodoChange() {
  const {ui} = useTheme();
  const app = useMobile();
  const op = useOperation();
  const [last, setLast] = useState<Entity<TodoData>>();
  useEffect(() => setLast(undefined), [app.classId]);
  async function toggle(todo: Entity<TodoData>, undo = false) {
    const changed = await op.run(() => app.request<Entity<TodoData>>("entity.put", {
      kind: "todo", id: todo.id, expectedRevision: todo.revision,
      data: {...todo.data, done: !todo.data.done},
    }));
    if (!changed) return;
    setLast(undo ? undefined : changed);
    if (undo) app.notify("已撤销，待办状态已恢复");
    app.refresh();
  }
  const notice = last && <View style={[ui.row, ui.between]}>
    <Text accessibilityLiveRegion="polite" numberOfLines={2} style={[ui.small, ui.grow]}>
      {last.data.done ? "已完成" : "已恢复待跟进"} · {last.data.content}
    </Text>
    <Button small disabled={op.busy} onPress={() => void toggle(last, true)}>撤销</Button>
  </View>;
  return { toggle, notice, busy: op.busy, error: op.error };
}

export function TodosSheet() {
  const { colors, ui } = useTheme();
  const app = useMobile();
  const [tab, setTab] = useState<"open" | "done">("open");
  const [page, setPage] = useState(0);
  const todos = useEntities<TodoData>("todo", {
    classId: app.classId || undefined,
    filters: { done: tab === "done" },
    orderBy: tab === "open" ? "dueAt" : undefined,
    limit: 25,
    offset: page * 25,
  });
  const changes = useTodoChange();
  useEffect(() => setPage(0), [tab, app.classId]);
  return (
    <Sheet
      title="待办与跟进"
      onClose={app.close}
      scroll={false}
      footer={
        <Button
          tone="primary"
          icon={Plus}
          onPress={() => app.open(<TodoEditor />)}
        >
          添加跟进事项
        </Button>
      }
    >
      <FlatList
        data={todos.data?.items || []}
        keyExtractor={(item) => item.id}
        contentContainerStyle={ui.content}
        ListHeaderComponent={
          <View style={ui.stack}>
            <Tabs
              value={tab}
              onChange={setTab}
              options={[
                { id: "open", label: "待跟进" },
                { id: "done", label: "已完成" },
              ]}
            />
            {changes.notice}
            <ErrorNotice error={todos.error || changes.error} retry={todos.error ? todos.reload : undefined} />
          </View>
        }
        renderItem={({ item }) => (
          <View style={ui.item}>
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: item.data.done, disabled: changes.busy }}
              accessibilityLabel={item.data.content}
              disabled={changes.busy}
              onPress={() => void changes.toggle(item)}
              style={{width: 44, minHeight: 44, alignItems: "center", justifyContent: "center"}}
            >
              <View style={{width: 22, height: 22, borderRadius: 6, borderWidth: 1,
                borderColor: colors.muted, backgroundColor: item.data.done ? colors.blue : colors.card,
                alignItems: "center", justifyContent: "center"}}>
                {item.data.done && <Check size={15} color={colors.onAccent} />}
              </View>
            </Pressable>
            <Pressable accessibilityRole="button"
              style={ui.grow}
              onPress={() => app.open(<TodoEditor original={item} />)}
            >
              <Text
                style={[
                  ui.text,
                  item.data.done ? { textDecorationLine: "line-through" } : {},
                ]}
              >
                {item.data.content}
              </Text>
              <Text style={ui.small}>
                {item.data.dueAt ? formatDate(item.data.dueAt) : "未设置日期"}
              </Text>
            </Pressable>
          </View>
        )}
        ListEmptyComponent={
          todos.error || changes.notice ? undefined : todos.loading ? (
            <Loading />
          ) : (
            <Empty
              icon={ClipboardCheck}
              title={tab === "done" ? "还没有已完成的事项" : "没有待跟进的事项"}
              description={tab === "done" ? "勾选完成的待办会出现在这里。" : "可以在这里添加待办，或从课堂观察创建。"}
            />
          )
        }
        ListFooterComponent={
          <Pagination
            page={page}
            unit="条"
            total={todos.data?.total}
            onChange={setPage}
          />
        }
      />
    </Sheet>
  );
}
function TodoEditor({ original }: { original?: Entity<TodoData> }) {
  const { ui } = useTheme();
  const app = useMobile();
  const [initial] = useState<TodoData>(
    original?.data || {
      content: "",
      done: false,
      classId: app.classId || undefined,
    },
  );
  const [data, setData] = useState(initial);
  const close = useCloseGuard(JSON.stringify(initial) !== JSON.stringify(data));
  const op = useOperation();
  const save = async () => {
    const result = await op.run(async () => {
      if (!data.content.trim()) throw new Error("请填写跟进内容。");
      if (data.dueAt && !/^\d{4}-\d{2}-\d{2}$/.test(data.dueAt))
        throw new Error("请按 YYYY-MM-DD 填写日期，或留空。");
      return app.request("entity.put", {
        kind: "todo",
        data,
        ...(original
          ? { id: original.id, expectedRevision: original.revision }
          : {}),
      });
    }, "跟进事项已保存");
    if (result) {
      app.refresh();
      app.close();
    }
  };
  return (
    <Sheet
      title={original ? "编辑跟进" : "添加待办"}
      onClose={close}
      busy={op.busy}
      footer={
        <Button tone="primary" icon={Save} busy={op.busy} onPress={save}>
          保存跟进事项
        </Button>
      }
    >
      <Input
        label="跟进内容"
        multiline
        value={data.content}
        onChangeText={(content) => setData({ ...data, content })}
        placeholder="希望进一步了解什么？准备做哪件小事？"
      />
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
      <Input
        label="计划日期（YYYY-MM-DD）"
        value={data.dueAt || ""}
        onChangeText={(dueAt) =>
          setData({ ...data, dueAt: dueAt || undefined })
        }
        placeholder={dateString()}
        keyboardType="numbers-and-punctuation"
      />
      <View style={ui.row}>
        <Button small onPress={() => setData({ ...data, dueAt: dateString() })}>
          今天
        </Button>
        <Button
          small
          onPress={() => {
            const tomorrow = new Date();
            tomorrow.setDate(tomorrow.getDate() + 1);
            setData({ ...data, dueAt: dateString(tomorrow) });
          }}
        >
          明天
        </Button>
        <Button small onPress={() => setData({ ...data, dueAt: undefined })}>
          不设置
        </Button>
      </View>
      <Toggle
        label="已经完成"
        value={data.done}
        onChange={(done) => setData({ ...data, done })}
      />
      <ErrorNotice error={op.error} />
    </Sheet>
  );
}
function LessonEditor({ original }: { original?: Entity<LessonData> }) {
  const { ui } = useTheme();
  const app = useMobile();
  const [initial] = useState<LessonData>(
    original?.data || {
      title: "",
      date: dateString(),
      classId: app.classId || undefined,
      status: "planned",
      content: "",
      objectives: "",
    },
  );
  const [data, setData] = useState(initial);
  const close = useCloseGuard(JSON.stringify(initial) !== JSON.stringify(data));
  const op = useOperation();
  return (
    <Sheet
      title={original ? "课程与进度" : "安排课程"}
      onClose={close}
      busy={op.busy}
      footer={
        <Button
          tone="primary"
          icon={Save}
          busy={op.busy}
          onPress={async () => {
            const result = await op.run(async () => {
              if (!data.title.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(data.date))
                throw new Error("请填写标题和 YYYY-MM-DD 日期。");
              if (
                data.startTime &&
                !/^([01]\d|2[0-3]):[0-5]\d$/.test(data.startTime)
              )
                throw new Error("开始时间应为 HH:MM。");
              if (
                data.endTime &&
                (!/^([01]\d|2[0-3]):[0-5]\d$/.test(data.endTime) ||
                  (data.startTime && data.endTime <= data.startTime))
              )
                throw new Error("结束时间应为 HH:MM，且晚于开始。");
              return app.request("entity.put", {
                kind: "lesson",
                data,
                ...(original
                  ? { id: original.id, expectedRevision: original.revision }
                  : {}),
              });
            }, "课程计划已保存");
            if (result) {
              app.refresh();
              app.close();
            }
          }}
        >
          保存课程
        </Button>
      }
    >
      <Input
        label="课程标题"
        value={data.title}
        onChangeText={(title) => setData({ ...data, title })}
      />
      <ClassSelect
        value={data.classId || ""}
        onChange={(classId) =>
          setData({ ...data, classId: classId || undefined })
        }
      />
      <Input
        label="日期（YYYY-MM-DD）"
        value={data.date}
        onChangeText={(date) => setData({ ...data, date })}
        keyboardType="numbers-and-punctuation"
      />
      <View style={ui.row}>
        <View style={ui.grow}>
          <Input
            label="开始时间"
            value={data.startTime || ""}
            onChangeText={(startTime) =>
              setData({ ...data, startTime: startTime || undefined })
            }
            placeholder="09:00"
            keyboardType="numbers-and-punctuation"
          />
        </View>
        <View style={ui.grow}>
          <Input
            label="结束时间"
            value={data.endTime || ""}
            onChangeText={(endTime) =>
              setData({ ...data, endTime: endTime || undefined })
            }
            placeholder="09:40"
            keyboardType="numbers-and-punctuation"
          />
        </View>
      </View>
      <Input
        label="教学目标"
        multiline
        value={data.objectives || ""}
        onChangeText={(objectives) => setData({ ...data, objectives })}
      />
      <Input
        label="课堂内容与课后反思"
        multiline
        style={{ minHeight: 170 }}
        value={data.content || ""}
        onChangeText={(content) => setData({ ...data, content })}
      />
      <Toggle
        label="本节课已完成"
        value={data.status === "completed"}
        onChange={(done) =>
          setData({ ...data, status: done ? "completed" : "planned" })
        }
      />
      <ErrorNotice error={op.error} />
    </Sheet>
  );
}
