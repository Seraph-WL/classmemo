import { useState } from "react";
import { cmd, type SearchHit } from "../../../lib/ipc";

const KIND_LABEL: Record<string, string> = { student: "学生", event: "事件", todo: "待办", record: "原始记录" };

export default function SearchPage({ onOpenStudent }: { onOpenStudent: (id: number) => void }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [searched, setSearched] = useState(false);

  const run = async () => {
    if (!q.trim()) return;
    const r = await cmd.searchAll(q.trim()).catch(() => []);
    setHits(r); setSearched(true);
  };
  const onKey = (e: React.KeyboardEvent) => { if (e.key === "Enter") run(); };

  return (
    <div className="search-page">
      <div className="ph"><div><h2>搜索</h2><p className="sub">搜学生、事件、待办和原始记录</p></div></div>
      <div className="search-big">
        <input placeholder="试试:张浩 / 没交作业 / 家长反馈…" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} />
        <button className="btn btn-primary" onClick={run}>搜索</button>
      </div>

      {searched && hits.length === 0 && <p className="sub">没有匹配结果。</p>}
      {hits.map((h, i) => {
        const clickable = h.student_id != null;
        return (
          <div
            key={`${h.kind}-${h.id}-${i}`}
            className={`search-hit${clickable ? " clickable" : ""}`}
            onClick={() => clickable && onOpenStudent(h.student_id!)}
          >
            <span className="chip plain">{KIND_LABEL[h.kind] ?? h.kind}</span>
            <b>{h.title}</b>
            <span className="sub">{h.subtitle}</span>
          </div>
        );
      })}
    </div>
  );
}
