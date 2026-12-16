import { useState } from "react";
import type { Entity } from "@classmemo/shared";
import {
  Button,
  Field,
  InlineError,
  Pagination,
  Panel,
  SearchField,
} from "../components/ui";
import { useApp } from "../app-context";
import { localDate, request } from "../api";
import { useDebounced, useEntities, useOperation, useResource } from "../hooks";
import {
  rangeLabel,
  teachingRange,
  type ResourceSelection,
  type TeachingRange,
} from "./model";

type Target = "lesson" | "assessment" | "question";
type RangeLink = TeachingRange & {
  resourceIds: string[];
  questionIds: string[];
};
interface LinkedData {
  title?: string;
  stem?: string;
  date?: string;
  subject?: string;
  knowledgePoints?: string[];
  teachingRange?: RangeLink;
  teachingRanges?: RangeLink[];
}

export function RangeLinks({
  selection,
  onSelect,
  initialAssessmentId,
}: {
  initialAssessmentId?: string;
  selection: ResourceSelection;
  onSelect: (value: ResourceSelection) => void;
}) {
  const app = useApp();
  const [kind, setKind] = useState<Target>(
    initialAssessmentId ? "assessment" : "lesson",
  );
  const [picked, setPicked] = useState(initialAssessmentId || "");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [lessonDate, setLessonDate] = useState(localDate());
  const op = useOperation();
  const query = useDebounced(search);
  const items = useEntities<LinkedData>(kind, {
    query: query || undefined,
    filters: kind === "question" ? { reviewed: true } : undefined,
    limit: 12,
    offset: page * 12,
  });
  const selected = useResource("linked-target:" + picked, () =>
    picked
      ? request<Entity<LinkedData> | null>("entity.get", { id: picked })
      : Promise.resolve(null),
  );
  const current = selected.data?.id === picked ? selected.data : undefined;
  const value = (): RangeLink => ({
    ...teachingRange(selection),
    resourceIds: selection.resourceIds,
    questionIds: selection.questionIds,
  });
  const differentSubject = !!current?.data.subject &&
    kind !== "assessment" &&
    current.data.subject !== selection.subject;
  const link = async () => {
    if (!current || current.deletedAt || current.kind !== kind || differentSubject) return;
    const range = value();
    const data =
      kind === "assessment"
        ? {
            ...current.data,
            teachingRanges: [
              ...(current.data.teachingRanges || []).filter(
                (s) => s.subject !== selection.subject,
              ),
              range,
            ],
          }
        : {
            ...current.data,
            teachingRange: range,
            subject: current.data.subject || selection.subject,
            ...(kind === "question"
              ? {
                  knowledgePoints: [
                    ...new Set([
                      ...(current.data.knowledgePoints || []),
                      ...selection.knowledgePoints,
                    ]),
                  ],
                }
              : {}),
          };
    if (
      await op.run(
        () =>
          request("entity.put", {
            kind,
            id: current.id,
            expectedRevision: current.revision,
            data,
          }),
        "课程范围已关联",
      )
    ) {
      if (kind === "lesson") onSelect({ ...selection, lessonId: current.id });
      app.refresh();
    }
  };
  const newLesson = async () => {
    const result = await op.run(async () => {
      if (!selection.chapter.trim() || !lessonDate)
        throw new Error("请先在教学范围填写章节，并选择授课日期。");
      return request<Entity>("entity.put", {
        kind: "lesson",
        data: {
          title: selection.chapter,
          subject: selection.subject,
          date: lessonDate,
          status: "planned",
          classId: app.selectedClassId || undefined,
          teachingRange: value(),
          objectives: selection.syllabus,
          content: selection.knowledgePoints.join("、"),
        },
      });
    }, "已创建按日备课计划");
    if (result) {
      onSelect({ ...selection, lessonId: result.id });
      setPicked(result.id);
      app.refresh();
    }
  };
  const ranges =
    current?.kind === "assessment"
      ? current.data.teachingRanges || []
      : current?.data.teachingRange
        ? [current.data.teachingRange]
        : [];
  return (
    <Panel padded title="将教学范围用于课程、考试或习题">
      <div className="form-grid">
        <Field label="关联对象">
          <select
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as Target);
              setPicked("");
              setSearch("");
              setPage(0);
            }}
          >
            <option value="lesson">课程 / 备课计划</option>
            <option value="assessment">考试 / 测评</option>
            <option value="question">习题库</option>
          </select>
        </Field>
        <SearchField
          label="查找关联对象"
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(0);
          }}
          placeholder="搜索标题、题干或日期"
        />
      </div>
      <div className="resource-candidates">
        {items.data?.items.map((row) => (
          <label key={row.id}>
            <input
              type="radio"
              checked={picked === row.id}
              onChange={() => setPicked(row.id)}
            />{" "}
            {row.data.date} {row.data.title || row.data.stem}
          </label>
        ))}
      </div>
      {!items.loading && !items.data?.items.length && (
        <p>此范围内没有可关联的记录。</p>
      )}
      <Pagination
        page={page}
        unit={kind === "question" ? "道" : kind === "lesson" ? "节" : "场"}
        pageSize={12}
        total={items.data?.total}
        onChange={setPage}
      />
      {kind === "lesson" && (
        <div className="row" style={{ alignItems: "flex-end", flexWrap: "wrap", gap: 12 }}>
          <div style={{ maxWidth: 220, flex: "0 1 220px" }}>
            <Field label="新课程日期">
              <input
                aria-label="新课程日期"
                type="date"
                required
                value={lessonDate}
                onChange={(e) => setLessonDate(e.target.value)}
              />
            </Field>
          </div>
          <Button onClick={() => void newLesson()} disabled={op.busy}>
            按此范围新建课程
          </Button>
        </div>
      )}
      {current && current.kind === kind && !current.deletedAt && (
        <div className="resource-card">
          <h3>{current.data.title || current.data.stem}</h3>
          {ranges.map((r) => (
            <div key={r.subject}>
              <strong>{rangeLabel(r)}</strong>
              <p>
                {r.syllabus}　{r.knowledgePoints?.join("、")}
              </p>
              <Button
                small
                onClick={() =>
                  onSelect({
                    ...r,
                    resourceIds: r.resourceIds || [],
                    questionIds: r.questionIds || [],
                    lessonId: kind === "lesson" ? current.id : undefined,
                  })
                }
              >
                载入此范围
              </Button>
            </div>
          ))}
          {!ranges.length && <p>未设置教学范围。</p>}
          {differentSubject && (
            <p>所选记录属于{current.data.subject}。请切换上方学科后再写入范围。</p>
          )}
          <div className="button-group mt-sm">
            <Button
              tone="primary"
              small
              disabled={op.busy || differentSubject}
              onClick={() => void link()}
            >
              写入当前{selection.subject}范围
            </Button>
            {kind === "lesson" && (
              <Button
                small
                onClick={() => onSelect({ ...selection, lessonId: current.id })}
              >
                选为课件课程
              </Button>
            )}
            {kind === "question" && (
              <Button
                small
                onClick={() =>
                  onSelect({
                    ...selection,
                    questionIds: selection.questionIds.includes(current.id)
                      ? selection.questionIds.filter((id) => id !== current.id)
                      : [...selection.questionIds, current.id],
                  })
                }
              >
                {selection.questionIds.includes(current.id)
                  ? "从课件选题移除"
                  : "加入课件选题"}
              </Button>
            )}
          </div>
        </div>
      )}
      <InlineError error={op.error || selected.error || items.error} />
    </Panel>
  );
}
