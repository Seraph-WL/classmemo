import { useState } from "react";
import { workstationId } from "@classmemo/shared";
import { bridge } from "../api";
import { downloadPaperSupplement } from "./official-download";
import { PdfReader } from "./Library";
import { Button, Dialog, Field, InlineError, Loading, Pagination } from "../components/ui";
import { useOperation, useResource } from "../hooks";
import {
  paperSources as papers,
  paperSections as sections,
  paperSupplements,
} from "./paper-sources";
import fuzhouCrops from "./exam-crops.json";
import regionalCrops from "./regional-crops.json";
import mathCrops from "./high-math-crops.json";
const crops = [
  ...[...fuzhouCrops, ...regionalCrops].map((c) => ({
    ...c, left: 0, right: 1000, explanation: "",
  })),
  ...mathCrops,
];
import type { PickedQuestion } from "./shelf";

import { cropPdfImage } from "./crop-image";

export function OfficialReader({
  id,
  section,
  onClose,
  onPick,
  capacity,
}: {
  id: string;
  section: (typeof sections)[number];
  onClose: () => void;
  onPick: (row: PickedQuestion) => void;
  capacity: number;
}) {
  const doc = papers.find((p) => p.id === section.source)!;
  const [page, setPage] = useState(section.questionStart),
    [top, setTop] = useState(0),
    [bottom, setBottom] = useState(1000);
  const [left, setLeft] = useState(0),
    [right, setRight] = useState(1000);
  const [label, setLabel] = useState(""),
    [answer, setAnswer] = useState(""),
    [notes, setNotes] = useState("");
  const [preview, setPreview] = useState(""),
    [confirmed, setConfirmed] = useState(false);
  const [answerMode, setAnswerMode] = useState(false),
    [answerPage, setAnswerPage] = useState(section.answerStart);
  const op = useOperation();
  async function readPage(pageNumber: number, attachmentId = id) {
    const read = bridge().previewResourcePage;
    if (!read) throw Error("PDF 阅读服务不可用。");
    return read(attachmentId, pageNumber);
  }
  const scan = useResource(
    "official-crop:" + id + ":" + page,
    () => readPage(page),
    { refreshOnWorkspaceChange: false },
  );
  const answerFile = useResource(
    "answer-file:" + id + ":" + section.answerFileId + ":" + answerMode,
    async () => {
      if (!answerMode) return;
      return section.answerFileId
        ? (await downloadPaperSupplement(doc.id, id, section.answerFileId)).id : id;
    },
    { refreshOnWorkspaceChange: false },
  );
  const answerId = answerMode ? answerFile.data : undefined;
  const solution = useResource(
    "official-answers:" + answerId + ":" + answerPage,
    async () => answerId ? readPage(answerPage, answerId) : undefined,
    { refreshOnWorkspaceChange: false },
  );
  const transcript = paperSupplements(doc.id).find(s => s.kind === "transcript");
  const indexed = crops.filter(
    (c) => c.source === section.source && c.subject === section.subject,
  );
  function reset() {
    setPreview("");
    setConfirmed(false);
  }
  function changePage(v: number) {
    setPage(v);
    setLeft(0);
    setRight(1000);
    setTop(0);
    setBottom(1000);
    setLabel("");
    setAnswer("");
    setNotes("");
    reset();
  }
  const render = (src: string, alt: string) => (
    <img
      src={src}
      alt={alt}
      style={{
        maxWidth: "100%",
        width: "100%",
        height: "auto",
        display: "block",
        margin: "0 auto",
      }}
    />
  );
  const choose = async () => {
    if (!preview || !confirmed || !capacity || !label.trim() || !answer.trim())
      return;
    const ref =
      doc.year +
      " " +
      doc.edition +
      " · " +
      section.subject +
      " · " +
      label.trim();
    const source =
      doc.publisher +
      " · " +
      doc.title +
      " · PDF 第 " +
      page +
      " 页" +
      (section.answerFileId
        ? " · 官方参考答案另册"
        : doc.hasAnswers
        ? " · 参考答案始于第 " + section.answerStart + " 页"
        : " · " + doc.format) +
      "\n" +
      doc.sourceUrl;
    const signature = [section.subject, page, top, bottom, left, right].join(
      "/",
    );
    const figure = await bridge().importImage(preview, ref + ".jpg");
    const grade = doc.grade;
    onPick({
      key: doc.id + "/" + signature,
      id: () => workstationId("official-paper-crop", doc.id, signature),
      points: 5,
      data: {
        type: "short",
        stem: ref + "（见原卷题图）",
        answer: answer.trim(),
        explanation: notes.trim() || undefined,
        subject: section.subject,
        grade,
        source,
        reviewed: true,
        attachmentIds: [id, figure.id],
        figureAttachmentIds: [figure.id],
        teachingRange: {
          stage: doc.stage,
          subject: section.subject,
          grade,
          edition: doc.edition,
          volume: String(doc.year),
          chapter: "",
          syllabus: "",
          knowledgePoints: [],
        },
      },
    });
    return true;
  };
  return (
    <Dialog
      wide
      title={
        doc.stage === "高中"
          ? doc.title
          : doc.year + " " + doc.edition + " · " + section.subject
      }
      subtitle={doc.publisher + " · " + doc.format}
      onClose={onClose}
      busy={op.busy}
    >
      <div className="form-grid">
        <Pagination label="试题页" unit="页" firstNumber={section.questionStart}
          page={page - section.questionStart} total={section.questionEnd - section.questionStart + 1} pageSize={1}
          onChange={index => changePage(section.questionStart + index)}/>
        {indexed.length > 0 && <Field label="按题定位">
          <select
            value=""
            onChange={(e) => {
              const c = indexed[Number(e.target.value)];
              if (!c) return;
              changePage(c.page);
              setTop(c.top);
              setBottom(c.bottom);
              setLabel("第 " + c.n + " 题");
              setAnswer(c.answer);
              setNotes(c.explanation);
              setLeft(c.left);
              setRight(c.right);
            }}
          >
            <option value="">选择已定位的题目，或手动截题</option>
            {indexed.map((c, i) => (
              <option value={i} key={i}>
                第 {c.n} 题 · 第 {c.page} 页
              </option>
            ))}
          </select>
        </Field>}
      </div>
      {doc.hasAnswers && (
        <details
          open={answerMode}
          onToggle={(e) => setAnswerMode(e.currentTarget.open)}
        >
          <summary>查看本卷官方参考答案</summary>
          {answerMode && (
            <>
              <Pagination label="答案页" unit="页" firstNumber={section.answerStart}
                page={answerPage - section.answerStart} total={section.lastPage - section.answerStart + 1} pageSize={1}
                onChange={index => setAnswerPage(section.answerStart + index)}/>
              {answerFile.loading || solution.loading ? (
                <Loading label="正在读取参考答案…" />
              ) : (
                solution.data && render(solution.data.image, "官方参考答案页")
              )}
              <InlineError error={answerFile.error} retry={answerFile.reload} />
              <InlineError error={solution.error} retry={solution.reload} />
            </>
          )}
        </details>
      )}
      {transcript && <Transcript paper={doc.id} original={id} supplement={transcript.id} />}
      {scan.loading ? (
        <Loading />
      ) : (
        scan.data && (
          <>
            <div style={{ position: "relative", overflow: "hidden" }}>
              {render(scan.data.image, "试题原页")}
              <div
                style={{
                  position: "absolute",
                  top: top / 10 + "%",
                  bottom: (1000 - bottom) / 10 + "%",
                  left: left / 10 + "%",
                  right: (1000 - right) / 10 + "%",
                  pointerEvents: "none",
                  border: "1px solid #30776c",
                  boxShadow: "0 0 0 100vmax rgba(20,35,45,.48)",
                }}
              />
            </div>
            <div className="form-grid">
              {doc.stage === "高中" && (
                <>
                  <Field label={"截题左沿 " + left / 10 + "%"}>
                    <input
                      type="range"
                      min={0}
                      max={999}
                      value={left}
                      onChange={(e) => {
                        setLeft(Math.min(+e.target.value, right - 1));
                        reset();
                      }}
                    />
                  </Field>
                  <Field label={"截题右沿 " + right / 10 + "%"}>
                    <input
                      type="range"
                      min={1}
                      max={1000}
                      value={right}
                      onChange={(e) => {
                        setRight(Math.max(+e.target.value, left + 1));
                        reset();
                      }}
                    />
                  </Field>
                </>
              )}
              <Field label={"截题上沿 " + top / 10 + "%"}>
                <input
                  type="range"
                  min={0}
                  max={999}
                  value={top}
                  onChange={(e) => {
                    setTop(Math.min(+e.target.value, bottom - 1));
                    reset();
                  }}
                />
              </Field>
              <Field label={"截题下沿 " + bottom / 10 + "%"}>
                <input
                  type="range"
                  min={1}
                  max={1000}
                  value={bottom}
                  onChange={(e) => {
                    setBottom(Math.max(+e.target.value, top + 1));
                    reset();
                  }}
                />
              </Field>
            </div>
            <Button
              small
              disabled={op.busy}
              onClick={() =>
                void op.run(async () => {
                  setPreview(
                    await cropPdfImage(
                      scan.data!.image,
                      top,
                      bottom,
                      left,
                      right,
                    ),
                  );
                  setConfirmed(false);
                })
              }
            >
              预览选区
            </Button>
          </>
        )
      )}
      {preview && (
        <>
          <h3>将印入试卷的题图</h3>
          {render(preview, "截取后的题图")}
          <div className="form-grid">
            <Field label="题号或标题">
              <input
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="例如：第 8 题"
              />
            </Field>
            <Field label="参考答案">
              <textarea
                value={answer}
                onChange={(e) => setAnswer(e.target.value)}
              />
            </Field>
          </div>
          <Field label="解析（选填）">
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </Field>
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            已核对题干、材料、选项与答案，题图可供学生独立作答
          </label>
          <Button
            disabled={
              !capacity ||
              !confirmed ||
              !label.trim() ||
              !answer.trim() ||
              op.busy
            }
            onClick={() =>
              void op.run(async () => {
                if (await choose()) {
                  reset();
                  setLabel("");
                  setAnswer("");
                  setNotes("");
                }
              }, "原卷题已选入题篮")
            }
          >
            选入题篮
          </Button>
        </>
      )}
      <InlineError error={scan.error || op.error} />
    </Dialog>
  );
}

function Transcript({ paper, original, supplement }: { paper: string; original: string; supplement: string }) {
  const [open, setOpen] = useState(false);
  const file = useResource("transcript:" + original + ":" + open,
    async () => open ? downloadPaperSupplement(paper, original, supplement) : undefined,
    { refreshOnWorkspaceChange: false });
  return <details open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>查看听力原文</summary>
    {open && (file.loading ? <Loading label="正在读取听力原文…" /> : file.data && <PdfReader id={file.data.id} />)}
    {open && <InlineError error={file.error} retry={file.reload} />}
  </details>;
}
