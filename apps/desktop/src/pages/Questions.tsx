import { PaperCrop, isCropSource, type CropLocation } from "../resources/PaperCrop";
import { RangeSummary } from "../resources/RangeSummary";
import { PackProgress, packSize, usePaddlePack } from "../components/PaddleOcrPack";
import { cleanQuestion, cleanRadicals } from "@classmemo/shared";
import { openScienceEditor } from "../components/science-editor";
import { maskedCopy } from "../components/image-mask";
import { useEffect, useRef, useState } from "react";
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Crop,
  FileImage,
  FileText,
  ImagePlus,
  Info,
  Pencil,
  Plus,
  Save,
  ScanText,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import type { Attachment, Entity, QuestionData } from "@classmemo/shared";
import {
  bridge,
  difficultyLabels,
  errorMessage,
  displayDate,
  putEntity,
  questionTypes,
  request,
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
  MathText,
  ProviderSelect,
  TagInput,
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
} from "../components/ui";

export const blankQuestion = (): QuestionData => ({
  stem: "",
  type: "short",
  answer: "",
  explanation: "",
  subject: "",
  grade: "",
  knowledgePoints: [],
  difficulty: "medium",
  reviewed: false,
});

export function QuestionsPage({ reviewOnly = false }: { reviewOnly?: boolean } = {}) {
  const app = useApp();
  const searchInput = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(app.route.query || "");
  const search = useDebounced(query);
  const [page, setPage] = useState(0);
  const [editor, setEditor] = useState<Entity<QuestionData> | "new" | null>(
    null,
  );
  const [recognize, setRecognize] = useState<boolean | Entity<QuestionData>>(app.route.action === "import");
  const op = useOperation();
  const questions = useEntities<QuestionData>("question", {
    query: search || undefined,
    filters: reviewOnly ? { reviewed: false } : undefined,
    limit: 20,
    offset: page * 20,
  });
  useEffect(() => {
    setPage(0);
  }, [search]);
  useEffect(() => { if (app.route.action === "import") setRecognize(true); }, [app.route]);
  useLinkedEntity<QuestionData>(app.route.id, item => {
    if (item.data.source === "photo-inbox" && !item.data.reviewed) setRecognize(item);
    else setEditor(item);
  }, ["question"]);
  const remove = async (item: Entity<QuestionData>) => {
    if (
      !(await app.confirm({
        title: "删除这道习题？",
        message: "习题会移入回收站，已保存试卷中的题目快照仍然保留。",
        confirmLabel: "删除习题",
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
        "习题已移入回收站",
      )
    )
      app.refresh();
  };
  return (
    <>
      <PageHeader
        title={reviewOnly ? "识题与校对" : "习题库"}
        description={reviewOnly ? "导入图片或文档，或继续处理手机传来的题目。确认后可在题库组卷。" : "把值得留下的好题，整理成自己的教学资源。"}
        actions={
          <>
            {!reviewOnly && <Button icon={Plus} onClick={() => setEditor("new")}>
              手动录题
            </Button>}
            <Button
              tone={questions.data && questions.data.total === 0 && !search.trim() ? undefined : "primary"}
              icon={ScanText}
              onClick={() => setRecognize(true)}
            >
              图片 / 文档识题
            </Button>
          </>
        }
      />
      {(!!search.trim() || !questions.data || questions.data.total > 0) && (
      <div className="toolbar">
        <span className="subtle">
          {questions.data && (reviewOnly ? "待校对" : "已保存") + " " + questions.data.total + " 道习题"}
        </span>
        <SearchField inputRef={searchInput}
          label="搜索习题"
          value={query}
          onChange={setQuery}
          placeholder="搜索题干、学科或知识点"
        />
      </div>
      )}
      <InlineError error={op.error} />
      <ResourceBody resource={questions}>{({ items }) => !items.length && search.trim() ? (
        <Panel><FilteredEmpty focusTarget={searchInput} title="没有找到相关习题" onReset={() => setQuery("")} /></Panel>
      ) : !items.length ? (
        <Panel>
          <EmptyState
            icon={BookOpen}
            title={reviewOnly ? "没有待校对的题目" : "还没有已保存的习题"}
            description={
              reviewOnly ? "可以从图片、PDF 或文本文档开始识题。" : "上传图片或文档识别后校对入库，也可以直接手动录入。每道题都保留答案与解析。"
            }
            action={
              <Button
                tone="primary"
                icon={Plus}
                onClick={() => reviewOnly ? setRecognize(true) : setEditor("new")}
              >
                {reviewOnly ? "导入题目" : "录入第一道题"}
              </Button>
            }
          />
        </Panel>
      ) : (
        <div className="question-grid">
          {items.map((item, index) => (
            <QuestionCard
              key={item.id}
              question={item.data}
              index={page * 20 + index + 1}
              footer={
                <>
                  <span className="subtle tiny">
                    {displayDate(item.updatedAt)} ·{" "}
                    {item.data.reviewed ? "已校对" : item.data.source === "photo-inbox" ? "待识别照片" : "待校对"}
                  </span>
                  <div className="button-group">
                    {item.data.source === "photo-inbox" && !item.data.reviewed && <Button small icon={ScanText} onClick={() => setRecognize(item)}>继续识别照片</Button>}
                    <IconButton
                      icon={Pencil}
                      label={`编辑题目：${item.data.stem.slice(0, 35)}`}
                      onClick={() => setEditor(item)}
                    />
                    <IconButton
                      icon={Trash2}
                      danger
                      label="删除题目"
                      onClick={() => void remove(item)}
                    />
                  </div>
                </>
              }
            />
          ))}
        </div>
      )}</ResourceBody>
      <Pagination
        page={page}
        unit="道"
        total={questions.data?.total}
        pageSize={20}
        onChange={setPage}
      />
      {editor && (
        <QuestionEditor
          original={editor === "new" ? undefined : editor}
          onClose={() => setEditor(null)}
        />
      )}
      {recognize && <QuestionRecognition inbox={typeof recognize === "object" ? recognize : undefined} onClose={() => setRecognize(false)} />}
    </>
  );
}

export function QuestionCard({
  question,
  index,
  footer,
  figures,
}: {
  question: QuestionData;
  figures?: React.ReactNode;
  index?: number;
  footer?: React.ReactNode;
}) {
  const [answer, setAnswer] = useState(false);
  return (
    <article className="question-card">
      <div className="row between">
        <div className="pills">
          <Badge tone="blue">{questionTypes[question.type]}</Badge>
          {question.difficulty && (
            <Badge>{difficultyLabels[question.difficulty]}</Badge>
          )}
          {question.subject && (
            <span className="subtle tiny">{question.subject}</span>
          )}
        </div>
        {index && (
          <span className="subtle tiny">{String(index).padStart(2, "0")}</span>
        )}
      </div>
      <h3>
        <MathText text={question.stem} />
      </h3>
      {figures}
      {question.figureAttachmentIds?.filter(id => !question.answerFigureAttachmentIds?.includes(id)).map(id => <img key={id} src={bridge().attachmentUrl(id)} alt="试题附图" style={{maxWidth:"100%",height:"auto"}} />)}
      {question.options?.length ? (
        <div className="question-options">
          {question.options.map((option, optionIndex) => (
            <MathText
              key={optionIndex}
              text={`${String.fromCharCode(65 + optionIndex)}. ${option}`}
            />
          ))}
        </div>
      ) : null}
      <div className="pills mt-sm">
        {question.knowledgePoints?.map((point) => (
          <Badge key={point}>{point}</Badge>
        ))}
      </div>
      <div className="row between mt-sm">
        <Button
          small
          tone="ghost"
          icon={answer ? ChevronUp : ChevronDown}
          onClick={() => setAnswer(!answer)}
        >
          {answer ? "收起答案" : "查看答案"}
        </Button>
      </div>
      {answer && (
        <div className="question-answer">
          <MathText text={`答案：${question.answer || "未填写"}`} />
          {question.answerFigureAttachmentIds?.map((id, index) => <img key={id} className="question-answer-figure" src={bridge().attachmentUrl(id)} alt={'参考答案图 ' + (index + 1)} />)}
          {question.explanation && (
            <div className="subtle mt-sm">
              <MathText text={question.explanation} />
            </div>
          )}
        </div>
      )}
      {footer && <div className="question-footer">{footer}</div>}
    </article>
  );
}

export function QuestionFields({
  value,
  onChange,
  prefix = "",
}: {
  value: QuestionData;
  onChange: (value: QuestionData) => void;
  prefix?: string;
}) {
  const [preview, setPreview] = useState(false);
  const set = (patch: Partial<QuestionData>) =>
    onChange({ ...value, ...cleanQuestion(patch) });
  return (
    <>
      <div className="form-grid">
        <Field label={`${prefix}题型`}>
          <select
            value={value.type}
            onChange={(e) =>
              set({ type: e.target.value as QuestionData["type"] })
            }
          >
            {Object.entries(questionTypes).map(([id, name]) => (
              <option value={id} key={id}>
                {name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={`${prefix}难度`}>
          <select
            value={value.difficulty || "medium"}
            onChange={(e) =>
              set({ difficulty: e.target.value as QuestionData["difficulty"] })
            }
          >
            {Object.entries(difficultyLabels).map(([id, name]) => (
              <option value={id} key={id}>
                {name}
              </option>
            ))}
          </select>
        </Field>
        <Field
          label={`${prefix}题干`}
          className="full"
          hint="支持 $公式$ 与 $$独立公式$$，不会执行题目中的 HTML。"
        >
          <textarea
            aria-label={`${prefix}题干`}
            value={value.stem}
            onChange={(e) => set({ stem: e.target.value })}
            style={{ minHeight: 120 }}
            placeholder="输入完整题干，或粘贴识别结果"
          />
        </Field>
        <div className="full"><Button small onClick={() => openScienceEditor(bridge(), (student, teacher) => {
          set({
            attachmentIds:[...new Set([...(value.attachmentIds || []), student, ...(teacher ? [teacher] : [])])],
            figureAttachmentIds:[...new Set([...(value.figureAttachmentIds || []),student])],
            ...(teacher ? {answerFigureAttachmentIds:[...new Set([...(value.answerFigureAttachmentIds || []),teacher])]} : {}),
          });
        })}>数理化作图</Button></div>
        {value.figureAttachmentIds?.some(id => !value.answerFigureAttachmentIds?.includes(id)) && <div className="full field-crop-images">
          {value.figureAttachmentIds.filter(id => !value.answerFigureAttachmentIds?.includes(id)).map((id, i) =>
            <img key={id} src={bridge().attachmentUrl(id)} alt={`学生卷题图 ${i + 1}`} />)}
        </div>}
        {["single", "multiple"].includes(value.type) && (
          <Field
            label={`${prefix}选项`}
            className="full"
            hint="每行一个选项，不需要填写 A、B 等编号。"
          >
            <textarea
              value={value.options?.join("\n") || ""}
              onChange={(e) => set({ options: e.target.value.split("\n") })}
              placeholder={"第一个选项\n第二个选项\n第三个选项\n第四个选项"}
            />
          </Field>
        )}
        <Field label={`${prefix}参考答案`} className="full">
          <textarea
            aria-label={`${prefix}参考答案`}
            value={value.answer}
            onChange={(e) => set({ answer: e.target.value })}
            placeholder="填入校对后的答案"
            style={{ minHeight: 75 }}
          />
        </Field>
        {!!value.answerFigureAttachmentIds?.length && <div className="full field-crop-images">
          {value.answerFigureAttachmentIds.map((id, i) => <img key={id} src={bridge().attachmentUrl(id)} alt={`教师参考答案图 ${i + 1}`} />)}
        </div>}
        <Field label={`${prefix}解析`} className="full">
          <textarea
            value={value.explanation || ""}
            onChange={(e) => set({ explanation: e.target.value })}
            placeholder="解题思路、关键步骤或常见误区"
          />
        </Field>
        <Field label={`${prefix}学科`}>
          <input
            value={value.subject || ""}
            onChange={(e) => set({ subject: e.target.value })}
            placeholder="数学"
          />
        </Field>
        <Field label={`${prefix}年级`}>
          <input
            value={value.grade || ""}
            onChange={(e) => set({ grade: e.target.value })}
            placeholder="七年级"
          />
        </Field>
        <Field
          label={`${prefix}知识点`}
          className="full"
          hint="多个知识点用顿号分隔。"
        >
          <TagInput
            label={`${prefix}知识点`}
            value={value.knowledgePoints}
            onChange={(knowledgePoints) => set({ knowledgePoints })}
            placeholder="整式、合并同类项"
          />
        </Field>
        <Field label={`${prefix}来源`} className="full">
          <input
            value={value.source || ""}
            onChange={(e) => set({ source: e.target.value })}
            placeholder="选填：教材、教辅、课堂自编等"
          />
        </Field>
      </div>
      <Button
        className="mt"
        small
        tone="ghost"
        icon={preview ? ChevronUp : ChevronDown}
        onClick={() => setPreview(!preview)}
      >
        {preview ? "收起排版预览" : "预览题目与公式"}
      </Button>
      {preview && (
        <div className="mt-sm">
          <QuestionCard question={value} />
        </div>
      )}
      <QuestionAttachments value={value} onChange={onChange} />
    </>
  );
}

function QuestionAttachments({ value, onChange }: { value: QuestionData; onChange: (value: QuestionData) => void }) {
  const op = useOperation();
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [error, setError] = useState('');
  const ids = [...new Set([...(value.attachmentIds || []), ...(value.figureAttachmentIds || []), ...(value.answerFigureAttachmentIds || [])])];
  const key = ids.join(',');
  useEffect(() => {
    let live = true;
    if (!ids.length) { setAttachments([]); return; }
    void request<Attachment[]>('attachments.list', { ids }).then(files => { if (live) { setAttachments(files); setError(''); } }).catch(failure => { if (live) setError(failure instanceof Error ? failure.message : '附件读取失败'); });
    return () => { live = false; };
  }, [key]);
  const add = async () => {
    const files = await op.run(() => bridge().pickFiles('image'));
    if (files?.length) onChange({ ...value, attachmentIds: [...new Set([...(value.attachmentIds || []), ...files.map(file => file.id)])] });
  };
  const answers = value.answerFigureAttachmentIds || [];
  return <div className="mt">
    <div className="row between"><h3>原始材料与试卷附图</h3><Button small icon={ImagePlus} busy={op.busy} onClick={() => void add()}>添加图片</Button></div>
    {!!ids.length && <details className="mt-sm" open={value.figureAttachmentIds?.length || answers.length ? undefined : true}>
      <summary>查看原件与附图设置（{ids.length}）</summary>
      <p className="field-hint mt-sm">原件供校对。勾选附图前，请确认其中没有答案或解析。</p>
      {attachments.map(file => <div key={file.id} className="mt"><AttachmentView id={file.id} />
        {answers.includes(file.id) ? <span className="field-hint">参考答案图 · 仅在答案中展示</span> :
          file.mimeType.startsWith('image/') && <label className="checkbox-label mt-sm">
            <input type="checkbox" checked={value.figureAttachmentIds?.includes(file.id) || false}
              onChange={event => onChange({ ...value, figureAttachmentIds: event.target.checked
                ? [...new Set([...(value.figureAttachmentIds || []), file.id])]
                : value.figureAttachmentIds?.filter(id => id !== file.id) })} />
            作为试卷附图：已确认图片不含答案
          </label>}
      </div>)}
    </details>}
    <InlineError error={error || op.error} />
  </div>;
}

function reviewedText(question: QuestionData): QuestionData {
  const visibleFigures = question.figureAttachmentIds?.filter(id => !question.answerFigureAttachmentIds?.includes(id));
  const stem = question.stem.trim() || (visibleFigures?.length ? "原题见图" : "");
  const answer = question.answer.trim() || (question.answerFigureAttachmentIds?.length ? "见参考答案图" : "");
  if (!stem || !answer) throw Error("请为每道题补全题干和参考答案，可填写文字或截取原图。");
  return cleanQuestion({ ...question, stem, answer, ...(visibleFigures ? { figureAttachmentIds: visibleFigures } : {}) });
}

function QuestionEditor({
  original,
  onClose,
}: {
  original?: Entity<QuestionData>;
  onClose: () => void;
}) {
  const app = useApp();
  const [initial] = useState(original?.data || blankQuestion());
  const [data, setData] = useState(initial);
  const op = useOperation();
  const close = useGuardedClose(
    JSON.stringify(data) !== JSON.stringify(initial),
    onClose,
  );
  const save = async () => {
    const result = await op.run(async () => {
      const reviewed = reviewedText(data);
      if (
        ["single", "multiple"].includes(data.type) &&
        (data.options?.filter(Boolean).length || 0) < 2
      )
        throw new Error("选择题至少需要两个选项。");
      return putEntity(
        "question",
        {
          ...reviewed,
          source: data.source === "photo-inbox" ? "照片手动校对" : data.source,
          options: data.options?.map((option) => option.trim()).filter(Boolean),
          reviewed: true,
        },
        original,
      );
    }, "题目已校对并保存");
    if (result) {
      app.refresh();
      onClose();
    }
  };
  return (
    <Dialog
      title={original ? "编辑题目" : "手动录题"}
      subtitle="保存即表示你已核对题干、选项和参考答案。"
      wide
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
            保存题目
          </Button>
        </>
      }
    >
      {data.teachingRange && <RangeSummary ranges={[data.teachingRange]}/>}
      <QuestionFields value={data} onChange={setData} />
      <InlineError error={op.error} />
    </Dialog>
  );
}

export interface ResourceIntake {
  initialDrafts?: QuestionData[];
  sourcePage?: { file: Attachment; page: number; previewId: string };
  files: Attachment[];
  answerIds: string[];
  defaults: Partial<QuestionData>;
  saveReviewed: (questions: QuestionData[]) => Promise<unknown>;
}
export function QuestionRecognition({ onClose, inbox, resource }: { onClose: () => void; inbox?: Entity<QuestionData>; resource?: ResourceIntake }) {
  const app = useApp();
  const [attachments, setAttachments] = useState<Attachment[]>(resource?.files || []);
  const [text, setText] = useState("");
  const [textProviderId, setTextProviderId] = useState("");
  const [visionProviderId, setVisionProviderId] = useState("");
  const [warnings, setWarnings] = useState<string[]>([]);
  const [sourceError, setSourceError] = useState("");
  useEffect(() => {
    if (!inbox) return;
    let live = true;
    void request<Attachment[]>("attachments.list", { ids: inbox.data.attachmentIds || [] }).then(files => {
      if (!live) return;
      setAttachments(files);
      if (files.length !== (inbox.data.attachmentIds || []).length) setSourceError("部分原始照片尚未同步到本机，请同步附件后重新打开。");
    }).catch(error => { if (live) setSourceError(error instanceof Error ? error.message : "原件读取失败"); });
    return () => { live = false; };
  }, [inbox?.id]);
  const isTextDocument = (attachment: Attachment) =>
    /\.(docx|txt|md)$/i.test(attachment.name) ||
    attachment.mimeType.startsWith("text/");
  const pack = usePaddlePack();
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => { open.current = false; };
  }, []);
  const [choice, setChoice] = useState<"local" | "ai">();
  const [scannedPdfs, setScannedPdfs] = useState<string[]>([]);
  const hasScans = attachments.some(file => !isTextDocument(file));
  const hasService = app.providers.some(provider => provider.enabled && provider.capabilities.includes(hasScans ? "vision" : "text"));
  const local = pack.supported && (choice ? choice === "local" : !pack.state || pack.state.installed || !hasService);
  const requiresOcr = (file: Attachment) => file.mimeType.startsWith("image/") || /\.(png|jpe?g|webp|bmp|gif)$/i.test(file.name) || scannedPdfs.includes(file.id);
  const needsPack = local && attachments.some(requiresOcr) && !pack.state?.installed;
  const [drafts, setDrafts] = useState<QuestionData[]>(resource?.initialDrafts || []);
  const [crop, setCrop] = useState<CropLocation>();
  const [lastCrop, setLastCrop] = useState<CropLocation>();
  const sourcePage = resource?.sourcePage;
  const cropFiles = attachments.filter(isCropSource).map(f => f.id === sourcePage?.previewId ? sourcePage.file : f);
  function startCrop(id?: string) {
    const wanted = id && id === sourcePage?.previewId ? sourcePage.file.id : id || lastCrop?.id;
    const file = cropFiles.find(f => f.id === wanted) || cropFiles[0];
    if (file) setCrop({ id: file.id, page: lastCrop?.id === file.id ? lastCrop.page : sourcePage?.file.id === file.id ? sourcePage.page : 1 });
  }
  const [status, setStatus] = useState("");
  const [active, setActive] = useState(0);
  const op = useOperation();
  const close = useGuardedClose(
    !!text || !!drafts.length || (!inbox && !resource && !!attachments.length),
    onClose,
  );
  const pick = async (kind: "image" | "document") => {
    const files = await op.run(() => bridge().pickFiles(kind));
    if (files?.length) setAttachments((all) => [...all, ...files]);
  };
  const [remaining, setRemaining] = useState<{ files: Attachment[]; text: string }>();
  const originalIds = useRef(new Map<string,string>());
  async function obscure(file: Attachment) {
    const copy = await op.run(() => maskedCopy(bridge(),file));
    if (!copy) return;
    originalIds.current.set(copy.id,originalIds.current.get(file.id) || file.id);
    const replace = (item: Attachment) => item.id === file.id ? copy : item;
    setAttachments(items => items.map(replace));
    setRemaining(current => current && { ...current, files:current.files.map(replace) });
  }
  const [recognizedIds, setRecognizedIds] = useState<string[]>([]);
  const recognize = async (retry = false) => {
    const inputs = retry && remaining ? remaining : { files: attachments, text: text.trim() };
    const result = await op.run(async () => {
      if (!inputs.files.length && !inputs.text) throw Error("请先选择图片、文档，或粘贴题目文字。");
      if (local && inputs.files.some(requiresOcr) && !pack.state?.installed) {
        setStatus("正在准备离线识别包…");
        const installed = await pack.change("install");
        if (!installed.installed) throw Error("识别包尚未安装完成，请稍后重试。");
      }
      const questions: QuestionData[] = [], notices: string[] = [], ids: string[] = [];
      const pending = { files: [] as Attachment[], text: "" };
      const sources = [...(inputs.text ? [null] : []), ...inputs.files];
      for (const [index, file] of sources.entries()) {
        if (!open.current) break;
        const name = file?.name || "粘贴的文字";
        setStatus(`正在识别 ${index + 1} / ${sources.length}：${name}`);
        try {
          const response = await request<{ questions: QuestionData[]; warnings?: string[]; requiresOcrPack?: boolean }>("questions.recognize", {
            ...(file ? { attachmentId: file.id } : { text: inputs.text }),
            ...(local ? { recognitionMode: "local" } : { providerId: ((!file || isTextDocument(file)) ? textProviderId : visionProviderId) || undefined }),
          });
          if (response.requiresOcrPack && file) {
            setScannedPdfs(previous => [...new Set([...previous, file.id])]);
            notices.push(name + " 含有扫描页，下载识别包后可以继续。");
            pending.files.push(file);
            continue;
          }
          notices.push(...(response.warnings || []));
          if (!response.questions.length) throw Error("未识别到完整题目");
          for (const question of response.questions) {
            const draft = { ...cleanQuestion({ ...question }), ...(file ? { attachmentIds: [...new Set([...(question.attachmentIds || []), file.id])] } : {}) };
            if (inbox?.data.subject) draft.subject = inbox.data.subject;
            if (inbox?.data.grade) draft.grade = inbox.data.grade;
            if (inbox?.data.teachingRange) draft.teachingRange = inbox.data.teachingRange;
            questions.push(resource ? {
              ...draft, ...resource.defaults,
              knowledgePoints: [...new Set([...(draft.knowledgePoints || []), ...(resource.defaults.knowledgePoints || [])])],
              attachmentIds: [...new Set([...(draft.attachmentIds || []), ...resource.answerIds])],
            } : draft);
          }
          if (file) ids.push(originalIds.current.get(file.id) || file.id);
        } catch (error) {
          notices.push(name + "：" + errorMessage(error));
          if (file) pending.files.push(file); else pending.text = inputs.text;
        }
      }
      return { questions, notices, ids, pending };
    });
    setStatus("");
    if (!result) return;
    setRemaining(result.pending.files.length || result.pending.text ? result.pending : undefined);
    setWarnings(result.notices);
    setRecognizedIds(previous => [...new Set([...(retry ? previous : []), ...result.ids])]);
    setDrafts(previous => retry ? [...previous, ...result.questions] : result.questions);
    if (!retry) setActive(0);
  };
  const save = async () => {
    const result = await op.run(async () => {
      const reviewed = drafts.map(reviewedText);
      if (resource) return resource.saveReviewed(reviewed);
      const remainingPhotos = (inbox?.data.attachmentIds || []).filter(id => !recognizedIds.includes(id));
      return request("entity.batch", {
        operations: [...reviewed.map((data) => ({
          method: "entity.put",
          params: { kind: "question", data: { ...data, source: data.source === "photo-inbox" ? "照片识别" : data.source, reviewed: true } },
        })), ...(inbox ? [remainingPhotos.length
          ? { method: "entity.put", params: { id: inbox.id, expectedRevision: inbox.revision, kind: "question", data: { ...inbox.data, attachmentIds: remainingPhotos } } }
          : { method: "entity.delete", params: { id: inbox.id, expectedRevision: inbox.revision } }] : [])],
      });
    }, `已保存 ${drafts.length} 道校对后的题目`);
    if (result) {
      app.refresh();
      onClose();
    }
  };
  if (crop) return <PaperCrop files={cropFiles} answerIds={resource?.answerIds || []} start={crop} number={drafts.length + 1}
    onClose={() => setCrop(undefined)} onDone={(extracted, location) => {
      const defaults = resource?.defaults || inbox?.data;
      const draft = { ...blankQuestion(), subject: defaults?.subject, grade: defaults?.grade, teachingRange: defaults?.teachingRange,
        knowledgePoints: defaults?.knowledgePoints || [], ...extracted,
        source: [resource?.defaults.source, extracted.source].filter(Boolean).join(" · "),
      };
      setActive(drafts.length);
      setDrafts(previous => [...previous, draft]);
      setLastCrop(location);
      setCrop(undefined);
    }} />;
  return (
    <Dialog
      title={drafts.length ? (lastCrop ? "校对题目" : "校对识别结果") : "图片 / 文档识题"}
      subtitle="识别内容只作为草稿，校对确认后才会进入习题库。"
      wide
      busy={op.busy}
      onClose={() => void close()}
      footer={
        <>
          <span className="footer-note">
            {status ||
              (drafts.length
                ? `共 ${drafts.length} 道题 · 请逐题核对答案`
                : "原始附件会保留，识别失败可重试")}
          </span>
          <Button onClick={() => void close()}>关闭</Button>
          {drafts.length ? (
            <Button
              tone="primary"
              icon={Check}
              busy={op.busy}
              onClick={() => void save()}
            >
              保存已校对题目
            </Button>
          ) : (
            <Button
              tone="primary"
              icon={Sparkles}
              busy={op.busy}
              disabled={pack.supported && !choice && !pack.state && !pack.error}
              onClick={() => void recognize()}
            >
              {needsPack ? "下载并识别" : "开始识别"}
            </Button>
          )}
        </>
      }
    >
      <InlineError error={sourceError} />
      {!!resource?.answerIds.length && <details className="mb"><summary>查看随卷参考答案（{resource.answerIds.length} 份）</summary>{resource.answerIds.map(id => <AttachmentView key={id} id={id} />)}</details>}
      {inbox && <div className="info-box mb"><Info /><span>这是已保存的待识别照片，可以继续识别或关闭后稍后处理。全部原件识别并保存后，会移出待识别状态。</span></div>}
      {warnings.length > 0 && (
        <div className="info-box warning mb">
          <Info />
          <div>
            {warnings.map((warning, index) => (
              <p key={index}>{warning}</p>
            ))}
          </div>
        </div>
      )}
      {!!drafts.length && remaining && <div className="notice mb">
        <p>还有 {remaining.files.length + Number(!!remaining.text)} 份材料待识别。{inbox ? "保存已校对题目后，剩余原件会继续保留在待识别照片中。" : "重试会保留已识别的题目和人工修改。"}</p>
        <Button small busy={op.busy} onClick={() => void recognize(true)}>{local && !pack.state?.installed && remaining.files.some(requiresOcr) ? "下载并继续" : "重试剩余材料"}</Button>
      </div>}
      {drafts.length ? (
        <>
          <div className="selection-toolbar">
            <div className="pills">
              {drafts.map((_, index) => (
                <button
                  className={`pill ${index === active ? "active" : ""}`}
                  onClick={() => setActive(index)}
                  key={index}
                >
                  第 {index + 1} 题
                </button>
              ))}
            </div>
            {cropFiles.length > 0 && <Button small icon={Crop} disabled={op.busy} onClick={() => startCrop()}>继续截题</Button>}
            <IconButton
              icon={Trash2}
              danger
              label="移除当前识别题目"
              onClick={() => {
                setDrafts((all) => all.filter((_, index) => index !== active));
                setActive(Math.max(0, active - 1));
              }}
            />
          </div>
          {drafts[active] && (
            <QuestionFields
              value={drafts[active]}
              onChange={(value) =>
                setDrafts((all) =>
                  all.map((item, index) => (index === active ? value : item)),
                )
              }
            />
          )}
        </>
      ) : (
        <>
          <div className="button-group mb">
            <Button
              icon={ImagePlus}
              busy={op.busy}
              onClick={() => void pick("image")}
            >
              选择图片
            </Button>
            <Button
              icon={FileText}
              busy={op.busy}
              onClick={() => void pick("document")}
            >
              选择文档
            </Button>
          </div>
          {attachments.map((attachment, index) => (
            <div className="list-row" key={`${attachment.id}-${index}`}>
              <FileImage size={18} color="var(--muted)" />
              <span className="row-title grow">{attachment.name}</span>
              {attachment.mimeType.startsWith("image/") && <Button small disabled={op.busy} onClick={() => void obscure(attachment)}>涂抹遮挡</Button>}
              {isCropSource(attachment) && <Button small icon={Crop} disabled={op.busy} onClick={() => startCrop(attachment.id)}>从原页截题</Button>}
              <IconButton
                icon={Trash2}
                disabled={op.busy}
                label={`移除${attachment.name}`}
                onClick={() =>
                  setAttachments((all) => all.filter((_, i) => i !== index))
                }
              />
            </div>
          ))}
          <div className="form-stack mt">
            <Field label="也可以粘贴题目文字">
              <textarea
                value={text}
                disabled={op.busy}
                onChange={(e) => setText(cleanRadicals(e.target.value))}
                placeholder="粘贴一题或多题，包含答案时请一并粘贴。"
                style={{ minHeight: 160 }}
              />
            </Field>
            {pack.supported && (!!attachments.length || !!text.trim()) && <Field label="识别方式">
              <select aria-label="识别方式" value={local ? "local" : "ai"} disabled={op.busy}
                onChange={event => setChoice(event.target.value === "local" ? "local" : "ai")}>
                <option value="local">本机提取文字</option>
                <option value="ai">使用 AI 服务整理</option>
              </select>
            </Field>}
            {local && hasScans && <div className="field-hint">
              {pack.state?.installed ? "PaddleOCR 已就绪，图片在本机识别。" : needsPack ?
                `首次使用会下载${pack.state?.sizeBytes ? " " + packSize(pack.state.sizeBytes) + " 的" : ""}中英文识别包，之后可离线使用。` :
                "优先读取 PDF 自带的文字，遇到扫描页时会提示下载识别包。"}
              {pack.busy && <PackProgress state={pack.state} />}
            </div>}
            {!local && (!!text.trim() || attachments.some(isTextDocument)) && (
              <ProviderSelect
                capability="text"
                value={textProviderId}
                onChange={setTextProviderId}
                label="文字 / Word 文档整理服务"
              />
            )}
            {!local && hasScans && (
              <ProviderSelect
                capability="vision"
                value={visionProviderId}
                onChange={setVisionProviderId}
                label="图片 / PDF 视觉识别服务"
              />
            )}
            <div className="info-box">
              <Info />
              请确保照片中的题目清晰完整。公式、选项、答案和知识点都可以在下一步手动修改。
            </div>
          </div>
        </>
      )}
      <InlineError error={op.error} />
    </Dialog>
  );
}
