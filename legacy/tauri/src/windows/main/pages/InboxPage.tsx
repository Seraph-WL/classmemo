// 待整理页:解析失败转 inbox 的原始记录 + 全部 pending 候选
// 两类混排,页内直接操作(重新解析/忽略;关联已有/新建学生/忽略),重新解析
// 成功后不跳转,原页就地切换成确认卡(复用 ConfirmCards)保存。
// 数据来自 `list_inbox`,就地确认的保存逻辑参照 PanelWindow.tsx 的
// save()(resolutions → ConfirmEvent 映射,未处理项阻止保存)。

import { useEffect, useState } from "react";
import { cmd, type Inbox, type InboxCandidate, type ParseSession, type EventCard, type ConfirmEvent } from "../../../lib/ipc";
import ConfirmCards, { initialResolution, type Resolution } from "../../../components/ConfirmCards";
import { toast } from "../../../components/Toast";
import ContextMenu from "../../../components/ContextMenu";

export default function InboxPage({ onOpenStudent }: { onOpenStudent: (id: number) => void }) {
  const [data, setData] = useState<Inbox | null>(null);
  const [reparse, setReparse] = useState<ParseSession | null>(null); // 就地确认中的会话
  const [reparsingId, setReparsingId] = useState<number | null>(null); // 正在重新解析的记录(loading 态)
  const load = () => cmd.listInbox().then(setData).catch(() => setData(null));
  useEffect(() => { load(); }, []);
  void onOpenStudent; // 待整理页暂不跳转学生档案(接口签名统一,当前未用)

  const doReparse = async (recordId: number) => {
    if (reparsingId != null) return; // 已有一条在解析,忽略重复点击
    setReparsingId(recordId);
    try {
      const s = await cmd.reparseRecord(recordId).catch((e) => { toast(`重新解析失败:${e}`, "error"); return null; });
      if (!s) return;
      if (!s.parse_ok) { toast("仍未能解析,已留在待整理。", "error"); load(); return; }
      setReparse(s);
    } finally {
      setReparsingId(null);
    }
  };

  if (reparse) {
    return <InlineConfirm session={reparse} onClose={() => { setReparse(null); load(); }} />;
  }

  const records = data?.records ?? [];
  const candidates = data?.candidates ?? [];

  return (
    <div className="inbox-page">
      <div className="ph"><div><h2>待整理</h2><p className="sub">AI 拿不准的都在这里,处理完数据才入档案 · {records.length + candidates.length} 条</p></div></div>

      {records.map((r) => (
        <ContextMenu
          key={`r${r.id}`}
          items={[
            { label: "重新解析", onSelect: () => doReparse(r.id) },
            { label: "忽略", onSelect: async () => { await cmd.discardRecord(r.id).catch(() => {}); load(); } },
          ]}
        >
          <div className="inbox-item">
            <div className="q">
              {r.status === "pending" ? "未完成确认(已解析未保存):" : "解析失败的记录:"}
              <b>{r.raw_text.slice(0, 60)}</b>
            </div>
            <div className="inbox-ops">
              <button className="cand-op" disabled={reparsingId != null} onClick={() => doReparse(r.id)}>
                {reparsingId === r.id ? "解析中…" : "重新解析"}
              </button>
              <button className="cand-op ghost" disabled={reparsingId != null} onClick={async () => { await cmd.discardRecord(r.id).catch(() => {}); load(); }}>忽略</button>
            </div>
          </div>
        </ContextMenu>
      ))}

      {candidates.map((c) => (
        <CandidateRow key={`c${c.candidate.id}`} c={c} onDone={load} />
      ))}

      {records.length + candidates.length === 0 && <p className="sub">待整理是空的 🎉</p>}
    </div>
  );
}

function CandidateRow(props: { c: InboxCandidate; onDone: () => void }) {
  const { candidate, class_id, raw_text } = props.c;
  const [assoc, setAssoc] = useState<{ id: number; name: string }[]>([]);
  const [q, setQ] = useState("");
  useEffect(() => { if (class_id != null) cmd.listStudents(class_id, null).then((ss) => setAssoc(ss.map((s) => ({ id: s.id, name: s.name })))).catch(() => {}); }, [class_id]);
  const hits = assoc.filter((s) => q.trim() && s.name.includes(q.trim())).slice(0, 6);

  return (
    <div className="inbox-item">
      <div className="q">识别到 <b>"{candidate.name}"</b>,原文:{raw_text.slice(0, 50)}</div>
      <div className="inbox-ops">
        <input className="assoc-in" placeholder="关联已有…" value={q} onChange={(e) => setQ(e.target.value)} />
        {hits.map((s) => (
          <button key={s.id} className="cand-op" onClick={async () => { await cmd.linkCandidate(candidate.id, s.id).catch((e) => toast(`关联失败:${e}`, "error")); props.onDone(); }}>{s.name}</button>
        ))}
        <button className="cand-op ghost" disabled={class_id == null} onClick={async () => { await cmd.newStudentForCandidate(candidate.id, class_id!, candidate.name).catch((e) => toast(`新建失败:${e}`, "error")); props.onDone(); }}>新建学生</button>
        <button className="cand-op ghost" onClick={async () => { await cmd.ignoreCandidate(candidate.id).catch(() => {}); props.onDone(); }}>忽略</button>
      </div>
    </div>
  );
}

// 重新解析成功后的就地确认(复用 ConfirmCards)。
function InlineConfirm(props: { session: ParseSession; onClose: () => void }) {
  const [cards, setCards] = useState<EventCard[]>(props.session.cards);
  const [resolutions, setResolutions] = useState<(Resolution | null)[]>(props.session.cards.map(initialResolution));
  const [students, setStudents] = useState<{ id: number; name: string }[]>([]);
  useEffect(() => {
    if (props.session.class_id != null) cmd.listStudents(props.session.class_id, null).then((ss) => setStudents(ss.map((s) => ({ id: s.id, name: s.name })))).catch(() => {});
  }, [props.session.class_id]);

  // 「新建学生」延后到确认保存才真正建库(修误点/重新解析留孤儿学生):
  // ConfirmCards 点「新建学生」只把处置结果记为 new_student,这里不再当场
  // 调 cmd.createStudent——真正建库在 confirm_records 的事务里(见 pipeline.rs
  // confirm())。class_id 为空时无法新建学生,先守卫掉、不关闭页面。
  const save = async () => {
    if (resolutions.some((r) => r === null)) { toast("还有未处理的人物。", "error"); return; }
    if (resolutions.some((r) => r?.type === "new_student") && props.session.class_id == null) {
      toast("新建学生需先选班级", "error");
      return;
    }
    const events: ConfirmEvent[] = cards.map((c, i) => {
      const r = resolutions[i]!;
      return {
        student_id: r.type === "bound" ? r.student_id : null,
        candidate_name: r.type === "candidate" ? r.name : null,
        new_student_name: r.type === "new_student" ? r.name : null,
        summary: c.summary, tags: c.tags, severity: c.severity, sentiment: c.sentiment,
        occurred_at: c.occurred_at, todo: c.todo ? { content: c.todo.content, due_at: c.todo.due_at } : null,
        skip: r.type === "skip",
      };
    });
    try {
      await cmd.confirmRecords({ record_id: props.session.record_id, class_id: props.session.class_id, events });
      props.onClose();
    } catch (e) {
      toast(`保存失败:${e}`, "error");
      // 失败:不关闭,记录留在 pending,用户可重试或返回。
    }
  };

  return (
    <div className="inbox-page">
      <div className="ph"><div><h2>确认解析结果</h2><p className="sub">{props.session.raw_text}</p></div></div>
      <ConfirmCards
        cards={cards} resolutions={resolutions} classStudents={students}
        onEditCard={(i, patch) => setCards((cs) => cs.map((c, j) => (j === i ? { ...c, ...patch } : c)))}
        onResolve={(i, r) => setResolutions((rs) => rs.map((x, j) => (j === i ? r : x)))}
      />
      <div className="panel-foot">
        <button className="btn btn-primary" onClick={save}>确认保存</button>
        <button className="btn btn-text" onClick={props.onClose}>返回待整理</button>
      </div>
    </div>
  );
}
