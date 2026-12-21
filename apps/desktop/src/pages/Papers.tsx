import { showBlueprint } from '../workstation/paper-publication';
import { paperSizes, snapshotQuestion, studentPaper, sourceChanged, type PaperLayout, type StudentPaper } from "@classmemo/shared";
import { useEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  Download,
  Eye,
  FileStack,
  GripVertical,
  Pencil,
  Plus,
  Printer,
  Save,
  Trash2,
} from "lucide-react";
import type {
  Entity,
  PaperData,
  PaperItem,
  QuestionData,
} from "@classmemo/shared";
import {
  bridge,
  displayDate,
  putEntity,
  questionTypes,
  request,
  shortText,
} from "../api";
import { useApp } from "../app-context";
import {
  useDebounced,
  useEntities,
  useGuardedClose,
  useLinkedEntity,
  useOperation,
} from "../hooks";
import { ClassSelect, MathText } from "../components/controls";
import {
  Badge,
  Button,
  Dialog,
  EmptyState,
  Field,
  IconButton,
  InlineError,
  ResourceBody,
  FilteredEmpty,
  PageHeader,
  Pagination,
  Panel,
  SearchField,
  SelectValue,
} from "../components/ui";

export function PapersPage() {
  const app = useApp();
  const searchInput = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const search = useDebounced(query);
  const [page, setPage] = useState(0);
  const [editor, setEditor] = useState<Entity<PaperData> | "new" | null>(null);
  const [preview, setPreview] = useState<Entity<PaperData> | null>(null);
  const op = useOperation();
  const papers = useEntities<PaperData>("paper", {
    classId: app.selectedClassId || undefined,
    query: search || undefined,
    limit: 20,
    offset: page * 20,
  });
  useEffect(() => {
    setPage(0);
  }, [search, app.selectedClassId]);
  useLinkedEntity<PaperData>(app.route.id, setPreview, ["paper"]);
  const exportPaper = async (
    paper: Entity<PaperData>,
    format: "pdf" | "print",
    answers = false,
  ) => {
    const result = await op.run(() =>
      bridge().exportPaper(paper.id, format, answers),
    );
    if (result && !result.cancelled)
      app.toast(
        format === "print"
          ? "已打开系统打印"
          : `${answers ? "答案" : "试卷"} PDF 已导出`,
      );
  };
  const remove = async (paper: Entity<PaperData>) => {
    if (
      !(await app.confirm({
        title: "删除这份试卷？",
        message: "试卷会移入回收站，题库中的原始习题不会删除。",
        confirmLabel: "删除试卷",
        danger: true,
      }))
    )
      return;
    if (
      await op.run(
        () =>
          request("entity.delete", {
            id: paper.id,
            expectedRevision: paper.revision,
          }),
        "试卷已移入回收站",
      )
    )
      app.refresh();
  };
  return (
    <>
      <PageHeader
        title="试卷工坊"
        description="挑选合适的题，编排成适合这一次课堂的练习。"
        actions={
          <Button tone="primary" icon={Plus} onClick={() => setEditor("new")}>
            新建试卷
          </Button>
        }
      />
      <div className="toolbar">
        <span className="subtle">
          {papers.data?.total || 0} 份试卷 · 题目、分值和顺序由你决定
        </span>
        <SearchField inputRef={searchInput}
          label="搜索试卷"
          value={query}
          onChange={setQuery}
          placeholder="搜索试卷名称"
        />
      </div>
      <InlineError error={op.error} />
      <Panel>
        <ResourceBody resource={papers}>{({ items }) => !items.length && search.trim() ? (
          <FilteredEmpty focusTarget={searchInput} title="没有找到这份试卷" onReset={() => setQuery("")} />
        ) : !items.length ? (
          <EmptyState
            icon={FileStack}
            title="还没有试卷"
            description="从习题库选题，调整顺序与分值。试卷保存题目快照，可独立导出试卷与答案。"
            action={
              <Button
                tone="primary"
                icon={Plus}
                onClick={() => setEditor("new")}
              >
                创建第一份试卷
              </Button>
            }
          />
        ) : (
          items.map((paper) => (
            <div className="record-card" key={paper.id}>
              <div className="list-icon">
                <FileStack />
              </div>
              <div className="grow">
                <div className="row between">
                  <button
                    className="record-title"
                    onClick={() => setPreview(paper)}
                  >
                    {paper.data.title}
                  </button>
                  <span className="subtle tiny">
                    {displayDate(paper.updatedAt)}
                  </span>
                </div>
                <div className="pills mt-sm">
                  <Badge tone="blue">{paper.data.items.length} 道题</Badge>
                  <Badge>
                    {paper.data.items.reduce(
                      (sum, item) => sum + item.points,
                      0,
                    )}{" "}
                    分
                  </Badge>
                  {paper.data.duration && (
                    <Badge>{paper.data.duration} 分钟</Badge>
                  )}
                  {paper.data.subject && (
                    <span className="subtle tiny">{paper.data.subject}</span>
                  )}
                </div>
                <div className="row between mt">
                  <div className="button-group">
                    <Button small icon={Eye} onClick={() => setPreview(paper)}>
                      预览
                    </Button>
                    <Button
                      small
                      icon={Pencil}
                      onClick={() => setEditor(paper)}
                    >
                      编辑
                    </Button>
                    <Button
                      small
                      icon={Download}
                      busy={op.busy}
                      onClick={() => void exportPaper(paper, "pdf")}
                    >
                      试卷 PDF
                    </Button>
                    <Button
                      small
                      icon={Download}
                      busy={op.busy}
                      onClick={() => void exportPaper(paper, "pdf", true)}
                    >
                      答案 PDF
                    </Button>
                    <Button
                      small
                      icon={Printer}
                      busy={op.busy}
                      onClick={() => void exportPaper(paper, "print")}
                    >
                      打印
                    </Button>
                  </div>
                  <IconButton
                    icon={Trash2}
                    danger
                    label={`删除试卷：${paper.data.title}`}
                    onClick={() => void remove(paper)}
                  />
                </div>
              </div>
            </div>
          ))
        )}</ResourceBody>
        <Pagination
          page={page}
          unit="份"
          total={papers.data?.total}
          pageSize={20}
          onChange={setPage}
        />
      </Panel>
      {editor && (
        <PaperEditor
          original={editor === "new" ? undefined : editor}
          onClose={() => setEditor(null)}
        />
      )}
      {preview && (
        <PaperPreview paper={preview} onClose={() => setPreview(null)} />
      )}
    </>
  );
}

function PaperEditor({
  original,
  onClose,
}: {
  original?: Entity<PaperData>;
  onClose: () => void;
}) {
  const app = useApp();
  const [initial] = useState<PaperData>(
    original?.data || {
      title: "",
      subject: "",
      classId: app.selectedClassId || undefined,
      duration: 40,
      instructions: "",
      items: [],
    },
  );
  const [data, setData] = useState(initial);
  const [picker, setPicker] = useState(false);
  const [sources,setSources] = useState(new Map<string,QuestionData>());
  const [readError,setReadError] = useState("");
  useEffect(()=>{
    let closed = false;
    const ids = [...new Set(initial.items.filter(row=>row.question).map(row=>row.questionId))];
    async function loadSources() {
      const bank = new Map<string,QuestionData>();
      for (let i=0;!closed && i<ids.length;i+=8) {
        const batch = await Promise.all(ids.slice(i,i+8).map(id=>request<Entity<QuestionData>|null>("entity.get",{id})));
        for (const q of batch) if (q?.kind==="question" && !q.deletedAt && q.data.reviewed!==false && q.data.source!=="photo-inbox") bank.set(q.id,q.data);
      }
      if (!closed) setSources(bank);
    }
    void loadSources().catch(()=>{ if (!closed) setReadError("暂时无法比较原题，仍可使用本卷快照。"); });
    return ()=>{ closed=true; };
  },[initial]);
  async function syncItem(index:number) {
    const item=data.items[index], source=sources.get(item.questionId);
    if (!source || !await app.confirm({title:"同步题库原题？",message:"将替换本卷第 "+(index+1)+" 题，保留原定分值。保存试卷后生效。",confirmLabel:"同步此题"})) return;
    setData(current=>({...current,items:current.items.map(row=>row===item ? snapshotQuestion(row.questionId,source,row.points) : row)}));
  }
  const op = useOperation();
  const close = useGuardedClose(
    JSON.stringify(data) !== JSON.stringify(initial),
    onClose,
  );
  const move = (index: number, delta: number) => {
    const items = [...data.items];
    const target = index + delta;
    if (target < 0 || target >= items.length) return;
    [items[index], items[target]] = [items[target], items[index]];
    setData({ ...data, items });
  };
  const save = async () => {
    const result = await op.run(async () => {
      if (!data.title.trim()) throw new Error("请填写试卷名称。");
      if (!data.items.length) throw new Error("请至少添加一道题。");
      if (
        data.items.some(
          (item) => !Number.isFinite(item.points) || item.points < 0,
        )
      )
        throw new Error("题目分值应为零或正数。");
      const items = await Promise.all(
        data.items.map(async (item) => {
          if (item.question) return item;
          const question = await request<Entity<QuestionData> | null>(
            "entity.get",
            { id: item.questionId },
          );
          if (!question) throw new Error("有题目已被删除，请重新选题。");
          return snapshotQuestion(item.questionId,question.data,item.points);
        }),
      );
      return putEntity(
        "paper",
        { ...data, title: data.title.trim(), items },
        original,
      );
    }, "试卷已保存");
    if (result) {
      app.refresh();
      onClose();
    }
  };
  return (
    <Dialog
      title={original ? "编辑试卷" : "新建试卷"}
      subtitle="选题后保留题目快照，题库中的后续修改不会改变已保存的试卷。"
      wide
      onClose={() => void close()}
      busy={op.busy}
      footer={
        <>
          <div className="footer-note paper-total">
            <span>
              <strong>{data.items.length}</strong>道题
            </span>
            <span>
              <strong>
                {data.items.reduce(
                  (sum, item) => sum + (Number(item.points) || 0),
                  0,
                )}
              </strong>
              分
            </span>
          </div>
          <Button onClick={() => void close()}>取消</Button>
          <Button
            tone="primary"
            icon={Save}
            busy={op.busy}
            onClick={() => void save()}
          >
            保存试卷
          </Button>
        </>
      }
    >
      <div className="form-grid">
        <Field label="试卷名称" className="full">
          <input
            aria-label="试卷名称"
            value={data.title}
            onChange={(e) => setData({ ...data, title: e.target.value })}
            placeholder="例如：第二单元巩固练习"
          />
        </Field>
        <ClassSelect
          value={data.classId || ""}
          onChange={(classId) =>
            setData({ ...data, classId: classId || undefined })
          }
        />
        <Field label="学科">
          <input
            value={data.subject || ""}
            onChange={(e) => setData({ ...data, subject: e.target.value })}
            placeholder="数学"
          />
        </Field>
        <Field label="建议用时（分钟）">
          <input
            type="number"
            min="1"
            max="600"
            value={data.duration || ""}
            onChange={(e) =>
              setData({
                ...data,
                duration: Number(e.target.value) || undefined,
              })
            }
          />
        </Field>
        <Field label="答题说明" className="full">
          <textarea
            value={data.instructions || ""}
            onChange={(e) => setData({ ...data, instructions: e.target.value })}
            placeholder="答题要求、注意事项等"
            style={{ minHeight: 70 }}
          />
        </Field>
      </div>
      <div className="row between mt">
        <h3>题目编排</h3>
        {!!data.items.length && <Button small onClick={()=>showBlueprint(data.items)}>双向细目表</Button>}
        <Button icon={Plus} onClick={() => setPicker(true)}>
          添加题目
        </Button>
      </div>
      {readError && <p className="subtle">{readError}</p>}
      {data.items.length ? (
        data.items.map((item, index) => (
          <div className="paper-item" key={`${item.questionId}-${index}`}>
            <span className="paper-item-index">
              {String(index + 1).padStart(2, "0")}
            </span>
            <div className="grow">
              <div className="paper-item-title">
                <MathText
                  text={item.question?.stem || "题目快照将在保存时读取"}
                />
              </div>
              {sources.has(item.questionId) && sourceChanged(item,sources.get(item.questionId)!) &&
                <Button small onClick={()=>void syncItem(index)}>原题已改 · 同步此题</Button>}
              <div className="paper-item-controls">
                <Badge tone="blue">
                  {item.question ? questionTypes[item.question.type] : "习题"}
                </Badge>
                <span className="subtle tiny">分值</span>
                <input
                  className="points-input"
                  type="number"
                  aria-label={`第 ${index + 1} 题分值`}
                  min="0"
                  max="1000"
                  step="0.5"
                  value={item.points}
                  onChange={(e) =>
                    setData({
                      ...data,
                      items: data.items.map((row, i) =>
                        i === index
                          ? { ...row, points: Number(e.target.value) }
                          : row,
                      ),
                    })
                  }
                />
                <span className="grow" />
                <IconButton
                  icon={ArrowUp}
                  label={`第 ${index + 1} 题上移`}
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                />
                <IconButton
                  icon={ArrowDown}
                  label={`第 ${index + 1} 题下移`}
                  disabled={index === data.items.length - 1}
                  onClick={() => move(index, 1)}
                />
                <IconButton
                  icon={Trash2}
                  danger
                  label={`移除第 ${index + 1} 题`}
                  onClick={() =>
                    setData({
                      ...data,
                      items: data.items.filter((_, i) => i !== index),
                    })
                  }
                />
              </div>
            </div>
          </div>
        ))
      ) : (
        <EmptyState
          compact
          icon={FileStack}
          title="还没有添加题目"
          description="从你的习题库选题，然后调整题目顺序和分值。"
        />
      )}
      <InlineError error={op.error} />
      {picker && (
        <QuestionPicker
          items={data.items}
          onChange={(items) => setData({ ...data, items })}
          onClose={() => setPicker(false)}
        />
      )}
    </Dialog>
  );
}

function QuestionPicker({
  items,
  onChange,
  onClose,
}: {
  items: PaperItem[];
  onChange: (items: PaperItem[]) => void;
  onClose: () => void;
}) {
  const searchInput = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const search = useDebounced(query);
  const [page, setPage] = useState(0);
  const questions = useEntities<QuestionData>("question", {
    query: search || undefined,
    filters: { reviewed: true },
    limit: 20,
    offset: page * 20,
  });
  useEffect(() => {
    setPage(0);
  }, [search]);
  const toggle = (question: Entity<QuestionData>) => {
    if (items.some((item) => item.questionId === question.id))
      onChange(items.filter((item) => item.questionId !== question.id));
    else
      onChange([
        ...items,
        snapshotQuestion(question.id,question.data,5),
      ]);
  };
  return (
    <Dialog
      title="从习题库选题"
      nested
      wide
      onClose={onClose}
      footer={
        <>
          <span className="footer-note">
            已选 {items.length} 道题 · 默认每题 5 分，返回后可调整
          </span>
          <Button tone="primary" icon={Check} onClick={onClose}>
            完成选题
          </Button>
        </>
      }
    >
      <SearchField inputRef={searchInput}
        label="选题搜索"
        value={query}
        onChange={setQuery}
        placeholder="搜索题干、知识点或学科"
      />
      <ResourceBody resource={questions}>{({ items: available }) => (
        <div className="question-picker mt">
          {available.map((question) => {
            const selected = items.some(
              (item) => item.questionId === question.id,
            );
            return (
              <button
                key={question.id}
                className={`question-pick ${selected ? "selected" : ""}`}
                aria-label={`选入题目：${question.data.stem}`}
                aria-pressed={selected}
                onClick={() => toggle(question)}
              >
                {selected ? <Check /> : <Plus />}
                <MathText text={question.data.stem} />
                <Badge>{questionTypes[question.data.type]}</Badge>
              </button>
            );
          })}
          {!available.length && (search.trim() ? <FilteredEmpty focusTarget={searchInput} title="没有找到相关习题" onReset={() => setQuery("")} /> :
            <EmptyState
              icon={FileStack}
              title="没有可选的题目"
              description="先在习题库添加题目，再回到这里进行组卷。"
            />
          )}
        </div>
      )}</ResourceBody>
      <Pagination
        page={page}
        unit="道"
        total={questions.data?.total}
        pageSize={20}
        onChange={setPage}
      />
    </Dialog>
  );
}

export function PaperPreview({
  paper,
  onClose,
}: {
  paper: Entity<PaperData>;
  onClose: () => void;
}) {
  const [answers, setAnswers] = useState(false);
  const [layout,setLayout] = useState<PaperLayout>({size:"A4",seal:false});
  let publication: StudentPaper | undefined, error = "";
  try { publication=studentPaper(paper.data); } catch(e) { error=(e as Error).message; }
  const [format, setFormat] = useState<"pdf" | "pptx" | "print">("pdf");
  const op = useOperation();
  const app = useApp();
  const total = paper.data.items.reduce((sum, item) => sum + item.points, 0);
  const exportPaper = async () => {
    const result = await op.run(() =>
      bridge().exportPaper(paper.id, format, answers,layout),
    );
    if (result && !result.cancelled)
      app.toast(format === "pptx" ? "讲评课件已导出" : format === "pdf" ? "PDF 已导出" : "已打开系统打印");
  };
  return (
    <Dialog
      title="试卷预览"
      subtitle={format === "pptx" ? (answers ? "每题后附上已保存的参考答案，长题自动续页。" : "每道题单独起页，长题自动续页。") : undefined}
      busy={op.busy}
      wide
      onClose={onClose}
      footer={
        <>
          <label className="checkbox-label footer-note">
            <input
              type="checkbox"
              checked={answers}
              disabled={op.busy}
              onChange={(e) => setAnswers(e.target.checked)}
            />
            {format === "pptx" ? "附参考答案页" : "含参考答案"}
          </label>
          <select aria-label="输出格式" value={format} disabled={op.busy}
            onChange={event => setFormat(event.target.value as typeof format)}>
            <SelectValue />
            <option value="pdf">试卷 PDF</option>
            <option value="pptx">讲评课件 PPTX</option>
            <option value="print">系统打印</option>
          </select>
          <Button disabled={op.busy} onClick={onClose}>关闭</Button>
          <Button tone="primary" icon={format === "print" ? Printer : Download}
            disabled={!publication} busy={op.busy} onClick={() => void exportPaper()}>
            {format === "print" ? "打印" : "导出 " + format.toUpperCase()}
          </Button>
        </>
      }
    >
      <div className="button-group mb cm-print-options">
        {format!=="pptx" && <>
          <label>版式 <select aria-label="试卷版式" value={layout.size} disabled={op.busy}
            onChange={event=>setLayout({...layout,size:event.target.value as PaperLayout['size']})}>
            <SelectValue />
            {Object.entries(paperSizes).map(([id,name])=><option key={id} value={id}>{name}</option>)}
          </select></label>
          {!answers && <Button small aria-pressed={layout.seal} disabled={op.busy}
            onClick={()=>setLayout({...layout,seal:!layout.seal})}>{layout.seal?'移除密封线':'添加密封线'}</Button>}
        </>}
        <Button small onClick={()=>showBlueprint(paper.data.items)}>双向细目表</Button>
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="paper-preview" data-layout={format!=="pptx"?layout.size:"A4"} data-seal={format!=="pptx" && layout.seal && !answers}>
        <div className="paper-preview-heading">
          <h2>
            {paper.data.title}
            {answers ? " · 参考答案" : ""}
          </h2>
          <div className="paper-preview-meta">
            <span>共 {paper.data.items.length} 题</span>
            <span>满分 {total} 分</span>
            {paper.data.duration && (
              <span>建议用时 {paper.data.duration} 分钟</span>
            )}
          </div>
          {paper.data.instructions && (
            <p className="subtle mb">{paper.data.instructions}</p>
          )}
        </div>
        {publication?.items.map((item, index) => {
          const solution=answers ? paper.data.items[index].question : undefined;
          return <div className="paper-item" key={index}>
            <span className="paper-item-index">{index + 1}.</span>
            <div className="grow">
              <div className="paper-item-title">
                <MathText
                  text={
                    item.question?.stem ||
                    "此题尚未保存题目快照，请编辑试卷后重新保存。"
                  }
                />
              </div>
              <p className="field-hint">（{item.points} 分）</p>
              {item.question.figureAttachmentIds.map(id => <img key={id} className="attachment-preview mt-sm" src={bridge().attachmentUrl(id)} alt="已确认的题目附图" />)}
              {item.question?.options?.map((option, i) => (
                <div className="subtle mt-sm" key={i}>
                  <MathText
                    text={`${String.fromCharCode(65 + i)}. ${option}`}
                  />
                </div>
              ))}
              {solution && (
                <div className="question-answer">
                  {solution.answer && <MathText text={`答案：${solution.answer}`} />}
                  {solution.answerFigureAttachmentIds?.map(id => <img key={id} className="attachment-preview mt-sm" src={bridge().attachmentUrl(id)} alt="参考答案图" />)}
                  {solution.explanation && (
                    <div className="subtle mt-sm">
                      <MathText text={`解析：${solution.explanation}`} />
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        })}
      </div>
      <InlineError error={op.error} />
    </Dialog>
  );
}
