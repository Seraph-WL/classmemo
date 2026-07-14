// 「手动记一条」弹窗:AI/ASR 不可用或不想用时,老师能绕开
// 文字/语音→LLM→确认页,直接给学生记一条学情事件——两个入口共用同一个
// 弹窗:StudentProfile.tsx 档案页的「+ 手动记一条」按钮,和
// StudentContextMenu.tsx 右键菜单的「手动记一条」菜单项(对应后端
// `cmd.addEvent`)。
//
// 字段沿用既有确认页/编辑弹窗的既定视觉语言而非另起一套:严重度/标签的
// label、chip 配色照抄 ConfirmCards.tsx 的 `SEV_LABEL`/`SEV_CYCLE`(此文件
// 按老规矩本地各自一份,不抽公共模块——这是本仓库既有约定,parser.rs 里
// 受控词表也只在需要处各自内嵌);标签词表(11 项)照抄 parser.rs system
// prompt 里的受控词表原文,保持前后端「能选的标签」口径一致。
//
// 结构上比 AddTodoDialog/EventEditModal 复杂(两组三态分段控件 + 多选标签 +
// 可展开的待办子表单),内联 `style` 对象会很臃肿,改用组件自带的
// `<style>{CSS}</style>` 块(同 DatePicker.tsx 的写法)+ `mem-manual-*` 前缀
// 类名,变量仍然全部来自 theme.css,不新增 main.css 规则(main.css 本轮不碰)。
import { useEffect, useState } from "react";
import { cmd, type ManualEventArgs } from "../lib/ipc";
import { toast } from "./Toast";
import DatePicker from "./DatePicker";

const SEV_LABEL: Record<string, string> = { low: "低", mid: "中", high: "高" };
const SEV_ORDER = ["low", "mid", "high"];

const SENT_LABEL: Record<string, string> = { positive: "正向", negative: "负面", neutral: "中性" };
const SENT_ORDER = ["positive", "negative", "neutral"];

// 照抄 parser.rs system prompt 里的受控标签词表(该文件唯一出处),前端选项
// 与后端解析走同一套,不会出现「手动记的标签」和「AI 解析出的标签」两套口径。
const TAGS = [
  "作业", "课堂参与", "专注度", "知识掌握", "学习态度",
  "情绪状态", "纪律", "同伴关系", "家长沟通", "出勤", "其他",
];

/** 本地时区今天的 `YYYY-MM-DD`(同 DatePicker.tsx 的 `formatLocalDate` 思路
 * ——只用本地 getter,不经 UTC 往返,保证任何系统时区下都是"今天")。 */
function todayStr(): string {
  const d = new Date();
  const y = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${mo}-${day}`;
}

export type ManualEventModalProps = {
  studentId: number;
  studentName?: string;
  onDone: () => void;
  onClose: () => void;
};

export default function ManualEventModal({ studentId, studentName, onDone, onClose }: ManualEventModalProps) {
  const [summary, setSummary] = useState("");
  const [severity, setSeverity] = useState("mid");
  const [sentiment, setSentiment] = useState("neutral");
  const [tags, setTags] = useState<string[]>([]);
  const [occurredAt, setOccurredAt] = useState<string | null>(todayStr());
  const [showTodo, setShowTodo] = useState(false);
  const [todoContent, setTodoContent] = useState("");
  const [todoDueAt, setTodoDueAt] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const toggleTag = (t: string) => {
    setTags((prev) => (prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t]));
  };

  const disabled = summary.trim().length === 0 || !occurredAt || busy;

  const submit = async () => {
    if (disabled) return;
    setBusy(true);
    const args: ManualEventArgs = {
      student_id: studentId,
      summary: summary.trim(),
      severity,
      sentiment,
      tags,
      occurred_at: occurredAt!,
      todo: showTodo && todoContent.trim() ? { content: todoContent.trim(), due_at: todoDueAt } : null,
    };
    try {
      await cmd.addEvent(args);
      onDone();
      onClose();
    } catch (e) {
      toast(`失败:${e}`, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mem-manual-mask" onClick={onClose}>
      <div className="mem-manual-card" onClick={(e) => e.stopPropagation()}>
        <h3 className="mem-manual-title">{studentName ? `给 ${studentName} 手动记一条` : "手动记一条"}</h3>

        <div className="mem-manual-field">
          <span className="mem-manual-label">摘要</span>
          <textarea
            className="mem-manual-textarea"
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            placeholder="这次要记的事…"
            rows={3}
            autoFocus
          />
        </div>

        <div className="mem-manual-field">
          <span className="mem-manual-label">严重度</span>
          <div className="mem-manual-segment">
            {SEV_ORDER.map((s) => (
              <button
                key={s}
                type="button"
                className={`mem-manual-seg-btn sev-${s}${severity === s ? " active" : ""}`}
                onClick={() => setSeverity(s)}
              >
                {SEV_LABEL[s]}
              </button>
            ))}
          </div>
        </div>

        <div className="mem-manual-field">
          <span className="mem-manual-label">情感</span>
          <div className="mem-manual-segment">
            {SENT_ORDER.map((s) => (
              <button
                key={s}
                type="button"
                className={`mem-manual-seg-btn sent-${s}${sentiment === s ? " active" : ""}`}
                onClick={() => setSentiment(s)}
              >
                {SENT_LABEL[s]}
              </button>
            ))}
          </div>
        </div>

        <div className="mem-manual-field">
          <span className="mem-manual-label">标签</span>
          <div className="mem-manual-tags">
            {TAGS.map((t) => (
              <button
                key={t}
                type="button"
                className={`mem-manual-tag-chip${tags.includes(t) ? " active" : ""}`}
                onClick={() => toggleTag(t)}
              >
                {t}
              </button>
            ))}
          </div>
        </div>

        <div className="mem-manual-field">
          <span className="mem-manual-label">发生日期</span>
          <DatePicker value={occurredAt} onChange={setOccurredAt} placeholder="发生日期" />
        </div>

        {showTodo ? (
          <div className="mem-manual-todo">
            <div className="mem-manual-todo-head">
              <span className="mem-manual-label">待办</span>
              <button type="button" className="mem-manual-link" onClick={() => { setShowTodo(false); setTodoContent(""); setTodoDueAt(null); }}>
                移除
              </button>
            </div>
            <input
              className="mem-manual-input"
              value={todoContent}
              onChange={(e) => setTodoContent(e.target.value)}
              placeholder="待办内容"
            />
            <div className="mem-manual-todo-due">
              <span className="mem-manual-label">截止</span>
              <DatePicker value={todoDueAt} onChange={setTodoDueAt} placeholder="可不选" withTime />
            </div>
          </div>
        ) : (
          <button type="button" className="mem-manual-link mem-manual-add-todo" onClick={() => setShowTodo(true)}>
            + 加待办
          </button>
        )}

        <div className="mem-manual-foot">
          <button
            type="button"
            className="mem-manual-btn-primary"
            disabled={disabled}
            onClick={submit}
          >
            {busy ? "保存中…" : "保存"}
          </button>
          <button type="button" className="mem-manual-btn-quiet" onClick={onClose}>
            取消
          </button>
        </div>
      </div>
      <style>{CSS}</style>
    </div>
  );
}

// 数值基本对齐 InputModal.tsx/EventEditModal.tsx 的 mask+card 尺寸(width 420,
// borderRadius 14,padding "20px 22px"),严重度/情感分段控件与标签多选 chip
// 是本组件新增的两套控件,配色取自 theme.css 里既有的语义变量
// (--amber*/--red*/--green* 对应中/高/负面,--teal* 对应正向/已选中态)。
const CSS = `
.mem-manual-mask {
  position: fixed;
  inset: 0;
  background: rgba(20, 27, 24, 0.35);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 60;
}
.mem-manual-card {
  box-sizing: border-box;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 14px;
  padding: 20px 22px;
  width: 420px;
  max-width: calc(100% - 32px);
  max-height: calc(100% - 64px);
  overflow-y: auto;
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.22);
  font-family: var(--sans);
}
.mem-manual-title {
  font-family: var(--serif);
  font-size: 16px;
  font-weight: 700;
  color: var(--ink);
  margin: 0 0 14px;
}
.mem-manual-field {
  margin-bottom: 14px;
}
.mem-manual-label {
  display: block;
  font-size: 12px;
  color: var(--ink-2);
  margin-bottom: 6px;
}
.mem-manual-textarea,
.mem-manual-input {
  box-sizing: border-box;
  width: 100%;
  background: var(--surface-2);
  border: 1px solid var(--line);
  border-radius: 10px;
  padding: 10px 12px;
  font-family: var(--sans);
  font-size: 13px;
  color: var(--ink);
  outline: none;
}
.mem-manual-textarea {
  resize: vertical;
}
.mem-manual-textarea:focus,
.mem-manual-input:focus {
  border-color: var(--teal);
  box-shadow: 0 0 0 3px var(--teal-soft);
}
.mem-manual-segment {
  display: flex;
  gap: 6px;
}
.mem-manual-seg-btn {
  flex: 1;
  border: 1px solid var(--line);
  background: var(--surface-2);
  color: var(--ink-2);
  border-radius: 9px;
  padding: 7px 10px;
  font-family: var(--sans);
  font-size: 12.5px;
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s, color 0.15s;
}
.mem-manual-seg-btn:hover {
  border-color: var(--teal);
}
.mem-manual-seg-btn.sev-low.active {
  background: var(--green-soft);
  border-color: var(--green);
  color: var(--green);
  font-weight: 600;
}
.mem-manual-seg-btn.sev-mid.active {
  background: var(--amber-soft);
  border-color: var(--amber);
  color: var(--amber);
  font-weight: 600;
}
.mem-manual-seg-btn.sev-high.active {
  background: var(--red-soft);
  border-color: var(--red);
  color: var(--red);
  font-weight: 600;
}
.mem-manual-seg-btn.sent-positive.active {
  background: var(--green-soft);
  border-color: var(--green);
  color: var(--green);
  font-weight: 600;
}
.mem-manual-seg-btn.sent-negative.active {
  background: var(--red-soft);
  border-color: var(--red);
  color: var(--red);
  font-weight: 600;
}
.mem-manual-seg-btn.sent-neutral.active {
  background: var(--teal-ghost);
  border-color: var(--teal);
  color: var(--teal-deep);
  font-weight: 600;
}
.mem-manual-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.mem-manual-tag-chip {
  border: 1px solid var(--line);
  background: var(--surface-2);
  color: var(--ink-2);
  border-radius: 999px;
  padding: 5px 11px;
  font-family: var(--sans);
  font-size: 12px;
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s, color 0.15s;
}
.mem-manual-tag-chip:hover {
  border-color: var(--teal);
}
.mem-manual-tag-chip.active {
  background: var(--teal-ghost);
  border-color: var(--teal);
  color: var(--teal-deep);
  font-weight: 600;
}
.mem-manual-link {
  border: none;
  background: transparent;
  color: var(--teal);
  font-family: var(--sans);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  padding: 2px 0;
}
.mem-manual-link:hover {
  text-decoration: underline;
}
.mem-manual-add-todo {
  margin-bottom: 4px;
}
.mem-manual-todo {
  border-top: 1px solid var(--line-2);
  padding-top: 12px;
  margin-bottom: 14px;
}
.mem-manual-todo-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
}
.mem-manual-todo-head .mem-manual-label {
  margin-bottom: 0;
}
.mem-manual-todo .mem-manual-input {
  margin-bottom: 8px;
}
.mem-manual-todo-due {
  display: flex;
  align-items: center;
  gap: 8px;
}
.mem-manual-todo-due .mem-manual-label {
  margin-bottom: 0;
  white-space: nowrap;
}
.mem-manual-foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 16px;
}
.mem-manual-btn-primary {
  border: none;
  border-radius: 9px;
  padding: 8px 16px;
  font-family: var(--sans);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  background: var(--teal);
  color: #fff;
}
.mem-manual-btn-primary:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.mem-manual-btn-quiet {
  border: 1px solid var(--line);
  border-radius: 9px;
  padding: 8px 16px;
  font-family: var(--sans);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  background: transparent;
  color: var(--ink-2);
}
`;
