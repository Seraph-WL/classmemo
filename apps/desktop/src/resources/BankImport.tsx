import { useState } from "react";
import { type Attachment, type QuestionData } from "@classmemo/shared";
import { bridge, request } from "../api";
import { Button, Dialog, InlineError } from "../components/ui";
import { useOperation } from "../hooks";
import { QuestionRecognition, type ResourceIntake } from "../pages/Questions";
import { parseBank } from "./question-bank";
import {
  extensionWrite,
  libraryCollection,
  teachingRange,
  type LibraryResource,
  type ResourceSelection,
} from "./model";

export function BankImport({
  selection,
  onClose,
}: {
  selection: ResourceSelection;
  onClose: () => void;
}) {
  const [intake, setIntake] = useState<ResourceIntake>();
  const op = useOperation();
  const pick = async () => {
    const source = await op.run(async () => {
      const read = bridge().readQuestionBank;
      if (!read) throw new Error("未连接本地题库读取服务。");
      const files = await bridge().pickFiles("question-bank");
      if (!files.length) return;
      const drafts: QuestionData[] = [];
      for (const file of files) {
        const chunk = parseBank(await read(file.id), file.name, selection);
        drafts.push(...chunk.map((q) => ({ ...q, attachmentIds: [file.id] })));
      }
      if (drafts.length > 500)
        throw new Error("一次最多校对 500 道题，请分批选择文件。");
      return { files, drafts };
    });
    if (!source) return;
    const title = source.files.map((f) => f.name).join("、");
    const saveReviewed = async (drafts: QuestionData[]) => {
      if (!drafts.length) throw new Error("没有待保存的题目。");
      const questions = drafts.map((q) => ({
        method: "entity.put",
        params: {
          kind: "question",
          id: crypto.randomUUID(),
          expectedRevision: 0,
          data: { ...q, reviewed: true },
        },
      }));
      const value: LibraryResource = {
        ...teachingRange(selection),
        title,
        type: "practice",
        source: title,
        attachmentIds: source.files.map((f: Attachment) => f.id),
        answerIds: [],
        questionIds: questions.map((q) => q.params.id),
      };
      const index = await extensionWrite(
        libraryCollection,
        crypto.randomUUID(),
        value,
        0,
        value.attachmentIds,
      );
      return request("entity.batch", { operations: [...questions, index] });
    };
    setIntake({
      initialDrafts: source.drafts,
      files: source.files,
      answerIds: [],
      defaults: {},
      saveReviewed,
    });
  };
  if (intake)
    return <QuestionRecognition resource={intake} onClose={onClose} />;
  return (
    <Dialog
      title="导入题库"
      subtitle="选择 JSON 或 CSV 文件，核对题干与答案后存入题库。"
      onClose={onClose}
      busy={op.busy}
      footer={
        <>
          <Button disabled={op.busy} onClick={onClose}>关闭</Button>
          <Button tone="primary" busy={op.busy} onClick={() => void pick()}>选择题库文件</Button>
        </>
      }
    >
      <div className="form-stack">
        <div className="info-box">
          <div>
            <strong>支持 JSON（.json）与 CSV（.csv）题库文件</strong>
            <p className="field-hint" style={{ marginTop: 4 }}>
              使用 UTF-8 编码，单份不超过 2 MiB，单次最多导入并校对 500 道题。导入后可逐题核对题干、答案、解析与知识点，再确认存入题库。
            </p>
          </div>
        </div>
        <details>
          <summary>查看 JSON 和 CSV 字段格式示例</summary>
          <p className="field-hint">JSON 支持题目数组或含 questions 数组的对象：</p>
          <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{JSON.stringify([
            { stem: "求 $x^2=9$ 的实数解。", type: "short", answer: "$x=3$ 或 $x=-3$", knowledgePoints: ["平方根"] },
          ], null, 2)}</pre>
          <p className="field-hint">CSV 第一行为表头，支持题干、答案、解析、题型、学科、年级、知识点、选项和来源。选项用竖线（|）分隔，知识点用顿号（、）分隔。</p>
        </details>
      </div>
      <InlineError error={op.error} />
    </Dialog>
  );
}
