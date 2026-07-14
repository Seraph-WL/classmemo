// 「加待办」小弹窗(右键菜单 → 给某学生临时加一条待办,不挂靠任何
// 事件,对应后端 `cmd.addTodo`)。样式/交互直接照抄 InputModal.tsx 的
// mask+card 写法(内联 style + theme.css 变量,同一套弹层语言),只是把单个
// 文本 input 换成「内容 input + 可空的 DatePicker 截止日」两个字段——不复用
// InputModal 本身,因为它的 API(单值 `onSubmit(value: string)`)表达不了
// 两个字段。
import { useEffect, useRef, useState } from "react";
import { isBlankInput } from "../lib/inputValidation";
import DatePicker from "./DatePicker";

export type AddTodoDialogProps = {
  /** 展示在标题里,如「给 张浩 加待办」。 */
  studentName: string;
  onSubmit: (content: string, dueAt: string | null) => void;
  onClose: () => void;
};

export default function AddTodoDialog({ studentName, onSubmit, onClose }: AddTodoDialogProps) {
  const [content, setContent] = useState("");
  const [dueAt, setDueAt] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => { inputRef.current?.focus(); }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const disabled = isBlankInput(content);
  const submit = () => {
    if (disabled) return;
    onSubmit(content.trim(), dueAt);
  };

  return (
    <div style={styles.mask} onClick={onClose}>
      <div style={styles.card} onClick={(e) => e.stopPropagation()}>
        <h3 style={styles.title}>给 {studentName} 加待办</h3>
        <input
          ref={inputRef}
          type="text"
          style={styles.input}
          value={content}
          placeholder="待办内容"
          onChange={(e) => setContent(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") submit(); }}
        />
        <div style={styles.dateRow}>
          <span style={styles.dateLabel}>截止日</span>
          <DatePicker value={dueAt} onChange={setDueAt} placeholder="可不选" withTime />
        </div>
        <div style={styles.foot}>
          <button
            type="button"
            style={disabled ? { ...styles.btnPrimary, ...styles.btnDisabled } : styles.btnPrimary}
            disabled={disabled}
            onClick={submit}
          >
            添加
          </button>
          <button type="button" style={styles.btnQuiet} onClick={onClose}>
            取消
          </button>
        </div>
      </div>
    </div>
  );
}

// 数值逐项对齐 InputModal.tsx 的 `styles`(mask/card/title/input/foot/
// btnPrimary/btnDisabled/btnQuiet),额外补一组 dateRow/dateLabel 摆放
// DatePicker。
const styles: Record<string, React.CSSProperties> = {
  mask: {
    position: "fixed",
    inset: 0,
    background: "rgba(20, 27, 24, 0.35)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 60,
  },
  card: {
    boxSizing: "border-box",
    background: "var(--surface)",
    border: "1px solid var(--line)",
    borderRadius: 14,
    padding: "20px 22px",
    width: 380,
    maxWidth: "calc(100% - 32px)",
    boxShadow: "0 12px 40px rgba(0, 0, 0, 0.22)",
    fontFamily: "var(--sans)",
  },
  title: {
    fontFamily: "var(--serif)",
    fontSize: 16,
    fontWeight: 700,
    color: "var(--ink)",
    marginBottom: 10,
  },
  input: {
    boxSizing: "border-box",
    width: "100%",
    background: "var(--surface-2)",
    border: "1px solid var(--line)",
    borderRadius: 10,
    padding: "10px 12px",
    fontFamily: "var(--sans)",
    fontSize: 13,
    color: "var(--ink)",
    outline: "none",
  },
  dateRow: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    marginTop: 10,
  },
  dateLabel: {
    fontSize: 12,
    color: "var(--ink-2)",
  },
  foot: {
    display: "flex",
    justifyContent: "flex-end",
    gap: 8,
    marginTop: 16,
  },
  btnPrimary: {
    border: "none",
    borderRadius: 9,
    padding: "8px 16px",
    fontFamily: "var(--sans)",
    fontSize: 13,
    fontWeight: 500,
    cursor: "pointer",
    background: "var(--teal)",
    color: "#fff",
  },
  btnDisabled: {
    opacity: 0.55,
    cursor: "not-allowed",
  },
  btnQuiet: {
    border: "1px solid var(--line)",
    borderRadius: 9,
    padding: "8px 16px",
    fontFamily: "var(--sans)",
    fontSize: 13,
    fontWeight: 500,
    cursor: "pointer",
    background: "transparent",
    color: "var(--ink-2)",
  },
};
