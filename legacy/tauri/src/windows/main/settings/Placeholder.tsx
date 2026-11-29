/** 六个占位 tab(General/Permissions/Shortcuts/Llm/Hotwords/Data)共用的骨架展示。 */
export default function Placeholder({ title, note }: { title: string; note: string }) {
  return (
    <div>
      <div className="sec-label" style={{ marginTop: 0 }}>
        {title}
      </div>
      <p style={{ fontSize: 13, color: "var(--ink-2)", lineHeight: 1.8, maxWidth: 560 }}>{note}</p>
    </div>
  );
}
