import { useRef, useState, type PointerEvent } from "react";
import { ArrowDown, ArrowUp, Check, Trash2 } from "lucide-react";
import type { Attachment, QuestionData } from "@classmemo/shared";
import { bridge, request } from "../api";
import { Button, Dialog, Field, IconButton, InlineError, Loading, Pagination } from "../components/ui";
import { useGuardedClose, useOperation, useResource } from "../hooks";
import { cropPdfImage } from "./crop-image";

type Part = "question" | "answer";
type Point = { x: number; y: number };
type Rect = { left: number; right: number; top: number; bottom: number };
type Clip = { key: string; part: Part; file: Attachment; page: number; image: string; rect: Rect };
export type CropLocation = { id: string; page: number };
const wholePage = { left: 0, top: 0, right: 1000, bottom: 1000 };

export function isCropSource(file: Attachment) {
  return file.mimeType === "application/pdf" || /^image\/(png|jpeg|webp|bmp|gif)$/.test(file.mimeType);
}
function rectangle(a: Point, b: Point): Rect {
  return { left: Math.min(a.x, b.x), top: Math.min(a.y, b.y), right: Math.max(a.x, b.x), bottom: Math.max(a.y, b.y) };
}
function pointer(e: PointerEvent<HTMLDivElement>): Point {
  const box = e.currentTarget.getBoundingClientRect();
  const normalize = (n: number) => Math.round(Math.max(0, Math.min(1, n)) * 1000);
  return { x: normalize((e.clientX - box.left) / box.width), y: normalize((e.clientY - box.top) / box.height) };
}
function outlines(r: Rect) {
  return { left: r.left / 10 + "%", top: r.top / 10 + "%", width: (r.right-r.left) / 10 + "%", height: (r.bottom-r.top) / 10 + "%" };
}

export function PaperCrop({ files, answerIds, start, number, onClose, onDone }: {
  files: Attachment[]; answerIds: string[]; start: CropLocation; number: number; onClose: () => void;
  onDone: (data: Partial<QuestionData>, next: CropLocation) => void;
}) {
  const [part, setPart] = useState<Part>("question");
  const [questionFile, setQuestionFile] = useState(start.id);
  const [answerFile, setAnswerFile] = useState("");
  const [pages, setPages] = useState<Record<string, number>>({ [start.id]: start.page });
  const [clips, setClips] = useState<Clip[]>([]);
  const [draft, setDraft] = useState<Rect>();
  const [numbers, setNumbers] = useState(wholePage);
  const [expanded, setExpanded] = useState(false);
  const drag = useRef<{ from: Point; pointerId: number } | null>(null);
  const op = useOperation();
  const close = useGuardedClose(clips.length > 0, onClose);
  const storedAnswers = useResource("crop-answers:" + answerIds.join(","), async () =>
    answerIds.length ? (await request<Attachment[]>("attachments.list", { ids: answerIds })).filter(isCropSource) : [],
    { refreshOnWorkspaceChange: false });
  const sources = files.filter(isCropSource);
  const available = part === "question" ? sources : [...new Map([...(storedAnswers.data || []), ...sources].map(f => [f.id, f])).values()];
  const file = part === "question" ? sources.find(f => f.id === questionFile)! : available.find(f => f.id === answerFile) || available[0];
  const page = pages[file.id] || 1;
  const scan = useResource("crop-page:" + file.id + "/" + page, async () => {
    const result = file.mimeType === "application/pdf"
      ? await bridge().previewResourcePage!(file.id, page)
      : { image: await bridge().readAttachmentDataUrl(file.id), page: 1, total: 1 };
    return { ...result, id: file.id };
  }, { refreshOnWorkspaceChange: false });
  const source = scan.data?.id === file.id && scan.data.page === page ? scan.data : undefined;
  const parts = { question: clips.filter(c => c.part === "question"), answer: clips.filter(c => c.part === "answer") };
  function resetSelection() {
    drag.current = null;
    setDraft(undefined);
    setNumbers(wholePage);
  }
  function add(rect: Rect) {
    if (!source || op.busy) return;
    void op.run(async () => {
      if (rect.right - rect.left < 4 || rect.bottom - rect.top < 4) throw Error("选区太小，请从一角拖到对角，圈住完整内容。");
      const same = clips.find(c => c.file.id === file.id && c.page === page && c.rect.top === rect.top && c.rect.bottom === rect.bottom && c.rect.left === rect.left && c.rect.right === rect.right);
      if (same) throw Error("这一块已经截取，可以在已选片段中查看或移除。");
      const image = await cropPdfImage(source.image, rect.top, rect.bottom, rect.left, rect.right);
      setClips(previous => [...previous, { key: crypto.randomUUID(), part, file, page, rect, image }]);
    });
  }
  function move(c: Clip, delta: number) {
    const neighbor = parts[c.part][parts[c.part].indexOf(c) + delta];
    if (!neighbor) return;
    const next = [...clips], a = clips.indexOf(c), b = clips.indexOf(neighbor);
    [next[a], next[b]] = [next[b], next[a]];
    setClips(next);
  }
  function finish() {
    if (!parts.question.length) return;
    void op.run(async () => {
      const originals = [...new Set(clips.map(c => c.file.id))];
      const figures: Record<Part, string[]> = { question: [], answer: [] };
      for (const clip of clips) {
        const image = await bridge().importImage(clip.image, (clip.part === "answer" ? "答案" : "题图") + "-" + clip.page + "-" + (figures[clip.part].length + 1) + ".jpg");
        figures[clip.part].push(image.id);
      }
      if (figures.answer.some(id => figures.question.includes(id))) throw Error("两处截到了相同的图片，请核对题图与答案图。");
      const first = parts.question[0];
      const name = first.file.name.replace(/\.[^.]+$/, "");
      const sourceLabel = [...new Set(parts.question.map(c => c.file.name + (c.file.mimeType === "application/pdf" ? " 第 " + c.page + " 页" : "")))].join("、");
      onDone({
        stem: name + " · 截题 " + number, source: sourceLabel,
        answer: figures.answer.length ? "见参考答案图" : "",
        figureAttachmentIds: figures.question, answerFigureAttachmentIds: figures.answer,
        attachmentIds: [...new Set([...originals, ...figures.question, ...figures.answer])],
      }, { id: questionFile, page: pages[questionFile] || 1 });
    });
  }
  return <Dialog wide title="从原页截题" subtitle="拖框截取题目。跨页时翻到下一页继续圈选，片段会归入同一道题。"
    busy={op.busy} onClose={() => void close()} footer={<>
      <span className="footer-note" role="status">题图片段 {parts.question.length} · 答案片段 {parts.answer.length}</span>
      <Button disabled={op.busy} onClick={() => void close()}>返回</Button>
      <Button tone="primary" busy={op.busy} disabled={!parts.question.length} icon={Check} onClick={finish}>校对这道题</Button>
    </>}>
    <div className="paper-crop-toolbar">
      <div className="button-group" role="group" aria-label="截取内容">
        {(["question", "answer"] as const).map(mode => <Button key={mode} small disabled={op.busy} aria-pressed={part === mode} tone={part === mode ? "primary" : "default"}
          onClick={() => { resetSelection(); setPart(mode); }}>{mode === "question" ? "截题图" : "截参考答案"}</Button>)}
      </div>
      {available.length > 1 ? <Field label="原件"><select disabled={op.busy} value={file.id} onChange={e => {
        resetSelection(); (part === "question" ? setQuestionFile : setAnswerFile)(e.target.value);
      }}>{available.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}</select></Field> : <span className="subtle">{file.name}</span>}
    </div>
    <p className="field-hint">{part === "question" ? "这部分会出现在学生卷，请圈全题干、选项和插图。" : "这部分只在查看答案和答案卷中出现。"}</p>
    {file.mimeType === "application/pdf" && <Pagination key={file.id} label="原卷页码" unit="页" pageSize={1} page={page - 1} total={source?.total} onChange={n => {
      resetSelection(); setPages(previous => ({ ...previous, [file.id]: n + 1 }));
    }} />}
    {scan.loading ? <Loading label="正在打开原页…" /> : source && <>
      <div className={'paper-crop-paper' + (expanded ? ' expanded' : '')}>
        <div className="paper-crop-surface" onPointerDown={e => {
          if (op.busy || !e.isPrimary || e.button !== 0) return;
          const from = pointer(e);
          drag.current = { from, pointerId: e.pointerId };
          e.currentTarget.setPointerCapture(e.pointerId);
          setDraft(rectangle(from, from));
        }} onPointerMove={e => {
          if (drag.current?.pointerId === e.pointerId) setDraft(rectangle(drag.current.from, pointer(e)));
        }} onPointerUp={e => {
          if (drag.current?.pointerId !== e.pointerId) return;
          const rect = rectangle(drag.current.from, pointer(e));
          drag.current = null; setDraft(undefined); add(rect);
        }} onLostPointerCapture={() => { drag.current = null; setDraft(undefined); }}>
          <img src={source.image} draggable={false} alt={file.name + " 第 " + page + " 页原图"} />
          {clips.filter(c => c.file.id === file.id && c.page === page).map(c => <span key={c.key} className={'paper-crop-outline ' + c.part} style={outlines(c.rect)} />)}
          {draft && <span className={'paper-crop-outline active ' + part} style={outlines(draft)} />}
        </div>
      </div>
      <div className="button-group mt-sm">
        <Button small onClick={() => setExpanded(e => !e)} aria-pressed={expanded}>{expanded ? "适应整页" : "放大原页"}</Button>
        <Button small disabled={op.busy} onClick={() => add(wholePage)}>截取整页</Button>
      </div>
      <details className="crop-bounds"><summary>精确设置选区</summary>
        <div className="paper-crop-bounds">{([["left","左"],["right","右"],["top","上"],["bottom","下"]] as const).map(([key, label]) =>
          <Field key={key} label={label + "边界（%）"}><input type="number" min={0} max={100} step={0.1} value={numbers[key] / 10}
            onChange={e => setNumbers(prev => ({ ...prev, [key]: Math.round(Math.max(0, Math.min(100, Number(e.target.value))) * 10) }))} /></Field>)}</div>
        <Button small disabled={op.busy} onClick={() => add(numbers)}>截取指定区域</Button>
      </details>
    </>}
    <InlineError error={scan.error} retry={scan.error ? scan.reload : undefined} />
    <InlineError error={storedAnswers.error} retry={storedAnswers.error ? storedAnswers.reload : undefined} />
    {(["question", "answer"] as const).map(mode => parts[mode].length > 0 && <section key={mode} className="crop-list">
      <h3>{mode === "question" ? "题图片段" : "答案片段"}</h3>
      {parts[mode].map((clip, i) => <div className="crop-piece" key={clip.key}>
        <img src={clip.image} alt={(mode === "question" ? "题图" : "答案") + "片段 " + (i + 1)} />
        <div className="crop-piece-caption"><span title={clip.file.name}>{i + 1}. {clip.file.name} · 第 {clip.page} 页</span>
          <div className="button-group">
            {parts[mode].length > 1 && <><IconButton disabled={op.busy || i === 0} label="上移片段" icon={ArrowUp} onClick={() => move(clip, -1)} />
            <IconButton disabled={op.busy || i === parts[mode].length - 1} label="下移片段" icon={ArrowDown} onClick={() => move(clip, 1)} /></>}
            <IconButton disabled={op.busy} label="移除片段" icon={Trash2} onClick={() => setClips(all => all.filter(c => c.key !== clip.key))} />
          </div>
        </div>
      </div>)}
    </section>)}
    <InlineError error={op.error} />
  </Dialog>;
}
