/** 学生档案:所属班级(跨班关联增删)+ 别名/家长称呼 + 跨班合并时间线(按记录
 * 打班级标签)+ 待办 + 原始记录 + 手动「生成摘要」。镜像 workbench.html
 * `#学生档案`,类名走本文件自有的一套(`.profile`/`.ai-summary`/`.row-actions`/
 * `.mini-btn.on`/`.chip-x` 等),而非原型的 `.profile-head`/`.ai-box`/`.pin-btn`
 * ——视觉呼应但不复用原型类名(见 main.css 对应注释)。
 *
 * 类型别名说明:ipc.ts 里 `StudentProfile` 既是本组件（Rust `get_student_profile`
 * 返回体的 TS 类型），又与本文件默认导出的组件同名，import 时用
 * `type StudentProfile as Profile` 别名区分，避免类型名与组件名冲突。 */
import { useEffect, useState } from "react";
import { cmd, type Class, type Event, type StudentProfile as Profile } from "../../../lib/ipc";
import InputModal, { type InputModalOption } from "../../../components/InputModal";
import { toast } from "../../../components/Toast";
import EditableTodoRow from "../../../components/EditableTodoRow";
import ContextMenu from "../../../components/ContextMenu";
import ConfirmDialog from "../../../components/ConfirmDialog";
import EventEditModal, { type EventEditSubmit } from "../../../components/EventEditModal";
import ManualEventModal from "../../../components/ManualEventModal";

// 严重度枚举→中文(时间线显示,真机反馈:确认页/编辑弹窗都映射了,唯独时间线
// 漏了直接显示 `mid`)。来源枚举→中文(原始记录每条标来源,区分 语音/文字/
// 手动 三类,避免手动记的原文看着像凭空重复)。两张表都很小、各页按需内嵌,
// 沿用本仓库既有约定(ConfirmCards/ManualEventModal 里的 SEV_LABEL 同款)。
const SEV_LABEL: Record<string, string> = { low: "低", mid: "中", high: "高" };
const SRC_LABEL: Record<string, string> = { voice: "语音", text: "文字", manual: "手动" };

export default function StudentProfile({ studentId, onBack }: { studentId: number; onBack: () => void; onOpenStudent: (id: number) => void }) {
  const [p, setP] = useState<Profile | null>(null);
  const [genBusy, setGenBusy] = useState(false);
  const [openRaw, setOpenRaw] = useState<Record<number, boolean>>({});
  const [aliasModal, setAliasModal] = useState<"nickname" | "parent_title" | null>(null);
  const [classOptions, setClassOptions] = useState<InputModalOption[] | null>(null);
  // D:已保存数据可编辑——姓名/备注改名走同一个 InputModal,editField 区分
  // 当前编辑的是哪个字段(两者都经 cmd.updateStudent 落库)。
  const [editField, setEditField] = useState<"name" | "note" | null>(null);
  // 时间线事件右键:编辑走 EventEditModal→cmd.updateEvent,删除
  // 走 ConfirmDialog 二次确认→cmd.deleteEvent(级联删该事件名下待办)。
  const [editEvent, setEditEvent] = useState<Event | null>(null);
  const [deleteEventTarget, setDeleteEventTarget] = useState<Event | null>(null);
  // 手动记一条(绕开文字/语音→LLM→确认页),弹窗成功后复用现成的
  // load() 刷新时间线/待办。
  const [manualEventOpen, setManualEventOpen] = useState(false);

  const load = () => cmd.getStudentProfile(studentId).then(setP).catch(() => setP(null));
  useEffect(() => { load(); }, [studentId]);
  if (!p) return <div className="ph"><div><h2>加载中…</h2></div></div>;

  const toggleFocus = async () => { await cmd.setStudentFocused(p.student.id, !p.student.focused).catch(() => {}); load(); };
  const addAlias = (kind: "nickname" | "parent_title") => setAliasModal(kind);
  const submitAlias = async (v: string) => {
    const kind = aliasModal!;
    setAliasModal(null);
    await cmd.addAlias(p.student.id, v, kind).catch((e) => toast(`失败:${e}`, "error"));
    load();
  };
  const delAlias = async (id: number) => { await cmd.deleteAlias(id).catch(() => {}); load(); };
  const toggleTodo = async (id: number, done: boolean) => { await cmd.setTodoDone(id, !done).catch(() => {}); load(); };
  // 姓名/备注编辑(D):两者都走 update_student,未编辑的一侧沿用现值。
  // 姓名 trim 空则拒绝——InputModal 默认已禁用空值提交,这里再兜底一层。
  const submitProfileEdit = async (value: string) => {
    const field = editField!;
    setEditField(null);
    const name = field === "name" ? value.trim() : p.student.name;
    if (field === "name" && !name) { toast("姓名不能为空", "error"); return; }
    const note = field === "note" ? value : p.student.note;
    await cmd.updateStudent(p.student.id, name, note).catch((e) => toast(`失败:${e}`, "error"));
    load();
  };
  // 已保存待办可编辑:内容/截止日改动落库(EditableTodoRow 管草稿与守卫)。
  const saveTodo = async (id: number, content: string, dueAt: string | null) => {
    await cmd.updateTodo(id, content, dueAt).catch((e) => toast(`失败:${e}`, "error"));
    load();
  };
  // 生成即持久化(后端 generate_student_summary 存库),这里生成完
  // 重新 load() 拉回带小结的档案渲染——切走再回来/重启都还在。
  const genSummary = async () => {
    setGenBusy(true);
    try { await cmd.generateStudentSummary(p.student.id); await load(); }
    catch (e) { toast(`生成失败:${e}`, "error"); } finally { setGenBusy(false); }
  };
  // 跨班身份关联:把该生加入 / 移出某班。改用 InputModal 的
  // select 模式从「该生尚未加入的班级」里选,取代原来让老师手打班级名字
  // (name 打错就静默失败)。
  const addToClass = async () => {
    const list: Class[] = await cmd.listClasses().catch(() => []);
    const joined = new Set(p.classes.map((c) => c.id));
    const avail = list.filter((c) => !joined.has(c.id));
    if (avail.length === 0) { toast("没有可加入的班级(已加入全部班级,或还没有班级)", "error"); return; }
    setClassOptions(avail.map((c) => ({ value: String(c.id), label: c.name })));
  };
  const submitAddToClass = async (value: string) => {
    setClassOptions(null);
    await cmd.addStudentToClass(p.student.id, Number(value)).catch((e) => toast(`失败:${e}`, "error"));
    load();
  };
  const removeFromClass = async (classId: number) => {
    await cmd.removeStudentFromClass(p.student.id, classId).catch((e) => toast(`失败:${e}`, "error"));
    load();
  };
  // 事件编辑:标签/情感本轮只读展示,原样带回,不被弹窗改写。
  const submitEventEdit = async (patch: EventEditSubmit) => {
    const ev = editEvent!;
    setEditEvent(null);
    await cmd.updateEvent({
      id: ev.id,
      summary: patch.summary,
      severity: patch.severity,
      sentiment: ev.sentiment,
      tags: ev.tags,
      occurred_at: patch.occurred_at,
    }).catch((e) => toast(`失败:${e}`, "error"));
    load();
  };
  const confirmDeleteEvent = async () => {
    const ev = deleteEventTarget!;
    setDeleteEventTarget(null);
    await cmd.deleteEvent(ev.id).catch((e) => toast(`失败:${e}`, "error"));
    load();
  };

  return (
    <div className="profile">
      <div className="crumb"><a onClick={onBack}>← 返回</a> <i>/</i> <b>{p.student.name}</b> <span className="sub">· {p.classes.map((c) => c.name).join(" · ") || "未分班"}</span></div>
      <div className="ph">
        <div>
          <h2>{p.student.name}</h2>
          <p className="sub">
            {p.student.note || "暂无备注"}
            <button className="link" style={{ marginLeft: 8 }} onClick={() => setEditField("note")}>编辑备注</button>
          </p>
        </div>
        <div className="row-actions">
          <button className="mini-btn" onClick={() => setEditField("name")}>✏️ 改名</button>
          <button className={`mini-btn${p.student.focused ? " on" : ""}`} onClick={toggleFocus}>
            📌 {p.student.focused ? "已标记重点关注" : "标记重点关注"}
          </button>
          <button className="mini-btn" disabled={genBusy} onClick={genSummary}>{genBusy ? "生成中…" : p.summary_text ? "重新生成小结" : "生成学情小结"}</button>
          <button className="mini-btn" onClick={() => setManualEventOpen(true)}>+ 手动记一条</button>
        </div>
      </div>

      {/* 派生「需留意」信号:单看学生也知道为何会被今日页浮现——与
          今日页自动死规则同口径(过期待办/近14天负面≥2/高严重度)。不改手动
          focused 状态,纯提示。 */}
      {(p.overdue_count > 0 || p.neg_14d >= 2 || p.high_14d) && (
        <div className="focus-signal">
          <b>需留意</b>
          {[
            p.overdue_count > 0 ? `有 ${p.overdue_count} 条过期待办` : null,
            p.neg_14d >= 2 ? `近 14 天 ${p.neg_14d} 条负面` : null,
            p.high_14d ? "有高严重度事件" : null,
          ].filter(Boolean).join(" · ")}
        </div>
      )}

      {p.summary_text && (
        <div className="ai-summary">
          {p.summary_text}
          {p.summary_at && <div className="ai-summary-at">更新于 {p.summary_at.slice(0, 16)}</div>}
        </div>
      )}

      <div className="sec-label">所属班级 <button className="link" onClick={addToClass}>+ 加入班级</button></div>
      <div className="chips">
        {p.classes.map((c) => (
          <span key={c.id} className="chip tag">
            {c.name}<button className="chip-x" title="移出该班" onClick={() => removeFromClass(c.id)}>×</button>
          </span>
        ))}
        {p.classes.length === 0 && <span className="sub">未分班</span>}
      </div>

      <div className="sec-label">别名与家长称呼 <button className="link" onClick={() => addAlias("nickname")}>+别名</button> <button className="link" onClick={() => addAlias("parent_title")}>+家长称呼</button></div>
      <div className="chips">
        {p.aliases.map((a) => (
          <span key={a.id} className={`chip ${a.kind === "parent_title" ? "plain" : "tag"}`}>
            {a.alias}<button className="chip-x" onClick={() => delAlias(a.id)}>×</button>
          </span>
        ))}
        {p.aliases.length === 0 && <span className="sub">暂无</span>}
      </div>

      <div className="sec-label">时间线</div>
      {p.events.length === 0 && <p className="sub">还没有事件。</p>}
      {p.events.map((e) => {
        const raw = p.records.find((r) => r.id === e.record_id);
        const clsTag = p.record_class_names[e.record_id]; // 跨班合并:该行来源记录的班级
        return (
          <ContextMenu
            key={e.id}
            items={[
              { label: "编辑", onSelect: () => setEditEvent(e) },
              { label: "删除", danger: true, onSelect: () => setDeleteEventTarget(e) },
            ]}
          >
            <div className={`tl-ev ${e.sentiment === "negative" ? "neg" : e.sentiment === "positive" ? "pos" : ""}`}>
              <span>{e.occurred_at} · {e.summary}</span>
              {clsTag && <span className="chip plain">{clsTag}</span>}
              {e.tags.map((t, i) => <span key={i} className="chip tag">{t}</span>)}
              <span className={`chip sev-${e.severity}`}>严重度 {SEV_LABEL[e.severity] ?? e.severity}</span>
              {raw && <span className="raw-toggle" onClick={() => setOpenRaw((o) => ({ ...o, [e.record_id]: !o[e.record_id] }))}>原文</span>}
              {raw && openRaw[e.record_id] && <div className="raw-quote">{raw.raw_text}</div>}
            </div>
          </ContextMenu>
        );
      })}

      <div className="sec-label">待办 · {p.todos.length}</div>
      {p.todos.map((t) => (
        <EditableTodoRow
          key={t.id}
          todo={t}
          onToggle={() => toggleTodo(t.id, t.done)}
          onSave={(content, dueAt) => saveTodo(t.id, content, dueAt)}
        />
      ))}

      <div className="sec-label">原始记录 · {p.records.length}</div>
      {p.records.map((r) => (
        <div key={r.id} className="raw-quote">
          <div className="raw-meta">
            <b>{r.created_at.slice(0, 16)}</b>
            <span className="chip plain src-tag">{SRC_LABEL[r.source] ?? r.source}</span>
          </div>
          {r.raw_text}
        </div>
      ))}

      {aliasModal && (
        <InputModal
          title={aliasModal === "nickname" ? "添加别名/昵称" : "添加家长称呼"}
          placeholder={aliasModal === "nickname" ? "添加别名/昵称" : "如 一诺妈妈"}
          onSubmit={submitAlias}
          onClose={() => setAliasModal(null)}
        />
      )}
      {classOptions && (
        <InputModal
          title="加入班级"
          submitLabel="加入"
          options={classOptions}
          onSubmit={submitAddToClass}
          onClose={() => setClassOptions(null)}
        />
      )}
      {editField && (
        <InputModal
          title={editField === "name" ? "修改学生姓名" : "修改备注"}
          placeholder={editField === "name" ? "学生姓名" : "备注(可留空)"}
          initialValue={editField === "name" ? p.student.name : p.student.note}
          allowBlank={editField === "note"}
          onSubmit={submitProfileEdit}
          onClose={() => setEditField(null)}
        />
      )}
      {editEvent && (
        <EventEditModal
          event={editEvent}
          onSubmit={submitEventEdit}
          onClose={() => setEditEvent(null)}
        />
      )}
      {manualEventOpen && (
        <ManualEventModal
          studentId={p.student.id}
          studentName={p.student.name}
          onDone={load}
          onClose={() => setManualEventOpen(false)}
        />
      )}
      <ConfirmDialog
        open={deleteEventTarget != null}
        title="删除这条事件?"
        message="该事件及其名下待办将被一并删除,不可恢复。"
        confirmLabel="删除"
        danger
        onConfirm={confirmDeleteEvent}
        onCancel={() => setDeleteEventTarget(null)}
      />
    </div>
  );
}
