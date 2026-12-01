import { useState } from "react";
import { type Attachment, type Entity, type QuestionData, type ZhitiCatalog } from "@classmemo/shared";
import { bridge, errorMessage, request } from "../api";
import { Button, Dialog, Field, InlineError } from "../components/ui";
import { useApp } from "../app-context";
import { useOperation } from "../hooks";
import { QuestionRecognition, type ResourceIntake } from "../pages/Questions";
import { saveZhitiDrafts, type ZhitiDraft } from "./zhiti-import";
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
  const { toast } = useApp();
  const [catalog, setCatalog] = useState<ZhitiCatalog>();
  const [paperKey, setPaperKey] = useState("");
  const [batch, setBatch] = useState(0);
  const [notice, setNotice] = useState("");
  const [issues, setIssues] = useState<string[]>([]);
  const [ready, setReady] = useState<ResourceIntake>();
  const paper = catalog?.papers.find(p => p.key === paperKey);
  const batchSize = 40;
  const batches = Math.ceil((paper?.questions.length || 0) / batchSize);
  const clearResult = () => { setReady(undefined); setNotice(""); setIssues([]); op.clearError(); };
  const directory = async () => {
    const selected = await op.run(async () => {
      const pickFolder = bridge().pickZhitiLibrary;
      if (!pickFolder) throw Error("请从桌面应用选择知题目录。");
      return pickFolder();
    });
    if (!selected) return;
    clearResult();
    setCatalog(selected);
    setPaperKey((selected.papers.find(p => p.subject === selection.subject && p.grade === selection.grade) ||
      selected.papers.find(p => p.subject === selection.subject) || selected.papers[0])?.key || "");
    setBatch(0);
  };
  const prepare = async () => {
    if (!catalog || !paper) return;
    clearResult();
    const result = await op.run(async () => {
      const read = bridge().readZhitiQuestion;
      if (!read) throw Error("未连接本地知题读取服务。");
      const drafts: ZhitiDraft[] = [], failed: string[] = [];
      let existing = 0, deleted = 0;
      for (const entry of paper.questions.slice(batch * batchSize, (batch + 1) * batchSize)) {
        const known = await request<Entity<QuestionData> | null>("entity.get", { id: entry.key });
        if (known) {
          if (known.deletedAt) deleted++; else existing++;
          continue;
        }
        try {
          const item = await read(catalog.token, entry.key);
          drafts.push({ ...item, zhitiKey: entry.key, subject: item.subject || selection.subject, grade: item.grade || selection.grade });
        } catch (error) {
          failed.push("题目 " + entry.number + " · " + errorMessage(error));
        }
      }
      return { drafts, failed, existing, deleted };
    });
    if (!result) return;
    const { drafts, failed, existing, deleted } = result;
    setIssues(failed);
    const skipped = [existing ? existing + " 道题已在题库中，保留现有修改。" : "", deleted ? deleted + " 道题已在本机删除，可在回收站恢复。" : ""].filter(Boolean).join(" ");
    setNotice(skipped);
    if (!drafts.length) return;
    const next = { initialDrafts: drafts, files: [], defaults: {}, answerIds: [], saveReviewed: (qs: QuestionData[]) => saveZhitiDrafts(paper, selection, qs) };
    if (failed.length) setReady(next);
    else {
      if (skipped) toast(skipped);
      setIntake(next);
    }
  };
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
      subtitle={catalog ? "按原卷选择题目，核对后存入本地题库。" : "选择已有的题库文件，或从知题的数据目录读取原卷和习题。"}
      onClose={onClose}
      busy={op.busy}
      footer={
        <>
          <Button disabled={op.busy} onClick={onClose}>关闭</Button>
          {catalog ? paper && <Button tone="primary" busy={op.busy} onClick={() => ready ? setIntake(ready) : void prepare()}>
            {ready ? "校对剩余 " + ready.initialDrafts!.length + " 道题" : "校对题目"}
          </Button> : <Button tone="primary" busy={op.busy} onClick={() => void pick()}>选择题库文件</Button>}
        </>
      }
    >
      {!catalog ? <>
        <Button busy={op.busy} onClick={() => void directory()}>选择知题数据目录</Button>
        <p className="field-hint">在知题的「设置 → 本地数据」里可以找到这个目录。</p>
        <details className="mt">
          <summary>JSON 和 CSV 文件格式</summary>
          <p className="field-hint">使用 UTF-8 编码，每份最多 2 MiB。JSON 支持题目数组或含 questions 数组的对象。</p>
          <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{JSON.stringify([
            { stem: "求 $x^2=9$ 的实数解。", type: "short", answer: "$x=3$ 或 $x=-3$", knowledgePoints: ["平方根"] },
          ], null, 2)}</pre>
          <p className="field-hint">CSV 支持题干、答案、解析、题型、学科、年级、知识点、选项和来源。选项用竖线分隔，知识点用顿号分隔。</p>
        </details>
      </> : <>
        {paper ? <div className="form-grid">
          <Field label="知题试卷" className="full">
            <select value={paperKey} onChange={e => { clearResult(); setPaperKey(e.target.value); setBatch(0); }} disabled={op.busy}>
              {catalog.papers.map(p => <option key={p.key} value={p.key}>{[p.title, p.subject, p.grade, p.questions.length + " 题"].filter(Boolean).join(" · ")}</option>)}
            </select>
          </Field>
          {batches > 1 && <Field label="本次校对范围">
            <select value={batch} disabled={op.busy} onChange={e => { clearResult(); setBatch(Number(e.target.value)); }}>
              {Array.from({ length: batches }, (_, i) => <option key={i} value={i}>第 {i * batchSize + 1}–{Math.min((i + 1) * batchSize, paper.questions.length)} 题</option>)}
            </select>
          </Field>}
        </div> : <p>这个目录中没有可导入的题目。</p>}
        <div className="button-group mt">
          <Button small disabled={op.busy} onClick={() => void directory()}>更换目录</Button>
          <Button small disabled={op.busy} onClick={() => { clearResult(); setCatalog(undefined); }}>返回文件导入</Button>
        </div>
        {notice && <p className="field-hint mt" role="status">{notice}</p>}
        {(catalog.issues.length > 0 || issues.length > 0) && <details className="mt" open={catalog.issues.length + issues.length <= 4}>
          <summary>有 {catalog.issues.length + issues.length} 条记录未能读取</summary>
          <ul>{[...catalog.issues, ...issues].map((issue, i) => <li key={i}>{issue}</li>)}</ul>
        </details>}
      </>}
      <InlineError error={op.error} />
    </Dialog>
  );
}
