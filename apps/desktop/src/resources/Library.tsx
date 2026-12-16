import { matchesResourceText } from "./textbook-model";
import { downloadPaper, downloadPaperSupplement } from "./official-download";
import { paperSources, paperSupplements } from "./paper-sources";
import { BankImport } from "./BankImport";
import { useEffect, useRef, useState } from "react";
import type {
  Attachment,
  Entity,
  PaperData,
  QuestionData,
} from "@classmemo/shared";
import { BookOpen, Download, Plus, Save } from "lucide-react";
import { bridge, request } from "../api";
import { useApp } from "../app-context";
import { AttachmentView, TagInput } from "../components/controls";
import {
  Badge,
  Button,
  Dialog,
  Field,
  FilteredEmpty,
  EmptyState,
  InlineError,
  Loading,
  Panel,
  Pagination,
  SearchField,
} from "../components/ui";
import { useGuardedClose, useOperation, useResource } from "../hooks";
import {
  QuestionCard,
  QuestionRecognition,
  type ResourceIntake,
} from "../pages/Questions";
import {
  extensionWrite,
  libraryCollection,
  rangeLabel,
  storeResource,
  teachingRange,
  type Extension,
  type LibraryResource,
  type ResourceSelection,
  type ResourceType,
} from "./model";

type Row = Extension<LibraryResource>;
const labels: Record<ResourceType, string> = {
  textbook: "教材",
  reference: "教学资料",
  exam: "整卷",
  practice: "练习包",
};

function PackReader({ row, onClose }: { row: Row; onClose: () => void }) {
  const [page, setPage] = useState(0);
  const ids = row.data.value.questionIds;
  const item = useResource("pack-question:" + ids[page], () =>
    request<Entity<QuestionData> | null>("entity.get", { id: ids[page] }),
  );
  return (
    <Dialog
      title={row.data.value.title}
      subtitle={row.data.value.source}
      wide
      onClose={onClose}
    >
      {item.loading ? (
        <Loading />
      ) : item.data?.kind === "question" && !item.data.deletedAt ? (
        <QuestionCard question={item.data.data} index={page + 1} />
      ) : (
        <p>此题已移除或尚未同步。</p>
      )}
      <InlineError error={item.error} retry={item.reload} />
      <Pagination
        page={page}
        unit="道"
        total={ids.length}
        pageSize={1}
        onChange={setPage}
      />
    </Dialog>
  );
}

export function PdfReader({
  id,
  onExtract,
  onRepair,
}: {
  id: string;
  onRepair?: () => Promise<void>;
  onExtract?: (image: string, page: number) => Promise<void>;
}) {
  const [page, setPage] = useState(1);
  const extract = useOperation();
  const result = useResource(
    "resource-pdf:" + id + ":" + page,
    async () => {
      const read = bridge().previewResourcePage;
      if (!read) throw new Error("当前版本未连接 PDF 阅读服务。");
      return read(id, page);
    },
    { refreshOnWorkspaceChange: false },
  );
  const currentPage = result.data?.page === page ? result.data : undefined;
  return (
    <>
      <Pagination
        label="PDF 分页"
        unit="页"
        page={page - 1}
        pageSize={1}
        total={result.data?.total}
        onChange={index => setPage(index + 1)}
      />
      {result.loading ? (
        <Loading label="正在读取本地原件…" />
      ) : (
        currentPage && (
          <img
            style={{ width: "100%" }}
            alt={"原件第 " + page + " 页"}
            src={currentPage.image}
          />
        )
      )}
      {onExtract && currentPage && !result.loading && (
        <Button
          small
          busy={extract.busy}
          onClick={() =>
            void extract.run(() => onExtract(currentPage.image, page))
          }
        >
          识别本页习题
        </Button>
      )}
      <InlineError
        error={extract.error || result.error}
        retry={onRepair && result.error ? () => void extract.run(onRepair) : result.reload}
      />
    </>
  );
}

export type LocalReader = {
  row: Row;
  onExtract?: (file: Attachment, page: number, original: Attachment) => Promise<void>;
};
export function DocumentFiles({
  row,
  onClose,
  onExtract,
}: {
  row: Row;
  onClose: () => void;
  onExtract?: (file: Attachment, page: number, original: Attachment) => Promise<void>;
}) {
  const op = useOperation();
  const files = useResource("resource-files:" + row.id + ":" + row.revision, () =>
    request<Attachment[]>("attachments.list", {
      ids: row.data.value.attachmentIds,
    }),
  );
  const [choice, setActive] = useState(row.data.value.attachmentIds[0]);
  const [repairCount, setRepairCount] = useState(0);
  const official = paperSources.find(p => p.id === row.data.key);
  const supplements = paperSupplements(row.data.key);
  const selected = supplements.find(s => choice === s.id);
  const active = selected || row.data.value.attachmentIds.includes(choice) ? choice : row.data.value.attachmentIds[0];
  const remote = useResource("resource-extra:" + row.id + ":" + active,
    async () => selected ? downloadPaperSupplement(row.data.key, row.data.value.attachmentIds[0], selected.id) : undefined,
    { refreshOnWorkspaceChange: false });
  const file = selected ? (remote.data?.sha256 === selected.sha256 ? remote.data : undefined)
    : files.data?.find(f => f.id === active);
  const missing = supplements.filter(s => !files.data?.some(f => f.sha256 === s.sha256));
  const option = selected ? files.data?.find(f => f.sha256 === selected.sha256)?.id ?? active : active;
  const linkedSupplement = supplements.find(s => s.sha256 === file?.sha256);
  const officialBody = official && (file ? file.sha256 === official.sha256 : active === row.data.value.attachmentIds[0]);
  const repair = official && (linkedSupplement || officialBody) ? async () => {
    const id = linkedSupplement
      ? (await downloadPaperSupplement(official.id, row.data.value.attachmentIds[0], linkedSupplement.id)).id
      : (await downloadPaper(official, row.data.value, true)).data.value.attachmentIds[0];
    setActive(id);
    setRepairCount(n => n + 1);
    files.reload();
  } : undefined;
  return (
    <section className="resource-reading-page" aria-label="本机原件阅读">
      <div className="row between">
        <div>
          <h1>{row.data.value.title}</h1>
          <p className="subtle">{row.data.value.source} · 本机原件</p>
        </div>
        <Button onClick={onClose}>返回资料</Button>
      </div>
      <Field label="原件">
        <select value={option} onChange={(e) => setActive(e.target.value)}>
          {files.data?.map((f) => (
            <option value={f.id} key={f.id}>
              {row.data.value.answerIds.includes(f.id) ? "答案 · " : ""}
              {f.name}
            </option>
          ))}
          {missing.map(s => <option key={s.id} value={s.id}>{s.title}（按需下载）</option>)}
        </select>
      </Field>
      {selected && remote.error ? <InlineError error={remote.error} retry={remote.reload} />
        : selected && !file ? <Loading label="正在读取本卷附册…" />
        : files.loading && !file ? (
        <Loading />
      ) : file ? (
        <>
          <Button
            small
            icon={Download}
            className="mt-sm"
            onClick={() =>
              void op.run(async () => {
                if (!bridge().saveAttachmentCopy)
                  throw new Error("未连接文件导出服务。");
                return bridge().saveAttachmentCopy!(file.id);
              })
            }
          >
            另存原件
          </Button>
          {file.mimeType === "application/pdf" ? (
            <PdfReader
              key={file.id + ":" + repairCount}
              id={file.id}
              onRepair={repair}
              onExtract={
                !onExtract || selected?.kind === "answer" || row.data.value.answerIds.includes(file.id)
                  ? undefined
                  : async (image, page) => {
                      const scan = await bridge().importImage(
                        image,
                        "习题第" + page + "页",
                      );
                      await onExtract(scan, page, file);
                    }
              }
            />
          ) : (
            <AttachmentView id={file.id} />
          )}
        </>
      ) : (
        <div><p>原件未同步到本机。</p>{repair && <Button small busy={op.busy} onClick={() => void op.run(repair)}>重新获取原件</Button>}</div>
      )}
      <InlineError error={op.error || files.error} />
    </section>
  );
}

function ImportResource({
  selection,
  row,
  type,
  onSaved,
  onClose,
}: {
  selection: ResourceSelection;
  row?: Row;
  type: ResourceType;
  onSaved: () => void;
  onClose: () => void;
}) {
  const [original] = useState<LibraryResource>(
    row?.data.value || {
      ...teachingRange(selection),
      title: "",
      type,
      source: "",
      year: type === "exam" ? new Date().getFullYear() : undefined,
      attachmentIds: [],
      answerIds: [],
      questionIds: [],
    },
  );
  const [data, setData] = useState(original);
  const [added, setAdded] = useState<Attachment[]>([]);
  const originalFiles = useResource(
    "resource-edit-files:" + (row?.id || "new"),
    () => original.attachmentIds.length
      ? request<Attachment[]>("attachments.list", { ids: original.attachmentIds })
      : Promise.resolve<Attachment[]>([]),
    { refreshOnWorkspaceChange: false },
  );
  const names = new Map(
    [...(originalFiles.data || []), ...added].map((file) => [file.id, file.name]),
  );
  function removeFile(id: string) {
    setData((old) => ({
      ...old,
      attachmentIds: old.attachmentIds.filter((value) => value !== id),
      answerIds: old.answerIds.filter((value) => value !== id),
    }));
  }
  function markAnswer(id: string, answer: boolean) {
    setData((old) => ({
      ...old,
      answerIds: answer ? [...new Set([...old.answerIds, id])] : old.answerIds.filter((value) => value !== id),
    }));
  }
  const op = useOperation();
  const close = useGuardedClose(
    JSON.stringify(original) !== JSON.stringify(data),
    onClose,
  );
  const pick = async (asAnswers: boolean) => {
    const files = await op.run(() =>
      bridge().pickFiles(type === "exam" ? "document" : "pdf"),
    );
    if (!files?.length) return;
    setAdded((old) => [...old, ...files]);
    setData((old) => ({
      ...old,
      title: old.title || files[0].name.replace(/\.[^.]+$/, ""),
      attachmentIds: [
        ...new Set([...old.attachmentIds, ...files.map((f) => f.id)]),
      ],
      answerIds: asAnswers
        ? [...new Set([...old.answerIds, ...files.map((f) => f.id)])]
        : old.answerIds,
    }));
  };
  const save = async () => {
    const result = await op.run(async () => {
      if (!data.title.trim() || !data.source.trim())
        throw new Error("请填写资料名称和出处，例如出版社、学校或命题人。");
      if (!data.attachmentIds.some((id) => !data.answerIds.includes(id)))
        throw new Error("请至少选择一份正文原件。");
      if (data.sourceUrl && !/^https:\/\//i.test(data.sourceUrl))
        throw new Error("来源网址需以 https:// 开头。");
      if (
        data.year !== undefined &&
        (!Number.isInteger(data.year) || data.year < 1900 || data.year > 2100)
      )
        throw new Error("请填写正确的考试年份。");
      return storeResource(data, row?.data.key, row?.revision);
    }, "本地资料已保存");
    if (result) {
      onSaved();
      onClose();
    }
  };
  return (
    <Dialog
      title={(row ? "编辑" : "导入") + labels[type]}
      subtitle={rangeLabel(data)}
      wide
      onClose={() => void close()}
      busy={op.busy}
      footer={
        <>
          <Button onClick={() => void close()}>取消</Button>
          <Button
            icon={Save}
            busy={op.busy}
            tone="primary"
            onClick={() => void save()}
          >
            保存资料
          </Button>
        </>
      }
    >
      <div className="button-group">
        <Button onClick={() => void pick(false)} icon={Plus}>
          {type === "exam" ? "选择试卷正文" : "选择 PDF 原件"}
        </Button>
        {type === "exam" && (
          <Button onClick={() => void pick(true)}>添加独立答案原件</Button>
        )}
      </div>
      <p className="field-hint">
        已选 {data.attachmentIds.length} 份原件{type === "exam" ? `，其中独立答案 ${data.answerIds.length} 份` : ""}。保存后可离线阅读 PDF 或另存原件。
      </p>
      {data.attachmentIds.map((id, i) => (
        <div className="resource-row" key={id}>
          <span>{names.get(id) || "原件 " + (i + 1)}</span>
          <div className="button-group">
            {type === "exam" && (
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={data.answerIds.includes(id)}
                  onChange={(e) => markAnswer(id, e.target.checked)}
                /> 独立答案
              </label>
            )}
            <Button small tone="ghost" onClick={() => removeFile(id)}>移除原件</Button>
          </div>
        </div>
      ))}
      <InlineError error={originalFiles.error} retry={originalFiles.reload} />
      <div className="form-grid mt">
        <Field label="资料名称 *">
          <input
            aria-label="资料名称"
            required
            value={data.title}
            onChange={(e) => setData({ ...data, title: e.target.value })}
          />
        </Field>
        <Field label="来源 / 出处">
          <input
            value={data.source}
            onChange={(e) => setData({ ...data, source: e.target.value })}
            placeholder="出版社、考试机构或自编"
          />
        </Field>
        <Field label="来源网址（选填）" className="full">
          <input
            value={data.sourceUrl || ""}
            onChange={(e) => setData({ ...data, sourceUrl: e.target.value })}
          />
        </Field>
        {type === "exam" && (
          <>
            <Field label="试卷年份">
              <input
                type="number"
                value={data.year ?? ""}
                onChange={(e) =>
                  setData({
                    ...data,
                    year: e.target.value ? Number(e.target.value) : undefined,
                  })
                }
              />
            </Field>
            <Field label="地区 / 卷型">
              <input
                value={data.region || ""}
                onChange={(e) => setData({ ...data, region: e.target.value })}
              />
            </Field>
          </>
        )}
        <Field label="教材章节">
          <input
            value={data.chapter}
            onChange={(e) => setData({ ...data, chapter: e.target.value })}
          />
        </Field>
        <Field label="知识点">
          <TagInput
            value={data.knowledgePoints}
            onChange={(knowledgePoints) =>
              setData({ ...data, knowledgePoints })
            }
          />
        </Field>
        <Field label="大纲 / 覆盖范围" className="full">
          <textarea
            value={data.syllabus}
            onChange={(e) => setData({ ...data, syllabus: e.target.value })}
          />
        </Field>
      </div>
      <InlineError error={op.error} />
    </Dialog>
  );
}

export function Library({
  selection,
  library,
  loading = false,
  readFailed = false,
  onSaved,
  onSelect,
  onRead,
}: {
  selection: ResourceSelection;
  library: Row[];
  loading?: boolean;
  readFailed?: boolean;
  onSaved: () => void;
  onSelect: (patch: ResourceSelection) => void;
  onRead: (view: LocalReader) => void;
}) {
  const app = useApp();
  const op = useOperation();
  const [pack, setPack] = useState<Row>();
  const [bank, setBank] = useState(false);
  const [edit, setEdit] = useState<{ row?: Row; type: ResourceType }>();
  const [intake, setIntake] = useState<ResourceIntake>();
  const searchInput = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const scopeInput = useRef<HTMLInputElement>(null);
  const [mine, setMine] = useState(true);
  const [page, setPage] = useState(0);
  const pageSize = 8;
  useEffect(() => setPage(0), [query, mine, selection.stage, selection.subject]);
  const items = library.filter(
    ({ data: { value: r } }) =>
      (!mine ||
        (r.stage === selection.stage &&
          (r.subject === selection.subject ||
            r.syllabus.split("、").includes(selection.subject)))) &&
      matchesResourceText(query, [
        r.title,
        r.chapter,
        r.source,
        r.region,
        r.edition,
        String(r.year || ""),
        ...r.knowledgePoints,
      ]),
  );
  const recognize = async (row: Row, pageImage?: Attachment, page?: number, original?: Attachment) => {
    const r = row.data.value;
    const ids = r.attachmentIds.filter((id) => !r.answerIds.includes(id));
    const files = pageImage
      ? [pageImage]
      : await op.run(() => request<Attachment[]>("attachments.list", { ids }));
    if (!files) return;
    if (!pageImage && files.length !== ids.length) {
      app.toast("部分原件尚未同步到本机。", "error");
      return;
    }
    const range = teachingRange(r);
    setIntake({
      ...(pageImage && original && page ? { sourcePage: { file: original, page, previewId: pageImage.id } } : {}),
      files,
      answerIds: r.answerIds,
      defaults: {
        source: [
          r.source,
          r.title,
          ...(page ? ["第 " + page + " 页"] : []),
        ].join(" · "),
        subject: r.subject,
        grade: r.grade,
        knowledgePoints: r.knowledgePoints,
      },
      saveReviewed: async (drafts: QuestionData[]) => {
        const questions = drafts.map((data) => ({
          method: "entity.put",
          params: {
            id: crypto.randomUUID(),
            kind: "question",
            expectedRevision: 0,
            data: {
              ...data,
              reviewed: true,
              attachmentIds: [
                ...new Set([...(data.attachmentIds || []), ...r.attachmentIds]),
              ],
              teachingRange: range,
              resourceIds: [row.id],
            },
          },
        }));
        if (!questions.length) throw new Error("请至少保留一道已校对题目。");
        const previous = r.paperId
          ? await request<Entity<PaperData> | null>("entity.get", {
              id: r.paperId,
            })
          : null;
        if (previous?.deletedAt)
          throw new Error("关联试卷已移入回收站，请恢复后再继续添加。");
        const paperId = previous?.id || crypto.randomUUID();
        const updated = {
          ...r,
          ...(r.type === "exam" ? { paperId } : {}),
          questionIds: [...r.questionIds, ...questions.map((q) => q.params.id)],
        };
        const link = await extensionWrite(
          libraryCollection,
          row.data.key,
          updated,
          row.revision,
          r.attachmentIds,
        );
        const paper = {
          method: "entity.put",
          params: {
            kind: "paper",
            id: paperId,
            expectedRevision: previous?.revision || 0,
            data: {
              title: r.title,
              subject: r.subject,
              resourceIds: [row.id],
              teachingRange: range,
              instructions: "",
              ...previous?.data,
              items: [
                ...(previous?.data.items || []),
                ...questions.map((q) => ({
                  questionId: q.params.id,
                  question: q.params.data,
                  points: 1,
                })),
              ],
            },
          },
        };
        return request("entity.batch", {
          operations: [
            ...questions,
            ...(r.type === "exam" ? [paper] : []),
            link,
          ],
        });
      },
    });
  };
  return (
    <Panel padded title="本地资料">
      <div className="button-group">
        <Button
          tone="primary"
          icon={Plus}
          onClick={() => setEdit({ type: "textbook" })}
        >
          导入教材 PDF
        </Button>
        <Button icon={Plus} onClick={() => setEdit({ type: "exam" })}>
          导入整卷与答案
        </Button>
        <Button onClick={() => setBank(true)}>导入题库</Button>
      </div>
      <div className="toolbar">
        <SearchField inputRef={searchInput}
          label="搜索本地资料"
          placeholder="名称、年份、知识点或出处"
          value={query}
          onChange={setQuery}
        />
        <label>
          <input
            type="checkbox"
            ref={scopeInput}
            checked={mine}
            onChange={(e) => setMine(e.target.checked)}
          />{" "}
          仅当前学段学科
        </label>
      </div>
      {!items.length && loading && <Loading label="正在读取本地资料…" />}
      {!items.length && !loading && !readFailed && (query.trim() ? (
        <FilteredEmpty focusTarget={searchInput} title="没有找到相关资料" onReset={() => setQuery("")} />
      ) : mine && library.length ? (
        <FilteredEmpty focusTarget={scopeInput} title={selection.stage + selection.subject + "还没有本地资料"}
          resetLabel="查看所有学段学科" onReset={() => setMine(false)} />
      ) : (
        <EmptyState compact icon={BookOpen} title="还没有本地资料"
          description="可以导入自己的教材、试卷或题库。下载的练习包也会保存在这里。" />
      ))}
      {items.slice(page * pageSize, (page + 1) * pageSize).map((row) => {
        const r = row.data.value;
        return (
          <article className="resource-card" key={row.id}>
            <Badge>{labels[r.type]}</Badge>
            <h3>{r.title}</h3>
            <p>
              {rangeLabel(r)} · {r.source}
            </p>
            {r.syllabus && <p>范围　{r.syllabus}</p>}
            {r.knowledgePoints.length > 0 && (
              <p>知识点　{r.knowledgePoints.join("、")}</p>
            )}
            <div className="button-group">
              {(r.attachmentIds.length > 0 || paperSources.some(p => p.id === row.data.key)) && (
                <Button
                  small
                  icon={BookOpen}
                  onClick={() =>
                    onRead({
                      row,
                      onExtract: (scan, page, original) => recognize(row, scan, page, original),
                    })
                  }
                >
                  阅读原件
                </Button>
              )}
              <Button
                small
                onClick={() =>
                  onSelect({
                    ...teachingRange(r),
                    questionIds: r.questionIds,
                    resourceIds: [row.id],
                  })
                }
              >
                用于当前备课
              </Button>
              {r.type === "exam" && (
                <Button
                  small
                  busy={op.busy}
                  onClick={() => void recognize(row)}
                >
                  {r.questionIds.length ? "继续从原卷添加题目" : "识题校对并生成试卷"}
                </Button>
              )}
              {r.paperId && (
                <Button
                  small
                  onClick={() =>
                    void app.navigate({ page: "papers", id: r.paperId })
                  }
                >
                  预览已校对试卷
                </Button>
              )}
              {!!r.questionIds.length && (
                <Button small onClick={() => setPack(row)}>
                  查看题目（{r.questionIds.length}）
                </Button>
              )}
              {r.type !== "practice" && (
                <Button small onClick={() => setEdit({ type: r.type, row })}>
                  编辑资料
                </Button>
              )}
            </div>
          </article>
        );
      })}
      <Pagination label="本地资料分页" page={page} unit="份" total={items.length} pageSize={pageSize} onChange={setPage} />
      <InlineError error={op.error} />
      {edit && (
        <ImportResource
          type={edit.type}
          row={edit.row}
          selection={selection}
          onClose={() => setEdit(undefined)}
          onSaved={onSaved}
        />
      )}
      {bank && (
        <BankImport
          selection={selection}
          onClose={() => {
            setBank(false);
            onSaved();
          }}
        />
      )}
      {pack && <PackReader row={pack} onClose={() => setPack(undefined)} />}
      {intake && (
        <QuestionRecognition
          resource={intake}
          onClose={() => {
            setIntake(undefined);
            onSaved();
          }}
        />
      )}
    </Panel>
  );
}
