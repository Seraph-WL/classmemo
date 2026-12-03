import { useState } from "react";
import { FlatList, Pressable, Text, View } from "react-native";
import * as ImagePicker from "expo-image-picker";
import { useCapturePermission } from "../ui/capture-permission";
import {
  BookOpen,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  ImagePlus,
  Pencil,
  Save,
  ScanText,
  Sparkles,
  Trash2,
} from "lucide-react-native";
import type { Attachment, Entity, QuestionData } from "@classmemo/shared";
import {
  AttachmentBlock,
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
  Select,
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
import {
  completePhotoInbox,
  reviewedQuestion,
  isPhotoInbox,
  savePhotoInbox,
} from "../ui/photoInbox";

const types = {
  single: "单选题",
  multiple: "多选题",
  fill: "填空题",
  short: "简答题",
  essay: "论述题",
};
const difficulties = { easy: "基础", medium: "适中", hard: "进阶" };
const blank = (): QuestionData => ({
  stem: "",
  type: "short",
  answer: "",
  explanation: "",
  subject: "",
  grade: "",
  difficulty: "medium",
  knowledgePoints: [],
  reviewed: false,
});
export function QuestionsScreen() {
  const { ui } = useTheme();
  const app = useMobile();
  const [query, setQuery] = useState("");
  const search = useDebounced(query);
  const [view, setView] = useState<"all" | "reviewed" | "pending">("all");
  const [page, setPage] = useFilteredPage(JSON.stringify([search, view]));
  const questions = useEntities<QuestionData>("question", {
    query: search || undefined,
    filters: view === "all" ? undefined : { reviewed: view === "reviewed" },
    limit: 20,
    offset: page * 20,
  });
  return (
    <FlatList
      data={questions.data?.items || []}
      keyExtractor={(item) => item.id}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={[ui.content, { gap: 0 }]}
      refreshing={questions.loading && !!questions.data}
      onRefresh={questions.reload}
      ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
      ListHeaderComponent={
        <View style={[ui.stack, { marginBottom: 17 }]}>
          <Header title="题库" action={<Button small onPress={() => app.open(<QuestionEditor />)}>手动录题</Button>} />
          <Button tone="primary" icon={Camera} onPress={() => app.open(<RecognizeSheet />)}>拍题 / 导入</Button>
          <SearchInput
            value={query}
            onChange={setQuery}
            placeholder="搜索题干、学科或知识点"
          />
          <Tabs
            value={view}
            onChange={setView}
            options={[
              { id: "all", label: "全部" },
              { id: "pending", label: "待处理" },
              { id: "reviewed", label: "已校对" },
            ]}
          />
          <ErrorNotice error={questions.error} retry={questions.reload} />
        </View>
      }
      renderItem={({ item }) => <QuestionCard item={item} />}
      ListEmptyComponent={
        questions.error ? undefined : questions.loading ? (
          <Loading />
        ) : (
          <Empty icon={BookOpen}
            title={query ? "没找到相关题目" : view === "pending" ? "没有待处理的题目" : view === "reviewed" ? "还没有已校对的题目" : "题库还是空的"}
            description={query ? "换个关键词，或清除搜索再看。" : view === "reviewed" ? "在「待处理」核对并保存后，题目会出现在这里。" : view === "pending" ? "新拍的题图会先出现在这里。" : "题目校对后，可同步到电脑组卷。"}
            action={query || view !== "all" ? <Button small onPress={() => { setQuery(""); setView("all"); }}>显示全部题目</Button> : undefined} />
        )
      }
      ListFooterComponent={
        <Pagination
          page={page}
          unit="道"
          total={questions.data?.total}
          size={20}
          onChange={setPage}
        />
      }
    />
  );
}
function QuestionCard({ item }: { item: Entity<QuestionData> }) {
  const { colors, ui } = useTheme();
  const app = useMobile();
  const [answer, setAnswer] = useState(false);
  const op = useOperation();
  if (isPhotoInbox(item.data))
    return (
      <Card>
        <View style={[ui.row, ui.wrap, ui.between]}>
          <View style={ui.row}>
            <Camera size={18} color={colors.orange} />
            <Badge tone="orange">待识别照片</Badge>
          </View>
          <Text style={ui.small}>{formatDate(item.updatedAt)}</Text>
        </View>
        <Text style={ui.heading}>{item.data.title || "已保存的题目照片"}</Text>
        <View style={ui.row}>
          <Button
            style={ui.grow}
            tone="soft"
            icon={ScanText}
            onPress={() => app.open(<RecognizeSheet originalInbox={item} />)}
          >
            继续识别 / 手工录题
          </Button>
          <IconButton
            icon={Trash2}
            label="删除待识别照片"
            onPress={() => {
              void (async () => {
                if (
                  !(await app.confirm({
                    title: "删除待识别照片？",
                    message: "此项目会移入回收站，可在桌面端恢复。",
                    label: "删除",
                    danger: true,
                  }))
                )
                  return;
                if (
                  await op.run(() =>
                    app.request("entity.delete", {
                      id: item.id,
                      expectedRevision: item.revision,
                    }),
                  )
                )
                  app.refresh();
              })();
            }}
          />
        </View>
        <ErrorNotice error={op.error} />
      </Card>
    );
  return (
    <Card>
      <View style={[ui.row, ui.wrap, ui.between]}>
        <View style={[ui.row, ui.grow, ui.wrap]}>
          <Badge tone="blue">{types[item.data.type]}</Badge>
          {item.data.subject && (
            <Text style={[ui.small, { flexShrink: 1 }]}>{item.data.subject}</Text>
          )}
        </View>
        <Text style={ui.small}>{formatDate(item.updatedAt)}</Text>
      </View>
      <Text style={ui.text} numberOfLines={answer ? undefined : 5}>
        {item.data.stem}
      </Text>
      {item.data.figureAttachmentIds?.filter(id => !item.data.answerFigureAttachmentIds?.includes(id)).map(id => <AttachmentBlock key={id} id={id} />)}
      {["single", "multiple"].includes(item.data.type) && item.data.options?.map((option, index) => (
        <Text key={index} style={ui.small}>
          {String.fromCharCode(65 + index)}. {option}
        </Text>
      ))}
      {!!item.data.knowledgePoints?.length && <View style={[ui.row, ui.wrap]}>
        {item.data.knowledgePoints.map((point) => (
          <Badge key={point}>{point}</Badge>
        ))}
      </View>}
      {answer && (
        <View style={ui.info}>
          <Text style={[ui.text, { color: colors.green }]}>
            答案：{item.data.answer}
          </Text>
          {item.data.answerFigureAttachmentIds?.map(id => <AttachmentBlock key={id} id={id} />)}
          {item.data.explanation && (
            <Text style={ui.small}>{item.data.explanation}</Text>
          )}
        </View>
      )}
      <View style={[ui.row, ui.between]}>
        <Button small onPress={() => setAnswer(!answer)}>
          {answer ? "收起答案" : "查看答案"}
        </Button>
        <Button
          small
          icon={Pencil}
          onPress={() => app.open(<QuestionEditor original={item} />)}
        >
          编辑题目
        </Button>
      </View>
    </Card>
  );
}
function QuestionFields({
  data,
  onChange,
}: {
  data: QuestionData;
  onChange: (data: QuestionData) => void;
}) {
  const { ui } = useTheme();
  const [points, setPoints] = useState(data.knowledgePoints?.join("、") || "");
  const [details, setDetails] = useState(false);
  return (
    <View style={ui.stack}>
      <Select
        label="题型"
        value={data.type}
        options={Object.entries(types).map(([id, label]) => ({ id, label }))}
        onChange={(type) =>
          onChange({ ...data, type: type as QuestionData["type"] })
        }
      />
      <Input
        label="题干"
        multiline
        style={{ minHeight: 160 }}
        value={data.stem}
        onChangeText={(stem) => onChange({ ...data, stem })}
        hint="公式保留 LaTeX 原文，桌面组卷时安全排版。"
      />
      {["single", "multiple"].includes(data.type) && (
        <Input
          label="选项"
          multiline
          value={data.options?.join("\n") || ""}
          onChangeText={(text) =>
            onChange({ ...data, options: text.split("\n") })
          }
          hint="每行一个选项，不用填写 A、B 编号。"
        />
      )}
      <Input
        label="参考答案"
        multiline
        value={data.answer}
        onChangeText={(answer) => onChange({ ...data, answer })}
      />
      <Input
        label="解析"
        multiline
        value={data.explanation || ""}
        onChangeText={(explanation) => onChange({ ...data, explanation })}
      />
      <Button onPress={() => setDetails(!details)} icon={details ? ChevronUp : ChevronDown}>
        {details ? "收起学科与来源" : "学科、知识点与来源"}
      </Button>
      {details && <>
      <Input
        label="学科"
        value={data.subject || ""}
        onChangeText={(subject) => onChange({ ...data, subject })}
      />
      <Input
        label="年级"
        value={data.grade || ""}
        onChangeText={(grade) => onChange({ ...data, grade })}
      />
      <Select
        label="难度"
        value={data.difficulty || "medium"}
        options={Object.entries(difficulties).map(([id, label]) => ({
          id,
          label,
        }))}
        onChange={(difficulty) =>
          onChange({
            ...data,
            difficulty: difficulty as QuestionData["difficulty"],
          })
        }
      />
      <Input
        label="知识点"
        value={points}
        onChangeText={(text) => {
          setPoints(text);
          onChange({
            ...data,
            knowledgePoints: text
              .split(/[、，,]/)
              .map((t) => t.trim())
              .filter(Boolean),
          });
        }}
        hint="多个知识点用顿号分隔。"
      />
      <Input
        label="题目来源"
        value={data.source || ""}
        onChangeText={(source) => onChange({ ...data, source })}
      />
      </>}
    </View>
  );
}
function QuestionEditor({ original }: { original?: Entity<QuestionData> }) {
  const { ui } = useTheme();
  const app = useMobile();
  const [initial] = useState(original?.data || blank());
  const [data, setData] = useState(initial);
  const close = useCloseGuard(JSON.stringify(data) !== JSON.stringify(initial));
  const op = useOperation();
  const save = async () => {
    const result = await op.run(async () => {
      return app.request("entity.put", {
        kind: "question",
        data: reviewedQuestion(data),
        ...(original
          ? { id: original.id, expectedRevision: original.revision }
          : {}),
      });
    }, "题目已校对保存");
    if (result) {
      app.refresh();
      app.close();
    }
  };
  const remove = async () => {
    if (
      !original ||
      !(await app.confirm({
        title: "删除这道题？",
        message: "已保存试卷中的题目快照仍会保留。",
        label: "删除习题",
        danger: true,
      }))
    )
      return;
    if (
      await op.run(
        () =>
          app.request("entity.delete", {
            id: original.id,
            expectedRevision: original.revision,
          }),
        "习题已删除",
      )
    ) {
      app.refresh();
      app.close();
    }
  };
  return (
    <Sheet
      title={original ? "编辑题目" : "手动录题"}
      onClose={close}
      busy={op.busy}
      footer={
        <Button tone="primary" icon={Save} busy={op.busy} onPress={save}>
          保存校对后的题目
        </Button>
      }
    >
      <QuestionFields data={data} onChange={setData} />
      {data.attachmentIds?.map((id) => (
        <View key={id} style={ui.stack}>
          <AttachmentBlock id={id} />
          {data.answerFigureAttachmentIds?.includes(id) ? <Text style={ui.small}>参考答案图 · 仅教师可见</Text> : <Toggle
            label="作为试卷附图（确认不含答案）"
            value={data.figureAttachmentIds?.includes(id) || false}
            onChange={(checked) =>
              setData({
                ...data,
                figureAttachmentIds: checked
                  ? [...new Set([...(data.figureAttachmentIds || []), id])]
                  : data.figureAttachmentIds?.filter((value) => value !== id),
              })
            }
          />}
        </View>
      ))}
      <ErrorNotice error={op.error} />
      {original && (
        <Button small tone="danger" icon={Trash2} onPress={remove}>
          删除习题
        </Button>
      )}
    </Sheet>
  );
}

export function RecognizeSheet({
  originalInbox,
}: {
  originalInbox?: Entity<QuestionData>;
}) {
  const { ui } = useTheme();
  const app = useMobile();
  const cameraPermission = useCapturePermission("相机", ImagePicker.getCameraPermissionsAsync, ImagePicker.requestCameraPermissionsAsync);
  const [inbox, setInbox] = useState(originalInbox);
  const [pickedAttachment, setAttachment] = useState<Attachment | null>(null);
  const [text, setText] = useState(
    originalInbox?.data.stem === "待识别照片"
      ? ""
      : originalInbox?.data.stem || "",
  );
  const [providerId, setProviderId] = useState("");
  const [drafts, setDrafts] = useState<QuestionData[]>([]);
  const [active, setActive] = useState(0);
  const op = useOperation();
  const sourceId = inbox?.data.attachmentIds?.[0];
  const storedPhoto = useResource<Attachment[]>(
    `inbox-photo:${sourceId || "none"}`,
    () =>
      sourceId
        ? app.request("attachments.list", { ids: [sourceId] })
        : Promise.resolve([]),
  );
  const attachment = pickedAttachment ?? storedPhoto.data?.find(photo => photo.id === sourceId);
  const currentPhotoSaved =
    !!attachment && !!inbox?.data.attachmentIds?.includes(attachment.id);
  const savedText =
    inbox?.data.stem === "待识别照片" ? "" : inbox?.data.stem || "";
  const close = useCloseGuard(
    (!!attachment && !currentPhotoSaved) ||
      text !== savedText ||
      !!drafts.length,
  );
  const ensureInbox = async () => {
    if (!attachment) return undefined;
    if (currentPhotoSaved && text === savedText) return inbox;
    const saved = await savePhotoInbox(app.workspace, attachment, {
      text,
      existing: currentPhotoSaved ? inbox : undefined,
    });
    setInbox(saved);
    app.refresh();
    return saved;
  };
  const pick = async (camera: boolean) => {
    const result = await op.run(async () => {
      if (camera && !await cameraPermission.allow()) return null;
      const selected = camera
        ? await ImagePicker.launchCameraAsync({
            mediaTypes: ["images"],
            quality: 0.9,
            allowsEditing: false,
          })
        : await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ["images"],
            quality: 0.9,
            allowsMultipleSelection: false,
          });
      if (selected.canceled || !selected.assets[0]) return null;
      const asset = selected.assets[0];
      cameraPermission.dismiss();
      const captured = await app.workspace.importAttachment(
        asset.uri,
        asset.fileName || `拍题-${Date.now()}.jpg`,
        asset.mimeType || "image/jpeg",
      );
      setInbox(undefined);
      setAttachment(captured);
      setProviderId("");
      const saved = await savePhotoInbox(app.workspace, captured, { text });
      return { captured, saved };
    });
    if (result) {
      setAttachment(result.captured);
      setInbox(result.saved);
      app.refresh();
    }
  };
  const recognize = async () => {
    const result = await op.run(async () => {
      if (!attachment && !text.trim())
        throw new Error("请先拍照、选图或输入题目文字。");
      await ensureInbox();
      return app.request<{ questions: QuestionData[] }>("questions.recognize", {
        attachmentId: attachment?.id,
        text: text || undefined,
        providerId: providerId || undefined,
      });
    });
    if (result) {
      setDrafts(
        result.questions.map((question) => ({
          ...question,
          attachmentIds: attachment
            ? [...new Set([...(question.attachmentIds || []), attachment.id])]
            : question.attachmentIds,
        })),
      );
      setActive(0);
      if (!result.questions.length)
        app.notify("没有识别到完整题目，可以重新拍照或手动录题。");
    }
  };
  const save = async () => {
    const result = await op.run(
      async () =>
        completePhotoInbox(app.workspace, drafts, await ensureInbox()),
      `已保存 ${drafts.length} 道校对后的题目`,
    );
    if (result) {
      app.refresh();
      app.close();
    }
  };
  return (
    <Sheet
      title={drafts.length ? "校对识别结果" : "拍题 / 导入"}
      onClose={close}
      busy={op.busy}
      footer={
        <View style={ui.stack}>
          <Button
            tone="primary"
            icon={drafts.length ? Check : Sparkles}
            busy={op.busy}
            onPress={drafts.length ? save : recognize}
          >
            {drafts.length ? "保存已校对题目" : "开始识别"}
          </Button>
          {!drafts.length && attachment && (
            <Button
              busy={op.busy}
              icon={Save}
              onPress={async () => {
                if (
                  await op.run(
                    ensureInbox,
                    "已留在「待处理」",
                  )
                )
                  app.close();
              }}
            >
              保存待识别，稍后继续
            </Button>
          )}
        </View>
      }
    >
      {drafts.length ? (
        <>
          <View style={[ui.row, ui.wrap]}>
            {drafts.map((_, index) => (
              <Button
                small
                key={index}
                tone={active === index ? "soft" : "default"}
                onPress={() => setActive(index)}
              >{`第 ${index + 1} 题`}</Button>
            ))}
          </View>
          {drafts[active] && (
            <QuestionFields
              key={`${active}:${drafts.length}`}
              data={drafts[active]}
              onChange={(value) =>
                setDrafts((all) =>
                  all.map((item, index) => (index === active ? value : item)),
                )
              }
            />
          )}
          <Button
            small
            tone="danger"
            icon={Trash2}
            onPress={async () => {
              if (!(await app.confirm({
                title: `移除第 ${active + 1} 题？`, message: "这道题的校对内容会被移除，原始材料仍会保留。",
                label: "移除题目", danger: true,
              }))) return;
              setDrafts((all) => all.filter((_, index) => index !== active));
              setActive(Math.max(0, active - 1));
            }}
          >
            移除当前题目
          </Button>
          {attachment && <AttachmentBlock id={attachment.id} />}
        </>
      ) : (
        <>
          <View style={ui.row}>
            <Button
              style={ui.grow}
              icon={Camera}
              disabled={op.busy}
              onPress={() => cameraPermission.blocked ? cameraPermission.openSettings() : pick(true)}
            >
              {cameraPermission.blocked ? "去设置开启相机" : "拍摄题目"}
            </Button>
            <Button
              style={ui.grow}
              icon={ImagePlus}
              disabled={op.busy}
              onPress={() => pick(false)}
            >
              从相册选择
            </Button>
          </View>
          <ErrorNotice error={cameraPermission.hint} />
          {cameraPermission.denied && !cameraPermission.blocked && <Button onPress={cameraPermission.openSettings}>打开系统设置</Button>}
          {attachment && (
            <>
              <AttachmentBlock id={attachment.id} />
              {currentPhotoSaved && (
                <Info>原图已存到本机，离线也能查看。</Info>
              )}
              <Button
                small
                disabled={op.busy}
                onPress={() => {
                  setAttachment(null);
                  setInbox(undefined);
                  setProviderId("");
                }}
              >
                换为纯文字输入（已存照片仍保留）
              </Button>
              <Button
                small
                tone="soft"
                icon={Pencil}
                disabled={op.busy}
                onPress={() => {
                  setDrafts([{ ...blank(), attachmentIds: [attachment.id] }]);
                  setActive(0);
                }}
              >
                对照照片手工录题
              </Button>
            </>
          )}
          <Input
            label="或粘贴题目文字"
            multiline
            style={{ minHeight: 160 }}
            value={text}
            onChangeText={setText}
          />
          <ProviderSelect
            capability={attachment ? "vision" : "text"}
            value={providerId}
            onChange={setProviderId}
          />
          <Info>
            保存前请核对公式、条件和选项。用于学生试卷的附图需单独选定。
          </Info>
        </>
      )}
      <ErrorNotice error={op.error} />
      <ErrorNotice
        error={
          storedPhoto.error ||
          (sourceId && !storedPhoto.loading && !storedPhoto.data?.length
            ? "原始照片尚未同步到本机，请完成附件同步后重新打开。"
            : "")
        }
        retry={storedPhoto.reload}
      />
    </Sheet>
  );
}
