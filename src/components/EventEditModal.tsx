// 「编辑事件」小弹窗(右键菜单 → StudentProfile 时间线每条事件,
// 对应后端 `cmd.updateEvent`)。本轮只开放摘要/严重度/发生日期三个字段——
// 标签(`tags`)只读展示(轮换/多选 UI 留后续),情感(`sentiment`)本轮也不
// 提供入口,提交时原样带回调用点传入的事件值,不会被这个弹窗意外清空或改写。
//
// 严重度用「点击轮换 low→mid→high」的 chip,直接照抄 ConfirmCards.tsx
// `SEV_LABEL`/`SEV_CYCLE` 的那套(视觉与解析确认页的严重度 chip 保持一致,
// 老师不用学两套手势)。发生日期用既有 `DatePicker`——后端事件的 `occurred_at`
// 落库格式就是 `YYYY-MM-DD`(见 pipeline.rs/dashboard.rs 测试用例),与
// DatePicker 的字符串协议天然吃得下,不需要额外转换。
//
// 样式沿用 InputModal.tsx 的 mask+card 写法(内联 style + theme.css 变量)。
import { useEffect, useState } from "react";
import type { Event } from "../lib/ipc";
import DatePicker from "./DatePicker";

const SEV_LABEL: Record<string, string> = { low: "低", mid: "中", high: "高" };
const SEV_CYCLE = ["low", "mid", "high"];

export type EventEditSubmit = {
  summary: string;
  severity: string;
  occurred_at: string;
};

export type EventEditModalProps = {
  event: Event;
  onSubmit: (patch: EventEditSubmit) => void;
  onClose: () => void;
};

export default function EventEditModal({ event, onSubmit, onClose }: EventEditModalProps) {
  const [summary, setSummary] = useState(event.summary);
  const [severity, setSeverity] = useState(event.severity);
  const [occurredAt, setOccurredAt] = useState<string | null>(event.occurred_at);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // 摘要 trim 空 / 发生日期被清空(DatePicker 允许清空,但事件必须有发生
  // 日期)时禁用提交——后端 update_event 只校验 summary 非空,这里额外兜底
  // occurred_at,不把"未选日期"传给后端。
  const disabled = summary.trim().length === 0 || !occurredAt;

  const submit = () => {
    if (disabled) return;
    onSubmit({ summary: summary.trim(), severity, occurred_at: occurredAt! });
  };

  return (
    <div style={styles.mask} onClick={onClose}>
      <div style={styles.card} onClick={(e) => e.stopPropagation()}>
        <h3 style={styles.title}>编辑事件</h3>
        <textarea
          style={styles.textarea}
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
          rows={3}
        />
        {event.tags.length > 0 && (
          <div style={styles.tagsRow}>
            {event.tags.map((t, i) => (
              <span key={i} style={styles.tagChip}>{t}</span>
            ))}
          </div>
        )}
        <div style={styles.metaRow}>
          <button
            type="button"
            style={styles.sevChip}
            onClick={() => setSeverity(SEV_CYCLE[(SEV_CYCLE.indexOf(severity) + 1) % 3])}
          >
            严重度 · {SEV_LABEL[severity] ?? severity}
          </button>
          <DatePicker value={occurredAt} onChange={setOccurredAt} placeholder="发生日期" />
        </div>
        <div style={styles.foot}>
          <button
            type="button"
            style={disabled ? { ...styles.btnPrimary, ...styles.btnDisabled } : styles.btnPrimary}
            disabled={disabled}
            onClick={submit}
          >
            保存
          </button>
          <button type="button" style={styles.btnQuiet} onClick={onClose}>
            取消
          </button>
        </div>
      </div>
    </div>
  );
}

// 数值基本对齐 InputModal.tsx 的 styles;严重度 chip 配色照抄 main.css
// `.chip.sev-mid`(中性琥珀色底,轮换时不特意分三色,避免弹窗内颜色跳变
// 干扰——严重度具体是哪一级看文字,`.chip.sev-*` 三色在 ConfirmCards 的卡片
// 流场景已经够用,这里精简成一种底色)。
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
    width: 420,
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
  textarea: {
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
    resize: "vertical",
  },
  tagsRow: {
    display: "flex",
    flexWrap: "wrap",
    gap: 6,
    marginTop: 10,
  },
  tagChip: {
    display: "inline-flex",
    padding: "3px 9px",
    borderRadius: 999,
    background: "var(--teal-ghost)",
    color: "var(--teal-deep)",
    fontSize: 12,
  },
  metaRow: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    marginTop: 12,
  },
  sevChip: {
    border: "1px solid var(--line)",
    borderRadius: 999,
    padding: "7px 12px",
    fontFamily: "var(--sans)",
    fontSize: 12.5,
    color: "var(--amber)",
    background: "var(--amber-soft)",
    cursor: "pointer",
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
