import { RangeSummary } from "../resources/RangeSummary";
import { maskedCopy } from "../components/image-mask";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ClipboardCheck,
  FileImage,
  GraduationCap,
  Info,
  Pencil,
  Plus,
  Save,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import type {
  AssessmentData,
  Attachment,
  Entity,
  ListResult,
  PaperData,
  ScoreData,
  StudentData,
} from "@classmemo/shared";
import {
  bridge,
  displayDate,
  localDate,
  putEntity,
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
  useResource,
} from "../hooks";
import {
  AttachmentView,
  ClassSelect,
  MathText,
  ProviderSelect,
  StudentSelect,
} from "../components/controls";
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
  Tabs,
} from "../components/ui";

export function AssessmentsPage() {
  const app = useApp();
  const searchInput = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const search = useDebounced(query);
  const [page, setPage] = useState(0);
  const [editor, setEditor] = useState<Entity<AssessmentData> | "new" | null>(
    null,
  );
  const [detail, setDetail] = useState<Entity<AssessmentData> | null>(null);
  const op = useOperation();
  const assessments = useEntities<AssessmentData>("assessment", {
    classId: app.selectedClassId || undefined,
    query: search || undefined,
    limit: 20,
    offset: page * 20,
  });
  useEffect(() => {
    setPage(0);
  }, [search, app.selectedClassId]);
  useLinkedEntity<AssessmentData>(app.route.id, setDetail, ["assessment"]);
  const remove = async (item: Entity<AssessmentData>) => {
    if (
      !(await app.confirm({
        title: "删除这项测评？",
        message: "测评会移入回收站。已录入成绩会保留，恢复测评后可继续查看。",
        confirmLabel: "删除测评",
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
        "测评已移入回收站",
      )
    )
      app.refresh();
  };
  return (
    <>
      <PageHeader
        title="测评与学情"
        description="从一次练习了解学习进度，让分数背后的问题有处可查。"
        actions={
          <Button tone="primary" icon={Plus} onClick={() => setEditor("new")}>
            新建测评
          </Button>
        }
      />
      <div className="toolbar">
        <span className="subtle">
          {assessments.data?.total || 0} 次测评 · 成绩与错题关联学生档案
        </span>
        <SearchField inputRef={searchInput}
          label="搜索测评"
          value={query}
          onChange={setQuery}
          placeholder="搜索测评名称"
        />
      </div>
      <InlineError error={op.error} />
      <Panel>
        <ResourceBody resource={assessments}>{({ items }) => !items.length && search.trim() ? (
          <FilteredEmpty focusTarget={searchInput} title="没有找到相关测评" onReset={() => setQuery("")} />
        ) : items.length ? (
          items.map((item) => (
            <div className="record-card" key={item.id}>
              <div className="list-icon">
                <GraduationCap />
              </div>
              <div className="grow">
                <div className="row between">
                  <button
                    className="record-title"
                    onClick={() => setDetail(item)}
                  >
                    {item.data.title}
                  </button>
                  <Badge tone="blue">满分 {item.data.maxScore}</Badge>
                </div>
                <p className="row-subtitle">
                  {item.data.date} ·{" "}
                  {app.classes.find((c) => c.id === item.data.classId)?.data
                    .name || "未限定班级"}{" "}
                  · {item.data.paperId ? "已关联试卷" : "手动成绩录入"}
                </p>
                <div className="row between mt">
                  <div className="button-group">
                    <Button
                      small
                      tone="soft"
                      icon={ClipboardCheck}
                      onClick={() => setDetail(item)}
                    >
                      成绩与错题
                    </Button>
                    <Button small icon={Pencil} onClick={() => setEditor(item)}>
                      编辑测评
                    </Button>
                  </div>
                  <IconButton
                    icon={Trash2}
                    danger
                    label={`删除测评：${item.data.title}`}
                    onClick={() => void remove(item)}
                  />
                </div>
              </div>
            </div>
          ))
        ) : (
          <EmptyState
            icon={ClipboardCheck}
            title="还没有测评"
            description="创建测评并关联试卷，录入成绩与错题。AI 批改建议始终由你校对确认。"
            action={
              <Button
                tone="primary"
                icon={Plus}
                onClick={() => setEditor("new")}
              >
                创建第一项测评
              </Button>
            }
          />
        )}</ResourceBody>
        <Pagination
          page={page}
          unit="场"
          total={assessments.data?.total}
          pageSize={20}
          onChange={setPage}
        />
      </Panel>
      {editor && (
        <AssessmentEditor
          original={editor === "new" ? undefined : editor}
          onClose={() => setEditor(null)}
        />
      )}
      {detail && (
        <AssessmentDetail assessment={detail} onClose={() => setDetail(null)} />
      )}
    </>
  );
}

function AssessmentEditor({
  original,
  onClose,
}: {
  original?: Entity<AssessmentData>;
  onClose: () => void;
}) {
  const app = useApp();
  const [initial] = useState<AssessmentData>(
    original?.data || {
      title: "",
      classId: app.selectedClassId || undefined,
      date: localDate(),
      maxScore: 100,
    },
  );
  const [data, setData] = useState(initial);
  const [paperQuery, setPaperQuery] = useState("");
  const search = useDebounced(paperQuery);
  const papers = useEntities<PaperData>("paper", {
    query: search || undefined,
    limit: 30,
  });
  const selectedPaper = useResource<Entity<PaperData> | null>(
    `assessment-paper:${data.paperId || ""}`,
    () =>
      data.paperId
        ? request("entity.get", { id: data.paperId })
        : Promise.resolve(null),
  );
  const op = useOperation();
  const close = useGuardedClose(
    JSON.stringify(data) !== JSON.stringify(initial),
    onClose,
  );
  const save = async () => {
    const result = await op.run(async () => {
      if (!data.title.trim() || !data.date)
        throw new Error("请填写测评名称与日期。");
      if (!Number.isFinite(data.maxScore) || data.maxScore <= 0)
        throw new Error("满分必须大于 0。");
      return putEntity("assessment", data, original);
    }, "测评已保存");
    if (result) {
      app.refresh();
      onClose();
    }
  };
  return (
    <Dialog
      title={original ? "编辑测评" : "新建测评"}
      onClose={() => void close()}
      busy={op.busy}
      footer={
        <>
          <Button onClick={() => void close()}>取消</Button>
          <Button tone="primary" busy={op.busy} onClick={() => void save()}>
            保存测评
          </Button>
        </>
      }
    >
      <div className="form-grid">
        <Field label="测评名称" className="full">
          <input
            aria-label="测评名称"
            value={data.title}
            onChange={(e) => setData({ ...data, title: e.target.value })}
            placeholder="例如：第二单元阶段练习"
          />
        </Field>
        <ClassSelect
          value={data.classId || ""}
          onChange={(classId) =>
            setData({ ...data, classId: classId || undefined })
          }
        />
        <Field label="测评日期">
          <input
            type="date"
            required
            value={data.date}
            onChange={(e) => setData({ ...data, date: e.target.value })}
          />
        </Field>
        <div className="field full">
          <span className="field-label">关联试卷</span>
          <div className="row">
            <input
              type="search"
              aria-label="搜索关联试卷"
              value={paperQuery}
              onChange={(e) => setPaperQuery(e.target.value)}
              placeholder="搜索试卷"
            />
            <select
              aria-label="关联试卷"
              value={data.paperId || ""}
              onChange={(e) => {
                const paper = papers.data?.items.find(
                  (item) => item.id === e.target.value,
                );
                setData({
                  ...data,
                  paperId: e.target.value || undefined,
                  maxScore: paper
                    ? paper.data.items.reduce(
                        (sum, item) => sum + item.points,
                        0,
                      )
                    : data.maxScore,
                });
              }}
            >
              <option value="">不关联试卷</option>
              {selectedPaper.data &&
                !papers.data?.items.some(
                  (item) => item.id === selectedPaper.data?.id,
                ) && (
                  <option value={selectedPaper.data.id}>
                    {selectedPaper.data.data.title}
                  </option>
                )}
              {papers.data?.items.map((paper) => (
                <option key={paper.id} value={paper.id}>
                  {paper.data.title}
                </option>
              ))}
            </select>
          </div>
          <span className="field-hint">
            关联试卷后可以标记具体错题，并获取带依据的批改建议。
          </span>
        </div>
        <Field label="满分">
          <input
            aria-label="满分"
            type="number"
            min="1"
            value={data.maxScore}
            onChange={(e) =>
              setData({ ...data, maxScore: Number(e.target.value) })
            }
          />
        </Field>
      </div>
      <InlineError error={op.error || papers.error} />
    </Dialog>
  );
}

function StudentName({ id }: { id: string }) {
  const student = useResource<Entity<StudentData> | null>(
    `score-student:${id}`,
    () => request("entity.get", { id }),
  );
  return (
    <span>
      {student.data?.data.name || (student.loading ? "读取中…" : "学生已删除")}
    </span>
  );
}

export function AssessmentDetail({
  assessment,
  onClose,
  feedback = false,
  graded = {},
  embeddedClassId,
}: {
  assessment: Entity<AssessmentData>;
  feedback?: boolean;
  graded?: Record<string, string[]>;
  embeddedClassId?: string;
  onClose: () => void;
}) {
  const app = useApp();
  const [page, setPage] = useState(0);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "no-comment" | "has-wrong">("all");
  const [editor, setEditor] = useState<Entity<ScoreData> | "new" | null>(null);
  const filterClass = embeddedClassId || (feedback && app.route.action === "feedback" ? app.route.classId : undefined);
  const activeClassId = filterClass || assessment.data.classId;
  const activeClassName = app.classes.find(c => c.id === activeClassId)?.data.name;
  const scores = useEntities<ScoreData>("score", {
    studentId: !embeddedClassId && feedback && app.route.action === "score-feedback" ? app.route.studentId : undefined,
    classId: filterClass,
    filters: { assessmentId: assessment.id },
    limit: 500,
    offset: 0,
  });
  const roster = useEntities<StudentData>("student", {
    classId: activeClassId || undefined,
    limit: 500,
  });
  const studentMap = useMemo(() => {
    const map = new Map<string, Entity<StudentData>>();
    for (const s of roster.data?.items || []) map.set(s.id, s);
    return map;
  }, [roster.data?.items]);
  const sortedFiltered = useMemo(() => {
    const raw = scores.data?.items || [];
    const sorted = [...raw].sort((a, b) => {
      const sa = studentMap.get(a.data.studentId)?.data;
      const sb = studentMap.get(b.data.studentId)?.data;
      const noCmp = (sa?.number || "").localeCompare(sb?.number || "", "zh-CN", { numeric: true });
      if (noCmp !== 0) return noCmp;
      return (sa?.name || a.data.studentId).localeCompare(sb?.name || b.data.studentId, "zh-CN");
    });
    const q = query.trim().toLowerCase();
    return sorted.filter(score => {
      if (filter === "no-comment" && score.data.comment?.trim()) return false;
      if (filter === "has-wrong") {
        const wrongs = new Set([...(graded[score.data.studentId] || []), ...(score.data.wrongQuestionIds || [])]).size;
        if (!wrongs) return false;
      }
      if (!q) return true;
      const stu = studentMap.get(score.data.studentId)?.data;
      return (stu?.name || "").toLowerCase().includes(q)
        || (stu?.number || "").toLowerCase().includes(q)
        || (score.data.comment || "").toLowerCase().includes(q);
    });
  }, [scores.data?.items, studentMap, query, filter, graded]);
  useEffect(() => { setPage(0); }, [query, filter]);
  const pageItems = sortedFiltered.slice(page * 30, (page + 1) * 30);
  const op = useOperation();
  const remove = async (score: Entity<ScoreData>) => {
    if (
      !(await app.confirm({
        title: "删除这条成绩？",
        message: "成绩和错题关联会移入回收站。原始答卷仍保留。",
        confirmLabel: "删除成绩",
        danger: true,
      }))
    )
      return;
    if (
      await op.run(
        () =>
          request("entity.delete", {
            id: score.id,
            expectedRevision: score.revision,
          }),
        "成绩已移入回收站",
      )
    )
      app.refresh();
  };
  const content = (
    <>
      <RangeSummary ranges={assessment.data.teachingRanges}/>
      {(scores.data?.total || 0) > 1 && (
        <div className="toolbar" style={{ marginBottom: 12 }}>
          <Tabs
            label="筛选学生成绩"
            options={[
              { id: "all", label: "全部" },
              { id: "no-comment", label: "未写评语" },
              { id: "has-wrong", label: "有错题" },
            ]}
            value={filter}
            onChange={setFilter}
          />
          <SearchField
            label="搜索学生或评语"
            value={query}
            onChange={setQuery}
            placeholder="搜姓名、学号或评语"
          />
        </div>
      )}
      <InlineError error={op.error} />
      <ResourceBody resource={scores}>{({ items }) => items.length ? (
        pageItems.length ? (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th style={{ width: 96, whiteSpace: "nowrap" }}>学号</th>
                <th>学生</th>
                <th>成绩</th>
                <th>错题</th>
                <th>教师评语</th>
                <th aria-label="操作" />
              </tr>
            </thead>
            <tbody>
              {pageItems.map((score) => {
                const stu = studentMap.get(score.data.studentId);
                return (
                <tr key={score.id}>
                  <td className="tiny subtle" style={{ whiteSpace: "nowrap" }}>{stu?.data.number || "—"}</td>
                  <td>
                    <button
                      className="name"
                      onClick={() => {
                        void app.navigate({
                          page: "students",
                          id: score.data.studentId,
                        });
                      }}
                    >
                      {stu?.data.name || <StudentName id={score.data.studentId} />}
                    </button>
                  </td>
                  <td>
                    <strong style={{ fontWeight: 500, color: "var(--ink)" }}>
                      {score.data.score}
                    </strong>
                    <span className="subtle tiny">
                      {" "}
                      / {score.data.maxScore || assessment.data.maxScore}
                    </span>
                  </td>
                  <td>{new Set([...(graded[score.data.studentId] || []), ...(score.data.wrongQuestionIds || [])]).size} 道</td>
                  <td className="tiny">
                    {shortText(score.data.comment || "—", 40)}
                  </td>
                  <td>
                    <div className="button-group">
                      <IconButton
                        icon={Pencil}
                        label={feedback ? "编辑评语与错题" : "编辑成绩"}
                        onClick={() => setEditor(score)}
                      />
                      {!feedback && <IconButton
                        icon={Trash2}
                        danger
                        label="删除成绩"
                        onClick={() => void remove(score)}
                      />}
                    </div>
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        ) : (
          <EmptyState compact icon={GraduationCap} title="没有符合条件的学生"
            action={<Button small onClick={() => { setQuery(""); setFilter("all"); }}>重置筛选</Button>} />
        )
      ) : (
        <EmptyState
          icon={GraduationCap}
          title={feedback ? "还没有可填写评语的成绩" : "把这次学习的结果记下来"}
          description={feedback ? "在「分数录入」里填好分数后，可在这里补充学生评语、答卷和错题。" : "选择学生后录入成绩，也可以上传答卷获取批改建议，再由你确认。"}
          action={!feedback &&
            <Button tone="primary" icon={Plus} onClick={() => setEditor("new")}>
              录入第一条成绩
            </Button>
          }
        />
      )}</ResourceBody>
      <Pagination
        page={page}
        unit="条"
        total={sortedFiltered.length}
        onChange={setPage}
      />
      {editor && (
        <ScoreEditor
          assessment={assessment}
          feedback={feedback}
          graded={editor === "new" ? undefined : graded[editor.data.studentId]}
          original={editor === "new" ? undefined : editor}
          onClose={() => setEditor(null)}
        />
      )}
    </>
  );
  if (embeddedClassId) return content;
  return (
    <Dialog
      title={assessment.data.title}
      subtitle={`${activeClassName ? activeClassName + " · " : ""}${assessment.data.date} · 满分 ${assessment.data.maxScore} · ${scores.data?.total || 0} 份已录入成绩`}
      wide
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>关闭</Button>
          {!feedback && <Button tone="primary" icon={Plus} onClick={() => setEditor("new")}>
            录入成绩 / 批改建议
          </Button>}
        </>
      }
    >
      {content}
    </Dialog>
  );
}

interface ReviewSuggestion {
  score: number;
  maxScore: number;
  comment: string;
  wrongQuestionIds: string[];
  suggestions?: string[];
}
function ScoreEditor({
  assessment,
  original,
  feedback,
  graded = [],
  onClose,
}: {
  assessment: Entity<AssessmentData>;
  original?: Entity<ScoreData>;
  feedback?: boolean;
  graded?: string[];
  onClose: () => void;
}) {
  const app = useApp();
  const [initial] = useState<ScoreData>(
    original?.data || {
      assessmentId: assessment.id,
      studentId: "",
      classId: assessment.data.classId,
      score: 0,
      maxScore: assessment.data.maxScore,
      comment: "",
      wrongQuestionIds: [],
      reviewed: false,
    },
  );
  const [data, setData] = useState(initial);
  const [providerId, setProviderId] = useState("");
  const [suggestion, setSuggestion] = useState<ReviewSuggestion | null>(null);
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  const op = useOperation();
  const close = useGuardedClose(
    JSON.stringify(data) !== JSON.stringify(initial),
    onClose,
  );
  const paper = useResource<Entity<PaperData> | null>(
    `review-paper:${assessment.data.paperId}`,
    () =>
      assessment.data.paperId
        ? request("entity.get", { id: assessment.data.paperId })
        : Promise.resolve(null),
  );
  const pick = async (kind: "image" | "document") => {
    const files = await op.run(() => bridge().pickFiles(kind));
    if (files?.[0]) {
      setAttachment(files[0]);
      setData((current) => ({ ...current, attachmentId: files[0].id }));
    }
  };
  const review = async () => {
    const result = await op.run(async () => {
      if (!assessment.data.paperId)
        throw new Error(
          "请先编辑测评并关联一份试卷，批改建议需要参考试题与答案。",
        );
      if (!data.attachmentId) throw new Error("请先上传学生答卷。");
      if (!data.studentId) throw new Error("请先选择学生。");
      return request<ReviewSuggestion>("assessments.review", {
        attachmentId: data.attachmentId,
        paperId: assessment.data.paperId,
        studentId: data.studentId,
        providerId: providerId || undefined,
      });
    });
    if (result) {
      setSuggestion(result);
      setData((current) => ({
        ...current,
        score: feedback ? current.score : result.score,
        maxScore: feedback ? current.maxScore : result.maxScore,
        comment: result.comment,
        wrongQuestionIds: result.wrongQuestionIds || [],
        reviewed: false,
      }));
    }
  };
  const save = async () => {
    const result = await op.run(async () => {
      if (!data.studentId) throw new Error("请选择关联学生。");
      if (
        !Number.isFinite(data.score) ||
        data.score < 0 ||
        data.score > (data.maxScore || assessment.data.maxScore)
      )
        throw new Error("分数应在 0 与满分之间。");
      let target = original;
      if (!target) {
        const existing = await request<ListResult<ScoreData>>("entity.list", {
          kind: "score",
          studentId: data.studentId,
          filters: { assessmentId: assessment.id },
          limit: 1,
        });
        if (existing.items[0]) {
          if (
            !(await app.confirm({
              title: "该学生已有本次测评成绩",
              message: "保存将更新现有成绩。请确认新分数、错题与评语已核对。",
              confirmLabel: "更新现有成绩",
            }))
          )
            return null;
          target = existing.items[0];
        }
      }
      return putEntity("score", { ...data, reviewed: true }, target);
    }, "成绩与错题已确认保存");
    if (result) {
      app.refresh();
      onClose();
    }
  };
  return (
    <Dialog
      title={feedback ? "编辑评语与错题" : original ? "编辑成绩与错题" : "录入成绩"}
      subtitle={feedback ? "在这里补充评语、答卷和错题。要调整分数，请回到「分数录入」。" : "批改建议不会直接写入成绩，保存前请核对分数、错题和评语。"}
      wide
      nested
      busy={op.busy}
      onClose={() => void close()}
      footer={
        <>
          <span className="footer-note">
            {suggestion
              ? "AI 建议尚未保存，确认后进入学生档案"
              : "成绩由教师确认后保存"}
          </span>
          <Button onClick={() => void close()}>取消</Button>
          <Button
            tone="primary"
            icon={Check}
            busy={op.busy}
            onClick={() => void save()}
          >
            {feedback ? "保存评语与错题" : "确认保存成绩"}
          </Button>
        </>
      }
    >
      <div className="form-stack">
        {feedback ? <StudentName id={data.studentId} /> : <StudentSelect
          required
          classId={assessment.data.classId}
          value={data.studentId}
          onChange={(studentId) => setData({ ...data, studentId })}
        />}
        <div className="form-grid">
          <Field label="得分">
            <input
              aria-label="得分"
              type="number"
              readOnly={feedback}
              min="0"
              max={data.maxScore || assessment.data.maxScore}
              step="0.5"
              value={data.score}
              onChange={(e) =>
                setData({ ...data, score: Number(e.target.value) })
              }
            />
          </Field>
          <Field label="评分满分">
            <input
              type="number"
              readOnly={feedback}
              min="1"
              value={data.maxScore || assessment.data.maxScore}
              onChange={(e) =>
                setData({ ...data, maxScore: Number(e.target.value) })
              }
            />
          </Field>
          <Field label="教师评语" className="full">
            <textarea
              aria-label="教师评语"
              value={data.comment || ""}
              onChange={(e) => setData({ ...data, comment: e.target.value })}
              placeholder="表现、问题和下一步建议"
            />
          </Field>
        </div>
        <div>
          <span className="field-label">{feedback ? "教师标记的错题" : "标记错题"}</span>
          {paper.data?.data.items.length ? (
            paper.data.data.items.map((item, index) => (
              <label
                className="question-pick"
                style={{ marginBottom: 8 }}
                key={item.questionId}
              >
                <input
                  type="checkbox"
                  checked={
                    data.wrongQuestionIds?.includes(item.questionId) || false
                  }
                  onChange={(e) =>
                    setData({
                      ...data,
                      wrongQuestionIds: e.target.checked
                        ? [...(data.wrongQuestionIds || []), item.questionId]
                        : data.wrongQuestionIds?.filter(
                            (id) => id !== item.questionId,
                          ),
                    })
                  }
                />
                <span className="subtle tiny">{index + 1}.</span>
                <MathText
                  text={item.question?.stem || "题目内容请在试卷中查看"}
                />
                {graded.includes(item.questionId) && <Badge>批改已判错</Badge>}
                <Badge>{item.points} 分</Badge>
              </label>
            ))
          ) : (
            <p className="field-hint">
              测评关联试卷后，可以在这里选择具体错题。
            </p>
          )}
        </div>
        <div className="panel padded">
          <div className="row between">
            <h3>答卷与批改建议</h3>
            <Badge tone="orange">需要教师校对</Badge>
          </div>
          <div className="button-group mt">
            <Button
              small
              icon={FileImage}
              busy={op.busy}
              onClick={() => void pick("image")}
            >
              上传答卷图片
            </Button>
            <Button
              small
              icon={Upload}
              busy={op.busy}
              onClick={() => void pick("document")}
            >
              上传答卷文档
            </Button>
          </div>
          {data.attachmentId && <AttachmentView id={data.attachmentId} />}
          {data.attachmentId && (!attachment || attachment.mimeType.startsWith("image/")) &&
            <Button small disabled={op.busy} onClick={async () => {
              const copy = await op.run(() => maskedCopy(bridge(), {id:data.attachmentId!}));
              if (!copy) return;
              setSuggestion(null);
              setAttachment(copy);
              setData(current => ({ ...current, attachmentId:copy.id }));
            }}>涂抹遮挡</Button>}
          <div className="split-fields mt">
            <ProviderSelect
              capability="vision"
              value={providerId}
              onChange={setProviderId}
            />
            <Button
              tone="soft"
              icon={Sparkles}
              busy={op.busy}
              onClick={() => void review()}
            >
              获取批改建议
            </Button>
          </div>
          {suggestion && (
            <div className="review-result">
              <div className="row">
                <Info size={16} />
                <span className="subtle">建议已填入上方表单，请逐项校对。</span>
              </div>
              {suggestion.maxScore !== assessment.data.maxScore && (
                <p className="field-hint text-error">
                  模型给出的满分为 {suggestion.maxScore}，测评设置为{" "}
                  {assessment.data.maxScore}。请确认评分尺度后调整。
                </p>
              )}
              {suggestion.suggestions?.length ? (
                <ul className="subtle tiny">
                  {suggestion.suggestions.map((text, index) => (
                    <li key={index}>{text}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          )}
        </div>
      </div>
      <InlineError error={op.error || paper.error} />
    </Dialog>
  );
}
