import { useEffect, useState } from "react";
import { FlatList, Image, Pressable, ScrollView, Text, View } from "react-native";
import {
  CalendarDays,
  Check,
  ClipboardCheck,
  FilePenLine,
  GraduationCap,
  Mic,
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
  Header,
  IconButton,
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
  useMobile,
  useOperation,
} from "../ui/context";
import { useTheme } from "../ui/theme";
import { RecordEditor, RecordingSetup } from "./Records";
import { HomeworkSheet } from './Homework';
import { ClassesSheet } from "./Students";

export function HomeScreen() {
  const { colors, ui } = useTheme();
  const app = useMobile();
  const today = dateString();
  const lessons = useEntities<LessonData>("lesson", {
    classId: app.classId || undefined,
    filters: { date: today },
    limit: 5,
  });
  const todos = useEntities<TodoData>("todo", {
    classId: app.classId || undefined,
    filters: { done: false },
    limit: 5,
  });
  const records = useEntities<RecordData>("record", {
    classId: app.classId || undefined,
    limit: 3,
  });
  const op = useOperation();
  return (
    <ScrollView
      contentContainerStyle={ui.content}
      keyboardShouldPersistTaps="handled"
    >
      <Header
        title="今日工作台"
        eyebrow={new Date().toLocaleDateString("zh-CN", {
          month: "long",
          day: "numeric",
          weekday: "long",
        })}
        subtitle="从容开始今天的教学。"
      />
      <View style={ui.hero}>
        <View style={[ui.row, ui.between]}>
          <View style={ui.grow}>
            <Text style={[ui.small, { color: "#6d6254" }]}>ClassMemo</Text>
            <Text style={ui.heroTitle}>把注意力，留给课堂。</Text>
          </View>
          <Image source={require("../../assets/assistant.png")} accessible={false} style={{ width: 48, height: 48 }} />
        </View>
        <Text style={[ui.small, { lineHeight: 21 }]}>
          随手记下课堂观察，让零散的瞬间成为清晰的成长记录。
        </Text>
        <View style={ui.row}>
          <Button
            tone="primary"
            icon={Mic}
            style={ui.grow}
            onPress={() => app.open(<RecordingSetup />)}
          >
            课堂录音
          </Button>
          <Button
            icon={FilePenLine}
            style={ui.grow}
            onPress={() => app.open(<RecordEditor />)}
          >
            文字记录
          </Button>
        </View>
      </View>
      <Button icon={ClipboardCheck} onPress={() => app.open(<HomeworkSheet />)}>查看作业登记</Button>
      <View style={ui.stats}>
        {[
          { label: "教学班级", value: app.summary?.counts.class },
          { label: "陪伴的学生", value: app.summary?.counts.student },
          { label: "待跟进", value: app.summary?.openTodos },
        ].map((item) => (
          <View style={ui.stat} key={item.label}>
            <Text style={ui.small}>{item.label}</Text>
            <Text style={ui.statValue}>{item.value ?? "—"}</Text>
          </View>
        ))}
      </View>
      {!app.classes.length && (
        <Card>
          <Empty
            icon={GraduationCap}
            title="建立你的第一个班级"
            description="添加班级与学生后，每条观察都可以找到它的归属。"
            action={
              <Button icon={Plus} onPress={() => app.open(<ClassesSheet />)}>
                管理班级
              </Button>
            }
          />
        </Card>
      )}
      <Card>
        <View style={[ui.row, ui.between]}>
          <Text style={ui.heading}>今日课程</Text>
          <IconButton
            icon={Plus}
            label="安排课程"
            onPress={() => app.open(<LessonEditor />)}
          />
        </View>
        <ErrorNotice error={lessons.error} />
        {lessons.data?.items.length ? (
          lessons.data.items.map((lesson) => (
            <Pressable
              key={lesson.id}
              style={ui.item}
              onPress={() => app.open(<LessonEditor original={lesson} />)}
            >
              <CalendarDays size={19} color={colors.blue} />
              <View style={ui.grow}>
                <Text style={[ui.text, { fontWeight: "500" }]}>
                  {lesson.data.title}
                </Text>
                <Text style={ui.small}>
                  {lesson.data.startTime || "时间待定"}
                  {lesson.data.endTime ? `–${lesson.data.endTime}` : ""}
                </Text>
              </View>
              <Badge
                tone={lesson.data.status === "completed" ? "green" : "blue"}
              >
                {lesson.data.status === "completed" ? "已完成" : "计划中"}
              </Badge>
            </Pressable>
          ))
        ) : (
          <Empty
            icon={CalendarDays}
            title="今天还没有课程安排"
            description="把课程目标、教学内容与进度一起保存。"
          />
        )}
      </Card>
      <Card>
        <View style={[ui.row, ui.between]}>
          <Text style={ui.heading}>待跟进</Text>
          <Button small onPress={() => app.open(<TodosSheet />)}>
            全部待办
          </Button>
        </View>
        <ErrorNotice error={todos.error || op.error} />
        {todos.data?.items.length ? (
          todos.data.items.map((todo) => (
            <View style={ui.item} key={todo.id}>
              <Pressable
                accessibilityRole="checkbox" accessibilityState={{checked:todo.data.done}}
                accessibilityLabel={`完成 ${todo.data.content}`}
                style={{
                  width: 20,
                  height: 20,
                  borderRadius: 5,
                  borderWidth: 1,
                  borderColor: "#c9d7e2",
                }}
                onPress={() =>
                  void op
                    .run(
                      () =>
                        app.request("entity.put", {
                          kind: "todo",
                          id: todo.id,
                          expectedRevision: todo.revision,
                          data: { ...todo.data, done: true },
                        }),
                      "已完成一项跟进",
                    )
                    .then(app.refresh)
                }
              />
              <Pressable
                style={ui.grow}
                onPress={() => app.open(<TodoEditor original={todo} />)}
              >
                <Text style={ui.text}>{todo.data.content}</Text>
                <Text style={ui.small}>
                  {todo.data.dueAt
                    ? `计划 ${formatDate(todo.data.dueAt)}`
                    : "还没有设置日期"}
                </Text>
              </Pressable>
            </View>
          ))
        ) : (
          <Empty
            icon={ClipboardCheck}
            title="把牵挂变成后续行动"
            description="给重要的小事留一个位置，下一次见面时继续跟进。"
            action={
              <Button
                small
                icon={Plus}
                onPress={() => app.open(<TodoEditor />)}
              >
                添加待办
              </Button>
            }
          />
        )}
      </Card>
      <Card>
        <View style={[ui.row, ui.between]}>
          <Text style={ui.heading}>最近记录</Text>
          <Button small onPress={() => app.navigate({ tab: "records" })}>
            全部记录
          </Button>
        </View>
        <ErrorNotice error={records.error} />
        {records.data?.items.length ? (
          records.data.items.map((record) => (
            <Pressable
              style={ui.item}
              key={record.id}
              onPress={() => app.open(<RecordEditor original={record} />)}
            >
              <FilePenLine size={19} color={colors.blue} />
              <View style={ui.grow}>
                <Text style={ui.text}>{record.data.title || "课堂记录"}</Text>
                <Text style={ui.small} numberOfLines={1}>
                  {record.data.text || "原始录音已保存"}
                </Text>
              </View>
              <Text style={ui.small}>{formatDate(record.updatedAt)}</Text>
            </Pressable>
          ))
        ) : (
          <Empty
            icon={FilePenLine}
            title="留下一个课堂瞬间"
            description="文字记录不依赖模型或网络，随时都可以保存。"
          />
        )}
      </Card>
      <Text
        style={[
          ui.small,
          { textAlign: "center", fontSize: 10, paddingVertical: 9 },
        ]}
      >
        ClassMemo · 本地优先，让教学记录自然发生
      </Text>
    </ScrollView>
  );
}

export function TodosSheet() {
  const { colors, ui } = useTheme();
  const app = useMobile();
  const [tab, setTab] = useState<"open" | "done">("open");
  const [page, setPage] = useState(0);
  const todos = useEntities<TodoData>("todo", {
    classId: app.classId || undefined,
    filters: { done: tab === "done" },
    limit: 25,
    offset: page * 25,
  });
  const op = useOperation();
  useEffect(() => setPage(0), [tab]);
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
            <ErrorNotice error={todos.error || op.error} />
          </View>
        }
        renderItem={({ item }) => (
          <View style={ui.item}>
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: item.data.done }}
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
              style={{
                width: 22,
                height: 22,
                borderRadius: 6,
                borderWidth: 1,
                borderColor: colors.line,
                backgroundColor: item.data.done ? colors.blue : "#fff",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              {item.data.done && <Check size={15} color="#fff" />}
            </Pressable>
            <Pressable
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
          todos.loading ? (
            <Loading />
          ) : (
            <Empty
              icon={ClipboardCheck}
              title="这里还没有跟进事项"
              description="课堂观察确认时可以创建待办，也可以手动添加。"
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
