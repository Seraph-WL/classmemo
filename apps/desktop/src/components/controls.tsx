import { useEffect, useRef, useState } from "react";
import {
  FileAudio,
  FileImage,
  FileText,
  Info,
  LoaderCircle,
  Paperclip,
  Square,
  Volume2,
  X,
} from "lucide-react";
import katex from "katex";
import type {
  Attachment,
  Capability,
  Entity,
  StudentData,
  Task,
} from "@classmemo/shared";
import { bridge, capabilityLabels, displayDate, request } from "../api";
import { useApp } from "../app-context";
import { useDebounced, useEntities, useOperation, useResource } from "../hooks";
import {
  Badge,
  Button,
  Dialog,
  EmptyState,
  Field,
  IconButton,
  InlineError,
  Loading,
  SearchField,
} from "./ui";

export function ClassSelect({
  value,
  onChange,
  label = "关联班级",
  allowAll = true,
}: {
  value: string;
  onChange: (value: string) => void;
  label?: string;
  allowAll?: boolean;
}) {
  const { classes } = useApp();
  return (
    <Field label={label}>
      <select
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {allowAll && <option value="">不限定班级</option>}
        {classes.map((item) => (
          <option key={item.id} value={item.id}>
            {item.data.name}
          </option>
        ))}
      </select>
    </Field>
  );
}
export function ProviderSelect({
  capability,
  value,
  onChange,
  label,
}: {
  capability: Capability;
  value: string;
  onChange: (value: string) => void;
  label?: string;
}) {
  const { providers } = useApp();
  const available = providers.filter(
    (item) => item.enabled && item.capabilities.includes(capability),
  );
  return (
    <Field
      label={label || `${capabilityLabels[capability]}服务`}
      hint={
        available.length
          ? undefined
          : "尚未配置此能力；可先保存内容，在设置中添加服务。"
      }
    >
      <select
        aria-label={label || `${capabilityLabels[capability]}服务`}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">使用默认服务</option>
        {available.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name} · {item.location === "local" ? "本地" : "云端"}
          </option>
        ))}
      </select>
    </Field>
  );
}
export function StudentSelect({
  value,
  onChange,
  classId,
  label = "关联学生",
  required = false,
}: {
  value: string;
  onChange: (value: string) => void;
  classId?: string;
  label?: string;
  required?: boolean;
}) {
  const [query, setQuery] = useState("");
  const search = useDebounced(query);
  const { data, loading } = useEntities<StudentData>("student", {
    classId: classId || undefined,
    query: search || undefined,
    limit: 30,
  });
  const selected = useResource<Entity<StudentData> | null>(
    `student-select:${value}`,
    () =>
      value ? request("entity.get", { id: value }) : Promise.resolve(null),
  );
  const options = data?.items || [];
  const hasSelected = options.some((item) => item.id === value);
  return (
    <div className="field">
      <span className="field-label">{label}</span>
      <div className="row gap-sm">
        <input
          type="search"
          aria-label={`搜索${label}`}
          placeholder="输入姓名或学号筛选"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <select
          required={required}
          aria-label={label}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        >
          <option value="">{loading ? "读取学生…" : "待确认 / 不关联"}</option>
          {!hasSelected && selected.data && (
            <option value={selected.data.id}>{selected.data.data.name}</option>
          )}
          {options.map((item) => (
            <option key={item.id} value={item.id}>
              {item.data.name}
              {item.data.number ? ` · ${item.data.number}` : ""}
            </option>
          ))}
        </select>
      </div>
      {data && data.total > 30 && (
        <span className="field-hint">显示前 30 项，输入姓名可精确查找。</span>
      )}
    </div>
  );
}

export function TagInput({
  value = [],
  onChange,
  placeholder,
  label,
}: {
  value?: string[];
  onChange: (value: string[]) => void;
  placeholder?: string;
  label?: string;
}) {
  const serialized = value.join("、");
  const lastEmitted = useRef(serialized);
  const [text, setText] = useState(serialized);
  useEffect(() => {
    if (serialized !== lastEmitted.current) {
      setText(serialized);
      lastEmitted.current = serialized;
    }
  }, [serialized]);
  return (
    <input
      aria-label={label}
      value={text}
      placeholder={placeholder}
      onChange={(event) => {
        const raw = event.target.value;
        setText(raw);
        const parsed = raw
          .split(/[，,、\n]/)
          .map((item) => item.trim())
          .filter(Boolean);
        lastEmitted.current = parsed.join("、");
        onChange(parsed);
      }}
    />
  );
}

export function MathText({
  text,
  className = "",
}: {
  text: string;
  className?: string;
}) {
  const segments: { text: string; math?: boolean; display?: boolean }[] = [];
  const pattern =
    /(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|(?<!\\)\$[^\n$]+?\$)/g;
  let cursor = 0;
  let match;
  while ((match = pattern.exec(text))) {
    if (match.index > cursor)
      segments.push({ text: text.slice(cursor, match.index) });
    const token = match[0];
    const display = token.startsWith("$$") || token.startsWith("\\[");
    const trim = token.startsWith("$") && !display ? 1 : 2;
    segments.push({ text: token.slice(trim, -trim), math: true, display });
    cursor = match.index + token.length;
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor) });
  return (
    <div className={`math-text ${className}`}>
      {segments.map((part, index) =>
        part.math ? (
          <span
            key={index}
            dangerouslySetInnerHTML={{
              __html: katex.renderToString(part.text, {
                throwOnError: false,
                trust: false,
                strict: "ignore",
                displayMode: part.display,
                maxExpand: 1000,
              }),
            }}
          />
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </div>
  );
}

export function AttachmentView({ id }: { id: string }) {
  const { data, error, loading } = useResource<Attachment[]>(
    `attachment:${id}`,
    () => request("attachments.list", { ids: [id] }),
  );
  if (loading && !data) return <Loading label="正在读取原始附件…" />;
  if (error) return <InlineError error={error} />;
  const attachment = data?.[0];
  if (!attachment)
    return (
      <div className="info-box warning">
        <Info />
        原始附件不在此设备，请同步附件后重试。
      </div>
    );
  const isAudio =
    attachment.mimeType.startsWith("audio/") ||
    /\.(mp3|wav|m4a|ogg|flac|aac|webm)$/i.test(attachment.name);
  const isImage = attachment.mimeType.startsWith("image/");
  return (
    <div className="mt-sm">
      <div className="row subtle tiny">
        {isAudio ? (
          <FileAudio size={14} />
        ) : isImage ? (
          <FileImage size={14} />
        ) : (
          <Paperclip size={14} />
        )}
        <span>{attachment.name}</span>
        <span className="file-size">
          {(attachment.size / 1024 / 1024).toFixed(2)} MB
        </span>
      </div>
      {isAudio ? (
        <audio
          className="audio-player"
          controls
          preload="metadata"
          src={bridge().attachmentUrl(id)}
        />
      ) : isImage ? (
        <img
          className="attachment-preview mt-sm"
          src={bridge().attachmentUrl(id)}
          alt={attachment.name}
        />
      ) : attachment.mimeType === "application/pdf" ? (
        <iframe
          title={`原始文档：${attachment.name}`}
          src={bridge().attachmentUrl(id)}
          style={{
            width: "100%",
            height: 340,
            border: "1px solid var(--line)",
            borderRadius: 8,
            marginTop: 10,
          }}
        />
      ) : (
        <p className="field-hint">
          原始文档已保存在本地附件中，识别结果可在下方校对。
        </p>
      )}
    </div>
  );
}

const taskNames: Record<string, string> = {
  asr: "语音转写",
  transcription: "语音转写",
  "audio.import": "导入音频",
  audio_import: "导入音频",
  tts: "生成语音",
  model_install: "下载本地模型",
  "models.install": "下载本地模型",
  organize: "整理记录",
  ocr: "识别题目",
};
const taskStatuses = {
  queued: "等待处理",
  running: "正在处理",
  completed: "已完成",
  failed: "未完成",
  cancelled: "已取消",
};
export function TaskCard({ task }: { task: Task }) {
  const { refresh, navigate } = useApp();
  const op = useOperation();
  const progress = Math.min(
    100,
    Math.max(0, task.progress <= 1 ? task.progress * 100 : task.progress),
  );
  const recordId =
    typeof task.result === "object" && task.result && "recordId" in task.result
      ? String(task.result.recordId)
      : "";
  return (
    <div className="task-card">
      <div className="row">
        <div className="grow">
          <div className="row-title">{taskNames[task.kind] || task.kind}</div>
          <div className="row-subtitle">
            {task.message || taskStatuses[task.status]} ·{" "}
            {displayDate(task.updatedAt, true)}
          </div>
        </div>
        <Badge
          tone={
            task.status === "failed"
              ? "red"
              : task.status === "completed"
                ? "green"
                : "blue"
          }
        >
          {taskStatuses[task.status]}
        </Badge>
        {["queued", "running"].includes(task.status) && (
          <IconButton
            icon={X}
            label="取消任务"
            disabled={op.busy}
            onClick={() => {
              void op
                .run(
                  () => request("tasks.cancel", { id: task.id }),
                  "已取消任务",
                )
                .then(refresh);
            }}
          />
        )}
        {recordId && (
          <Button
            small
            onClick={() => void navigate({ page: "records", id: recordId })}
          >
            查看记录
          </Button>
        )}
      </div>
      {["queued", "running"].includes(task.status) && (
        <div
          className="task-progress"
          aria-label={`进度 ${Math.round(progress)}%`}
        >
          <span style={{ width: `${progress}%` }} />
        </div>
      )}
      {task.error && <p className="field-hint text-error">{task.error}</p>}
      <InlineError error={op.error} />
    </div>
  );
}
export function TaskDialog({ onClose }: { onClose: () => void }) {
  const { tasks } = useApp();
  return (
    <Dialog
      title="处理任务"
      subtitle="任务在后台继续，关闭此面板不会中断处理。"
      onClose={onClose}
    >
      {tasks.length ? (
        tasks.map((task) => <TaskCard key={task.id} task={task} />)
      ) : (
        <EmptyState
          icon={LoaderCircle}
          title="当前没有处理任务"
          description="录音转写、模型下载等任务会显示在这里。"
        />
      )}
    </Dialog>
  );
}

export function SpeakButton({
  text,
  providerId,
}: {
  text: string;
  providerId?: string;
}) {
  const app = useApp();
  const op = useOperation();
  const [playing, setPlaying] = useState(false);
  const [taskId, setTaskId] = useState("");
  const [attachmentId, setAttachmentId] = useState("");
  const [playbackError, setPlaybackError] = useState("");
  const player = useRef<HTMLAudioElement>(null);
  const task = app.tasks.find((item) => item.id === taskId);
  const waiting =
    !!taskId &&
    (!task || task.status === "queued" || task.status === "running");
  useEffect(() => {
    if (!task) return;
    if (task.status === "completed") {
      const result = task.result as
        | { attachmentId?: string; playing?: boolean }
        | undefined;
      if (result?.attachmentId) setAttachmentId(result.attachmentId);
      else if (result?.playing) setPlaying(true);
      else setPlaybackError("服务没有返回可播放的音频，请检查语音服务。");
      setTaskId("");
    }
    if (task.status === "failed" || task.status === "cancelled") {
      setTaskId("");
      if (task.status === "failed")
        setPlaybackError(task.error || "语音生成未完成。");
    }
  }, [task]);
  useEffect(() => {
    if (!attachmentId || !player.current) return;
    const audio = player.current;
    void audio
      .play()
      .then(() => setPlaying(true))
      .catch(() => setPlaybackError("语音已生成，请点击播放器开始播放。"));
    return () => {
      audio.pause();
    };
  }, [attachmentId]);
  const speak = async () => {
    if (playing || waiting) {
      player.current?.pause();
      setPlaying(false);
      if (taskId) await op.run(() => request("tasks.cancel", { id: taskId }));
      await op.run(() => request("tts.stop"));
      setTaskId("");
      return;
    }
    if (attachmentId && player.current) {
      const result = await op.run(async () => {
        player.current!.currentTime = 0;
        await player.current!.play();
        return true;
      });
      if (result) setPlaying(true);
      return;
    }
    setPlaybackError("");
    const result = await op.run(() =>
      request<{ attachmentId?: string; taskId?: string; playing?: boolean }>(
        "tts.speak",
        { text, ...(providerId ? { providerId } : {}) },
      ),
    );
    if (result?.attachmentId) setAttachmentId(result.attachmentId);
    else if (result?.taskId) {
      setTaskId(result.taskId);
      app.refresh();
    } else if (result?.playing) setPlaying(true);
  };
  return (
    <div>
      <Button
        small
        icon={playing || waiting ? Square : Volume2}
        busy={op.busy}
        onClick={() => void speak()}
      >
        {waiting ? "取消语音生成" : playing ? "停止朗读" : "朗读"}
      </Button>
      {waiting && <span className="field-hint">语音正在后台生成…</span>}
      {attachmentId && (
        <audio
          ref={player}
          className="audio-player"
          controls
          src={bridge().attachmentUrl(attachmentId)}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
          onError={() =>
            setPlaybackError("无法读取生成的语音附件，请重试或检查任务详情。")
          }
        />
      )}
      <InlineError error={op.error || playbackError} />
    </div>
  );
}

export function EntitySearchDialog({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState("");
  const search = useDebounced(query);
  const { data, loading, error } = useResource<{
    items: Entity[];
    total: number;
  }>(`global-search:${search}`, () =>
    search.trim()
      ? request("entity.list", { query: search, limit: 30 })
      : Promise.resolve({ items: [], total: 0 }),
  );
  const { navigate } = useApp();
  const pages: Record<
    string,
    | "students"
    | "records"
    | "questions"
    | "papers"
    | "lessons"
    | "assessments"
    | "todos"
  > = {
    class: "students",
    student: "students",
    record: "records",
    event: "students",
    question: "questions",
    paper: "papers",
    lesson: "lessons",
    assessment: "assessments",
    score: "assessments",
    todo: "todos",
  };
  return (
    <Dialog
      title="搜索工作空间"
      subtitle="查找班级、学生、记录、习题或待办"
      onClose={onClose}
    >
      <SearchField
        value={query}
        onChange={setQuery}
        placeholder="输入关键词…"
        label="搜索工作空间"
      />
      <InlineError error={error} />
      {loading && search ? (
        <Loading />
      ) : (
        <div className="search-results">
          {data?.items.map((item) => (
            <button
              className="search-result"
              key={item.id}
              onClick={() => {
                onClose();
                void navigate({
                  page: pages[item.kind] || "records",
                  id: item.kind === "class" ? undefined
                    : item.kind === "event" ? String(item.data.studentId || "")
                    : item.kind === "score" ? String(item.data.assessmentId || "")
                    : item.id,
                  classId: item.kind === "class" ? item.id : undefined,
                });
              }}
            >
              <FileText size={17} color="var(--muted)" />
              <div className="grow">
                <div className="row-title">
                  {String(
                    item.data.name ||
                      item.data.title ||
                      item.data.stem ||
                      item.data.content ||
                      item.data.summary ||
                      item.data.text ||
                      "未命名",
                  ).slice(0, 65)}
                </div>
                <div className="row-subtitle">
                  {displayDate(item.updatedAt, true)}
                </div>
              </div>
            </button>
          ))}
          {search && !data?.items.length && (
            <EmptyState
              icon={FileText}
              compact
              title="没有找到相关内容"
              description="试试学生姓名、记录中的关键词或题目知识点。"
            />
          )}
          {!search && (
            <p className="field-hint mt">
              最多展示 30 条结果，可增加关键词缩小范围。
            </p>
          )}
        </div>
      )}
    </Dialog>
  );
}
